# -*- coding: utf-8 -*-
"""
build_scene.py —— 程序化重建「暖调复古玩具店橱窗」扭蛋机场景（v3：细节版）
用法：
  blender.exe -b --factory-startup --python build_scene.py -- <输出.glb> <输出_anchors.json>
坐标：Blender X 右 / Y 后 / Z 上；导出 glTF 后 three.js 为 (x, z, -y)
锚点（anchors.json）里 JS 依赖的键名和数值与 v2 保持一致，只新增键。
"""
import bpy, bmesh, math, json, sys, os, random, re
from mathutils import Vector

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
OUT_BLEND = None                      # 可选：--blend <路径>，顺便存一份 .blend，方便直接在 Blender 里打开看
if "--blend" in argv:
    _i = argv.index("--blend")
    OUT_BLEND = argv[_i + 1]
    del argv[_i:_i + 2]
# 场景开关：默认导出「深空主场景」（只有扭蛋机 + 圆形平台 + 传送带轨道）；
# 加 --shop 才把玩具店外壳（墙 / 橱窗 / 货架 / 玩具 / 吊灯 / 海报 / 地毯）一起导出。
# 两种模式的机器本体完全一样，JS 端按 URL 参数切换。
SHOW_SHOP = "--shop" in argv
if SHOW_SHOP:
    argv.remove("--shop")
OUT_GLB = argv[0] if len(argv) > 0 else "shop_v2.glb"
OUT_ANCH = argv[1] if len(argv) > 1 else "anchors.json"

bpy.ops.wm.read_factory_settings(use_empty=True)
COL = bpy.context.scene.collection
rad = math.radians


# ---------------- 颜色 / 材质 ----------------
def srgb(h):
    h = h.lstrip('#')
    c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple((x / 12.92) if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c)


def make_mat(name, color, metallic=0.0, rough=0.5, coat=0.0, emis=None, emis_str=0.0, trans=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes.get("Principled BSDF")
    b.inputs["Base Color"].default_value = (color[0], color[1], color[2], 1.0)
    b.inputs["Metallic"].default_value = metallic
    b.inputs["Roughness"].default_value = rough
    if coat > 0:
        b.inputs["Coat Weight"].default_value = coat
        b.inputs["Coat Roughness"].default_value = 0.06
    if emis is not None:
        b.inputs["Emission Color"].default_value = (emis[0], emis[1], emis[2], 1.0)
        b.inputs["Emission Strength"].default_value = emis_str
    if trans > 0:
        b.inputs["Transmission Weight"].default_value = trans
        b.inputs["IOR"].default_value = 1.45
    return m


M = {
    "cream":   make_mat("M_CreamEnamel", srgb("#DFCCAA"), 0.0, 0.30, coat=0.6),
    "coral":   make_mat("M_CoralEnamel", srgb("#D24A3D"), 0.0, 0.28, coat=0.7),
    "teal":    make_mat("M_TealEnamel",  srgb("#1F5A59"), 0.0, 0.32, coat=0.5),
    "brass":   make_mat("M_Brass",       srgb("#D8A548"), 1.0, 0.22),
    "brassD":  make_mat("M_BrassDark",   srgb("#A8762F"), 1.0, 0.32),
    "brassL":  make_mat("M_BrassPolish", srgb("#E8BE6A"), 1.0, 0.14),
    "navy":    make_mat("M_NavyPanel",   srgb("#152238"), 0.0, 0.22, coat=0.5),
    "rubber":  make_mat("M_Rubber",      srgb("#1D1D21"), 0.0, 0.72),
    "steel":   make_mat("M_DarkSteel",   srgb("#2C2E33"), 0.9, 0.38),
    "wood":    make_mat("M_Wood",        srgb("#7A4A2A"), 0.0, 0.5),
    "woodD":   make_mat("M_WoodDark",    srgb("#5A341C"), 0.0, 0.46),
    "woodL":   make_mat("M_WoodLight",   srgb("#C89B63"), 0.0, 0.48),
    "glass":   make_mat("M_Glass",       srgb("#F4FAFF"), 0.0, 0.03, trans=1.0),
    "bulb":    make_mat("M_Bulb",        srgb("#FFE2B0"), 0.0, 0.3, emis=srgb("#FFB057"), emis_str=6.0),
    "bulbDim": make_mat("M_BulbSoft",    srgb("#FFE9C4"), 0.0, 0.3, emis=srgb("#FFC27A"), emis_str=3.2),
    "screen":  make_mat("M_Screen",      srgb("#0A0C11"), 0.0, 0.12),
    "floor":   make_mat("M_Floor",       srgb("#8B5B36"), 0.0, 0.45),
    "wall":    make_mat("M_Wall",        srgb("#D6BE98"), 0.0, 0.85),
    "wains":   make_mat("M_Wainscot",    srgb("#5C7C73"), 0.0, 0.5),
    "rug":     make_mat("M_Rug",         srgb("#214A4A"), 0.0, 0.95),
    "red":     make_mat("M_ToyRed",      srgb("#B8322A"), 0.0, 0.35, coat=0.4),
    "mint":    make_mat("M_ToyMint",     srgb("#8FC7B5"), 0.0, 0.38, coat=0.3),
    "mustard": make_mat("M_ToyMustard",  srgb("#D9A441"), 0.0, 0.38, coat=0.3),
    "sky":     make_mat("M_ToySky",      srgb("#7FB2D6"), 0.0, 0.38, coat=0.3),
    "pink":    make_mat("M_ToyPink",     srgb("#E7A6A0"), 0.0, 0.4, coat=0.3),
    "white":   make_mat("M_ToyWhite",    srgb("#F2ECE0"), 0.0, 0.35, coat=0.3),
    "black":   make_mat("M_ToyBlack",    srgb("#15161A"), 0.0, 0.3, coat=0.4),
    "paper":   make_mat("M_Paper",       srgb("#EFE6D2"), 0.0, 0.8),
    "street":  make_mat("M_Street",      srgb("#9CC4E4"), 0.0, 0.9),
    "winframe": make_mat("M_WinFrame",   srgb("#E9DCC3"), 0.0, 0.42, coat=0.3),
    # ---- 深空版专用 ----
    "spMetal":  make_mat("M_SpaceMetal",  srgb("#2A3142"), 0.80, 0.40),
    "spDark":   make_mat("M_SpaceDark",   srgb("#12151E"), 0.65, 0.46),
    "spDeck":   make_mat("M_SpaceDeck",   srgb("#10131C"), 0.35, 0.62),
    "glowCyan": make_mat("M_GlowCyan",    srgb("#9FE8FF"), 0.0, 0.3, emis=srgb("#58C8FF"), emis_str=5.0),
    "glowGold": make_mat("M_GlowGold",    srgb("#FFE2B0"), 0.0, 0.3, emis=srgb("#FFB057"), emis_str=4.0),
}


# ---------------- 基础几何 ----------------
def _mesh(name, bm):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    return me


def _add(name, me, mat, loc=(0, 0, 0), rot=(0, 0, 0), bevel=0.0, seg=3, angle=35.0, wn=True):
    ob = bpy.data.objects.new(name, me)
    COL.objects.link(ob)
    ob.location = loc
    ob.rotation_euler = rot
    if mat:
        me.materials.append(M[mat])
    for p in me.polygons:
        p.use_smooth = True
    if bevel > 0:
        b = ob.modifiers.new("Bevel", "BEVEL")
        b.width = bevel
        b.segments = seg
        b.limit_method = 'ANGLE'
        b.angle_limit = rad(angle)
    elif wn:
        e = ob.modifiers.new("EdgeSplit", "EDGE_SPLIT")
        e.split_angle = rad(angle)
    if wn and bevel > 0:
        w = ob.modifiers.new("WN", "WEIGHTED_NORMAL")
        w.keep_sharp = False
        w.weight = 60
    return ob


def uv_planar(ob, axis='Y'):
    """按包围盒在垂直于 axis 的平面上铺 0..1 的 UV（给贴图面用）"""
    me = ob.data
    i = 'xyz'.index(axis.lower())
    o = [k for k in range(3) if k != i]
    co = [v.co for v in me.vertices]
    mn = [min(c[k] for c in co) for k in range(3)]
    mx = [max(c[k] for c in co) for k in range(3)]
    uv = me.uv_layers[0] if len(me.uv_layers) else me.uv_layers.new(name="UVMap")
    for poly in me.polygons:
        for li in poly.loop_indices:
            c = me.vertices[me.loops[li].vertex_index].co
            uv.data[li].uv = ((c[o[0]] - mn[o[0]]) / max(1e-9, mx[o[0]] - mn[o[0]]),
                              (c[o[1]] - mn[o[1]]) / max(1e-9, mx[o[1]] - mn[o[1]]))


def _edges_along(bm, axis):
    i = 'xyz'.index(axis.lower())
    out = []
    for e in bm.edges:
        a, b = e.verts[0].co, e.verts[1].co
        d = [abs(a[k] - b[k]) for k in range(3)]
        if d[i] > 1e-6 and all(d[k] < 1e-6 for k in range(3) if k != i):
            out.append(e)
    return out


def box(name, size, loc, mat, bevel=0.008, seg=3, rot=(0, 0, 0)):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=Vector(size), verts=bm.verts)
    return _add(name, _mesh(name, bm), mat, loc, rot, bevel, seg)


def rbox(name, size, loc, mat, radius=0.06, rseg=8, bevel=0.008, rot=(0, 0, 0), axis='Z'):
    """圆角盒：沿 axis 的四条棱做大圆角，其余棱走小倒角"""
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=Vector(size), verts=bm.verts)
    bmesh.ops.bevel(bm, geom=_edges_along(bm, axis), offset=radius, offset_type='OFFSET',
                    segments=rseg, profile=0.5, affect='EDGES')
    return _add(name, _mesh(name, bm), mat, loc, rot, bevel, 3)


_AX = {'Z': (0, 0, 0), 'Y': (rad(90), 0, 0), 'X': (0, rad(90), 0)}


def cyl(name, r, h, loc, mat, axis='Z', seg=48, bevel=0.004, r2=None):
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=seg,
                          radius1=r, radius2=(r if r2 is None else r2), depth=h)
    return _add(name, _mesh(name, bm), mat, loc, _AX[axis], bevel, 2)


def cyl_dir(name, r, h, loc, direction, mat, seg=40, bevel=0.004):
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=seg,
                          radius1=r, radius2=r, depth=h)
    ob = _add(name, _mesh(name, bm), mat, loc, (0, 0, 0), bevel, 2)
    ob.rotation_mode = 'QUATERNION'
    ob.rotation_quaternion = Vector((0, 0, 1)).rotation_difference(Vector(direction).normalized())
    return ob


def sphere(name, r, loc, mat, seg=32, rings=16):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=seg, v_segments=rings, radius=r)
    return _add(name, _mesh(name, bm), mat, loc, wn=False)


def ellipsoid(name, size, loc, mat, seg=28, rings=14, rot=(0, 0, 0)):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=seg, v_segments=rings, radius=1.0)
    bmesh.ops.scale(bm, vec=Vector(size), verts=bm.verts)
    return _add(name, _mesh(name, bm), mat, loc, rot, wn=False)


def torus(name, R, r, loc, mat, axis='Z', seg=64, rseg=16):
    bm = bmesh.new()
    rings = []
    for i in range(seg):
        a = 2 * math.pi * i / seg
        rings.append([bm.verts.new(((R + r * math.cos(2 * math.pi * j / rseg)) * math.cos(a),
                                    (R + r * math.cos(2 * math.pi * j / rseg)) * math.sin(a),
                                    r * math.sin(2 * math.pi * j / rseg))) for j in range(rseg)])
    for i in range(seg):
        for j in range(rseg):
            bm.faces.new((rings[i][j], rings[(i + 1) % seg][j],
                          rings[(i + 1) % seg][(j + 1) % rseg], rings[i][(j + 1) % rseg]))
    return _add(name, _mesh(name, bm), mat, loc, _AX[axis], wn=False)


def lathe(name, profile, loc, mat, seg=64, bevel=0.003):
    """profile: [(r, z), ...] 自下而上；r=0 处收成极点"""
    bm = bmesh.new()
    rings = []
    for (r, z) in profile:
        if r <= 1e-6:
            rings.append([bm.verts.new((0, 0, z))])
        else:
            rings.append([bm.verts.new((r * math.cos(2 * math.pi * i / seg),
                                        r * math.sin(2 * math.pi * i / seg), z)) for i in range(seg)])
    for k in range(len(rings) - 1):
        A, B = rings[k], rings[k + 1]
        for i in range(seg):
            j = (i + 1) % seg
            if len(A) == 1 and len(B) == 1:
                continue
            if len(A) == 1:
                bm.faces.new((A[0], B[j], B[i]))
            elif len(B) == 1:
                bm.faces.new((A[i], A[j], B[0]))
            else:
                bm.faces.new((A[i], A[j], B[j], B[i]))
    return _add(name, _mesh(name, bm), mat, loc, (0, 0, 0), bevel, 2)


def catmull_rom(pts, n=240):
    P = [Vector(p) for p in pts]
    P = [P[0] * 2 - P[1]] + P + [P[-1] * 2 - P[-2]]
    out = []
    segs = len(P) - 3
    steps = max(2, n // segs)
    for s in range(segs):
        p0, p1, p2, p3 = P[s], P[s + 1], P[s + 2], P[s + 3]
        for k in range(steps):
            t = k / steps
            t2, t3 = t * t, t * t * t
            out.append(0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2
                              + (-p0 + 3 * p1 - 3 * p2 + p3) * t3))
    out.append(P[-2].copy())
    return out


def resample(pts, step):
    """按弧长等距重采样"""
    d = [0.0]
    for i in range(1, len(pts)):
        d.append(d[-1] + (pts[i] - pts[i - 1]).length)
    total = d[-1]
    n = max(2, int(round(total / step)))
    out = []
    j = 0
    for i in range(n + 1):
        s = total * i / n
        while j < len(d) - 2 and d[j + 1] < s:
            j += 1
        span = d[j + 1] - d[j]
        k = 0 if span < 1e-9 else (s - d[j]) / span
        out.append(pts[j].lerp(pts[j + 1], k))
    return out, total


def sweep(name, pts, radius, mat, seg=40):
    """沿路径扫掠圆管（平行输运标架，法线朝外）"""
    bm = bmesh.new()
    n = len(pts)
    tans = []
    for i in range(n):
        t = (pts[1] - pts[0]) if i == 0 else ((pts[-1] - pts[-2]) if i == n - 1 else (pts[i + 1] - pts[i - 1]))
        tans.append(t.normalized())
    t0 = tans[0]
    up = Vector((0, 0, 1)) if abs(t0.z) < 0.9 else Vector((1, 0, 0))
    nrm = (up - t0 * up.dot(t0)).normalized()
    rings = []
    for i in range(n):
        t = tans[i]
        nrm = (nrm - t * nrm.dot(t)).normalized()
        b = t.cross(nrm)
        rings.append([bm.verts.new(pts[i] + (nrm * math.cos(2 * math.pi * k / seg)
                                            + b * math.sin(2 * math.pi * k / seg)) * radius) for k in range(seg)])
    for i in range(n - 1):
        A, B = rings[i], rings[i + 1]
        for k in range(seg):
            j = (k + 1) % seg
            bm.faces.new((A[k], A[j], B[j], B[k]))
    return _add(name, _mesh(name, bm), mat, wn=False)


def plane(name, w, h, loc, mat, rot=(0, 0, 0)):
    bm = bmesh.new()
    vs = [bm.verts.new((-w / 2, -h / 2, 0)), bm.verts.new((w / 2, -h / 2, 0)),
          bm.verts.new((w / 2, h / 2, 0)), bm.verts.new((-w / 2, h / 2, 0))]
    f = bm.faces.new(vs)
    uv = bm.loops.layers.uv.new("UVMap")
    for l, c in zip(f.loops, [(0, 0), (1, 0), (1, 1), (0, 1)]):
        l[uv].uv = c
    return _add(name, _mesh(name, bm), mat, loc, rot, wn=False)


def disc(name, r, loc, mat, seg=72, rot=(0, 0, 0)):
    bm = bmesh.new()
    vs = [bm.verts.new((r * math.cos(2 * math.pi * i / seg), r * math.sin(2 * math.pi * i / seg), 0))
          for i in range(seg)]
    f = bm.faces.new(vs)
    uv = bm.loops.layers.uv.new("UVMap")
    for l in f.loops:
        l[uv].uv = (0.5 + l.vert.co.x / (2 * r), 0.5 + l.vert.co.y / (2 * r))
    return _add(name, _mesh(name, bm), mat, loc, rot, wn=False)


# ---------------- 小零件（低面数，最后会按材质合并） ----------------
_bolt_n = [0]


def bolt(loc, r=0.008, h=0.008, mat="brass", axis='Y'):
    _bolt_n[0] += 1
    return cyl("DT_Bolt_%d" % _bolt_n[0], r, h, loc, mat, axis=axis, seg=10, bevel=0.0)


def screw(loc, r=0.009, h=0.006, mat="brassL", axis='Y'):
    _bolt_n[0] += 1
    return cyl("DT_Screw_%d" % _bolt_n[0], r, h, loc, mat, axis=axis, seg=12, bevel=0.0)


def rivet(loc, r=0.008, mat="brass"):
    _bolt_n[0] += 1
    return sphere("DT_Rivet_%d" % _bolt_n[0], r, loc, mat, seg=12, rings=6)


def ring_of(n, fn, r, z, axis='Z', start=0.0):
    """绕 axis 一圈 n 个，fn(x, y, z, i) 摆件"""
    for i in range(n):
        a = start + 2 * math.pi * i / n
        if axis == 'Z':
            fn(r * math.cos(a), r * math.sin(a), z, i)
        elif axis == 'Y':
            fn(r * math.cos(a), z, r * math.sin(a), i)
        else:
            fn(z, r * math.cos(a), r * math.sin(a), i)


def T(v):
    """Blender -> three.js 坐标"""
    return [round(v[0], 4), round(v[2], 4), round(-v[1], 4)]


A = {}

# ================= 扭蛋机机身 =================
CAB_W, CAB_D = 1.10, 0.90
FY = -CAB_D / 2

# 底座：踢脚 + 底座 + 四角铜包角
box("GM_BaseKick", (CAB_W + 0.20, CAB_D + 0.20, 0.022), (0, 0, 0.011), "steel", bevel=0.004)
rbox("GM_Plinth", (CAB_W + 0.16, CAB_D + 0.16, 0.09), (0, 0, 0.045), "coral", radius=0.06, bevel=0.008)
for sx in (-1, 1):
    for sy in (-1, 1):
        rbox("GM_PlinthCorner_%d%d" % (sx, sy), (0.12, 0.12, 0.096),
             (sx * (CAB_W / 2 + 0.03), sy * (CAB_D / 2 + 0.03), 0.046), "brass", radius=0.035, bevel=0.004)
rbox("GM_Body", (CAB_W, CAB_D, 0.86), (0, 0, 0.52), "cream", radius=0.08, bevel=0.010)
rbox("GM_Belt", (CAB_W + 0.03, CAB_D + 0.03, 0.022), (0, 0, 0.95), "brass", radius=0.085, bevel=0.004)
rbox("GM_Cap", (CAB_W + 0.09, CAB_D + 0.09, 0.07), (0, 0, 0.985), "coral", radius=0.10, bevel=0.010)
for i in range(9):
    sphere("GM_RivetCap_%d" % i, 0.009, (-0.44 + i * 0.11, -0.497, 0.985), "brass", seg=16, rings=8)
for sx in (-1, 1):
    for sy in (-1, 1):
        cyl("GM_CapBolt_%d%d" % (sx, sy), 0.013, 0.012, (sx * 0.47, sy * 0.37, 1.022), "brassL", seg=14, bevel=0.0)
rbox("GM_KickBand", (CAB_W + 0.012, CAB_D + 0.012, 0.022), (0, 0, 0.118), "brass", radius=0.082, bevel=0.004)

# 正面两侧的铜立条 + 铆钉
for sx, tag in ((-1, 'L'), (1, 'R')):
    box("GM_SideBand_%s" % tag, (0.026, 0.012, 0.74), (sx * 0.502, FY - 0.004, 0.53), "brass", bevel=0.004)
    for k in range(8):
        rivet((sx * 0.502, FY - 0.011, 0.20 + k * 0.095), 0.0075)

# ---- 面板 + 三屏 ----
PANEL_Z = 0.75
SCREEN_X = [-0.27, 0.0, 0.27]
SCREEN_R = 0.095
rbox("GM_PanelFrame", (0.92, 0.03, 0.34), (0, FY - 0.012, PANEL_Z), "brass", radius=0.06, axis='Y', bevel=0.004)
rbox("GM_PanelFace", (0.86, 0.02, 0.28), (0, FY - 0.024, PANEL_Z), "navy", radius=0.045, axis='Y', bevel=0.003)
for sx in (-1, 1):
    for sz in (-1, 1):
        screw((sx * 0.425, FY - 0.028, PANEL_Z + sz * 0.135), 0.010, 0.008)
for i, x in enumerate(SCREEN_X):
    torus("GM_ScreenBezel_%d" % (i + 1), 0.105, 0.015, (x, FY - 0.036, PANEL_Z), "brass", axis='Y')
    torus("GM_ScreenBezelIn_%d" % (i + 1), 0.0935, 0.004, (x, FY - 0.040, PANEL_Z), "brassL", axis='Y', seg=48, rseg=8)
    cyl("GM_ScreenFace_%d" % (i + 1), 0.098, 0.012, (x, FY - 0.030, PANEL_Z), "screen", axis='Y', bevel=0.0)
for i in range(5):
    sphere("GM_Led_%d" % (i + 1), 0.011, (-0.20 + i * 0.10, FY - 0.036, PANEL_Z - 0.115), "bulb", seg=16, rings=8)
    cyl("GM_LedCup_%d" % (i + 1), 0.014, 0.006, (-0.20 + i * 0.10, FY - 0.034, PANEL_Z - 0.115), "brass", axis='Y', seg=14, bevel=0.0)
for i, x in enumerate((-0.135, 0.135)):
    sphere("GM_Indicator_%d" % (i + 1), 0.013, (x, FY - 0.036, PANEL_Z), "bulb", seg=16, rings=8)
    torus("GM_IndicatorRing_%d" % (i + 1), 0.015, 0.004, (x, FY - 0.036, PANEL_Z), "brassL", axis='Y', seg=20, rseg=8)

# 面板下方的铭牌
rbox("GM_BrandPlate", (0.36, 0.012, 0.052), (0, FY - 0.006, 0.505), "brass", radius=0.012, axis='Y', bevel=0.003)
for k in range(5):
    box("GM_BrandBar_%d" % k, (0.05, 0.004, 0.018), (-0.12 + k * 0.06, FY - 0.013, 0.505), "brassL", bevel=0.001)
for sx in (-1, 1):
    screw((sx * 0.165, FY - 0.013, 0.505), 0.006, 0.005)

# ---- 出货口（开口按 BALL_R = 0.105 的球放大：净宽 0.35 / 净高 0.275）----
BALL_R = 0.105
OUT_Z = 0.30
rbox("GM_OutletBack", (0.32, 0.02, 0.28), (0, FY - 0.006, OUT_Z), "navy", radius=0.02, axis='Y', bevel=0.0)
box("GM_OutletTop", (0.42, 0.06, 0.035), (0, FY - 0.028, OUT_Z + 0.155), "brass", bevel=0.006)
box("GM_OutletBot", (0.42, 0.06, 0.035), (0, FY - 0.028, OUT_Z - 0.155), "brass", bevel=0.006)
box("GM_OutletL", (0.035, 0.06, 0.27), (-0.1925, FY - 0.028, OUT_Z), "brass", bevel=0.006)
box("GM_OutletR", (0.035, 0.06, 0.27), (0.1925, FY - 0.028, OUT_Z), "brass", bevel=0.006)
for sx in (-1, 1):
    for sz in (-1, 1):
        screw((sx * 0.1925, FY - 0.059, OUT_Z + sz * 0.11), 0.007, 0.005)
for k, dx in enumerate((-0.10, 0.10)):
    cyl("GM_DoorHinge_%d" % k, 0.011, 0.05, (dx, FY - 0.052, OUT_Z + 0.138), "brassL", axis='X', seg=14, bevel=0.0)
box("GM_OutletDoor", (0.34, 0.008, 0.265), (0, FY - 0.05, OUT_Z), "glass", bevel=0.002)
sphere("GM_DoorKnob", 0.012, (0, FY - 0.058, OUT_Z - 0.09), "brassL", seg=16, rings=8)
rbox("GM_Tray", (0.54, 0.42, 0.03), (0, FY - 0.21, 0.165), "coral", radius=0.05, bevel=0.006)
rbox("GM_TrayMat", (0.46, 0.34, 0.008), (0, FY - 0.21, 0.181), "rubber", radius=0.03, bevel=0.002)
box("GM_TrayLipF", (0.52, 0.028, 0.05), (0, FY - 0.405, 0.195), "brass", bevel=0.006)
box("GM_TrayLipL", (0.028, 0.36, 0.05), (-0.256, FY - 0.22, 0.195), "brass", bevel=0.006)
box("GM_TrayLipR", (0.028, 0.36, 0.05), (0.256, FY - 0.22, 0.195), "brass", bevel=0.006)
for sx in (-1, 1):
    box("GM_TrayBrk_%d" % sx, (0.02, 0.20, 0.10), (sx * 0.19, FY - 0.11, 0.10), "brassD", bevel=0.004)

# ---- 把手 ----
CX, CZ = 0.345, 0.46
cyl("GM_CrankPlate", 0.112, 0.008, (CX, FY - 0.004, CZ), "brass", axis='Y', bevel=0.002)
ring_of(4, lambda x, y, z, i: screw((CX + x, FY - 0.010, CZ + z), 0.008, 0.006), 0.096, 0, axis='Y', start=rad(45))
cyl("GM_CrankBase", 0.08, 0.02, (CX, FY - 0.008, CZ), "brass", axis='Y', bevel=0.004)
cyl("GM_CrankAxle", 0.024, 0.08, (CX, FY - 0.05, CZ), "brass", axis='Y', bevel=0.003)
cyl("GM_WheelDisc", 0.105, 0.026, (CX, FY - 0.09, CZ), "coral", axis='Y', bevel=0.006)
torus("GM_WheelRim", 0.105, 0.013, (CX, FY - 0.09, CZ), "brass", axis='Y')
ring_of(6, lambda x, y, z, i: rivet((CX + x, FY - 0.104, CZ + z), 0.006, "brassL"), 0.072, 0, axis='Y')
sphere("GM_WheelHub", 0.032, (CX, FY - 0.105, CZ), "brass", seg=24, rings=12)
cyl("GM_WheelKnob", 0.017, 0.075, (CX + 0.068, FY - 0.14, CZ), "brass", axis='Y', bevel=0.003)
sphere("GM_WheelKnobBall", 0.026, (CX + 0.068, FY - 0.18, CZ), "coral", seg=24, rings=12)

# ---- 投币口 + 退币口 + 钥匙孔 + 喇叭网 ----
rbox("GM_CoinPlate", (0.14, 0.022, 0.20), (-0.345, FY - 0.008, 0.46), "brass", radius=0.025, axis='Y', bevel=0.004)
box("GM_CoinSlot", (0.014, 0.012, 0.075), (-0.345, FY - 0.02, 0.485), "navy", bevel=0.002)
rbox("GM_CoinSlotLip", (0.04, 0.008, 0.095), (-0.345, FY - 0.019, 0.485), "brassL", radius=0.008, axis='Y', bevel=0.002)
cyl("GM_CoinButton", 0.022, 0.02, (-0.345, FY - 0.022, 0.405), "coral", axis='Y', bevel=0.004)
torus("GM_CoinButtonRing", 0.024, 0.005, (-0.345, FY - 0.022, 0.405), "brassL", axis='Y', seg=24, rseg=8)
rbox("GM_CoinReturn", (0.11, 0.05, 0.06), (-0.345, FY - 0.022, 0.315), "brass", radius=0.012, axis='Y', bevel=0.004)
box("GM_CoinReturnMouth", (0.075, 0.02, 0.03), (-0.345, FY - 0.044, 0.312), "navy", bevel=0.002)
cyl("GM_KeyLock", 0.016, 0.014, (-0.345, FY - 0.006, 0.585), "brassL", axis='Y', seg=18, bevel=0.002)
box("GM_KeySlot", (0.004, 0.006, 0.016), (-0.345, FY - 0.014, 0.585), "navy", bevel=0.0)
for r_ in range(3):
    for c_ in range(6):
        cyl("GM_Grille_%d_%d" % (r_, c_), 0.0075, 0.006,
            (0.245 + c_ * 0.040, FY - 0.004, 0.285 + r_ * 0.034), "navy", axis='Y', seg=12, bevel=0.0)
rbox("GM_GrillePlate", (0.30, 0.010, 0.14), (0.345, FY - 0.002, 0.319), "brass", radius=0.02, axis='Y', bevel=0.003)

# ---- 球罩（又大又满：R = 0.80，比机身宽，像参考成品那样"球罩比机身大"）----
DOME_R = 0.80
DOME_FLOOR = 1.03                     # 球罩底面（也是物理的托盘面）
DOME_DROP = 0.50                      # 底面在球心下方多少 → 底口半径 sqrt(0.8²-0.5²)=0.616
DOME_C = (0, 0, DOME_FLOOR + DOME_DROP)
DOME_TOP = DOME_C[2] + DOME_R         # 2.33
bm = bmesh.new()
bmesh.ops.create_uvsphere(bm, u_segments=96, v_segments=48, radius=DOME_R)
bmesh.ops.delete(bm, geom=[v for v in bm.verts if v.co.z < (DOME_FLOOR - 0.01 - DOME_C[2])], context='VERTS')
_add("GM_Dome", _mesh("GM_Dome", bm), "glass", DOME_C, wn=False)
# 底座圈：球罩比机身宽，用一圈外扩的黄铜圆台把它托住
lathe("GM_Collar", [(0.52, 1.015), (0.66, 1.015), (0.705, 1.045), (0.705, 1.085), (0.68, 1.108), (0.635, 1.098)],
      (0, 0, 0), "brass", seg=96, bevel=0.003)
torus("GM_CollarBead", 0.708, 0.012, (0, 0, 1.065), "brassL", seg=96, rseg=10)
disc("GM_DomeFloor", 0.635, (0, 0, DOME_FLOOR - 0.006), "cream")
ring_of(12, lambda x, y, z, i: (rbox("GM_CollarClamp_%d" % i, (0.06, 0.034, 0.05), (x * 1.02, y * 1.02, 1.062),
                                         "brassL", radius=0.009, bevel=0.003, rot=(0, 0, math.atan2(y, x))),
                              bolt((x * 1.058, y * 1.058, 1.062), 0.008, 0.012, axis='Z')),
        0.705, 0, start=rad(15))
# 搅拌桨：上下两层横臂（参考成品就是两层），物理上对应四片从底面到上层的竖直桨叶
MIX_Z0, MIX_Z1 = 1.30, 1.78
MIX_ROUT = 0.385
cyl("GM_MixerShaft", 0.016, 1.19, (0, 0, 1.655), "brass", bevel=0.0)
cyl("GM_MixerHub", 0.055, 0.07, (0, 0, MIX_Z0), "brass", bevel=0.006)
cyl("GM_MixerHub2", 0.055, 0.07, (0, 0, MIX_Z1), "brass", bevel=0.006)
for tier, (mz, tag, off) in enumerate(((MIX_Z0, "", 0), (MIX_Z1, "2", 45))):
    for k in range(4):
        a = rad(90 * k + off)
        box("GM_MixerPaddle%s_%d" % (tag, k + 1), (0.33, 0.02, 0.075),
            (0.215 * math.cos(a), 0.215 * math.sin(a), mz), "brass", bevel=0.005, rot=(0, 0, a))
        sphere("GM_MixerTip%s_%d" % (tag, k + 1), 0.02,
               (MIX_ROUT * math.cos(a), MIX_ROUT * math.sin(a), mz), "brassL", seg=14, rings=8)
cyl("GM_MixerTop", 0.05, 0.05, (0, 0, DOME_TOP - 0.10), "brass", bevel=0.006)

# ---- 顶部铜冠 + 招牌（跟着球罩顶走；招牌也放大一档）----
CZ0 = DOME_TOP - 1.98              # 旧版球罩顶是 1.98，整体上移这么多
lathe("GM_Crown", [(0.306, 1.885 + CZ0), (0.322, 1.90 + CZ0), (0.322, 1.945 + CZ0), (0.285, 1.985 + CZ0),
                   (0.206, 2.02 + CZ0), (0.112, 2.045 + CZ0), (0.0, 2.052 + CZ0)], (0, 0, 0), "brass", seg=96, bevel=0.003)
torus("GM_CrownRing", 0.328, 0.014, (0, 0, 1.922 + CZ0), "brassL", seg=96, rseg=10)
ring_of(16, lambda x, y, z, i: rivet((x, y, 1.955 + CZ0), 0.008, "brassL"), 0.32, 0)
sphere("GM_CrownFinial", 0.036, (0, 0, 2.075 + CZ0), "brassL", seg=20, rings=10)
cyl("GM_CrownFinialNeck", 0.014, 0.03, (0, 0, 2.055 + CZ0), "brass", seg=14, bevel=0.0)
for sx, tag in ((-0.19, 'L'), (0.19, 'R')):
    cyl("GM_SignPost_%s" % tag, 0.013, 0.38, (sx, -0.02, 2.085 + CZ0), "brass", bevel=0.0)
    cyl("GM_SignPostFoot_%s" % tag, 0.026, 0.02, (sx, -0.02, 1.90 + CZ0), "brassL", seg=16, bevel=0.002)
    box("GM_SignBrk_%s" % tag, (0.05, 0.03, 0.03), (sx, -0.02, 2.255 + CZ0), "brassL", bevel=0.004)
SZ = 2.42 + CZ0
rbox("GM_SignRim", (1.00, 0.04, 0.40), (0, -0.02, SZ), "brass", radius=0.13, axis='Y', bevel=0.004)
rbox("GM_SignBody", (0.96, 0.05, 0.36), (0, -0.03, SZ), "coral", radius=0.115, axis='Y', bevel=0.005)
_sign_face = rbox("GM_SignFace", (0.82, 0.02, 0.22), (0, -0.058, SZ), "cream", radius=0.065, axis='Y', bevel=0.003)
uv_planar(_sign_face, 'Y')
n = 0
for i in range(7):
    for dz in (-0.15, 0.15):
        sphere("GM_Bulb_%d" % n, 0.018, (-0.40 + i * 0.1333, -0.058, SZ + dz), "bulb", seg=16, rings=8)
        cyl("GM_BulbCup_%d" % n, 0.020, 0.008, (-0.40 + i * 0.1333, -0.052, SZ + dz), "brass", axis='Y', seg=14, bevel=0.0)
        n += 1
for sx in (-0.445, 0.445):
    sphere("GM_Bulb_%d" % n, 0.018, (sx, -0.058, SZ), "bulb", seg=16, rings=8)
    cyl("GM_BulbCup_%d" % n, 0.020, 0.008, (sx, -0.052, SZ), "brass", axis='Y', seg=14, bevel=0.0)
    n += 1
rbox("GM_SignBack", (0.96, 0.02, 0.36), (0, 0.012, SZ), "brassD", radius=0.115, axis='Y', bevel=0.003)

# ================= 输送管道（管径按 BALL_R 放大到 0.135）=================
TUBE_R = 0.135
PIPE = [(1.62, 1.20, 1.04), (1.62, 1.20, 1.55), (1.62, 1.20, 2.05), (1.56, 1.16, 2.40),
        (1.36, 1.05, 2.64), (1.02, 0.84, 2.68), (0.64, 0.56, 2.52), (0.30, 0.30, 2.26)]
raw = catmull_rom(PIPE, 280)
path, pipe_len = resample(raw, 0.02)
sweep("TP_GlassTube", path, TUBE_R, "glass", seg=40)
sphere("TP_Port", 0.162, (0.30, 0.30, 2.262), "brass", seg=32, rings=16)
torus("TP_PortRing", 0.166, 0.016, (0.30, 0.30, 2.262), "brassL", seg=40, rseg=10)
step = pipe_len / (len(path) - 1)
for i, fr in enumerate((0.015, 0.18, 0.36, 0.54, 0.72)):
    s = fr * pipe_len
    idx = min(len(path) - 2, max(1, int(round(s / step))))
    tan = (path[idx + 1] - path[idx - 1]).normalized()
    cyl_dir("TP_Flange_%d" % i, 0.150, 0.040, path[idx], tan, "brass", bevel=0.005)
    up = Vector((0, 0, 1)) if abs(tan.z) < 0.9 else Vector((1, 0, 0))
    n1 = (up - tan * up.dot(tan)).normalized()
    n2 = tan.cross(n1)
    for k in range(6):
        a = 2 * math.pi * k / 6
        cyl_dir("TP_FlangeBolt_%d_%d" % (i, k), 0.009, 0.056,
                path[idx] + (n1 * math.cos(a) + n2 * math.sin(a)) * 0.158, tan, "brassL", seg=10, bevel=0.0)
cyl("TP_Post", 0.02, 1.70, (1.62, 1.47, 0.85), "brass", bevel=0.0)
cyl("TP_PostFoot", 0.07, 0.025, (1.62, 1.47, 0.0125), "brass", bevel=0.005)
ring_of(4, lambda x, y, z, i: bolt((1.62 + x, 1.47 + y, 0.028), 0.008, 0.01, axis='Z'), 0.05, 0, start=rad(45))
torus("TP_Clamp", 0.150, 0.013, (1.62, 1.20, 1.60), "brass")
box("TP_ClampArm", (0.03, 0.24, 0.03), (1.62, 1.36, 1.60), "brass", bevel=0.005)
torus("TP_Clamp2", 0.150, 0.013, (1.62, 1.20, 1.20), "brass")
box("TP_ClampArm2", (0.03, 0.24, 0.03), (1.62, 1.36, 1.20), "brass", bevel=0.005)
cyl_dir("TP_Brace", 0.012, 0.42, (1.62, 1.38, 1.40), (0, 0.35, 0.33), "brassD", seg=12, bevel=0.0)
# 立柱上的手轮
torus("TP_Valve", 0.06, 0.010, (1.62, 1.44, 0.95), "brassL", axis='Y', seg=32, rseg=10)
for k in range(4):
    a = rad(45 + 90 * k)
    box("TP_ValveSpoke_%d" % k, (0.12, 0.008, 0.012), (1.62, 1.44, 0.95), "brassL", bevel=0.002, rot=(0, a, 0))
cyl("TP_ValveHub", 0.02, 0.05, (1.62, 1.455, 0.95), "brass", axis='Y', seg=16, bevel=0.003)

# ================= 传送带 =================
BELT_X0, BELT_X1 = -6.6, 1.42
BELT_Y = 1.20
BELT_TOP = 0.62
L = BELT_X1 - BELT_X0
XC = (BELT_X0 + BELT_X1) / 2
box("CV_Belt", (L, 0.36, 0.06), (XC, BELT_Y, BELT_TOP - 0.03), "rubber", bevel=0.008)
box("CV_RailB", (L, 0.02, 0.07), (XC, BELT_Y + 0.19, BELT_TOP - 0.02), "brass", bevel=0.005)
box("CV_RailF", (L, 0.014, 0.034), (XC, BELT_Y - 0.187, BELT_TOP - 0.012), "brass", bevel=0.004)
x, i = BELT_X0 + 0.2, 0
while x < BELT_X1 - 0.1:
    bolt((x, BELT_Y - 0.196, BELT_TOP - 0.012), 0.007, 0.008)
    bolt((x, BELT_Y + 0.202, BELT_TOP - 0.02), 0.007, 0.008)
    x += 0.35
    i += 1
for k, xr in enumerate((BELT_X0, BELT_X1)):
    cyl("CV_Roller_%d" % k, 0.055, 0.38, (xr, BELT_Y, BELT_TOP - 0.055), "steel", axis='Y', seg=28, bevel=0.004)
    cyl("CV_RollerCap_%d" % k, 0.028, 0.40, (xr, BELT_Y, BELT_TOP - 0.055), "brassL", axis='Y', seg=16, bevel=0.0)
x, i = BELT_X0 + 0.4, 0
while x < BELT_X1 - 0.2:
    box("CV_BeltStay_%d" % i, (0.04, 0.38, 0.028), (x, BELT_Y, 0.556), "steel", bevel=0.004)
    x += 0.7
    i += 1
COUNTER_MAT = "wood" if SHOW_SHOP else "spMetal"
PANEL_MAT = "woodD" if SHOW_SHOP else "spDark"
rbox("CV_Counter", (L, 0.44, 0.47), (XC, BELT_Y, 0.295), COUNTER_MAT, radius=0.03, bevel=0.010)
box("CV_CounterPlinth", (L, 0.38, 0.07), (XC, BELT_Y, 0.035), "steel", bevel=0.004)
box("CV_CounterTop", (L, 0.46, 0.03), (XC, BELT_Y, 0.545), "brass", bevel=0.006)
x, i = -6.2, 0
while x < 1.3:
    box("CV_Pilaster_%d" % i, (0.05, 0.012, 0.43), (x, BELT_Y - 0.224, 0.295), "brassD", bevel=0.004)
    rivet((x, BELT_Y - 0.231, 0.50), 0.007, "brassL")
    rivet((x, BELT_Y - 0.231, 0.09), 0.007, "brassL")
    i += 1
    x += 1.4
# 壁柱之间的凹面板 + 标签座
x, i = -5.5, 0
while x < 1.2:
    w = 1.22
    rbox("CV_BayPanel_%d" % i, (w, 0.010, 0.33), (x, BELT_Y - 0.2215, 0.295), PANEL_MAT, radius=0.02, axis='Y', bevel=0.003)
    box("CV_BayTag_%d" % i, (0.13, 0.008, 0.034), (x, BELT_Y - 0.228, 0.42), "brass", bevel=0.002)
    box("CV_BayTagIn_%d" % i, (0.10, 0.004, 0.020), (x, BELT_Y - 0.233, 0.42), "paper", bevel=0.0)
    for sx in (-1, 1):
        rivet((x + sx * (w / 2 - 0.03), BELT_Y - 0.228, 0.16), 0.006, "brassL")
        rivet((x + sx * (w / 2 - 0.03), BELT_Y - 0.228, 0.43), 0.006, "brassL")
    i += 1
    x += 1.4

# 控制盒 + 电缆（机器和提升塔之间那段柜台正面）
rbox("CV_CtrlBox", (0.22, 0.07, 0.15), (0.95, BELT_Y - 0.255, 0.36), "teal", radius=0.016, axis='Y', bevel=0.004)
for k, m in enumerate(("coral", "mustard", "mint")):
    cyl("CV_CtrlBtn_%d" % k, 0.015, 0.018, (0.885 + k * 0.065, BELT_Y - 0.293, 0.385), m, axis='Y', seg=14, bevel=0.003)
    torus("CV_CtrlBtnRing_%d" % k, 0.017, 0.004, (0.885 + k * 0.065, BELT_Y - 0.290, 0.385), "brassL", axis='Y', seg=20, rseg=8)
box("CV_CtrlPlate", (0.15, 0.006, 0.032), (0.95, BELT_Y - 0.292, 0.325), "brass", bevel=0.002)
for sx in (-1, 1):
    screw((0.95 + sx * 0.095, BELT_Y - 0.292, 0.36), 0.006, 0.006)
cable = catmull_rom([(0.95, BELT_Y - 0.26, 0.29), (1.02, BELT_Y - 0.28, 0.19), (1.20, BELT_Y - 0.26, 0.13),
                     (1.36, BELT_Y - 0.20, 0.16), (1.44, BELT_Y - 0.14, 0.22)], 60)
sweep("CV_Cable", cable, 0.011, "rubber", seg=10)

# 提升机壳
HX, HY = 1.63, 1.20
cyl("CV_Tower", 0.235, 1.02, (HX, HY, 0.51), "coral", seg=64, bevel=0.010)
cyl("CV_TowerKick", 0.252, 0.06, (HX, HY, 0.03), "brass", seg=64, bevel=0.006)
cyl("CV_TowerBase", 0.30, 0.02, (HX, HY, 0.01), "steel", seg=48, bevel=0.004)
ring_of(8, lambda x, y, z, i: bolt((HX + x, HY + y, 0.024), 0.011, 0.012, axis='Z'), 0.275, 0, start=rad(22.5))
cyl("CV_TowerBand", 0.246, 0.03, (HX, HY, 0.55), "brass", seg=64, bevel=0.005)
cyl("CV_TowerBand2", 0.246, 0.022, (HX, HY, 0.22), "brassD", seg=64, bevel=0.004)
cyl("CV_TowerCap", 0.252, 0.035, (HX, HY, 1.005), "brass", seg=64, bevel=0.006)
cyl("CV_TowerFlange", 0.128, 0.06, (1.62, 1.20, 1.04), "brass", seg=48, bevel=0.006)
ring_of(8, lambda x, y, z, i: bolt((1.62 + x, 1.20 + y, 1.072), 0.008, 0.012, axis='Z'), 0.112, 0, start=rad(22.5))
torus("CV_Porthole", 0.075, 0.014, (HX, HY - 0.236, 0.80), "brass", axis='Y')
cyl("CV_PortholeGlass", 0.068, 0.012, (HX, HY - 0.232, 0.80), "screen", axis='Y', bevel=0.0)
# 进料口按 BALL_R 放大（球心在 0.725，直径 0.21）
box("CV_TowerMouthFrame", (0.035, 0.38, 0.30), (HX - 0.2075, HY, 0.725), "brass", bevel=0.006)
box("CV_TowerMouth", (0.02, 0.34, 0.26), (HX - 0.235, HY, 0.725), "navy", bevel=0.004)
for k in range(5):
    box("CV_TowerFlap_%d" % k, (0.006, 0.055, 0.19), (HX - 0.246, HY - 0.12 + k * 0.06, 0.745), "rubber", bevel=0.002)
for k in range(8):
    a = rad(22.5 + 45 * k)
    sphere("CV_TowerRivet_%d" % k, 0.010, (HX + 0.238 * math.cos(a), HY + 0.238 * math.sin(a), 0.93),
           "brass", seg=16, rings=8)
# 检修门 + 压力表 + 铭牌（都在正面）
rbox("CV_Hatch", (0.15, 0.012, 0.17), (HX - 0.12, HY - 0.207, 0.34), "coral", radius=0.02, axis='Y', bevel=0.003)
rbox("CV_HatchRim", (0.17, 0.008, 0.19), (HX - 0.12, HY - 0.203, 0.34), "brass", radius=0.024, axis='Y', bevel=0.002)
for sz in (-1, 1):
    cyl("CV_HatchHinge_%d" % sz, 0.008, 0.04, (HX - 0.20, HY - 0.205, 0.34 + sz * 0.05), "brassL", seg=10, bevel=0.0)
sphere("CV_HatchKnob", 0.012, (HX - 0.06, HY - 0.215, 0.34), "brassL", seg=14, rings=8)
cyl("CV_Gauge", 0.055, 0.03, (HX + 0.12, HY - 0.215, 0.40), "brass", axis='Y', seg=32, bevel=0.004)
cyl("CV_GaugeFace", 0.046, 0.006, (HX + 0.12, HY - 0.232, 0.40), "paper", axis='Y', seg=32, bevel=0.0)
box("CV_GaugeNeedle", (0.005, 0.004, 0.036), (HX + 0.128, HY - 0.236, 0.408), "red", bevel=0.0, rot=(0, rad(35), 0))
rbox("CV_NamePlate", (0.17, 0.008, 0.05), (HX + 0.02, HY - 0.238, 0.64), "brass", radius=0.01, axis='Y', bevel=0.002)
for k in range(4):
    box("CV_NameBar_%d" % k, (0.028, 0.004, 0.016), (HX - 0.03 + k * 0.034, HY - 0.243, 0.64), "brassL", bevel=0.001)

# ================= 环境 =================
plane("EN_Floor", 22, 14, (0, 0.5, 0), "floor")
disc("EN_Rug", 1.30, (0, -0.2, 0.004), "rug")
torus("EN_RugEdge", 1.30, 0.012, (0, -0.2, 0.006), "brass", seg=96, rseg=8)

# ---- 墙：中间留出橱窗洞口 ----
WX, WZ0, WZ1 = 1.75, 1.25, 3.05          # 橱窗半宽 / 下沿 / 上沿
WALL_Y, WALL_T = 2.70, 0.12
box("EN_Wall_L", (11 - WX, WALL_T, 6), (-(11 + WX) / 2, WALL_Y + WALL_T / 2, 3.0), "wall", bevel=0.0)
box("EN_Wall_R", (11 - WX, WALL_T, 6), ((11 + WX) / 2, WALL_Y + WALL_T / 2, 3.0), "wall", bevel=0.0)
box("EN_Wall_T", (2 * WX, WALL_T, 6 - WZ1), (0, WALL_Y + WALL_T / 2, (6 + WZ1) / 2), "wall", bevel=0.0)
box("EN_Wall_B", (2 * WX, WALL_T, WZ0), (0, WALL_Y + WALL_T / 2, WZ0 / 2), "wall", bevel=0.0)
box("EN_Wainscot", (22, 0.05, 1.05), (0, 2.675, 0.525), "wains", bevel=0.0)
box("EN_ChairRail", (22, 0.09, 0.06), (0, 2.655, 1.08), "cream", bevel=0.008)
box("EN_Baseboard", (22, 0.09, 0.15), (0, 2.655, 0.075), "wood", bevel=0.008)
x, i = -8.1, 0
while x <= 8.2:
    box("EN_Batten_%d" % i, (0.06, 0.02, 0.88), (x, 2.64, 0.60), "wains", bevel=0.004)
    i += 1
    x += 0.9

# ---- 橱窗：窗框 + 窗棂 + 玻璃 + 窗外街景 ----
WH = WZ1 - WZ0
WC = (WZ0 + WZ1) / 2
for sx in (-1, 1):
    box("EN_WinJamb_%d" % sx, (0.08, 0.18, WH + 0.08), (sx * WX, WALL_Y + 0.05, WC), "winframe", bevel=0.006)
box("EN_WinHead", (2 * WX + 0.08, 0.18, 0.08), (0, WALL_Y + 0.05, WZ1), "winframe", bevel=0.006)
box("EN_WinSill", (2 * WX + 0.22, 0.26, 0.06), (0, WALL_Y - 0.04, WZ0 - 0.02), "wood", bevel=0.008)
box("EN_WinApron", (2 * WX + 0.10, 0.06, 0.10), (0, WALL_Y - 0.01, WZ0 - 0.10), "winframe", bevel=0.006)
for k, mx in enumerate((-0.875, 0.0, 0.875)):
    box("EN_WinMullV_%d" % k, (0.045, 0.10, WH), (mx, WALL_Y + 0.08, WC), "winframe", bevel=0.004)
for k, mz in enumerate((WZ0 + WH * 0.42, WZ0 + WH * 0.80)):
    box("EN_WinMullH_%d" % k, (2 * WX, 0.10, 0.045), (0, WALL_Y + 0.08, mz), "winframe", bevel=0.004)
plane("EN_WinGlass", 2 * WX, WH, (0, WALL_Y + 0.10, WC), "glass", rot=(rad(90), 0, 0))
plane("EN_Street", 5.2, 3.2, (0, WALL_Y + 1.2, 2.25), "street", rot=(rad(90), 0, 0))
# 窗外的人行道边缘，给街景一点纵深
box("EN_Sidewalk", (6.0, 0.5, 0.06), (0, WALL_Y + 0.95, 0.9), "steel", bevel=0.0)

# ---- 壁灯已取消：暖光改由吊灯提供（见 EN_Lamp_*，灯光在 JS 里按 anchors.lamps 放） ----

# ---- 吊灯 ----
LAMP_X = (-1.95, 1.95)
for k, lx in enumerate(LAMP_X):
    tag = "EN_Lamp_%d" % k
    cyl(tag + "_Cord", 0.006, 1.30, (lx, 1.20, 3.50), "black", seg=8, bevel=0.0)
    cyl(tag + "_Cap", 0.035, 0.05, (lx, 1.20, 2.845), "brass", seg=20, bevel=0.004)
    lathe(tag + "_Shade", [(0.045, 2.82), (0.20, 2.62), (0.195, 2.605), (0.04, 2.80)], (lx, 1.20, 0), "coral", seg=40, bevel=0.0)
    torus(tag + "_ShadeRim", 0.20, 0.008, (lx, 1.20, 2.61), "brassL", seg=40, rseg=8)
    sphere(tag + "_Bulb", 0.05, (lx, 1.20, 2.66), "bulbDim", seg=20, rings=10)

# ---- 货架 + 玩具 ----
def toy_blocks(tag, x, y, z, s=1.0):
    m = ["red", "mustard", "mint", "sky", "pink"]
    k = 0
    for row, n in enumerate((3, 2, 1)):
        for i in range(n):
            b = 0.075 * s
            cx = x + (i - (n - 1) / 2) * (b + 0.004)
            rbox("EN_Item_%s_Blk%d" % (tag, k), (b, b, b), (cx, y, z + b / 2 + row * b),
                 m[(k * 2 + row) % 5], radius=0.008 * s, bevel=0.003)
            k += 1


def toy_robot(tag, x, y, z, s=1.0):
    w = 0.11 * s
    box("EN_Item_%s_RbBody" % tag, (w, w * 0.7, 0.13 * s), (x, y, z + 0.10 * s), "sky", bevel=0.006)
    box("EN_Item_%s_RbHead" % tag, (w * 0.8, w * 0.65, 0.08 * s), (x, y, z + 0.21 * s), "sky", bevel=0.006)
    box("EN_Item_%s_RbChest" % tag, (w * 0.5, 0.006, 0.04 * s), (x, y - w * 0.36, z + 0.11 * s), "mustard", bevel=0.002)
    for sx in (-1, 1):
        box("EN_Item_%s_RbArm%d" % (tag, sx), (0.025 * s, 0.03 * s, 0.10 * s),
            (x + sx * (w / 2 + 0.014 * s), y, z + 0.11 * s), "red", bevel=0.004)
        box("EN_Item_%s_RbLeg%d" % (tag, sx), (0.035 * s, 0.04 * s, 0.05 * s),
            (x + sx * 0.03 * s, y, z + 0.025 * s), "steel", bevel=0.004)
        sphere("EN_Item_%s_RbEye%d" % (tag, sx), 0.012 * s, (x + sx * 0.022 * s, y - w * 0.33, z + 0.215 * s),
               "mustard", seg=12, rings=6)
    cyl("EN_Item_%s_RbAnt" % tag, 0.004 * s, 0.04 * s, (x, y, z + 0.27 * s), "steel", seg=8, bevel=0.0)
    sphere("EN_Item_%s_RbAntBall" % tag, 0.012 * s, (x, y, z + 0.295 * s), "red", seg=12, rings=6)


def toy_bear(tag, x, y, z, s=1.0):
    r = 0.075 * s
    ellipsoid("EN_Item_%s_BearBody" % tag, (r, r * 0.9, r * 1.1), (x, y, z + r * 1.05), "woodL")
    sphere("EN_Item_%s_BearHead" % tag, r * 0.72, (x, y, z + r * 2.45), "woodL", seg=20, rings=10)
    ellipsoid("EN_Item_%s_BearSnout" % tag, (r * 0.3, r * 0.22, r * 0.22), (x, y - r * 0.62, z + r * 2.3), "cream", seg=14, rings=8)
    sphere("EN_Item_%s_BearNose" % tag, r * 0.09, (x, y - r * 0.8, z + r * 2.36), "black", seg=10, rings=6)
    torus("EN_Item_%s_BearBow" % tag, r * 0.42, r * 0.09, (x, y - r * 0.05, z + r * 1.85), "red", seg=20, rseg=8)
    for sx in (-1, 1):
        sphere("EN_Item_%s_BearEar%d" % (tag, sx), r * 0.26, (x + sx * r * 0.5, y, z + r * 3.0), "woodL", seg=12, rings=6)
        ellipsoid("EN_Item_%s_BearArm%d" % (tag, sx), (r * 0.3, r * 0.3, r * 0.5),
                  (x + sx * r * 0.85, y - r * 0.2, z + r * 1.35), "woodL", seg=14, rings=8)
        ellipsoid("EN_Item_%s_BearLeg%d" % (tag, sx), (r * 0.36, r * 0.45, r * 0.32),
                  (x + sx * r * 0.5, y - r * 0.35, z + r * 0.3), "woodL", seg=14, rings=8)
        sphere("EN_Item_%s_BearEye%d" % (tag, sx), r * 0.09, (x + sx * r * 0.26, y - r * 0.66, z + r * 2.55),
               "black", seg=10, rings=6)


def toy_rocket(tag, x, y, z, s=1.0):
    h = 0.30 * s
    lathe("EN_Item_%s_RkBody" % tag,
          [(0.0, z), (0.045 * s, z + 0.02 * s), (0.055 * s, z + h * 0.45), (0.045 * s, z + h * 0.75), (0.0, z + h)],
          (x, y, 0), "white", seg=24, bevel=0.0)
    cyl("EN_Item_%s_RkBand" % tag, 0.056 * s, 0.02 * s, (x, y, z + h * 0.28), "red", seg=24, bevel=0.0)
    cyl("EN_Item_%s_RkWindow" % tag, 0.02 * s, 0.01, (x, y - 0.052 * s, z + h * 0.5), "sky", axis='Y', seg=16, bevel=0.0)
    torus("EN_Item_%s_RkWinRing" % tag, 0.022 * s, 0.004 * s, (x, y - 0.054 * s, z + h * 0.5), "red", axis='Y', seg=20, rseg=8)
    for k in range(3):
        a = rad(90 + 120 * k)
        box("EN_Item_%s_RkFin%d" % (tag, k), (0.008 * s, 0.06 * s, 0.09 * s),
            (x + 0.06 * s * math.cos(a), y + 0.06 * s * math.sin(a), z + 0.06 * s), "red", bevel=0.002,
            rot=(0, 0, a + rad(90)))


def toy_rings(tag, x, y, z, s=1.0):
    cyl("EN_Item_%s_RgBase" % tag, 0.09 * s, 0.02 * s, (x, y, z + 0.01 * s), "woodL", seg=24, bevel=0.003)
    cyl("EN_Item_%s_RgPeg" % tag, 0.012 * s, 0.26 * s, (x, y, z + 0.13 * s), "woodL", seg=12, bevel=0.0)
    for k, m in enumerate(("red", "mustard", "mint", "sky")):
        torus("EN_Item_%s_Rg%d" % (tag, k), (0.075 - k * 0.014) * s, 0.022 * s,
              (x, y, z + (0.045 + k * 0.045) * s), m, seg=28, rseg=10)


def toy_duck(tag, x, y, z, s=1.0):
    r = 0.07 * s
    ellipsoid("EN_Item_%s_DkBody" % tag, (r * 1.15, r, r * 0.85), (x, y, z + r * 0.8), "mustard")
    sphere("EN_Item_%s_DkHead" % tag, r * 0.6, (x + r * 0.6, y, z + r * 1.6), "mustard", seg=18, rings=10)
    cyl("EN_Item_%s_DkBeak" % tag, r * 0.22, r * 0.4, (x + r * 1.15, y, z + r * 1.55), "red", axis='X',
        seg=12, bevel=0.0, r2=r * 0.05)
    for sy in (-1, 1):
        sphere("EN_Item_%s_DkEye%d" % (tag, sy), r * 0.09, (x + r * 0.95, y + sy * r * 0.35, z + r * 1.75),
               "black", seg=10, rings=6)


def toy_train(tag, x, y, z, s=1.0):
    box("EN_Item_%s_TrBase" % tag, (0.24 * s, 0.09 * s, 0.025 * s), (x, y, z + 0.045 * s), "steel", bevel=0.004)
    cyl("EN_Item_%s_TrBoiler" % tag, 0.04 * s, 0.13 * s, (x - 0.04 * s, y, z + 0.10 * s), "red", axis='X', seg=20, bevel=0.004)
    box("EN_Item_%s_TrCab" % tag, (0.085 * s, 0.085 * s, 0.11 * s), (x + 0.075 * s, y, z + 0.115 * s), "mint", bevel=0.006)
    box("EN_Item_%s_TrRoof" % tag, (0.10 * s, 0.10 * s, 0.015 * s), (x + 0.075 * s, y, z + 0.178 * s), "mustard", bevel=0.004)
    cyl("EN_Item_%s_TrChim" % tag, 0.016 * s, 0.05 * s, (x - 0.075 * s, y, z + 0.16 * s), "black", seg=14, bevel=0.0)
    cyl("EN_Item_%s_TrDome" % tag, 0.02 * s, 0.03 * s, (x - 0.02 * s, y, z + 0.15 * s), "brassL", seg=14, bevel=0.003)
    for sx in (-1, 1):
        for sy in (-1, 1):
            cyl("EN_Item_%s_TrWheel%d%d" % (tag, sx, sy), 0.03 * s, 0.012 * s,
                (x + sx * 0.07 * s, y + sy * 0.05 * s, z + 0.03 * s), "black", axis='Y', seg=16, bevel=0.0)
            cyl("EN_Item_%s_TrHub%d%d" % (tag, sx, sy), 0.01 * s, 0.014 * s,
                (x + sx * 0.07 * s, y + sy * 0.052 * s, z + 0.03 * s), "brassL", axis='Y', seg=10, bevel=0.0)


def toy_books(tag, x, y, z, s=1.0, n=5):
    m = ["red", "navy", "mustard", "teal", "pink", "sky"]
    cx = x - 0.10 * s
    for k in range(n):
        w = (0.022 + 0.008 * ((k * 7) % 3)) * s
        h = (0.17 + 0.03 * ((k * 5) % 3)) * s
        box("EN_Item_%s_Bk%d" % (tag, k), (w, 0.11 * s, h), (cx + w / 2, y, z + h / 2), m[k % 6], bevel=0.003)
        cx += w + 0.003
    box("EN_Item_%s_BkLean" % tag, (0.024 * s, 0.11 * s, 0.19 * s), (cx + 0.035 * s, y, z + 0.092 * s),
        "mustard", bevel=0.003, rot=(0, rad(-18), 0))


def toy_gamebox(tag, x, y, z, s=1.0):
    for k, m in enumerate(("sky", "mustard", "red")):
        zz = z + (0.0175 + k * 0.036) * s
        box("EN_Item_%s_Gb%d" % (tag, k), (0.24 * s, 0.17 * s, 0.035 * s), (x, y, zz), m, bevel=0.004)
        box("EN_Item_%s_GbBand%d" % (tag, k), (0.242 * s, 0.06 * s, 0.037 * s), (x, y - 0.055 * s, zz), "paper", bevel=0.0)


def toy_top(tag, x, y, z, s=1.0):
    lathe("EN_Item_%s_TopBody" % tag,
          [(0.0, z), (0.012 * s, z + 0.01 * s), (0.07 * s, z + 0.09 * s), (0.06 * s, z + 0.12 * s), (0.0, z + 0.14 * s)],
          (x, y, 0), "red", seg=24, bevel=0.0)
    torus("EN_Item_%s_TopBand" % tag, 0.066 * s, 0.008 * s, (x, y, z + 0.095 * s), "mustard", seg=24, rseg=8)
    cyl("EN_Item_%s_TopStem" % tag, 0.008 * s, 0.07 * s, (x, y, z + 0.17 * s), "woodL", seg=10, bevel=0.0)
    sphere("EN_Item_%s_TopKnob" % tag, 0.016 * s, (x, y, z + 0.21 * s), "mustard", seg=12, rings=6)


def toy_globe(tag, x, y, z, s=1.0):
    r = 0.075 * s
    cz = z + 0.05 * s + r
    cyl("EN_Item_%s_GlBase" % tag, 0.06 * s, 0.018 * s, (x, y, z + 0.009 * s), "woodL", seg=24, bevel=0.003)
    cyl("EN_Item_%s_GlStem" % tag, 0.008 * s, 0.05 * s, (x, y, z + 0.04 * s), "brassL", seg=10, bevel=0.0)
    sphere("EN_Item_%s_GlBall" % tag, r, (x, y, cz), "sky", seg=24, rings=12)
    torus("EN_Item_%s_GlRing" % tag, r * 1.06, 0.006 * s, (x, y, cz), "brassL", axis='Y', seg=32, rseg=8)
    for k, (dx, dy, dz) in enumerate(((-0.4, -0.8, 0.3), (0.5, -0.7, -0.2), (0.1, -0.9, -0.5))):
        ellipsoid("EN_Item_%s_GlLand%d" % (tag, k), (r * 0.34, r * 0.12, r * 0.28),
                  (x + dx * r, y + dy * r, cz + dz * r), "mint", seg=12, rings=6)


def toy_drum(tag, x, y, z, s=1.0):
    r = 0.07 * s
    cyl("EN_Item_%s_DrBody" % tag, r, 0.11 * s, (x, y, z + 0.06 * s), "red", seg=28, bevel=0.004)
    cyl("EN_Item_%s_DrHead" % tag, r * 0.96, 0.008, (x, y, z + 0.118 * s), "paper", seg=28, bevel=0.0)
    for k, zz in enumerate((0.012, 0.108)):
        torus("EN_Item_%s_DrRim%d" % (tag, k), r, 0.008 * s, (x, y, z + zz * s), "brassL", seg=28, rseg=8)
    for k in range(6):
        a = rad(60 * k)
        box("EN_Item_%s_DrLug%d" % (tag, k), (0.006 * s, 0.006 * s, 0.085 * s),
            (x + r * 1.02 * math.cos(a), y + r * 1.02 * math.sin(a), z + 0.06 * s), "brassL", bevel=0.0, rot=(0, 0, a))
    box("EN_Item_%s_DrStick1" % tag, (0.008 * s, 0.008 * s, 0.16 * s), (x - 0.02 * s, y - 0.02 * s, z + 0.135 * s),
        "woodL", bevel=0.0, rot=(0, rad(72), 0))
    box("EN_Item_%s_DrStick2" % tag, (0.008 * s, 0.008 * s, 0.16 * s), (x + 0.02 * s, y + 0.01 * s, z + 0.135 * s),
        "woodL", bevel=0.0, rot=(0, rad(-72), 0))


def toy_jack(tag, x, y, z, s=1.0):
    box("EN_Item_%s_JkBox" % tag, (0.11 * s, 0.11 * s, 0.10 * s), (x, y, z + 0.05 * s), "sky", bevel=0.006)
    box("EN_Item_%s_JkLid" % tag, (0.115 * s, 0.115 * s, 0.012 * s), (x, y - 0.05 * s, z + 0.12 * s), "red",
        bevel=0.003, rot=(rad(-70), 0, 0))
    for k in range(5):
        torus("EN_Item_%s_JkSpring%d" % (tag, k), 0.022 * s, 0.005 * s, (x, y, z + (0.105 + k * 0.022) * s),
              "steel", seg=18, rseg=6)
    sphere("EN_Item_%s_JkHead" % tag, 0.035 * s, (x, y, z + 0.24 * s), "mustard", seg=18, rings=10)
    cyl("EN_Item_%s_JkHat" % tag, 0.03 * s, 0.04 * s, (x, y, z + 0.28 * s), "red", seg=16, bevel=0.0, r2=0.012 * s)
    sphere("EN_Item_%s_JkNose" % tag, 0.011 * s, (x, y - 0.035 * s, z + 0.24 * s), "red", seg=10, rings=6)


def toy_ball(tag, x, y, z, s=1.0, m="red"):
    r = 0.07 * s
    sphere("EN_Item_%s_Ball" % tag, r, (x, y, z + r), m, seg=24, rings=12)
    torus("EN_Item_%s_BallBand" % tag, r * 0.99, 0.008 * s, (x, y, z + r), "white", axis='Y', seg=28, rseg=8)


SHELF_Y = 2.53
SHELF_Z = (1.55, 2.22)
TOYS = {
    ('L', 0): [(toy_books, -0.62, {}), (toy_bear, -0.26, {}), (toy_blocks, 0.10, {}), (toy_rings, 0.44, {}), (toy_ball, 0.72, {})],
    ('L', 1): [(toy_robot, -0.62, {}), (toy_gamebox, -0.26, {}), (toy_rocket, 0.10, {}), (toy_duck, 0.44, {}), (toy_drum, 0.72, {})],
    ('R', 0): [(toy_gamebox, -0.62, {}), (toy_top, -0.28, {}), (toy_train, 0.08, {}), (toy_globe, 0.44, {}), (toy_books, 0.72, {})],
    ('R', 1): [(toy_jack, -0.62, {}), (toy_ball, -0.28, {'m': 'sky'}), (toy_bear, 0.08, {}), (toy_robot, 0.42, {}), (toy_blocks, 0.72, {})],
}
for sx, tag in ((-3.3, 'L'), (3.3, 'R')):
    for k, sz in enumerate(SHELF_Z):
        box("EN_Shelf_%s%d" % (tag, k), (1.7, 0.30, 0.045), (sx, SHELF_Y, sz), "wood", bevel=0.008)
        box("EN_ShelfEdge_%s%d" % (tag, k), (1.7, 0.014, 0.05), (sx, SHELF_Y - 0.152, sz), "brassD", bevel=0.003)
        for bx, btag in ((-0.7, 'a'), (0.7, 'b')):
            box("EN_ShelfBrk_%s%d%s" % (tag, k, btag), (0.03, 0.24, 0.16), (sx + bx, 2.55, sz - 0.10), "brassD", bevel=0.004)
        for j, (fn, dx, kw) in enumerate(TOYS[(tag, k)]):
            fn("EN_Item_%s%d_%d" % (tag, k, j), sx + dx, SHELF_Y, sz + 0.0225, **kw)

# ---- 海报（框在货架上方，画面由 JS 贴图） ----
for sx, tag in ((-3.3, 'L'), (3.3, 'R')):
    rbox("EN_PosterFrame_%s" % tag, (1.0, 0.03, 0.64), (sx, 2.685, 2.98), "brass", radius=0.02, axis='Y', bevel=0.004)
    plane("EN_Poster_%s" % tag, 0.90, 0.54, (sx, 2.668, 2.98), "paper", rot=(rad(90), 0, 0))

# ================= 深空主场景：圆形平台 + 发光环 + 细轨道 =================
PLAT_R = 3.4
if not SHOW_SHOP:
    # 玩具店外壳（墙 / 橱窗 / 货架 / 玩具 / 吊灯 / 海报 / 地毯 / 地板）和木头柜台都不导出，
    # 只留机器本体 + 传送带轨道（参考成品也是一条伸向远处的细轨道）
    for ob in list(bpy.data.objects):
        if ob.name.startswith(("EN_", "CV_Counter", "CV_Pilaster", "CV_BayPanel", "CV_BayTag")):
            bpy.data.objects.remove(ob, do_unlink=True)
    cyl("SP_Deck", PLAT_R, 0.10, (0, 0, -0.05), "spDeck", seg=96, bevel=0.010)
    cyl("SP_DeckRim", PLAT_R + 0.12, 0.07, (0, 0, -0.065), "spMetal", seg=96, bevel=0.008)
    torus("SP_GlowRing", PLAT_R - 0.14, 0.034, (0, 0, 0.012), "glowCyan", seg=128, rseg=10)
    torus("SP_GlowRing2", 2.05, 0.020, (0, 0, 0.010), "glowGold", seg=96, rseg=8)
    ring_of(24, lambda x, y, z, i: bolt((x, y, 0.006), 0.012, 0.012, axis='Z'), PLAT_R - 0.36, 0)
    # 轨道龙骨 + 平台内的支撑柱（平台外的那段直接悬在太空里）
    box("SP_TrackSpine", (L, 0.12, 0.05), (XC, BELT_Y, 0.535), "spMetal", bevel=0.006)
    x, i = BELT_X0 + 0.4, 0
    while x < BELT_X1 - 0.2:
        if math.hypot(x, BELT_Y) < PLAT_R - 0.25:
            box("SP_TrackStrut_%d" % i, (0.05, 0.30, 0.50), (x, BELT_Y, 0.28), "spDark", bevel=0.006)
            box("SP_TrackFoot_%d" % i, (0.16, 0.40, 0.02), (x, BELT_Y, 0.012), "spMetal", bevel=0.004)
        else:
            box("SP_TrackRib_%d" % i, (0.05, 0.30, 0.05), (x, BELT_Y, 0.505), "spDark", bevel=0.006)
        i += 1
        x += 1.6
    # 轨道上的导航灯
    x, i = BELT_X0 + 0.2, 0
    while x < BELT_X1 - 0.2:
        sphere("SP_TrackLamp_%d" % i, 0.022, (x, BELT_Y + 0.205, BELT_TOP + 0.02), "glowCyan", seg=14, rings=8)
        i += 1
        x += 0.9

# ================= 锚点（three.js 坐标） =================
A["crank"] = {"pos": T((CX, FY - 0.09, CZ)), "r": 0.105}
A["screens"] = [{"pos": T((x, FY - 0.038, PANEL_Z)), "r": SCREEN_R} for x in SCREEN_X]
A["door"] = {"hinge": T((0, FY - 0.05, OUT_Z + 0.1325))}
A["tray"] = {"stop": T((0, FY - 0.26, 0.185 + BALL_R)), "top": 0.185}
A["dome"] = {"center": T(DOME_C), "r": DOME_R, "floor": DOME_FLOOR}
A["mixer"] = {"pos": T((0, 0, MIX_Z1)), "z0": MIX_Z0, "rOut": MIX_ROUT}
A["pipe"] = {"path": [T(p) for p in path], "r": TUBE_R, "ballR": 0.10, "len": round(pipe_len, 4)}
A["belt"] = {"top": BELT_TOP, "z": -BELT_Y, "x0": BELT_X0, "x1": BELT_X1, "width": 0.36}
A["housing"] = {"top": T((1.62, 1.20, 1.04))}
A["sign"] = {"pos": T((0, -0.070, SZ)), "w": 0.82, "h": 0.22}
A["ball"] = {"r": BALL_R}
if SHOW_SHOP:
    A["window"] = {"x": WX, "z0": WZ0, "z1": WZ1, "y": WALL_Y}
    A["lamps"] = [T((lx, 1.20, 2.66)) for lx in LAMP_X]
    A["posters"] = {"L": T((-3.3, 2.668, 2.98)), "R": T((3.3, 2.668, 2.98)), "w": 0.90, "h": 0.54}
    A["street"] = {"w": 5.2, "h": 3.2, "center": T((0, WALL_Y + 1.2, 2.25))}
else:
    A["platform"] = {"r": PLAT_R, "glow": PLAT_R - 0.14}
with open(OUT_ANCH, "w", encoding="utf-8") as f:
    json.dump(A, f, ensure_ascii=False)

# ================= 合并小零件（按材质，减小绘制调用） =================
NOSHADOW = re.compile(r"^(DT_|EN_Item|EN_ShelfBrk|EN_Sconce|EN_Poster|EN_Street|EN_WinGlass|EN_Lamp"
                      r"|GM_Rivet|GM_Bulb|GM_Led|GM_Indicator|GM_Grille|GM_BulbCup|GM_LedCup)")
KEEP_EXACT = {"GM_Dome", "TP_GlassTube", "GM_OutletDoor", "GM_SignFace", "EN_Floor", "EN_Rug",
              "EN_WinGlass", "EN_Street", "EN_Poster_L", "EN_Poster_R"}
KEEP_PREFIX = ("GM_Wheel", "GM_CrankAxle", "GM_Mixer", "GM_Led_", "GM_Indicator_", "GM_Bulb_")
MERGE_MAX = 0.35          # 包围盒最大边小于这个值的静态件才合并（大件保留各自的加权法线）


def merge_static():
    bpy.context.view_layer.update()
    dg = bpy.context.evaluated_depsgraph_get()
    groups = {}
    for ob in list(bpy.data.objects):
        if ob.type != 'MESH':
            continue
        nm = ob.name
        if nm in KEEP_EXACT or nm.startswith(KEEP_PREFIX):
            continue
        if max(ob.dimensions) >= MERGE_MAX:
            continue
        mats = ob.data.materials
        key = (mats[0].name if mats else "", bool(NOSHADOW.match(nm)))
        groups.setdefault(key, []).append(ob)
    merged = 0
    for (mname, shadow), objs in groups.items():
        bm = bmesh.new()
        for ob in objs:
            ev = ob.evaluated_get(dg)
            me = bpy.data.meshes.new_from_object(ev, preserve_all_data_layers=True, depsgraph=dg)
            me.transform(ob.matrix_world)
            bm.from_mesh(me)
            bpy.data.meshes.remove(me)
        bm.normal_update()
        name = "MX_%s_%s" % (mname.replace("M_", ""), "s" if shadow else "n")
        me = bpy.data.meshes.new(name)
        bm.to_mesh(me)
        bm.free()
        for p in me.polygons:
            p.use_smooth = True
        ob = bpy.data.objects.new(name, me)
        COL.objects.link(ob)
        if mname:
            me.materials.append(bpy.data.materials[mname])
        for o in objs:
            bpy.data.objects.remove(o, do_unlink=True)
        merged += 1
    return merged


before = sum(1 for o in bpy.data.objects if o.type == 'MESH')
nmerged = merge_static()
after = sum(1 for o in bpy.data.objects if o.type == 'MESH')
print("[scene] 合并前 %d 个网格 → 合并后 %d 个（合并成 %d 组）" % (before, after, nmerged))

# ================= 导出 =================
def _export():
    bpy.ops.export_scene.gltf(
        filepath=OUT_GLB, export_format='GLB', use_selection=False, export_apply=True,
        export_yup=True, export_animations=False, export_cameras=False, export_lights=False,
        export_materials='EXPORT', export_image_format='WEBP',
    )
    dg = bpy.context.evaluated_depsgraph_get()
    tris = 0
    for ob in bpy.data.objects:
        if ob.type == 'MESH':
            ev = ob.evaluated_get(dg)
            me = ev.to_mesh()
            me.calc_loop_triangles()
            tris += len(me.loop_triangles)
            ev.to_mesh_clear()
    print("[scene] 物体 %d  网格 %d  三角面 %d  文件 %.2f MB  管道长 %.2f m" % (
        len(bpy.data.objects), sum(1 for o in bpy.data.objects if o.type == 'MESH'),
        tris, os.path.getsize(OUT_GLB) / 1048576, pipe_len))
    print("[scene] anchors ->", OUT_ANCH)


# ================= 可选：摆好视角并存 .blend（GUI 模式下跑完就能直接看） =================
def _view_and_save():
    if not bpy.app.background:
        # 网页主相机的位置：three.js 的 (0, 1.72, 6.1) 对应 Blender 的 (0, -6.1, 1.72)
        cam_data = bpy.data.cameras.new("ViewCam")
        cam_data.lens_unit = 'FOV'
        cam_data.sensor_fit = 'VERTICAL'
        cam_data.angle_y = rad(32)          # 与网页相机的 32° 垂直视场一致
        cam_ob = bpy.data.objects.new("ViewCam", cam_data)
        COL.objects.link(cam_ob)
        cam_ob.location = (0, -6.1, 1.72)
        tgt = Vector((0, 0, 1.22))
        cam_ob.rotation_euler = (tgt - cam_ob.location).to_track_quat('-Z', 'Y').to_euler()
        bpy.context.scene.camera = cam_ob
        for win in bpy.context.window_manager.windows:
            for area in win.screen.areas:
                if area.type != 'VIEW_3D':
                    continue
                for space in area.spaces:
                    if space.type != 'VIEW_3D':
                        continue
                    try:
                        space.region_3d.view_perspective = 'CAMERA'
                        space.shading.type = 'MATERIAL'
                        space.overlay.show_overlays = False
                    except Exception as ex:
                        print("[scene] 视口设置跳过：", ex)

    if OUT_BLEND:
        os.makedirs(os.path.dirname(os.path.abspath(OUT_BLEND)), exist_ok=True)
        bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath(OUT_BLEND))
        print("[scene] blend ->", OUT_BLEND)


def _finish_gui():
    # GUI 启动脚本的 context 不完整（没有 active_object），要等窗口就绪再收尾
    try:
        _export()
    except Exception as ex:
        print("[scene] 导出跳过（只是看场景的话不需要 GLB）：", ex)
    try:
        _view_and_save()
    except Exception as ex:
        print("[scene] 存盘失败，1 秒后重试：", ex)
        return 1.0
    return None


if bpy.app.background:
    _export()
    _view_and_save()
else:
    bpy.app.timers.register(_finish_gui, first_interval=1.0)
