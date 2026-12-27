import * as THREE from 'three';

const v = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
// 成品场景是我们的 4 倍，火花的抖动幅度 / 点光半径都按 1/4 缩
const S = 0.25;
const MAX_POINTS = 420;

let glowTex = null;
function glowTexture() {
  if (glowTex) return glowTex;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.22, 'rgba(255,224,150,0.8)');
  grad.addColorStop(0.55, 'rgba(255,160,60,0.25)');
  grad.addColorStop(1, 'rgba(255,120,20,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  glowTex = new THREE.CanvasTexture(c);
  glowTex.colorSpace = THREE.SRGBColorSpace;
  return glowTex;
}

// 机器上的小电路板（成品 background-companions.js:94 的 circuitPanel）
// 调用方要保证 position 在"表面 + 0.035 * scale"处：板子是有厚度的盒子，中心在 position。
export function circuitPanel(parent, position, normal, scale) {
  const group = new THREE.Group();
  group.name = 'Live service circuit / attached to existing cabinet';
  group.position.copy(position);
  group.quaternion.setFromUnitVectors(v(0, 0, 1), normal);
  group.scale.setScalar(scale);
  const brass = new THREE.MeshStandardMaterial({ color: 0xd9b46a, metalness: 0.55, roughness: 0.3, envMapIntensity: 1.4 });
  const board = new THREE.MeshStandardMaterial({ color: 0x1d5f59, metalness: 0.15, roughness: 0.55 });
  const black = new THREE.MeshStandardMaterial({ color: 0x252f32, roughness: 0.65 });
  function box(w, h, d, material, x, y, z) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    group.add(mesh);
    return mesh;
  }
  box(.56, .7, .07, brass, 0, 0, 0);
  box(.48, .62, .025, board, 0, 0, .048);
  box(.19, .22, .035, black, 0, 0, .075);
  for (const side of [-1, 1]) for (let i = 0; i < 4; i++) {
    box(.11, .014, .01, brass, side * .14, -.09 + i * .06, .08);
  }
  for (const x of [-.21, .21]) for (const y of [-.27, .27]) {
    const screw = new THREE.Mesh(new THREE.CylinderGeometry(.025, .025, .025, 8), brass);
    screw.rotation.x = Math.PI / 2;
    screw.position.set(x, y, .075);
    group.add(screw);
  }
  // 面板上的工作指示灯：跟着检修节奏闪
  const led = new THREE.Mesh(
    new THREE.SphereGeometry(.035, 8, 6),
    new THREE.MeshStandardMaterial({ color: 0x201a12, emissive: 0xffc247, emissiveIntensity: 0, roughness: .4 })
  );
  led.position.set(0, .18, .085);
  group.add(led);
  parent.add(group);
  group.userData.led = led;
  return {
    group,
    contact: position.clone().addScaledVector(normal, .1 * scale),
    led,
  };
}

// 检修电火花：加色线段 + 接触点光晕 + 一盏点光。
// 用户反馈"小磁怪的电击太短太小"，所以在成品的基础上加大：
//   · 主电弧 2 股 × 16 段（原 2 股 × 9 段），抖动幅度加倍
//   · 加 3 条从主电弧中段甩出去的分叉
//   · 火星 14 → 26 颗，飞得更远
//   · 接触点加一个加色光晕，点光半径 0.9 → 1.8 m
export class RepairSparks {
  constructor(parent, contact) {
    this.contact = contact;
    this.geometry = new THREE.BufferGeometry();
    this.positions = new Float32Array(MAX_POINTS * 3);
    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setDrawRange(0, 0);
    this.material = new THREE.LineBasicMaterial({
      color: new THREE.Color(5, 2.6, .6), transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending, toneMapped: false, fog: false,
    });
    this.lines = new THREE.LineSegments(this.geometry, this.material);
    this.lines.name = 'Intermittent circuit repair sparks';
    this.lines.frustumCulled = false;
    parent.add(this.lines);
    this.glow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glowTexture(), blending: THREE.AdditiveBlending, depthWrite: false,
      transparent: true, toneMapped: false, fog: false,
    }));
    this.glow.name = 'Repair spark glow';
    this.glow.position.copy(contact);
    this.glow.visible = false;
    parent.add(this.glow);
    this.light = new THREE.PointLight(0xffd789, 0, 1.8, 2);
    this.light.position.copy(contact).add(v(0, .02, .015));
    parent.add(this.light);
    this.start = v(); this.a = v(); this.b = v(); this.dir = v();
  }

  update(t, strength, hand) {
    this.lines.visible = strength > .01;
    this.glow.visible = strength > .01;
    this.light.intensity = strength * 2.6;
    if (strength <= .01) return;
    if (hand) hand.getWorldPosition(this.start); else this.start.copy(this.contact);
    this.glow.position.copy(this.contact);
    this.glow.material.opacity = Math.min(1, strength * 1.1);
    this.glow.scale.setScalar(.16 + strength * .22);
    const jitter = Math.floor(t * 24);
    const noise = n => Math.sin(n * 127.1 + jitter * 91.7);
    let count = 0;
    const segment = (a, b) => {
      if (count + 2 > MAX_POINTS) return;
      a.toArray(this.positions, count * 3); count++;
      b.toArray(this.positions, count * 3); count++;
    };
    // 主电弧：两股错开一点，看起来更粗
    for (let strand = 0; strand < 2; strand++) {
      this.a.copy(this.start);
      for (let i = 1; i <= 16; i++) {
        const u = i / 16, spread = Math.sin(u * Math.PI) * .16 * S + .010;
        this.b.lerpVectors(this.start, this.contact, u);
        this.b.x += spread * noise(i + strand * 37);
        this.b.y += spread * noise(i * 3 + strand * 71);
        this.b.z += spread * noise(i * 7 + strand * 113);
        segment(this.a, this.b);
        this.a.copy(this.b);
      }
    }
    // 分叉：从主电弧中段甩出去
    for (let branch = 0; branch < 3; branch++) {
      const u0 = .28 + branch * .24;
      this.a.lerpVectors(this.start, this.contact, u0);
      this.dir.set(noise(branch * 11 + 3), noise(branch * 17 + 5) * .6 + .4, noise(branch * 23 + 7));
      for (let i = 1; i <= 7; i++) {
        this.b.copy(this.a).addScaledVector(this.dir, .05 * S);
        this.b.x += .03 * S * noise(i + branch * 19);
        this.b.y += .03 * S * noise(i * 5 + branch * 29);
        this.b.z += .03 * S * noise(i * 9 + branch * 41);
        segment(this.a, this.b);
        this.a.copy(this.b);
      }
    }
    // 接触点溅出来的火星
    for (let i = 0; i < 26; i++) {
      const life = (t * (1.3 + (i % 3) * .2) + i * .071) % 1;
      this.a.set(Math.cos(i * 2.4) * life * .9 * S, Math.sin(i * 1.7) * life * .95 * S - life * life * .6 * S, Math.sin(i * 3.8) * life * .6 * S).add(this.contact);
      this.b.copy(this.a).add(v(noise(i) * .09 * S, -.07 * S, noise(i + 4) * .07 * S));
      segment(this.a, this.b);
    }
    this.geometry.setDrawRange(0, count);
    this.geometry.attributes.position.needsUpdate = true;
    this.material.opacity = strength;
  }
}

// 一只小磁怪维修工：rangeattack02_start → loop → end → defaultwait01
export class RepairWorker {
  constructor(actor, config, sparks, panel) {
    this.actor = actor;
    this.config = config;
    this.sparks = sparks;
    this.panel = panel;
    this.base = v(...config.root);
    this.hands = [];
    this.closest = v();
  }

  // 两只磁铁里离接触点更近的那只来打火花
  pickHand() {
    if (!this.hands.length) return null;
    let best = null, bestDist = Infinity;
    for (const hand of this.hands) {
      if (!hand) continue;
      hand.getWorldPosition(this.closest);
      const d = this.closest.distanceToSquared(this.sparks.contact);
      if (d < bestDist) { bestDist = d; best = hand; }
    }
    return best;
  }

  update(t, dt) {
    const actor = this.actor, config = this.config;
    const phase = (t + config.offset) % 12;
    const repair = phase >= 1.4 && phase < 6.8;
    const key = phase < 1.4 ? 'rangeattack02_start' : repair ? 'rangeattack02_loop'
      : phase < 8.5 ? 'rangeattack02_end' : 'defaultwait01';
    actor.play(key, .25, 1, key.endsWith('start') || key.endsWith('end'));
    actor.root.position.copy(this.base);
    actor.root.position.y += Math.sin(t * 1.8 + config.offset) * .016;
    actor.root.position.z += Math.sin(t * .65 + config.offset) * .014;
    actor.targetYaw = config.yaw + Math.sin(t * .55 + config.offset) * .04;
    actor.update(dt);
    actor.root.updateMatrixWorld(true);
    const edge = repair ? Math.min(1, (phase - 1.4) / .35, (6.8 - phase) / .4) : 0;
    const burst = .35 + .65 * Math.pow(Math.max(0, Math.sin((t + config.offset) * 18)), 2);
    this.sparks.update(t + config.offset, edge * burst, this.pickHand());
    if (this.panel?.led) {
      this.panel.led.material.emissiveIntensity = edge * burst * 2.2;
    }
  }
}
