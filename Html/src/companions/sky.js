// ============================================================================
// 烈空坐(384)：高空巡航
// ----------------------------------------------------------------------------
// 巡航逻辑（闭合样条、突速、浮沉、bank、pitch）抄自成品
//   D:/Pokemon/web/src/wildlife-companions.js 的 SkyRayquaza
// 航线按我们的场景重排：成品的航线在 500~730 单位外，我们的相机只有 10.4 m 远。
// 尺寸按现实比例：体长 7 m（真实身高/体长）。
// ============================================================================
import * as THREE from 'three';
import { loadGLTF } from '../assets.js';
import { CompanionActor, prepareAsset } from './actor.js';

const v = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const rand = (a, b) => a + Math.random() * (b - a);

// ---------- 航线关键点 (x, y, z) ----------
// 半径 32~58 m（要求 25~60），高度 4.6~5.6 m（要求 4~10）。
//
// 「画面上沿」约束：默认机位 pos(4.05,3.46,9.59) → target(0,1.45,0)、fov 32，
// 俯视约 11°，画面上沿只比水平线高约 5° —— 距离 D 处能看见的高度上限是
//   相机高度 + tan(5°)*D ≈ 3.46 + 0.0875*D
// 再减去模型的半高和浮沉幅度（2.4 m），下面每个点都按这个上限校过：
//   点                     D(到相机)   上限   取值
//   ( 0, 4.6, -32)          41.8        4.72    4.6
//   (-24, 5.4, -44)         60.4        6.35    5.4
//   (-50, 5.6, -30)         67.0        6.93    5.6
//   (-58, 5.4,   2)         62.5        6.53    5.4
//   (-46, 5.0,  30)         54.1        5.79    5.0
//   (-18, 4.7,  50)         46.0        5.09    4.7
//   ( 14, 4.6,  54)         45.5        5.04    4.6
//   ( 44, 4.6,  34)         46.8        5.15    4.6
//   ( 58, 4.8,   6)         54.1        5.79    4.8
//   ( 48, 5.2, -26)         56.6        6.01    5.2
//
// 地平线雾环（dreamscape/atmosphere.js 的 createHorizonMist，半径 72*0.29 = 20.9 m，
// 高 46*0.29 = 13.3 m）会不会挡住它？—— 不会：雾环是 BackSide 的半透明圆柱，
// alpha = 1 - smoothstep(5, top, y/0.29)，y/0.29 < 5（即世界高度 < 1.45 m）才是不透明段；
// 烈空坐最低点在 3.5 m 以上（4.6 - 浮沉 1.13），视线穿出雾环时的高度也在 3.4 m 上下，
// 雾只剩 5~10% 的薄纱（雾环透明段 alpha = 1 - smoothstep(5, top, y/0.29)）。
// 所以航线留在雾环外面（半径 32~58 m），不用收进来。
const ROUTE = [
  v(  0, 4.6, -32),
  v(-24, 5.4, -44),
  v(-50, 5.6, -30),
  v(-58, 5.4,   2),
  v(-46, 5.0,  30),
  v(-18, 4.7,  50),
  v( 14, 4.6,  54),
  v( 44, 4.6,  34),
  v( 58, 4.8,   6),
  v( 48, 5.2, -26),
];

// 巡航速度（成品就是 14）：我们的航线周长约 345 m，一圈约 25 s
const SPEED = 14;
const SURGE_GAIN = 1.7;      // 突速倍率
const SURGE_TIME = 6;        // 突速持续秒数
const SURGE_FIRST = [18, 30]; // 第一次突速的时间
const SURGE_NEXT  = [26, 40]; // 之后每次突速的间隔

// ============================================================================
// 高空巡逻：抄自成品 wildlife-companions.js 的 SkyRayquaza
// ============================================================================
class SkyRayquaza {
  constructor(actor, camera) {
    this.actor = actor;
    this.camera = camera || null;
    this.time = rand(0, 30);
    this.route = new THREE.CatmullRomCurve3(ROUTE.map(p => p.clone()), true, 'centripetal');
    this.route.arcLengthDivisions = 600;
    this.route.updateArcLengths();
    this.length = this.route.getLength();
    this.speed = SPEED;
    this.tangent = v(); this.ahead = v(); this.point = v();
    this.bank = 0; this.pitch = 0;
    this.burst = { until: 0, next: rand(SURGE_FIRST[0], SURGE_FIRST[1]) };
    // 俯仰和侧倾挂在 pivot 上，root 只负责朝向
    this.pivot = new THREE.Group();
    actor.root.add(this.pivot);
    this.pivot.add(actor.placement);
  }

  update(dt) {
    this.time += dt;
    const t = this.time, actor = this.actor;
    // 偶尔来一阵突速，其余时间匀速滑翔
    if (t > this.burst.next) { this.burst.until = t + SURGE_TIME; this.burst.next = t + rand(SURGE_NEXT[0], SURGE_NEXT[1]); }
    const surging = t < this.burst.until;
    const speed = this.speed * (surging ? SURGE_GAIN : 1);
    this.distance = ((this.distance || rand(0, this.length)) + speed * dt) % this.length;
    const u = this.distance / this.length;
    this.route.getPointAt(u, this.point);
    this.route.getTangentAt(u, this.tangent);
    this.route.getTangentAt((u + .012) % 1, this.ahead);
    // 上下浮沉（成品的幅度按我们场景缩了）
    this.point.y += .42 * (Math.sin(t * .35) * 1.6 + Math.sin(t * .13 + 1.3) * 1.1);
    // 画面上沿约束：相机抬高一点或者转到别处时，别让模型顶出画面
    if (this.camera) {
      const d = this.point.distanceTo(this.camera.position);
      const limit = this.camera.position.y + .0875 * d - 2.4;
      if (this.point.y > limit) this.point.y = Math.max(3.6, limit);
    }
    actor.root.position.copy(this.point);
    actor.targetYaw = Math.atan2(this.tangent.x, this.tangent.z);
    const turn = this.tangent.x * this.ahead.z - this.tangent.z * this.ahead.x;
    this.bank = THREE.MathUtils.damp(this.bank, THREE.MathUtils.clamp(-turn * 9, -.55, .55), 1.5, dt);
    this.pitch = THREE.MathUtils.damp(this.pitch, -Math.cos(t * .35) * .12 - this.tangent.y * .6, 1.5, dt);
    this.pivot.rotation.set(this.pitch, 0, this.bank, 'YXZ');
    actor.play(surging ? 'run01' : 'walk01', 1.2, surging ? 1.15 : .9);
    actor.update(dt);
  }
}

// ============================================================================
// 对外接口
// ============================================================================
export function installSkyRayquaza({ group, scene, camera, noDepth } = {}) {
  const parent = group || (() => {
    const g = new THREE.Group();
    g.name = 'Sky / 高空烈空坐';
    if (scene) scene.add(g);
    return g;
  })();

  const actors = [];                       // 对外：{ root, name, kind }
  const stats = { triangles: 0, actors: 0, loadMs: 0 };
  const failed = [];
  let flyer = null;
  let built = false;

  const assetUrl = id => new URL('../../assets/companions/' + id + '.glb', import.meta.url).href;

  const ready = (async () => {
    const t0 = performance.now();
    try {
      const asset = await loadGLTF(assetUrl('384'));
      const prepared = prepareAsset(asset);
      const actor = new CompanionActor(asset, '烈空坐 / 高空巡航', 7.0, { floating: true, first: 'walk01' });
      parent.add(actor.root);
      stats.triangles += prepared.triangles;

      // 36 m 外 scene.fog 会 100% 雾化（scene.fog = Fog(color, 6, 36)），
      // 烈空坐离原点 32~58 m，必须关雾 —— 和 space.js 里行星的做法一样。
      actor.root.traverse(node => {
        if (!node.isMesh) return;
        node.castShadow = false;          // 远在天上，不投影
        node.receiveShadow = false;
        const list = Array.isArray(node.material) ? node.material : [node.material];
        for (const material of list) {
          if (!material) continue;
          material.fog = false;
          material.needsUpdate = true;   // 改 fog 要重编 shader
        }
      });
      // 景深通道跳过它：它和银河天球 / 行星一样是背景，不该参与深度判定
      if (noDepth && typeof noDepth.add === 'function') noDepth.add(actor.root);

      actors.push({ root: actor.root, name: '烈空坐 / 高空巡航', kind: 'rayquaza', actor });
      stats.actors = actors.length;
      flyer = new SkyRayquaza(actor, camera);
    } catch (e) {
      failed.push('384');
      console.warn('[sky] 384.glb 加载失败，烈空坐先不出现：', (e && e.message) || e);
    }
    built = true;
    stats.loadMs = Math.round(performance.now() - t0);
    stats.actors = actors.length;
    return { ok: failed.length === 0, failed, actors: actors.length, loadMs: stats.loadMs };
  })();

  // 任何失败都不许 reject：ready 永远 resolve
  const readySettled = ready.catch(e => {
    console.warn('[sky] 初始化时出错，已跳过烈空坐：', (e && e.message) || e);
    built = true;
    return { ok: false, failed: failed.concat('init'), actors: actors.length, loadMs: stats.loadMs };
  });

  function update(dt, time) {          // time 备用：目前用 dt 就够
    if (!built || !flyer) return;
    dt = Math.min(Math.max(dt, 0), .1);
    flyer.update(dt);
  }

  return { group: parent, ready: readySettled, update, actors, stats };
}
