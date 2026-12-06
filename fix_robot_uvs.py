import json
import struct
import numpy as np


def read_glb(path):
    with open(path, "rb") as f:
        magic, ver, total_len = struct.unpack("<III", f.read(12))
        assert magic == 0x46546C67, f"Invalid GLB: {path}"
        j_len, j_type = struct.unpack("<II", f.read(8))
        assert j_type == 0x4E4F534A
        gltf = json.loads(f.read(j_len).decode("utf-8"))
        b_len, b_type = struct.unpack("<II", f.read(8))
        assert b_type == 0x004E4942
        bin_data = f.read(b_len)
    return gltf, bytearray(bin_data)


def read_accessor(gltf, bin_data, acc_idx):
    acc = gltf["accessors"][acc_idx]
    bv = gltf["bufferViews"][acc["bufferView"]]
    offset = bv.get("byteOffset", 0) + acc.get("byteOffset", 0)
    count = acc["count"]
    comp_map = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4}
    ncomp = comp_map[acc["type"]]
    dtype_map = {5126: np.float32, 5123: np.uint16, 5125: np.uint32, 5121: np.uint8}
    dt = dtype_map[acc["componentType"]]
    stride = bv.get("byteStride")
    if stride and stride != ncomp * np.dtype(dt).itemsize:
        arr = np.empty((count, ncomp), dtype=dt)
        item_sz = ncomp * np.dtype(dt).itemsize
        for i in range(count):
            start = offset + i * stride
            arr[i] = np.frombuffer(bin_data[start : start + item_sz], dtype=dt)
        return arr
    total = count * ncomp * np.dtype(dt).itemsize
    return np.frombuffer(bin_data[offset : offset + total], dtype=dt).reshape((count, ncomp)).copy()


def main():
    src_path = r"c:\Users\heman\Desktop\Aerolatte\Gemini_Generated_Image_t86v9qt86v9qt86v.glb"
    dst_path = r"c:\Users\heman\Desktop\Aerolatte\assets\robot\robot.glb"

    src_gltf, src_bin = read_glb(src_path)
    dst_gltf, dst_bin = read_glb(dst_path)

    src_attrs = src_gltf["meshes"][0]["primitives"][0]["attributes"]
    dst_attrs = dst_gltf["meshes"][0]["primitives"][0]["attributes"]

    src_pos = read_accessor(src_gltf, src_bin, src_attrs["POSITION"]).astype(np.float32)
    src_uv = read_accessor(src_gltf, src_bin, src_attrs["TEXCOORD_0"]).astype(np.float32)
    dst_pos = read_accessor(dst_gltf, dst_bin, dst_attrs["POSITION"]).astype(np.float32)

    # Normalize both point clouds to [0, 1]^3 bounding box so scale/origin match
    s_min, s_max = src_pos.min(axis=0), src_pos.max(axis=0)
    d_min, d_max = dst_pos.min(axis=0), dst_pos.max(axis=0)
    src_n = (src_pos - s_min) / np.maximum(1e-6, s_max - s_min)
    dst_n = (dst_pos - d_min) / np.maximum(1e-6, d_max - d_min)

    # Fast spatial voxel hash grid for nearest-neighbor UV lookup
    GRID = 96
    s_cell = np.clip((src_n * GRID).astype(np.int32), 0, GRID - 1)
    buckets = {}
    for idx, (cx, cy, cz) in enumerate(s_cell):
        key = (int(cx), int(cy), int(cz))
        buckets.setdefault(key, []).append(idx)

    d_cell = np.clip((dst_n * GRID).astype(np.int32), 0, GRID - 1)
    out_uv = np.zeros((len(dst_n), 2), dtype=np.float32)

    for i, (cx, cy, cz) in enumerate(d_cell):
        cx, cy, cz = int(cx), int(cy), int(cz)
        cands = []
        for rad in (0, 1, 2, 4):
            for dx in range(-rad, rad + 1):
                for dy in range(-rad, rad + 1):
                    for dz in range(-rad, rad + 1):
                        pts_i = buckets.get((cx + dx, cy + dy, cz + dz))
                        if pts_i:
                            cands.extend(pts_i)
            if cands:
                break
        if cands:
            c_arr = np.array(cands, dtype=np.int32)
            diff = src_n[c_arr] - dst_n[i]
            best = c_arr[int(np.argmin(np.sum(diff * diff, axis=1)))]
            out_uv[i] = src_uv[best]
        else:
            diff = src_n - dst_n[i]
            best = int(np.argmin(np.sum(diff * diff, axis=1)))
            out_uv[i] = src_uv[best]

    # Pad binary buffer to 4-byte boundary and append TEXCOORD_0
    while len(dst_bin) % 4 != 0:
        dst_bin.append(0)
    uv_offset = len(dst_bin)
    uv_bytes = out_uv.tobytes()
    dst_bin.extend(uv_bytes)

    bv_idx = len(dst_gltf["bufferViews"])
    dst_gltf["bufferViews"].append({
        "buffer": 0,
        "byteOffset": uv_offset,
        "byteLength": len(uv_bytes),
        "target": 34962,
    })

    acc_idx = len(dst_gltf["accessors"])
    uv_min = [float(out_uv[:, 0].min()), float(out_uv[:, 1].min())]
    uv_max = [float(out_uv[:, 0].max()), float(out_uv[:, 1].max())]
    dst_gltf["accessors"].append({
        "bufferView": bv_idx,
        "componentType": 5126,
        "count": len(out_uv),
        "type": "VEC2",
        "min": uv_min,
        "max": uv_max,
    })

    dst_attrs["TEXCOORD_0"] = acc_idx
    dst_gltf["buffers"][0]["byteLength"] = len(dst_bin)

    # Fix texCoord: -1 -> 0 on all textures in materials
    for mat in dst_gltf.get("materials", []):
        pbr = mat.get("pbrMetallicRoughness", {})
        for k in ("baseColorTexture", "metallicRoughnessTexture"):
            if k in pbr and pbr[k]:
                pbr[k]["texCoord"] = 0
        for k in ("normalTexture", "occlusionTexture", "emissiveTexture"):
            if k in mat and mat[k]:
                mat[k]["texCoord"] = 0

    json_bytes = json.dumps(dst_gltf, separators=(",", ":")).encode("utf-8")
    while len(json_bytes) % 4 != 0:
        json_bytes += b" "
    while len(dst_bin) % 4 != 0:
        dst_bin.append(0)

    total_len = 12 + 8 + len(json_bytes) + 8 + len(dst_bin)
    with open(dst_path, "wb") as f:
        f.write(struct.pack("<III", 0x46546C67, 2, total_len))
        f.write(struct.pack("<II", len(json_bytes), 0x4E4F534A))
        f.write(json_bytes)
        f.write(struct.pack("<II", len(dst_bin), 0x004E4942))
        f.write(dst_bin)

    print(f"SUCCESS: Patched {dst_path} with TEXCOORD_0 ({len(out_uv)} UVs) and texCoord=0.")


if __name__ == "__main__":
    main()
