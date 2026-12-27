# 导出精灵球（高模带开合动画 + 低模用于实例化）
# 用法：
#   blender.exe -b --factory-startup --python export_ball.py -- <普通球.blend> <输出目录>
# 产物：pokeball_hi.glb（带 standard_OpenClose 动画）、pokeball_lo.glb（无动画，低面数）
import bpy, sys, os
from mathutils import Matrix

argv = sys.argv[sys.argv.index("--") + 1:]
SRC, OUT_DIR = argv[0], argv[1]
os.makedirs(OUT_DIR, exist_ok=True)

bpy.ops.wm.open_mainfile(filepath=SRC)


def normalize_to_unit_radius():
    """网格数据本来就是"半径 1.0"的尺寸，根节点缩放 0.72 只是把它缩小。
    所以只要把根节点缩放改成 1.0，球半径就正好 = 1.0（按钮和铰链凸出到 1.11）。
    这样网页里只要 scale.setScalar(目标半径) 就行。"""
    root = bpy.data.objects["Pokeball_standard"]
    root.scale = (1.0, 1.0, 1.0)


def tri_count(ob):
    ob.data.calc_loop_triangles()
    return len(ob.data.loop_triangles)


# ---------- 高模：原样导出，带开合动画 ----------
normalize_to_unit_radius()
hi_path = os.path.join(OUT_DIR, "pokeball_hi.glb")
bpy.ops.export_scene.gltf(
    filepath=hi_path,
    export_format='GLB',
    use_selection=False,
    export_apply=False,
    export_yup=True,
    export_animations=True,
    export_animation_mode='ACTIONS',
    export_force_sampling=True,
    export_frame_range=False,          # 用动作自己的 0–60 帧，不要用场景帧范围
    export_optimize_animation_size=False,
    export_materials='EXPORT',
    export_image_format='WEBP',
)
print("[ball] hi 三角面 %d  文件 %.2f MB  动作 %s" % (
    tri_count(bpy.data.objects["standard_Base"]) + tri_count(bpy.data.objects["standard_Lid"]),
    os.path.getsize(hi_path) / 1048576,
    [a.name for a in bpy.data.actions]))

# ---------- 低模：减面 + 合并，不带动画 ----------
for name in ("standard_Base", "standard_Lid"):
    ob = bpy.data.objects[name]
    m = ob.modifiers.new("Dec", 'DECIMATE')
    m.ratio = 0.10
    bpy.context.view_layer.objects.active = ob
    bpy.ops.object.modifier_apply(modifier=m.name)

base = bpy.data.objects["standard_Base"]
lid = bpy.data.objects["standard_Lid"]
for o in bpy.data.objects:
    o.select_set(False)
base.select_set(True)
lid.select_set(True)
bpy.context.view_layer.objects.active = base
bpy.ops.object.join()                  # 合并成一个网格（保留 6 个材质）

# 去掉空物体层级，只留一个网格
for o in bpy.data.objects:
    o.select_set(False)
for name in ("Pokeball_standard", "standard_BaseRoot", "standard_LidPivot"):
    ob = bpy.data.objects.get(name)
    if ob:
        bpy.data.objects.remove(ob, do_unlink=True)
for a in list(bpy.data.actions):
    bpy.data.actions.remove(a)

lo_path = os.path.join(OUT_DIR, "pokeball_lo.glb")
bpy.ops.export_scene.gltf(
    filepath=lo_path,
    export_format='GLB',
    use_selection=False,
    export_apply=False,
    export_yup=True,
    export_animations=False,
    export_materials='EXPORT',
    export_image_format='WEBP',
)
print("[ball] lo 三角面 %d  文件 %.2f MB  材质 %s" % (
    tri_count(base), os.path.getsize(lo_path) / 1048576,
    [s.material.name for s in base.material_slots if s.material]))
