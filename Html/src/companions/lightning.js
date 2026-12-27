import * as THREE from 'three';
// 粗描边闪电（实例化四边形，稳定线宽）已经由同目录的 legendary-energy.js 导出，直接复用，不重复抄一遍。
// 抄自成品 lightning-strokes.js / raikou-lightning.js 的那一套都在本文件里。
import { createLightningStrokes } from './legendary-energy.js';

const v = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const TAU = Math.PI * 2;
const clamp = THREE.MathUtils.clamp;
// 成品 raikou-companion.js 里的 smoothstep 包装
const smooth = t => t * t * (3 - 2 * t);
const hash = n => { const s = Math.sin(n * 127.1) * 43758.5453; return s - Math.floor(s); };

// 平台台面高度：SP_Deck 顶面 y = 0，抬 6 mm 防 z-fighting（和 companions/index.js 里的 0.006 一致）
const DECK_Y = .006;
// 平台圆盘半径 3.4（外沿 SP_DeckRim 3.52）：落雷的落点必须夹在里面，不能落到平台外的湿地面上
const DECK_RADIUS = 3.2;

// ===========================================================================
// 雷公的落点 / 路线
//
// 全部按「我们的」场景重新给值，不能照抄成品（成品场景约是我们的 4 倍）。
// 场景实测（2026-12，shop_v3.glb）：
//   SP_Deck   半径 3.4，台面 y = 0
//   CV_Belt   x -6.6~1.42, z -1.38~-1.02  ← 输送带把平台后半边切断了，不能横穿
//   CV_Tower  x 1.33~1.93, z -1.5~-0.9，高 1.02
//   GM_*      |x| ≤ 0.9, |z| ≤ 0.87（出货托盘在 +Z 方向，|x| < 0.9 且 z > 0.3 必须空着）
//
// 所以雷公只在「提升塔右后方的空档 ↔ 平台右前方的空地」之间来回走：
// 既不穿输送带，也不挡住出货口和机器。
// ===========================================================================
export const RAIKOU_LAYOUT = {
  size: 1.9,                 // 真实身高（用户要求）。placement.scale = 1.9 / 1.4484 = 1.3118
  stride: 2.25,              // walk01 里 origin 骨头一帧前进 2.25 个 rig 单位（实测自 243.glb）
  // 站点 A：提升塔右后方的空档（睡觉点，和 layout.js 的 ZONES.backRight 中心重合）
  a: [2.58, DECK_Y, -0.95],
  // 站点 B：平台右前方的空地（放电点）
  b: [2.35, DECK_Y, 1.80],
  outward: [[2.62, DECK_Y, 1.05], [2.80, DECK_Y, 0.25], [2.78, DECK_Y, -0.40]],   // B → A
  home: [[2.60, DECK_Y, -0.45], [2.25, DECK_Y, 0.25], [2.05, DECK_Y, 1.05]],      // A → B
};

// ===========================================================================
// BoltArcs —— 可复用的加色电弧
//
// 给「小磁怪维修火花」这类小特效用：一次分配好几何体，每帧只改 buffer +
// setDrawRange，不 new 任何对象。
//   update(t, strength, from, to, opts)
//     t        秒（只用来做抖动，时间不同 → 形状不同）
//     strength 0~1，≤ 0.01 直接隐藏
//     from/to  世界坐标
//     opts     { branches, steps, spread, jitterSeed }
// ===========================================================================
export class BoltArcs {
  constructor(parent, { color = [5, 2.6, .6], maxSegments = 240, light = null, noDepth = null } = {}) {
    this.maxSegments = maxSegments;
    this.positions = new Float32Array(maxSegments * 6);
    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setDrawRange(0, 0);
    // 和 repair.js 的 RepairSparks 同一套加色写法（LineBasicMaterial 的 linewidth 在 WebGL 里无效，靠加色观感）
    this.material = new THREE.LineBasicMaterial({
      color: new THREE.Color(...color), transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending, toneMapped: false, fog: false,
    });
    this.lines = new THREE.LineSegments(this.geometry, this.material);
    this.lines.name = 'Bolt arcs / additive electric strokes';
    this.lines.frustumCulled = false;
    if (parent) parent.add(this.lines);
    // 加色线段不能进景深深度通道，否则整块会被判成离焦
    if (noDepth) noDepth.add(this.lines);

    this.light = null;
    this.lightScale = 1;
    if (light) {
      this.light = new THREE.PointLight(new THREE.Color(light.color ?? 0xffd789), 0, light.distance ?? 1.2, light.decay ?? 2);
      this.lightScale = light.intensity ?? 1.2;
      if (parent) parent.add(this.light);
    }

    this.a = v(); this.b = v();
    this.dir = v(); this.side = v(); this.up = v();
    this.count = 0;
  }

  update(t, strength, from, to, { branches = 2, steps = 9, spread = .12, jitterSeed = 0 } = {}) {
    const s = Math.max(0, strength || 0);
    const on = s > .01;
    this.lines.visible = on;
    this.material.opacity = Math.min(1, s);
    if (this.light) {
      this.light.intensity = on ? s * this.lightScale : 0;
      if (on && from && to) this.light.position.copy(from).lerp(to, .5);
    }
    if (!on || !from || !to) return;

    const count = this.count = 0;
    const max = this.maxSegments;
    const dir = this.dir.subVectors(to, from);
    const len = dir.length();
    if (len < 1e-4) return;
    dir.multiplyScalar(1 / len);
    // 抖动方向：优先取水平上垂直于主线的那一根，退化时随便给一根
    const side = this.side.set(-dir.z, 0, dir.x);
    if (side.lengthSq() < 1e-6) side.set(1, 0, 0);
    side.normalize();
    const up = this.up.crossVectors(dir, side).normalize();
    const tick = Math.floor(t * 24);

    for (let b = 0; b < branches; b++) {
      const seed = jitterSeed * 17 + b * 7.3;
      const off = (b - (branches - 1) / 2) * spread * .6;   // 几条弧线彼此错开一点
      const prev = this.a.copy(from).addScaledVector(side, off);
      for (let i = 1; i <= steps; i++) {
        const u = i / steps;
        const env = Math.sin(Math.PI * u);                  // 两端收拢、中段最炸
        const n1 = hash(seed + i * 3.1 + tick * 1.7) - .5;
        const n2 = hash(seed + i * 5.7 + tick * 2.3) - .5;
        this.b.copy(from).addScaledVector(dir, len * u)
          .addScaledVector(side, off + env * spread * n1 * 2)
          .addScaledVector(up, env * spread * n2 * 1.2);
        if (count < max) {
          const i0 = count * 6;
          this.positions[i0] = prev.x; this.positions[i0 + 1] = prev.y; this.positions[i0 + 2] = prev.z;
          this.positions[i0 + 3] = this.b.x; this.positions[i0 + 4] = this.b.y; this.positions[i0 + 5] = this.b.z;
          count++;
        }
        prev.copy(this.b);
      }
    }
    this.count = count;
    this.geometry.setDrawRange(0, count * 2);
    this.geometry.attributes.position.needsUpdate = true;
  }
}

// ===========================================================================
// RaikouStorm —— 雷公的放电演出
//
// 抄自成品 raikou-lightning.js 的 RaikouLightning，砍掉了「能量柱 / 充能柱」那一支
// （我们场景里没有柱子）：保留身体落雷、鬃毛爬弧、充能主雷（改成嘴 → 前方地面）、
// 螺旋、电荷包、插座火花、三颗辉光、两盏点光。
// 尺寸全部按我们的场景重给：闪电长 1.1~2.0 m，点光 distance 3.4 / 4.2 m。
// ===========================================================================
class RaikouStorm {
  constructor(actor, { parent, noDepth, strikeY = DECK_Y, strikeRadius = DECK_RADIUS }) {
    this.actor = actor;
    // 落雷高度 / 夹半径：默认落在平台台面并夹在平台内；雷公站在平台外时由 layout 改成湿地面
    this.strikeY = strikeY;
    this.strikeRadius = strikeRadius;
    this.parent = parent;
    // 网格和骨骼差 180°，锚点必须取骨骼的世界坐标，不能拿网格局部坐标当高度
    this.head = actor.rig.getObjectByName('head');
    this.waist = actor.rig.getObjectByName('waist');

    this.MAX = 448;
    this.positions = new Float32Array(this.MAX * 6);
    this.styles = new Float32Array(this.MAX * 2);
    this.mesh = createLightningStrokes(this.positions, this.styles, { core: [9, 7.4, 3.1], corona: [5.4, 2.4, .22] });
    this.mesh.name = 'Raikou / golden lightning strokes';
    this.mesh.material.uniforms.power.value = 1;
    this.mesh.visible = false;
    this.root = new THREE.Group();
    this.root.name = 'Raikou / lightning, glows and light';
    this.root.add(this.mesh);
    parent.add(this.root);
    // 辉光 / 点光 / 加色描边都不是实体表面，整组排除出景深深度通道
    if (noDepth) noDepth.add(this.root);

    const texture = glowTexture();
    const sprite = (size, name) => {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({
        map: texture, color: new THREE.Color(2.6, 2.1, 1.1), transparent: true, opacity: 0,
        blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
      }));
      s.userData.size = size;
      s.name = name;
      s.visible = false;
      this.root.add(s);
      return s;
    };
    this.bodyGlow = sprite(2.5, 'Raikou / mane glow');      // 鬃毛辉光
    this.mouthGlow = sprite(.8, 'Raikou / mouth glow');     // 嘴部辉光
    this.socketGlow = sprite(1.3, 'Raikou / ground socket glow');  // 落点辉光
    // 点光：成品是 distance 11 / 12、intensity 26 / 11（场景 4 倍大），
    // 这里按我们的场景重给：distance 3.4 / 4.2，intensity 1.5 / 3.2（按平方反比重算）
    this.bodyLight = new THREE.PointLight('#ffdc78', 0, 3.4, 2);
    this.socketLight = new THREE.PointLight('#ffd76a', 0, 4.2, 2);
    this.root.add(this.bodyLight, this.socketLight);

    this.count = 0;
    this.a = v(); this.b = v(); this.p = v(); this.q = v(); this.prev = v();
    this.dir = v(); this.n1 = v(); this.n2 = v(); this.f0 = v(); this.f1 = v();
    this.g0 = v(); this.g1 = v(); this.up = v(); this.fwd = v(); this.right = v();
    this.rootPos = v(); this.headPos = v(); this.waistPos = v(); this.tmp = v();
    this.inv = new THREE.Matrix4();
    this.path = Array.from({ length: 33 }, v);
    this.pathLength = 0;
  }

  // 落点夹在平台圆盘内（否则雷会劈到平台外的空气里）
  clampToDeck(target) {
    const r = Math.hypot(target.x, target.z);
    if (Number.isFinite(this.strikeRadius) && r > this.strikeRadius) { const k = this.strikeRadius / r; target.x *= k; target.z *= k; }
    return target;
  }

  // 世界坐标 → 描边 mesh 的局部坐标（描边挂在 companions 组下，组本身没旋转）
  toLocal(target, world) {
    return target.copy(world).applyMatrix4(this.inv);
  }

  seg(a, b, intensity, width) {
    if (this.count >= this.MAX) return;
    const i = this.count * 6, j = this.count * 2;
    this.toLocal(this.tmp, a);
    this.positions[i] = this.tmp.x; this.positions[i + 1] = this.tmp.y; this.positions[i + 2] = this.tmp.z;
    this.toLocal(this.tmp, b);
    this.positions[i + 3] = this.tmp.x; this.positions[i + 4] = this.tmp.y; this.positions[i + 5] = this.tmp.z;
    this.styles[j] = intensity; this.styles[j + 1] = width;
    this.count++;
  }

  // 一条从 a 到 b 的折线闪电：慢漂移 + 每次重击的随机抖动，可选螺旋与分叉
  // （抄自成品 raikou-lightning.js 的 bolt()）
  bolt(a, b, { steps = 14, spread = .4, seed = 0, strike = 0, width = 1, intensity = 1, forks = 0, twist = 0, phase = 0, record = false }) {
    const { dir, n1, n2, p, prev } = this;
    dir.subVectors(b, a);
    const length = dir.length();
    if (length < 1e-4) return;
    dir.multiplyScalar(1 / length);
    n1.set(0, 1, 0).cross(dir);
    if (n1.lengthSq() < 1e-4) n1.set(1, 0, 0);
    n1.normalize();
    n2.crossVectors(dir, n1).normalize();
    prev.copy(a);
    if (record) { this.path[0].copy(a); this.pathLength = steps; }
    for (let i = 1; i <= steps; i++) {
      const u = i / steps, env = Math.sin(Math.PI * u);
      const lo1 = Math.sin(u * 8.2 + seed * 11 + strike * 1.7) * .55, lo2 = Math.cos(u * 5.6 + seed * 7 + strike * 2.3) * .55;
      const hi1 = hash(seed * 61 + i * 3.1 + strike * 17) - .5, hi2 = hash(seed * 83 + i * 5.7 + strike * 29) - .5;
      const s1 = env * (spread * (lo1 + hi1) + twist * Math.cos(u * TAU * 1.6 + phase));
      const s2 = env * (spread * (lo2 + hi2) + twist * Math.sin(u * TAU * 1.6 + phase));
      p.copy(a).addScaledVector(dir, length * u).addScaledVector(n1, s1).addScaledVector(n2, s2);
      this.seg(prev, p, intensity, width * (.7 + .5 * env));
      if (record) this.path[i].copy(p);
      if (forks && i > 1 && i < steps - 1 && hash(seed * 13 + i * 1.9 + strike * 3) > 1 - forks) {
        // 一小段往侧面 / 前方分出去的枝杈，越分越细
        const { f0, f1 } = this, reach = length * (.08 + .1 * hash(i + seed + strike));
        f0.copy(p);
        for (let k = 1; k <= 3; k++) {
          f1.copy(f0).addScaledVector(dir, reach * .28)
            .addScaledVector(n1, reach * (hash(seed + i * 7 + k + strike) - .5) * 1.1)
            .addScaledVector(n2, reach * (hash(seed + i * 11 + k * 3 + strike) - .5) * 1.1);
          this.seg(f0, f1, intensity * (.7 - k * .14), width * (.62 - k * .12));
          f0.copy(f1);
        }
      }
      prev.copy(p);
    }
  }

  update(time, body, charge) {
    const active = (body > .002 || charge > .002);
    this.mesh.visible = active;
    if (!active) {
      this.bodyLight.intensity = this.socketLight.intensity = 0;
      this.bodyGlow.visible = this.mouthGlow.visible = this.socketGlow.visible = false;
      return;
    }
    this.count = 0;
    const actor = this.actor;
    actor.root.updateWorldMatrix(true, true);
    this.root.updateWorldMatrix(true, false);
    this.inv.copy(this.root.matrixWorld).invert();

    actor.root.getWorldPosition(this.rootPos);
    const yaw = actor.root.rotation.y;
    this.fwd.set(Math.sin(yaw), 0, Math.cos(yaw));    // 模型正面 = +Z
    this.right.set(Math.cos(yaw), 0, -Math.sin(yaw));
    this.up.set(0, 1, 0);
    if (this.head) this.head.getWorldPosition(this.headPos);
    else this.headPos.copy(this.rootPos).addScaledVector(this.up, actor.size * .55);
    if (this.waist) this.waist.getWorldPosition(this.waistPos);
    else this.waistPos.copy(this.rootPos);

    const flick = .7 + .3 * hash(Math.floor(time * 30));

    if (body > .002) {
      // ---- 身体落雷：每支各自按自己的节奏重击，落到脚边的台面上 ----
      for (let j = 0; j < 7; j++) {
        const strike = Math.floor(time * (7 + j % 3) + j * .37);
        if (hash(j * 7.3 + strike) < .4) continue;
        const angle = j * TAU / 7 + (hash(j + strike * .5) - .5) * .9;
        // 起点：鬃毛附近（头骨上方 0.42~0.67 m，横向 ±0.25 m）
        this.a.copy(this.headPos)
          .addScaledVector(this.right, (hash(j * 11 + strike) - .5) * .5)
          .addScaledVector(this.up, .42 + .25 * hash(j * 5 + strike));
        // 落点：由目标长度反推水平分量，保证整条雷落在 1.1~2.0 m（我们的场景只有成品的 1/4）
        const drop = this.a.y - this.strikeY;
        const len = 1.15 + .85 * hash(j * 3 + strike);
        const reach = Math.sqrt(Math.max(.05, len * len - drop * drop));
        this.b.set(this.a.x + Math.cos(angle) * reach, this.strikeY, this.a.z + Math.sin(angle) * reach);
        this.clampToDeck(this.b);
        const power = body * (.6 + .7 * hash(j * 9 + strike));
        this.bolt(this.a, this.b, { steps: 11, spread: .16, seed: j + 1, strike, width: .85 + .5 * hash(j + strike * 3), intensity: power, forks: .3 });
        // 落地的小溅射
        for (let s = 0; s < 3; s++) {
          const spin = hash(j * 17 + s + strike) * TAU, size = .12 + .18 * hash(s + strike);
          this.g1.copy(this.b).add(this.g0.set(Math.cos(spin) * size, .04 + size * .35, Math.sin(spin) * size));
          this.seg(this.b, this.g1, power * .7, .5);
        }
      }
      // ---- 鬃毛 / 背脊上爬行的电弧（头 → 腰，约 0.8~1.0 m）----
      for (let j = 0; j < 5; j++) {
        const strike = Math.floor(time * 13 + j * 1.7);
        if (hash(j * 4.1 + strike) < .35) continue;
        this.a.copy(this.headPos).addScaledVector(this.up, .18 + .22 * hash(j * 2 + strike));
        this.b.copy(this.waistPos).addScaledVector(this.up, (hash(j * 9 + strike) - .5) * .3);
        this.bolt(this.a, this.b, { steps: 8, spread: .1, seed: 40 + j, strike, width: .5, intensity: body * .8 });
      }
      this.toLocal(this.bodyGlow.position, this.headPos).addScaledVector(this.up, .3);
      this.toLocal(this.bodyLight.position, this.headPos).addScaledVector(this.up, .45);
    }
    this.bodyGlow.visible = body > .002;
    this.bodyGlow.material.opacity = body * .32 * flick;
    this.bodyGlow.scale.setScalar(this.bodyGlow.userData.size * (.9 + .2 * flick));
    this.bodyLight.intensity = body * 1.5 * flick;

    if (charge > .002) {
      // ---- 主雷：嘴 → 前方台面上的落点（成品的「充能柱」换成我们脚边的地面）----
      this.a.copy(this.headPos).addScaledVector(this.fwd, .35).addScaledVector(this.up, .04);
      const reach = 1.1 + .3 * hash(Math.floor(time * 5));
      this.b.set(this.rootPos.x + this.fwd.x * reach, this.strikeY, this.rootPos.z + this.fwd.z * reach);
      this.clampToDeck(this.b);
      const span = this.a.distanceTo(this.b), strike = Math.floor(time * 16), slow = Math.floor(time * 5);
      const power = charge * (.8 + .2 * flick);
      // 主雷（记录路径，后面让电荷包沿着它跑）
      this.bolt(this.a, this.b, { steps: 24, spread: span * .045, seed: 3, strike: slow + hash(strike) * .35, width: 1.9, intensity: power * 1.15, forks: .22, record: true });
      const mainEnd = this.pathLength;
      // 两股更细的螺旋线绕着主雷转
      for (let j = 0; j < 2; j++) {
        this.a.copy(this.path[0]); this.b.copy(this.path[mainEnd]);
        this.bolt(this.a, this.b, {
          steps: 20, spread: span * .03, seed: 20 + j, strike, width: .75, intensity: power * .75,
          twist: span * .06, phase: time * (5 + j * 1.5) * (j ? -1 : 1) + j * Math.PI, forks: .12,
        });
      }
      // 四包电荷沿着主雷往落点跑
      for (let j = 0; j < 4; j++) {
        const u = (time * 1.9 + j / 4) % 1, at = u * (mainEnd - 2), i = Math.floor(at);
        const fade = Math.sin(Math.PI * u);
        this.seg(this.path[i], this.path[i + 1], power * 2.6 * fade, 3);
        this.seg(this.path[i + 1], this.path[i + 2], power * 1.6 * fade, 2.4);
      }
      // 落点上炸开的火花
      const end = this.path[mainEnd];
      for (let j = 0; j < 7; j++) {
        const spin = hash(j * 3.3 + strike) * TAU, lift = hash(j * 5.1 + strike) - .35, size = (.2 + .35 * hash(j + strike * 7)) * .45;
        this.g0.set(Math.cos(spin) * size, lift * size * 1.6, Math.sin(spin) * size).add(end);
        this.g1.copy(this.g0).add(this.f0.set(Math.cos(spin) * size * .6, -size * .45, Math.sin(spin) * size * .6));
        this.seg(end, this.g0, power * 1.2, .7);
        this.seg(this.g0, this.g1, power * .6, .4);
      }
      this.toLocal(this.socketGlow.position, end);
      this.toLocal(this.socketLight.position, end);
      this.toLocal(this.mouthGlow.position, this.path[0]);
    }
    const on = charge > .002;
    this.socketGlow.visible = this.mouthGlow.visible = on;
    for (const glow of [this.socketGlow, this.mouthGlow]) {
      glow.material.opacity = charge * (.55 + .4 * flick);
      glow.scale.setScalar(glow.userData.size * .55 * (.85 + .3 * flick));
    }
    this.socketLight.intensity = charge * 3.2 * flick;

    this.mesh.geometry.instanceCount = this.count;
    this.mesh.userData.positionBuffer.needsUpdate = true;
    this.mesh.userData.styleBuffer.needsUpdate = true;
  }
}

// 辉光贴图（抄自成品 raikou-lightning.js 的 glowTexture）
function glowTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const g = canvas.getContext('2d'), gradient = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gradient.addColorStop(0, 'rgba(255,255,255,1)');
  gradient.addColorStop(.16, 'rgba(255,244,190,.75)');
  gradient.addColorStop(.45, 'rgba(255,190,70,.2)');
  gradient.addColorStop(1, 'rgba(255,150,30,0)');
  g.fillStyle = gradient;
  g.fillRect(0, 0, 128, 128);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

// ===========================================================================
// 雷公的 12 段状态机
//
// 抄自成品 raikou-companion.js 的 RaikouCompanion：
//   同样的 12 个 stage、同样的样条 + 切线算 yaw、同样的两端加减速积分、
//   同样的「按 walk01 片段时长反推步速」的打滑补偿。
// 差别：路线坐标 / 时长 / 闪电尺寸全部按我们的场景重新给值，
//      并且砍掉成品的「能量柱」那一支（我们场景里没有柱子）。
// ===========================================================================
class RaikouPatrol {
  constructor(actor, { group, scene, camera, noDepth, layout = RAIKOU_LAYOUT } = {}) {
    this.actor = actor;
    this.layout = layout;
    this.camera = camera;
    this.time = 0;
    this.tangent = v();
    const p = xyz => v(...xyz);
    const a = p(layout.a), b = p(layout.b);
    const curve = points => {
      const c = new THREE.CatmullRomCurve3(points, false, 'centripetal');
      c.arcLengthDivisions = 240; c.updateArcLengths(); return c;
    };
    this.paths = {
      outward: curve([b, ...layout.outward.map(p), a]),   // B → A（去睡觉）
      home: curve([a, ...layout.home.map(p), b]),         // A → B（回放电点）
    };
    // 缺片段不许炸：退回一个保守时长，并 warn 一次
    const warned = new Set();
    const duration = (key, fallback) => {
      const clip = actor.clipFor(key);
      if (!clip) {
        if (!warned.has(key)) { warned.add(key); console.warn('[lightning] 雷公缺少动画片段：' + key + '，该段用 ' + fallback + 's 占位'); }
        return fallback;
      }
      return clip.duration;
    };
    // 步速：缩放后的步幅 / 片段时长（和 legendary.js 同一套算法）。
    // origin 骨头的世界缩放 0.9567 = 2.25 rig 单位 → 2.15 m 的世界步幅，
    // 除以 walk01 的 3.0333 s → 0.71 m/s，脚不会打滑。
    const origin = actor.rig.getObjectByName('origin');
    actor.root.updateMatrixWorld(true);
    const walkDuration = duration('walk01', 3.0333);
    this.gaitSpeed = origin.getWorldScale(v()).z * layout.stride / walkDuration;
    const travelTime = path => path.getLength() / (this.gaitSpeed * 1.08 * .92);
    this.stages = [
      { key: 'walk-to-rest', duration: travelTime(this.paths.outward), path: 'outward', walk: true, clip: 'walk01' },
      { key: 'settle', duration: 2.5, clip: 'defaultwait01' },
      { key: 'sleep-start', duration: duration('sleep01_start', 5.0), clip: 'sleep01_start', once: true, fade: .3 },
      { key: 'sleep', duration: 8, clip: 'sleep01_loop' },
      { key: 'sleep-end', duration: duration('sleep01_end', 5.0), clip: 'sleep01_end', once: true, fade: .3 },
      { key: 'wake', duration: 2, clip: 'defaultwait01' },
      { key: 'walk-back', duration: travelTime(this.paths.home), path: 'home', walk: true, clip: 'walk01' },
      { key: 'look-around', duration: 1.8, clip: 'defaultwait01' },
      { key: 'charge-start', duration: duration('rangeattack02_start', 1.4), clip: 'rangeattack02_start', once: true, fade: .25, electric: true },
      { key: 'discharge', duration: 2.6, clip: 'rangeattack02_loop', electric: true, fade: .12 },
      { key: 'discharge-end', duration: duration('rangeattack02_end', 2.0), clip: 'rangeattack02_end', once: true, fade: .15, electric: true },
      { key: 'rest', duration: 4, clip: 'defaultwait01' },
    ];
    this.cycle = this.stages.reduce((sum, stage) => sum + stage.duration, 0);

    const depth = noDepth || (scene && (scene.userData.dreamNoDepth ||= new Set()));
    this.storm = new RaikouStorm(actor, {
      parent: group || scene, noDepth: depth,
      strikeY: layout.strikeY ?? DECK_Y, strikeRadius: layout.strikeRadius ?? DECK_RADIUS,
    });

    actor.root.position.copy(b);
    this.paths.outward.getTangentAt(0, this.tangent);
    actor.root.rotation.y = actor.targetYaw = Math.atan2(this.tangent.x, this.tangent.z);
    actor.root.userData.standingHeight = actor.size;
  }

  update(dt, time) {
    // 给了全局时间就用它，没给就用自己的时钟累加（和 legendary.js 一样）
    if (typeof time === 'number' && Number.isFinite(time)) this.time = time;
    else this.time += dt;
    let elapsed = this.time % this.cycle, index = 0;
    while (elapsed >= this.stages[index].duration) elapsed -= this.stages[index++].duration;
    const stage = this.stages[index], actor = this.actor, u = elapsed / stage.duration;
    let rate = 1;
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
      }
    }
    actor.play(stage.clip, stage.fade ?? .35, rate, !!stage.once);
    // 放电的时候侧过一点身，让镜头看得到正面的雷
    if (stage.electric && this.camera) {
      const toCam = Math.atan2(this.camera.position.x - actor.root.position.x, this.camera.position.z - actor.root.position.z);
      const delta = Math.atan2(Math.sin(toCam - actor.targetYaw), Math.cos(toCam - actor.targetYaw));
      actor.targetYaw += delta * .6;
    }
    actor.update(dt);
    actor.root.userData.activity = stage.electric ? 'discharge' : (stage.path ? 'patrol' : stage.clip);
    // 放电包络：起手 0.35 s 渐入、收尾 0.45 s 渐出
    const envelope = stage.electric ? smooth(clamp(elapsed / .35, 0, 1)) * smooth(clamp((stage.duration - elapsed) / .45, 0, 1)) : 0;
    const pulse = .28 + .72 * Math.pow(Math.max(0, Math.sin(this.time * 17)), 2);
    this.storm.update(this.time, envelope * pulse * .7, envelope);
  }
}

// ===========================================================================
// 对外接口：把雷公（243）的行为接过来
//   installRaikou({ group, scene, camera, noDepth, actor })
//     actor  必须是自己建好的 CompanionActor（模型由调用方加载，本模块不碰资源）
//   返回 { update(dt, time), actor: { root, name, kind }, stats }
// ===========================================================================
export function installRaikou({ group, scene, camera, noDepth, actor, layout = RAIKOU_LAYOUT } = {}) {
  if (!actor) {
    console.warn('[lightning] installRaikou 缺少 actor，本模块不工作');
    return { update() {}, actor: null, stats: { ok: false } };
  }
  const patrol = new RaikouPatrol(actor, { group, scene, camera, noDepth, layout });
  const stats = {
    ok: true,
    stages: patrol.stages.length,
    cycle: +patrol.cycle.toFixed(2),
    gaitSpeed: +patrol.gaitSpeed.toFixed(4),
    stride: layout.stride ?? RAIKOU_LAYOUT.stride,
    groundY: patrol.paths.home.getPoint(0).y,
    routes: {
      outward: +patrol.paths.outward.getLength().toFixed(3),
      home: +patrol.paths.home.getLength().toFixed(3),
    },
    stageList: patrol.stages.map(s => ({ key: s.key, duration: +s.duration.toFixed(2), clip: s.clip || null })),
  };
  function update(dt, time) {
    // dt 已经是秒，内部再夹一次，避免切标签页回来时一步跳一大段
    dt = Math.min(Math.max(dt, 0), .1);
    patrol.update(dt, time);
  }
  return {
    update,
    actor: { root: actor.root, name: actor.name || '雷公 / 平台看守', kind: 'raikou' },
    stats,
  };
}
