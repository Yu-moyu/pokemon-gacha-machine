# -*- coding: utf-8 -*-
"""
=====================================================================
 宝可梦扭蛋机 · 玩具风微缩场景（程序化建模脚本 · 完整版）
---------------------------------------------------------------------
 适用版本：Blender 4.2 LTS 及以上（4.2 / 4.5 / 5.x 均可运行）
 运行方式：
     ① Blender → Scripting 标签页 → Open 打开本文件 → Run Script（Alt+P）
     ② 或命令行：blender -b --factory-startup --python gacha_machine_full.py
 随机种子：SEED = 42 —— 所有随机旋转、球罩撒点都在这个种子下复现，
           同一份代码每次生成的摆位完全一致。
 贴图（可选，没有也能跑）：按顺序找
     ① <本 .blend 同级>/textures/
     ② D:/NewStudy/Dobao-idea/Pokem/Blender/textures/
     可用文件：tex_pokeball.png / tex_cabinet.png / tex_floor.png /
               tex_wall.png / tex_belt.png / tex_lab_wall.png
     运行时逐条打印每个材质实际用了哪张贴图，或“使用备用颜色”。
 坐标约定：单位米；X 向右、Y 向后（远离相机）、Z 向上
           地面 z = 0；扭蛋机位于原点，正面朝 -Y
 所有尺寸写法：长(X) × 宽(Y) × 高(Z)，位置为物体中心坐标
 脚本结构：① 工具函数 → ② 材质 → ③ 扭蛋机主体 → ④ 精灵球 → ⑤ 传送带
           → ⑥ 环境 → ⑦ 灯光 → ⑧ 相机 → ⑨ 渲染与合成 → ⑩ 贴图接口 → ⑪ 自检
 依赖：只用 Blender 自带模块（bpy / bmesh / mathutils）与内置库 math / random / os，
       不加载任何外部模型文件。
=====================================================================
"""

import bpy
import bmesh
import math
import os
import random
from mathutils import Vector, Matrix, Quaternion

# =====================================================================
# 0. 全局常量（改这里就能整体调整比例）
# =====================================================================
SEED = 42
random.seed(SEED)

BALL_R        = 0.075     # 精灵球标准半径（共享网格以此尺寸构建，所有标准球都用它）
DOME_Z        = 1.55      # 球罩球心高度
DOME_R        = 0.52      # 球罩半径（直径 1.04，明显大于机身 0.72）
DOME_SQUASH   = 1.0       # 球罩 Z 向拉伸：这一版是正球，不再压扁
GLASS_THICK   = 0.004     # 球罩玻璃壁厚（0.006 → 0.004：壁越薄，折射错位和内壁反射越轻）
DOME_MIN_DIST = 0.145     # 球罩内任意两球球心最小间距（0.145 < 2R，两球压 5 mm 咬在一起）
# 68 号备注（为什么球心允许半径是 0.469 而不是内壁 0.514）：
#   球罩内壁半径 0.516、精灵球半径 0.075，若要求球"完全"贴在壁内（球心 ≤ 0.441），
#   0.35 m 高的下半部最多只能放 49 个；要装到 70 个，球必须压在玻璃上，
#   所以球心允许到 0.469（玻璃外最多露 3 cm，正是"贴满玻璃"的观感），
#   同时仍满足"球心位于半径 0.49 球体内"这条规格。
DOME_CLEAR     = 0.469    # 球心允许的最大半径（相对球罩球心）
DOME_FILL_Z0   = 1.150    # 撒点起始高度（球罩下半部）
DOME_FILL_Z1   = 1.520    # 堆顶高度：限到 1.50 只塞得下 69 颗，抬到 1.52 正好 70 颗
DOME_TARGET    = 70       # 球罩内目标球数
DOME_BALL_TILT = 60.0     # 球罩内球的 +Z（红半球）与径向的最大夹角（度）

BODY_Z0, BODY_Z1 = 0.18, 0.98          # 柜体下沿 / 上沿（高 0.80）
BODY_HX0, BODY_HY0 = 0.36, 0.29        # 柜体底面半宽 / 半深（0.72 × 0.58）
BODY_HX1, BODY_HY1 = 0.33, 0.27        # 柜体顶面半宽 / 半深（0.66 × 0.54）

PLINTH_TOP = 0.08                      # 大基座顶面高度：站在基座上的物件要抬这么高
PLINTH_CX, PLINTH_CY = 0.2, 0.5         # 大基座中心（XY）

MATS = {}
_CACHE = {"pokeball_mesh": None, "smooth_queue": []}


# =====================================================================
# 1. 工具函数
# =====================================================================
def reset_scene():
    """清空场景与孤立数据，保证脚本可反复运行。"""
    obj = getattr(bpy.context, "object", None)
    if obj is not None and obj.mode != 'OBJECT':
        bpy.ops.object.mode_set(mode='OBJECT')

    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o, do_unlink=True)
    for c in list(bpy.data.collections):
        bpy.data.collections.remove(c)
    for blocks in (bpy.data.meshes, bpy.data.curves, bpy.data.materials,
                   bpy.data.lights, bpy.data.cameras, bpy.data.images):
        for b in list(blocks):
            if b.users == 0:
                blocks.remove(b)

    _CACHE["pokeball_mesh"] = None
    _CACHE["smooth_queue"].clear()


def get_collection(name):
    """取得（不存在则新建）一级集合。"""
    coll = bpy.data.collections.get(name)
    if coll is None:
        coll = bpy.data.collections.new(name)
        bpy.context.scene.collection.children.link(coll)
    return coll


def link_object(name, data, coll):
    """用数据 API 创建物体并放进指定集合。"""
    obj = bpy.data.objects.new(name, data)
    coll.objects.link(obj)
    return obj


def mesh_from_bmesh(name, bm, smooth=False):
    """bmesh → mesh 数据块。"""
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    if smooth:
        for poly in me.polygons:
            poly.use_smooth = True
    me.update()
    return me


def assign_material(obj, mat):
    """给物体（网格或文字）赋单一材质。"""
    if mat is None:
        return
    data = obj.data
    data.materials.clear()
    data.materials.append(mat)


def add_bevel(obj, width, segments=3, angle_deg=30.0):
    """圆润倒角修改器；宽度自动夹紧，避免薄板倒角翻面。"""
    if width <= 0.0:
        return None
    mod = obj.modifiers.new("Bevel", 'BEVEL')
    mod.width = width
    mod.segments = segments
    mod.limit_method = 'ANGLE'
    mod.angle_limit = math.radians(angle_deg)
    mod.miter_outer = 'MITER_ARC'
    mod.use_clamp_overlap = True
    return mod


def add_solidify(obj, thickness, offset=-1.0):
    """给开口薄壳加厚（玻璃罩用，offset=-1 表示向内加厚）。"""
    mod = obj.modifiers.new("Solidify", 'SOLIDIFY')
    mod.thickness = thickness
    mod.offset = offset
    mod.use_rim = True
    return mod


def queue_smooth(obj):
    """登记到平滑队列，最后统一执行 shade_smooth_by_angle（比逐个调用快得多）。"""
    if obj.type == 'MESH':
        _CACHE["smooth_queue"].append(obj)


def deselect_all():
    """取消全部选择。

    Blender 5.x 的 view_layer.objects 迭代里偶尔会混进 None（新建对象还没同步），
    直接 o.select_set 会炸，所以这里逐个判空 + 兜住失效引用。
    """
    vl = bpy.context.view_layer
    for o in list(vl.objects):
        if o is None:
            continue
        try:
            o.select_set(False)
        except (ReferenceError, RuntimeError):
            continue


def apply_smooth_queue(angle_deg=30.0):
    """一次性对全部网格执行「按角度平滑」（Blender 4.1+ 的 shade_smooth_by_angle）。"""
    queue = []
    for o in _CACHE["smooth_queue"]:
        try:
            if o.name in bpy.context.view_layer.objects:
                queue.append(o)
        except ReferenceError:      # 已被删除的临时件（如布尔刀具）
            continue
    if not queue:
        return
    vl = bpy.context.view_layer
    deselect_all()
    for o in queue:
        o.select_set(True)
    vl.objects.active = queue[0]
    try:
        bpy.ops.object.shade_smooth_by_angle(angle=math.radians(angle_deg))
    except Exception:
        for o in queue:
            for poly in o.data.polygons:
                poly.use_smooth = True
            if hasattr(o.data, "use_auto_smooth"):
                o.data.use_auto_smooth = True
                o.data.auto_smooth_angle = math.radians(angle_deg)
    _CACHE["smooth_queue"].clear()


# ------------------------------ 基础体块 ------------------------------
def make_box(name, size, loc, mat, coll, bevel=0.02, segments=3, rot=(0, 0, 0)):
    """盒体：cube → 倒角（Width 夹紧到最小边长的 45%）。"""
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    for v in bm.verts:
        v.co.x *= size[0]
        v.co.y *= size[1]
        v.co.z *= size[2]
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    me = mesh_from_bmesh(name, bm)
    obj = link_object(name, me, coll)
    obj.location = loc
    obj.rotation_euler = rot
    assign_material(obj, mat)

    if bevel > 0.0:
        add_bevel(obj, min(bevel, 0.45 * min(size)), segments)
    queue_smooth(obj)
    return obj


def make_cylinder(name, radius, depth, loc, mat, coll,
                  vertices=48, rot=(0, 0, 0), bevel=0.0, segments=2, caps=True):
    """圆柱 / 圆盘：默认轴向 +Z，rot 可改朝向；caps=False 得到开口圆筒（玻璃管用）。"""
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=caps, cap_tris=False, segments=vertices,
                          radius1=radius, radius2=radius, depth=depth)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    me = mesh_from_bmesh(name, bm)
    obj = link_object(name, me, coll)
    obj.location = loc
    obj.rotation_euler = rot
    assign_material(obj, mat)

    if bevel > 0.0:
        add_bevel(obj, min(bevel, 0.45 * min(radius, depth * 0.5)), segments)
    queue_smooth(obj)
    return obj


def make_sphere(name, radius, loc, mat, coll, u=48, v=24, scale=(1.0, 1.0, 1.0)):
    """UV 球，可按轴缩放成椭球（缩放烘焙进顶点，物体缩放保持 1）。"""
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=u, v_segments=v, radius=radius)
    for vert in bm.verts:
        vert.co.x *= scale[0]
        vert.co.y *= scale[1]
        vert.co.z *= scale[2]
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    me = mesh_from_bmesh(name, bm, smooth=True)
    obj = link_object(name, me, coll)
    obj.location = loc
    assign_material(obj, mat)
    queue_smooth(obj)
    return obj


def _add_torus_to_bm(bm, major_r, minor_r, matrix, major_seg=48, minor_seg=12):
    """在给定 bmesh 中生成一圈环面，返回新面列表。"""
    rings = []
    for i in range(major_seg):
        a = 2.0 * math.pi * i / major_seg
        ca, sa = math.cos(a), math.sin(a)
        ring = []
        for j in range(minor_seg):
            b = 2.0 * math.pi * j / minor_seg
            rr = major_r + minor_r * math.cos(b)
            co = Vector((rr * ca, rr * sa, minor_r * math.sin(b)))
            ring.append(bm.verts.new(matrix @ co))
        rings.append(ring)

    faces = []
    for i in range(major_seg):
        ra, rb = rings[i], rings[(i + 1) % major_seg]
        for j in range(minor_seg):
            j2 = (j + 1) % minor_seg
            faces.append(bm.faces.new((ra[j], ra[j2], rb[j2], rb[j])))
    return faces


def make_torus(name, major_r, minor_r, loc, mat, coll, rot=(0, 0, 0),
               major_seg=48, minor_seg=12):
    """金属压环 / 接头圆环。"""
    bm = bmesh.new()
    _add_torus_to_bm(bm, major_r, minor_r, Matrix.Identity(4), major_seg, minor_seg)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    me = mesh_from_bmesh(name, bm, smooth=True)
    obj = link_object(name, me, coll)
    obj.location = loc
    obj.rotation_euler = rot
    assign_material(obj, mat)
    queue_smooth(obj)
    return obj


def _make_copper_windings(name, center, turns, major, minor, step, coll):
    """漆包线绕组：turns 圈环面并成一个网格（10 圈只用 1 个物体，不炸物体数）。

    参数照工单走 major 0.094 / minor 0.003；放的位置在每组 teal 环体上方
    那段裸玻璃上——0.094 正好卡在玻璃外壁 (0.075) 和磁块内表面 (0.079) 之外，
    又不会钻进 teal 环体里看不见。
    """
    bm = bmesh.new()
    for k in range(turns):
        m = Matrix.Translation((center[0], center[1], center[2] + k * step))
        _add_torus_to_bm(bm, major, minor, m, major_seg=48, minor_seg=8)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    obj = link_object(name, mesh_from_bmesh(name, bm, smooth=True), coll)
    assign_material(obj, MATS["M_Copper"])
    queue_smooth(obj)
    return obj


def make_text(name, body, size, extrude, loc, rot, mat, coll,
              align_x='CENTER', align_y='CENTER'):
    """文字对象：默认面朝 +Z，rot=(90°,0,0) 后面朝 -Y。"""
    cu = bpy.data.curves.new(name, type='FONT')
    cu.body = body
    cu.size = size
    cu.extrude = extrude
    cu.bevel_depth = extrude * 0.12          # 字口微倒角，避免生硬直角
    cu.bevel_resolution = 2
    cu.align_x = align_x
    cu.align_y = align_y
    cu.resolution_u = 4

    obj = bpy.data.objects.new(name, cu)
    coll.objects.link(obj)
    obj.location = loc
    obj.rotation_euler = rot
    assign_material(obj, mat)
    return obj


# ---------------------------- 贝塞尔管道 ----------------------------
def _catmull_handles(pts):
    """按 Catmull-Rom 规则生成对称手柄，保证曲线与取样公式完全一致。"""
    n = len(pts)
    handles = []
    for i in range(n):
        prev = pts[0] - (pts[1] - pts[0]) * 0.5 if i == 0 else pts[i - 1]
        nxt = pts[-1] + (pts[-1] - pts[-2]) * 0.5 if i == n - 1 else pts[i + 1]
        tangent = (nxt - prev) / 6.0
        handles.append((pts[i] - tangent, pts[i] + tangent))
    return handles


def _cubic(p0, p1, p2, p3, t):
    mt = 1.0 - t
    return p0 * (mt ** 3) + p1 * (3 * mt * mt * t) + p2 * (3 * mt * t * t) + p3 * (t ** 3)


def curve_point(pts, handles, t):
    """取管道曲线上参数 t∈[0,1] 的点（用于摆放管内精灵球与接头）。"""
    n = len(pts) - 1
    tt = min(max(t, 0.0), 1.0) * n
    i = min(int(tt), n - 1)
    u = tt - i
    return _cubic(pts[i], handles[i][1], handles[i + 1][0], pts[i + 1], u)


def curve_tangent(pts, handles, t):
    """取管道曲线切线，用来对齐金属接头 / 法兰。"""
    n = len(pts) - 1
    tt = min(max(t, 0.0), 1.0) * n
    i = min(int(tt), n - 1)
    u = tt - i
    p0, p1 = pts[i], handles[i][1]
    p2, p3 = handles[i + 1][0], pts[i + 1]
    mt = 1.0 - u
    d = (p1 - p0) * (3 * mt * mt) + (p2 - p1) * (6 * mt * u) + (p3 - p2) * (3 * u * u)
    return d.normalized() if d.length > 1e-9 else (pts[i + 1] - pts[i]).normalized()


def z_to_euler(direction):
    """把 +Z 轴旋到指定方向的欧拉角（圆柱 / 环面定向用）。"""
    return Vector((0.0, 0.0, 1.0)).rotation_difference(direction).to_euler()


def make_bezier_tube(name, points, bevel_depth, mat, coll, res_u=16, bevel_res=6):
    """贝塞尔曲线 → bevel_depth → 转网格，返回 (物体, 控制点, 手柄)。"""
    pts = [Vector(p) for p in points]
    handles = _catmull_handles(pts)

    cu = bpy.data.curves.new(name + "_Curve", 'CURVE')
    cu.dimensions = '3D'
    cu.resolution_u = res_u
    cu.bevel_depth = bevel_depth
    cu.bevel_resolution = bevel_res
    cu.use_fill_caps = True

    spline = cu.splines.new('BEZIER')
    spline.bezier_points.add(len(pts) - 1)
    for i, bp in enumerate(spline.bezier_points):
        bp.co = pts[i]
        bp.handle_left_type = 'FREE'
        bp.handle_right_type = 'FREE'
        bp.handle_left = handles[i][0]
        bp.handle_right = handles[i][1]

    tmp = bpy.data.objects.new(name + "_Tmp", cu)
    coll.objects.link(tmp)

    # 数据 API 转网格（后台模式同样可用）
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(tmp.evaluated_get(dg))
    me.name = name + "_Mesh"
    obj = bpy.data.objects.new(name, me)
    coll.objects.link(obj)

    bpy.data.objects.remove(tmp, do_unlink=True)
    bpy.data.curves.remove(cu)

    assign_material(obj, mat)
    queue_smooth(obj)
    return obj, pts, handles


# ---------------------------- 柜体轮廓 ----------------------------
def body_half_x(z):
    """柜体在高度 z 处的半宽（线性收窄）。"""
    t = min(max((z - BODY_Z0) / (BODY_Z1 - BODY_Z0), 0.0), 1.0)
    return BODY_HX0 + (BODY_HX1 - BODY_HX0) * t


def body_half_y(z):
    """柜体在高度 z 处的半深。"""
    t = min(max((z - BODY_Z0) / (BODY_Z1 - BODY_Z0), 0.0), 1.0)
    return BODY_HY0 + (BODY_HY1 - BODY_HY0) * t


def body_front_y(z):
    """柜体正面 y 坐标（负值越小越靠前），用于把面板/配件贴到斜面上。"""
    return -body_half_y(z)


# =====================================================================
# 2. 材质
# =====================================================================
def _srgb_to_linear(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def hex_color(hex_str, alpha=1.0):
    """#RRGGBB → Blender 线性色（Base Color 期望线性值，颜色才准）。"""
    h = hex_str.lstrip("#")
    r, g, b = (int(h[i:i + 2], 16) / 255.0 for i in (0, 2, 4))
    return (_srgb_to_linear(r), _srgb_to_linear(g), _srgb_to_linear(b), alpha)


def _set_socket(bsdf, names, value):
    """兼容不同版本 Principled 的插槽改名。"""
    for name in names:
        sock = bsdf.inputs.get(name)
        if sock is not None:
            try:
                sock.default_value = value
                return True
            except (TypeError, ValueError):
                continue
    return False


def make_material(name, base, roughness=0.45, metallic=0.0, coat=0.0,
                  coat_rough=0.06, transmission=0.0, ior=1.45, alpha=1.0,
                  emit=None, emit_strength=0.0, aniso=0.0, sss=0.0,
                  sss_radius=None, thin_wall=False):
    """统一创建 Principled BSDF 材质。"""
    mat = bpy.data.materials.get(name)
    if mat is None:
        mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    if bsdf is None:
        bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
        out = nt.nodes.get("Material Output")
        nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    rgba = hex_color(base, alpha)
    _set_socket(bsdf, ("Base Color",), rgba)
    _set_socket(bsdf, ("Metallic",), metallic)
    _set_socket(bsdf, ("Roughness",), roughness)
    _set_socket(bsdf, ("IOR",), ior)
    _set_socket(bsdf, ("Alpha",), alpha)
    if coat > 0.0:
        _set_socket(bsdf, ("Coat Weight", "Coat"), coat)
        _set_socket(bsdf, ("Coat Roughness",), coat_rough)
    if transmission > 0.0:
        _set_socket(bsdf, ("Transmission Weight", "Transmission"), transmission)
        # Thin Wall：把这张面当成"没有厚度的薄片"来折射（Blender 4.x+ 的 Principled 选项）。
        # 单层开口圆筒如果按实体玻璃算，管壁就是一枚圆柱透镜：管里的球会被横向拉成
        # 宽饼、鼓到管壁外面去。开了 Thin Wall 就没有这道透镜效应，球是球、管是管。
        if thin_wall:
            _set_socket(bsdf, ("Thin Wall",), True)
        # 玻璃在 EEVEE 下的必要设置（4.2+ 属性，低版本自动跳过）
        # 注意：保持 DITHERED 渲染方式，配合「光线追踪透过」才能得到真正的折射玻璃；
        #       若改成 BLENDED，透射通道会被忽略，球罩会变成不透光的灰球。
        if hasattr(mat, "use_raytrace_refraction"):
            mat.use_raytrace_refraction = True
        if hasattr(mat, "use_transparent_shadow"):
            mat.use_transparent_shadow = True
        if hasattr(mat, "use_screen_refraction"):
            mat.use_screen_refraction = True
    if emit is not None:
        _set_socket(bsdf, ("Emission Color", "Emission"), hex_color(emit))
        _set_socket(bsdf, ("Emission Strength",), emit_strength)
    if aniso > 0.0:
        # 4.x 叫 Anisotropic IOR Level，5.x 直接叫 Anisotropic；旋转角保 0（高光顺着 UV 走）
        _set_socket(bsdf, ("Anisotropic", "Anisotropic IOR Level"), aniso)
        _set_socket(bsdf, ("Anisotropic Rotation",), 0.0)
    if sss > 0.0:
        _set_socket(bsdf, ("Subsurface Weight", "Subsurface"), sss)
        if sss_radius is not None:
            _set_socket(bsdf, ("Subsurface Radius",), tuple(sss_radius))

    # 实体视图 / 大纲里的显示色
    mat.diffuse_color = hex_color(emit if emit else base, alpha)
    mat.roughness = roughness
    mat.metallic = metallic
    return mat


def build_materials():
    """材质表：按名称创建，全脚本复用。"""
    global MATS
    MATS = {
        "M_Cream":      make_material("M_Cream", "#F7E7C6", 0.35, coat=0.3,
                                      sss=0.02, sss_radius=(0.02, 0.015, 0.01)),
        "M_Yellow":     make_material("M_Yellow", "#F6C84B", 0.30, coat=0.3),
        "M_Red":        make_material("M_Red", "#D63426", 0.30, coat=0.3),
        "M_DarkRed":    make_material("M_DarkRed", "#8E1B1B", 0.40),
        "M_Pink":       make_material("M_Pink", "#F6C9C9", 0.40),
        "M_White":      make_material("M_White", "#FFFFFF", 0.30, coat=0.3,
                                      sss=0.02, sss_radius=(0.02, 0.015, 0.01)),
        # 球罩上的 "55" 专用：白底 + 自发光 0.3。
        # 不能直接给 M_White 加发光——挂钟面、气瓶表盘、器身白件都用它，会一起亮起来。
        "M_DomeText":   make_material("M_DomeText", "#FFFFFF", 0.35,
                                      emit="#FFFFFF", emit_strength=0.7),
        "M_Dark":       make_material("M_Dark", "#2B2B2B", 0.45),
        "M_Metal":      make_material("M_Metal", "#C9CCD1", 0.25, metallic=1.0),
        "M_Gold":       make_material("M_Gold", "#D9A441", 0.30, metallic=1.0),
        # 玻璃粗糙度：0.015 → 0.035 → 0.055。工单给的是 0.035，实拍下来那块
        # "白色方片"只糊了边、楔形还在（0.015/0.035 两张 700px 对比几乎同面积）；
        # 它的真身是 2×2 m 的 LT_Key 在罩壁上的镜面像，实测把 LT_Key 一关就没了。
        # A/B 到 0.055 楔形基本散掉、罩子仍然通透；0.080 开始发雾，不再往上抬。
        # 底色仍带一点冷绿（#F4FFF9），玻璃才有"厚玻璃"的青边；IOR / Coat 不动。
        "M_Glass":      make_material("M_Glass", "#F4FFF9", 0.055, transmission=1.0, ior=1.45),
        # 管道专用玻璃：IOR 1.30（玻璃的物理值，别用 1.12 那种"空壳"值——太低了
        # 管壁不折射、看着像塑料膜；也别用 1.45，单层开口筒会当柱面透镜把球拉宽）。
        # 这一版 roughness 0.02 → 0.05：24 段折线在折射里留下的"刷痕"靠这点毛度抹平。
        "M_GlassPipe":  make_material("M_GlassPipe", "#FFFFFF", 0.05, transmission=1.0,
                                      ior=1.30, coat=0.3, coat_rough=0.03),
        # 玻璃罐单独一支更毛的玻璃（0.05）：罐子小、曲率大，太光会变成一堆碎高光
        "M_GlassJar":   make_material("M_GlassJar", "#F4FFF9", 0.05, transmission=1.0, ior=1.45),
        # ↑ 球罩是真正的透射玻璃：Cycles 渲染最干净；EEVEE 需开启 Raytracing，
        #   否则透射不参与计算，球罩会发灰。
        # 玻璃罐 / 灯带 / 铜绕组：本轮新增的两支金属与玻璃，外加灯带降档
        "M_Copper":     make_material("M_Copper", "#B87333", 0.35, metallic=1.0),
        "M_Emit_Warm":  make_material("M_Emit_Warm", "#FFF1C8", 0.5, emit="#FFF1C8", emit_strength=1.2),
        "M_Emit_Yellow": make_material("M_Emit_Yellow", "#FFD84A", 0.5, emit="#FFD84A", emit_strength=8.0),
        "M_Emit_Blue":  make_material("M_Emit_Blue", "#4FC3F7", 0.5, emit="#4FC3F7", emit_strength=4.0),
        "M_Emit_Green": make_material("M_Emit_Green", "#7CD957", 0.5, emit="#7CD957", emit_strength=4.0),
        "M_Emit_Red":   make_material("M_Emit_Red", "#FF3B30", 0.5, emit="#FF3B30", emit_strength=6.0),
        "M_Emit_Orange": make_material("M_Emit_Orange", "#FF8A2B", 0.5, emit="#FF8A2B", emit_strength=6.0),
        "M_Screen":     make_material("M_Screen", "#1E5BE0", 0.35, emit="#1E5BE0", emit_strength=2.0),
        "M_PokeRed":    make_material("M_PokeRed", "#E3261E", 0.16, metallic=0.12,
                                      coat=0.8, coat_rough=0.04),
        "M_PokeWhite":  make_material("M_PokeWhite", "#FAFAF7", 0.16, metallic=0.08,
                                      coat=0.8, coat_rough=0.04),
        "M_PokeBlack":  make_material("M_PokeBlack", "#2B2B2B", 0.30, metallic=0.35,
                                      coat=0.3),
        "M_Belt":       make_material("M_Belt", "#D9C9A8", 0.70),
        "M_FloorA":     make_material("M_FloorA", "#F0D9A8", 0.35),
        "M_FloorB":     make_material("M_FloorB", "#F7E9CB", 0.35),
        # 观感优化新增：防滑纹 / 招牌 / 霓虹（不改动上面任何已有材质名）
        "M_BeltRib":    make_material("M_BeltRib", "#C9B58F", 0.55),
        "M_SignBlue":   make_material("M_SignBlue", "#1E5BE0", 0.45, emit="#1E5BE0", emit_strength=1.5),
        "M_SignGold":   make_material("M_SignGold", "#FFD84A", 0.45, emit="#FFD84A", emit_strength=2.0),
        "M_NeonGold":   make_material("M_NeonGold", "#FFD84A", 0.45, emit="#FFD84A", emit_strength=12.0),
        "M_NeonBlack":  make_material("M_NeonBlack", "#1A1A1A", 0.55),
        # 细节精修新增：复古黄铜 + 墨绿 + 深蓝 + 深灰带面 + 深红 + 米白标签
        "M_Brass":      make_material("M_Brass", "#C9A24D", 0.24, metallic=1.0,
                                      aniso=0.4),
        "M_Teal":       make_material("M_Teal", "#1F4F4A", 0.35, coat=0.2),
        "M_SignNavy":   make_material("M_SignNavy", "#1E2A44", 0.40),
        "M_BeltDark":   make_material("M_BeltDark", "#3A3A3A", 0.75),
        "M_RedDeep":    make_material("M_RedDeep", "#7A1F1F", 0.40),
        "M_Label":      make_material("M_Label", "#F4EFE0", 0.50),
        # 海报画心：底色调成偏冷的灰绿，真接上 tex_lab_wall.png 后由贴图盖掉
        "M_Poster":     make_material("M_Poster", "#C9D6D2", 0.55),
        # 磁力线圈专用：和 M_Teal 同底色，但带 #2FA79A 自发光。
        # 不直接把 M_Teal 改发光——正面面板 / 机箱屏 / 商标字都用 M_Teal，
        # 一起发光整台机器会变成一块绿光板。
        "M_TealGlow":   make_material("M_TealGlow", "#1F4F4A", 0.35, emit="#2FA79A",
                                      emit_strength=3.0),
    }
    return MATS


# =====================================================================
# 3. 扭蛋机主体（集合 01_GachaMachine）
# =====================================================================
def build_foot_pads(coll):
    """1. 脚垫 ×4：r 0.04 / h 0.02，跟着 0.72×0.58 的底面向内收到 ±0.33 / ±0.25。"""
    for i, (sx, sy) in enumerate(((-1, -1), (1, -1), (-1, 1), (1, 1)), start=1):
        make_cylinder(f"GM_Foot_{i:02d}", 0.04, 0.02,
                      (sx * 0.33, sy * 0.25, 0.01), MATS["M_Dark"], coll,
                      bevel=0.004)


def build_base(coll):
    """2. 底座 0.84×0.68×0.12 + 3. 过渡台面 0.78×0.62×0.04 + 上沿黄铜包圈。"""
    make_box("GM_Base", (0.84, 0.68, 0.12), (0, 0, 0.08),
             MATS["M_DarkRed"], coll, bevel=0.02, segments=3)
    make_box("GM_BaseTop", (0.78, 0.62, 0.04), (0, 0, 0.16),
             MATS["M_Cream"], coll, bevel=0.012, segments=3)

    # 底座上沿一圈黄铜条（截面 0.015 × 0.015）：压在 0.84×0.68 与 0.78×0.62 的台肩上
    z = 0.143
    for i, sy in enumerate((-1, 1), start=1):
        make_box(f"GM_BaseTrim_X{i}", (0.84, 0.015, 0.015), (0, sy * 0.3325, z),
                 MATS["M_Brass"], coll, bevel=0.003, segments=2)
    for i, sx in enumerate((-1, 1), start=1):
        make_box(f"GM_BaseTrim_Y{i}", (0.015, 0.68, 0.015), (sx * 0.4125, 0, z),
                 MATS["M_Brass"], coll, bevel=0.003, segments=2)


def build_body(coll):
    """4. 机身柜体：底面 0.72×0.58（z=0.18）→ 顶面 0.66×0.54（z=0.98）。

    这一版先在正面下部用布尔差集挖出 0.34×0.22×0.18 的大出球口，
    再上倒角——顺序反了的话倒角会先把开口边缘磨圆，布尔就切不干净。
    """
    bm = bmesh.new()
    co = [
        (-BODY_HX0, -BODY_HY0, BODY_Z0), (BODY_HX0, -BODY_HY0, BODY_Z0),
        (BODY_HX0, BODY_HY0, BODY_Z0), (-BODY_HX0, BODY_HY0, BODY_Z0),
        (-BODY_HX1, -BODY_HY1, BODY_Z1), (BODY_HX1, -BODY_HY1, BODY_Z1),
        (BODY_HX1, BODY_HY1, BODY_Z1), (-BODY_HX1, BODY_HY1, BODY_Z1),
    ]
    vs = [bm.verts.new(c) for c in co]
    bm.faces.new((vs[0], vs[1], vs[2], vs[3]))   # 底
    bm.faces.new((vs[4], vs[7], vs[6], vs[5]))   # 顶
    bm.faces.new((vs[0], vs[4], vs[5], vs[1]))   # 前（-Y）
    bm.faces.new((vs[1], vs[5], vs[6], vs[2]))   # 右（+X）
    bm.faces.new((vs[2], vs[6], vs[7], vs[3]))   # 后（+Y）
    bm.faces.new((vs[3], vs[7], vs[4], vs[0]))   # 左（-X）
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    obj = link_object("GM_Body", mesh_from_bmesh("GM_Body", bm), coll)
    assign_material(obj, MATS["M_Cream"])

    # 出球口挖洞：倒角盒体当刀具，切完即删，场景里不留多余物体
    cutter = make_box("GM_OutletCutter", (0.34, 0.22, 0.18), (0, -0.24, 0.30),
                      None, coll, bevel=0.03, segments=3)
    mod = obj.modifiers.new("CutOutlet", 'BOOLEAN')
    mod.operation = 'DIFFERENCE'
    mod.solver = 'EXACT'
    mod.object = cutter
    vl = bpy.context.view_layer
    deselect_all()
    obj.select_set(True)
    vl.objects.active = obj
    bpy.ops.object.modifier_apply(modifier=mod.name)
    bpy.data.objects.remove(cutter, do_unlink=True)

    add_bevel(obj, 0.02, 3)
    queue_smooth(obj)
    return obj


def build_front_panel(coll):
    """4-续. 正面控制面板底座 0.52×0.03×0.30（贴合斜面，前凸 2 cm）。"""
    zc = 0.76
    fy = body_front_y(zc)
    panel_front = fy - 0.020
    make_box("GM_FrontPanel", (0.52, 0.03, 0.30), (0, panel_front + 0.015, zc),
             MATS["M_Teal"], coll, bevel=0.012, segments=3)
    return panel_front


def build_control_panel(coll, panel_front):
    """12. 窗口 ×3（黄铜框）+ 13. 指示灯 + 四角黄铜螺丝 + 小压力表 + 标签 + 两颗红钮。

    面板宽 0.60→0.52 后，三个窗口从 0.17 间距收到 0.15（x = -0.15 / 0 / 0.15），
    窗口外框 0.13→0.115，整组跟着面板中心一起降到 z 0.76。
    """
    icon_mats = (MATS["M_Emit_Blue"], MATS["M_Emit_Yellow"], MATS["M_Emit_Green"])
    for i, (x, mat) in enumerate(zip((-0.15, 0.0, 0.15), icon_mats), start=1):
        make_box(f"GM_PanelFrame_{i}", (0.115, 0.012, 0.115),
                 (x, panel_front - 0.004, 0.76), MATS["M_Brass"], coll,
                 bevel=0.007, segments=2)
        make_box(f"GM_PanelIcon_{i}", (0.100, 0.010, 0.100),
                 (x, panel_front - 0.007, 0.76), mat, coll,
                 bevel=0.005, segments=2)
    make_box("GM_Indicator", (0.03, 0.008, 0.02), (0, panel_front - 0.002, 0.865),
             MATS["M_Emit_Red"], coll, bevel=0.003, segments=2)

    # 面板四角的黄铜小螺丝：面板 0.52×0.30，角点内收 1 cm
    for i, (sx, sz) in enumerate(((-1, -1), (1, -1), (-1, 1), (1, 1)), start=1):
        make_cylinder(f"GM_PanelScrew_{i}", 0.008, 0.006,
                      (sx * 0.235, panel_front - 0.003, 0.76 + sz * 0.125),
                      MATS["M_Brass"], coll, vertices=20,
                      rot=(math.radians(90), 0, 0), bevel=0.001)

    # 面板右上角的小压力表：白盘 r 0.03 + 黄铜环 + 红指针（z 0.86 在窗口上沿之上，不打架）
    gz = 0.86
    make_cylinder("GM_PanelGaugeFace", 0.030, 0.010, (0.20, panel_front - 0.004, gz),
                  MATS["M_White"], coll, vertices=48,
                  rot=(math.radians(90), 0, 0), bevel=0.002)
    make_torus("GM_PanelGaugeRing", 0.032, 0.004, (0.20, panel_front - 0.008, gz),
               MATS["M_Brass"], coll, rot=(math.radians(90), 0, 0))
    make_box("GM_PanelGaugeNeedle", (0.024, 0.004, 0.005),
             (0.20, panel_front - 0.011, gz + 0.006), MATS["M_Red"], coll,
             bevel=0.001, segments=2)

    # 窗口下沿一行 3 个米白小标签
    for i, x in enumerate((-0.15, 0.0, 0.15), start=1):
        make_box(f"GM_PanelTag_{i}", (0.05, 0.006, 0.013),
                 (x, panel_front - 0.004, 0.645), MATS["M_Label"], coll,
                 bevel=0.002, segments=2)

    # 面板左上两颗红色小按钮：轴朝 -Y，凸出面板 5 mm
    for i, x in enumerate((-0.225, -0.19), start=1):
        make_cylinder(f"GM_PanelBtn_{i}", 0.011, 0.01,
                      (x, panel_front - 0.005, 0.865), MATS["M_Emit_Red"], coll,
                      vertices=24, rot=(math.radians(90), 0, 0), bevel=0.002)


def build_joystick(coll):
    """14. 摇杆：底盘 + 橡胶护套 + 杆身 + 握把（x -0.30 / z 0.78）。

    机位在左前方，视线几乎顺着杆身轴线看过去，杆子会被握把整个挡住、
    只剩一颗"浮空的球"。所以在根部加一节从上往下收的锥形护套，
    正对着相机也能看出这是根摇杆。
    """
    x0 = -0.30
    z = 0.78
    fy = body_front_y(z)
    make_cylinder("GM_JoystickBase", 0.03, 0.01, (x0, fy - 0.004, z),
                  MATS["M_Metal"], coll, vertices=48,
                  rot=(math.radians(90), 0, 0), bevel=0.003)
    # 护套：r1 0.038 贴机身、r2 0.018 朝 -Y（半径收到 0.038 是为了不啃到面板左缘）
    make_cone("GM_JoystickBoot", 0.038, 0.018, 0.05, (x0, fy - 0.030, z),
              MATS["M_Metal"], coll, vertices=40,
              rot=(math.radians(90), 0, 0), bevel=0.003)
    make_cylinder("GM_JoystickRod", 0.012, 0.115, (x0, fy - 0.100, z),
                  MATS["M_Metal"], coll, vertices=32,
                  rot=(math.radians(90), 0, 0), bevel=0.002)
    make_sphere("GM_JoystickGrip", 0.055, (x0, fy - 0.165, z),
                MATS["M_Yellow"], coll)


def build_coin_slot(coll):
    """15. 投币口（黄铜边框）+ 16. 退币按钮 + 17. 小显示屏 + 黄铜小锁。"""
    z = 0.56
    fy = body_front_y(z)
    make_box("GM_CoinSlotFrame", (0.040, 0.010, 0.09), (0.10, fy - 0.005, z),
             MATS["M_Brass"], coll, bevel=0.004, segments=2)
    make_box("GM_CoinSlitInner", (0.012, 0.012, 0.055), (0.10, fy - 0.008, z),
             MATS["M_Dark"], coll, bevel=0.003, segments=2)
    make_cylinder("GM_CoinReturn", 0.02, 0.012, (0.19, fy - 0.007, z),
                  MATS["M_Yellow"], coll, vertices=48,
                  rot=(math.radians(90), 0, 0), bevel=0.004)
    make_box("GM_Screen", (0.080, 0.008, 0.030), (0.10, fy - 0.004, 0.50),
             MATS["M_Screen"], coll, bevel=0.004, segments=2)
    # 投币口旁边一只黄铜小锁（大转轮挪到右侧后让到 x=0.14，正好夹在槽框与退币钮之间）
    make_cylinder("GM_CoinLock", 0.012, 0.01, (0.14, fy - 0.005, z),
                  MATS["M_Brass"], coll, vertices=24,
                  rot=(math.radians(90), 0, 0), bevel=0.002)


def build_ball_door(coll, ball_coll):
    """18. 底座大出球口（替代原来的小抽屉）。

    洞是 build_body 里的布尔差集挖出来的（0.34×0.22×0.18 @ (0,-0.24,0.30)），
    这里负责：深色内衬 → 黄铜门框 → 斜坡托盘（+ 4 颗球）→ 机器内部的深色斜槽。
    托盘与斜槽都按“球往 -Y 滚”的方向取正角度：Blender 绕 +X 正转是把 -Y 端压低，
    写成 -12° / -30° 会变成外高内低，球反而滚不出去。
    """
    # 1) 开口内衬：切口底面在 y=-0.13，衬板 0.02 厚，贴在它前面
    make_box("GM_OutletBack", (0.32, 0.02, 0.16), (0, -0.145, 0.30),
             MATS["M_Dark"], coll, bevel=0.004, segments=2)

    # 2) 黄铜门框：上横梁 / 下沿 / 两根立柱（贴机身正面，z=0.30 处正面 y≈-0.287）
    fy = -0.290
    make_box("GM_OutletFrameTop", (0.40, 0.02, 0.03), (0, fy, 0.405),
             MATS["M_Brass"], coll, bevel=0.004, segments=2)
    make_box("GM_OutletFrameBot", (0.40, 0.02, 0.02), (0, fy, 0.200),
             MATS["M_Brass"], coll, bevel=0.004, segments=2)
    for i, sx in enumerate((-1, 1), start=1):
        make_box(f"GM_OutletFrameSide_{i}", (0.03, 0.02, 0.19),
                 (sx * 0.185, fy, 0.295), MATS["M_Brass"], coll,
                 bevel=0.004, segments=2)

    # 3) 斜坡托盘：底板 0.40×0.34×0.02 @ (0,-0.46,0.20)，外低内高
    tilt = math.radians(12.0)
    ct, st = math.cos(tilt), math.sin(tilt)
    make_box("GM_OutletTray", (0.40, 0.34, 0.02), (0, -0.46, 0.20),
             MATS["M_RedDeep"], coll, bevel=0.008, segments=3,
             rot=(tilt, 0.0, 0.0))
    for i, sx in enumerate((-1, 1), start=1):
        make_box(f"GM_OutletTrayRail_{i}", (0.02, 0.34, 0.04),
                 (sx * 0.19, -0.46, 0.212), MATS["M_Brass"], coll,
                 bevel=0.004, segments=2, rot=(tilt, 0.0, 0.0))

    # 4) 托盘上的 4 颗球：两排两列，球心按坡度换算到世界坐标（板面 +0.01，再压进 3 mm）
    for r_, ly in enumerate((0.048, -0.052), start=1):
        for c_, lx in enumerate((-0.075, 0.075), start=1):
            lz = 0.075 + 0.012
            wy = -0.46 + ly * ct - lz * st
            wz = 0.20 + ly * st + lz * ct
            build_pokeball(BALL_R, f"PB_Outlet_{r_}{c_}", (lx, wy, wz), ball_coll)

    # 5) 机器内部的深色斜槽：从开口里斜下来，球看起来是从机身内部滚出来的
    make_box("GM_OutletChute", (0.30, 0.20, 0.02), (0, -0.21, 0.335),
             MATS["M_Dark"], coll, bevel=0.004, segments=2,
             rot=(math.radians(30.0), 0.0, 0.0))

    # 6) 黄铜框玻璃翻板门：顶部铰链、向外翻 30°，玻璃片嵌在黄铜框里
    #    门的所有零件共用一套"铰链局部坐标"：dz = 沿门面向下，dy = 沿门法线向外，
    #    再统一乘 -30° 的旋转矩阵，算一次、拼六块，不用为每块手推坐标。
    hinge_y, hinge_z = -0.292, 0.392
    ang = math.radians(30.0)
    ca, sa = math.cos(-ang), math.sin(-ang)
    door_rot = (-ang, 0.0, 0.0)

    def door_pt(dz, dy=0.0):
        return (hinge_y + dy * ca - dz * sa, hinge_z + dy * sa + dz * ca)

    make_cylinder("GM_OutletDoorHinge", 0.012, 0.28, (0, hinge_y, hinge_z),
                  MATS["M_Brass"], coll, vertices=24,
                  rot=(0.0, math.radians(90), 0.0), bevel=0.002)
    for tag, dz, dx, size in (("T", -0.020, 0.0, (0.26, 0.022, 0.030)),
                              ("B", -0.185, 0.0, (0.26, 0.022, 0.030)),
                              ("L", -0.100, -0.12, (0.020, 0.022, 0.190)),
                              ("R", -0.100, 0.12, (0.020, 0.022, 0.190))):
        dy_, dz_ = door_pt(dz)
        make_box(f"GM_OutletDoorFrame_{tag}", size, (dx, dy_, dz_),
                 MATS["M_Brass"], coll, bevel=0.003, segments=2, rot=door_rot)
    gy, gz = door_pt(-0.100)
    make_box("GM_OutletDoorGlass", (0.22, 0.014, 0.16), (0, gy, gz),
             MATS["M_Glass"], coll, bevel=0.002, segments=2, rot=door_rot)
    hy, hz = door_pt(-0.168, 0.016)
    make_box("GM_OutletDoorHandle", (0.10, 0.020, 0.018), (0, hy, hz),
             MATS["M_Brass"], coll, bevel=0.004, segments=2, rot=door_rot)

    # 7) 正面 "¥100" 价签：出球口上横梁与面板之间那条空档
    fy_p = body_front_y(0.455)
    make_box("GM_PricePlate", (0.16, 0.008, 0.06), (-0.06, fy_p - 0.003, 0.455),
             MATS["M_Label"], coll, bevel=0.003, segments=2)
    make_text("GM_PriceText", "¥100", 0.040, 0.003, (-0.06, fy_p - 0.007, 0.455),
              (math.radians(90), 0.0, 0.0), MATS["M_Red"], coll)


def build_front_trim(coll):
    """18-补. 正面收尾：两条黄铜装饰线 + 三块米白铭牌（GACHA / COIN 1 / POKEJOY）。

    两条线在 z 0.24 / 0.21，正好撞上 0.34 宽的大出球口（z 0.21–0.39），
    所以各断成左右两段，从出球口门框外侧一路贴到机身左右棱。
    """
    for i, z in enumerate((0.24, 0.21), start=1):
        fy = body_front_y(z) - 0.004
        for sx, tag in ((-1, "L"), (1, "R")):
            make_box(f"GM_FrontLine_{i}{tag}", (0.115, 0.012, 0.012),
                     (sx * 0.2475, fy, z), MATS["M_Brass"], coll,
                     bevel=0.003, segments=2)

    # 三块铭牌：每块按 body_front_y(z) 取真实壁面，POKEJOY 的 x 也跟着收窄的机身内移
    plates = (("GM_TagGold", "GACHA", -0.20, 0.92),
              ("GM_TagCoin", "COIN 1", 0.10, 0.48),
              ("GM_TagPoke", "POKEJOY", 0.255, 0.92))
    for name, text, x, z in plates:
        fy = body_front_y(z)
        make_box(name + "_Plate", (0.12, 0.006, 0.04), (x, fy - 0.003, z),
                 MATS["M_Label"], coll, bevel=0.003, segments=2)
        make_text(name + "_Text", text, 0.022, 0.004, (x, fy - 0.006, z),
                  (math.radians(90), 0.0, 0.0), MATS["M_Teal"], coll)


def build_body_edges(coll):
    """四条棱边的黄铜嵌线：机身是锥台，线条必须跟着棱边斜 2.3°。"""
    z_mid = (BODY_Z0 + BODY_Z1) * 0.5
    for i, (sx, sy) in enumerate(((1, -1), (-1, -1), (-1, 1), (1, 1)), start=1):
        # 棱边方向：从底面角点指向顶面角点
        d = Vector((sx * (BODY_HX1 - BODY_HX0),
                    sy * (BODY_HY1 - BODY_HY0),
                    BODY_Z1 - BODY_Z0))
        make_box(f"GM_BodyEdge_{i}", (0.012, 0.012, d.length),
                 (sx * body_half_x(z_mid), sy * body_half_y(z_mid), z_mid),
                 MATS["M_Brass"], coll, bevel=0.002, segments=2,
                 rot=z_to_euler(d))


def build_side_wheel(coll):
    """正面右下角大转轮：红盘 + 黄铜外圈 + 黄铜轴 + 红手柄球（面朝 -Y）。

    x 从 0.33 收到 0.268、z 从 0.42 抬到 0.49：
    · 0.33 + 盘半径 0.09 = 0.42，会探出右棱（z=0.42 处半宽 0.351）7 cm，盘挂在机身外；
    · z 0.42 的盘下缘会压住大出球口门框上沿（上横梁 0.39–0.42），
      抬到 0.49 后盘缘正好从门框上方擦过去，圆盘也不碰旁边的投币口小锁。
    """
    cx, cz = 0.268, 0.49
    fy = body_front_y(cz)
    rx = (math.radians(90), 0.0, 0.0)          # 圆柱 / 圆环的轴转到 Y 向
    make_cylinder("GM_WheelDisc", 0.09, 0.03, (cx, fy - 0.015, cz),
                  MATS["M_Red"], coll, vertices=48, rot=rx, bevel=0.006)
    make_torus("GM_WheelRim", 0.095, 0.010, (cx, fy - 0.015, cz),
               MATS["M_Brass"], coll, rot=rx)
    # 轴穿过盘心、再往 -Y 探出 2 cm 当轮毂，手柄杆才有地方生根
    make_cylinder("GM_WheelAxle", 0.015, 0.05, (cx, fy - 0.025, cz),
                  MATS["M_Brass"], coll, vertices=32, rot=rx, bevel=0.002)
    # 手柄球放在 r=0.075（盘半径 0.09）：一半探出轮缘，正面看才是"球"不是鼓包
    make_cylinder("GM_WheelRod", 0.008, 0.075, (cx, fy - 0.038, cz + 0.0375),
                  MATS["M_Brass"], coll, vertices=24, bevel=0.001)
    make_sphere("GM_WheelKnob", 0.030, (cx, fy - 0.038, cz + 0.075),
                MATS["M_Red"], coll)


def build_top_platform(coll):
    """5. 顶部平台 0.72×0.58×0.05（z 0.98–1.03）+ LED 灯带 0.66×0.52 + 四边黄铜包边。"""
    make_box("GM_TopPlate", (0.72, 0.58, 0.05), (0, 0, 1.005),
             MATS["M_Cream"], coll, bevel=0.012, segments=3)

    z_led = 1.032
    for i, sy in enumerate((-1, 1), start=1):
        make_box(f"GM_LedStrip_X{i}", (0.66, 0.02, 0.01), (0, sy * 0.25, z_led),
                 MATS["M_Emit_Warm"], coll, bevel=0.004, segments=2)
    for i, sx in enumerate((-1, 1), start=1):
        make_box(f"GM_LedStrip_Y{i}", (0.02, 0.52, 0.01), (sx * 0.32, 0, z_led),
                 MATS["M_Emit_Warm"], coll, bevel=0.004, segments=2)

    # 四边黄铜包边：截面 0.02 × 0.012，压在平台沿口
    for i, sy in enumerate((-1, 1), start=1):
        make_box(f"GM_TopTrim_X{i}", (0.72, 0.02, 0.012), (0, sy * 0.285, z_led),
                 MATS["M_Brass"], coll, bevel=0.003, segments=2)
    for i, sx in enumerate((-1, 1), start=1):
        make_box(f"GM_TopTrim_Y{i}", (0.02, 0.58, 0.012), (sx * 0.355, 0, z_led),
                 MATS["M_Brass"], coll, bevel=0.003, segments=2)


def build_dome(coll):
    """6. 球罩压环 + 7. 透明球罩 + 顶部开孔环 + 两道极细黄铜箍。"""
    make_torus("GM_DomeBaseRing", 0.44, 0.025, (0, 0, 1.03),
               MATS["M_Brass"], coll)

    dome = make_sphere("GM_Dome", DOME_R, (0, 0, DOME_Z),
                       MATS["M_Glass"], coll, u=64, v=32,
                       scale=(1.0, 1.0, DOME_SQUASH))
    add_solidify(dome, GLASS_THICK, offset=-1.0)
    # 玻璃罩不投阴影：Cycles 里透射材质的"阴影"是折射后的暗斑，
    # 关掉后罩内球堆的明暗才是被灯直接照出来的，不是被罩子压暗的
    dome.visible_shadow = False

    # 顶部开孔环：球顶 1.55 + 0.52 = 2.07
    make_torus("GM_DomeTopRing", 0.05, 0.012, (0, 0, 2.07),
               MATS["M_Brass"], coll)

    # 玻璃罩金属箍：z 1.40 那道压在球堆肩线上先删；z 1.70 那道这一轮也删——
    # 它正好横切罩壁上的 "55"，留着一道铜线把字劈开。罩身从此无箍。
    # （若以后要箍，截面半径按 sqrt(0.516²-0.15²)≈0.494 算，写赤道半径 0.525 会悬空 3 cm。）


def _dome_max_rh(z):
    """球心在高度 z 时允许的最大水平半径（保证球心落在半径 0.49 的球体内）。"""
    dz = z - DOME_Z
    if abs(dz) >= DOME_CLEAR:
        return 0.0
    return math.sqrt(DOME_CLEAR * DOME_CLEAR - dz * dz)


def _dome_ball_points(target=DOME_TARGET):
    """球罩下半部撒点：模拟"一勺一勺往罩子里倒球"的落地堆叠。

    为什么不用分层网格：0.35 m 厚的球带里要装 70 颗 r 0.075 的球，靠网格/纯随机
    抢位最多只能到 50 出头（=球带体积 0.175 m³ 的 30%），格子还会被看作棋盘。
    改成"重力落球"后，每颗球都压在玻璃内壁或下面那颗球上：
      · 贴壁高度  z = 1.55 - sqrt(0.439² - d²)   （0.439 = 内壁 0.514 - 球半径 0.075）
      · 压球高度  z = z_j + sqrt(0.145² - d_ij²) （两球心距仍 ≥ 0.145）
      · 超过 z 1.50 的落点直接丢掉，球会自己往低处重新滚
    这样出来的堆是自然的下厚上薄、球与球互相咬住，也真的塞得进 70 颗。
    随机数用独立的 Random(SEED)，不受前面材质/部件消耗的随机数影响。
    """
    rng = random.Random(SEED)
    clear = DOME_R - GLASS_THICK - BALL_R       # 球心到球罩中心的最小允许距离（内壁 - 球半径）
    min_d = DOME_MIN_DIST

    pts = []
    tries = 0
    while len(pts) < target and tries < 40000:
        tries += 1
        # 每次抛 K 个落点，挑"落得最低"的那个（像倒水一样先填满低洼），
        # 这样球堆是平的、不结尖，边缘也不会一直顶到 z 1.50 被丢掉
        best = None
        for _ in range(32):
            d_xy = clear * math.sqrt(rng.random())
            ang = rng.uniform(0.0, 2.0 * math.pi)
            x, y = d_xy * math.cos(ang), d_xy * math.sin(ang)
            z = DOME_Z - math.sqrt(max(0.0, clear * clear - d_xy * d_xy))
            for q in pts:
                dj = math.hypot(x - q.x, y - q.y)
                if dj < min_d:
                    z = max(z, q.z + math.sqrt(max(0.0, min_d * min_d - dj * dj)))
            if best is None or z < best[2]:
                best = (x, y, z)
        if best is None or best[2] > DOME_FILL_Z1:
            continue
        pts.append(Vector(best))
    return pts[:target]


def build_dome_balls(coll):
    """8. 球罩内精灵球 r = BALL_R：红半球朝外（+Z 与径向夹角 ≤ 60°），其余随机。

    球罩里的球和外面散落的球用两套朝向逻辑：
    · 罩内：红半球朝外 → 从外面看红多白少，整堆不会发白；
    · 罩外（传送带/管道/托盘/地面）：四元数均匀随机，怎么翻都自然。

    基准点用的是**球堆自己的几何中心**，不是球罩球心 (0,0,1.55)：
    球堆只填到 1.15–1.52，整堆都在球罩球心下面，按球心算出来的"径向"
    一律朝下——红半球全朝地面，从机位（俯视）只能看到白半球，正好和目的相反。
    换成堆心后，上层球的径向朝上、前排球的径向朝镜头，"红多白少"才成立。
    """
    pts = _dome_ball_points(DOME_TARGET)
    pile_c = Vector((0.0, 0.0, 0.0))
    for p in pts:
        pile_c += Vector(p)
    pile_c /= max(1, len(pts))

    rng = random.Random(SEED + 7)
    for i, p in enumerate(pts, start=1):
        radial = Vector(p) - pile_c
        q = _cone_quaternion(radial, DOME_BALL_TILT, rng)
        build_pokeball(BALL_R, f"PB_Dome_{i:03d}", p, coll, quat=q)
    print(f"[球罩] 精灵球 {len(pts)} 个（r {BALL_R} / 红半球朝外 ≤ {DOME_BALL_TILT}° / "
          f"基准点 z={pile_c.z:.3f} / 最小间距 {DOME_MIN_DIST} m）")
    return pts


def build_mixer(coll, ball_coll):
    """9. 中心立柱（2.05–2.35）+ 10. 搅拌轴 + 四叶桨（白球头本轮删除）。

    立柱这一轮收细换色：r 0.03 → 0.018、M_Brass → M_Metal（冷灰不锈钢）。
    理由：它是罩子里唯一一根"从顶到底"的竖线，黄铜 0.06 宽会在三行白字后面
    压出一条暖色柱；换成 0.036 的细钢柱，远看只是一道细高光，不吃字。
    """
    make_cylinder("GM_CenterColumn", 0.018, 0.30, (0, 0, 2.20),
                  MATS["M_Metal"], coll, bevel=0.003)
    # 白球头（r 0.09 @ 1.790）这一轮删了：原来它是"轴的下端 + 桨的顶盖"，
    # 抽掉之后轴底 1.75 和桨 hub 顶 1.687 之间会空 6 cm，所以轴自己往下伸长到 1.66，
    # 上端仍顶在中心立柱的 2.05，一根轴从桨 hub 直通到立柱。
    make_cylinder("GM_MixerShaft", 0.012, 0.39, (0, 0, 1.855),
                  MATS["M_Brass"], coll, bevel=0.002, vertices=32)
    for i, z in enumerate((1.86, 1.79), start=1):
        make_torus(f"GM_MixerCollar_{i}", 0.02, 0.006, (0, 0, z),
                   MATS["M_Brass"], coll)
    build_mixer_paddle(coll)


MIX_PADDLE_Z = 1.672     # 四叶桨中心：桨底 1.642，桨顶 1.702 刚好探进球壳底 1.700


def build_mixer_paddle(coll):
    """搅拌头下面的黄铜四叶桨：4 片 0.10×0.02×0.06 绕 Z 每 90° 一片 + 中心 hub。

    叶片中心放在半径 0.055 处，所以每片从 r 0.005 伸到 r 0.105（总宽 ⌀0.21），
    比球头 ⌀0.18 略宽一圈——球头下缘之外露出来的那截才是"桨"。
    起始角从 0° 改成 45°（+ π/4）：叶片转到对角线方向，四片在俯视/侧视下
    组成一个 X，不再和机身正面的横竖线打架。
    hub（r 0.02 / h 0.03）在桨中心，给四片桨一个实体根，不是四块悬空的板。
    """
    make_cylinder("GM_MixerPaddleHub", 0.02, 0.03, (0, 0, MIX_PADDLE_Z),
                  MATS["M_Brass"], coll, bevel=0.002, vertices=32)
    for i in range(4):
        a = math.pi * 0.25 + math.pi * 0.5 * i
        make_box(f"GM_MixerPaddle_{i + 1}", (0.10, 0.02, 0.06),
                 (0.055 * math.cos(a), 0.055 * math.sin(a), MIX_PADDLE_Z),
                 MATS["M_Brass"], coll, bevel=0.004, rot=(0.0, 0.0, a))


def _build_knurled_ring(name, radius, count, size, z, coll, mat):
    """滚花边：count 道小竖棱围成一圈，全部塞进同一份网格（否则就是 count 个物体）。"""
    bm = bmesh.new()
    for i in range(count):
        a = 2.0 * math.pi * i / count
        m = (Matrix.Translation((radius * math.cos(a), radius * math.sin(a), z))
             @ Matrix.Rotation(a, 4, 'Z')
             @ Matrix.Diagonal(Vector((size[0], size[1], size[2], 1.0))))
        bmesh.ops.create_cube(bm, size=1.0, matrix=m)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    obj = link_object(name, mesh_from_bmesh(name, bm), coll)
    assign_material(obj, mat)
    queue_smooth(obj)
    return obj


TURNTABLE_TOP = 2.40          # 转盘盘面（穹盖从这一层往上鼓）
TURNTABLE_DOME_R = 0.285
TURNTABLE_DOME_H = 0.0627     # 穹盖高（0.285 × 0.22）


def build_turntable(coll, ball_coll):
    """11. 旋转盘：黄铜穹盖 + 滚花边 + 玻璃小窗 + 16 颗铆钉 + 精灵球把手（带黄铜座）。

    整只盘从"奶油色平盘"改成"黄铜穹盖"：
    · 底座 r 0.30 / h 0.06 的圆柱换成 M_Brass；
    · 上面扣一只压扁的黄铜穹（r 0.285，高 0.063），穹面才是转盘真正的顶面；
    · 盘沿一圈 64 道滚花（一只网格），压边环降到 2.404 卡住圆柱与穹的交界；
    · 前侧穹面上开一只玻璃小窗（黄铜圈 + 玻璃片，沿穹面法线倾 11°）；
    · 把手球下面加黄铜座 r 0.125：球的赤道半径 0.104 < 0.125，座沿能露出来一圈。
    """
    make_cylinder("GM_Turntable", 0.30, 0.06, (0, 0, 2.37), MATS["M_Brass"],
                  coll, bevel=0.010, segments=3)
    make_sphere("GM_TurntableDome", TURNTABLE_DOME_R, (0, 0, TURNTABLE_TOP),
                MATS["M_Brass"], coll, u=64, v=24,
                scale=(1.0, 1.0, TURNTABLE_DOME_H / TURNTABLE_DOME_R))
    _build_knurled_ring("GM_TurntableKnurl", 0.302, 64,
                        (0.008, 0.018, 0.050), 2.385, coll, MATS["M_Brass"])
    make_torus("GM_TurntableRim", 0.302, 0.010, (0, 0, 2.404),
               MATS["M_Brass"], coll)

    # 把手球的黄铜座：压在穹顶正中，球从座里长出来
    make_cylinder("GM_TurntableSeat", 0.125, 0.04, (0, 0, 2.435),
                  MATS["M_Brass"], coll, vertices=48, bevel=0.006)

    # 玻璃小窗：穹盖前侧，沿穹面法线（该半径处坡度约 11°）开一只圆窗
    win_r, win_ang = 0.19, math.radians(11.0)
    win_z = (TURNTABLE_TOP + TURNTABLE_DOME_H
             * math.sqrt(max(0.0, 1.0 - (win_r / TURNTABLE_DOME_R) ** 2)))
    make_cylinder(f"GM_TurntableWindowGlass", 0.048, 0.006,
                  (0, -win_r, win_z + 0.002), MATS["M_Glass"], coll,
                  vertices=40, rot=(win_ang, 0.0, 0.0))
    make_torus("GM_TurntableWindowRing", 0.052, 0.009,
               (0, -win_r, win_z + 0.006), MATS["M_Brass"], coll,
               rot=(win_ang, 0.0, 0.0), major_seg=40, minor_seg=10)

    build_pokeball(0.11, "GM_TurntableBadge", (0, 0, 2.49), ball_coll,
                   random_rotation=False, rotation=(0.0, 0.0, 0.0))
    # 铆钉落在穹面上（半径 0.255 处穹面高 2.428），不是按老平面 2.42 摆
    rivet_z = (TURNTABLE_TOP + TURNTABLE_DOME_H
               * math.sqrt(max(0.0, 1.0 - (0.255 / TURNTABLE_DOME_R) ** 2)))
    for i in range(16):
        a = 2.0 * math.pi * i / 16.0
        make_sphere(f"GM_Rivet_{i + 1:02d}", 0.012,
                    (0.255 * math.cos(a), 0.255 * math.sin(a), rivet_z),
                    MATS["M_Brass"], coll, u=24, v=12)


def build_out_tube(coll, ball_coll):
    """19. 出球透明管：从机身右侧壁出管 + 法兰 + L 形支架 + 管内 3 球。

    机身收窄到 0.72 后，z=0.36 处侧壁在 x≈0.353，整条管子跟着内收约 0.10 m。
    """
    points = [(0.355, -0.10, 0.36), (0.40, -0.22, 0.34), (0.52, -0.38, 0.32)]
    tube, pts, handles = make_bezier_tube("GM_OutTube", points, 0.055,
                                          MATS["M_Glass"], coll, res_u=20, bevel_res=6)
    tube["path_start"] = points[0]          # 存起来给自检打印
    tube["path_end"] = points[-1]

    # 出管法兰：轴沿 X（绕 Y 转 90°），压在机身侧壁上
    make_cylinder("GM_OutTubeFlange", 0.075, 0.02, (0.357, -0.10, 0.36),
                  MATS["M_Metal"], coll, vertices=48,
                  rot=(0.0, math.radians(90), 0.0), bevel=0.004)

    for i, t in enumerate((0.42, 0.985), start=1):
        p = curve_point(pts, handles, t)
        rot = z_to_euler(curve_tangent(pts, handles, t))
        make_torus(f"GM_OutTubeRing_{i:02d}", 0.06, 0.012, p,
                   MATS["M_Metal"], coll, rot=rot)

    # L 形支架：竖臂从管底垂下，横臂顶进机身侧壁，中段不悬空
    mid = curve_point(pts, handles, 0.5)
    make_box("GM_OutTubeBracket_V", (0.022, 0.022, 0.12),
             (mid.x, mid.y, mid.z - 0.052), MATS["M_Metal"], coll,
             bevel=0.004, segments=2)
    make_box("GM_OutTubeBracket_H", (0.10, 0.022, 0.022),
             (mid.x - 0.03, mid.y, mid.z - 0.100), MATS["M_Metal"], coll,
             bevel=0.004, segments=2)

    for i, t in enumerate((0.2, 0.5, 0.8), start=1):
        build_pokeball(0.05, f"PB_OutTube_{i:02d}",
                       curve_point(pts, handles, t), ball_coll)


# ---------------- 进球管线（本轮：回退成老版"玻璃弯管 + 磁力线圈"造型） ----------------
IN_X, IN_Y = 1.50, 1.20            # 弯管轴线：正对传送带末端
IN_TUBE_R = 0.085                  # 玻璃管半径
IN_POST_Y = 1.36                   # 立柱 y

# 五点贝塞尔：起点在喇叭口里，终点要落在球罩外壁。第 5 点先按工单给 (0.30,0.30,2.02)，
# 再沿 4→5 的方向往里延长到球面 r 0.52（延长量由 _dome_surface_t 现算）。
# 本轮喇叭口落地：起点 1.06 → 0.85（喇叭口顶面），第 2 点 1.95 → 1.88，其余三点不动。
IN_P0 = Vector((1.50, 1.20, 0.85))
IN_P1 = Vector((1.50, 1.20, 1.88))
IN_P2 = Vector((1.22, 1.02, 2.36))
IN_P3 = Vector((0.72, 0.72, 2.34))
IN_P4 = Vector((0.30, 0.30, 2.02))
DOME_CENTER = Vector((0.0, 0.0, DOME_Z))


def _dome_surface_t(p_out, direction):
    """从 p_out 沿 direction 走多远正好落在球罩外壁（r = DOME_R）上。

    解 |p_out + s·d − c|² = R²，取最小的正根；direction 必须指向球罩一侧。
    两个根都非正说明这条线根本没穿进球罩，返回 0（末端不动）。
    """
    d = direction.normalized()
    rel = p_out - DOME_CENTER
    b = 2.0 * rel.dot(d)
    c = rel.dot(rel) - DOME_R ** 2
    disc = b * b - 4.0 * c
    if disc < 0.0:
        return 0.0
    roots = [(-b - math.sqrt(disc)) * 0.5, (-b + math.sqrt(disc)) * 0.5]
    pos = [s for s in roots if s > 1e-6]
    return min(pos) if pos else 0.0


def build_in_tube(coll, ball_coll):
    """20. 老版进球管：喇叭口 + 玻璃弯管 + 七道铜环 + 三组磁力线圈 + 两道青环 + 立柱管卡。

    这一轮按工单整段回退：Γ 形直管拆掉，恢复"线圈是视觉主体、玻璃只管反光"的老造型。
    """
    # 1) 喇叭口：这一轮落地。中心 1.00 → 0.78（下沿 0.71），正对传送带末端的接球槽
    #    （槽顶 0.67，缝 0.04）。上口 0.85 正好接玻璃管起点。
    make_cone("TP_InTubeBell", 0.10, 0.17, 0.14, (IN_X, IN_Y, 0.78),
              MATS["M_Brass"], coll, vertices=48, bevel=0.004)
    # 2) 喇叭口 → 立柱的托架，跟着下移到 0.80（0.05 深仍从喇叭面顶到立柱面）
    make_box("TP_BellBracket", (0.05, 0.03, 0.10), (IN_X, 1.335, 0.80),
             MATS["M_Brass"], coll, bevel=0.004, segments=2)

    # 3) 玻璃弯管：五点贝塞尔；第 5 点往里延长 0.124，末端正好扣在罩壁上
    inward = (IN_P4 - IN_P3).normalized()
    p_end = IN_P4 + inward * _dome_surface_t(IN_P4, inward)
    points = [tuple(IN_P0), tuple(IN_P1), tuple(IN_P2), tuple(IN_P3),
              tuple(p_end)]
    tube, pts, handles = make_bezier_tube("TP_GlassTube", points, IN_TUBE_R,
                                          MATS["M_GlassPipe"], coll,
                                          res_u=48, bevel_res=10)
    tube.visible_shadow = False
    tube["path_start"] = points[0]
    tube["path_end"] = points[-1]
    # 把控制点/手柄摊平存成自定义属性，自检要拿它们复算曲线（量管内球有没有贴管）
    tube["curve_pts"] = [c for p in points for c in p]
    tube["curve_hds"] = [c for pair in handles for h in pair for c in h]

    # 4) 七道铜环：环面顺曲线切线
    for i, t in enumerate((0.06, 0.20, 0.34, 0.48, 0.62, 0.76, 0.90), start=1):
        p = curve_point(pts, handles, t)
        rot = z_to_euler(curve_tangent(pts, handles, t))
        make_torus(f"TP_InTubeRing_{i:02d}", 0.097, 0.012, p,
                   MATS["M_Brass"], coll, rot=rot)

    # 5) 三组磁力线圈：每组一只铜套筒 + 四道绕线 + 一块接线块。
    #    这一轮收细：r 0.118 → 0.108、h 0.11 → 0.095，z 微调到 1.30 / 1.56 / 1.82。
    #    绕线跟着收到 0.111（仍然只比筒壁粗 3 mm，是一圈圈"绕"上去的感觉）。
    for g, z in enumerate((1.30, 1.56, 1.82), start=1):
        make_cylinder(f"TP_Coil_{g}", 0.108, 0.095, (IN_X, IN_Y, z),
                      MATS["M_Brass"], coll, bevel=0.006)
        for k in range(4):
            make_torus(f"TP_CoilWinding_{g}_{k + 1}", 0.111, 0.005,
                       (IN_X, IN_Y, z - 0.039 + 0.026 * k),
                       MATS["M_Brass"], coll)
        # 接线块尺寸不变，只是外缘从 1.318 退到 1.308，中心跟着挪 3.5 mm 贴住
        make_box(f"TP_CoilBlock_{g}", (0.06, 0.05, 0.08), (IN_X, 1.3325, z),
                 MATS["M_Brass"], coll, bevel=0.004, segments=2)

    # 6) 两道青色环带（夹在线圈之间）：r 0.100 → 0.095、z 1.43 / 1.69，
    #    材质换 M_TealGlow（带 #2FA79A 自发光），在铜色堆里提一道冷光。
    for i, z in enumerate((1.43, 1.69), start=1):
        make_cylinder(f"TP_TealBand_{i}", 0.095, 0.05, (IN_X, IN_Y, z),
                      MATS["M_TealGlow"], coll, bevel=0.003)

    # 7) 立柱 + 柱脚 + 管卡。管卡横臂转成沿 Y（0.03 宽 × 0.10 长）：
    #    工单给的 0.10 沿 X 摆，两端一头碰不到管卡（1.295）、一头够不着立柱（1.342），
    #    会横在半空；转 90° 后正好从卡箍背面搭到柱面。
    make_cylinder("TP_TubePost", 0.018, 2.05, (IN_X, IN_POST_Y, 1.075),
                  MATS["M_Brass"], coll, vertices=32, bevel=0.002)
    make_cylinder("TP_TubePostFoot", 0.05, 0.02, (IN_X, IN_POST_Y, 0.06),
                  MATS["M_Brass"], coll, vertices=48, bevel=0.003)
    # 管卡跟着直段缩短下移：竖管原本到 1.95，现在到 1.88 就开始拐弯，
    # 卡箍留在 1.98 会歪在弯段外侧、玻璃从环里穿出去，所以整套落到 z 1.88
    # （正好是直段顶点 p1），环面按该点的切线定方向。
    clamp_p = curve_point(pts, handles, 0.25)
    clamp_rot = z_to_euler(curve_tangent(pts, handles, 0.25))
    make_box("TP_ClampArm", (0.03, 0.10, 0.03), (IN_X, 1.315, 1.88),
             MATS["M_Brass"], coll, bevel=0.004, segments=2)
    make_torus("TP_Clamp", 0.095, 0.010, clamp_p,
               MATS["M_Brass"], coll, rot=clamp_rot)

    # 8) 罩壁入口法兰 + 接口短管（同轴，短管缩在法兰后面）
    #    这一轮：法兰 r 0.11 → 0.095 / h 0.03；短管 r 0.095 → 0.088、h 0.07 → 0.12，
    #    短管拉长、退到法兰后面 6 cm，做出"接口套管"的厚度。
    end_dir = curve_tangent(pts, handles, 1.0).normalized()
    make_cylinder("TP_InTubeFlange", 0.095, 0.03, tuple(p_end),
                  MATS["M_Brass"], coll, vertices=48,
                  rot=z_to_euler(end_dir), bevel=0.004)
    make_cylinder("TP_InTubeCollar", 0.088, 0.12,
                  tuple(p_end - end_dir * 0.075), MATS["M_Brass"], coll,
                  vertices=48, rot=z_to_euler(end_dir), bevel=0.004)

    # 9) 磁力铭牌 + 黑字。底板用黄铜而不是白贴纸：这块板正对着管子背面，
    #    白底隔着玻璃会被折成一堆白碎片，看着像管子里飘着纸片；铜底就融进立柱里了。
    make_box("TP_MagPlate", (0.10, 0.006, 0.03), (IN_X, 1.345, 1.15),
             MATS["M_Brass"], coll, bevel=0.002, segments=2)
    make_text("TP_MagText", "MAG-LIFT", 0.016, 0.003,
              (IN_X, 1.349, 1.15), (math.radians(90), 0.0, 0.0),
              MATS["M_Dark"], coll)

    # 10) 管内 5 颗球：t 从喇叭口（0）走到球罩（1）。半径 0.075 → 0.070（管壁留出
    #     1.5 cm 余量，玻璃在 IOR 1.30 下不会把球"撑"到管壁外面去）。
    #     第 1 颗仍用 t=0.035（上一轮定的）：落在喇叭口和第 1 组线圈之间那段空玻璃里，
    #     整颗可见；按工单的 t=0.10 会被线圈和青环夹成一段红套筒。
    for i, t in enumerate((0.035, 0.30, 0.48, 0.66, 0.84), start=1):
        build_pokeball(0.070, f"PB_InTube_{i:02d}",
                       curve_point(pts, handles, t), ball_coll)


def build_pipe_cable(coll):
    """20-补2. 磁力线圈的供电电缆 + 地面接线盒。

    首点回到老位置 (1.50, 1.235, 0.93)：这点在喇叭口下口（r 0.10）范围里，
    像电缆从喇叭口底边钻出来；其余几点不动，仍旧落地进接线盒、再上气瓶。
    """
    cable_pts = (Vector((1.50, 1.235, 0.93)),
                 Vector((1.66, 1.40, 0.45)),
                 Vector((1.95, 1.60, 0.10)),
                 Vector((2.12, 1.70, 0.12)),
                 Vector((2.15, 1.668, 0.50)))
    make_bezier_tube("TP_CoilCable", cable_pts, 0.008, MATS["M_Dark"], coll)
    make_box("TP_JunctionBox", (0.06, 0.04, 0.08), (2.02, 1.66, 0.06),
             MATS["M_Dark"], coll, bevel=0.004, segments=2)
    make_box("TP_JunctionLid", (0.064, 0.044, 0.008), (2.02, 1.66, 0.100),
             MATS["M_Dark"], coll, bevel=0.002, segments=2)


def build_dome_label(coll):
    """20-补3. 球罩正面三行字（贴在玻璃外侧，法线朝 -Y）。

    这一轮回到罩子正中（x = 0）：白球头删掉之后，中线那片玻璃空出来了，
    字不用再往左让，也不带偏航，只按各自 z 算球面 y、绕 X 倾到切平面。
    """
    def _put(name, body, size, x, z, mat):
        dz = z - DOME_Z
        y = -math.sqrt(max(DOME_R ** 2 - x * x - dz * dz, 0.0)) - 0.0040
        tilt = math.degrees(math.asin(max(-1.0, min(1.0, dz / DOME_R))))
        obj = make_text(name, body, size, 0.008, (x, y, z),
                        (math.radians(90.0 - tilt), 0.0, 0.0), mat, coll)
        obj.visible_shadow = False      # 贴字当贴纸用，不在球堆上投影
        return obj

    # 三行都用 M_DomeText（白 + 自发光 0.7）。
    # 这一轮整块左移 0.08、上移 0.04：立柱收细到 0.036 之后中线干净了，但字还是
    # 稍微偏左一点更稳（正对中线时"55"的右笔画会压在立柱上）。
    _put("GM_DomeText_55", "55", 0.15, -0.08, 1.92, MATS["M_DomeText"])
    _put("GM_DomeText_Inside", "POKÉ BALLS INSIDE", 0.040, -0.08, 1.785,
         MATS["M_DomeText"])
    _put("GM_DomeText_Title", "POKÉMON", 0.030, -0.08, 1.740,
         MATS["M_DomeText"])


def build_top_sign(coll):
    """21. 顶部招牌：黄铜外框 + 深蓝面板 + 金色主字 + 小字 + 单根黄铜立柱。

    球罩放大到 r 0.52 后，罩子往后一直伸到 y=0.52；原来立柱站在顶部平台
    (0, 0.45) 会被玻璃穿过去，而新平台只有 0.58 深、也放不下更靠后的柱脚。
    所以立柱改成落在后方大基座上，从基座顶面 0.08 一路升到 2.60，
    顶端一段横臂把招牌接住——柱子与球罩、机身都不打架。

    这一轮再把整块牌子沿 X 左移 0.10（立柱 x 0 → -0.10），让玻璃管的上段
    从招牌右侧通过，画面里不再和立柱叠在一起。

    v19 立柱后退：工单给 y 0.62 → 0.92，但 0.92 落不下去——后方 0.90 处就是
    传送带平台的前脸（CV_Platform 5.80×0.60×0.56 @ y 1.20，占 y 0.90–1.50、
    z 0.06–0.62）。柱脚圆盘 r 0.09，中心 0.92 时盘背到 1.01，整只盘会埋进平台
    里面 11 cm，柱身从平台顶面 0.62 长出来。所以退到几何允许的最大值 y = 0.80：
    盘背 0.89，离平台前脸 0.90 还剩 1 cm；柱身 0.775–0.825，同样不咬平台。
    横臂跟着加长到 0.50（y 0.30–0.80），仍然从牌背 0.30 接住柱顶。
    """
    sx = -0.10
    sign_col_y = 0.80
    make_cylinder("GM_SignColumn", 0.025, 2.52, (sx, sign_col_y, 1.34),
                  MATS["M_Brass"], coll, vertices=48, bevel=0.003)
    make_cylinder("GM_SignBaseDisc", 0.09, 0.02, (sx, sign_col_y, 0.09),
                  MATS["M_Brass"], coll, vertices=48, bevel=0.004)
    make_box("GM_SignArm", (0.06, 0.50, 0.03),
             (sx, (0.30 + sign_col_y) * 0.5, 2.615),
             MATS["M_Brass"], coll, bevel=0.006, segments=2)

    frame = make_box("GM_SignFrame", (0.95, 0.08, 0.34), (sx, 0.30, 2.78),
                     MATS["M_Brass"], coll, bevel=0.02, segments=3)
    panel = make_box("GM_SignPanel", (0.90, 0.01, 0.29), (sx, 0.255, 2.78),
                     MATS["M_SignNavy"], coll, bevel=0.004, segments=2)

    # 文字沿 -Y 挤出：一层金色主字 + 一层小字
    # 主字 0.22 → 0.185：0.22 时 "POKÉMON" 量出来约 1.02 m，比 0.90 的面板还宽，
    # 两头会骑到黄铜框上；0.185 收进约 0.878 m，左右各留 1.1 cm 安全边。
    # 同时整行 z 2.845 → 2.812：字号缩小后 É 的重音仍然顶到框上（旧尺寸时重音
    # 干脆浮在框外 16 mm），下移 33 mm 让它整颗落回 0.29 高的深蓝面板里。
    rot = (math.radians(90), 0.0, 0.0)
    txt_main = make_text("GM_SignText", "POKÉMON", 0.185, 0.012,
                         (sx, 0.2485, 2.812), rot, MATS["M_SignGold"], coll)
    txt_sub = make_text("GM_SignSubText", "CAPSULE MACHINE", 0.045, 0.008,
                        (sx, 0.2485, 2.700), rot, MATS["M_SignGold"], coll)

    # ---- 本轮 13：牌面（框 / 面板 / 主字 / 小字）整体绕 Y 轴滚转 8° ----
    # 牌面在 XZ 平面上、法线朝 -Y，"倾斜"就是绕 Y 轴的面内滚转；立柱与横臂不参与。
    # 四件必须绕同一个轴心 (sx, 2.78) 转，否则文字（中心 2.812）会比面板多挪 4.5 mm。
    tilt = math.radians(8.0)
    pivot = Vector((sx, 0.30, 2.78))

    def _lean(obj, base_rot=(0.0, 0.0, 0.0)):
        d = obj.location - pivot
        obj.location = pivot + Vector((
            d.x * math.cos(tilt) + d.z * math.sin(tilt),
            d.y,
            -d.x * math.sin(tilt) + d.z * math.cos(tilt)))
        obj.rotation_euler = (base_rot[0], base_rot[1] + tilt, base_rot[2])

    for ob in (frame, panel, txt_main, txt_sub):
        _lean(ob, rot if ob.type == 'FONT' else (0.0, 0.0, 0.0))

    # ---- 本轮 14：牌面外沿一圈霓虹金管（4 根 0.012 方条围 0.92 × 0.32，四角倒圆）----
    # y 0.246 在面板前面 4 mm、黄铜框前面 14 mm，就是悬在牌面外沿的一圈灯管
    nbar = 0.012
    nhx, nhz = 0.92 * 0.5, 0.32 * 0.5
    neon = []
    for i, sz in enumerate((-1, 1), start=1):
        neon.append(make_box(f"GM_SignNeon_H{i}", (0.92, nbar, nbar),
                             (sx, 0.246, 2.78 + sz * (nhz - nbar * 0.5)),
                             MATS["M_NeonGold"], coll, bevel=0.006, segments=3))
    for i, sxx in enumerate((-1, 1), start=1):
        neon.append(make_box(f"GM_SignNeon_V{i}", (nbar, nbar, 0.32 - 2 * nbar),
                             (sx + sxx * (nhx - nbar * 0.5), 0.246, 2.78),
                             MATS["M_NeonGold"], coll, bevel=0.006, segments=3))
    for ob in neon:
        _lean(ob)


def build_side_neon(coll):
    """22. 侧面霓虹灯牌：黄铜立柱 + 黑灯箱 + 黄铜外框 + 竖排字母。

    v18 归位到 (0.80, -0.30)：吸气座删掉之后这里不再有底座，牌子往左挪 8 cm，
    主机位里灯牌右缘离喇叭口（x 1.40–1.60）就空出 0.45 m，罩子右边也不再被压。
    立柱 (0.80, -0.23) 落在地面 → 穿过基座顶面 0.08 出来，看着是"站在基座上"。
    注意：0.80 落在红托盘（x 0.52–0.92）的正中，所以托盘整组同轮右移到 1.06
    （见 build_environment 的 EN_Tray），不然立柱会从托盘和球中间穿过去。
    """
    nx, ny = 0.80, -0.30
    make_cylinder("GM_NeonPost", 0.02, 2.10, (nx, ny + 0.07, 1.05),
                  MATS["M_Brass"], coll, bevel=0.003, vertices=32)
    make_box("GM_NeonBox", (0.20, 0.10, 0.85), (nx, ny, 1.65),
             MATS["M_NeonBlack"], coll, bevel=0.02, segments=3)

    # 黄铜外框：4 根细条围住灯箱正面（0.22 × 0.89 的框，卡住 0.20 × 0.85 的箱体）
    for i, sz in enumerate((-1, 1), start=1):
        make_box(f"GM_NeonFrame_H{i}", (0.22, 0.02, 0.02),
                 (nx, ny - 0.048, 1.65 + sz * 0.435), MATS["M_Brass"], coll,
                 bevel=0.004, segments=2)
    for i, sx in enumerate((-1, 1), start=1):
        make_box(f"GM_NeonFrame_V{i}", (0.02, 0.02, 0.87),
                 (nx + sx * 0.11, ny - 0.048, 1.65), MATS["M_Brass"], coll,
                 bevel=0.004, segments=2)

    rot = (math.radians(90), 0.0, 0.0)
    for i, ch in enumerate("PIKACHU"):
        make_text(f"GM_NeonLetter_{i + 1}", ch, 0.08, 0.008,
                  (nx, ny - 0.050, 1.95 - i * 0.10), rot,
                  MATS["M_NeonGold"], coll)


def build_side_details(coll):
    """23. 侧面铭牌 + 24. 散热格栅 ×5（跟着新机身收窄、格栅降到 z 0.30）。"""
    # 铭牌（绕 Z 转 90°，面朝 +X）
    x_plate = body_half_x(0.75) - 0.0015
    make_box("GM_NamePlate", (0.14, 0.008, 0.07), (x_plate, -0.10, 0.75),
             MATS["M_Yellow"], coll, bevel=0.005, segments=2,
             rot=(0, 0, math.radians(90)))
    make_text("GM_NameText", "PokeJoy", 0.026, 0.003,
              (x_plate + 0.004, -0.10, 0.75),
              (math.radians(90), 0.0, math.radians(90)),
              MATS["M_Dark"], coll)

    # 右侧大铭牌（0.18 × 0.006 × 0.12 @ y 0.02 / z 0.62）+ 四角黄铜螺丝。
    # 注意：这个高度正好压着上一轮加的百叶（y −0.09…0.09、z 0.52–0.695），
    # 百叶外沿在 x 0.3535，按你给的 x 0.345 放会整块埋进叶片里，只露出缝里的白边；
    # 所以整块只沿 +X 往外坐 11.5 mm（中心 0.3565，内面正好贴住叶片外沿 0.3535），
    # y / z / 尺寸一个没动——相当于把铭牌用螺丝拧在百叶面板外面。
    x_np = 0.3565
    make_box("GM_SideNamePlate", (0.006, 0.18, 0.12), (x_np, 0.02, 0.62),
             MATS["M_Label"], coll, bevel=0.002, segments=2)
    for i, (sy, sz) in enumerate(((1, 1), (-1, 1), (-1, -1), (1, -1)), start=1):
        make_cylinder(f"GM_SideNameScrew_{i}", 0.006, 0.010,
                      (x_np + 0.002, 0.02 + sy * 0.075, 0.62 + sz * 0.050),
                      MATS["M_Brass"], coll, vertices=20,
                      rot=(0.0, math.radians(90), 0.0), bevel=0.001)

    # 散热格栅：两侧同一排 y、同一高度 z=0.30
    x_grille = body_half_x(0.30) - 0.002
    for i, y in enumerate((0.05, 0.10, 0.15, 0.20, 0.25), start=1):
        make_box(f"GM_Grille_{i:02d}", (0.008, 0.02, 0.08), (x_grille, y, 0.30),
                 MATS["M_Dark"], coll, bevel=0.003, segments=2)
    for i, y in enumerate((0.05, 0.10, 0.15, 0.20, 0.25), start=1):
        make_box(f"GM_GrilleL_{i:02d}", (0.008, 0.02, 0.08), (-x_grille, y, 0.30),
                 MATS["M_Dark"], coll, bevel=0.003, segments=2)

    # 两组格栅各加一圈黄铜边框（比格栅块四周各大 2 cm）
    for sx, tag in ((-1, "L"), (1, "R")):
        xf = sx * (x_grille + 0.003)
        for i, sz in enumerate((-1, 1), start=1):
            make_box(f"GM_GrilleFrame_{tag}_H{i}", (0.008, 0.24, 0.02),
                     (xf, 0.15, 0.30 + sz * 0.05), MATS["M_Brass"], coll,
                     bevel=0.002, segments=2)
        for i, sy in enumerate((-1, 1), start=1):
            make_box(f"GM_GrilleFrame_{tag}_V{i}", (0.008, 0.02, 0.12),
                     (xf, 0.15 + sy * 0.11, 0.30), MATS["M_Brass"], coll,
                     bevel=0.002, segments=2)


def build_body_louvers(coll):
    """两侧散热百叶：每侧 8 片 0.18 × 0.012 × 0.012，z 0.52–0.72（步长 0.025），M_Dark。

    百叶贴在侧壁上，侧壁是锥台，所以每片的 x 都按 body_half_x(z) 单独算，
    统一往外推 4 mm——太浅会被机身吃掉，太深会像一排悬空的板。
    """
    for sx, tag in ((-1, "L"), (1, "R")):
        for i in range(8):
            z = 0.52 + 0.025 * i
            make_box(f"GM_Louver_{tag}_{i + 1}", (0.012, 0.18, 0.012),
                     (sx * (body_half_x(z) + 0.004), 0.0, z),
                     MATS["M_Dark"], coll, bevel=0.003, segments=2)


def build_screws(coll):
    """25. 四条棱边每 0.08 m 一颗黄铜螺丝（每条棱 10 颗，四棱共 40 颗，r 0.006）。

    上一版是"正面四角 12 颗大螺丝 + 棱边 32 颗铆钉"两套件混着用、疏密不匀；
    这一版统一成一排沿黄铜嵌线走的小螺丝：机身 0.80 高，z 从 0.22 到 0.94 每 0.08 一颗。
    螺丝轴朝棱边的外法线（45° 对角），所以用 z_to_euler 把 +Z 转到对角方向；
    机身四角本来就压着一条 GM_BodyEdge 黄铜棱条（比棱线再往外 7 mm），
    螺丝必须坐在棱条外面才看得见——中心取棱线 +8 mm，头露出棱条约 3 mm。
    """
    n = 0
    for sx, sy in ((1, -1), (-1, -1), (-1, 1), (1, 1)):
        diag = Vector((sx * 0.7071, sy * 0.7071, 0.0))
        for k in range(10):
            z = 0.22 + 0.08 * k
            n += 1
            cx = sx * body_half_x(z) + diag.x * 0.008
            cy = sy * body_half_y(z) + diag.y * 0.008
            make_cylinder(f"GM_Screw_{n:02d}", 0.006, 0.012, (cx, cy, z),
                          MATS["M_Brass"], coll, vertices=20,
                          rot=z_to_euler(diag), bevel=0.001)


def build_body_seams(coll):
    """27. 左右竖向门缝（贴合收窄的侧壁，随之微倾）。"""
    taper = math.atan((BODY_HX0 - BODY_HX1) / (BODY_Z1 - BODY_Z0))
    for sx, tag in ((-1, "L"), (1, "R")):
        make_box(f"GM_Seam_{tag}", (0.004, 0.012, 0.72),
                 (sx * (body_half_x(0.58) - 0.0015), 0.05, 0.58),
                 MATS["M_Dark"], coll, bevel=0.0015, segments=2,
                 rot=(0, sx * taper, 0))


# =====================================================================
# 4. 精灵球构造函数（所有精灵球共用同一份网格数据）
# =====================================================================
def build_pokeball_mesh(radius=BALL_R):
    """构建一枚精灵球的共享网格：红上白下 + 黑色环带 + 白盘按钮（黑圈线）。

    材质槽顺序固定为 0 红 / 1 白 / 2 黑（按钮不再用黄铜，所以不再带第 4 槽）。
    所有按钮尺寸按 k = radius / 0.075 等比 —— 0.075 是规格里的基准 R，
    球罩里那颗球正好就是这个半径，其它球靠物体缩放自动跟着走。
    """
    k = radius / BALL_R
    band_h = 0.0045 * k            # 环带半高：面中心 |z| ≤ band_h 判成黑带（直径的 6.5%）
    btn_r = 0.019 * k              # 按钮盘（白）
    btn_h = 0.008
    btn_y = -radius - 0.003        # 盘心：球面再往前 3 mm
    lip_major = 0.025 * k          # 领口（黑，托在盘底的那圈鼓起）
    lip_minor = 0.005 * k
    line_major = 0.010 * k         # 盘面上的内圈线（黑）
    line_minor = 0.0012 * k
    seam_minor = 0.0006 * k        # 环带上下沿的合模线粗细

    bm = bmesh.new()
    # u/v 比默认细：环带是按"面中心 |z| 小于阈值"挑面的，纬线太粗时黑带会被
    # 整整一圈面撑宽（v=24 时黑带占直径 13%，v=96 时约 9.8%，才像参考图里的细带）
    bmesh.ops.create_uvsphere(bm, u_segments=64, v_segments=96, radius=radius)
    bm.faces.ensure_lookup_table()

    # 按面中心 z 分色：上红 / 下白 / 中间黑环带；环带面单独记下来，最后压成平整面
    flat_faces = []
    for i, f in enumerate(bm.faces):
        z = f.calc_center_median().z
        if abs(z) <= band_h:
            f.material_index = 2
            f.smooth = False       # 环带不跟球面一起平滑，边缘才是硬的
            flat_faces.append(i)
        else:
            f.material_index = 0 if z > 0 else 1
            f.smooth = True

    # 合模线：环带上下沿各一圈 0.6 mm 的深色细线（真实精灵球的注塑分型线）。
    # 环半径取球面在该高度的截面半径，管心压在球面上，外露半管——
    # 这样它是"凸出来的一道细棱"，不是贴在球面上的一张薄片。
    seam_major = math.sqrt(max(0.0, radius * radius - band_h * band_h))
    for sgn in (1.0, -1.0):
        seam_mtx = Matrix.Translation((0.0, 0.0, sgn * band_h))
        for f in _add_torus_to_bm(bm, seam_major, seam_minor, seam_mtx,
                                  major_seg=64, minor_seg=6):
            f.material_index = 2
            f.smooth = True

    # 领口：贴在 -Y 极点上的黑色圆环（轴沿 Y，所以绕 X 转 90°）
    lip_mtx = (Matrix.Translation((0.0, -radius, 0.0))
               @ Matrix.Rotation(math.radians(90), 4, 'X'))
    for f in _add_torus_to_bm(bm, lip_major, lip_minor, lip_mtx,
                              major_seg=32, minor_seg=10):
        f.material_index = 2
        f.smooth = True

    # 按钮盘：白色圆柱，立起来朝 -Y，边缘倒 0.001
    disc_mtx = (Matrix.Translation((0.0, btn_y, 0.0))
                @ Matrix.Rotation(math.radians(90), 4, 'X'))
    before = set(bm.faces)
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=32,
                          radius1=btn_r, radius2=btn_r, depth=btn_h,
                          matrix=disc_mtx)
    disc_edges = {e for f in bm.faces if f not in before for e in f.edges}
    if disc_edges:
        try:
            bmesh.ops.bevel(bm, geom=list(disc_edges), offset=0.001,
                            segments=2, profile=0.5, affect='EDGES',
                            clamp_overlap=True)
        except TypeError:          # 老版本 bevel 没有 affect / clamp_overlap
            bmesh.ops.bevel(bm, geom=list(disc_edges), offset=0.001, segments=2)
    for f in bm.faces:
        if f not in before:
            f.material_index = 1
            f.smooth = True

    # 盘面内圈线：贴在按钮盘正面（盘心 -0.004 就是盘面）
    line_mtx = (Matrix.Translation((0.0, btn_y - btn_h * 0.5, 0.0))
                @ Matrix.Rotation(math.radians(90), 4, 'X'))
    for f in _add_torus_to_bm(bm, line_major, line_minor, line_mtx,
                              major_seg=28, minor_seg=8):
        f.material_index = 2
        f.smooth = True

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = mesh_from_bmesh("PB_PokeballMesh", bm, smooth=False)
    flat = set(flat_faces)
    for i, poly in enumerate(me.polygons):     # bmesh 面序 → 网格面序是一致的
        poly.use_smooth = i not in flat
    for key in ("M_PokeRed", "M_PokeWhite", "M_PokeBlack"):
        me.materials.append(MATS[key])
    return me


def _ensure_pokeball_mesh():
    """惰性创建共享网格；场景重置后自动重建。"""
    me = _CACHE["pokeball_mesh"]
    if me is None or me.name not in bpy.data.meshes:
        me = build_pokeball_mesh(BALL_R)
        _CACHE["pokeball_mesh"] = me
    return me


def _random_quaternion(rng=random):
    """四元数均匀采样（Shoemake 法），返回 (w, x, y, z)。

    三个欧拉角各自 uniform 并不等于"朝向均匀"：欧拉角在极点附近密度会挤成一团，
    结果就是黑带总往几个固定方向堆，一眼能看出是随机数凑的。
    q = (√(1-u1)·sin2πu3, √(1-u1)·cos2πu3, √u1·sin2πu2, √u1·cos2πu2)
    在 SO(3) 上才是严格均匀的，任何朝向出现概率一样，黑带方向才是真的乱。
    """
    u1, u2, u3 = rng.random(), rng.random(), rng.random()
    s1, s2 = math.sqrt(1.0 - u1), math.sqrt(u1)
    b, a = 2.0 * math.pi * u3, 2.0 * math.pi * u2
    return (s1 * math.sin(b), s1 * math.cos(b), s2 * math.sin(a), s2 * math.cos(a))


def _cone_quaternion(base_dir, half_angle_deg, rng=random):
    """让球的 +Z（红半球）落在 base_dir 周围 half_angle_deg 的圆锥里，再叠一个随机自转。

    为什么要偏置：纯均匀随机的球堆，从外面看每个方向的红/白面积各占一半，
    整堆远看是一团白（白半球正对镜头的概率一样大）。让红半球朝外——
    即 +Z 与"球心 - 球罩球心"的夹角不超过 60°——镜头看到的就是"红多白少"的一堆球。
    圆锥内按立体角均匀取点（cos 均匀），不是按角度均匀，否则会堆在锥心。
    """
    u = rng.random()
    ct = math.cos(math.radians(half_angle_deg)) * (1.0 - u) + u   # cosθ 在 [cos60°, 1] 均匀
    st = math.sqrt(max(0.0, 1.0 - ct * ct))
    az = rng.uniform(0.0, 2.0 * math.pi)

    up = Vector(base_dir)
    up = up.normalized() if up.length > 1e-9 else Vector((0.0, 0.0, 1.0))
    helper = Vector((0.0, 0.0, 1.0)) if abs(up.z) < 0.9 else Vector((1.0, 0.0, 0.0))
    ex = up.cross(helper).normalized()
    ey = up.cross(ex).normalized()
    d = (up * ct + ex * (st * math.cos(az)) + ey * (st * math.sin(az))).normalized()

    align = Vector((0.0, 0.0, 1.0)).rotation_difference(d)        # +Z → d
    spin = Quaternion(d, rng.uniform(0.0, 2.0 * math.pi))          # 绕 d 自转
    return spin @ align


def build_pokeball(radius=BALL_R, name="PB_Ball", location=(0.0, 0.0, 0.0),
                   collection=None, random_rotation=True,
                   rotation=None, squash_z=1.0, quat=None):
    """生成一枚精灵球：obj.data 指向同一份网格（Linked Duplicate），仅做随机旋转。"""
    mesh = _ensure_pokeball_mesh()
    if collection is None:
        collection = get_collection("02_Pokeballs")

    obj = bpy.data.objects.new(name, mesh)      # ← 共享 mesh
    collection.objects.link(obj)

    s = radius / BALL_R
    obj.scale = (s, s, s * squash_z)            # 不同半径靠物体缩放实现
    obj.location = location
    if quat is not None:                        # 球罩内的球：红半球朝外的定向四元数
        obj.rotation_mode = 'QUATERNION'
        obj.rotation_quaternion = quat
    elif rotation is not None:
        obj.rotation_euler = rotation
    elif random_rotation:
        obj.rotation_mode = 'QUATERNION'
        obj.rotation_quaternion = _random_quaternion()
    return obj


# =====================================================================
# 5. 第一段主流程（扭蛋机主体 + 精灵球）
# =====================================================================
def build_stage1():
    reset_scene()
    bpy.context.scene.unit_settings.system = 'METRIC'
    bpy.context.scene.unit_settings.length_unit = 'METERS'

    build_materials()

    coll_machine = get_collection("01_GachaMachine")
    coll_ball = get_collection("02_Pokeballs")

    build_foot_pads(coll_machine)          # 1
    build_base(coll_machine)               # 2 / 3
    build_body(coll_machine)               # 4
    panel_front = build_front_panel(coll_machine)
    build_top_platform(coll_machine)       # 5
    build_dome(coll_machine)               # 6 / 7
    build_dome_balls(coll_ball)            # 8
    build_mixer(coll_machine, coll_ball)   # 9 / 10
    build_turntable(coll_machine, coll_ball)   # 11
    build_control_panel(coll_machine, panel_front)  # 12 / 13
    build_joystick(coll_machine)           # 14
    build_coin_slot(coll_machine)          # 15 / 16 / 17
    build_ball_door(coll_machine, coll_ball)   # 18（大出球口）
    build_front_trim(coll_machine)         # 18-补（黄铜双线 + 三块铭牌）
    build_body_edges(coll_machine)         # 4-补（四条棱边黄铜嵌线）
    build_side_wheel(coll_machine)         # 右侧大转轮
    build_out_tube(coll_machine, coll_ball)    # 19
    build_in_tube(coll_machine, coll_ball)     # 20（老版玻璃弯管 + 磁力线圈 + 喇叭口 + 立柱）
    build_pipe_cable(coll_machine)             # 20-补2（喇叭口电缆 + 地面接线盒）
    build_dome_label(coll_machine)             # 20-补3（球罩正面三行字）
    build_top_sign(coll_machine)           # 21
    build_side_neon(coll_machine)          # 22
    build_side_details(coll_machine)       # 23 / 24
    build_body_louvers(coll_machine)       # 24-补（两侧百叶 ×8 ×2）
    build_screws(coll_machine)             # 25
    build_body_seams(coll_machine)         # 26

    apply_smooth_queue(30.0)

    n_mesh = len([o for o in coll_machine.objects if o.type == 'MESH'])
    n_ball = len(coll_ball.objects)
    print(f"[构建] 扭蛋机部件 {n_mesh} 个 / 精灵球 {n_ball} 个 / 材质 {len(MATS)} 个")


# =====================================================================
# 6. 第二段：背后传送带系统 + 场景环境
# ---------------------------------------------------------------------
# 复用第一段的工具函数 / MATS / build_pokeball，只新增代码。
# 集合：03_Conveyor（传送带） / 04_Environment（环境）
# =====================================================================


# =====================================================================
# 6. 公共小工具（本段新增）
# =====================================================================
def get_ball_collection():
    """统一精灵球集合名为 02_PokeBalls（兼容第一段里的 02_Pokeballs 写法）。"""
    coll = bpy.data.collections.get("02_PokeBalls")
    if coll is not None:
        return coll
    old = bpy.data.collections.get("02_Pokeballs")
    if old is not None:
        old.name = "02_PokeBalls"      # 直接改名，球一个都不会丢
        return old
    return get_collection("02_PokeBalls")


def make_cone(name, r_bottom, r_top, depth, loc, mat, coll,
              vertices=48, rot=(0, 0, 0), bevel=0.0):
    """圆锥 / 圆台：r_bottom 为底面半径，r_top 为顶面半径。"""
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=vertices,
                          radius1=r_bottom, radius2=r_top, depth=depth)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    obj = link_object(name, mesh_from_bmesh(name, bm), coll)
    obj.location = loc
    obj.rotation_euler = rot
    assign_material(obj, mat)
    if bevel > 0.0:
        add_bevel(obj, min(bevel, 0.4 * min(r_bottom, r_top, depth * 0.5)), 2)
    queue_smooth(obj)
    return obj


def make_oriented_cylinder(name, radius, depth, loc, axis_dir, mat, coll,
                           vertices=24, bevel=0.0):
    """把朝向烘焙进网格的圆柱（物体旋转保持 0），方便后面接 Array 做阵列。"""
    rot_mtx = Vector((0.0, 0.0, 1.0)).rotation_difference(Vector(axis_dir)).to_matrix().to_4x4()
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=vertices,
                          radius1=radius, radius2=radius, depth=depth,
                          matrix=rot_mtx)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    obj = link_object(name, mesh_from_bmesh(name, bm), coll)
    obj.location = loc
    assign_material(obj, mat)
    if bevel > 0.0:
        add_bevel(obj, min(bevel, 0.4 * min(radius, depth)), 2)
    queue_smooth(obj)
    return obj


def add_array(obj, name, count, offset):
    """给物体加一个固定间距的 Array（比相对偏移直观：offset 就是米）。"""
    mod = obj.modifiers.new(name, 'ARRAY')
    mod.fit_type = 'FIXED_COUNT'
    mod.count = count
    mod.use_relative_offset = False
    mod.use_constant_offset = True
    mod.constant_offset_displace = offset
    return mod


# =====================================================================
# 7. 背后传送带系统（集合 03_Conveyor）
# =====================================================================
def build_conveyor_base(coll):
    """1. 抬高平台 5.80×0.60×0.56 @ (-1.30,1.20,0.34) + 2. 带面 + 3. 防滑纹 ×28。

    平台顶面落在 z=0.62，带面 0.04 厚、中心 0.60 正好嵌进台面与台面齐平；
    球按 r 0.075 坐在 0.62 上，球心 0.695（规格写的 0.675 是按旧平台顶 0.56 算的，
    照抄会让球埋进带面 2 cm）。
    """
    make_box("CV_Platform", (5.80, 0.60, 0.56), (-1.30, 1.20, 0.34),
             MATS["M_Cream"], coll, bevel=0.02, segments=3)
    make_box("CV_Belt", (5.60, 0.44, 0.04), (-1.30, 1.20, 0.60),
             MATS["M_BeltDark"], coll, bevel=0.010, segments=3)

    # 防滑纹：黄铜细条，截面 0.015 × 0.010，x 从 -4.00 到 1.40，步长 0.20，共 28 根
    x = -4.00
    for i in range(28):
        make_box(f"CV_BeltRib_{i + 1:02d}", (0.015, 0.44, 0.010),
                 (x, 1.20, 0.625), MATS["M_Brass"], coll,
                 bevel=0.002, segments=2)
        x += 0.20

    # 平台正面（y = 0.90）一条红装饰带 + 上下沿两道黄铜包边，全部 5.8 m 通长
    make_box("CV_FrontStripe", (5.80, 0.02, 0.06), (-1.30, 0.905, 0.52),
             MATS["M_Red"], coll, bevel=0.006, segments=2)
    for i, sy in enumerate((-1, 1), start=1):
        make_box(f"CV_BrassEdge_{i}", (5.80, 0.02, 0.015),
                 (-1.30, 1.20 + sy * 0.29, 0.615), MATS["M_Brass"], coll,
                 bevel=0.003, segments=2)

    # 平台底部四个角垫：把 5.8 m 长的平台从地板上抬起来。
    # 规格的 "±2.75" 是相对平台中心 (-1.30) 说的，不是世界原点，
    # 所以四角落在 x = -1.30 ± 2.75（即 -4.05 / 1.45），不能写成 ±2.75。
    for i, (sx, sy) in enumerate(((1, -1), (-1, -1), (-1, 1), (1, 1)), start=1):
        make_box(f"CV_Foot_{i}", (0.12, 0.12, 0.06),
                 (-1.30 + sx * 2.75, 1.20 + sy * 0.22, 0.03), MATS["M_RedDeep"],
                 coll, bevel=0.008, segments=2)

    # 正面竖向黄铜分缝 ×4：把 5.8 m 柜体分成 5 段（x -3.475 / -2.025 / -0.575 / 0.875）
    for i in range(4):
        x = -1.30 + (-2.175 + 1.45 * i)
        make_box(f"CV_FrontSeam_{i + 1}", (0.014, 0.014, 0.52),
                 (x, 0.890, 0.35), MATS["M_Brass"], coll, bevel=0.002, segments=2)

    # 底部踢脚线：深色一条，压在柜体下沿（z 0.06 起）
    make_box("CV_Kickboard", (5.80, 0.020, 0.06), (-1.30, 0.890, 0.090),
             MATS["M_Dark"], coll, bevel=0.003, segments=2)

    # 右端 "BALL FEED →" 标牌：深蓝底 + 金字 + 一只小箭头（默认字体没有 → 字形，箭头用几何体拼）
    make_box("CV_FeedSignPlate", (0.46, 0.012, 0.10), (1.16, 0.888, 0.520),
             MATS["M_SignNavy"], coll, bevel=0.004, segments=2)
    make_text("CV_FeedSignText", "BALL FEED", 0.038, 0.003, (1.135, 0.882, 0.520),
              (math.radians(90), 0.0, 0.0), MATS["M_SignGold"], coll)
    make_box("CV_FeedArrowShaft", (0.055, 0.010, 0.012), (1.325, 0.882, 0.520),
             MATS["M_SignGold"], coll, bevel=0.002, segments=2)
    make_cone("CV_FeedArrowHead", 0.024, 0.0, 0.045, (1.372, 0.882, 0.520),
              MATS["M_SignGold"], coll, vertices=3,
              rot=(0.0, math.radians(90), 0.0))


def build_conveyor_rollers(coll):
    """4. 两端黄铜滚筒（x -4.20 / 1.60）+ 5. 黄铜圆杆护栏（每 0.5 m 一根立柱，共 12 根）。"""
    for sx, tag in ((-1, "L"), (1, "R")):
        make_cylinder(f"CV_Roller_{tag}", 0.08, 0.46, (sx * 2.90 - 1.30, 1.20, 0.64),
                      MATS["M_Brass"], coll, vertices=48,
                      rot=(math.radians(90), 0, 0), bevel=0.006)
    # 护栏：r 0.012 的黄铜圆杆贴着带面两侧，立柱立在平台顶面（z=0.62）
    x_posts = [-4.10 + 0.50 * i for i in range(12)]
    for i, sy in enumerate((-1, 1), start=1):
        y = 1.20 + sy * 0.25
        make_cylinder(f"CV_Rail_{i}", 0.012, 5.60, (-1.30, y, 0.70),
                      MATS["M_Brass"], coll, vertices=48,
                      rot=(0, math.radians(90), 0), bevel=0.002)
        for j, x in enumerate(x_posts, start=1):
            make_cylinder(f"CV_RailPost_{i}{j}", 0.012, 0.08, (x, y, 0.66),
                          MATS["M_Brass"], coll, vertices=24, bevel=0.002)


def build_conveyor_balls(coll):
    """6. 传送带上的精灵球 ×14：r 0.075，x 间距 0.30–0.40 随机、y 抖动 ±0.03。

    球距固定 0.35 时，14 颗球在 4.5 m 上排得像尺子量的；改成每颗之间随机
    0.30–0.40、横向再抖 ±3 cm，才有"随手摆上去"的松弛感。
    随机数用独立 Random(SEED + 13)，不干扰球罩撒点和材质那几条随机序列。
    """
    rng = random.Random(SEED + 13)
    x = -4.00
    for i in range(14):
        y = 1.20 + rng.uniform(-0.03, 0.03)
        build_pokeball(BALL_R, f"PB_Belt_{i + 1:02d}", (x, y, 0.695), coll)
        x += rng.uniform(0.30, 0.40)


def build_conveyor_funnel(coll):
    """7. 右端黄铜接球槽：球从带面滚到尽头先落进这只铜槽。

    原来那只朝上的接球漏斗已经由新玻璃管下口的喇叭（TP_InTubeBell）替代，
    这里只保留托住球的槽体。
    这一轮槽体从 x 1.60 左移 10 cm 到 1.50：喇叭口落地后中心在 x 1.50
    （下口 r 0.10 → 1.40…1.60），槽体留在 1.60 只有半只接在喇叭下面，
    挪到 1.50 之后槽口 1.40…1.60 正好整只在喇叭正下方，带面没动。
    """
    make_box("CV_CatchTrough", (0.20, 0.30, 0.05), (1.50, 1.20, 0.645),
             MATS["M_Brass"], coll, bevel=0.008, segments=2)

    # 侧面每 1.0 m 一块黄铜小铭牌（0.10 × 0.006 × 0.04），贴在平台正面 y=0.90
    for i, x in enumerate((-3.80, -2.80, -1.80, -0.80, 0.20, 1.20), start=1):
        make_box(f"CV_NamePlate_{i}", (0.10, 0.006, 0.04), (x, 0.898, 0.40),
                 MATS["M_Brass"], coll, bevel=0.003, segments=2)


def build_conveyor_details(coll):
    """8. 警示灯 + 9. 装饰方块 ×3（都跟着平台顶面 0.62 上抬）。"""
    make_cylinder("CV_WarnLightBase", 0.03, 0.03, (-1.45, 0.95, 0.635),
                  MATS["M_Dark"], coll, vertices=48, bevel=0.004)
    make_sphere("CV_WarnLight", 0.03, (-1.45, 0.95, 0.668),
                MATS["M_Emit_Red"], coll, u=32, v=16)

    cubes = (
        ("CV_DecoCube_1", (-1.60, 0.90, 0.06), "M_Pink"),
        ("CV_DecoCube_2", (1.60, 1.50, 0.06), "M_Cream"),
        ("CV_DecoCube_3", (-1.70, 1.60, 0.06), "M_Pink"),
    )
    for name, loc, key in cubes:
        make_box(name, (0.12, 0.12, 0.12), loc, MATS[key], coll,
                 bevel=0.015, segments=3)


def build_conveyor(coll_conv, ball_coll):
    build_conveyor_base(coll_conv)
    build_conveyor_rollers(coll_conv)
    build_conveyor_balls(ball_coll)
    build_conveyor_funnel(coll_conv)
    build_conveyor_details(coll_conv)


# =====================================================================
# 8. 场景环境（集合 04_Environment）
# =====================================================================
def build_floor_material():
    """棋盘格地砖材质：Object 坐标 + Checker，Scale 2 → 0.5 m 一格。"""
    mat = bpy.data.materials.get("M_FloorCheck")
    if mat is None:
        mat = bpy.data.materials.new("M_FloorCheck")
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")

    coord = nt.nodes.new("ShaderNodeTexCoord")
    checker = nt.nodes.new("ShaderNodeTexChecker")
    checker.inputs["Scale"].default_value = 2.0
    # 直接取 M_FloorA / M_FloorB 的线性色，保证和材质表一致
    checker.inputs["Color1"].default_value = tuple(MATS["M_FloorA"].diffuse_color)
    checker.inputs["Color2"].default_value = tuple(MATS["M_FloorB"].diffuse_color)
    nt.links.new(coord.outputs["Object"], checker.inputs["Vector"])
    nt.links.new(checker.outputs["Color"], bsdf.inputs["Base Color"])
    _set_socket(bsdf, ("Roughness",), 0.35)

    mat.diffuse_color = hex_color("#F0D9A8")
    return mat


def build_floor(coll):
    """1. 地面 8×8 m 棋盘格。"""
    bm = bmesh.new()
    vs = [bm.verts.new(co) for co in ((-4, -4, 0), (4, -4, 0), (4, 4, 0), (-4, 4, 0))]
    bm.faces.new(vs)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    obj = link_object("EN_Floor", mesh_from_bmesh("EN_Floor", bm), coll)
    assign_material(obj, build_floor_material())
    return obj


def build_back_wall(coll):
    """2. 后墙 6.0×0.2×3.2 + 墙面凸点（Array 30×16，铺到 3.1 m 高）。

    高度 2.6 → 2.9 → 3.2：2.6 时画面右上角还会露出一块世界背景，2.8 只剩一条
    细缝，2.9 刚好盖住大半；这一轮按 +0.4 做到 3.0 后发现右边缘仍剩一个三角，
    补到 3.2 才彻底盖住（凸点从 14 排补到 16 排，一直铺到画面顶边之外）。
    """
    make_box("EN_BackWall", (6.0, 0.2, 3.2), (0, 3.0, 1.60),
             MATS["M_Pink"], coll, bevel=0.02, segments=3)

    stud = make_oriented_cylinder("EN_BackWallStud", 0.03, 0.02,
                                  (-2.90, 2.89, 0.10), (0, 1, 0),
                                  MATS["M_Pink"], coll, vertices=24, bevel=0.003)
    add_array(stud, "ArrayX", 30, (0.20, 0.0, 0.0))
    add_array(stud, "ArrayZ", 16, (0.0, 0.0, 0.20))


def build_side_wall(coll):
    """3. 侧墙 0.2×4.5×3.2 + 朝 -X 面的凸点（Array 23×16）。

    侧墙必须比后墙往前多伸 1.5 m（y = -1.5 … 3.0）：
    机位在左前方，画面右边缘那束视线是从侧墙"前缘以外"擦过去的，
    墙只加高不往前伸，右上角照样会露出世界背景（已用纯绿世界实测过）。
    """
    make_box("EN_SideWall", (0.2, 4.5, 3.2), (3.0, 0.75, 1.60),
             MATS["M_Pink"], coll, bevel=0.02, segments=3)

    stud = make_oriented_cylinder("EN_SideWallStud", 0.03, 0.02,
                                  (2.89, -1.40, 0.10), (1, 0, 0),
                                  MATS["M_Pink"], coll, vertices=24, bevel=0.003)
    add_array(stud, "ArrayY", 23, (0.0, 0.20, 0.0))
    add_array(stud, "ArrayZ", 16, (0.0, 0.0, 0.20))


def build_frame_columns(coll):
    """4. 黄铜框架柱 ×2（v18：中间的 2 号柱已整根删除）。

    v17 已经把三根柱改通高 0 → 3.00；v18 删掉 x 0 的那根，剩下 1 号（−1.5）和
    3 号（1.5 → 1.72）。v19 再把 3 号从 1.72 推到 1.85：1.72 时柱面 1.645 只离线
    圈外缘 1.616 三厘米，主机位里柱子和线圈贴成一条；1.85 之后柱面 1.775，间隙
    拉到 15.9 cm，而且投影上从 PIKACHU 灯箱（x 0.70–0.90）左边框后头挪开了。

    为什么删 2 号：它正对球罩后方（罩 r 0.52），球罩 IOR 1.45 当透镜，把 0.15 宽
    的柱子放大成屏幕上约 0.26 宽的一条黄铜带，正压在三行罩壁字后面。整根删掉，
    不留半截（半截会变成"断柱"，贴着罩子更难看）。

    柱顶停在 3.0、墙顶 3.2，留 0.20 檐口带；柱深 0.25、中心 y 2.95，咬进墙里
    17.5 cm、朝外凸 7.5 cm，是壁柱不是圆柱。柱础 / 柱头同材质，各 0.2/0.19 宽。
    """
    for i, x in ((1, -1.5), (3, 1.85)):
        make_box(f"EN_FrameColumn_{i}", (0.15, 0.25, 3.0), (x, 2.95, 1.5),
                 MATS["M_Brass"], coll, bevel=0.02, segments=3)
        # 柱础：比柱身宽 2.5 cm / 深 2.5 cm，12 cm 高，落地
        make_box(f"EN_FrameColumnBase_{i}", (0.20, 0.30, 0.12), (x, 2.95, 0.06),
                 MATS["M_Brass"], coll, bevel=0.01, segments=2)
        # 柱头：压住柱顶，8 cm 高（2.92–3.00），比柱身宽 2 cm
        make_box(f"EN_FrameColumnCap_{i}", (0.19, 0.29, 0.08), (x, 2.95, 2.96),
                 MATS["M_Brass"], coll, bevel=0.01, segments=2)


def build_tank(coll):
    """右侧黄铜压力罐：整只挪到传送带右后方 (2.15, 1.80, 0.38)。

    罐体 / 半球盖 / 箍 / 压力表 / 三只红脚同步平移，罐身尺寸一点没动；
    注意罐底离地 0.105（它已经站到基座外面了，基座 x 只到 1.55），
    所以三只红脚从地面顶到罐底，罐子才是"站"着的而不是浮着。
    原来那根连到机身右侧的管子已删除，改成从罐顶沿传送带侧边走线、
    一直接到磁力线圈底部的一根供电/供压管，沿线 4 个管卡。
    """
    cx, cy, cz = 2.15, 1.80, 0.415
    tank_r, tank_h = 0.14, 0.62
    make_cylinder("EN_Tank", tank_r, tank_h, (cx, cy, cz), MATS["M_Brass"],
                  coll, vertices=48, bevel=0.008)
    make_sphere("EN_TankCap", tank_r, (cx, cy, cz + tank_h * 0.5), MATS["M_Brass"], coll,
                u=48, v=24, scale=(1.0, 1.0, 0.4))
    make_torus("EN_TankBand", tank_r + 0.005, 0.012, (cx, cy, cz),
               MATS["M_Brass"], coll)

    # 压力表：白盘 + 黄铜圈 + 红指针，一起贴在罐身正面（-Y）
    fy = cy - tank_r
    gz = cz + 0.125
    make_cylinder("EN_GaugeFace", 0.05, 0.012, (cx, fy - 0.004, gz),
                  MATS["M_White"], coll, vertices=48,
                  rot=(math.radians(90), 0.0, 0.0), bevel=0.003)
    make_torus("EN_GaugeRing", 0.052, 0.006, (cx, fy - 0.008, gz),
               MATS["M_Brass"], coll, rot=(math.radians(90), 0.0, 0.0))
    make_box("EN_GaugeNeedle", (0.04, 0.004, 0.006), (cx, fy - 0.012, gz + 0.01),
             MATS["M_Red"], coll, bevel=0.001, segments=2)

    # 罐底三只红脚，沿圆周均布。
    # 罐底 0.105 落在基座外面（基座 x 只到 1.55），脚要是还按原来 0.04 高就缩在
    # 罐身里面、整只罐子看着是悬空的 —— 所以把脚从地面一直顶到罐底。
    for i in range(3):
        a = 2.0 * math.pi * i / 3.0 + math.pi / 6.0
        make_cylinder(f"EN_TankFoot_{i + 1}", 0.02, 0.105,
                      (cx + 0.10 * math.cos(a), cy + 0.10 * math.sin(a),
                       0.0525), MATS["M_RedDeep"], coll,
                      vertices=24, bevel=0.003)

    top_z = cz + tank_h * 0.5                 # 0.725
    cap_top = top_z + tank_r * 0.4            # 半球盖顶点 0.781

    # 罐顶出管口的黄铜接头：压在半球盖上，管子从它头顶出来（r 0.035 / h 0.03）
    make_cylinder("EN_TankOutlet", 0.035, 0.03, (cx, cy, cap_top + 0.006),
                  MATS["M_Brass"], coll, vertices=32, bevel=0.004)

    # 阀门手轮：杆 + 轮缘 + 3 根轮辐，装在接头正上方
    make_cylinder("EN_TankValveStem", 0.012, 0.055, (cx, cy, cap_top + 0.048),
                  MATS["M_Brass"], coll, vertices=24, bevel=0.002)
    make_torus("EN_TankValveWheel", 0.050, 0.008, (cx, cy, cap_top + 0.078),
               MATS["M_Brass"], coll, major_seg=40, minor_seg=10)
    for i in range(3):
        a = 2.0 * math.pi * i / 3.0
        make_box(f"EN_TankValveSpoke_{i + 1}", (0.052, 0.008, 0.006),
                 (cx + 0.025 * math.cos(a), cy + 0.025 * math.sin(a),
                  cap_top + 0.078), MATS["M_Brass"], coll,
                 bevel=0.001, segments=1, rot=(0.0, 0.0, a))

    # 安全阀：半球盖偏后侧一只小圆柱 + 压帽 + 泄放弯头
    sv_x = cx + 0.075
    make_cylinder("EN_TankSafetyValve", 0.022, 0.075, (sv_x, cy, 0.795),
                  MATS["M_Brass"], coll, vertices=24, bevel=0.003)
    make_sphere("EN_TankSafetyCap", 0.024, (sv_x, cy, 0.834), MATS["M_Brass"],
                coll, u=24, v=12, scale=(1.0, 1.0, 0.7))
    make_box("EN_TankSafetyLever", (0.07, 0.012, 0.012), (sv_x + 0.02, cy, 0.845),
             MATS["M_RedDeep"], coll, bevel=0.002, segments=2)

    # "N₂" 铭牌：默认字体没有下标 ₂，拆成 "N" + 小号 "2" 两块文字
    make_box("EN_TankNamePlate", (0.13, 0.006, 0.075), (cx, fy + 0.002, 0.290),
             MATS["M_Label"], coll, bevel=0.003, segments=2)
    make_text("EN_TankNameN", "N", 0.055, 0.003, (cx - 0.016, fy - 0.003, 0.290),
              (math.radians(90), 0.0, 0.0), MATS["M_Red"], coll)
    make_text("EN_TankName2", "2", 0.030, 0.003, (cx + 0.020, fy - 0.003, 0.276),
              (math.radians(90), 0.0, 0.0), MATS["M_Red"], coll)

    # 罐顶 → 吸气座侧面的黄铜管路（沿传送带右后方走线）：
    # 管径加粗到 r 0.025，两端各一个法兰，中间 3 个管卡等距分布；
    # 末点本轮从 (1.73, 1.24, 0.95) 落到 0.73，正好插进吸气座（z 0.62–0.84）的侧面。
    pts = [(cx, cy, cap_top + 0.022), (cx, cy, 1.02), (1.98, 1.58, 1.02),
           (1.82, 1.34, 0.98), (1.73, 1.24, 0.73)]
    _, tp, th = make_bezier_tube("EN_TankPipe", pts, 0.025, MATS["M_Brass"],
                                 coll, res_u=16, bevel_res=4)
    for i, t in enumerate((0.0, 1.0), start=1):
        p = curve_point(tp, th, t)
        make_cylinder(f"EN_TankPipeFlange_{i}", 0.045, 0.02, p,
                      MATS["M_Brass"], coll, vertices=32,
                      rot=z_to_euler(curve_tangent(tp, th, t)), bevel=0.004)
    for i, t in enumerate((0.25, 0.50, 0.75), start=1):
        p = curve_point(tp, th, t)
        make_torus(f"EN_TankPipeClamp_{i}", 0.032, 0.008, p,
                   MATS["M_Brass"], coll,
                   rot=z_to_euler(curve_tangent(tp, th, t)))


def build_plinth(coll, ball_coll):
    """大基座平台：奶油台面 + 深红底板 + 黄铜包边 / 角码 + 台上摆件。"""
    cx, cy = PLINTH_CX, PLINTH_CY
    make_box("EN_PlinthRed", (2.70, 1.90, 0.06), (cx, cy, 0.03),
             MATS["M_RedDeep"], coll, bevel=0.015, segments=3)
    make_box("EN_Plinth", (2.60, 1.80, 0.08), (cx, cy, 0.04),
             MATS["M_Cream"], coll, bevel=0.02, segments=3)

    # 上表面四边黄铜包边（截面 0.03 × 0.015）
    z_edge = PLINTH_TOP
    for i, sy in enumerate((-1, 1), start=1):
        make_box(f"EN_PlinthTrim_X{i}", (2.58, 0.03, 0.015),
                 (cx, cy + sy * 0.885, z_edge), MATS["M_Brass"], coll,
                 bevel=0.003, segments=2)
    for i, sx in enumerate((-1, 1), start=1):
        make_box(f"EN_PlinthTrim_Y{i}", (0.03, 1.78, 0.015),
                 (cx + sx * 1.285, cy, z_edge), MATS["M_Brass"], coll,
                 bevel=0.003, segments=2)

    # 四角黄铜角码：每角两根 0.12 × 0.03 × 0.02 拼成 L
    for i, (sx, sy) in enumerate(((1, -1), (-1, -1), (-1, 1), (1, 1)), start=1):
        corner_x = cx + sx * 1.285
        corner_y = cy + sy * 0.885
        make_box(f"EN_PlinthCorner_{i}X", (0.12, 0.03, 0.02),
                 (corner_x - sx * 0.06, corner_y, z_edge + 0.008),
                 MATS["M_Brass"], coll, bevel=0.003, segments=2)
        make_box(f"EN_PlinthCorner_{i}Y", (0.03, 0.12, 0.02),
                 (corner_x, corner_y - sy * 0.06, z_edge + 0.008),
                 MATS["M_Brass"], coll, bevel=0.003, segments=2)

    # 四角的黄铜圆形地脚螺栓（r 0.03 / h 0.02），压在台面四角、角码内侧
    for i, (sx, sy) in enumerate(((1, -1), (-1, -1), (-1, 1), (1, 1)), start=1):
        make_cylinder(f"EN_PlinthBolt_{i}", 0.03, 0.02,
                      (cx + sx * 1.20, cy + sy * 0.82, z_edge + 0.010),
                      MATS["M_Brass"], coll, vertices=32, bevel=0.003)

    # --- 台上摆件 ---
    # 左前：红色小推车（复用 build_toy_car）；轮子底在 z-0.07，抬到 0.15 才坐在基座上
    build_toy_car("EN_Cart", (-1.00, -0.30, 0.15), 30.0, coll)

    # 右前：红托盘 + 6 颗精灵球（两排三列）
    # v18：灯牌立柱归位到 x 0.80 之后，正好落在原来 (0.72) 那只托盘的正中
    # （托盘 0.52–0.92），立柱会从盘面和球中间穿过去。托盘整组右移到 1.06
    # （0.86–1.26）：左沿离立柱外缘 0.82 留 4 cm，右沿离基座边 1.50 还有 24 cm，
    # 前面 y −0.39 跟原来一样贴着基座前缘（基座 y 到 −0.40）。
    tray_x, tray_y = 1.06, -0.24
    make_box("EN_Tray", (0.40, 0.30, 0.06), (tray_x, tray_y, 0.11),
             MATS["M_RedDeep"], coll, bevel=0.010, segments=3)
    for r, dy in enumerate((-0.08, 0.08), start=1):
        for c, dx in enumerate((-0.12, 0.0, 0.12), start=1):
            build_pokeball(0.07, f"PB_Tray_{r}{c}",
                           (tray_x + dx, tray_y + dy, 0.17), ball_coll)

    # 左侧：奶油小机箱 + 墨绿屏幕（箱子 0.30 宽，放在 -0.93 才不探出基座边缘）
    make_box("EN_Crate", (0.30, 0.25, 0.35), (-0.93, 0.55, 0.255),
             MATS["M_Cream"], coll, bevel=0.015, segments=3)
    make_box("EN_CrateScreen", (0.22, 0.01, 0.16), (-0.93, 0.420, 0.300),
             MATS["M_Teal"], coll, bevel=0.004, segments=2)


def make_glass_jar(name, radius, height, loc, coll):
    """开口玻璃罐：无盖圆筒 + Solidify 加壁厚 + 单独底片。

    罐子用单独的 M_GlassJar（roughness 0.05）：球罩那份 0.015 的玻璃贴在
    罐身上会把背后的墙面糊成一片，罐子要稍糊一点才像厚壁玻璃储物罐。
    """
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=False, cap_tris=False, segments=48,
                          radius1=radius, radius2=radius, depth=height)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    obj = link_object(name, mesh_from_bmesh(name, bm), coll)
    obj.location = loc
    assign_material(obj, MATS["M_GlassJar"])
    add_solidify(obj, 0.008, offset=-1.0)
    queue_smooth(obj)

    # 底片（略下沉，避免和筒壁共面）
    make_cylinder(name + "_Bottom", radius, 0.008,
                  (loc[0], loc[1], loc[2] - height * 0.5 + 0.004),
                  MATS["M_GlassJar"], coll, vertices=48, bevel=0.002)
    return obj


def make_label_band(name, radius, height, loc, coll):
    """标签条：一圈开口薄筒（纸标签），套在罐身外面。"""
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=False, cap_tris=False, segments=48,
                          radius1=radius, radius2=radius, depth=height)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    obj = link_object(name, mesh_from_bmesh(name, bm), coll)
    obj.location = loc
    assign_material(obj, MATS["M_Label"])
    add_solidify(obj, 0.002, offset=1.0)
    queue_smooth(obj)
    return obj


def build_lab_props(coll, ball_coll):
    """5. 实验室元素：玻璃罐 / 显示器 / 横向管道 / 按钮面板。"""
    # --- 玻璃罐 ×3 + 罐内精灵球 ---
    # 罐子直径 0.24，必须整体前移到墙面前方；另加一层薄托板避免悬空
    shelf_y = 2.71
    make_box("EN_LabShelf", (1.30, 0.34, 0.06), (-1.80, shelf_y, 0.696),
             MATS["M_Metal"], coll, bevel=0.010, segments=3)
    for i, x in enumerate((-2.20, -1.80, -1.40), start=1):
        make_glass_jar(f"EN_Jar_{i}", 0.12, 0.45, (x, 2.70, 0.95), coll)
        # 黄铜盖：扣在罐口（罐顶 1.175），r 0.125 比罐身多出 5 mm 当帽檐，顶上再加一颗抓手钮
        make_cylinder(f"EN_JarLid_{i}", 0.125, 0.028, (x, 2.70, 1.189),
                      MATS["M_Brass"], coll, vertices=48, bevel=0.004)
        make_sphere(f"EN_JarKnob_{i}", 0.022, (x, 2.70, 1.212), MATS["M_Brass"],
                    coll, u=24, v=12, scale=(1.0, 1.0, 0.75))
        # 纸质标签条：贴在罐身中段
        make_label_band(f"EN_JarLabel_{i}", 0.124, 0.060, (x, 2.70, 0.900), coll)
        build_pokeball(0.07, f"PB_Jar_{i}", (x, 2.70, 0.800), ball_coll)

    # --- 墙面两件：带框海报（顶掉原来的两块蓝屏）+ 圆形挂钟（顶掉黄色按钮面板）---
    # 海报整组 (−1.35, 1.55) → (−1.15) → (−0.98)：一路往右让 EN_FrameColumn_1。
    # v18 定在 −0.98：框 0.86 宽 → 左沿 −1.410，柱面 −1.425，留 1.5 cm 缝。
    # （工单写的是 −1.00，那样左沿 −1.430 会压进柱面 5 mm，自检那条"包围盒 x 不重叠"
    #   过不了，所以按"留 2 cm 余量"的本意多让 2 cm。）
    pos_x, pos_z = -0.98, 1.55
    make_box("EN_PosterFrame", (0.86, 0.03, 0.62), (pos_x, 2.872, pos_z),
             MATS["M_Brass"], coll, bevel=0.008, segments=3)
    make_box("EN_PosterArt", (0.78, 0.012, 0.54), (pos_x, 2.856, pos_z),
             MATS["M_Poster"], coll, bevel=0.002, segments=2)
    # 海报压角：四角四片小黄铜片
    for i, (sx, sy) in enumerate(((1, -1), (-1, -1), (-1, 1), (1, 1)), start=1):
        make_box(f"EN_PosterClip_{i}", (0.06, 0.012, 0.06),
                 (pos_x + sx * 0.37, 2.848, pos_z + sy * 0.25),
                 MATS["M_Brass"], coll, bevel=0.004, segments=2)

    # 挂钟：白盘 + 黄铜圈 + 4 个刻度 + 时针分针 + 中心帽
    # 整组从 (1.30, 1.85) 挪到 (0.80, 1.95)：往左让开玻璃管顶弧（最高点 x 1.22 / z 2.36），
    # 同时抬 10 cm，钟沿下沿 1.80，离罩顶 2.07 还有 27 cm，不压球罩。
    # v19 再整组平移到 (1.12, 2.02)：0.80 时它正躲在 PIKACHU 灯箱（x 0.70–0.90、
    # z 1.225–2.075）后头，主机位里只剩半圈；右移 0.32、抬 0.07 之后钟心离开灯箱
    # 右沿 0.22，指针 / 刻度 / 中心帽全部按 clk_x / clk_z 偏移，相对位置一点没动。
    clk_x, clk_z, clk_y = 1.12, 2.02, 2.874
    make_cylinder("EN_ClockFace", 0.145, 0.020, (clk_x, clk_y, clk_z),
                  MATS["M_White"], coll, vertices=48,
                  rot=(math.radians(90), 0.0, 0.0), bevel=0.003)
    make_torus("EN_ClockRing", 0.150, 0.012, (clk_x, clk_y - 0.006, clk_z),
               MATS["M_Brass"], coll, rot=(math.radians(90), 0.0, 0.0))
    for i, a in enumerate((0.0, 90.0, 180.0, 270.0), start=1):
        rad = math.radians(a)
        make_box(f"EN_ClockTick_{i}", (0.008, 0.004, 0.030),
                 (clk_x + 0.115 * math.sin(rad), clk_y - 0.014,
                  clk_z + 0.115 * math.cos(rad)),
                 MATS["M_Dark"], coll, bevel=0.001, segments=1,
                 rot=(0.0, 0.0, rad))
    make_box("EN_ClockHourHand", (0.012, 0.004, 0.070),
             (clk_x + 0.020, clk_y - 0.016, clk_z + 0.030),
             MATS["M_Dark"], coll, bevel=0.001, segments=1,
             rot=(0.0, 0.0, math.radians(-30.0)))
    make_box("EN_ClockMinHand", (0.009, 0.004, 0.105),
             (clk_x - 0.026, clk_y - 0.018, clk_z - 0.038),
             MATS["M_Dark"], coll, bevel=0.001, segments=1,
             rot=(0.0, 0.0, math.radians(20.0)))
    make_cylinder("EN_ClockCap", 0.012, 0.012, (clk_x, clk_y - 0.020, clk_z),
                  MATS["M_Brass"], coll, vertices=20,
                  rot=(math.radians(90), 0.0, 0.0), bevel=0.002)

    # --- 横向管道 ×2：v17 已整根删除 ---
    # 原来两根 r 0.02 / 长 1.50 的墙面横管（x −0.50…+1.00、y 2.870、z 1.30 / 1.40）：
    # 左端扎在 2 号柱的柱体里（柱 x −0.075…+0.075），被柱面切成四段；
    # 右端停在 x +1.00，离 3 号柱（x 1.425…1.575）还差 0.425 m，两头既无法兰也没管卡。
    # 与其补两个法兰把它接上，不如整根拿掉——这面墙的横线交给护墙板压顶和挂钟就够了，
    # 柱子通高之后本来也不需要再横一根管子去"串"它们。

    # （原按钮面板 + 6 个按钮由上面的圆形挂钟替代，旧件不再生成）


def build_floor_tracks(coll):
    """6. 地面玩具轨道：双轨 + 枕木（整条替换掉原来的两根黑方杆环）。

    旧版是两条 0.04×0.03 的黑方杆拼的矩形环，远看就是地上画了两根黑线，
    近端短边还没接头、像一根悬空的黑杆。这一版按真轨道做：
    · 内外两条钢轨（截面 0.012×0.012，轨距 0.06）沿矩形环各走一圈，
      短边轨两头缩 0.012 收进长边轨里，转角才是接上的；
    · 枕木 0.11×0.022×0.008，长边/短边各一条阵列，间距 0.12；
    · 轨面 0.026、枕木顶 0.012，都压在地面上，不再有悬空件。
    """
    cx, cy = 0.0, -1.60
    a, b = 1.95, 0.72
    z_rail = 0.014                     # 轨底正好坐在 0.008 厚的枕木上，不留 12 mm 悬空
    for tag, off in (("Out", 0.030), ("In", -0.030)):
        hx, hy = a + abs(off), b + abs(off)
        for i, sy in enumerate((-1, 1), start=1):
            make_box(f"EN_Track{tag}_Rail_X{i}", (2.0 * hx + 0.012, 0.012, 0.012),
                     (cx, cy + sy * hy, z_rail), MATS["M_Metal"], coll,
                     bevel=0.002, segments=2)
        for i, sx in enumerate((-1, 1), start=1):
            make_box(f"EN_Track{tag}_Rail_Y{i}", (0.012, 2.0 * hy - 0.012, 0.012),
                     (cx + sx * hx, cy, z_rail), MATS["M_Metal"], coll,
                     bevel=0.002, segments=2)

    # 枕木：长边（X 向）一行 33 根，短边（Y 向）一行 12 根
    for i, sy in enumerate((-1, 1), start=1):
        obj = make_box(f"EN_TrackTie_X{i}", (0.024, 0.110, 0.008),
                       (cx - 1.920, cy + sy * b, 0.004), MATS["M_RedDeep"],
                       coll, bevel=0.002, segments=1)
        arr = obj.modifiers.new("Arr", 'ARRAY')
        arr.count = 33
        arr.use_relative_offset = True
        arr.relative_offset_displace = (0.12 / 0.024, 0.0, 0.0)
    for i, sx in enumerate((-1, 1), start=1):
        obj = make_box(f"EN_TrackTie_Y{i}", (0.110, 0.024, 0.008),
                       (cx + sx * a, cy - 0.660, 0.004), MATS["M_RedDeep"],
                       coll, bevel=0.002, segments=1)
        arr = obj.modifiers.new("Arr", 'ARRAY')
        arr.count = 12
        arr.use_relative_offset = True
        arr.relative_offset_displace = (0.0, 0.12 / 0.024, 0.0)


def build_toy_car(name, loc, angle_deg, coll):
    """7. 玩具轨道车：车身 + 顶部警示灯 + 4 个轮子（整体绕 Z 旋转）。"""
    ang = math.radians(angle_deg)
    ca, sa = math.cos(ang), math.sin(ang)

    def place(dx, dy, dz):
        return (loc[0] + dx * ca - dy * sa,
                loc[1] + dx * sa + dy * ca,
                loc[2] + dz)

    make_box(name + "_Body", (0.22, 0.14, 0.10), place(0, 0, 0),
             MATS["M_Red"], coll, bevel=0.02, segments=3, rot=(0, 0, ang))
    make_sphere(name + "_Lamp", 0.03, place(0, 0, 0.08),
                MATS["M_Emit_Orange"], coll, u=32, v=16)

    for i, (wx, wy) in enumerate(((-0.07, -0.075), (0.07, -0.075),
                                  (-0.07, 0.075), (0.07, 0.075)), start=1):
        make_cylinder(f"{name}_Wheel_{i}", 0.02, 0.02, place(wx, wy, -0.05),
                      MATS["M_Dark"], coll, vertices=24,
                      rot=(math.radians(90), 0, ang), bevel=0.003)


def build_floor_cars(coll):
    cars = (
        ("EN_Car_1", (-1.20, -1.60, 0.07), 0.0),
        ("EN_Car_2", (0.40, -2.30, 0.07), 12.0),
        ("EN_Car_3", (1.50, -1.00, 0.07), 90.0),
    )
    for name, loc, ang in cars:
        build_toy_car(name, loc, ang, coll)


def build_floor_balls(ball_coll):
    """8. 地面散落精灵球 ×5。"""
    spots = ((-1.00, -0.70), (0.90, -0.90), (1.60, 0.30),
             (-1.80, 0.20), (2.00, -1.40))
    for i, (x, y) in enumerate(spots, start=1):
        build_pokeball(0.07, f"PB_Floor_{i:02d}", (x, y, 0.07), ball_coll)


def build_floor_cubes(coll):
    """9. 装饰方块 ×4。"""
    cubes = (
        ("EN_FloorCube_1", (-1.90, -0.30, 0.075), "M_Pink"),
        ("EN_FloorCube_2", (1.90, 0.80, 0.075), "M_Cream"),
        ("EN_FloorCube_3", (-0.80, -2.60, 0.075), "M_Pink"),
        ("EN_FloorCube_4", (1.75, 2.15, 0.075), "M_Cream"),
    )
    for name, loc, key in cubes:
        make_box(name, (0.15, 0.15, 0.15), loc, MATS[key], coll,
                 bevel=0.02, segments=3)


def build_wall_wainscot(coll):
    """墙面下半 0.9 m 深墨绿护墙板 + 黄铜压条。

    墙面上原本是一整片带凸点的粉墙，机位压到 6.2 之后下半截全是重复凸点、很吵。
    护墙板贴在凸点外面（后墙 y 2.852、侧墙 x 2.852），压条再往前 4 mm，
    这样 0.9 m 以下是一整条深色横带，上半还是粉墙，画面上下就分开了。
    """
    make_box("EN_WainscotBack", (6.00, 0.020, 0.90), (0.0, 2.856, 0.45),
             MATS["M_Teal"], coll, bevel=0.006, segments=2)
    make_box("EN_WainscotBackTrim", (6.00, 0.036, 0.030), (0.0, 2.852, 0.905),
             MATS["M_Brass"], coll, bevel=0.004, segments=2)
    make_box("EN_WainscotSide", (0.020, 4.50, 0.90), (2.856, 0.75, 0.45),
             MATS["M_Teal"], coll, bevel=0.006, segments=2)
    make_box("EN_WainscotSideTrim", (0.036, 4.50, 0.030), (2.852, 0.75, 0.905),
             MATS["M_Brass"], coll, bevel=0.004, segments=2)


def build_environment(coll_env, ball_coll):
    build_floor(coll_env)
    build_back_wall(coll_env)
    build_side_wall(coll_env)
    build_frame_columns(coll_env)
    build_wall_wainscot(coll_env)          # 护墙板 + 黄铜压条
    build_lab_props(coll_env, ball_coll)
    build_floor_tracks(coll_env)
    build_floor_cars(coll_env)
    build_floor_balls(ball_coll)
    build_floor_cubes(coll_env)


# =====================================================================
# 9. 第二段主流程
# =====================================================================
def build_stage2():
    coll_conv = get_collection("03_Conveyor")
    coll_env = get_collection("04_Environment")
    ball_coll = get_ball_collection()

    build_conveyor(coll_conv, ball_coll)
    build_environment(coll_env, ball_coll)
    build_plinth(coll_env, ball_coll)      # 大基座平台（先摆台面，压力罐再坐上去）
    build_tank(coll_env)                   # 右侧黄铜压力罐

    apply_smooth_queue(30.0)      # 统一执行 shade_smooth_by_angle

    print(f"[构建] 传送带部件 {len(coll_conv.objects)} 个 / "
          f"环境部件 {len(coll_env.objects)} 个 / "
          f"精灵球 {len(ball_coll.objects)} 个")


# -*- coding: utf-8 -*-
# =====================================================================
# 第三段：灯光 → 相机 → 渲染 → 贴图接口 → 自检
# ---------------------------------------------------------------------
# 接在 gacha_machine_part2.py 末尾运行，复用前两段的工具函数、MATS、集合，
# 不重复定义任何已有内容。新增集合：05_Lights（灯光）/ 06_Camera（相机）
# =====================================================================

# =====================================================================
# 10. 灯光（集合 05_Lights）
# =====================================================================
def make_area_light(name, loc, size, energy, color_hex, target, coll, size_y=None):
    """建一盏面光源，并让它自动对准目标点。

    面光源在 Blender 里默认朝自身 -Z 方向发光。所以只要把
    “目标点 - 灯位置”这个向量转成旋转四元数（to_track_quat），
    灯口就正对被照物，不用手算欧拉角。
    size_y 不填是正方形灯，填了就是长方形灯（轮廓光 2 × 1）。
    """
    data = bpy.data.lights.new(name, 'AREA')
    data.energy = float(energy)
    data.color = tuple(hex_color(color_hex)[:3])      # 灯光颜色只需要 RGB 三个分量

    if size_y is None:
        data.shape = 'SQUARE'
        data.size = float(size)
    else:
        data.shape = 'RECTANGLE'
        data.size = float(size)
        data.size_y = float(size_y)

    obj = bpy.data.objects.new(name, data)
    coll.objects.link(obj)
    obj.location = Vector(loc)
    obj.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat('-Z', 'Y').to_euler()
    return obj


def set_light_ray_visibility(obj, glossy=None, shadow=None):
    """设置灯的 Cycles 光线可见性（Object 级 ray visibility）。

    灯本身也是物体，Object Properties → Visibility → Ray Visibility 那排勾，
    在 API 上就是 object.visible_glossy / visible_shadow 这些布尔量；
    个别版本挂在 light 数据块上，所以两处都试一次。
    """
    done = []
    for attr, val in (("visible_glossy", glossy), ("visible_shadow", shadow)):
        if val is None:
            continue
        if hasattr(obj, attr):
            setattr(obj, attr, bool(val))
            done.append(attr)
        elif hasattr(obj.data, attr):
            setattr(obj.data, attr, bool(val))
            done.append("data." + attr)
    return done


def build_lights(coll):
    """四盏 Area 灯：主光 / 补光 / 轮廓光 / 顶光。

    这一版只调三盏灯的瓦数，灯位、灯面尺寸、ray visibility 一个没动：
    · 主光 550 → 650 W：招牌字缩小、玻璃换成低粗糙度之后，正面高光带有点发闷，
      主光补 100 W 把黄铜和烤漆球的亮面重新顶起来；
    · 补光 120 → 90 W：补光只托暗部，主光加了它就得退，否则暗部被抬平、球发灰；
    · 轮廓光 450 → 500 W：背景墙压暗以后，背后的边光要更亮才勾得住轮廓。
    · 顶光 120 W 不变，只压地面，关掉 glossy。
    """
    # v20 灯面放大到 2.8×0.9（功率 / 颜色 / 位置 / 朝向都不动）：
    # 罩壁上那块白斑是玻璃球把 2×2 m 灯面成像的结果，白是因为辐射亮度超过 1.0
    # 被裁掉。面积从 2.0×0.6 = 1.2 m² 拉到 2.8×0.9 = 2.52 m²（2.1 倍），功率不变
    # → 辐射亮度降到 47%，像落回 1.0 以下，从"一块死白"变成一条柔和亮带。
    # 代价：阴影边缘更软一点（灯面大了，半影变宽）。不关 glossy —— 关了黄铜整体发哑。
    key = make_area_light("LT_Key", (-3.35, -3.15, 4.55), 2.8, 650.0, "#FFF2D6",
                          (0.0, 0.5, 1.0), coll, size_y=0.9)
    fill = make_area_light("LT_Fill", (3.0, -2.0, 2.5), 3.0, 90.0, "#DCE8FF",
                           (0.0, 0.5, 1.0), coll)
    # 轮廓光尺寸是 2 × 1 的长条，size_y 传 1.0
    # 墙加高到 3.2 后，灯必须跟着抬到 3.4，否则半张灯面会被墙顶切进墙里
    make_area_light("LT_Rim", (1.0, 3.0, 3.4), 2.0, 500.0, "#FFE0B0",
                    (0.0, 0.2, 1.25), coll, size_y=1.0)
    top = make_area_light("LT_Top", (0.0, 0.0, 5.0), 2.0, 120.0, "#FFFFFF",
                          (0.0, 0.0, 0.0), coll)
    set_light_ray_visibility(fill, glossy=False)
    set_light_ray_visibility(top, glossy=False)
    print(f"[灯光] 面光源 {len(coll.objects)} 盏（主光 {key.data.energy:.0f} W "
          f"{key.data.size:.1f}×{key.data.size_y:.1f} / 补光&顶光 glossy 关闭），"
          f"世界环境光强度 0.18")


def build_world(color_hex="#FBE8D0", strength=0.18):
    """世界背景：给整个场景一层暖色环境光，同时充当画面背景色。

    强度 0.35 → 0.22 → 0.18：环境光是最"平"的一层光，再压一档，
    墙面和机身的明暗落差更明显，球罩里的球也不会被均匀的环境光洗成灰白。
    """
    scene = bpy.context.scene
    world = bpy.data.worlds.get("W_GachaStudio")
    if world is None:
        world = bpy.data.worlds.new("W_GachaStudio")
    world.use_nodes = True

    nt = world.node_tree
    bg = nt.nodes.get("Background")
    if bg is None:                                     # 极端情况下节点树是空的，补一个
        bg = nt.nodes.new("ShaderNodeBackground")
        out = nt.nodes.get("World Output") or nt.nodes.new("ShaderNodeOutputWorld")
        nt.links.new(bg.outputs["Background"], out.inputs["Surface"])

    bg.inputs["Color"].default_value = hex_color(color_hex)
    bg.inputs["Strength"].default_value = float(strength)
    scene.world = world
    return world


# =====================================================================
# 11. 相机（集合 06_Camera）
# =====================================================================
CAM_LOCATION = (-2.6, -6.8, 4.7)      # 机位：为 5.8 m 长传送带退到更远、更高
CAM_TARGET   = (-0.10, 0.90, 1.40)    # 取景中心（空物体）
CAM_ORTHO_SCALE = 6.2                 # 收紧到 6.2：球罩占画面更大，两端物件仍在框内
CAM_FSTOP = 11.0                      # 正交机位也开景深；f/4 会把机身和皮带糊成一片，收到 11
# 为什么是 6.8：
#   16:9 画幅下正交相机的可见高度 = ortho_scale × (2160 / 3840)，
#   6.8 时约 3.83 m；从 4.7 米高的机位俯视，整机（地面 0 → 招牌顶 2.95）
#   投影高度约 3.5 m，上下各留 4% 余量。
#   水平方向可见宽度 = 6.8 m：传送带左端 x=-4.20 被切在画外（正是"从画面外送进来"的效果），
#   右端压力罐 x=2.15、霓虹牌 x=0.80 都在框内。
CAM_EXPOSURE = -0.7                  # 曝光补偿（EV），原因见 setup_render
CAM_LOOK = 'AgX - Punchy'            # AgX 的 look：有就用，没有（老版本）退回 None
APPLIED_LOOK = 'None'                # 实际生效的 look，自检直接比对它


def build_camera(coll, location=CAM_LOCATION, target=CAM_TARGET,
                 ortho_scale=CAM_ORTHO_SCALE):
    """正交相机 + Track To 约束（指向一个空物体）。

    用空物体当“云台”，镜头永远盯着它：以后想改机位只动相机位置，
    朝向自动跟着变，不用重新算旋转。
    正交相机没有透视收缩，玩具模型看起来更像“模型摄影”。
    """
    cam_data = bpy.data.cameras.new("CAM_Main")
    cam_data.type = 'ORTHO'
    cam_data.ortho_scale = float(ortho_scale)
    cam_data.clip_start = 0.1
    cam_data.clip_end = 100.0

    cam = bpy.data.objects.new("CAM_Main", cam_data)
    coll.objects.link(cam)
    cam.location = Vector(location)

    aim = bpy.data.objects.new("CAM_Target", None)
    aim.empty_display_type = 'SPHERE'
    aim.empty_display_size = 0.15
    aim.location = Vector(target)
    coll.objects.link(aim)

    con = cam.constraints.new('TRACK_TO')
    con.target = aim
    con.track_axis = 'TRACK_NEGATIVE_Z'      # 相机沿自身 -Z 看出去
    con.up_axis = 'UP_Y'                     # 相机的“上”是自身 +Y

    bpy.context.scene.camera = cam
    bpy.context.view_layer.update()          # 让约束立刻生效，后面自检读到的才是最终朝向

    # 景深：对焦点落在球罩中心（0, 0, 1.55），不是对在云台空物体上——
    # 云台在 (0, 0.90, 1.40)，比球罩前表面还近 0.9 m，直接拿它当焦点会把整颗球罩糊掉。
    # 正交机位下 Blender 会用 ortho_scale 折算光圈，f/4 的虚化量级要在渲染里实测。
    axis = (Vector(target) - Vector(location)).normalized()
    focus_pt = Vector((0.0, 0.0, 1.55))
    cam_data.dof.use_dof = True
    cam_data.dof.aperture_fstop = CAM_FSTOP
    cam_data.dof.focus_distance = max(0.1, (focus_pt - Vector(location)).dot(axis))
    return cam, aim


# =====================================================================
# 12. 渲染设置与合成器
# =====================================================================
def _apply_look(scene):
    """设置 AgX 的 look；没有 'AgX - Punchy' 的老版本退回 'None'。

    look 是 OCIO 配置里的动态枚举，能不能赋值只能试：直接 setattr，
    抛 TypeError/ValueError 就说明这个 Blender 的 config.ocio 里没这条。
    """
    try:
        scene.view_settings.look = CAM_LOOK
        return CAM_LOOK
    except (TypeError, ValueError):
        scene.view_settings.look = 'None'
        print(f"[渲染] 本机 OCIO 没有 '{CAM_LOOK}'，look 回退 'None'")
        return 'None'


def setup_render(width=3840, height=2160, samples=256):
    """Cycles + OIDN 降噪 + AgX（look 优先 'AgX - Punchy'）。

    选 Cycles 的原因：球罩是折射玻璃，EEVEE 的屏幕空间折射在球罩
    内部会发暗、后面的精灵球会被压掉，Cycles 才是物理正确的。
    AgX 比 Filmic 更不容易把粉色高光压成灰白，适合这种柔和玩具色；
    'Punchy' 是在 AgX 之上再补一点对比和饱和，玩具色才不面。

    关于曝光 EXPOSURE = -0.7：
    这一版灯更聚（主光 550 W 但灯面收窄成 2×0.6）、环境光压到 0.22，
    整体亮度其实比上一版低，再压 -1.0 EV 画面会发闷；
    -0.7 EV 是试出来的平衡点：粉墙留在中间调，精灵球的红不发灰。
    """
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    scene.cycles.samples = int(samples)
    scene.cycles.use_denoising = True
    try:
        scene.cycles.denoiser = 'OPENIMAGEDENOISE'
    except TypeError:                       # 极老版本没有 OIDN 选项时跳过
        pass

    scene.render.resolution_x = int(width)
    scene.render.resolution_y = int(height)
    scene.render.resolution_percentage = 100
    scene.render.film_transparent = False   # 保留背景，不要透明胶片
    scene.render.image_settings.file_format = 'PNG'

    global APPLIED_LOOK
    scene.view_settings.view_transform = 'AgX'
    APPLIED_LOOK = _apply_look(scene)
    scene.view_settings.exposure = CAM_EXPOSURE
    print(f"[渲染] CYCLES {width}×{height} / {samples} spp / OIDN 降噪 / "
          f"AgX + {APPLIED_LOOK} / 曝光 {CAM_EXPOSURE:+.1f} EV")


LENS_DISPERSION = 0.012      # 镜头色散（Lens Distortion 的 Dispersion，只染边缘）
VIGNETTE_SIZE = 0.72         # 暗角椭圆尺寸（mask 的 Size，1.0 = 画面整幅）
VIGNETTE_BLUR = 90.0         # 暗角软边参考值：1600 宽下 90 px（占画宽 5.6%）
VIGNETTE_BLUR_REF_X = 1600.0  # 上面这个 90 px 是按多宽的画布量的
VIGNETTE_DARK = 0.85         # 四角乘 0.85，压 15% 亮度（"轻微"暗角）


def setup_compositor(threshold=1.0, strength=0.3):
    """合成器：Render Layers → Glare → Lens Distortion → 暗角 → 输出。

    版本差异说明（这段是本脚本唯一需要分支的地方）：
    · Blender 4.2–4.5：合成器挂在 scene.node_tree 上，末节点叫 Composite，
      Glare 的辉光类型是属性 glare_type，且没有 Bloom，只有 Fog Glow；
    · Blender 5.0+  ：合成器改成了节点组 scene.compositing_node_group，
      末节点用 NodeGroupOutput，Glare 的类型变成 Type 输入插槽，值叫 'Bloom'。
    两条分支都写，4.2 和 5.x 都能跑。
    """
    scene = bpy.context.scene
    scene.render.use_compositing = True

    if hasattr(scene, "compositing_node_group"):            # 5.0+
        tree = bpy.data.node_groups.new("COMP_Gacha", 'CompositorNodeTree')
        tree.interface.new_socket(name="Image", in_out='OUTPUT',
                                  socket_type='NodeSocketColor')
        scene.compositing_node_group = tree
        out_node = tree.nodes.new("NodeGroupOutput")
    else:                                                   # 4.2 – 4.5
        scene.use_nodes = True
        tree = scene.node_tree
        tree.nodes.clear()
        out_node = tree.nodes.new("CompositorNodeComposite")

    nodes, links = tree.nodes, tree.links
    rl = nodes.new("CompositorNodeRLayers")
    rl.location = (-420, 0)
    glare = nodes.new("CompositorNodeGlare")
    glare.location = (-120, 0)
    out_node.location = (200, 0)

    if "glare_type" in glare.bl_rna.properties.keys():      # 旧接口：属性赋值
        try:
            glare.glare_type = 'BLOOM'
        except TypeError:
            glare.glare_type = 'FOG_GLOW'                   # 4.2 退化成雾状辉光
        glare.quality = 'HIGH'
        glare.threshold = float(threshold)
        glare.mix = float(strength)
        glare.size = 7
    else:                                                   # 新接口：插槽赋值
        glare.inputs["Type"].default_value = 'Bloom'
        glare.inputs["Threshold"].default_value = float(threshold)
        glare.inputs["Strength"].default_value = float(strength)

    links.new(rl.outputs["Image"], glare.inputs["Image"])

    # ---- Glare 之后：镜头色散 + 暗角（模型摄影的两层"相机味"）----
    lens = nodes.new("CompositorNodeLensdist")
    lens.location = (40, 0)
    lens.inputs["Distortion"].default_value = 0.0       # 只取色散，不拉桶形畸变
    lens.inputs["Dispersion"].default_value = LENS_DISPERSION
    if "Jitter" in lens.inputs:
        lens.inputs["Jitter"].default_value = False
    links.new(glare.outputs["Image"], lens.inputs["Image"])

    # 暗角：椭圆遮罩（中心 1 / 外面 0）→ Blur 拉成软边 → 1−mask → 暗角系数
    # Blur 的像素值必须跟画宽走：90 px 是按 1600 宽量的（5.6%），4K 下如果还写 90，
    # 软边只占 2.3%，暗角会变成硬边。这里按 resolution_x / 1600 现算（4K → 216）。
    scene = bpy.context.scene
    blur_px = VIGNETTE_BLUR * (scene.render.resolution_x / VIGNETTE_BLUR_REF_X)
    mask = nodes.new("CompositorNodeEllipseMask")
    mask.location = (-420, -280)
    mask.inputs["Position"].default_value = (0.5, 0.5)
    mask.inputs["Size"].default_value = (VIGNETTE_SIZE, VIGNETTE_SIZE)
    soft = nodes.new("CompositorNodeBlur")
    soft.location = (-220, -280)
    soft.inputs["Size"].default_value = (blur_px, blur_px)
    math_id = ("CompositorNodeMath" if hasattr(bpy.types, "CompositorNodeMath")
               else "ShaderNodeMath")
    inv = nodes.new(math_id)
    inv.operation = 'SUBTRACT'
    inv.location = (-40, -280)
    inv.inputs[0].default_value = 1.0                   # 1 − mask：中心 0 / 四角 1
    vig_id = ("CompositorNodeMixRGB" if hasattr(bpy.types, "CompositorNodeMixRGB")
              else "ShaderNodeMixRGB")
    vig = nodes.new(vig_id)
    vig.blend_type = 'MULTIPLY'
    vig.label = "Vignette"
    vig.location = (280, -120)
    vig.inputs["Color2"].default_value = (VIGNETTE_DARK, VIGNETTE_DARK, VIGNETTE_DARK, 1.0)
    fac = vig.inputs.get("Factor") or vig.inputs.get("Fac")

    links.new(mask.outputs["Mask"], soft.inputs["Image"])
    links.new(soft.outputs["Image"], inv.inputs[1])
    links.new(inv.outputs[0], fac)
    links.new(lens.outputs["Image"], vig.inputs["Color1"])
    links.new(vig.outputs["Color"], out_node.inputs["Image"])

    print(f"[合成] Glare 辉光：Threshold {threshold} / Strength {strength}；"
          f"Lens Dispersion {LENS_DISPERSION}；暗角 {VIGNETTE_DARK:.2f}"
          f"（Size {VIGNETTE_SIZE} / Blur {blur_px:.0f}px @ "
          f"{scene.render.resolution_x} 宽 = 5.6%）")


# =====================================================================
# 13. 贴图接口（可选）
# =====================================================================
# 贴图搜索顺序（前者优先）：
#   ① .blend 文件同级的 textures/ —— 相对路径，整个工程拷到别的机器也能用；
#   ② 本机素材库的绝对路径 —— .blend 没保存过、或相对路径里找不到时兜底。
TEXTURE_DIR_ABS = r"D:\NewStudy\Dobao-idea\Pokem\Blender\textures"

# 每个材质一行：
#   mat      材质名（必须已在 MATS 里）
#   image    贴图文件名
#   fallback 没贴图时用的纯色（和第一段的原色一致，不接贴图也不变色）
#   tile     贴图每循环一次覆盖多少米（用 Object 坐标平铺，数值就是真实米数）
#   enabled  False = 不接贴图，直接走 fallback，运行时打印原因
TEXTURE_SLOTS = (
    {"mat": "M_FloorA", "image": "tex_floor.png", "fallback": "#F0D9A8",
     "tile": 3.00, "enabled": True, "why": ""},
    {"mat": "M_FloorB", "image": "tex_floor.png", "fallback": "#F7E9CB",
     "tile": 3.00, "enabled": True, "why": ""},
    {"mat": "M_Pink", "image": "tex_wall.png", "fallback": "#F6C9C9",
     "tile": 1.20, "enabled": True, "why": ""},
    {"mat": "M_Belt", "image": "tex_belt.png", "fallback": "#D9C9A8",
     "tile": 0.55, "enabled": True, "why": ""},
    {"mat": "M_Cream", "image": "tex_cabinet.png", "fallback": "#F7E7C6",
     "tile": 1.20, "enabled": False,
     "why": "是整机正面概念图（PokeJoy 铭牌 + 投币口），不是无缝材质，贴上机身会糊满面板图"},
    {"mat": "M_PokeRed", "image": "tex_pokeball.png", "fallback": "#E3261E",
     "tile": 0.00, "enabled": False,
     "why": "是一张“球体照片”而不是球面 UV 展开图，贴到 UV 球上会糊成一团并带水印"},
    {"mat": "M_PokeWhite", "image": "tex_pokeball.png", "fallback": "#FAFAF7",
     "tile": 0.00, "enabled": False, "why": "同上"},
)


def texture_dirs():
    """按优先级返回贴图目录列表。"""
    dirs = []
    if bpy.data.filepath:                       # 只有存过 .blend 才有“同级”概念
        dirs.append(os.path.join(os.path.dirname(bpy.data.filepath), "textures"))
    dirs.append(TEXTURE_DIR_ABS)
    return dirs


def resolve_texture(image_name):
    """按优先级找贴图，返回第一个存在的绝对路径；都没有返回 None。"""
    for folder in texture_dirs():
        path = os.path.join(folder, image_name)
        if os.path.isfile(path):
            return path
    return None


def load_texture(material, image_name, fallback_color, tile_m=None):
    """给材质接一张贴图：成功返回 True 并打印真实路径，失败打印“使用备用颜色”。

    平铺不靠 UV，而是 Texture Coordinate → Object（单位就是米）→ Mapping
    缩放 1/tile_m → Image Texture。这样“每 tile_m 米重复一次”是精确的，
    不用管 Smart UV 把 UV 岛摊成多大，地板、墙面、皮带上的图案大小才统一。
    """
    if material is None:
        print(f"[贴图] {'?':<11} ← 使用备用颜色 {fallback_color}（材质不存在）")
        return False

    nt = material.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    if bsdf is None:
        print(f"[贴图] {material.name:<11} ← 使用备用颜色 {fallback_color}（无 Principled BSDF）")
        return False

    path = resolve_texture(image_name)
    if path is not None:
        try:
            img = bpy.data.images.load(path, check_existing=True)
        except RuntimeError:                # 文件在但读不了（损坏 / 权限）
            img = None
        if img is not None and img.size[0] > 0:
            for node in nt.nodes:           # 已经接过同一张贴图就不重复接
                if node.type == 'TEX_IMAGE' and node.image == img:
                    print(f"[贴图] {material.name:<11} ← {path}（已接，跳过）")
                    return True

            # 先断掉 Base Color 上原有的连线（比如 M_FloorCheck 的棋盘格）
            for link in list(nt.links):
                if link.to_socket == bsdf.inputs["Base Color"]:
                    nt.links.remove(link)

            tex = nt.nodes.new("ShaderNodeTexImage")
            tex.image = img
            tex.interpolation = 'Linear'
            tex.extension = 'REPEAT'
            tex.location = (bsdf.location.x - 620, bsdf.location.y + 180)

            coord = nt.nodes.new("ShaderNodeTexCoord")
            coord.location = (bsdf.location.x - 1020, bsdf.location.y + 180)
            mapping = nt.nodes.new("ShaderNodeMapping")
            mapping.location = (bsdf.location.x - 820, bsdf.location.y + 180)
            s = 1.0 / float(tile_m) if tile_m else 1.0
            mapping.inputs["Scale"].default_value = (s, s, s)
            nt.links.new(coord.outputs["Object"], mapping.inputs["Vector"])
            nt.links.new(mapping.outputs["Vector"], tex.inputs["Vector"])
            nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
            print(f"[贴图] {material.name:<11} ← {path}")
            return True

    _set_socket(bsdf, ("Base Color",), hex_color(fallback_color))
    print(f"[贴图] {material.name:<11} ← 使用备用颜色 {fallback_color}")
    return False


def smart_uv_project(obj, angle_deg=66.0, margin=0.02):
    """对单个物体做 Smart UV Project（会先切到编辑模式全选）。

    Smart UV 按面法线夹角自动分岛，方盒子、柜体这种硬表面最省事，
    比手动标记缝合线快得多。UV 只在有贴图时才看得出差别，没有贴图时
    执行一次也无害。
    """
    vl = bpy.context.view_layer
    if bpy.context.object is not None and bpy.context.object.mode != 'OBJECT':
        bpy.ops.object.mode_set(mode='OBJECT')
    deselect_all()
    obj.select_set(True)
    vl.objects.active = obj
    try:
        bpy.ops.object.mode_set(mode='EDIT')
        bpy.ops.mesh.select_all(action='SELECT')
        bpy.ops.uv.smart_project(angle_limit=math.radians(angle_deg),
                                 island_margin=margin)
        bpy.ops.object.mode_set(mode='OBJECT')
    finally:
        obj.select_set(False)


def ensure_pokeball_uv():
    """精灵球共享网格没有 UV（bmesh 建的），按 UV 球的默认规则补一份球面 UV。

    U = 经度（绕 Z 一圈），V = 纬度（从南极到北极）。
    所有精灵球共用同一个网格，所以整场景只需要算一次。
    """
    mesh = bpy.data.meshes.get("PB_PokeballMesh")
    if mesh is None or mesh.uv_layers:
        return mesh
    uv = mesh.uv_layers.new(name="UVMap")
    for poly in mesh.polygons:
        for li in poly.loop_indices:
            co = mesh.vertices[mesh.loops[li].vertex_index].co
            r = co.length or 1.0
            u = 0.5 + math.atan2(co.y, co.x) / (2.0 * math.pi)
            v = 0.5 + math.asin(max(-1.0, min(1.0, co.z / r))) / math.pi
            uv.data[li].uv = (u, v)
    return mesh


def apply_poster_art():
    """把 tex_lab_wall.png 的**中间一格**贴到 M_Poster 上（画心用，不平铺）。

    平铺用的 load_texture() 走 Object 坐标 + REPEAT，套在海报上会把整图裁成
    2×2 的碎片；海报要的是"一张画完整落在框里"，所以这里单独接：
    Generated 坐标（物体包围盒 0–1）→ 抽出 X / Z 两个分量 → Mapping 把 0–1
    压到 0.25–0.75（scale 0.5 + location 0.25，POINT 模式就是 v·0.5+0.25）
    → Image（CLIP）。tex_lab_wall 是 2×2 的拼贴图，这一版只取正中间那一格当
    海报画面，不再把四格整张缩进画心。
    """
    mat = bpy.data.materials.get("M_Poster")
    if mat is None:
        return False
    path = resolve_texture("tex_lab_wall.png")
    if path is None:
        print("[贴图] M_Poster    ← 使用备用颜色 #C9D6D2（tex_lab_wall.png 未找到）")
        return False
    try:
        img = bpy.data.images.load(path, check_existing=True)
    except RuntimeError:
        return False
    if img.size[0] == 0:
        return False

    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    coord = nt.nodes.new("ShaderNodeTexCoord")
    coord.location = (-1000, 200)
    sep = nt.nodes.new("ShaderNodeSeparateXYZ")
    sep.location = (-800, 200)
    comb = nt.nodes.new("ShaderNodeCombineXYZ")
    comb.location = (-620, 200)
    # UV 0.25–0.75：只取整图正中的一格
    mapn = nt.nodes.new("ShaderNodeMapping")
    mapn.location = (-520, 200)
    mapn.vector_type = 'POINT'
    mapn.inputs["Scale"].default_value = (0.5, 0.5, 1.0)
    mapn.inputs["Location"].default_value = (0.25, 0.25, 0.0)
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.location = (-380, 200)
    tex.image = img
    tex.extension = 'CLIP'
    tex.interpolation = 'Linear'
    nt.links.new(coord.outputs["Generated"], sep.inputs["Vector"])
    nt.links.new(sep.outputs["X"], comb.inputs["X"])
    nt.links.new(sep.outputs["Z"], comb.inputs["Y"])
    nt.links.new(comb.outputs["Vector"], mapn.inputs["Vector"])
    nt.links.new(mapn.outputs["Vector"], tex.inputs["Vector"])
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    print(f"[贴图] M_Poster    ← {path}（UV 0.25–0.75 中间一格，CLIP 不平铺）")
    return True


def apply_floor_warm_tint(color_hex="#F0D9A8", factor=0.85):
    """地砖暖化：在贴图和 BSDF 之间串一个 Multiply MixRGB（Fac 0.85，Color2 = 暖沙色）。

    为什么不能只改 M_FloorA / M_FloorB 的底色：地砖渲染走的是 M_FloorCheck 的
    tex_floor.png，贴图会把底色整个顶掉，改色等于白改（上一轮实测：地面采样
    194,178,154 → 198,183,160，差值全来自灯光）。这里改成"乘"在贴图上：
    棋盘格的明暗和砖缝都留着，整体色温往暖黄推；Fac 0.85 留 15% 原色，
    砖纹不会被压死。
    """
    mat = bpy.data.materials.get("M_FloorCheck")
    if mat is None or not mat.use_nodes:
        return False
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    if bsdf is None:
        return False
    base = bsdf.inputs.get("Base Color")
    if base is None or not base.links:
        return False
    src = base.links[0].from_socket
    src_node = base.links[0].from_node

    mix = nt.nodes.new("ShaderNodeMixRGB")
    mix.blend_type = 'MULTIPLY'
    mix.label = "FloorWarm"
    mix.location = (src_node.location.x + 220, src_node.location.y)
    fac = mix.inputs.get("Factor") or mix.inputs.get("Fac")
    if fac is not None:
        fac.default_value = float(factor)
    mix.inputs["Color2"].default_value = hex_color(color_hex)
    nt.links.new(src, mix.inputs["Color1"])
    nt.links.new(mix.outputs["Color"], base)
    print(f"[贴图] M_FloorCheck ← Multiply {color_hex} / Fac {factor}（棋盘格保留）")
    return True


def apply_textures():
    """接贴图 → 硬表面 Smart UV → 球体球面 UV，并打印每个材质的实际结果。"""
    loaded, fallback, skipped = [], [], []
    loaded_files = set()

    for slot in TEXTURE_SLOTS:
        mat = MATS.get(slot["mat"]) or bpy.data.materials.get(slot["mat"])
        if not slot["enabled"]:
            skipped.append(slot["mat"])
            print(f"[贴图] {slot['mat']:<11} 跳过 · 使用备用颜色 {slot['fallback']}"
                  f"（{slot['image']}：{slot['why']}）")
            continue
        if load_texture(mat, slot["image"], slot["fallback"], slot["tile"]):
            loaded.append(slot["mat"])
            loaded_files.add(slot["image"])
        else:
            fallback.append(slot["mat"])

    # 地砖实际用的是 M_FloorCheck（棋盘格节点），有 tex_floor.png 时整张换成贴图
    if "M_FloorA" in loaded:
        if load_texture(bpy.data.materials.get("M_FloorCheck"),
                        "tex_floor.png", "#F9E6B8", 3.00):
            loaded_files.add("tex_floor.png")
        # 贴图之后再过一道暖色 Multiply，地面才真的变暖（贴图不被断开）
        apply_floor_warm_tint("#F0D9A8", 0.85)

    # 硬表面 Smart UV：机身 / 地砖 / 墙面（留给以后手绘贴图；本次平铺用 Object 坐标更准）
    for name in ("GM_Body", "EN_Floor", "EN_BackWall", "EN_SideWall"):
        obj = bpy.data.objects.get(name)
        if obj is not None:
            smart_uv_project(obj)
    ensure_pokeball_uv()

    # 海报：tex_lab_wall.png 整图接到 M_Poster（上一版只用它当备用色，本轮真接上）
    if apply_poster_art():
        loaded.append("M_Poster")
        loaded_files.add("tex_lab_wall.png")

    # 收尾核对：用户点名要确认的四个文件到底找到没有、接没接上
    print("[贴图] 文件核对：")
    for name in ("tex_cabinet.png", "tex_floor.png", "tex_wall.png",
                 "tex_belt.png", "tex_lab_wall.png"):
        path = resolve_texture(name)
        state = f"文件存在 → {path}" if path else "文件未找到"
        used = "已接到材质" if name in loaded_files else "未接入材质（用备用颜色）"
        print(f"        {name:<17} {state}   [{used}]")

    print(f"[贴图] 汇总：接上 {len(loaded)} 个材质 / 备用颜色 {len(fallback)} 个 / "
          f"跳过 {len(skipped)} 个")


# =====================================================================
# 14. 自检与摘要
# =====================================================================
COLL_NAMES = ("01_GachaMachine", "02_PokeBalls", "03_Conveyor",
              "04_Environment", "05_Lights", "06_Camera")


def _objects_by_prefix(prefix):
    return [o for o in bpy.data.objects if o.name.startswith(prefix)]


def self_check():
    """逐项核对规格，返回 (通过数, 总数, 失败项列表)。"""
    print("\n" + "=" * 64)
    print(" 自 检")
    print("=" * 64)

    passed = 0
    total = 0
    fails = []

    def check(label, ok, detail=""):
        nonlocal passed, total
        total += 1
        if ok:
            passed += 1
            print(f"  [ OK ] {label}" + (f"   {detail}" if detail else ""))
        else:
            fails.append(label)
            print(f"  [FAIL] {label}" + (f"   {detail}" if detail else ""))
        return ok

    # ---- 1. 球罩内的球 ----
    dome = _objects_by_prefix("PB_Dome_")
    center = Vector((0.0, 0.0, DOME_Z))
    far = [(o.name, round((o.matrix_world.translation - center).length, 3))
           for o in dome if (o.matrix_world.translation - center).length > 0.49 + 1e-6]
    check("球罩内精灵球数量在 65–75 之间", 65 <= len(dome) <= 75, f"实际 {len(dome)} 个")
    check("球罩内精灵球全部位于半径 0.49 的球体内", not far,
          "全部满足" if not far else f"{len(far)} 个越界，最远 {max(d for _, d in far)} m")

    # ---- 2. 传送带 / 管内 / 托盘 ----
    belt = _objects_by_prefix("PB_Belt_")
    check("传送带上的精灵球为 14 个", len(belt) == 14, f"实际 {len(belt)} 个")

    in_balls = sorted(_objects_by_prefix("PB_InTube_"), key=lambda o: o.name)
    check("玻璃弯管内的精灵球为 5 颗", len(in_balls) == 5,
          f"实际 {len(in_balls)} 颗")

    outlet_balls = _objects_by_prefix("PB_Outlet_")
    check("大出球口托盘上的精灵球为 4 个", len(outlet_balls) == 4,
          f"实际 {len(outlet_balls)} 个")

    # ---- 3. 进球管线：老版玻璃弯管 + 磁力线圈 + 喇叭口 + 立柱 ----

    def _tube_path(obj):
        """从自定义属性把曲线控制点/手柄还原成 curve_point 能吃的形状。"""
        fp = list(obj.get("curve_pts", []))
        fh = list(obj.get("curve_hds", []))
        pts = [Vector(fp[i:i + 3]) for i in range(0, len(fp) - 2, 3)]
        flat = [Vector(fh[i:i + 3]) for i in range(0, len(fh) - 2, 3)]
        hds = [(flat[i * 2], flat[i * 2 + 1]) for i in range(len(flat) // 2)]
        return pts, hds

    def _curve_dist(pts, hds, p, n=200):
        """点到贝塞尔折线的最小距离（n+1 个采样点）。"""
        return min((curve_point(pts, hds, i / n) - p).length for i in range(n + 1))

    tube = bpy.data.objects.get("TP_GlassTube")
    if tube is None:
        check("TP_GlassTube 存在", False)
        pts, hds = [], []
    else:
        pts, hds = _tube_path(tube)
        s = Vector(tube.get("path_start", (0.0, 0.0, 0.0)))
        e = Vector(tube.get("path_end", (0.0, 0.0, 0.0)))
        d_end = (e - center).length
        check("玻璃弯管：起点在喇叭口顶 (1.50,1.20,0.85) / 单层无 Solidify / M_GlassPipe",
              len(pts) == 5
              and (s - Vector((1.50, 1.20, 0.85))).length < 1e-3
              and not any(m.type == "SOLIDIFY" for m in tube.modifiers)
              and bool(tube.material_slots)
              and tube.material_slots[0].material.name == "M_GlassPipe",
              f"{len(pts)} 个控制点 / 起点 ({s.x:.2f}, {s.y:.2f}, {s.z:.2f})")
        check("玻璃弯管末端扣在球罩外壁（距球心 0.52 ± 0.01）",
              abs(d_end - DOME_R) < 0.01, f"{d_end:.4f} m")
        check("玻璃弯管不投阴影（visible_shadow 关）",
              not tube.visible_shadow, "已关")
        # 管半径：取管子网格顶点到曲线的平均距离（真实几何量，不信参数）
        vs = [v.co.copy() for v in tube.data.vertices][::7][:260]
        rads = [_curve_dist(pts, hds, v, n=240) for v in vs]
        r_avg = sum(rads) / len(rads) if rads else 0.0
        check("玻璃弯管半径 0.085（顶点到曲线平均距离）",
              bool(rads) and abs(r_avg - 0.085) < 0.006, f"{r_avg:.4f} m")

    rings = sorted(_objects_by_prefix("TP_InTubeRing_"), key=lambda o: o.name)
    check("弯管铜环 7 道（major 0.097 / minor 0.012 → 外径 0.218）",
          len(rings) == 7
          and all(abs(o.dimensions.x - 0.218) < 6e-3 for o in rings),
          f"{len(rings)} 道"
          + (f" / 外径 {rings[0].dimensions.x:.3f}" if rings else ""))

    coils = [bpy.data.objects.get(f"TP_Coil_{i}") for i in (1, 2, 3)]
    wind = _objects_by_prefix("TP_CoilWinding_")
    blocks = [bpy.data.objects.get(f"TP_CoilBlock_{i}") for i in (1, 2, 3)]
    coil_ok = (all(o is not None for o in coils)
               and abs(coils[0].dimensions.x - 0.216) < 8e-3
               and abs(coils[0].dimensions.z - 0.095) < 8e-3
               and all(abs(coils[i].location.z - z) < 5e-3
                       for i, z in enumerate((1.30, 1.56, 1.82))))
    check("三组磁力线圈 r 0.108 / h 0.095 @ z 1.30 / 1.56 / 1.82",
          coil_ok,
          f"z {[round(o.location.z, 2) for o in coils if o is not None]}"
          if all(o is not None for o in coils) else "缺线圈")
    check("线圈绕线 12 道（每组 4 道）+ 接线块 3 块",
          len(wind) == 12 and all(o is not None for o in blocks),
          f"绕线 {len(wind)} 道 / 块 {sum(o is not None for o in blocks)} 块")

    teal = [bpy.data.objects.get(f"TP_TealBand_{i}") for i in (1, 2)]
    teal_ok = (all(o is not None for o in teal)
               and abs(teal[0].dimensions.x - 0.19) < 6e-3
               and abs(teal[0].dimensions.z - 0.05) < 6e-3
               and abs(teal[0].location.z - 1.43) < 5e-3
               and abs(teal[1].location.z - 1.69) < 5e-3
               and all(o.material_slots
                       and o.material_slots[0].material.name == "M_TealGlow"
                       for o in teal))
    check("两道青色环带 r 0.095 / h 0.05 @ z 1.43 / 1.69（M_TealGlow 发光）", teal_ok,
          f"z {teal[0].location.z:.2f} / {teal[1].location.z:.2f}"
          if all(o is not None for o in teal) else "缺环带")

    post = bpy.data.objects.get("TP_TubePost")
    foot = bpy.data.objects.get("TP_TubePostFoot")
    clamp = bpy.data.objects.get("TP_Clamp")
    arm = bpy.data.objects.get("TP_ClampArm")
    post_ok = (all(o is not None for o in (post, foot, clamp, arm))
               and abs(post.dimensions.x - 0.036) < 4e-3
               and abs(post.dimensions.z - 2.05) < 8e-3
               and abs(foot.dimensions.x - 0.10) < 8e-3
               and abs(clamp.dimensions.x - 0.21) < 1.5e-2)
    check("立柱 r 0.018（z 0.05–2.10）+ 柱脚盘 r 0.05 + 管卡 + 横臂",
          post_ok,
          f"柱 h {post.dimensions.z:.2f} / 脚 r {foot.dimensions.x / 2:.3f}"
          if post is not None and foot is not None else "缺件")

    bell = bpy.data.objects.get("TP_InTubeBell")
    brk = bpy.data.objects.get("TP_BellBracket")
    bell_ok = (bell is not None and brk is not None
               and abs(bell.dimensions.z - 0.14) < 6e-3
               and abs(bell.location.z - 0.78) < 5e-3
               and abs(bell.dimensions.x - 0.34) < 8e-3)
    check("喇叭口 r1 0.10 → r2 0.17 / h 0.14 @ (1.50,1.20,0.78) + 托架",
          bell_ok,
          f"底 {bell.location.z - bell.dimensions.z / 2:.3f} / "
          f"上口 r {bell.dimensions.x / 2:.3f}" if bell is not None else "缺喇叭口")

    flg = bpy.data.objects.get("TP_InTubeFlange")
    colr = bpy.data.objects.get("TP_InTubeCollar")
    check("罩壁入口法兰 r 0.095 / h 0.03 + 接口短管 r 0.088 / h 0.12",
          flg is not None and colr is not None
          and abs(flg.dimensions.x - 0.19) < 8e-3
          and abs(flg.dimensions.z - 0.03) < 6e-3
          and abs(colr.dimensions.x - 0.176) < 8e-3
          and abs(colr.dimensions.z - 0.12) < 8e-3,
          f"法兰 r {flg.dimensions.x / 2:.3f}" if flg is not None else "缺法兰")

    plate = bpy.data.objects.get("TP_MagPlate")
    magtext = bpy.data.objects.get("TP_MagText")
    check("磁力铭牌 MAG-LIFT（0.10 × 0.03 + 字）",
          plate is not None and magtext is not None
          and abs(plate.dimensions.x - 0.10) < 5e-3,
          f"{plate.dimensions.x:.3f} × {plate.dimensions.z:.3f}"
          if plate is not None else "缺铭牌")

    # 管内 5 颗球必须真的套在管子里：球心到曲线距离 < 0.02
    worst = 0.0
    if pts and len(in_balls) == 5:
        for ob in in_balls:
            worst = max(worst, _curve_dist(pts, hds, ob.matrix_world.translation))
        loft_ok = worst < 0.02
    else:
        loft_ok = False
    check("管内 5 颗球的球心都贴着 TP_GlassTube 曲线（< 0.02 m）",
          loft_ok, f"最远 {worst:.4f} m" if loft_ok else f"最远 {worst:.4f} m / 缺球")

    # 喇叭口落地：下沿 0.71 要悬在接球槽顶面 (0.67) 上方 0.04–0.12 之间
    trough = bpy.data.objects.get("CV_CatchTrough")
    bell_bottom = (bell.location.z - bell.dimensions.z * 0.5) if bell else -9.0
    trough_top = (trough.location.z + trough.dimensions.z * 0.5) if trough else -9.0
    gap = bell_bottom - trough_top
    # 公差 1 mm：工单给的 z 0.78 正好压在 0.04 的下边界上，浮点算出来是 0.03999…
    check("喇叭口下沿与接球槽顶面的缝在 0.04–0.12 m",
          0.039 <= gap <= 0.121,
          f"喇叭口底 {bell_bottom:.3f} / 槽顶 {trough_top:.3f} / 缝 {gap:.3f}")

    # 球压进线圈/青环的实体里会被"切"成一段红套筒：球心到那一层的 z 距离要够
    clash = []
    hard_z = ((1.30, 0.095), (1.56, 0.095), (1.82, 0.095),
              (1.43, 0.05), (1.69, 0.05))
    for ob in in_balls:
        c = ob.matrix_world.translation
        if Vector((c.x - IN_X, c.y - IN_Y, 0.0)).length < 0.12:
            for bz, bh in hard_z:
                if abs(c.z - bz) < bh * 0.5 + 0.068:
                    clash.append(f"{ob.name}@{c.z:.3f}")
    check("管内球不压进线圈 / 青色环带的实体（否则会被切成红套筒）",
          not clash, "无相交" if not clash else f"相交：{clash}")

    gpipe = bpy.data.materials.get("M_GlassPipe")
    ior = rough = coat = trans = None
    if gpipe is not None and gpipe.use_nodes:
        _b = gpipe.node_tree.nodes.get("Principled BSDF")
        if _b is not None:
            ior = _b.inputs["IOR"].default_value
            rough = _b.inputs["Roughness"].default_value
            coat = _b.inputs["Coat Weight"].default_value
            trans = _b.inputs["Transmission Weight"].default_value
    check("M_GlassPipe：IOR 1.30 / Roughness 0.05 / Coat 0.3 / Transmission 1.0",
          ior is not None and abs(ior - 1.30) < 1e-4
          and abs(rough - 0.05) < 1e-4 and abs(coat - 0.3) < 1e-4
          and trans is not None and trans > 0.99,
          f"IOR {ior:.2f} / rough {rough:.2f} / coat {coat:.2f}"
          if ior is not None else "缺材质")

    # ---- 4. 旧件已删除（不留同名残留）----
    old_names = ("GM_TopFunnel", "GM_TopFunnelPost", "GM_TopFunnelBase",
                 "GM_LiftTube", "GM_LiftElbow", "GM_LiftArm",
                 "GM_LiftCollar_1", "GM_LiftCollar_2", "GM_LiftCollar_3",
                 "GM_InTube", "GM_InTubePost", "GM_InTubeClamp",
                 "GM_InTubeFlange", "GM_InTubeRing_01", "GM_OutletCutter",
                 # 更早拆掉的旧顶部：大弯头球 + 四点贝塞尔横管 + 球罩旧铜箍
                 "TP_Elbow", "TP_TopTube", "GM_DomeBand_2",
                 # 上一版（细管径 + Γ 形）那一整套，本轮回退时全部拆掉
                 "TP_LiftTube", "TP_LiftBase", "TP_LiftLed", "TP_LiftPlate",
                 "TP_LiftPlateText", "TP_LiftMouth", "TP_LiftChute",
                 "TP_ElbowTop", "TP_ElbowIn", "TP_TopTubeA", "TP_TopTubeB",
                 "TP_TopFlange",
                 # v17 删掉的后墙两根横管（被 2 号柱切断、右端悬在半空）
                 "EN_Pipe_1", "EN_Pipe_2",
                 # v18 删掉的后墙中间柱（正对球罩，透镜放大成铜带压住罩壁字）
                 "EN_FrameColumn_2")
    old_left = [n for n in old_names if bpy.data.objects.get(n) is not None]
    for pref in ("TP_LiftRing_", "TP_TopRing_", "PB_LiftTube_", "PB_TopTube_"):
        old_left += [o.name for o in _objects_by_prefix(pref)]
    check("旧进球管 / Γ 形顶管 / 顶部漏斗 / 墙面横管全清（含 Ring 与管內球前缀为 0）",
          not old_left, "无残留" if not old_left else f"仍存在：{old_left[:6]}")

    # ---- 4b. 后墙框架（v17 通高 → v18 删中间柱 / 加柱础柱头 / 右柱让管）----
    pipe_left = _objects_by_prefix("EN_Pipe_")
    check("EN_Pipe_ 前缀为 0（墙面横管已删干净）", not pipe_left,
          "无残留" if not pipe_left else f"仍存在：{[o.name for o in pipe_left]}")

    cols = sorted(_objects_by_prefix("EN_FrameColumn_"), key=lambda o: o.name)
    col_x = [round(o.location.x, 3) for o in cols]
    col_z = []
    col_ok = len(cols) == 2 and col_x == [-1.5, 1.85]
    for o in cols:
        zs = [(o.matrix_world @ Vector(c)).z for c in o.bound_box]
        col_z.append(f"{min(zs):.2f}–{max(zs):.2f}")
        col_ok = (col_ok and abs(min(zs)) < 1e-3 and abs(max(zs) - 3.0) < 1e-3
                  and abs(o.dimensions.x - 0.15) < 1e-3
                  and abs(o.dimensions.y - 0.25) < 1e-3)
    check("框架柱只剩 2 根：x −1.5 / 1.85，z 0.00–3.00（中间柱已删）",
          col_ok, f"x {col_x} / z {' '.join(col_z)}" if cols else "缺柱")

    base_z, cap_z = [], []
    base_ok = cap_ok = True
    for i in (1, 3):
        b = bpy.data.objects.get(f"EN_FrameColumnBase_{i}")
        c = bpy.data.objects.get(f"EN_FrameColumnCap_{i}")
        if b is None or c is None:
            base_ok = cap_ok = False
            continue
        bz = [(b.matrix_world @ Vector(v)).z for v in b.bound_box]
        cz = [(c.matrix_world @ Vector(v)).z for v in c.bound_box]
        base_z.append(f"{min(bz):.2f}–{max(bz):.2f}")
        cap_z.append(f"{min(cz):.2f}–{max(cz):.2f}")
        base_ok = (base_ok and abs(min(bz)) < 1e-3 and abs(max(bz) - 0.12) < 1e-3
                   and abs(b.dimensions.x - 0.20) < 1e-3
                   and abs(b.dimensions.y - 0.30) < 1e-3)
        cap_ok = (cap_ok and abs(min(cz) - 2.92) < 1e-3 and abs(max(cz) - 3.0) < 1e-3
                  and abs(c.dimensions.x - 0.19) < 1e-3
                  and abs(c.dimensions.y - 0.29) < 1e-3)
    check("柱础 2 件 z 0.00–0.12 / 柱头 2 件 z 2.92–3.00（0.20×0.30 · 0.19×0.29）",
          base_ok and cap_ok, f"础 {' '.join(base_z)} / 头 {' '.join(cap_z)}")

    pf0 = bpy.data.objects.get("EN_PosterFrame")
    c1 = bpy.data.objects.get("EN_FrameColumn_1")
    poster_clear = False
    if pf0 is not None and c1 is not None:
        px = [(pf0.matrix_world @ Vector(v)).x for v in pf0.bound_box]
        cx = [(c1.matrix_world @ Vector(v)).x for v in c1.bound_box]
        poster_clear = max(cx) < min(px)
        gap_str = f"画左 {min(px):+.3f} / 柱右 {max(cx):+.3f} / 缝 {min(px) - max(cx):.3f} m"
    else:
        gap_str = "缺件"
    check("海报框包围盒与 1 号柱在 x 方向不重叠（缝 ≥ 10 mm）",
          poster_clear and (min([(pf0.matrix_world @ Vector(v)).x for v in pf0.bound_box])
                            - max([(c1.matrix_world @ Vector(v)).x for v in c1.bound_box]) > 0.010),
          gap_str)

    # ---- 3. 集合归属与命名 ----
    colls = [bpy.data.collections.get(n) for n in COLL_NAMES]
    check("6 个集合齐全", all(c is not None for c in colls),
          ", ".join(n for n, c in zip(COLL_NAMES, colls) if c is not None))

    stray = []
    for o in bpy.data.objects:
        owners = [c.name for c in o.users_collection]
        if len(owners) != 1 or owners[0] not in COLL_NAMES:
            stray.append(f"{o.name}{owners}")
    check("所有物体都只归入这 6 个集合", not stray,
          "无游离物体" if not stray else f"{len(stray)} 个有问题：{stray[:3]}")

    default_names = ("Cube", "Sphere", "Cylinder", "Plane", "Empty",
                     "Camera", "Light", "Cone", "Torus")
    unnamed = [o.name for o in bpy.data.objects
               if not o.name.strip() or o.name.startswith("Object.")
               or o.name in default_names]
    check("没有未命名 / 默认名物体", not unnamed,
          "命名规范" if not unnamed else f"{unnamed[:5]}")

    # ---- 4. 相机 ----
    scene = bpy.context.scene
    cam = scene.camera
    check("场景相机已设置且为正交", cam is not None and cam.data.type == 'ORTHO',
          cam.name if cam else "无")
    if cam is not None:
        check(f"Orthographic Scale = {CAM_ORTHO_SCALE}",
              abs(cam.data.ortho_scale - CAM_ORTHO_SCALE) < 1e-4,
              f"{cam.data.ortho_scale:.2f}")
        check(f"相机位置 = {CAM_LOCATION}",
              (cam.matrix_world.translation - Vector(CAM_LOCATION)).length < 1e-4,
              f"({cam.matrix_world.translation.x:.2f}, "
              f"{cam.matrix_world.translation.y:.2f}, "
              f"{cam.matrix_world.translation.z:.2f})")
        track = [c for c in cam.constraints if c.type == 'TRACK_TO']
        check("Track To 约束指向 CAM_Target",
              bool(track) and track[0].target is not None
              and track[0].target.name == "CAM_Target",
              "已绑定" if track else "没有约束")

    # ---- 6. 管道 / 压力罐 / 几何尺寸（比例重塑后新增） ----
    print("-" * 64)
    for name in ("GM_OutTube", "TP_GlassTube"):
        obj = bpy.data.objects.get(name)
        if obj is None:
            check(f"{name} 存在", False)
            continue
        s = tuple(round(v, 3) for v in obj.get("path_start", (0.0, 0.0, 0.0)))
        e = tuple(round(v, 3) for v in obj.get("path_end", (0.0, 0.0, 0.0)))
        print(f"  [INFO] {name} 起点 {s} → 终点 {e}")

    brass = [o for o in bpy.data.objects
             if any(ms.material is not None and ms.material.name.startswith("M_Brass")
                    for ms in o.material_slots)]
    check("黄铜材质物体 ≥ 30", len(brass) >= 30, f"实际 {len(brass)} 个")

    tank = bpy.data.objects.get("EN_Tank")
    check("压力罐挪到传送带后方（y ≥ 1.6）",
          tank is not None and tank.location.y >= 1.6 - 1e-6,
          "" if tank is None else f"y = {tank.location.y:.2f}")
    check("压力罐放大到 r 0.140 / h 0.620（本轮 16）",
          tank is not None and abs(tank.dimensions.z - 0.62) < 1e-3
          and abs(tank.dimensions.x - 0.28) < 1e-3,
          "" if tank is None else
          f"r {tank.dimensions.x / 2:.3f} / h {tank.dimensions.z:.3f}")

    dome_obj = bpy.data.objects.get("GM_Dome")
    check("球罩半径 0.52（直径 1.04 > 机身 0.72）",
          dome_obj is not None and abs(dome_obj.dimensions.x - 1.04) < 1e-3,
          "" if dome_obj is None else f"直径 {dome_obj.dimensions.x:.3f} m")

    # ---- 7. 质感细节（本轮：玻璃 / 金属箍 / 搅拌桨 / 球半径）----
    glass = bpy.data.materials.get("M_Glass")
    glass_rough, glass_trans = None, None
    if glass is not None and glass.use_nodes:
        bsdf = glass.node_tree.nodes.get("Principled BSDF")
        if bsdf is not None:
            glass_rough = bsdf.inputs["Roughness"].default_value
            glass_trans = bsdf.inputs["Transmission Weight"].default_value
    sol = None
    if dome_obj is not None:
        sol = next((m for m in dome_obj.modifiers if m.type == 'SOLIDIFY'), None)
    check("球罩玻璃：厚 0.004 / 不投影 / 粗糙度 0.055（高光斑散开）",
          sol is not None and abs(sol.thickness - GLASS_THICK) < 1e-6
          and dome_obj is not None and not dome_obj.visible_shadow
          and glass_rough is not None and abs(glass_rough - 0.055) < 1e-6
          and glass_trans is not None and glass_trans > 0.99,
          f"厚 {sol.thickness:.3f} / shadow {dome_obj.visible_shadow} / "
          f"rough {glass_rough:.3f}" if sol is not None else "无 Solidify")

    col = bpy.data.objects.get("GM_CenterColumn")
    col_mat = (col.material_slots[0].material.name
               if col is not None and col.material_slots else "")
    check("中心立柱收细换色：r 0.018 / M_Metal",
          col is not None and abs(col.dimensions.x - 0.036) < 4e-3
          and col_mat == "M_Metal",
          f"r {col.dimensions.x / 2:.3f} / {col_mat}" if col is not None else "缺立柱")

    band1 = bpy.data.objects.get("GM_DomeBand_1")
    band2 = bpy.data.objects.get("GM_DomeBand_2")
    check("球罩金属箍 GM_DomeBand_1 / _2 均已删除",
          band1 is None and band2 is None,
          "两道都删了" if band1 is None and band2 is None
          else f"仍在：{[n for n, o in (('_1', band1), ('_2', band2)) if o is not None]}")

    head = bpy.data.objects.get("GM_MixerHead")
    paddles = _objects_by_prefix("GM_MixerPaddle_")
    hub = bpy.data.objects.get("GM_MixerPaddleHub")
    shaft = bpy.data.objects.get("GM_MixerShaft")
    # 本轮把白球头删了：轴得自己伸到桨 hub，不能留 7.8 cm 的空档
    shaft_ok = (shaft is not None and hub is not None
                and (shaft.location.z - shaft.dimensions.z * 0.5)
                <= hub.location.z + 0.01)
    check("搅拌头 GM_MixerHead 已删除 + 搅拌轴下延接住四叶桨 + 中心 hub",
          head is None and len(paddles) == 4 and shaft_ok,
          f"球头 {'仍在' if head else '已删'} / 桨 {len(paddles)} 片 / 轴底 "
          f"{shaft.location.z - shaft.dimensions.z * 0.5:.3f}" if shaft else "缺轴")

    dome_ball = bpy.data.objects.get("PB_Dome_001")
    check(f"球罩球按 BALL_R {BALL_R} 建（物体缩放 = 1.0）",
          dome_ball is not None and abs(dome_ball.scale.x - 1.0) < 1e-6,
          "" if dome_ball is None else f"缩放 {dome_ball.scale.x:.3f}")

    body = bpy.data.objects.get("GM_Body")
    check("机身底面 0.72 × 0.58 / 高 0.80",
          body is not None and abs(body.dimensions.z - 0.80) < 1e-3,
          "" if body is None else
          f"{body.dimensions.x:.2f} × {body.dimensions.y:.2f} × {body.dimensions.z:.2f}")

    platform = bpy.data.objects.get("CV_Platform")
    check("传送带平台加长到 5.80 m",
          platform is not None and abs(platform.dimensions.x - 5.80) < 1e-3,
          "" if platform is None else f"{platform.dimensions.x:.2f} m")

    column = bpy.data.objects.get("GM_SignColumn")
    check("招牌单立柱存在（落在后方基座上）",
          column is not None and abs(column.dimensions.z - 2.52) < 1e-3
          and abs(column.dimensions.x - 0.05) < 1e-3,
          "" if column is None else
          f"r {column.dimensions.x / 2:.3f} / h {column.dimensions.z:.3f}")

    plinth = bpy.data.objects.get("EN_Plinth")
    check("大基座平台存在且尺寸正确",
          plinth is not None and abs(plinth.dimensions.x - 2.60) < 1e-3
          and abs(plinth.dimensions.y - 1.80) < 1e-3
          and abs(plinth.dimensions.z - 0.08) < 1e-3,
          "" if plinth is None else
          f"{plinth.dimensions.x:.2f} × {plinth.dimensions.y:.2f} × "
          f"{plinth.dimensions.z:.2f}")

    rods = [n for n in ("GM_SignRod_L", "GM_SignRod_R")
            if bpy.data.objects.get(n) is not None]
    check("原来的两根细吊杆已删除", not rods,
          "已删除" if not rods else f"仍存在：{rods}")

    aim = bpy.data.objects.get("CAM_Target")
    if cam is not None and aim is not None:
        print(f"  [INFO] 相机 ortho_scale = {cam.data.ortho_scale:.2f}，"
              f"目标点 = ({aim.location.x:.2f}, {aim.location.y:.2f}, "
              f"{aim.location.z:.2f})")

    # ---- 8. 本轮新件（9–19 项）----
    print("-" * 64)
    louvers = _objects_by_prefix("GM_Louver_")
    check("两侧百叶 16 片（每侧 8 片，z 0.52–0.695）",
          len(louvers) == 16, f"实际 {len(louvers)} 片")

    screws = _objects_by_prefix("GM_Screw_")
    rivets = _objects_by_prefix("GM_EdgeRivet_")
    check("棱边螺丝 40 颗、旧铆钉已清",
          len(screws) == 40 and not rivets,
          f"螺丝 {len(screws)} 颗 / 旧铆钉 {len(rivets)} 颗")

    door_ok = all(bpy.data.objects.get(n) is not None for n in
                  ("GM_OutletDoorHinge", "GM_OutletDoorGlass",
                   "GM_OutletDoorHandle", "GM_PricePlate", "GM_PriceText"))
    check("出球口翻板门（铰链 / 玻璃 / 拉手）+ ¥100 价签齐全", door_ok,
          "齐全" if door_ok else "缺件")

    cable = bpy.data.objects.get("TP_CoilCable")
    jb_now = (bpy.data.objects.get("TP_JunctionBox") is not None
              and bpy.data.objects.get("TP_JunctionLid") is not None)
    check("供电电缆 1 根（改从吸气座出线）+ 地面接线盒",
          cable is not None and jb_now,
          f"电缆 {'有' if cable else '无'} / 接线盒 {'有' if jb_now else '无'}")

    tank_parts = all(bpy.data.objects.get(n) is not None for n in
                     ("EN_TankValveWheel", "EN_TankSafetyValve",
                      "EN_TankNameN", "EN_TankName2"))
    check("气瓶新件：阀门手轮 / 安全阀 / N₂ 铭牌", tank_parts,
          "齐全" if tank_parts else "缺件")

    wain = (bpy.data.objects.get("EN_WainscotBack") is not None
            and bpy.data.objects.get("EN_WainscotSide") is not None
            and bpy.data.objects.get("EN_PosterArt") is not None
            and bpy.data.objects.get("EN_ClockFace") is not None)
    old_wall = (bpy.data.objects.get("EN_MonitorFrame_1") is not None
                or bpy.data.objects.get("EN_ButtonPanel") is not None)
    check("墙面：护墙板 ×2 + 海报 + 挂钟已上，旧显示器 / 按钮面板已删",
          wain and not old_wall, "已替换" if wain and not old_wall else "仍有旧件")

    jar = bpy.data.objects.get("EN_Jar_1")
    jar_mat = (jar.material_slots[0].material.name
               if jar is not None and jar.material_slots else "")
    jar_ok = (jar_mat == "M_GlassJar"
              and bpy.data.objects.get("EN_JarLabel_1") is not None
              and bpy.data.objects.get("EN_JarKnob_1") is not None)
    check("玻璃罐：M_GlassJar（0.05）+ 黄铜盖钮 + 标签条", jar_ok,
          f"材质 {jar_mat or '无'}")

    rails = _objects_by_prefix("EN_TrackOut_Rail_")
    ties = _objects_by_prefix("EN_TrackTie_")
    old_track = _objects_by_prefix("EN_TrackInner_")
    check("地面轨道：双轨 + 枕木，旧双黑杆环已删",
          len(rails) == 4 and len(ties) == 4 and not old_track,
          f"轨 {len(rails)} / 枕木 {len(ties)} / 旧件 {len(old_track)}")

    dof_ok = (cam is not None and cam.data.dof.use_dof
              and abs(cam.data.dof.aperture_fstop - CAM_FSTOP) < 1e-4)
    check(f"相机景深开 f/{CAM_FSTOP:.0f}，对焦距离落在球罩上",
          dof_ok and cam.data.dof.focus_distance > 3.0,
          f"f/{cam.data.dof.aperture_fstop:.1f} / 对焦 "
          f"{cam.data.dof.focus_distance:.2f} m" if cam is not None else "无相机")

    # ---- 4b. 本轮 6 处小改（招牌字号 / 挂钟 / 海报 / 灯光 / 地色 / 铭牌与接线盒）----
    sign = bpy.data.objects.get("GM_SignText")
    check("招牌主字字号 0.185（进 0.90 面板）",
          sign is not None and abs(sign.data.size - 0.185) < 1e-4,
          f"{sign.data.size:.3f}" if sign is not None else "缺 GM_SignText")

    clock = bpy.data.objects.get("EN_ClockFace")
    poster = bpy.data.objects.get("EN_PosterFrame")
    clk_ok = (clock is not None
              and (clock.location - Vector((1.12, 2.874, 2.02))).length < 1e-4)
    pst_ok = (poster is not None
              and (poster.location - Vector((-0.98, 2.872, 1.55))).length < 1e-4)
    check("挂钟整组在 (1.12, 2.02)、海报整组在 (−0.98, 1.55)",
          clk_ok and pst_ok,
          f"钟 ({clock.location.x:.2f},{clock.location.z:.2f}) / "
          f"画 ({poster.location.x:.2f},{poster.location.z:.2f})"
          if clock is not None and poster is not None else "缺件")

    pmap = None
    pmat = bpy.data.materials.get("M_Poster")
    if pmat is not None and pmat.use_nodes:
        for n in pmat.node_tree.nodes:
            if n.type == 'MAPPING':
                pmap = n
                break
    uv_ok = (pmap is not None
             and abs(pmap.inputs["Scale"].default_value[0] - 0.5) < 1e-6
             and abs(pmap.inputs["Location"].default_value[0] - 0.25) < 1e-6)
    check("海报贴图取 tex_lab_wall 中间一格（UV 0.25–0.75）", uv_ok,
          "Mapping 0.5× + 0.25" if uv_ok else "没接 Mapping")

    lk = bpy.data.objects.get("LT_Key")
    lf = bpy.data.objects.get("LT_Fill")
    lr = bpy.data.objects.get("LT_Rim")
    wbg = None
    if scene.world is not None and scene.world.node_tree is not None:
        wbg = scene.world.node_tree.nodes.get("Background")
    wstr = wbg.inputs["Strength"].default_value if wbg is not None else -1.0
    lights_ok = (lk is not None and lf is not None and lr is not None
                 and abs(lk.data.energy - 650.0) < 1e-3
                 and abs(lf.data.energy - 90.0) < 1e-3
                 and abs(lr.data.energy - 500.0) < 1e-3
                 and abs(wstr - 0.18) < 1e-6)
    check("灯光 650 / 90 / 500 W、世界 0.18", lights_ok,
          f"{lk.data.energy:.0f}/{lf.data.energy:.0f}/{lr.data.energy:.0f} W，"
          f"世界 {wstr:.2f}" if lights_ok else "瓦数或世界强度不符")

    def _col_close(name, hexstr, tol=0.004):
        m = bpy.data.materials.get(name)
        if m is None:
            return False
        want = hex_color(hexstr)
        return all(abs(m.diffuse_color[i] - want[i]) < tol for i in range(3))
    check("地砖 M_FloorA #F0D9A8 / M_FloorB #F7E9CB",
          _col_close("M_FloorA", "#F0D9A8") and _col_close("M_FloorB", "#F7E9CB"),
          "两色已换" if _col_close("M_FloorA", "#F0D9A8") else "色值不符")

    np_obj = bpy.data.objects.get("GM_SideNamePlate")
    np_screws = _objects_by_prefix("GM_SideNameScrew_")
    check("机身右侧大铭牌 + 4 颗黄铜螺丝",
          np_obj is not None and len(np_screws) == 4
          and abs(np_obj.dimensions.z - 0.12) < 1e-3,
          f"铭牌 {'有' if np_obj else '无'} / 螺丝 {len(np_screws)} 颗")

    jb = bpy.data.objects.get("TP_JunctionBox")
    check("气瓶电缆下端接线盒（M_Dark）",
          jb is not None and jb.material_slots
          and jb.material_slots[0].material.name == "M_Dark",
          f"{(jb.dimensions.x):.3f}×{jb.dimensions.y:.3f}×{jb.dimensions.z:.3f}"
          if jb is not None else "缺件")

    # ---- 4c. 本轮 6 处（桨 / 海报 / 地砖暖化 / 黄铜 / 塑料 SSS / 合成器）----
    mh = bpy.data.objects.get("GM_MixerHead")
    pads = [bpy.data.objects.get(f"GM_MixerPaddle_{i}") for i in range(1, 5)]
    pad_ok = all(p is not None for p in pads)
    paddle_angle_ok = False
    if pad_ok:
        p1 = pads[0]
        paddle_angle_ok = (abs(p1.location.x - 0.055 * math.cos(math.pi * 0.25)) < 1e-4
                           and abs(p1.location.y - 0.055 * math.sin(math.pi * 0.25)) < 1e-4)
    check("四叶桨 1.672 / 起始角 45°（X 形）+ 白球头 GM_MixerHead 已删",
          mh is None and pad_ok
          and all(abs(p.location.z - MIX_PADDLE_Z) < 1e-4 for p in pads)
          and paddle_angle_ok,
          f"桨 {MIX_PADDLE_Z:.3f} / 首片 "
          f"({pads[0].location.x:+.4f},{pads[0].location.y:+.4f})"
          if pad_ok else "缺桨")

    pf = bpy.data.objects.get("EN_PosterFrame")
    check("海报整组右移到 x −0.98（框左让开 1 号柱 1.5 cm）",
          pf is not None and abs(pf.location.x - (-0.98)) < 1e-4,
          f"x {pf.location.x:+.3f}" if pf is not None else "缺 EN_PosterFrame")

    fw = None
    fmat = bpy.data.materials.get("M_FloorCheck")
    if fmat is not None and fmat.use_nodes:
        for n in fmat.node_tree.nodes:
            if n.label == "FloorWarm":
                fw = n
                break
    tint_want = hex_color("#F0D9A8")
    tint_ok = False
    if fw is not None:
        f_sock = fw.inputs.get("Factor") or fw.inputs.get("Fac")
        c2 = fw.inputs["Color2"].default_value
        tint_ok = (abs(f_sock.default_value - 0.85) < 1e-6
                   and all(abs(c2[i] - tint_want[i]) < 0.004 for i in range(3)))
    check("地砖暖化：贴图后 Multiply #F0D9A8 / Fac 0.85（棋盘格保留）", tint_ok,
          "MixRGB MULTIPLY 已接" if tint_ok else "没找到 FloorWarm 节点")


    def _bsdf(name):
        m = bpy.data.materials.get(name)
        return m.node_tree.nodes.get("Principled BSDF") if (m and m.use_nodes) else None
    bb = _bsdf("M_Brass")
    brass_ok = (bb is not None
                and abs(bb.inputs["Roughness"].default_value - 0.24) < 1e-4
                and abs(bb.inputs["Anisotropic"].default_value - 0.4) < 1e-4)
    check("黄铜：Roughness 0.24 + Anisotropic 0.4", brass_ok,
          f"{bb.inputs['Roughness'].default_value:.2f} / "
          f"{bb.inputs['Anisotropic'].default_value:.2f}" if bb is not None else "缺材质")

    sss_ok = True
    sss_detail = []
    for nm in ("M_Cream", "M_White"):
        b = _bsdf(nm)
        if b is None:
            sss_ok = False
            continue
        w = b.inputs["Subsurface Weight"].default_value
        r = tuple(b.inputs["Subsurface Radius"].default_value)
        good = (abs(w - 0.02) < 1e-6
                and all(abs(r[i] - (0.02, 0.015, 0.01)[i]) < 1e-6 for i in range(3)))
        sss_ok = sss_ok and good
        sss_detail.append(f"{nm} {w:.2f}/{r[0]:.3f},{r[1]:.3f},{r[2]:.3f}")
    check("塑料件 SSS：M_Cream / M_White Subsurface 0.02 + 半径 (0.02,0.015,0.01)",
          sss_ok, " · ".join(sss_detail))

    ctree = getattr(scene, "compositing_node_group", None) or getattr(scene, "node_tree", None)
    lens_ok = vig_ok = False
    vig_blur = None
    if ctree is not None:
        for n in ctree.nodes:
            if n.type == 'LENSDIST':
                lens_ok = abs(n.inputs["Dispersion"].default_value - LENS_DISPERSION) < 1e-6
            if n.type == 'BLUR':
                vig_blur = n.inputs["Size"].default_value[0]
            if n.label == "Vignette" and n.blend_type == 'MULTIPLY':
                c2 = n.inputs["Color2"].default_value
                vig_ok = abs(c2[0] - VIGNETTE_DARK) < 1e-6
    check("合成器：Lens Dispersion 0.012 + 暗角 Multiply 0.85", lens_ok and vig_ok,
          f"Lens {'有' if lens_ok else '无'} / 暗角 {'有' if vig_ok else '无'}")
    # 暗角软边必须随画宽换算：90 px @1600 宽 → 3840 宽时 90 × 2.4 = 216 px（±1）
    check("暗角 Blur 按画宽换算：4K(3840) → 216 px", 
          vig_blur is not None and abs(vig_blur - 216.0) < 1.0,
          f"{vig_blur:.1f} px @ {scene.render.resolution_x} 宽"
          if vig_blur is not None else "没找到 Blur 节点")

    # ---- 4d. 本轮 14 条里的其余部分（罩壁字 / 招牌倾斜 / 霓虹圈 / 气瓶管接口）----
    print("-" * 64)
    t55 = bpy.data.objects.get("GM_DomeText_55")
    t_in = bpy.data.objects.get("GM_DomeText_Inside")
    t_ti = bpy.data.objects.get("GM_DomeText_Title")
    dome_txt_ok = (t55 is not None and t_in is not None and t_ti is not None
                   and abs(t55.data.size - 0.15) < 1e-4
                   and abs(t_in.data.size - 0.040) < 1e-4
                   and abs(t_ti.data.size - 0.030) < 1e-4)
    check("球罩正面三行字 0.15 / 0.040 / 0.030",
          dome_txt_ok,
          "" if not dome_txt_ok else
          f"{t55.data.size:.3f} / {t_in.data.size:.3f} / {t_ti.data.size:.3f}")
    mats_ok = all(o is not None and o.material_slots
                  and o.material_slots[0].material.name == "M_DomeText"
                  for o in (t55, t_in, t_ti))
    emit_ok = False
    if mats_ok:
        _mb = bpy.data.materials.get("M_DomeText").node_tree.nodes.get("Principled BSDF")
        if _mb is not None:
            emit_ok = abs(_mb.inputs["Emission Strength"].default_value - 0.7) < 1e-5
    zi_ok = (t55 is not None and abs(t55.location.z - 1.92) < 2e-3
             and t_in is not None and abs(t_in.location.z - 1.785) < 2e-3
             and t_ti is not None and abs(t_ti.location.z - 1.740) < 2e-3)
    x_ok = all(o is not None and abs(o.location.x + 0.08) < 1e-3
               for o in (t55, t_in, t_ti))
    yaw_ok = all(o is not None and abs(o.rotation_euler.z) < 1e-6
                 for o in (t55, t_in, t_ti))
    # 三行都得贴在球面外侧：|y| 略大于该 (x, z) 处的球面进深（−0.004 外让）
    hug_ok = all(
        o is not None and abs(o.location.y) > math.sqrt(
            max(DOME_R ** 2 - o.location.x ** 2
                - (o.location.z - DOME_Z) ** 2, 0.0)) - 1e-6
        for o in (t55, t_in, t_ti))
    check("三行字左移 0.08（x = −0.08 / 不偏航）+ z 1.92 / 1.785 / 1.740 + 全用 M_DomeText",
          mats_ok and zi_ok and x_ok and yaw_ok and hug_ok,
          f"x {[round(o.location.x, 3) if o is not None else None for o in (t55, t_in, t_ti)]}"
          f" / z {[round(o.location.z, 3) if o is not None else None for o in (t55, t_in, t_ti)]}"
          f" / 贴面 {hug_ok}")
    check("M_DomeText 自发光 0.7", emit_ok, "0.70" if emit_ok else "数值不符")
    mh = bpy.data.objects.get("GM_MixerHead")
    check("中线无白球头挡字（GM_MixerHead = 0）", mh is None,
          "已删除" if mh is None else "仍在")

    # 三行字与中心立柱在正视面（XZ）里必须分得开。
    # 单纯比"包围盒 x 区间"是判不了的：POKÉ BALLS INSIDE 一行本身就横跨
    # x −0.252…+0.094，必然穿过立柱的 ±0.018，所以按 XZ 两个方向判分离：
    # 立柱只占 z 2.050–2.350（字最高到 z 1.967），z 已经分层，这条天然成立；
    # 哪天字往上抬进立柱的高度带，就必须同时把 x 让开，否则判挂。
    col2 = bpy.data.objects.get("GM_CenterColumn")
    col_r = col2.dimensions.x * 0.5 if col2 is not None else 0.018
    col_z0 = col2.location.z - col2.dimensions.z * 0.5 if col2 is not None else 2.05
    col_z1 = col2.location.z + col2.dimensions.z * 0.5 if col2 is not None else 2.35

    def _xz(obj):
        xs = [(obj.matrix_world @ Vector(c)).x for c in obj.bound_box]
        zs = [(obj.matrix_world @ Vector(c)).z for c in obj.bound_box]
        return min(xs), max(xs), min(zs), max(zs)

    clear_col = True
    detail = []
    for o in (t55, t_in, t_ti):
        if o is None:
            clear_col = False
            continue
        x0, x1, z0, z1 = _xz(o)
        z_split = (z1 < col_z0 - 1e-4) or (z0 > col_z1 + 1e-4)
        x_split = (x1 < -col_r) or (x0 > col_r)
        clear_col = clear_col and (z_split or x_split)
        detail.append(f"{x0:+.3f}..{x1:+.3f}@z{z0:.3f}-{z1:.3f}")
    check("三行罩壁字与中心立柱在正视面不叠（XZ 包围盒分离）", clear_col,
          f"{' / '.join(detail)} / 柱 x±{col_r:.3f} z{col_z0:.2f}-{col_z1:.2f}")

    sframe = bpy.data.objects.get("GM_SignFrame")
    stext = bpy.data.objects.get("GM_SignText")
    scol = bpy.data.objects.get("GM_SignColumn")
    lean_ok = (sframe is not None and stext is not None and scol is not None
               and abs(math.degrees(sframe.rotation_euler.y) - 8.0) < 1e-3
               and abs(math.degrees(stext.rotation_euler.y) - 8.0) < 1e-3
               and abs(math.degrees(stext.rotation_euler.x) - 90.0) < 1e-3
               and abs(scol.rotation_euler.y) < 1e-6)
    check("招牌框 / 面板 / 主字 / 小字绕 Y 滚转 8°（立柱不倾斜）", lean_ok,
          f"框 {math.degrees(sframe.rotation_euler.y):.2f}° / "
          f"字 {math.degrees(stext.rotation_euler.y):.2f}°"
          if sframe is not None and stext is not None else "缺件")

    neon = _objects_by_prefix("GM_SignNeon_")
    neon_mat_ok = all(o.material_slots and o.material_slots[0].material.name == "M_NeonGold"
                      for o in neon)
    neon_lean_ok = all(abs(math.degrees(o.rotation_euler.y) - 8.0) < 1e-3 for o in neon)
    h_bar = bpy.data.objects.get("GM_SignNeon_H1")
    v_bar = bpy.data.objects.get("GM_SignNeon_V1")

    def _rad(o, piv):
        return math.hypot(o.location.x - piv.x, o.location.z - piv.z)

    piv = sframe.location if sframe is not None else Vector((0.0, 0.0, 0.0))
    neon_geo_ok = (h_bar is not None and v_bar is not None
                   and abs(h_bar.dimensions.x - 0.92) < 1e-3
                   and abs(v_bar.dimensions.z - (0.32 - 0.024)) < 1e-3
                   and abs(_rad(h_bar, piv) - 0.154) < 2e-3
                   and abs(_rad(v_bar, piv) - 0.454) < 2e-3)
    check("招牌霓虹圈 4 根（0.92 × 0.32 / M_NeonGold / 随牌面 8°）",
          len(neon) == 4 and neon_mat_ok and neon_lean_ok and neon_geo_ok,
          f"{len(neon)} 根 / 材质 {'对' if neon_mat_ok else '错'} / "
          f"倾角 {'对' if neon_lean_ok else '错'}")

    tpf = bpy.data.objects.get("EN_TankPipeFlange_2")
    check("气瓶管末端落到吸气座侧面（z 0.73）",
          tpf is not None and abs(tpf.location.z - 0.73) < 0.01,
          f"z {tpf.location.z:.3f}" if tpf is not None else "缺末端法兰")

    npost = bpy.data.objects.get("GM_NeonPost")
    nbox = bpy.data.objects.get("GM_NeonBox")
    check("PIKACHU 灯牌 x 0.80 / 立柱 y −0.23（不挡喇叭口）",
          npost is not None and nbox is not None
          and abs(npost.location.x - 0.80) < 1e-3
          and abs(nbox.location.x - 0.80) < 1e-3
          and abs(npost.location.y - (-0.23)) < 1e-3,
          f"柱 x {npost.location.x:.2f} y {npost.location.y:.2f} / 箱 x {nbox.location.x:.2f}"
          if npost is not None and nbox is not None else "缺件")

    clk = bpy.data.objects.get("EN_ClockFace")
    clk_ok = (clk is not None and abs(clk.location.x - 1.12) < 1e-3
              and abs(clk.location.z - 2.02) < 1e-3
              and bpy.data.objects.get("EN_ClockRing") is not None
              and bpy.data.objects.get("EN_ClockHourHand") is not None
              and bpy.data.objects.get("EN_ClockMinHand") is not None
              and len(_objects_by_prefix("EN_ClockTick_")) == 4)
    check("挂钟整组移到 (1.12, 2.02)（盘 / 圈 / 4 刻度 / 两针都在）", clk_ok,
          f"({clk.location.x:.2f}, {clk.location.z:.2f})" if clk is not None else "缺钟面")

    # 整组只做平移：刻度到钟心 r 0.115、时针 (+0.020, +0.030)、分针 (−0.026, −0.038)、
    # 圈与中心帽跟钟面同轴 —— 这些全是建组时定的相对量，挪钟不该动它们。
    rel_ok, rel_bad = True, []
    if clk is not None:
        for tk in _objects_by_prefix("EN_ClockTick_"):
            _r = math.hypot(tk.location.x - clk.location.x,
                            tk.location.z - clk.location.z)
            if abs(_r - 0.115) > 1e-3:
                rel_ok = False
                rel_bad.append(f"{tk.name} r {_r:.3f}")
        for _nm, _dx, _dz in (("EN_ClockHourHand", 0.020, 0.030),
                              ("EN_ClockMinHand", -0.026, -0.038)):
            _o = bpy.data.objects.get(_nm)
            if (_o is None or abs(_o.location.x - clk.location.x - _dx) > 1e-3
                    or abs(_o.location.z - clk.location.z - _dz) > 1e-3):
                rel_ok = False
                rel_bad.append(_nm)
        for _nm in ("EN_ClockRing", "EN_ClockCap"):
            _o = bpy.data.objects.get(_nm)
            if (_o is None or abs(_o.location.x - clk.location.x) > 1e-3
                    or abs(_o.location.z - clk.location.z) > 1e-3):
                rel_ok = False
                rel_bad.append(f"{_nm} 偏心")
    check("挂钟整组只平移：刻度 r 0.115 / 两针偏移固定 / 圈与帽同轴",
          rel_ok, "相对位置未变" if rel_ok else "偏移：" + ", ".join(rel_bad))

    # ---- 4e. v19 三条（钟让位 / 立柱后退 / 第三行脱铜条）----
    def _aabb(o):
        pts = [o.matrix_world @ Vector(c) for c in o.bound_box]
        return (Vector((min(p.x for p in pts), min(p.y for p in pts),
                        min(p.z for p in pts))),
                Vector((max(p.x for p in pts), max(p.y for p in pts),
                        max(p.z for p in pts))))

    def _box_gap(a, b):
        (a0, a1), (b0, b1) = _aabb(a), _aabb(b)
        return math.sqrt(max(0.0, max(a0.x - b1.x, b0.x - a1.x)) ** 2
                         + max(0.0, max(a0.y - b1.y, b0.y - a1.y)) ** 2
                         + max(0.0, max(a0.z - b1.z, b0.z - a1.z)) ** 2)

    # 8) 钟的包围盒与灯箱 / 玻璃管的三维最小间距。
    # 注意这条三维意义上是松的：钟在后墙 y 2.87，灯箱在前脸 y −0.30，管子在
    # y 0.30–1.20，光 y 就差 3.1 / 1.7 m。它防的是"谁把钟挪到管子正后方"，
    # 真正的观感要看主机位投影 —— 下面单独打一行 INFO 给屏幕距离。
    gaps = {}
    for _nm in ("GM_NeonBox", "TP_GlassTube"):
        _o = bpy.data.objects.get(_nm)
        gaps[_nm] = _box_gap(clk, _o) if (clk is not None and _o is not None) else -1.0
    check("钟的包围盒与 GM_NeonBox / TP_GlassTube 三维最小间距 ≥ 0.08 m",
          all(v >= 0.08 for v in gaps.values()),
          " / ".join(f"{k} {v:.2f} m" for k, v in gaps.items()))

    from bpy_extras.object_utils import world_to_camera_view
    if scene.camera is not None and clk is not None:
        _p1 = world_to_camera_view(scene, scene.camera, clk.matrix_world.translation)
        _ob = bpy.data.objects.get("GM_NeonBox")
        if _ob is not None:
            _p2 = world_to_camera_view(scene, scene.camera, _ob.matrix_world.translation)
            _dx = (_p1.x - _p2.x) * 1600.0
            _dy = (_p1.y - _p2.y) * 900.0
            print(f"  [INFO] 主机位投影：钟心 ({_p1.x * 1600:.0f}, "
                  f"{(1 - _p1.y) * 900:.0f}) px / 灯箱心 ({_p2.x * 1600:.0f}, "
                  f"{(1 - _p2.y) * 900:.0f}) px / 屏幕间距 {math.hypot(_dx, _dy):.0f} px")

    # 9) 招牌立柱到球罩面（球心 (0,0,1.55)、r 0.52）的净距。
    # 工单写 ≥ 0.45，但这块基座上做不到：柱脚盘 r 0.09 把 y 卡在 0.81 以内
    # （再往后盘就埋进传送带平台 y 0.90），x 又被牌面框住（0.95 宽、中心 −0.10
    # → x ∈ [−0.575, 0.375]）。两头上限拼起来 hypot(0.575, 0.81) = 0.993，
    # 净距 0.448 —— 差 2 mm 也够不着 0.45；x 固定在 −0.10 时顶天 0.271。
    # 所以这里按能落地的上限判 ≥ 0.25，并把工单原值一起打出来。
    scol9 = bpy.data.objects.get("GM_SignColumn")
    net9 = -1.0
    if scol9 is not None:
        r_col9 = scol9.dimensions.x * 0.5
        z0c = scol9.location.z - scol9.dimensions.z * 0.5
        z1c = scol9.location.z + scol9.dimensions.z * 0.5
        zc = min(max(DOME_Z, z0c), z1c)
        d_axis = math.sqrt(scol9.location.x ** 2 + scol9.location.y ** 2
                           + (zc - DOME_Z) ** 2)
        net9 = d_axis - r_col9 - DOME_R
    check("招牌立柱到球罩面净距 ≥ 0.25 m（工单原值 0.45，本基座上限 0.448）",
          net9 >= 0.25,
          f"净距 {net9:.3f} m / 工单 0.450 / 柱 (x {scol9.location.x:.2f}, "
          f"y {scol9.location.y:.2f})" if scol9 is not None else "缺立柱")

    # 10) POKÉMON 那行下沿必须离开桨盒上沿（v18 是 1.702 对 1.702 齐平，
    #     正视图像是"字站在铜条上"，本轮整行抬 0.025）。
    ti_bot = pd_top = None
    if t_ti is not None and all(p is not None for p in pads):
        ti_bot = min((t_ti.matrix_world @ Vector(c)).z for c in t_ti.bound_box)
        pd_top = max((p.matrix_world @ Vector(c)).z for p in pads for c in p.bound_box)
    gap10 = (ti_bot - pd_top) if (ti_bot is not None and pd_top is not None) else -1.0
    check("罩壁 POKÉMON 下沿 − 桨盒上沿 ≥ 0.02 m", gap10 >= 0.02,
          f"字底 {ti_bot:.3f} / 桨顶 {pd_top:.3f} / 缝 {gap10:.3f} m"
          if gap10 >= 0 else "缺件")

    # ---- 5. 渲染设置 ----
    check("渲染引擎 = CYCLES", scene.render.engine == 'CYCLES', scene.render.engine)
    check("Samples = 256", scene.cycles.samples == 256, f"{scene.cycles.samples}")
    check("降噪已开启（OpenImageDenoise）",
          bool(scene.cycles.use_denoising) and scene.cycles.denoiser == 'OPENIMAGEDENOISE',
          scene.cycles.denoiser if scene.cycles.use_denoising else "未开启")
    check("分辨率 = 3840 × 2160",
          (scene.render.resolution_x, scene.render.resolution_y) == (3840, 2160),
          f"{scene.render.resolution_x} × {scene.render.resolution_y}")
    check(f"View Transform = AgX / Look = {APPLIED_LOOK}",
          scene.view_settings.view_transform == 'AgX'
          and scene.view_settings.look == APPLIED_LOOK,
          f"{scene.view_settings.view_transform} / {scene.view_settings.look}")
    check("胶片透明关闭", not scene.render.film_transparent)

    # ---- 6. 合成器 ----
    has_glare = False
    tree = getattr(scene, "compositing_node_group", None) or getattr(scene, "node_tree", None)
    if tree is not None:
        has_glare = any(n.type == 'GLARE' for n in tree.nodes)
    check("合成器里有 Glare 辉光节点", has_glare)

    print("-" * 64)
    print(f" 自检结果：{passed}/{total} 项通过" +
          ("" if not fails else f"，未通过：{', '.join(fails)}"))
    print("=" * 64)
    return passed, total, fails


def print_summary():
    """最后打印一份人能直接看懂的摘要。"""
    scene = bpy.context.scene
    objs = list(bpy.data.objects)
    ball_mesh = bpy.data.meshes.get("PB_PokeballMesh")
    balls = [o for o in objs if o.type == 'MESH' and o.data is ball_mesh]
    cam = scene.camera

    print("\n" + "=" * 64)
    print(" 宝可梦扭蛋机 · 场景摘要")
    print("=" * 64)
    print(f"  物体总数    : {len(objs)}")
    print(f"  材质总数    : {len(bpy.data.materials)}")
    print(f"  精灵球总数  : {len(balls)}")
    print("  集合        :")
    for name in COLL_NAMES:
        coll = bpy.data.collections.get(name)
        print(f"      {name:<16} {len(coll.objects) if coll else 0:>3} 个物体")
    if cam is not None:
        loc = cam.matrix_world.translation
        print(f"  相机        : CAM_Main @ ({loc.x:.2f}, {loc.y:.2f}, {loc.z:.2f})"
              f"  正交 {cam.data.ortho_scale:.1f}")
    print(f"  渲染        : {scene.render.engine}  "
          f"{scene.render.resolution_x}×{scene.render.resolution_y}  "
          f"{scene.cycles.samples} spp  {scene.view_settings.view_transform}  "
          f"曝光 {scene.view_settings.exposure:+.1f} EV")
    print("=" * 64)
    print(" 构建完成。渲染请按 F12，或菜单 Render → Render Image。")
    print("=" * 64)


# =====================================================================
# 15. 总装：一次跑完三段
# =====================================================================
def build_stage3():
    """灯光 → 世界 → 相机 → 渲染 → 合成 → 贴图。"""
    coll_light = get_collection("05_Lights")
    coll_cam = get_collection("06_Camera")

    build_world()
    build_lights(coll_light)
    build_camera(coll_cam)
    setup_render()
    setup_compositor()
    apply_textures()


def main():
    build_stage1()          # 工具函数 / 材质 / 扭蛋机 / 精灵球
    build_stage2()          # 传送带 / 环境
    build_stage3()          # 灯光 / 相机 / 渲染 / 贴图
    self_check()
    print_summary()


main()

