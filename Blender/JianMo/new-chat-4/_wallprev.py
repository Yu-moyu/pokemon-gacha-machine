"""临时后墙立面：正对后墙的正交相机，专门看三根框架柱通高和 0.2 檐口。

用法：blender.exe -b --factory-startup --python _wallprev.py -- <输出png> <宽> <高> <采样> <scale>
"""
import os
import sys
import runpy

import bpy
from mathutils import Vector

PROJ = r"C:\Users\10256\Doubao\chats\2026-12-03\new-chat-4"
os.chdir(PROJ)

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
out = argv[0] if argv else os.path.join(PROJ, "preview_v17_wall.png")
w = int(argv[1]) if len(argv) > 1 else 1100
h = int(argv[2]) if len(argv) > 2 else 700
spp = int(argv[3]) if len(argv) > 3 else 96
scale = float(argv[4]) if len(argv) > 4 else 6.6

runpy.run_path(os.path.join(PROJ, "gacha_machine_full.py"), run_name="__main__")

sc = bpy.context.scene
coll = bpy.data.collections.get("06_Camera") or sc.collection
cd = bpy.data.cameras.new("CAM_Wall")
cd.type = 'ORTHO'
cd.ortho_scale = scale
cd.clip_start = 0.1
cd.clip_end = 100.0
cam = bpy.data.objects.new("CAM_Wall", cd)
coll.objects.link(cam)
cam.location = Vector((0.0, -4.20, 1.62))
cam.rotation_euler = (1.5707963, 0.0, 0.0)
sc.camera = cam

sc.render.resolution_x = w
sc.render.resolution_y = h
sc.render.resolution_percentage = 100
_vt = getattr(sc, "compositing_node_group", None) or getattr(sc, "node_tree", None)
if _vt is not None:
    _vb = 90.0 * (w / 1600.0)
    for _n in _vt.nodes:
        if _n.type == 'BLUR':
            _n.inputs["Size"].default_value = (_vb, _vb)
sc.cycles.samples = spp
sc.render.filepath = out
bpy.ops.render.render(write_still=True)
print(f"[WALL] {out} {w}x{h}@{spp}")
