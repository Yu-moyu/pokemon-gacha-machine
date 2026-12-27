import * as THREE from 'three';
import { makePivot, attachToPivot, tween, easeInOut } from './util.js';
import { VIEW_MAIN, VIEW_PANEL } from './scene.js';
import { badgeTexture } from './art.js';

const GLOW_BASE = 1.4;      // 灯珠平时亮度
const GLOW_HOT = 6.0;       // 闪烁时亮度
const v3 = (a) => new THREE.Vector3(a[0], a[1], a[2]);

export class Machine {
  constructor({ scene, world, A, camera, camState, patterns, ui, physics, icons }) {
    this.scene = scene;
    this.world = world;
    this.camera = camera;
    this.camState = camState;
    this.ui = ui;
    this.A = A;
    this.physics = physics || null;   // 物理接管时，可视桨叶跟着物理角度走
    // 用户自己拖出来的机位：扭蛋时推近到面板，结束后回到这个机位（而不是硬回到默认视角）
    this.home = { pos: VIEW_MAIN.pos.clone(), target: VIEW_MAIN.target.clone() };
    this.camTweening = false;

    // ---------- 把手 ----------
    const wheelParts = ['GM_WheelDisc', 'GM_WheelRim', 'GM_WheelHub', 'GM_WheelKnob',
      'GM_WheelKnobBall', 'GM_CrankAxle']
      .map(n => world.getObjectByName(n)).filter(Boolean);
    this.wheelPivot = makePivot(scene, 'WheelPivot', v3(A.crank.pos));
    attachToPivot(this.wheelPivot, wheelParts);

    // 点击热区（隐形代理体）
    this.wheelHit = new THREE.Mesh(
      new THREE.SphereGeometry(A.crank.r * 1.5, 16, 12),
      new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false })
    );
    this.wheelHit.position.set(A.crank.pos[0], A.crank.pos[1], A.crank.pos[2] + 0.04);
    this.wheelHit.name = 'WheelHit';
    scene.add(this.wheelHit);

    // ---------- 搅拌桨 ----------
    // 搅拌桨现在是上下两层横臂，全部按 GM_Mixer 前缀收进来
    const mixerParts = [];
    world.traverse(o => { if (o.name && o.name.startsWith('GM_Mixer')) mixerParts.push(o); });
    this.mixerPivot = makePivot(scene, 'MixerPivot', v3(A.mixer.pos));
    attachToPivot(this.mixerPivot, mixerParts);

    // ---------- 出货门 ----------
    const doorParts = ['GM_OutletDoor'].map(n => world.getObjectByName(n)).filter(Boolean);
    this.doorPivot = makePivot(scene, 'DoorPivot', v3(A.door.hinge));
    attachToPivot(this.doorPivot, doorParts);

    // ---------- 三个屏 ----------
    // 面板已经换成整张贴图（art.js 的 panelTexture，里面画好了屏幕凹槽边框、按钮、投币口），
    // 这里只负责三块发光的屏幕贴片本身：矩形，正好盖在贴图画的凹槽里。
    // 图标用成品的 screen-icon-0/2/3（橙 / 蓝 / 绿三只宝可梦的发光线条剪影）。
    this.patterns = icons || patterns.map(t => badgeTexture(t.image));
    // 尺寸和位置是按面板贴图的画布坐标反算出来的（见 art.js 的 PANEL 注释）：
    //   宽 192/1024×0.86 = 0.1613   高 152/334×0.28 = 0.1274
    //   中心 x = 267/512/757 换算回去 = -0.2057 / 0 / 0.2057，y = 0.802
    this.screens = [0, 1, 2].map(i => {
      const mesh = new THREE.Mesh(
        new THREE.PlaneGeometry(0.1613, 0.1274),
        new THREE.MeshBasicMaterial({ map: this.patterns[i], toneMapped: false })
      );
      mesh.position.set((i - 1) * 0.2057, 0.802, 0.512);
      mesh.renderOrder = 5;
      scene.add(mesh);
      return mesh;
    });
    this.shuffleTimer = 0;
    this.shuffling = false;

    // ---------- 灯：面板灯珠 + 招牌灯泡 ----------
    const leds = [], bulbs = [];
    world.traverse(o => {
      if (!o.isMesh || !o.material) return;
      if (/^GM_(Led|Indicator)/.test(o.name)) leds.push(o);
      else if (/^GM_Bulb/.test(o.name)) bulbs.push(o);
    });
    this.ledMats = leds.map(o => {
      o.material = o.material.clone();
      return { mat: o.material, base: GLOW_BASE };
    });
    this.bulbMats = bulbs.map(o => {
      o.material = o.material.clone();
      return { mat: o.material, lv: 0 };
    });
    this.flickerT = 0;
    this.flickering = false;
    this.bulbT = 0;

    // ---------- 托盘上的呼吸光圈 ----------
    this.halo = makeHaloSprite();
    this.halo.position.set(A.tray.stop[0], A.tray.stop[1] - 0.05, A.tray.stop[2]);
    this.halo.visible = false;
    scene.add(this.halo);
    this.haloT = 0;
  }

  // ============ 把手 ============
  startCrank(dur = 2.4) {
    this.crankT = 0;
    this.crankDur = dur;
    this.wheelStart = this.wheelPivot.rotation.z;
    this.mixerStart = this.mixerPivot.rotation.y;
    this.flickering = true;
    this.flickerT = 0;
    this.shuffling = true;
    this.shuffleTimer = 0;
    // 不再推镜头到面板：扭蛋全程在原地进行，场景始终可以拖拽 / 缩放（用户明确要求）。
    // 面板灯乱闪、三屏乱闪、球罩搅动这些反馈照旧。
  }

  pullBack(dur = 0.5) {
    this.camTweening = true;
    const p0 = this.camera.position.clone(), t0 = this.camState.target.clone();
    tween(dur, k => {
      const e = easeInOut(k);
      this.camera.position.lerpVectors(p0, this.home.pos, e);
      this.camState.target.lerpVectors(t0, this.home.target, e);
      this.camera.updateProjectionMatrix();
      this.camera.lookAt(this.camState.target);
    }, () => { this.camTweening = false; });
  }

  // ============ 三屏 ============
  lockScreens() {
    this.shuffling = false;
    const target = Math.floor(Math.random() * 3);
    [0, 0.18, 0.36].forEach((delay, i) => {
      setTimeout(() => {
        const m = this.screens[i];
        setScreenMap(m, this.patterns[target]);
        // 定格脉冲：1.0 → 2.6 → 1.4
        tween(0.3, k => {
          const c = k < 0.45 ? 1 + (2.6 - 1) * (k / 0.45) : 2.6 + (1.4 - 2.6) * ((k - 0.45) / 0.55);
          setScreenGlow(m, c);
        }, () => setScreenGlow(m, 1.4));
      }, delay * 1000);
    });
  }

  resetScreens() {
    this.shuffling = false;
    this.screens.forEach((m, i) => {
      setScreenMap(m, this.patterns[i]);
      setScreenGlow(m, 1);
    });
  }

  // ============ 门 ============
  openDoor(dur = 0.25, onDone) {
    const a0 = this.doorPivot.rotation.x;
    tween(dur, k => {
      this.doorPivot.rotation.x = a0 + (-70 * Math.PI / 180 - a0) * easeInOut(k);
    }, onDone);
  }

  closeDoor(dur = 0.2, onDone) {
    const a0 = this.doorPivot.rotation.x;
    tween(dur, k => {
      this.doorPivot.rotation.x = a0 + (0 - a0) * easeInOut(k);
    }, onDone);
  }

  showHalo(v) {
    this.halo.visible = v;
    if (v) this.haloT = 0;
  }

  stopFlicker() {
    this.flickering = false;
    this.ledMats.forEach(L => { L.mat.emissiveIntensity = L.base; });
  }

  // ============ 每帧 ============
  update(dt) {
    // 把手 + 搅拌桨
    if (this.crankDur) {
      this.crankT += dt;
      const k = Math.min(1, this.crankT / this.crankDur);
      const kk = k < 0.04 ? 0 : easeInOut((k - 0.04) / 0.96);   // 先顿一下再转
      this.wheelPivot.rotation.z = this.wheelStart - Math.PI * 2 * 3 * kk;
      if (!this.physics) this.mixerPivot.rotation.y = this.mixerStart + Math.PI * 2 * 4 * easeInOut(k);
      if (k >= 1) this.crankDur = 0;
    }
    // 搅拌桨：物理接管时，可视桨叶 = 真正在搅球的那一副（角度直接抄物理）
    if (this.physics) this.mixerPivot.rotation.y = this.physics.mixerAngle;

    // 面板灯珠：8 Hz 三组错开
    if (this.flickering) {
      this.flickerT += dt;
      this.ledMats.forEach((L, i) => {
        const phase = (i % 3) * (Math.PI * 2 / 3);
        const on = Math.sin(this.flickerT * Math.PI * 2 * 8 + phase) > 0;
        L.mat.emissiveIntensity = on ? GLOW_HOT : 0.3;
      });
    }

    // 招牌灯泡：平时跑马灯，扭蛋时一起快闪
    this.bulbT += dt;
    const n = this.bulbMats.length;
    this.bulbMats.forEach((b, i) => {
      if (this.flickering) {
        b.mat.emissiveIntensity = Math.sin(this.bulbT * Math.PI * 2 * 8 + (i % 3) * 2.094) > 0 ? GLOW_HOT : 0.4;
      } else {
        const ph = (((this.bulbT / 0.12) - i) % n + n) % n;
        const on = ph < 1.6 ? 1 : 0;
        b.lv += (on - b.lv) * Math.min(1, dt * 12);
        b.mat.emissiveIntensity = GLOW_BASE + b.lv * 4.2;
      }
    });

    // 三屏乱闪：每 60 ms 换一张
    if (this.shuffling) {
      this.shuffleTimer += dt;
      if (this.shuffleTimer >= 0.06) {
        this.shuffleTimer = 0;
        for (const m of this.screens) {
          setScreenMap(m, this.patterns[Math.floor(Math.random() * 3)]);
        }
      }
    }

    // 光圈呼吸
    if (this.halo.visible) {
      this.haloT += dt;
      const s = 0.24 + Math.sin(this.haloT * 3.2) * 0.02;
      this.halo.scale.set(s, s, s);
      this.halo.material.opacity = 0.30 + Math.sin(this.haloT * 3.2) * 0.14;
    }
  }
}

// 屏幕换贴图。成品屏幕是 MeshStandardMaterial（baseColor 贴图 + emissive 贴图两张都要换），
// 原来的圆形屏是 MeshBasicMaterial（只有 map）。
function setScreenMap(mesh, tex) {
  const m = mesh.material;
  m.map = tex;
  if (m.emissiveMap !== undefined) m.emissiveMap = tex;
  m.needsUpdate = true;
}

// 屏幕亮度。MeshBasicMaterial 直接乘 color；MeshStandardMaterial 调 emissiveIntensity
// （基准 1.5 是 details.js 里给成品屏幕定的值）。
function setScreenGlow(mesh, k) {
  const m = mesh.material;
  if (m.emissiveMap !== undefined) m.emissiveIntensity = 1.5 * k;
  else m.color.setScalar(k);
}

// 呼吸光圈：环形径向渐变（中间透，靠外一圈亮）
function makeHaloSprite() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grd.addColorStop(0.00, 'rgba(255,232,180,0)');
  grd.addColorStop(0.52, 'rgba(255,226,160,0.10)');
  grd.addColorStop(0.70, 'rgba(255,214,138,0.90)');
  grd.addColorStop(0.85, 'rgba(255,204,120,0.28)');
  grd.addColorStop(1.00, 'rgba(255,200,110,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({
    map: tex, transparent: true, depthWrite: false,
    blending: THREE.AdditiveBlending, opacity: 0.5,
  });
  const sp = new THREE.Sprite(mat);
  sp.scale.set(0.30, 0.30, 0.30);
  sp.renderOrder = 6;
  return sp;
}
