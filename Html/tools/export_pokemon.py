# 批量导出宝可梦（每只只带一个待机循环动画）
# 用法：
#   blender.exe -b --factory-startup --python export_pokemon.py -- <Pokemon-s 目录> <输出目录> <名字1> <名字2> ...
#   可选第 4 个参数：逗号分隔的显式 id（和名字一一对应），不给就按顺序编 p001 / p002 ...
#   —— 闪光版要沿用普通版的编号（皮卡丘闪光 → p001-shiny），不能另起一套。
# 产物：<输出目录>/<id>.glb、<id>.png（缩略图）和 manifest.json
import bpy, sys, os, json, re

argv = sys.argv[sys.argv.index("--") + 1:]
SRC_ROOT, OUT_DIR = argv[0], argv[1]
IDS = argv[-1].split(",") if len(argv) > 3 else None
NAMES = argv[2:-1] if len(argv) > 3 else argv[2:]
os.makedirs(OUT_DIR, exist_ok=True)

# 待机动作的匹配关键字。大部分模型叫 defaultwait01_loop，
# 但巴大蝶/百变怪叫 idle、波克比叫 waitA01，所以要按优先级挨个试。
IDLE_HINTS = ("defaultwait01_loop", "idle", "waita", "wait", "loop")


def pick_idle(actions):
    for hint in IDLE_HINTS:
        for a in actions:
            if hint in a.name.lower():
                return a
    return None


def dex_of(arm):
    """骨架名一般以图鉴号开头：012_Butterfree / 025_Pikachu / 493_Arceus；
    少数带 pm0175_00 这种，退回 pmXXXX 再取一次。"""
    m = re.match(r"^(\d{3})", arm.name)
    if m:
        return int(m.group(1))
    m = re.search(r"pm(\d{4})", arm.name)
    return int(m.group(1)) if m else 0


manifest = []

for idx, name in enumerate(NAMES, start=1):
    pid = IDS[idx - 1] if IDS else "p%03d" % idx
    blend = os.path.join(SRC_ROOT, name, name + ".blend")
    if not os.path.isfile(blend):
        print("[pokemon] 跳过 %s：找不到 %s" % (name, blend))
        continue

    bpy.ops.wm.open_mainfile(filepath=blend)

    # 1) 找骨架和待机动作
    arm = next((o for o in bpy.data.objects if o.type == 'ARMATURE'), None)
    wait = pick_idle(list(bpy.data.actions)) if arm else None
    if arm is None or wait is None:
        print("[pokemon] 跳过 %s：没有骨架或待机动作" % name)
        continue

    # 2) 只保留待机动作：设成当前动作、清空 NLA、删掉其他动作
    if arm.animation_data is None:
        arm.animation_data_create()
    for t in list(arm.animation_data.nla_tracks):
        arm.animation_data.nla_tracks.remove(t)
    arm.animation_data.action = wait
    for a in list(bpy.data.actions):
        if a is not wait:
            bpy.data.actions.remove(a)

    # 3) 贴图按用途降分辨率（导出时转 WebP）
    for img in bpy.data.images:
        w, h = img.size[0], img.size[1]
        if w == 0 or h == 0:
            continue
        low = img.name.lower()
        if "roughness" in low:
            target = 256
        elif "nrm" in low or "normal" in low:
            target = 512
        else:
            target = 512
        if max(w, h) > target:
            k = target / max(w, h)
            img.scale(max(1, int(w * k)), max(1, int(h * k)))

    # 4) 导出
    out = os.path.join(OUT_DIR, pid + ".glb")
    bpy.ops.export_scene.gltf(
        filepath=out,
        export_format='GLB',
        use_selection=False,
        export_apply=False,
        export_yup=True,
        export_animations=True,
        export_animation_mode='ACTIONS',
        export_force_sampling=True,
        export_frame_range=False,
        export_optimize_animation_size=True,
        export_skins=True,
        export_def_bones=False,
        export_materials='EXPORT',
        export_image_format='WEBP',
        export_image_quality=80,
    )

    # 5) 缩略图：把自带的「待机预览.png」缩到 320×320 存成 <id>.png（卡牌墙用）
    thumb = ""
    preview = os.path.join(SRC_ROOT, name, name + "-待机预览.png")
    if os.path.isfile(preview):
        try:
            im = bpy.data.images.load(preview)
            im.scale(320, 320)
            thumb = pid + ".png"
            im.filepath_raw = os.path.join(OUT_DIR, thumb)
            im.file_format = 'PNG'
            im.save()
        except Exception as e:
            print("[pokemon] %s 缩略图失败：%s" % (name, e))
            thumb = ""

    # 6) 统计
    tris = 0
    for ob in bpy.data.objects:
        if ob.type == 'MESH':
            ob.data.calc_loop_triangles()
            tris += len(ob.data.loop_triangles)
    dex = dex_of(arm)
    try:
        dur = round(wait.frame_range[1] / 24.0, 3)
    except Exception:
        dur = 0
    size = os.path.getsize(out)
    manifest.append({
        "id": pid, "name": name, "dex": dex, "file": pid + ".glb",
        "thumb": thumb,
        "anim": wait.name, "duration": dur, "tris": tris, "bytes": size,
        "bones": len(arm.data.bones),
    })
    print("[pokemon] %s %-8s dex=%03d tris=%d bones=%d anim=%.2fs  %.2f MB  缩略图=%s" % (
        pid, name, dex, tris, len(arm.data.bones), dur, size / 1048576, thumb or "无"))

with open(os.path.join(OUT_DIR, "manifest.json"), "w", encoding="utf-8") as f:
    json.dump(manifest, f, ensure_ascii=False, indent=1)
print("[pokemon] 完成 %d 只，合计 %.2f MB" % (
    len(manifest), sum(x["bytes"] for x in manifest) / 1048576))
