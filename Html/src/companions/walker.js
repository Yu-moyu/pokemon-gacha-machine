import * as THREE from 'three';

const v = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const TAU = Math.PI * 2;
const pick = list => list[Math.floor(Math.random() * list.length)];

// 平台上的游走者：在自己的椭圆活动区里随机挑点走过去，到了停一会儿再走。
// 椭圆是凸的，所以直线路径一定留在区内 —— 永远不会撞机器 / 输送带 / 托盘。
export class DeckWalker {
  constructor(actor, { zone, move, wait, idle = 'defaultwait01', idles = [], delay = 0, groundY = 0.006 }) {
    this.actor = actor;
    this.zone = zone;
    this.groundY = groundY;       // 平台台面 0.006；平台外的湿地面是 -0.11
    this.move = move;                 // 位移片段名（run01 / walk01）
    this.wait = wait;                 // 待机片段名
    this.idles = idles;               // 偶尔播的小动作
    this.target = v();
    this.offset = v();
    this.velocity = 0;
    this.timer = delay + 0.6 + Math.random() * 2;
    this.moving = false;
    this.special = null;
    this.specialTimer = 0;
    this.t = 0;
    actor.root.position.set(zone.cx, this.groundY, zone.cz);
    actor.targetYaw = actor.root.rotation.y = Math.random() * TAU;
  }

  // 椭圆内随机取点（面积均匀）
  pickTarget() {
    const z = this.zone;
    const a = Math.random() * TAU;
    const r = Math.sqrt(Math.random());
    this.target.set(z.cx + z.rx * r * Math.cos(a), this.groundY, z.cz + z.rz * r * Math.sin(a));
  }

  update(dt) {
    this.t += dt;
    const actor = this.actor;
    if (this.moving) {
      this.offset.copy(this.target).sub(actor.root.position).setY(0);
      const distance = this.offset.length();
      const heading = Math.atan2(this.offset.x, this.offset.z);
      const turn = Math.max(.25, Math.cos(heading - actor.root.rotation.y));
      this.velocity = THREE.MathUtils.damp(this.velocity, this.move.speed * turn, 5, dt);
      actor.play(this.move.clip, .3, Math.max(.35, this.velocity / this.move.speed));
      if (distance > 1e-3) {
        actor.targetYaw = heading;
        actor.root.position.addScaledVector(this.offset.normalize(), Math.min(distance, this.velocity * dt));
      }
      if (distance < .04) {
        actor.root.position.copy(this.target);
        this.velocity = 0;
        this.moving = false;
        this.timer = 2.4 + Math.random() * 4.2;
        actor.play(this.wait, .35);
      }
    } else {
      this.timer -= dt;
      if (this.special) {
        // 小动作要播完再回待机，否则下一帧就被待机片段顶掉了
        this.specialTimer -= dt;
        actor.play(this.special, .25, 1, true);
        if (this.specialTimer <= 0) this.special = null;
      } else if (this.timer <= 0) {
        if (this.idles.length && Math.random() < .45) {
          this.special = pick(this.idles);
          this.specialTimer = 1.0 + Math.random() * 1.1;
          actor.play(this.special, .25, 1, true);
        } else {
          this.pickTarget();
          this.moving = true;
        }
      } else {
        actor.play(this.wait, .35);
        actor.targetYaw += Math.sin(this.t * .6) * dt * .25;
      }
    }
    actor.update(dt);
  }
}
