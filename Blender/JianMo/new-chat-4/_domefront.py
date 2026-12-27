"""临时球罩正面近景：跑完整建模 → 正对 -Y 的平行相机拍球罩三行字 → 渲染。

用法：blender.exe -b --factory-startup --python _domefront.py -- <输出png> <宽> <高> <采样> <scale>
"""
import os
import sys
import runpy
import math

import bpy
from mathutils import Vector

PROJ = r"C:\Users\10256\Doubao\chats\2026-12-03\new-chat-4"
os.chdir(PROJ)

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
out = argv[0] if argv else os.path.join(PROJ, "preview_v12_dome.png")
w = int(argv[1]) if len(argv) > 1 else 1400
h = int(argv[2]) if len(argv) > 2 else 1000
spp = int(argv[3]) if len(argv) > 3 else 160
scale = float(argv[4]) if len(argv) > 4 else 1.36

runpy.run_path(os.path.join(PROJ, "gacha_machine_full.py"), run_name="__main__")

coll = bpy.data.collections.get("06_Camera") or bpy.context.scene.collection
cam_data = bpy.data.cameras.new("CAM_DomeFront")
cam_data.type = 'ORTHO'
cam_data.ortho_scale = scale
cam_data.clip_start = 0.1
cam_data.clip_end = 100.0
cam = bpy.data.objects.new("CAM_DomeFront", cam_data)
coll.objects.link(cam)
cam.location = Vector((0.0, -4.20, 1.56))

# 正对 +Y 的机位直接写死旋转（绕 X 90°：-Z 指向 +Y、+Y 指向 +Z），
# 不用 TRACK_TO——目标正好在视线上时 up 轴退化，画面会带一点莫名其妙的滚转。
cam.rotation_euler = (math.radians(90.0), 0.0, 0.0)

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
print(f"[dome] {out} {w}x{h} {spp}spp scale {scale}")



