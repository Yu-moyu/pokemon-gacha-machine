import * as THREE from 'three';

const v = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const TAU = Math.PI * 2;

// 电飞鼠：沿机器上方的闭合曲线绕圈滑翔。
// 轨道两侧压低（贴着机身高度从机器旁边过去），后方拉高，
// 正前方抬到画面外 —— 这样转一圈都不会挡住球罩 / 面板 / 出货口。
export class Flyer {
  constructor(actor, path, { speed = 1.5, clip = 'fi21_run01' } = {}) {
    this.actor = actor;
    this.speed = speed;
    this.clip = clip;
    this.curve = new THREE.CatmullRomCurve3(path.map(p => v(...p)), true, 'centripetal');
    this.curve.arcLengthDivisions = 320;
    this.curve.updateArcLengths();
    this.length = this.curve.getLength();
    this.distance = 0;
    this.tangent = v();
    this.ahead = v();
    this.bank = 0;
  }

  update(dt) {
    const actor = this.actor;
    this.distance = (this.distance + this.speed * dt) % this.length;
    const u = this.distance / this.length;
    this.curve.getPointAt(u, actor.root.position);
    this.curve.getTangentAt(u, this.tangent);
    this.curve.getTangentAt((u + .01) % 1, this.ahead);
    // 轻微的上下浮沉
    actor.root.position.y += Math.sin(u * TAU * 3) * .05;
    actor.targetYaw = Math.atan2(this.tangent.x, this.tangent.z);
    const turn = this.tangent.x * this.ahead.z - this.tangent.z * this.ahead.x;
    this.bank = THREE.MathUtils.damp(this.bank, THREE.MathUtils.clamp(-turn * 9, -.5, .5), 1.5, dt);
    actor.root.rotation.z = this.bank;
    actor.play(this.clip, .8, 1.25);
    actor.update(dt);
  }
}
