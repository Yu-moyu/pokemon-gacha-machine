import * as THREE from 'three';
import { makeBallInstances } from './util.js';
import { settlePile, mulberry32 } from './art.js';

// ---------- 数量与速度 ----------
export const MAX_BELT = 16;       // 带上最多 16 颗（带子贯穿场景之后，6 颗只够铺一小段）
export const MAX_QUEUE = 5;       // 顶部管道最多排 5 颗，排满就停转
export const DOME_INIT = 125;     // 球罩里常驻这么多颗（球罩 R=0.80、球 r=0.105，约半罩）
const BELT_SPEED = 0.8;           // m/s，方向 +X（成品是 1.4；带子拉长到 30 多米，0.35 要走两分钟）
const TUBE_SPEED = 0.55;          // m/s
const QUEUE_GAP = 0.215;          // 排队相邻两球的中心距（管内球半径 0.10）
const QUEUE_HEAD = 0.30;          // 队首离管口多远
const SPAWN_PERIOD = 1.5;         // 0.8 m/s × 1.5 s ≈ 1.2 m 一颗
const BELT_GEO_X0 = -46;          // 延长段左端（模型自带的那段只到 x=-6.6）
const BELT_SPAWN_X = -30;         // 球从这里出现：已经在雾里，看不到"凭空冒出来"
const STOP_TIME = 0.6;            // 排满后 0.6 s 内平滑降速到 0
const ENTER_TIME = 0.22;          // 滚进提升塔进料口
const HIDE_TIME = 0.38;           // 在塔里"提升"的时间（看不见）
const RIB_SPACING = 0.36;
const PIPE_TRAVEL = 0.28;         // 队首球沿管道走到管口的时间
const UP = new THREE.Vector3(0, 1, 0);
const AXIS_X = new THREE.Vector3(1, 0, 0);
const AXIS_Z = new THREE.Vector3(0, 0, 1);

export class Conveyor {
  constructor({ scene, A, loGltf, physics, world }) {
    this.scene = scene;
    this.world = world || null;
    this.A = A;
    this.physics = physics;
    this.BR = A.ball.r;
    this.beltTop = A.belt.top;
    this.beltZ = A.belt.z;
    this.x0 = A.belt.x0;
    this.x1 = A.belt.x1;
    this.tubeR = A.pipe.ballR;

    this.speed = 0;
    this.spawnTimer = 0;
    this.balls = [];      // belt / enter / hidden / tube
    this.queue = [];      // 顶部排队的球
    this.falling = [];    // 从管口掉进球罩的球（还没交给物理的那一段）
    this.random = mulberry32(20261206);
    this.chuteFocus = false;   // 滑道球交给 focus 的高模球显示时为 true

    this.inst = makeBallInstances(loGltf, 220);
    scene.add(this.inst.group);

    // 管道折线 + 弧长表
    this.pts = A.pipe.path.map(p => new THREE.Vector3(p[0], p[1], p[2]));
    this.cum = [0];
    for (let i = 1; i < this.pts.length; i++) {
      this.cum.push(this.cum[i - 1] + this.pts[i].distanceTo(this.pts[i - 1]));
    }
    this.pipeLen = this.cum[this.cum.length - 1];

    // 传送带筋条（实例化，跟着带速走）
    this.ribX0 = BELT_GEO_X0;
    this.ribN = Math.floor((this.x1 - this.ribX0) / RIB_SPACING);
    this.ribSpan = this.ribN * RIB_SPACING;
    this.ribOff = 0;
    this.ribs = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.026, 0.02, 0.34),
      new THREE.MeshStandardMaterial({ color: 0x4a4a52, roughness: 0.5, metalness: 0.2 }),
      this.ribN);
    this.ribs.receiveShadow = true;
    this.ribs.frustumCulled = false;
    scene.add(this.ribs);
    this._dm = new THREE.Object3D();
    this._writeRibs();

    // ---------- 贯穿场景的延长段 ----------
    // 模型自带的输送带只到 x=-6.6（平台半径 3.4，再往左就是空的）。成品里带子是从画面外一路伸进来的，
    // 所以这里从 x=-6.6 往左再接一段到 x=-46：柜体 + 台面 + 带面 + 前后导轨 + 筋条 + 落地支腿。
    // 材质直接借用模型里对应部件的，风格保持一致。
    this._buildExtension();
    // ---------- 输送带和场景的互动 ----------
    // ① 提升塔进料口的铜挡板：球进去时掀起，塔身铜箍闪一下（成品 feed-supply.js 的 entranceGate）
    // ② 沿前导轨的能量灯带：带子转的时候光斑往前流，顶部排满停转时暗下去
    this._buildGateAndStrip();
    // 球罩里的球堆：位置交给物理接管（同一份数组，罩内球永远 30 颗左右）
    this.dome = physics.domeBalls;
    const dc = new THREE.Vector3(A.dome.center[0], A.dome.center[1], A.dome.center[2]);
    this._dc = dc;
    for (const p of settlePile(DOME_INIT, this.BR, dc, A.dome.r, A.dome.floor)) {
      physics.addDomeBall(p, this._randQuat());
    }

    // 开局预置：带上 3 颗、顶部 2 颗，一进页面就是"在运转"的样子
    for (const x of [-1.4, -2.6, -3.8, -5.0, -6.2, -7.4, -8.6, -9.8, -11.0, -12.2]) {
      this.balls.push({ state: 'belt', x, z: this.beltZ + (this.random() - 0.5) * 0.08, angle: 0 });
    }
    for (let k = 0; k < 2; k++) this.queue.push(this._newTubeBall(this.queueS(k)));

    // 每帧复用的临时量
    this._v = new THREE.Vector3();
    this._v2 = new THREE.Vector3();
    this._q = new THREE.Quaternion();
    this._q2 = new THREE.Quaternion();
    this._q3 = new THREE.Quaternion();
    this._m = new THREE.Matrix4();
  }


  // ---------- 贯穿场景的延长段 ----------
  _buildExtension() {
    const A = this.A, world = this.world;
    if (!world) return;
    const x1 = A.belt.x0, x0 = BELT_GEO_X0;
    const L = x1 - x0, xc = (x0 + x1) / 2;
    const top = A.belt.top, z = A.belt.z;
    const pick = (name, fallback) => {
      const o = world.getObjectByName(name);
      return o && o.material && !Array.isArray(o.material) ? o.material : fallback;
    };
    const std = (color, metalness, roughness) => new THREE.MeshStandardMaterial({ color, metalness, roughness });
    const rubber = pick('CV_Belt', std(0x24262c, 0.1, 0.8));
    const brass = pick('CV_RailB', std(0xb08d4a, 0.9, 0.3));
    const steel = pick('CV_BeltStay_0', std(0x3a3d44, 0.7, 0.45));
    const counter = pick('CV_Counter', std(0x1b2a44, 0.2, 0.6));
    const counterTop = pick('CV_CounterTop', brass);
    const group = new THREE.Group();
    group.name = 'ConveyorExtension';
    const add = (geo, material, x, y, zz, name) => {
      const m = new THREE.Mesh(geo, material);
      m.position.set(x, y, zz);
      m.name = name;
      m.castShadow = true;
      m.receiveShadow = true;
      group.add(m);
      return m;
    };
    add(new THREE.BoxGeometry(L, 0.47, 0.44), counter, xc, 0.295, z, 'CV_ExtCounter');
    add(new THREE.BoxGeometry(L, 0.03, 0.46), counterTop, xc, 0.545, z, 'CV_ExtCounterTop');
    add(new THREE.BoxGeometry(L, 0.06, 0.36), rubber, xc, top - 0.03, z, 'CV_ExtBelt');
    add(new THREE.BoxGeometry(L, 0.07, 0.02), brass, xc, top - 0.02, z - 0.19, 'CV_ExtRailB');
    add(new THREE.BoxGeometry(L, 0.034, 0.014), brass, xc, top - 0.012, z + 0.187, 'CV_ExtRailF');
    // 平台外没有甲板，柜体底在 y=0、湿地面在 y=-0.11：每 2.4 m 加一条落地支腿
    const legs = [];
    for (let x = x1 - 1.2; x > x0; x -= 2.4) legs.push(x);
    const legMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.14, 0.16, 0.40), steel, legs.length);
    const dm = new THREE.Object3D();
    legs.forEach((x, i) => { dm.position.set(x, -0.05, z); dm.updateMatrix(); legMesh.setMatrixAt(i, dm.matrix); });
    legMesh.castShadow = true; legMesh.receiveShadow = true; legMesh.frustumCulled = false;
    group.add(legMesh);
    // 筋条下面的托架（和模型里的 CV_BeltStay 同尺寸，每 0.7 m 一条）
    const n = Math.floor(L / 0.7);
    const stay = new THREE.InstancedMesh(new THREE.BoxGeometry(0.04, 0.028, 0.38), steel, n);
    for (let i = 0; i < n; i++) { dm.position.set(x0 + 0.4 + i * 0.7, 0.556, z); dm.updateMatrix(); stay.setMatrixAt(i, dm.matrix); }
    stay.receiveShadow = true; stay.frustumCulled = false;
    group.add(stay);
    this.scene.add(group);
    this.extension = group;
  }

  // ---------- 进料口挡板 + 能量灯带 ----------
  _buildGateAndStrip() {
    const A = this.A, world = this.world;
    const top = A.belt.top, z = A.belt.z;
    // 挡板：铰链在进料口上沿，球从下面把它顶起来
    this.gateT = 0;
    this.gate = new THREE.Group();
    this.gate.position.set(this.x1 + 0.03, top + 0.25, z);
    const flap = new THREE.Mesh(
      new THREE.BoxGeometry(0.012, 0.22, 0.34),
      new THREE.MeshStandardMaterial({ color: 0xc79a47, metalness: 0.8, roughness: 0.28 }));
    flap.position.y = -0.11;
    flap.castShadow = true;
    this.gate.add(flap);
    this.scene.add(this.gate);
    // 塔身铜箍：球进去时闪一下
    this.band = null;
    const band = world && world.getObjectByName('CV_TowerBand');
    if (band && band.material && !Array.isArray(band.material)) {
      band.material = band.material.clone();
      band.material.emissive = new THREE.Color('#7fe9ff');
      band.material.emissiveIntensity = 0;
      this.band = band;
    }
    // 能量灯带：贴在前面板导轨上的一整条发光带，贴图是一段一段的光斑
    const L = this.x1 - BELT_GEO_X0;
    const c = document.createElement('canvas');
    c.width = 64; c.height = 4;
    const g = c.getContext('2d');
    const grd = g.createLinearGradient(0, 0, 64, 0);
    grd.addColorStop(0.00, 'rgba(0,0,0,1)');
    grd.addColorStop(0.55, 'rgba(0,0,0,1)');
    grd.addColorStop(0.80, 'rgba(255,255,255,1)');
    grd.addColorStop(0.95, 'rgba(255,255,255,1)');
    grd.addColorStop(1.00, 'rgba(0,0,0,1)');
    g.fillStyle = grd;
    g.fillRect(0, 0, 64, 4);
    this.stripTex = new THREE.CanvasTexture(c);
    this.stripTex.wrapS = THREE.RepeatWrapping;
    this.stripTex.repeat.set(L / 1.4, 1);
    this.stripTex.colorSpace = THREE.SRGBColorSpace;
    this.strip = new THREE.Mesh(
      new THREE.BoxGeometry(L, 0.016, 0.006),
      new THREE.MeshBasicMaterial({ map: this.stripTex, toneMapped: false }));
    this.strip.position.set((BELT_GEO_X0 + this.x1) / 2, top - 0.012, z + 0.196);
    this.strip.name = 'ConveyorEnergyStrip';
    this.scene.add(this.strip);
  }

  _randQuat() {
    return new THREE.Quaternion().setFromEuler(new THREE.Euler(
      this.random() * Math.PI, this.random() * Math.PI * 2, this.random() * Math.PI));
  }

  // 管道里的一颗球：up 是管道的"上方"参考，roll 是绕横轴的自转角
  _newTubeBall(s) {
    return {
      state: 'tube', s, delay: 0,
      up: new THREE.Vector3(0, 0, 1),
      roll: 0,
      q0: new THREE.Quaternion().setFromAxisAngle(UP, this.random() * Math.PI * 2),
    };
  }

  _writeRibs() {
    const dm = this._dm;
    for (let i = 0; i < this.ribN; i++) {
      dm.position.set(this.ribX0 + ((i * RIB_SPACING + this.ribOff) % this.ribSpan), this.beltTop + 0.008, this.beltZ);
      dm.updateMatrix();
      this.ribs.setMatrixAt(i, dm.matrix);
    }
    this.ribs.instanceMatrix.needsUpdate = true;
  }

  // ---------- 管道上的位置 ----------
  queueS(k) { return this.pipeLen - QUEUE_HEAD - k * QUEUE_GAP; }

  at(s) {
    const f = Math.min(this.pts.length - 1.001, Math.max(0, s / this.pipeLen * (this.pts.length - 1)));
    const i = Math.floor(f);
    return this.pts[i].clone().lerp(this.pts[i + 1], f - i);
  }

  tanAt(s) {
    const f = Math.min(this.pts.length - 1.001, Math.max(0, s / this.pipeLen * (this.pts.length - 1)));
    const i = Math.floor(f);
    return this.pts[i + 1].clone().sub(this.pts[i]).normalize();
  }

  // ---------- 出货：队首掉进球罩 ----------
  // 管口外面其实在球罩玻璃外面，所以球要落在罩内（沿"管口 → 罩心"方向往里挪一点）
  domeEntry() {
    const p = this.at(this.pipeLen);
    const d = p.clone().sub(this._dc).normalize();
    return this._dc.clone().addScaledVector(d, this.A.dome.r - this.BR - 0.02);
  }

  releaseFront() {
    if (!this.queue.length) return null;
    const s0 = this.queue[0].s;
    this.queue.shift();
    this.queue.forEach((q, k) => { q.delay = k * 0.05; });
    this.falling.push({ s0, t: 0 });
    return this.at(s0);
  }

  // ---------- 出货：从罩里挑一颗球，放到滑道起点 ----------
  takeFromDome() {
    const entry = this.physics.takeTopDomeBall();
    if (!entry) return null;
    const chute = this.physics.releaseToChute(entry);
    this.chuteFocus = false;
    return chute;
  }

  // 滑道球交给 focus 的高模球显示（低模实例暂时不画，避免 z-fighting）
  focusOwnsChute() {
    this.chuteFocus = true;
    return this.physics.chute;
  }

  // 摇一摇：物理接管后由搅拌桨 + 随机冲量负责
  jiggleDome() {
    this.physics.agitate(1);
  }

  info() {
    let belt = 0, pipe = 0;
    for (const b of this.balls) { if (b.state === 'belt') belt++; else pipe++; }
    return {
      belt, pipe, queue: this.queue.length, dome: this.dome.length,
      falling: this.falling.length, speed: +this.speed.toFixed(3),
      total: this.balls.length + this.queue.length + this.dome.length + this.falling.length,
    };
  }

  // ---------- 每帧 ----------
  update(dt) {
    const BR = this.BR;
    const inPipe = this.balls.filter(b => b.state !== 'belt').length;

    // 1) 带速：顶部排满 5 颗 → 0.6 s 内平滑降到 0；少一颗就恢复
    const target = (this.queue.length + inPipe) >= MAX_QUEUE ? 0 : BELT_SPEED;
    const accel = BELT_SPEED / STOP_TIME;
    if (this.speed < target) this.speed = Math.min(target, this.speed + accel * dt);
    else this.speed = Math.max(target, this.speed - accel * dt);

    // 2) 筋条 + 能量灯带（光斑跟着带速往前流；停转时暗下去）
    if (this.speed > 0) {
      this.ribOff = (this.ribOff + this.speed * dt) % this.ribSpan;
      this._writeRibs();
    }
    if (this.strip) {
      const k = this.speed / BELT_SPEED;
      this.stripTex.offset.x -= (this.speed * dt) / 1.4;
      this.strip.material.color.setRGB(0.10 + 0.30 * k, 0.26 + 0.74 * k, 0.30 + 0.80 * k);
    }
    // 进料口挡板：球进去时掀起，随后慢慢落回；塔身铜箍跟着闪一下
    if (this.gate) {
      this.gateT = Math.max(0, this.gateT - dt / 0.55);
      const e = this.gateT > 0.75 ? (1 - this.gateT) / 0.25 : Math.min(1, this.gateT / 0.75);
      this.gate.rotation.z = 1.25 * e;
      if (this.band) this.band.material.emissiveIntensity = 2.4 * e;
    }

    // 3) 生成新球（从左侧画外来）
    this.spawnTimer += dt;
    if (this.spawnTimer >= SPAWN_PERIOD) {
      this.spawnTimer = 0;
      const nBelt = this.balls.filter(b => b.state === 'belt').length;
      if (nBelt < MAX_BELT && this.queue.length + inPipe < MAX_QUEUE && this.speed > 0.02) {
        this.balls.push({
          state: 'belt', x: BELT_SPAWN_X,
          z: this.beltZ + (this.random() - 0.5) * 0.08, angle: 0,
        });
      }
    }

    // 4) 带上的球：沿 +X 走，同时绕水平横轴无滑动滚动
    //    （前进方向 +X、接触面法线 +Y → 角速度 = v/r，轴 = ŷ × x̂ = -ẑ）
    for (let i = this.balls.length - 1; i >= 0; i--) {
      const b = this.balls[i];
      if (b.state !== 'belt') continue;
      b.x += this.speed * dt;
      b.angle -= (this.speed * dt) / BR;
      if (b.x >= this.x1 - 0.14) {
        b.state = 'enter'; b.t = 0; b.x0 = b.x;
        this.gateT = 1;                       // 球顶开进料口挡板
        if (this.onBallEnter) this.onBallEnter(b);
      }
    }

    // 5) 管里的球按弧长排位：槽位 = 已排队数 + 自己前面还有几颗
    const tubeList = this.balls.filter(b => b.state === 'tube').sort((a, b) => b.s - a.s);
    tubeList.forEach((b, rank) => {
      b.slot = this.queue.length + rank;
      b.sTarget = this.queueS(Math.min(b.slot, MAX_QUEUE));
    });

    for (let i = this.balls.length - 1; i >= 0; i--) {
      const b = this.balls[i];
      if (b.state === 'enter') {
        b.t += dt / ENTER_TIME;
        b.x = b.x0 + (0.24) * Math.min(1, b.t);
        if (b.t >= 1) { b.state = 'hidden'; b.t = 0; }
      } else if (b.state === 'hidden') {
        b.t += dt / HIDE_TIME;
        if (b.t >= 1) { b.state = 'tube'; b.s = 0; Object.assign(b, this._newTubeBall(0)); }
      } else if (b.state === 'tube') {
        const sT = b.sTarget != null ? b.sTarget : this.pipeLen;
        const sPrev = b.s;
        b.s = Math.min(sT, b.s + TUBE_SPEED * dt);
        b.roll += (b.s - sPrev) / this.tubeR;      // 无滑动：滚转角 = 走过距离 / 半径
        if (b.s >= sT - 1e-6 && b.slot < MAX_QUEUE) {
          this.balls.splice(i, 1);
          this.queue.push(this._newTubeBall(b.s));
        }
      }
    }

    // 6) 排队球归位（前移时逐颗错开 0.05 s）
    this.queue.forEach((b, k) => {
      const sT = this.queueS(k);
      if (b.delay > 0) { b.delay -= dt; return; }
      const sPrev = b.s;
      b.s += (sT - b.s) * Math.min(1, dt * 14);
      b.roll += (b.s - sPrev) / this.tubeR;
    });

    // 7) 掉进球罩的球：先沿管道滑到管口，再交给物理落进罩里
    for (let i = this.falling.length - 1; i >= 0; i--) {
      const f = this.falling[i];
      f.t += dt;
      if (f.t >= PIPE_TRAVEL) {
        const entry = this.physics.spawnPipeBall(this.domeEntry(), { x: 0, y: -0.25, z: 0 });
        entry.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
        this.falling.splice(i, 1);
      }
    }

    // 8) 提交实例矩阵
    let n = 0;

    for (const b of this.balls) {
      if (b.state === 'belt' || b.state === 'enter') {
        this._q.setFromAxisAngle(AXIS_Z, b.angle);
        this.inst.set(n++, new THREE.Vector3(b.x, this.beltTop + BR, b.z), this._q, BR);
      }
    }
    for (const b of this.balls) {
      if (b.state !== 'tube') continue;
      this._tubeQuat(b);
      this.inst.set(n++, this.at(b.s), this._q3, this.tubeR);
    }
    for (const b of this.queue) {
      this._tubeQuat(b);
      this.inst.set(n++, this.at(b.s), this._q3, this.tubeR);
    }
    for (const f of this.falling) {
      const k = Math.min(1, f.t / PIPE_TRAVEL);
      const p = this.at(f.s0 + (this.pipeLen - f.s0) * k);
      if (k > 0.7) p.lerp(this.domeEntry(), (k - 0.7) / 0.3);   // 最后一段钻进罩里
      this._q.setFromAxisAngle(AXIS_X, f.t * 5.0);
      this.inst.set(n++, p, this._q, BR);
    }
    // 罩内球：位置 / 旋转全部来自刚体
    for (const e of this.dome) {
      const t = e.body.translation();
      const r = e.body.rotation();
      this._v.set(t.x, t.y, t.z);
      this._q.set(r.x, r.y, r.z, r.w);
      this.inst.set(n++, this._v, this._q, BR);
    }
    // 滑道球：交给 focus 高模球显示期间不画低模实例
    const ch = this.physics.chute;
    if (ch && !ch.done && !this.chuteFocus) {
      const t = ch.body.translation();
      const r = ch.body.rotation();
      this._v.set(t.x, t.y, t.z);
      this._q.set(r.x, r.y, r.z, r.w);
      this.inst.set(n++, this._v, this._q, BR);
    }
    this.inst.commit(n);
  }

  // 管内球的姿态：绕"水平且垂直于前进方向"的轴滚动（角速度 = 线速度 / 半径）
  _tubeQuat(b) {
    const tan = this.tanAt(b.s);
    // 管道"上方"参考方向：始终垂直于切线（切线竖直时沿用上一个）
    b.up.addScaledVector(tan, -b.up.dot(tan));
    if (b.up.lengthSq() < 1e-6) b.up.set(0, 0, 1);
    b.up.normalize();
    const axis = this._v.crossVectors(b.up, tan).normalize();
    this._m.makeBasis(axis, b.up, tan);
    this._q.setFromRotationMatrix(this._m);
    this._q2.copy(this._q).invert();
    this._q3.setFromAxisAngle(AXIS_X, b.roll);
    this._q.multiply(this._q3).multiply(this._q2).multiply(b.q0);
    this._q3.copy(this._q);         // 结果放到 _q3 供调用方使用
  }
}
