import * as THREE from 'three';

const v = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const rand = (a, b) => a + Math.random() * (b - a);
const pick = list => list[Math.floor(Math.random() * list.length)];
const easeOut = t => 1 - (1 - t) * (1 - t);
const easeIn = t => t * t;

// 梦幻来访：抄成品 mew-visitor.js 的四段 hidden → arriving → visiting → departing。
// 成品是"凭空出现 / 消失"，用户要求"让梦幻飞在空中"，所以改成真的从画外飞进来、
// 绕到球罩旁边悬停、再飞出去，全程在空中；串门频率也调高：
//   首次 4~7 s（原 9 s），之后每 12~20 s 来一次（原 44 s），每次待 9~14 s。
// 飞行高度压在默认机位的画面上沿以内（相机只比水平线高约 5°，距离 D 处可见高度 < 3.46 + 0.09 D）。
// 悬停点选在机器两侧的斜前方，不挡球罩 / 面板 / 出货口。
const ROUTES = [
  {
    // 从左后方进来，停在球罩左前方
    enter: [[-9.5, 3.0, -0.5], [-5.0, 2.6, 0.6], [-2.8, 2.2, 1.4]],
    hover: [-1.15, 1.95, 1.85],
    exit: [[-2.6, 2.3, 2.4], [-5.2, 2.8, 2.2], [-9.5, 3.3, 1.0]],
  },
  {
    // 从右后方进来，停在机器右前方（问号盒上方）
    enter: [[9.5, 3.0, -0.5], [5.2, 2.6, 0.4], [3.2, 2.2, 1.0]],
    hover: [2.60, 2.00, 1.20],
    exit: [[3.4, 2.4, 2.0], [6.0, 2.9, 2.0], [10.0, 3.4, 0.8]],
  },
];

export class MewVisitor {
  constructor(actor, { camera = null, first = [4, 7], away = [12, 20], stay = [9, 14] } = {}) {
    this.actor = actor;
    this.camera = camera;
    this.first = first;
    this.away = away;
    this.stay = stay;
    this.state = 'hidden';
    this.timer = rand(...first);
    this.t = 0;
    this.loop = 0;
    this.greet = 0;
    this.progress = 0;
    this.lean = 0;
    this.pos = v(0, 3, 0);
    this.tangent = v();
    this.hover = v();
    this.curveIn = null;
    this.curveOut = null;
    // 飞行时要前倾：先转 yaw 再绕自身 X 轴倾（'YXZ' 才是"先偏航后俯仰"）
    actor.root.rotation.order = 'YXZ';
    actor.root.visible = false;
    actor.root.position.copy(this.pos);
  }

  start() {
    const route = pick(ROUTES);
    this.route = route;
    this.hover.fromArray(route.hover);
    this.curveIn = new THREE.CatmullRomCurve3([...route.enter.map(p => v(...p)), this.hover.clone()]);
    this.state = 'arriving';
    this.progress = 0;
    this.loop = 0;
    this.actor.root.visible = true;
    this.actor.play('defaultwait01', .3);
  }

  update(dt) {
    this.t += dt;
    const actor = this.actor;
    if (this.state === 'hidden') {
      this.timer -= dt;
      if (this.timer <= 0) this.start();
      return;
    }
    let lean = 0;
    if (this.state === 'arriving') {
      this.progress = Math.min(1, this.progress + dt / 3.2);
      const e = easeOut(this.progress);
      this.curveIn.getPointAt(e, this.pos);
      this.curveIn.getTangentAt(e, this.tangent);
      actor.targetYaw = Math.atan2(this.tangent.x, this.tangent.z);
      lean = .32 * (1 - this.progress);
      if (this.progress >= 1) {
        this.state = 'visiting';
        this.timer = rand(...this.stay);
        this.loop = 0;
        this.greet = 1.2;
      }
    } else if (this.state === 'visiting') {
      this.timer -= dt;
      this.loop += dt;
      // 悬停：上下浮动 + 绕一个小圈（loop = 0 时偏移为 0，不会跳）
      this.pos.copy(this.hover);
      this.pos.y += Math.sin(this.loop * 1.6) * .07;
      this.pos.x += Math.sin(this.loop * .8) * .10;
      this.pos.z += (Math.cos(this.loop * .8) - 1) * .10;
      if (this.camera) {
        const base = Math.atan2(this.camera.position.x - this.pos.x, this.camera.position.z - this.pos.z);
        actor.targetYaw = base + Math.sin(this.loop * .5) * .25;
      }
      if (this.greet > 0) { this.greet -= dt; actor.play('notice01', .2, 1, true); }
      else actor.play('defaultwait01', .3);
      if (this.timer <= 0) {
        this.state = 'departing';
        this.progress = 0;
        // 从当前（带浮动偏移的）位置起飞，曲线才不会跳
        this.curveOut = new THREE.CatmullRomCurve3([this.pos.clone(), ...this.route.exit.map(p => v(...p))]);
      }
    } else {
      this.progress = Math.min(1, this.progress + dt / 3.4);
      const e = easeIn(this.progress);
      this.curveOut.getPointAt(e, this.pos);
      this.curveOut.getTangentAt(e, this.tangent);
      actor.targetYaw = Math.atan2(this.tangent.x, this.tangent.z);
      lean = .32 * this.progress;
      if (this.progress >= 1) {
        this.state = 'hidden';
        actor.root.visible = false;
        this.timer = rand(...this.away);
        return;
      }
    }
    this.lean += (lean - this.lean) * (1 - Math.exp(-dt * 6));
    actor.root.rotation.x = this.lean;
    actor.root.position.copy(this.pos);
    actor.update(dt);
  }
}
