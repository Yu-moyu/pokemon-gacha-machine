"""临时近景预览：跑完整建模 → 另建一台近景正交相机 → 渲染球罩 + 传送带。

用法：blender.exe -b --factory-startup --python _closeup.py -- <输出png> <宽> <高> <采样> <scale>
"""
import os
import sys
import runpy

import bpy
from mathutils import Vector

PROJ = r"C:\Users\10256\Doubao\chats\2026-12-03\new-chat-4"
os.chdir(PROJ)

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
out = argv[0] if argv else os.path.join(PROJ, "preview_v7_closeup.png")
w = int(argv[1]) if len(argv) > 1 else 1600
h = int(argv[2]) if len(argv) > 2 else 1000
spp = int(argv[3]) if len(argv) > 3 else 128
scale = float(argv[4]) if len(argv) > 4 else 2.35

runpy.run_path(os.path.join(PROJ, "gacha_machine_full.py"), run_name="__main__")

coll = bpy.data.collections.get("06_Camera") or bpy.context.scene.collection
cam_data = bpy.data.cameras.new("CAM_Closeup")
cam_data.type = 'ORTHO'
cam_data.ortho_scale = scale
cam_data.clip_start = 0.1
cam_data.clip_end = 100.0
cam = bpy.data.objects.new("CAM_Closeup", cam_data)
coll.objects.link(cam)
cam.location = Vector((-1.24, -2.80, 2.34))

aim = bpy.data.objects.new("CAM_CloseupTarget", None)
aim.location = Vector((0.12, 0.55, 1.16))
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
sc.cycles.samples = spp
sc.cycles.use_denoising = True
sc.render.filepath = out
bpy.ops.render.render(write_still=True)
print(f"[closeup] {out} {w}x{h} {spp}spp scale {scale}")
