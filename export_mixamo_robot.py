"""
Blender Python script: Process a Mixamo-rigged FBX robot for clean glTF 2.0 / Three.js:
  1) Clears scene, imports FBX, prints bones & materials.
  2) Unparents mesh & armature to scene root (no extra empties) and applies All Transforms
     (scale = 1, rotation = 0) while preserving skinning.
  3) Cleans materials (removes empty/unlinked texture slots) and builds a blue/cyan
     emissive map from Base Color -> ./emissive.png -> Emission Color (strength 1.0).
  4) Resizes all textures to max 2048 px.
  5) Exports ./assets/robot/robot.glb (Y-up, skin, textures, emission, Draco off).
  6) Runs pre/post-export glTF validator checks and prints any detected issues.
"""

import os
import sys
import struct
import json
import numpy as np
import bpy

# ==============================================================================
# CONFIGURATION
# ==============================================================================
INPUT_FBX = "Gemini_Generated_Image_t86v9qt86v9qt86v.fbx"
FALLBACK_GLB = "Gemini_Generated_Image_t86v9qt86v9qt86v.glb"  # used if Mixamo stripped textures
OUTPUT_GLB = "./assets/robot/robot.glb"
EMISSIVE_PNG = "./emissive.png"
MAX_TEX_SIZE = 2048

# Blue/cyan emissive mask thresholds (0.0 .. 1.0)
EMISSIVE_MIN_BRIGHTNESS = 0.45
EMISSIVE_MIN_BLUE_DOMINANCE = 0.12
EMISSIVE_STRENGTH = 1.0


def get_script_dir():
    try:
        sd = getattr(bpy.context, "space_data", None)
        if sd and getattr(sd, "text", None) and sd.text.filepath:
            return os.path.dirname(bpy.path.abspath(sd.text.filepath))
    except Exception:
        pass
    if "__file__" in globals():
        return os.path.dirname(os.path.abspath(__file__))
    blend_dir = bpy.path.abspath("//")
    if blend_dir and os.path.isdir(blend_dir):
        return blend_dir
    return os.getcwd()


def resolve_path(path_str):
    if os.path.isabs(path_str):
        return path_str
    return os.path.normpath(os.path.join(get_script_dir(), path_str))


def view3d_override():
    win = bpy.context.window or (bpy.context.window_manager.windows[0] if bpy.context.window_manager.windows else None)
    if win and win.screen:
        for area in win.screen.areas:
            if area.type == "VIEW_3D":
                region = next((r for r in area.regions if r.type == "WINDOW"), area.regions[0])
                return bpy.context.temp_override(window=win, area=area, region=region)
    return bpy.context.temp_override()


def clear_scene():
    for obj in list(bpy.data.objects):
        bpy.data.objects.remove(obj, do_unlink=True)
    for col in (bpy.data.meshes, bpy.data.armatures, bpy.data.materials, bpy.data.images, bpy.data.actions):
        for block in list(col):
            if block.users == 0:
                col.remove(block)


def detach_to_scene_root(arm, meshes):
    """Ensure armature and meshes are direct children of scene root with no parent empties."""
    scene_col = bpy.context.scene.collection
    keep = {arm, *meshes}

    for obj in keep:
        mw = obj.matrix_world.copy()
        obj.parent = None
        obj.matrix_world = mw
        if obj.name not in scene_col.objects:
            scene_col.objects.link(obj)
        # Keep Armature modifier pointing to arm
        if obj.type == "MESH":
            has_arm_mod = any(m.type == "ARMATURE" and m.object == arm for m in obj.modifiers)
            if not has_arm_mod:
                mod = obj.modifiers.new(name="Armature", type="ARMATURE")
                mod.object = arm

    # Remove any extra parent empties or stray objects
    for obj in list(bpy.data.objects):
        if obj not in keep:
            print(f"  - Removed extra object: {obj.name} ({obj.type})")
            bpy.data.objects.remove(obj, do_unlink=True)


def apply_all_transforms(arm, meshes):
    """Apply location/rotation/scale (Ctrl+A) on armature and meshes so scale=1, rot=0."""
    for obj in [arm, *meshes]:
        bpy.ops.object.select_all(action="DESELECT")
        obj.select_set(True)
        bpy.context.view_layer.objects.active = obj
        with view3d_override():
            bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)


def find_base_color_image(mat):
    if not mat or not mat.node_tree:
        return None, None
    bsdf = next((n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED"), None)
    if not bsdf:
        return None, None
    base_in = bsdf.inputs.get("Base Color")
    if base_in and base_in.is_linked:
        src = base_in.links[0].from_node
        if src.type == "TEX_IMAGE" and src.image:
            return bsdf, src.image
    for n in mat.node_tree.nodes:
        if n.type == "TEX_IMAGE" and n.image:
            return bsdf, n.image
    return bsdf, None


def borrow_materials_and_uvs_from_glb(meshes, glb_path):
    """If Mixamo FBX stripped textures/UVs, import them from the original GLB."""
    if not os.path.isfile(glb_path):
        return []
    print(f"  - Borrowing PBR materials & UVs from: {glb_path}")
    before_objs = set(bpy.data.objects)
    with view3d_override():
        bpy.ops.import_scene.gltf(filepath=glb_path)
    new_objs = [o for o in bpy.data.objects if o not in before_objs]
    glb_meshes = [o for o in new_objs if o.type == "MESH"]
    glb_mats = []
    for o in glb_meshes:
        for m in o.data.materials:
            if m and m not in glb_mats:
                glb_mats.append(m)

    if glb_mats:
        for m_obj in meshes:
            m_obj.data.materials.clear()
            m_obj.data.materials.append(glb_mats[0])

    # Transfer UVs if Mixamo mesh is missing UVMap (fixes texCoord: -1 in glTF)
    if glb_meshes:
        src = glb_meshes[0]
        bpy.ops.object.select_all(action="DESELECT")
        src.select_set(True)
        bpy.context.view_layer.objects.active = src
        with view3d_override():
            bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

        # Vectorized bounding-box alignment using NumPy (instant even on 200k+ verts)
        nv = len(src.data.vertices)
        if nv > 0 and src.data.uv_layers:
            co = np.empty(nv * 3, dtype=np.float32)
            src.data.vertices.foreach_get("co", co)
            pts = co.reshape((nv, 3))
            mn = pts.min(axis=0)
            mx = pts.max(axis=0)
            sz = float(mx[2] - mn[2])
            pts[:, 0] -= (mn[0] + mx[0]) * 0.5
            pts[:, 1] -= (mn[1] + mx[1]) * 0.5
            pts[:, 2] -= mn[2]
            if sz > 1e-5 and meshes and len(meshes[0].data.vertices) > 0:
                tnv = len(meshes[0].data.vertices)
                tco = np.empty(tnv * 3, dtype=np.float32)
                meshes[0].data.vertices.foreach_get("co", tco)
                tpts = tco.reshape((tnv, 3))
                tz = float(tpts[:, 2].max() - tpts[:, 2].min())
                pts *= (tz / sz)
            src.data.vertices.foreach_set("co", pts.ravel())
            src.data.update()

        for m_obj in meshes:
            if len(m_obj.data.uv_layers) == 0 and len(src.data.uv_layers) > 0:
                uv_layer = m_obj.data.uv_layers.new(name="UVMap")
                m_obj.data.uv_layers.active = uv_layer
                if len(src.data.loops) == len(m_obj.data.loops):
                    uv_arr = np.empty(len(src.data.loops) * 2, dtype=np.float32)
                    src.data.uv_layers[0].data.foreach_get("uv", uv_arr)
                    uv_layer.data.foreach_set("uv", uv_arr)
                    print(f"  - Fast-copied UVs onto '{m_obj.name}' ({len(m_obj.data.loops)} loops)")
                else:
                    mod = m_obj.modifiers.new(name="UV_Transfer", type="DATA_TRANSFER")
                    mod.object = src
                    mod.use_loop_data = True
                    mod.data_types_loops = {"UV"}
                    mod.loop_mapping = "POLYINTERP_NEAREST"
                    bpy.ops.object.select_all(action="DESELECT")
                    m_obj.select_set(True)
                    bpy.context.view_layer.objects.active = m_obj
                    with view3d_override():
                        bpy.ops.object.modifier_apply(modifier=mod.name)
                    print(f"  - Transferred UVs onto '{m_obj.name}' via DataTransfer modifier")

    for o in new_objs:
        bpy.data.objects.remove(o, do_unlink=True)
    return glb_mats


def create_emissive_map(base_img, out_png_path):
    w, h = base_img.size[0], base_img.size[1]
    if w == 0 or h == 0:
        raise RuntimeError(f"[ERROR] Base color image '{base_img.name}' has invalid size {w}x{h}.")

    em_img = bpy.data.images.new(name="Emissive_Map", width=w, height=h, alpha=True)
    arr = np.empty(w * h * 4, dtype=np.float32)
    base_img.pixels.foreach_get(arr)
    rgba = arr.reshape((h * w, 4))

    r, g, b = rgba[:, 0], rgba[:, 1], rgba[:, 2]
    bright = np.maximum(np.maximum(r, g), b)
    mask = (bright >= EMISSIVE_MIN_BRIGHTNESS) & ((b - r) >= EMISSIVE_MIN_BLUE_DOMINANCE) & (b >= g * 0.65)

    out = np.zeros_like(rgba)
    out[mask, :3] = rgba[mask, :3]
    out[:, 3] = 1.0

    em_img.pixels.foreach_set(out.ravel())
    em_img.filepath_raw = out_png_path
    em_img.file_format = "PNG"
    em_img.save()
    em_img.pack()
    try:
        em_img.colorspace_settings.name = "sRGB"
    except Exception:
        pass
    return em_img


def connect_emissive(mat, bsdf, em_img):
    nt = mat.node_tree
    tex_node = nt.nodes.new("ShaderNodeTexImage")
    tex_node.image = em_img
    tex_node.label = "Emissive Map"
    tex_node.location = (bsdf.location.x - 320, bsdf.location.y - 260)

    em_input = bsdf.inputs.get("Emission Color") or bsdf.inputs.get("Emission")
    if not em_input:
        raise RuntimeError(f"[ERROR] Material '{mat.name}' Principled BSDF has no Emission input.")
    nt.links.new(tex_node.outputs["Color"], em_input)

    strength_input = bsdf.inputs.get("Emission Strength")
    if strength_input:
        strength_input.default_value = EMISSIVE_STRENGTH


def clean_material_nodes(mat):
    """Remove empty or unlinked texture nodes so glTF export has no dangling slots."""
    if not mat or not mat.node_tree:
        return
    nt = mat.node_tree
    for node in list(nt.nodes):
        if node.type == "TEX_IMAGE":
            has_valid_img = bool(node.image and node.image.size[0] > 0 and node.image.size[1] > 0)
            is_linked = any(out.is_linked for out in node.outputs)
            if not has_valid_img or not is_linked:
                print(f"  - Removed empty/unlinked texture node '{node.name}' in '{mat.name}'")
                nt.nodes.remove(node)


def resize_all_textures(max_size):
    for img in bpy.data.images:
        if img.type in ("RENDER_RESULT", "COMPOSITING"):
            continue
        w, h = img.size[0], img.size[1]
        if w == 0 or h == 0:
            continue
        if max(w, h) > max_size:
            scale = max_size / float(max(w, h))
            nw, nh = max(1, int(round(w * scale))), max(1, int(round(h * scale)))
            img.scale(nw, nh)
            print(f"  - Resized '{img.name}': {w}x{h} -> {nw}x{nh}")
        else:
            print(f"  - Kept '{img.name}': {w}x{h}")
        # Always re-pack after any scale() so Blender glTF exporter never writes texture index -1
        try:
            img.pack()
        except Exception:
            tmp_png = os.path.join(get_script_dir(), f"_tmp_{img.name.replace('/', '_')}.png")
            img.filepath_raw = tmp_png
            img.file_format = "PNG"
            img.save()
            img.pack()
            if os.path.isfile(tmp_png):
                os.remove(tmp_png)


def validate_export(arm, meshes, glb_path):
    """Inspect Blender data & exported GLB JSON chunk for common glTF validator issues."""
    issues = []

    for obj in [arm, *meshes]:
        if obj.parent is not None:
            issues.append(f"Object '{obj.name}' still has parent '{obj.parent.name}'.")
        if any(abs(s - 1.0) > 1e-4 for s in obj.scale):
            issues.append(f"Object '{obj.name}' has non-unit scale {tuple(round(s, 4) for s in obj.scale)}.")
        if any(abs(r) > 1e-4 for r in obj.rotation_euler):
            issues.append(f"Object '{obj.name}' has non-zero rotation {tuple(round(r, 4) for r in obj.rotation_euler)}.")

    for m_obj in meshes:
        if len(m_obj.data.uv_layers) == 0:
            issues.append(f"Mesh '{m_obj.name}' has no UV layers (missing TEXCOORD_0).")
        for poly in m_obj.data.polygons:
            if any(vi < 0 for vi in poly.vertices):
                issues.append(f"Mesh '{m_obj.name}' has negative vertex index in polygon {poly.index}.")
                break
        over4 = sum(1 for v in m_obj.data.vertices if len(v.groups) > 4)
        if over4:
            issues.append(f"Mesh '{m_obj.name}' has {over4} vertices with >4 bone influences (clamped on export).")

    # Inspect exported GLB JSON chunk for missing images or negative accessors
    if os.path.isfile(glb_path):
        with open(glb_path, "rb") as f:
            magic, _ver, _length = struct.unpack("<III", f.read(12))
            if magic != 0x46546C67:
                issues.append("Exported file does not have valid glTF magic header.")
            else:
                chunk_len, chunk_type = struct.unpack("<II", f.read(8))
                if chunk_type == 0x4E4F534A:
                    gltf = json.loads(f.read(chunk_len).decode("utf-8"))
                    for idx, img in enumerate(gltf.get("images", [])):
                        if "bufferView" not in img and "uri" not in img:
                            issues.append(f"glTF image[{idx}] is missing both bufferView and uri.")
                    for idx, acc in enumerate(gltf.get("accessors", [])):
                        if acc.get("count", 0) <= 0:
                            issues.append(f"glTF accessor[{idx}] has non-positive count.")
                        if any(isinstance(v, (int, float)) and v < 0 for v in acc.get("min", [])) and acc.get("type") == "SCALAR":
                            issues.append(f"glTF scalar accessor[{idx}] has negative min value.")
                    for mi, mat in enumerate(gltf.get("materials", [])):
                        pbr = mat.get("pbrMetallicRoughness", {})
                        for key in ("baseColorTexture", "metallicRoughnessTexture"):
                            ti = pbr.get(key)
                            if ti and (ti.get("index", 0) < 0 or ti.get("texCoord", 0) < 0):
                                issues.append(f"glTF material[{mi}].pbrMetallicRoughness.{key} has invalid index/texCoord: {ti}.")
                        for key in ("normalTexture", "occlusionTexture", "emissiveTexture"):
                            ti = mat.get(key)
                            if ti and (ti.get("index", 0) < 0 or ti.get("texCoord", 0) < 0):
                                issues.append(f"glTF material[{mi}].{key} has invalid index/texCoord: {ti}.")

    print("[Validator Check]")
    if issues:
        for msg in issues:
            print(f"  [WARN] {msg}")
    else:
        print("  - 0 validator issues detected.")


def main():
    in_path = resolve_path(INPUT_FBX)
    out_glb = resolve_path(OUTPUT_GLB)
    out_png = resolve_path(EMISSIVE_PNG)

    if not os.path.isfile(in_path):
        raise FileNotFoundError(
            f"[ERROR] Input FBX not found: {in_path}\n"
            f"Place '{INPUT_FBX}' next to this script or update INPUT_FBX."
        )

    print(f"[1/6] Clearing scene and importing FBX: {in_path}")
    clear_scene()
    with view3d_override():
        bpy.ops.import_scene.fbx(filepath=in_path)

    armatures = [o for o in bpy.context.scene.objects if o.type == "ARMATURE"]
    meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    if not armatures or not meshes:
        raise RuntimeError("[ERROR] Imported FBX is missing an Armature or Mesh object.")
    arm = armatures[0]

    print(f"[2/6] Bones ({len(arm.data.bones)}) & Materials:")
    for b in arm.data.bones:
        print(f"  - Bone: {b.name}")

    mats = []
    for m_obj in meshes:
        for mat in m_obj.data.materials:
            if mat and mat not in mats:
                mats.append(mat)
    for mat in mats:
        print(f"  - Material: {mat.name}")

    print("[3/6] Removing animations, detaching to scene root, and applying All Transforms...")
    for obj in bpy.context.scene.objects:
        if obj.animation_data:
            obj.animation_data_clear()
    for act in list(bpy.data.actions):
        bpy.data.actions.remove(act, do_unlink=True)

    detach_to_scene_root(arm, meshes)
    apply_all_transforms(arm, meshes)

    print(f"[4/6] Cleaning materials & generating emissive map -> {out_png}")
    em_img = None
    connected_any = False
    for mat in mats:
        bsdf, base_img = find_base_color_image(mat)
        if bsdf and base_img:
            if em_img is None:
                em_img = create_emissive_map(base_img, out_png)
            connect_emissive(mat, bsdf, em_img)
            connected_any = True

    need_uvs = any(len(m.data.uv_layers) == 0 for m in meshes)
    if not connected_any or need_uvs:
        borrowed = borrow_materials_and_uvs_from_glb(meshes, resolve_path(FALLBACK_GLB))
        if not connected_any:
            for mat in borrowed:
                bsdf, base_img = find_base_color_image(mat)
                if bsdf and base_img:
                    if em_img is None:
                        em_img = create_emissive_map(base_img, out_png)
                    connect_emissive(mat, bsdf, em_img)
                    connected_any = True
            mats = borrowed

    if not connected_any:
        raise RuntimeError("[ERROR] Could not find any Base Color texture to build emissive.png.")

    for mat in mats:
        clean_material_nodes(mat)

    print(f"[5/6] Resizing textures to max {MAX_TEX_SIZE} px...")
    resize_all_textures(MAX_TEX_SIZE)

    print(f"[6/6] Exporting GLB (Y-up, skin, textures, emission, Draco OFF) -> {out_glb}")
    os.makedirs(os.path.dirname(out_glb), exist_ok=True)
    bpy.ops.object.select_all(action="DESELECT")
    for obj in [arm, *meshes]:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = arm

    bpy.ops.export_scene.gltf(
        filepath=out_glb,
        use_selection=True,
        export_format="GLB",
        export_yup=True,
        export_skins=True,
        export_animations=False,
        export_draco_mesh_compression_enable=False,
        export_materials="EXPORT",
    )
    print("Done! Exported:", out_glb)
    validate_export(arm, meshes, out_glb)


if __name__ == "__main__":
    try:
        main()
    except Exception as err:
        print(f"\n{err}", file=sys.stderr)
        raise
