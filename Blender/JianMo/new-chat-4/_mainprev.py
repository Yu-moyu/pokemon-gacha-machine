"""临时主相机预览：跑完整建模 → 用场景自带 CAM_Main 渲染。"""
import os
import sys
import runpy

import bpy

PROJ = r"C:\Users\10256\Doubao\chats\2026-12-03\new-chat-4"
os.chdir(PROJ)

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
out = argv[0] if argv else os.path.join(PROJ, "preview_v7.png")
w = int(argv[1]) if len(argv) > 1 else 1600
h = int(argv[2]) if len(argv) > 2 else 900
spp = int(argv[3]) if len(argv) > 3 else 128

runpy.run_path(os.path.join(PROJ, "gacha_machine_full.py"), run_name="__main__")

sc = bpy.context.scene
sc.render.resolution_x = w
sc.render.resolution_y = h
sc.render.resolution_percentage = 100
# 暗角 Blur 跟画宽换算（主脚本按 3840 宽算成 216），预览要按自己的宽度重算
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
print(f"[main] {out} {w}x{h} {spp}spp")
