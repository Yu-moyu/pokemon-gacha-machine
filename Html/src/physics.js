// 真实物理（Rapier）：球罩里的球堆、搅拌桨、出货滑道
// 传送带 / 顶部管道上的球仍沿轨道走，但按"无滑动滚动"自转（见 conveyor.js）。
// 所有几何都从 assets/scene/anchors.json 推；可能要微调的数值集中在下面的 PHYS 常量里。
import * as THREE from 'three';
import RAPIER from '../vendor/rapier/rapier.mjs';
import { mulberry32 } from './art.js';

// ---------- 可调常量（场景重建后对不上就改这里）----------
export const PHYS = {
  gravity: -9.81,
  timestep: 1 / 60,
  maxCatchup: 0.75,        // 单帧最多补多少秒物理（低帧率时不至于炸）
  maxSteps: 45,            // 单帧最多步进多少步
  solverIterations: 10,

  ball: {
    density: 1.05,
    friction: 0.62,
    restitution: 0.16,
    linearDamping: 0.30,
    angularDamping: 0.45,
  },
  dome: {
    wallRestitution: 0.22,   // 撞玻璃罩的回弹
    floorRestitution: 0.10,  // 撞托盘面的回弹
    margin: 0.006,           // 球心离玻璃壁的余量（已不再使用，保留做参照）
    escape: 0.06,            // 球心越过理论极限这么多才算"穿出"，手写兜底只在这种情况下出手
  },
  mixer: {
    count: 4,          // 桨叶数
    rIn: 0.05,         // 桨叶内缘半径
    rOut: 0.385,       // 桨叶外缘半径（要比球堆半径小，否则球会被夹住弹飞）
    thickness: 0.026,  // 桨叶厚度
    yBottom: null,     // 桨叶下沿，默认 dome.floor + 0.03
    yTop: null,        // 桨叶上沿，默认取搅拌轴高度
    spin: 11.0,        // 目标转速 rad/s
    spinUp: 0.26,      // 加速时间 s
    spinDown: 0.60,    // 减速时间 s
    friction: 0.62,
  },
  chute: {
    inset: 0.30,       // 滑道起点离门平面的距离
    outY: 0.05,        // 滑道出口面比托盘面高多少
    slope: 0.34,       // 滑道坡度（降 / 水平）
    halfWidth: 0.17,   // 球径 0.21，两侧各留一点
    wallHeight: 0.09,
    startSpeed: 0.30,  // 球进入滑道时的初速度
    stopGap: 0.115,    // 托盘前沿挡板离最终停点多远
  },
  dispense: {
    settleSpeed: 0.05, // 线速度低于它就算停稳
    settleSpin: 0.80,  // 角速度低于它才算停稳
    timeout: 2.5,      // 超时兜底（秒，物理时间）
  },
};

const UP = new THREE.Vector3(0, 1, 0);
const AXIS_X = new THREE.Vector3(1, 0, 0);

// Rapier 世界 + 罩内球 / 搅拌桨 / 出货滑道
export class Physics {
  constructor({ A }) {
    this.A = A;
    this.world = null;
    this.domeBalls = [];      // 罩内的球 { body }
    this.chute = null;        // 滑道上的球 { body, age, done }
    this.accumulator = 0;
    this.mixerAngle = 0;      // 搅拌桨当前角度（给 machine.js 的可视桨叶同步用）
    this.mixerSpin = 0;
    this.mixerTarget = 0;
    this.rand = mulberry32(20261207);

    // 每帧复用的临时量，避免反复 new
    this._v = new THREE.Vector3();
    this._v2 = new THREE.Vector3();
    this._q = new THREE.Quaternion();
    this._q2 = new THREE.Quaternion();
    this._m = new THREE.Matrix4();
  }

  async init() {
    await RAPIER.init();
    this.R = RAPIER;
    this.world = new RAPIER.World({ x: 0, y: PHYS.gravity, z: 0 });
    this.world.timestep = PHYS.timestep;
    try { this.world.numSolverIterations = PHYS.solverIterations; } catch (e) { /* 老版本没有就忽略 */ }

    this.ballR = this.A.ball.r;
    this.domeCenter = new THREE.Vector3(
      this.A.dome.center[0], this.A.dome.center[1], this.A.dome.center[2]);
    this.domeR = this.A.dome.r;
    this.domeFloor = this.A.dome.floor;
    this.trayStop = new THREE.Vector3(
      this.A.tray.stop[0], this.A.tray.stop[1], this.A.tray.stop[2]);
    this.doorZ = this.A.door.hinge[2];

    this._buildFloor();
    this._buildDome();
    this._buildMixer();
    this._buildChute();
    return this;
  }

  // ---------- 静态碰撞体 ----------
  _buildFloor() {
    // 球罩底下的托盘面：球不能掉到它以下
    const c = this.domeCenter;
    this.world.createCollider(
      this.R.ColliderDesc.cuboid(0.72, 0.05, 0.72)
        .setTranslation(c.x, this.domeFloor - 0.05, c.z)
        .setFriction(0.72)
        .setRestitution(0.05));
  }

  // 球罩内壁：一圈朝内的球面网格（真正的静态碰撞体），从托盘面一直包到顶。
  // 之前是"手写约束"每步把球拽回罩内，结果球堆永远静不下来（每步 70+ 颗球被修正、谁也睡不着）；
  // 换成碰撞体之后由 Rapier 的接触求解器负责，球堆能自己落定并休眠。
  _buildDome() {
    const c = this.domeCenter, R = this.domeR;
    const SEG_U = 40;                       // 经度分段
    const SEG_V = 14;                       // 纬度分段（罩底 → 接近罩顶）
    const phi0 = Math.asin(Math.max(-1, Math.min(1, (this.domeFloor - c.y) / R)));   // 罩底那一圈的纬度
    const phi1 = Math.PI / 2 - 0.06;        // 最后一圈离顶点留一点，顶上用扇形封口
    const pole = SEG_V * SEG_U;
    const verts = new Float32Array((pole + 1) * 3);
    for (let i = 0; i < SEG_V; i++) {
      const phi = phi0 + (phi1 - phi0) * (i / (SEG_V - 1));
      const cy = Math.cos(phi) * R, sy = Math.sin(phi) * R;
      for (let j = 0; j < SEG_U; j++) {
        const th = (j / SEG_U) * Math.PI * 2;
        const o = (i * SEG_U + j) * 3;
        verts[o] = c.x + cy * Math.cos(th);
        verts[o + 1] = c.y + sy;
        verts[o + 2] = c.z + cy * Math.sin(th);
      }
    }
    verts[pole * 3] = c.x; verts[pole * 3 + 1] = c.y + R; verts[pole * 3 + 2] = c.z;

    // 三角形绕序：法线朝向球心（球在罩内，接触法线要把球往里推）
    const at = (i, j) => i * SEG_U + (j % SEG_U);
    const idx = [];
    for (let i = 0; i < SEG_V - 1; i++) {
      for (let j = 0; j < SEG_U; j++) {
        idx.push(at(i, j), at(i, j + 1), at(i + 1, j + 1));
        idx.push(at(i, j), at(i + 1, j + 1), at(i + 1, j));
      }
    }
    for (let j = 0; j < SEG_U; j++) idx.push(at(SEG_V - 1, j), at(SEG_V - 1, j + 1), pole);

    const flags = this.R.TriMeshFlags ? this.R.TriMeshFlags.FIX_INTERNAL_EDGES : undefined;
    this.domeCollider = this.world.createCollider(
      this.R.ColliderDesc.trimesh(verts, new Uint32Array(idx), flags)
        .setFriction(0.35)
        .setRestitution(PHYS.dome.wallRestitution));
  }

  _buildMixer() {
    const m = this.A.mixer.pos;
    const yBot = PHYS.mixer.yBottom != null ? PHYS.mixer.yBottom : this.domeFloor + 0.03;
    const yTop = PHYS.mixer.yTop != null ? PHYS.mixer.yTop : m[1];
    this.mixerBody = this.world.createRigidBody(
      this.R.RigidBodyDesc.kinematicPositionBased().setTranslation(m[0], m[1], m[2]));

    const rMid = (PHYS.mixer.rOut + PHYS.mixer.rIn) / 2;
    const hLen = (PHYS.mixer.rOut - PHYS.mixer.rIn) / 2;
    const hY = (yTop - yBot) / 2;
    const yMid = (yTop + yBot) / 2 - m[1];      // 相对搅拌轴
    for (let k = 0; k < PHYS.mixer.count; k++) {
      const a = (k / PHYS.mixer.count) * Math.PI * 2;
      this._q.setFromAxisAngle(UP, -a);        // 让桨叶长轴指向半径方向
      this.world.createCollider(
        this.R.ColliderDesc.cuboid(hLen, hY, PHYS.mixer.thickness / 2)
          .setTranslation(rMid * Math.cos(a), yMid, rMid * Math.sin(a))
          .setRotation({ x: this._q.x, y: this._q.y, z: this._q.z, w: this._q.w })
          .setFriction(PHYS.mixer.friction)
          .setRestitution(0.05),
        this.mixerBody);
    }
    // 中心轴：别让球一直卡在轴心
    this.world.createCollider(
      this.R.ColliderDesc.cylinder(hY, 0.02)
        .setTranslation(0, yMid, 0)
        .setFriction(0.4)
        .setRestitution(0.05),
      this.mixerBody);
  }

  // 出货滑道：门后的一段斜坡 + 两侧挡板 + 托盘面 + 前沿挡板
  _buildChute() {
    const A = this.A;
    const z0 = this.doorZ - PHYS.chute.inset;                 // 滑道起点（机器内部）
    const z1 = this.doorZ + 0.02;                             // 滑道出口（门平面外一点）
    const y1 = A.tray.top + PHYS.chute.outY;                  // 出口面高度
    const y0 = y1 + PHYS.chute.slope * (z1 - z0);              // 起点面高度
    this.chuteStart = new THREE.Vector3(0, y0, z0);
    this.chuteEnd = new THREE.Vector3(0, y1, z1);

    const p0 = new THREE.Vector3(0, y0, z0);
    const p1 = new THREE.Vector3(0, y1, z1);
    this._addRamp(p0, p1, PHYS.chute.halfWidth, PHYS.chute.wallHeight);

    // 托盘面
    const tz = A.tray.stop[2];
    this.world.createCollider(
      this.R.ColliderDesc.cuboid(0.27, 0.02, 0.22)
        .setTranslation(0, A.tray.top - 0.02, tz)
        .setFriction(0.72)
        .setRestitution(0.04));
    // 托盘前沿挡板：挡住球，让它停在 tray.stop 附近
    this.world.createCollider(
      this.R.ColliderDesc.cuboid(0.27, 0.06, 0.015)
        .setTranslation(0, A.tray.top + 0.06, tz + PHYS.chute.stopGap)
        .setFriction(0.5)
        .setRestitution(0.08));
    // 托盘两侧挡板
    for (const s of [-1, 1]) {
      this.world.createCollider(
        this.R.ColliderDesc.cuboid(0.015, 0.06, 0.22)
          .setTranslation(s * 0.245, A.tray.top + 0.06, tz)
          .setFriction(0.4)
          .setRestitution(0.06));
    }
  }

  // 一段斜坡 + 两侧挡板（沿 -Z 方向下坡）
  _addRamp(p0, p1, halfWidth, wallH) {
    const dir = new THREE.Vector3().subVectors(p1, p0);
    const len = dir.length();
    const theta = Math.atan2(-dir.y, dir.z);          // 绕 X 轴的倾角
    const mid = new THREE.Vector3().addVectors(p0, p1).multiplyScalar(0.5);
    const nrm = new THREE.Vector3(0, Math.cos(theta), Math.sin(theta));  // 坡面法线
    const q = new THREE.Quaternion().setFromAxisAngle(AXIS_X, theta);
    const c = mid.clone().addScaledVector(nrm, -0.02);
    this.world.createCollider(
      this.R.ColliderDesc.cuboid(halfWidth, 0.02, len / 2)
        .setTranslation(c.x, c.y, c.z)
        .setRotation({ x: q.x, y: q.y, z: q.z, w: q.w })
        .setFriction(0.45)
        .setRestitution(0.04));
    for (const s of [-1, 1]) {
      const wc = mid.clone().addScaledVector(nrm, wallH / 2);
      wc.x = s * (halfWidth + 0.015);
      this.world.createCollider(
        this.R.ColliderDesc.cuboid(0.015, wallH, len / 2)
          .setTranslation(wc.x, wc.y, wc.z)
          .setRotation({ x: q.x, y: q.y, z: q.z, w: q.w })
          .setFriction(0.35)
          .setRestitution(0.05));
    }
  }

  // ---------- 罩内球 ----------
  addDomeBall(pos, quat) {
    const body = this.world.createRigidBody(
      this.R.RigidBodyDesc.dynamic()
        .setTranslation(pos.x, pos.y, pos.z)
        .setRotation({ x: quat.x, y: quat.y, z: quat.z, w: quat.w })
        .setLinearDamping(this._dampLin != null ? this._dampLin : PHYS.ball.linearDamping)
        .setAngularDamping(this._dampAng != null ? this._dampAng : PHYS.ball.angularDamping)
        // 罩内球有球面约束兜底，不开 CCD（一百多颗球开 CCD 太贵）；滑道球在 releaseToChute 里单独打开
        .setCcdEnabled(false));
    this.world.createCollider(
      this.R.ColliderDesc.ball(this.ballR)
        .setDensity(PHYS.ball.density)
        .setFriction(PHYS.ball.friction)
        .setRestitution(PHYS.ball.restitution),
      body);
    const entry = { body };
    this.domeBalls.push(entry);
    return entry;
  }

  removeDomeBall(entry) {
    const i = this.domeBalls.indexOf(entry);
    if (i >= 0) this.domeBalls.splice(i, 1);
    this.world.removeRigidBody(entry.body);
  }

  // 取一颗罩内的球（挑最高的那颗）
  takeTopDomeBall() {
    if (!this.domeBalls.length) return null;
    let best = 0;
    for (let i = 1; i < this.domeBalls.length; i++) {
      if (this.domeBalls[i].body.translation().y > this.domeBalls[best].body.translation().y) best = i;
    }
    return this.domeBalls[best];
  }

  // 管口掉进来一颗球（从管道末端落到罩内）
  spawnPipeBall(pos, vel) {
    const q = new THREE.Quaternion();
    const entry = this.addDomeBall(pos, q);
    entry.body.setLinvel({ x: vel.x, y: vel.y, z: vel.z }, true);
    entry.body.setAngvel({ x: (this.rand() - 0.5) * 3, y: (this.rand() - 0.5) * 3, z: (this.rand() - 0.5) * 3 }, true);
    return entry;
  }

  // ---------- 搅拌桨 ----------
  // 停桨之后把罩内球的阻尼调高，球堆才会在一秒内真正落定（125 颗球靠求解器自己收敛太慢）
  _setDamping(lin, ang) {
    this._dampLin = lin; this._dampAng = ang;
    for (const e of this.domeBalls) {
      e.body.setLinearDamping(lin);
      e.body.setAngularDamping(ang);
    }
  }

  startMixer() {
    this._setDamping(PHYS.ball.linearDamping, PHYS.ball.angularDamping);
    this.mixerTarget = PHYS.mixer.spin;
  }

  stopMixer() {
    this.mixerTarget = 0;
    // 球罩换成真正的 trimesh 碰撞体之后，球堆靠接触求解器就能自己落定，
    // 不再需要把阻尼调高去"糊住"它（实测常态阻尼下 3 秒内平均速度就降到 0.0001 m/s）
    this._setDamping(PHYS.ball.linearDamping, PHYS.ball.angularDamping);
  }

  // 搅一下：每颗球吃一个随机冲量 + 随机扭矩（球会自己滚起来）
  // amount=1 是"起手一搅"，扭蛋过程中还会每隔一小段时间补一下，球才会真的飞起来
  agitate(amount = 1) {
    for (const e of this.domeBalls) {
      const b = e.body;
      const m = b.mass();
      const dv = 1.15 * amount;
      b.applyImpulse({
        x: (this.rand() - 0.5) * dv * m,
        y: (0.75 + this.rand() * 1.35) * amount * m,
        z: (this.rand() - 0.5) * dv * m,
      }, true);
      b.applyTorqueImpulse({
        x: (this.rand() - 0.5) * 0.012,
        y: (this.rand() - 0.5) * 0.008,
        z: (this.rand() - 0.5) * 0.012,
      }, true);
    }
  }

  // ---------- 出货滑道 ----------
  // 把一颗罩内的球搬到滑道起点，变成真正会滚的刚体
  releaseToChute(entry) {
    if (!entry) return null;
    const i = this.domeBalls.indexOf(entry);
    if (i >= 0) this.domeBalls.splice(i, 1);
    const b = entry.body;
    const s = this.chuteStart;
    b.setTranslation({ x: s.x, y: s.y + this.ballR + 0.006, z: s.z + 0.02 }, true);
    b.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true);
    b.setLinvel({ x: 0, y: 0, z: PHYS.chute.startSpeed }, true);
    b.setAngvel({ x: (this.rand() - 0.5) * 4, y: (this.rand() - 0.5) * 4, z: (this.rand() - 0.5) * 4 }, true);
    b.enableCcd(true);            // 滑道球要穿过门洞，开 CCD 防止穿模
    this.chute = { body: b, age: 0, done: false };
    return this.chute;
  }

  // 滑道球的状态：停稳了吗 / 走到哪了
  chuteState() {
    if (!this.chute || this.chute.done) return { ready: false, age: 0, speed: 0, spin: 0, z: -99 };
    const v = this.chute.body.linvel();
    const w = this.chute.body.angvel();
    const speed = Math.hypot(v.x, v.y, v.z);
    const spin = Math.hypot(w.x, w.y, w.z);
    const z = this.chute.body.translation().z;
    const settled = this.chute.age > 0.55 && speed < PHYS.dispense.settleSpeed && spin < PHYS.dispense.settleSpin;
    return { ready: settled, age: this.chute.age, speed, spin, z };
  }

  // 兜底 / 收尾：把滑道球吸到托盘停点
  snapChuteToTray() {
    if (!this.chute || this.chute.done) return;
    const t = this.trayStop;
    const b = this.chute.body;
    b.setTranslation({ x: t.x, y: t.y, z: t.z }, true);
    b.setLinvel({ x: 0, y: 0, z: 0 }, true);
    b.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.chute.done = true;          // 之后由 focus 的高模球接管
    this.world.removeRigidBody(b);
  }

  // ---------- 每帧 ----------
  update(dt) {
    if (!this.world || !this.mixerBody) return;
    this.accumulator += Math.min(dt, PHYS.maxCatchup);
    let steps = 0;
    while (this.accumulator >= PHYS.timestep && steps < PHYS.maxSteps) {
      this._step(PHYS.timestep);
      this.accumulator -= PHYS.timestep;
      steps++;
    }
    if (steps >= PHYS.maxSteps) this.accumulator = 0;   // 掉帧太狠就丢掉欠账，别越攒越多
  }

  _step(h) {
    // 搅拌桨转速（加速 / 减速）
    const target = this.mixerTarget;
    const rate = Math.abs(target) > Math.abs(this.mixerSpin)
      ? PHYS.mixer.spin / PHYS.mixer.spinUp
      : PHYS.mixer.spin / PHYS.mixer.spinDown;
    if (this.mixerSpin < target) this.mixerSpin = Math.min(target, this.mixerSpin + rate * h);
    else if (this.mixerSpin > target) this.mixerSpin = Math.max(target, this.mixerSpin - rate * h);
    // 桨叶停转后就不再每步写运动学位姿了：一直写会让 Rapier 把整片球堆当成"被运动物体碰到"而无法休眠
    if (this.mixerSpin !== 0) {
      this.mixerAngle += this.mixerSpin * h;
      this._q.setFromAxisAngle(UP, this.mixerAngle);
      this.mixerBody.setNextKinematicRotation(this._q);
    }

    this.world.step();

    this._constrainDome();

    if (this.chute && !this.chute.done) this.chute.age += h;
  }

  // 兜底：球罩内壁和托盘面现在都是真正的静态碰撞体，正常情况下这里什么都不做。
  // 只有球真的穿出去了（球心越过理论极限 escape 以上 / 掉到托盘面以下）才把它捞回来。
  _constrainDome() {
    const c = this.domeCenter;
    const lim = this.domeR - this.ballR;
    const maxL = lim + PHYS.dome.escape;
    const floorY = this.domeFloor + this.ballR;
    for (const e of this.domeBalls) {
      const b = e.body;
      if (b.isSleeping()) continue;
      const t = b.translation();
      const dx = t.x - c.x, dy = t.y - c.y, dz = t.z - c.z;
      const L = Math.hypot(dx, dy, dz);
      let px = t.x, py = t.y, pz = t.z;
      let moved = false;
      if (L > maxL && L > 1e-6) {
        const k = (lim - 0.01) / L;
        px = c.x + dx * k; py = c.y + dy * k; pz = c.z + dz * k;
        moved = true;
      }
      if (py < floorY - PHYS.dome.escape) {
        py = floorY + 0.005;
        moved = true;
      }
      if (moved) {
        const v = b.linvel();
        b.setTranslation({ x: px, y: py, z: pz }, true);
        b.setLinvel({ x: v.x * 0.3, y: v.y * 0.3, z: v.z * 0.3 }, true);
      }
    }
  }
}
