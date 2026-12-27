import * as THREE from 'three';
import { loadGLTF, loadJSON } from '../assets.js';
import { CompanionActor, prepareAsset } from './actor.js';
import { LegendaryEnergy } from './legendary-energy.js';

const v = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const clamp = THREE.MathUtils.clamp;

// ===========================================================================
// 场景常量：全部按「我们的」场景重新给值，不能照抄成品。
// 成品（reshiram-companion.js / background-companions.js）的场景大约是我们的 4 倍：
//   成品的地面 y = -0.69、机器球罩中心 y = 6.15、巡航高度 y = 29~46、默认机位高约 13.8 m。
//   我们的地面 y = -0.11、球罩中心 y = 1.53、机器相对更大、平台更小。
// ===========================================================================

// 平台（SP_Deck）半径 3.4、台面 y = 0；平台外是湿地面，地面高度 y = -0.11
export const GROUND_Y = -0.11;

// 默认机位（scene.js 的 VIEW_MAIN.pos）：pos (4.05, 3.46, 9.59) → target (0, 1.45, 0)，fov 32
const DEFAULT_CAMERA = new THREE.Vector3(4.05, 3.46, 9.59);
const CAMERA_HEIGHT = 3.46;
// 俯视约 11°、fov 32 → 画面上沿只比水平线高约 5°，tan(5.07°) ≈ 0.089。
// 所以距离 D 处能看到的最高点 y < 3.46 + 0.09·D。远处的神兽必须飞得低，否则会被画框切掉。
const FRAME_RISE = 0.09;
// 飞行段的最低高度：永远在平台台面之上
const MIN_FLY_Y = 1.2;

// 资源路径按模块自身的位置算（和 companions/index.js 一致）
const assetUrl = id => new URL('../../assets/companions/' + id + '.glb', import.meta.url).href;
const jsonUrl = id => new URL('../../assets/companions/' + id + '.json', import.meta.url).href;

// ---------------------------------------------------------------------------
// 雷希拉姆（643）的落点。a = 休息点，b = 起飞点 / 技能点。
// 巡航圈在机器左后方，中心距 6~11 m；高度被「画面上沿」压到 1.6~1.9 m
// （神兽身高 3.2 m，脚下 1.9 m 时头顶 5.1 m，正好卡在画框上沿 5.36 m 以下）。
// ---------------------------------------------------------------------------
export const RESHIRAM_LAYOUT = {
  electric: false,
  size: 3.2,
  // walk01 片段里 origin 骨头一帧前进 1.8 个 rig 单位（实测自 643.glb）
  stride: 1.8,
  a: [-6.5, -0.11, -8.5],            // 休息点
  b: [-5.0, -0.11, -7.0],            // 起飞点 / 喷焰时的站位
  outward: [[-7.4, -0.11, -8.4], [-7.2, -0.11, -7.2], [-6.0, -0.11, -6.9]],
  home: [[-6.0, -0.11, -6.9], [-7.2, -0.11, -7.2], [-7.4, -0.11, -8.4]],
  ascent: [[-5.6, 1.75, -7.7], [-6.8, 1.90, -8.5]],
  sky: [[-6.8, 1.90, -8.5], [-8.0, 1.85, -7.4], [-9.3, 1.80, -5.6], [-9.2, 1.70, -4.0], [-7.4, 1.60, -4.0]],
  descent: [[-7.4, 1.60, -4.0], [-5.6, 1.60, -5.6], [-5.3, 1.70, -6.6]],
  aim: [-8.2, -0.11, -6.0],          // 喷焰落点（地面，y = -0.11）
};

// ---------------------------------------------------------------------------
// 捷克罗姆（644）的落点，和雷希拉姆完全错开：休息点在右后方，巡航圈走右后侧。
// 身高 2.9 m，所以巡航高度可以比雷希拉姆高 0.05~0.1 m。
// ---------------------------------------------------------------------------
export const ZEKROM_LAYOUT = {
  electric: true,
  size: 2.9,
  // 644.glb 的 walk01 每帧前进 2.5 个 rig 单位
  stride: 2.5,
  a: [6.8, -0.11, -7.5],
  b: [5.2, -0.11, -6.2],
  outward: [[7.4, -0.11, -7.6], [7.0, -0.11, -6.4], [6.0, -0.11, -6.0]],
  home: [[6.0, -0.11, -6.0], [7.0, -0.11, -6.4], [7.4, -0.11, -7.6]],
  ascent: [[5.6, 1.80, -6.9], [7.0, 1.90, -7.8]],
  sky: [[7.0, 1.90, -7.8], [8.4, 1.85, -6.8], [9.0, 1.70, -4.8], [7.4, 1.60, -3.8], [5.0, 1.58, -4.2]],
  descent: [[5.0, 1.58, -4.2], [5.2, 1.65, -5.4], [5.3, 1.72, -6.0]],
  aim: [8.6, -0.11, -4.6],           // 捷克罗姆不看落点（电弧在尾巴上），但朝向仍取这个方向
};

// ---------------------------------------------------------------------------
// 画面上沿的高度上限：给定水平距离上的画框顶边高度。
// 我们的相机只比水平线高 5°，所以这条线比成品低得多 ——
// 成品的雷希拉姆能飞到 y=43，是因为成品的相机在 y≈13.8、场景又大 4 倍。
// ---------------------------------------------------------------------------
function frameTop(x, z, camPos) {
  const horizontal = Math.hypot(x - camPos.x, z - camPos.z);
  return CAMERA_HEIGHT + FRAME_RISE * horizontal;
}

// 飞行控制点压到画框顶边以下（再留一点余量），保证整只神兽（脚到头顶）都在画面里
function clampFlight(points, camPos, size) {
  return points.map(pt => {
    const ceiling = frameTop(pt[0], pt[2], camPos) - size - 0.12;
    const y = Math.min(pt[1], ceiling);
    return [pt[0], Math.max(y, MIN_FLY_Y), pt[2]];
  });
}

// ---------------------------------------------------------------------------
// 一只神兽的 21 段状态机。
// 抄自成品 reshiram-companion.js 的 ReshiramCompanion：
//   同样的 21 个 stage、同样的样条 + 切线算 yaw/pitch、同样的 bank 侧倾、
//   同样的「按 walk01 片段时长反推步速」的打滑补偿。
// 差别：所有坐标 / 时长 / 步幅都按我们的场景重新给值。
// ---------------------------------------------------------------------------
class LegendaryFlight {
  constructor(actor, layout, { startTime = 0, group, noDepth, camera, groundY = GROUND_Y } = {}) {
    this.actor = actor;
    this.layout = layout;
    this.ground = groundY;
    this.time = startTime;            // 状态机自己的时钟
    this.phaseOffset = startTime;     // 给了全局时间时，叠在它上面的错位量
    this.tangent = v();
    this.nextTangent = v();
    const camPos = camera && camera.position ? camera.position : DEFAULT_CAMERA;
    const p = xyz => v(...xyz);
    const a = p(layout.a), b = p(layout.b);
    const ascent = clampFlight(layout.ascent, camPos, layout.size);
    const sky = clampFlight(layout.sky, camPos, layout.size);
    const descent = clampFlight(layout.descent, camPos, layout.size);
    const curve = points => {
      const c = new THREE.CatmullRomCurve3(points, false, 'centripetal');
      c.arcLengthDivisions = 300; c.updateArcLengths(); return c;
    };
    const skyEnd = p(sky[sky.length - 1]);
    this.paths = {
      outward: curve([a, ...layout.outward.map(p), b]),
      home: curve([b, ...layout.home.map(p), a]),
      ascent: curve([b, ...ascent.map(p)]),
      sky: curve(sky.map(p)),
      descent: curve([skyEnd, ...descent.map(p), b]),
    };
    // 缺片段不许炸：退回到一个保守时长，并 warn 一次
    const warned = new Set();
    const duration = (key, fallback) => {
      const clip = actor.clipFor(key);
      if (!clip) {
        if (!warned.has(key)) { warned.add(key); console.warn('[legendary] ' + actor.name + ' 缺少动画片段：' + key + '，该段用 ' + fallback + 's 占位'); }
        return fallback;
      }
      return clip.duration;
    };
    // 步速：缩放后的步幅 / 片段时长。成品是 origin.getWorldScale(v()).z * 1.8 / walk01 时长，
    // 我们同样用 origin 骨头的世界缩放（= 模型的 placement 缩放），步幅按各自的 GLB 实测值。
    const origin = actor.rig.getObjectByName('origin');
    actor.root.updateMatrixWorld(true);
    const walkDuration = duration('walk01', 3.333);
    this.gaitSpeed = origin.getWorldScale(v()).z * layout.stride / walkDuration;
    const travelTime = path => path.getLength() / (this.gaitSpeed * 1.08 * .92);
    // 技能朝向：喷焰 / 放电时脸朝着地面上的落点
    this.aimYaw = Math.atan2(layout.aim[0] - b.x, layout.aim[2] - b.z);
    this.stages = [
      { key: 'walk-out', duration: travelTime(this.paths.outward), path: 'outward', walk: true, clip: 'walk01' },
      { key: 'look-around', duration: duration('defaultidle01', 4.0), clip: 'defaultidle01', once: true },
      { key: 'ready', duration: 2.2, clip: '00000_defaultwait01' },
      { key: 'take-off', duration: duration('jumpup01_start', 0.2), clip: 'jumpup01_start', once: true, fade: .12 },
      { key: 'climb', duration: 4.5, path: 'ascent', clip: 'jumpup01_loop', flying: true },
      { key: 'high-flight', duration: 13, path: 'sky', clip: '20000_defaultwait01', flying: true, fade: .8 },
      { key: 'approach', duration: duration('jumpdown01_start', 0.8), clip: 'jumpdown01_start', once: true, fade: .4 },
      { key: 'descend', duration: 8, path: 'descent', clip: 'jumpdown01_loop', flying: true },
      { key: 'touch-down', duration: duration('land02', 2.0), clip: 'land02', once: true, fade: .18 },
      { key: 'settle', duration: 2, clip: '00000_defaultwait01' },
      { key: 'skill-charge', duration: 2.2, clip: '00000_defaultwait01', aim: true },
      { key: 'skill-start', duration: duration('00460_rangeattack02_start', 1.5), clip: '00460_rangeattack02_start', once: true, fade: .25, aim: true },
      { key: 'skill-release', duration: duration('00461_rangeattack02_loop', 1.5) * 2, clip: '00461_rangeattack02_loop', fade: .12, aim: true },
      { key: 'skill-end', duration: duration('00462_rangeattack02_end', 2.0), clip: '00462_rangeattack02_end', once: true, fade: .15, aim: true },
      { key: 'daily-motion', duration: duration('defaultidle02', 4.0), clip: 'defaultidle02', once: true },
      { key: 'walk-home', duration: travelTime(this.paths.home), path: 'home', walk: true, clip: 'walk01' },
      { key: 'stretch', duration: duration('00320_refresh01', 4.0), clip: '00320_refresh01', once: true },
      { key: 'rest-start', duration: duration('00280_sleep01_start', 3.0), clip: '00280_sleep01_start', once: true },
      { key: 'rest', duration: 7, clip: '00281_sleep01_loop' },
      { key: 'wake', duration: duration('00282_sleep01_end', 3.0), clip: '00282_sleep01_end', once: true },
      { key: 'pause', duration: 3, clip: '00000_defaultwait01' },
    ];
    this.cycle = this.stages.reduce((sum, s) => sum + s.duration, 0);
    this.energy = new LegendaryEnergy(actor, { group, noDepth, electric: !!layout.electric, groundY });
    actor.root.position.copy(a);
    this.paths.outward.getTangentAt(0, this.tangent);
    actor.root.rotation.y = actor.targetYaw = Math.atan2(this.tangent.x, this.tangent.z);
    // 成品这里还写了 heightRelativeToRaikou，但只有成品的 focus.js 会读，我们的 focus 没读，不搬
    actor.root.userData.standingHeight = actor.size;
    if (startTime) { this.time -= 1e-3; this.update(1e-3); }
  }

  update(dt, time) {
    // 给了全局时间就用它（两只因此永远同步），没给就用自己的时钟累加
    if (typeof time === 'number' && Number.isFinite(time)) this.time = time + this.phaseOffset;
    else this.time += dt;
    let elapsed = this.time % this.cycle, index = 0;
    while (elapsed >= this.stages[index].duration) elapsed -= this.stages[index++].duration;
    const stage = this.stages[index], actor = this.actor, u = elapsed / stage.duration;
    let rate = 1, bank = 0;
    if (stage.path) {
      const path = this.paths[stage.path];
      const edge = stage.walk ? .08 : .16;
      // 两端做平滑加减速（成品的积分曲线）：走位不会突然起步 / 急停
      const integral = x => x < edge ? x * x / (2 * edge)
        : x > 1 - edge ? 1 - edge - (1 - x) * (1 - x) / (2 * edge) : x - edge / 2;
      const p = clamp(integral(u) / (1 - edge), 0, 1);
      path.getPointAt(p, actor.root.position);
      path.getTangentAt(p, this.tangent);
      actor.targetYaw = Math.atan2(this.tangent.x, this.tangent.z);
      if (stage.walk) {
        // 实际移动速度 / 步速 = 片段播放速率：脚不打滑
        const speed = Math.min(1, u / edge, (1 - u) / edge) / (1 - edge);
        rate = Math.max(.15, path.getLength() / stage.duration * speed / this.gaitSpeed);
      } else {
        path.getTangentAt(Math.min(1, p + .025), this.nextTangent);
        const turn = this.tangent.x * this.nextTangent.z - this.tangent.z * this.nextTangent.x;
        bank = clamp(turn * 2, -.16, .16) * Math.sin(Math.PI * u);
        rate = stage.key === 'climb' ? 1.35 : stage.key === 'high-flight' ? 1.1 : 1;
      }
    }
    if (stage.aim) actor.targetYaw = this.aimYaw;
    actor.play(stage.clip, stage.fade ?? .45, rate, !!stage.once);
    actor.root.rotation.z = THREE.MathUtils.damp(actor.root.rotation.z, bank, 4, dt);
    actor.update(dt);
    actor.root.userData.activity = stage.key;
    this.energy.update(dt, stage, elapsed);
  }
}

// ---------------------------------------------------------------------------
// 技能片段（reshiram-skill-clips.json）：643.glb 里没有 rangeattack02，
// 成品是把导出的 JSON 用 THREE.AnimationClip.parse 塞进 asset.animations 的。
// three r170 的 parse 支持 type:'vector' / 'quaternion' 和数值插值（2300 离散 / 2301 线性），
// 所以这里直接用官方解析器；解析失败只跳过这一段，不影响整只神兽。
// ---------------------------------------------------------------------------
function parseSkillClips(list) {
  const clips = [];
  for (const json of list || []) {
    try {
      const clip = THREE.AnimationClip.parse(json);
      if (clip.tracks.length) clips.push(clip);
      else console.warn('[legendary] 技能片段没有轨道，已跳过：' + json.name);
    } catch (e) {
      console.warn('[legendary] 技能片段解析失败，已跳过：' + (json?.name || '未知'), e?.message || e);
    }
  }
  return clips;
}

// ---------------------------------------------------------------------------
// 对外接口
// ---------------------------------------------------------------------------
export function installLegendaries({ group, scene, camera, noDepth } = {}) {
  const actors = [];              // [{ root, name, kind }]
  const flights = [];
  const stats = { triangles: 0, actors: 0, loadMs: 0 };
  const failed = [];
  let built = false;

  // 景深通道要跳过的加色 / 发光对象（粒子、闪电）
  const depth = noDepth || (scene && (scene.userData.dreamNoDepth ||= new Set()));

  const ready = (async () => {
    const t0 = performance.now();
    const [reshiramAsset, zekromAsset, skillJson] = await Promise.all([
      loadGLTF(assetUrl('643')).catch(e => { console.warn('[legendary] 643.glb 加载失败，雷希拉姆先不出现：', e?.message || e); failed.push('643'); return null; }),
      loadGLTF(assetUrl('644')).catch(e => { console.warn('[legendary] 644.glb 加载失败，捷克罗姆先不出现：', e?.message || e); failed.push('644'); return null; }),
      loadJSON(jsonUrl('reshiram-skill-clips')).catch(e => { console.warn('[legendary] 技能片段 JSON 读不到，雷希拉姆的技能会退化成待机：', e?.message || e); failed.push('reshiram-skill-clips'); return null; }),
    ]);

    const spawn = (asset, layout, name, kind) => {
      const prepared = prepareAsset(asset);
      const actor = new CompanionActor(asset, name, layout.size, { floating: false, first: 'defaultwait01' });
      group.add(actor.root);
      stats.triangles += prepared.triangles;
      actors.push({ root: actor.root, name, kind, actor });
      const flight = new LegendaryFlight(actor, layout, { group, noDepth: depth, camera, groundY: GROUND_Y });
      flights.push(flight);
      return flight;
    };

    // 雷希拉姆：技能片段要先塞进 asset.animations，prepareAsset 之后才会被收进 clips
    let reshiram = null;
    if (reshiramAsset) {
      if (skillJson) reshiramAsset.animations.push(...parseSkillClips(skillJson));
      reshiram = spawn(reshiramAsset, RESHIRAM_LAYOUT, '雷希拉姆 / 左侧空地与高空巡航', 'reshiram');
    }
    // 捷克罗姆：晚半个周期（成品的 startTime = reshiram.cycle * 0.5）
    if (zekromAsset) {
      const zekrom = spawn(zekromAsset, ZEKROM_LAYOUT, '捷克罗姆 / 右侧空地与高空巡航', 'zekrom');
      zekrom.phaseOffset = (reshiram?.cycle || 0) * .5;
      zekrom.time = zekrom.phaseOffset;
      zekrom.update(0);
    }

    built = true;
    stats.actors = actors.length;
    stats.loadMs = Math.round(performance.now() - t0);
    return { ok: failed.length === 0, failed, actors: actors.length, loadMs: stats.loadMs };
  })();

  // 任何失败都不许 reject：失败信息在 resolve 的值里
  const readySettled = ready.catch(e => {
    console.warn('[legendary] 初始化时出错，已跳过部分神兽：', e?.message || e);
    built = true;
    return { ok: false, failed: [...failed, 'init'], actors: actors.length, loadMs: stats.loadMs };
  });

  function update(dt, time) {
    if (!built) return;             // 资源没到之前空转
    dt = Math.min(Math.max(dt, 0), .1);
    for (const flight of flights) flight.update(dt, time);
  }

  return { ready: readySettled, update, actors, stats, flights };
}
