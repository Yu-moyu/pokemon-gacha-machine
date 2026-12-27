"""临时管道近景：跑完整建模 → 另建一台正对"垂直梯管 + 顶部弯头"的正交相机 → 渲染。

用法：blender.exe -b --factory-startup --python _pipeprev.py -- <输出png> <宽> <高> <采样> <scale>
"""
import os
import sys
import runpy

import bpy
from mathutils import Vector

PROJ = r"C:\Users\10256\Doubao\chats\2026-12-03\new-chat-4"
os.chdir(PROJ)

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
out = argv[0] if argv else os.path.join(PROJ, "preview_v12_pipe.png")
w = int(argv[1]) if len(argv) > 1 else 1600
h = int(argv[2]) if len(argv) > 2 else 1200
spp = int(argv[3]) if len(argv) > 3 else 160
scale = float(argv[4]) if len(argv) > 4 else 2.80

runpy.run_path(os.path.join(PROJ, "gacha_machine_full.py"), run_name="__main__")

coll = bpy.data.collections.get("06_Camera") or bpy.context.scene.collection
cam_data = bpy.data.cameras.new("CAM_Pipe")
cam_data.type = 'ORTHO'
cam_data.ortho_scale = scale
cam_data.clip_start = 0.1
cam_data.clip_end = 100.0
cam = bpy.data.objects.new("CAM_Pipe", cam_data)
coll.objects.link(cam)
cam.location = Vector((2.55, -2.70, 2.35))

aim = bpy.data.objects.new("CAM_PipeTarget", None)
aim.location = Vector((1.20, 1.02, 1.44))
coll.objects.link(aim)
con = cam.constraints.new('TRACK_TO')
con.target = aim
con.track_axis = 'TRACK_NEGATIVE_Z'
con.up_axis = 'UP_Y'

sc = bpy.context.scene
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
sc.cycles.use_denoising = True
sc.render.filepath = out
bpy.ops.render.render(write_still=True)
print(f"[pipe] {out} {w}x{h} {spp}spp scale {scale}")

