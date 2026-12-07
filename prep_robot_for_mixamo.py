"""
Blender Python script: Prepare an AI-generated GLB robot for Mixamo.
Run from Blender's Scripting tab (Text -> Open -> Run Script) or CLI:
    blender --background --python prep_robot_for_mixamo.py
"""

import os
import sys
import bpy
import bmesh
from mathutils import Vector

# ==============================================================================
# CONFIGURATION
# ==============================================================================
INPUT_GLB = "Gemini_Generated_Image_t86v9qt86v9qt86v.glb"
TARGET_TRIANGLES = 60000
TARGET_HEIGHT_M = 1.8
OUTPUT_FBX = "./robot_for_mixamo.fbx"
OUTPUT_OBJ = "./robot_for_mixamo.obj"


def get_script_dir():
    """Return the directory containing this script (works in Scripting tab & CLI)."""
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
    """Resolve relative paths against the script directory (or .blend/CWD)."""
    if os.path.isabs(path_str):
        return path_str
    base = get_script_dir()
    return os.path.normpath(os.path.join(base, path_str))


def view3d_override():
    """Return a temp_override for VIEW_3D so operators run cleanly from Scripting tab."""
    win = bpy.context.window or (bpy.context.window_manager.windows[0] if bpy.context.window_manager.windows else None)
    if win and win.screen:
        for area in win.screen.areas:
            if area.type == "VIEW_3D":
                region = next((r for r in area.regions if r.type == "WINDOW"), area.regions[0])
                return bpy.context.temp_override(window=win, area=area, region=region)
    return bpy.context.temp_override()


def clear_scene():
    """Remove all objects and unused data blocks without resetting UI context."""
    for obj in list(bpy.data.objects):
        bpy.data.objects.remove(obj, do_unlink=True)
    for col in (bpy.data.meshes, bpy.data.armatures, bpy.data.materials, bpy.data.images, bpy.data.actions):
        for block in list(col):
            if block.users == 0:
                col.remove(block)


def get_world_bbox(obj):
    """Return world-space (min_vec, max_vec, size_vec) for a mesh object."""
    corners = [obj.matrix_world @ Vector(c) for c in obj.bound_box]
    xs = [c.x for c in corners]
    ys = [c.y for c in corners]
    zs = [c.z for c in corners]
    mn = Vector((min(xs), min(ys), min(zs)))
    mx = Vector((max(xs), max(ys), max(zs)))
    return mn, mx, mx - mn


def count_triangles(obj):
    """Count total triangles in a mesh object using an evaluated depsgraph."""
    depsgraph = bpy.context.evaluated_depsgraph_get()
    eval_obj = obj.evaluated_get(depsgraph)
    mesh = eval_obj.to_mesh()
    mesh.calc_loop_triangles()
    tris = len(mesh.loop_triangles)
    eval_obj.to_mesh_clear()
    return tris


def is_ground_or_stray(obj, largest_vol):
    """Heuristic to detect flat ground planes or tiny stray geometry."""
    if obj.type != "MESH":
        return True
    name_l = obj.name.lower()
    if any(k in name_l for k in ("ground", "floor", "plane", "shadow", "backdrop")):
        return True

    _, _, size = get_world_bbox(obj)
    vol = size.x * size.y * size.z
    # Very flat wide sheet (ground plane)
    if size.z < 0.03 and (size.x > 0.5 or size.y > 0.5):
        return True
    # Tiny disconnected speck compared to the main robot
    if largest_vol > 0 and vol < largest_vol * 0.002 and len(obj.data.vertices) < 150:
        return True
    return False


def main():
    in_path = resolve_path(INPUT_GLB)
    fbx_path = resolve_path(OUTPUT_FBX)
    obj_path = resolve_path(OUTPUT_OBJ)

    if not os.path.isfile(in_path):
        raise FileNotFoundError(
            f"[ERROR] Input GLB not found: {in_path}\n"
            f"Place '{INPUT_GLB}' next to your .blend file or update INPUT_GLB at the top of this script."
        )

    print(f"[1/6] Clearing scene and importing: {in_path}")
    clear_scene()

    try:
        bpy.ops.import_scene.gltf(filepath=in_path)
    except Exception as exc:
        raise RuntimeError(f"[ERROR] Failed to import GLB '{in_path}': {exc}") from exc

    mesh_objs = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    if not mesh_objs:
        raise RuntimeError("[ERROR] Imported GLB contains no mesh objects.")

    # Compute largest mesh volume to help filter stray specks
    vols = []
    for o in mesh_objs:
        _, _, s = get_world_bbox(o)
        vols.append(s.x * s.y * s.z)
    largest_vol = max(vols) if vols else 0.0

    print("[2/6] Removing ground planes, non-mesh objects, and stray geometry...")
    kept = []
    for o in list(bpy.context.scene.objects):
        if is_ground_or_stray(o, largest_vol):
            print(f"  - Deleted: {o.name} ({o.type})")
            bpy.data.objects.remove(o, do_unlink=True)
        else:
            kept.append(o)

    if not kept:
        raise RuntimeError("[ERROR] No robot mesh remained after filtering ground/stray objects.")

    # Join multiple robot parts into one clean mesh (preserving UVs and materials)
    with view3d_override():
        bpy.ops.object.select_all(action="DESELECT")
        for o in kept:
            o.select_set(True)
        bpy.context.view_layer.objects.active = kept[0]
        if len(kept) > 1:
            bpy.ops.object.join()
        robot = bpy.context.view_layer.objects.active
        robot.name = "Robot"

        # Remove any loose/stray vertices inside the joined mesh
        bpy.ops.object.mode_set(mode="EDIT")
        bm = bmesh.from_edit_mesh(robot.data)
        loose_verts = [v for v in bm.verts if not v.link_faces]
        if loose_verts:
            bmesh.ops.delete(bm, geom=loose_verts, context="VERTS")
            bmesh.update_edit_mesh(robot.data)
            print(f"  - Removed {len(loose_verts)} loose vertices.")
        bpy.ops.object.mode_set(mode="OBJECT")

        print("[3/6] Applying transforms, setting origin to feet, and scaling to 1.8m...")
        bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    # Set origin to bottom-center (feet) at world (0, 0, 0)
    mn, mx, size = get_world_bbox(robot)
    if size.z <= 1e-5:
        raise RuntimeError("[ERROR] Robot mesh has zero height; cannot scale.")

    center_x = (mn.x + mx.x) * 0.5
    center_y = (mn.y + mx.y) * 0.5
    foot_offset = Vector((-center_x, -center_y, -mn.z))
    for v in robot.data.vertices:
        v.co += foot_offset
    robot.data.update()
    robot.location = (0.0, 0.0, 0.0)

    # Scale uniformly to TARGET_HEIGHT_M (1.8 m)
    scale_factor = TARGET_HEIGHT_M / size.z
    robot.scale = (scale_factor, scale_factor, scale_factor)
    with view3d_override():
        bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)

    # Verify transforms are clean (scale=1, rotation=0)
    robot.rotation_euler = (0.0, 0.0, 0.0)
    robot.scale = (1.0, 1.0, 1.0)

    tris_before = count_triangles(robot)
    print(f"[4/6] Decimating to ~{TARGET_TRIANGLES:,} triangles (current: {tris_before:,})...")
    if tris_before > TARGET_TRIANGLES:
        ratio = max(0.01, min(1.0, TARGET_TRIANGLES / float(tris_before)))
        mod = robot.modifiers.new(name="Decimate_Mixamo", type="DECIMATE")
        mod.decimate_type = "COLLAPSE"
        mod.ratio = ratio
        mod.use_collapse_triangulate = True
        with view3d_override():
            bpy.ops.object.modifier_apply(modifier=mod.name)
    else:
        print("  - Already under target triangle count; skipping decimate.")

    tris_after = count_triangles(robot)

    print("[5/6] Inspecting mesh, materials, and textures:")
    print(f"  - Final triangles : {tris_after:,}")
    print(f"  - Materials ({len(robot.data.materials)}):")
    seen_imgs = set()
    for mat in robot.data.materials:
        if not mat:
            continue
        print(f"      * {mat.name}")
        if mat.use_nodes and mat.node_tree:
            for node in mat.node_tree.nodes:
                if node.type == "TEX_IMAGE" and node.image:
                    seen_imgs.add(node.image)
    print(f"  - Textures ({len(seen_imgs)}):")
    for img in sorted(seen_imgs, key=lambda i: i.name):
        w, h = img.size[0], img.size[1]
        print(f"      * {img.name} ({w}x{h})")

    print(f"[6/6] Exporting FBX and OBJ (Y-up, facing +Z)...")
    bpy.ops.object.select_all(action="DESELECT")
    robot.select_set(True)
    bpy.context.view_layer.objects.active = robot

    # Export FBX with embedded textures for Mixamo
    os.makedirs(os.path.dirname(fbx_path) or ".", exist_ok=True)
    bpy.ops.export_scene.fbx(
        filepath=fbx_path,
        use_selection=True,
        apply_scale_options="FBX_SCALE_ALL",
        axis_forward="Z",
        axis_up="Y",
        use_mesh_modifiers=True,
        path_mode="COPY",
        embed_textures=True,
    )
    print(f"  - Exported FBX: {fbx_path}")

    # Export OBJ backup (supports Blender 4.x wm.obj_export and 3.x export_scene.obj)
    if hasattr(bpy.ops.wm, "obj_export"):
        bpy.ops.wm.obj_export(
            filepath=obj_path,
            export_selected_objects=True,
            forward_axis="Z",
            up_axis="Y",
            export_uv=True,
            export_materials=True,
            path_mode="COPY",
        )
    else:
        bpy.ops.export_scene.obj(
            filepath=obj_path,
            use_selection=True,
            axis_forward="Z",
            axis_up="Y",
            use_uvs=True,
            use_materials=True,
            path_mode="COPY",
        )
    print(f"  - Exported OBJ: {obj_path}")
    print("Done!")


if __name__ == "__main__":
    try:
        main()
    except Exception as err:
        print(f"\n{err}", file=sys.stderr)
        raise
