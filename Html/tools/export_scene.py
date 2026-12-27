# 导出扭蛋机场景为 GLB
# 用法：
#   blender.exe -b --factory-startup --python export_scene.py -- <源.blend> <输出.glb> <输出_dome_pile.json>
# 说明：只读打开源文件，不保存源文件。
import bpy, sys, os, json

argv = sys.argv[sys.argv.index("--") + 1:]
SRC, OUT_GLB, OUT_PILE = argv[0], argv[1], argv[2]

bpy.ops.wm.open_mainfile(filepath=SRC)

# 1) 记录球罩里 70 颗球的落稳位置，然后删掉全部 PB_ 精灵球（网页里改成动态实例）
pile = []
for ob in list(bpy.data.objects):
    if ob.name.startswith("PB_"):
        if ob.name.startswith("PB_Dome_"):
            x, y, z = (round(v, 4) for v in ob.matrix_world.translation)
            # loc = Blender 坐标（Z 朝上）；three = 换算好的 three.js 坐标（Y 朝上）
            pile.append({"name": ob.name, "loc": [x, y, z], "three": [x, z, round(-y, 4)]})
        bpy.data.objects.remove(ob, do_unlink=True)
pile.sort(key=lambda d: d["loc"][2])          # 按高度从低到高排
with open(OUT_PILE, "w", encoding="utf-8") as f:
    json.dump(pile, f, ensure_ascii=False, indent=1)

# 2) 修复海报材质（否则导出来是一块空白）
#    原材质用 Generated 坐标 + XYZ 交换取 UV，glTF 导不出来。
#    这里把同样的 UV 直接写进网格的 UV 层，再把材质接回普通 UV。
ob = bpy.data.objects.get("EN_PosterArt")
if ob and ob.type == 'MESH':
    me = ob.data
    xs = [v.co.x for v in me.vertices]
    zs = [v.co.z for v in me.vertices]
    minx, maxx = min(xs), max(xs)
    minz, maxz = min(zs), max(zs)
    uv = me.uv_layers[0] if len(me.uv_layers) else me.uv_layers.new(name="UVMap")
    uv.active = True
    uv.active_render = True
    for poly in me.polygons:
        for li in poly.loop_indices:
            co = me.vertices[me.loops[li].vertex_index].co
            gx = (co.x - minx) / (maxx - minx)
            gz = (co.z - minz) / (maxz - minz)
            uv.data[li].uv = (0.5 * gx + 0.25, 0.5 * gz + 0.25)
    mat = bpy.data.materials.get("M_Poster")
    if mat and mat.use_nodes:
        nt = mat.node_tree
        tex = next((n for n in nt.nodes if n.type == 'TEX_IMAGE'), None)
        bsdf = next((n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED'), None)
        if tex and bsdf:
            for l in list(tex.inputs["Vector"].links):
                nt.links.remove(l)
            for l in list(bsdf.inputs["Base Color"].links):
                nt.links.remove(l)
            nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])

# 3) 贴图降到 1024（导出时转 WebP）
for img in bpy.data.images:
    if img.size[0] > 1024 and img.size[1] > 1024:
        img.scale(1024, 1024)

# 4) 导出
bpy.ops.export_scene.gltf(
    filepath=OUT_GLB,
    export_format='GLB',
    use_selection=False,
    export_apply=True,
    export_yup=True,
    export_animations=False,
    export_cameras=False,
    export_lights=False,
    export_materials='EXPORT',
    export_image_format='WEBP',
    export_image_quality=85,
)

# 5) 统计
tris = 0
for ob in bpy.data.objects:
    if ob.type == 'MESH':
        ob.data.calc_loop_triangles()
        tris += len(ob.data.loop_triangles)
print("[scene] 物体 %d  网格 %d  材质 %d  三角面 %d  文件 %.2f MB" % (
    len(bpy.data.objects),
    sum(1 for o in bpy.data.objects if o.type == 'MESH'),
    len(bpy.data.materials), tris, os.path.getsize(OUT_GLB) / 1048576))
print("[scene] dome_pile.json 记录 %d 颗球" % len(pile))
