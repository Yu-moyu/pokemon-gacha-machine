"""临时存盘脚本：跑完整建模 → 材质加 fake user → 打包贴图 → 存 .blend。"""
import os
import runpy

import bpy

PROJ = r"C:\Users\10256\Doubao\chats\2026-12-03\new-chat-4"
os.chdir(PROJ)

runpy.run_path(os.path.join(PROJ, "gacha_machine_full.py"), run_name="__main__")

for mat in bpy.data.materials:
    mat.use_fake_user = True

try:
    bpy.ops.file.pack_all()
except Exception as exc:      # 贴图缺失时不要挡住存盘
    print(f"[save] pack_all 跳过：{exc}")

path = os.path.join(PROJ, "gacha_machine.blend")
bpy.ops.wm.save_as_mainfile(filepath=path, compress=True)
print(f"[save] {path}")
print(f"[save] 物体 {len(bpy.data.objects)}  材质 {len(bpy.data.materials)}")
