import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { repairPokedexDpad } from './pokedex-outline.js';
import { findByKey, smooth, lerp, clamp } from './pokedex-util.js';

const FOV = 35;
const PLANE_Z = -12;                       // 模型摆放平面（相机在原点，朝 -Z 看）
const openSeconds = (v) => (69 + 58 * v) / 30;   // 成品：Blender 第 70 帧全合，第 128 帧全开（30fps）

// 左下角停靠区。静音按钮占 left:26px; bottom:26px 的 40x40，
// 这里整体右移，保证那 48x48 的预留位一个像素都不被压到。
export const DOCK_WIDE = { left: 86, bottom: 26, w: 200, h: 200 };
export const DOCK_NARROW = { left: 74, bottom: 18, w: 156, h: 156 };
export const dockBoxFor = (narrow) => (narrow ? DOCK_NARROW : DOCK_WIDE);

export class PokedexView {
  constructor({ asset, host }) {
    this.host = host;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(FOV, 1, 1, 60);
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.92;
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.domElement.className = 'pokedex-canvas';
    host.appendChild(this.renderer.domElement);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const room = new RoomEnvironment();
    this.scene.environment = pmrem.fromScene(room, 0.04).texture;
    room.dispose();
    pmrem.dispose();

    this.scene.add(new THREE.HemisphereLight(0xfff5eb, 0x34313a, 0.65));
    const key = new THREE.DirectionalLight(0xfff3e5, 2.4); key.position.set(-4, 6, 8); this.scene.add(key);
    const fill = new THREE.DirectionalLight(0xe3edff, 0.65); fill.position.set(5, 3, 3); this.scene.add(fill);
    const rim = new THREE.DirectionalLight(0xffe5d0, 1.3); rim.position.set(-3, 3, -5); this.scene.add(rim);

    this.root = new THREE.Group();
    this.scene.add(this.root);

    this.model = asset.scene;
    repairPokedexDpad(this.model);
    this._tweakMaterials();
    this.model.rotation.x = Math.PI / 2;
    this.root.add(this.model);

    const clips = asset.animations || [];
    const duration = clips.length ? Math.max(...clips.map(c => c.duration || 0)) : 0;
    const sequence = clips.length === 1 ? clips[0]
      : new THREE.AnimationClip('Pokedex sequence', Math.max(duration, 6), clips.flatMap(c => c.tracks));
    this.mixer = new THREE.AnimationMixer(this.model);
    this.action = this.mixer.clipAction(sequence);
    this.action.setLoop(THREE.LoopOnce, 1);
    this.action.clampWhenFinished = true;
    this.action.play();
    this.clipDuration = duration;

    // 合盖 / 展开 两态的包围盒
    this.openAmount = 0;
    this.setOpenAmount(1);
    this.root.updateMatrixWorld(true);
    const openBounds = new THREE.Box3().setFromObject(this.model);
    this.openSize = openBounds.getSize(new THREE.Vector3());
    this.openCenter = openBounds.getCenter(new THREE.Vector3());
    this.setOpenAmount(0);
    this.root.updateMatrixWorld(true);
    const closedBounds = new THREE.Box3().setFromObject(this.model);
    this.closedSize = closedBounds.getSize(new THREE.Vector3());
    this.closedOffset = closedBounds.getCenter(new THREE.Vector3()).sub(this.openCenter);
    // 固定模型原点：合上时外框中心在原点，展开时展开面中心在原点
    this.model.position.copy(this.openCenter).negate();
    this.localMin = closedBounds.min.clone().sub(this.openCenter);
    this.localMax = closedBounds.max.clone().sub(this.openCenter);

    // 运行状态
    this.fly = 0;                 // 0 = 停在左下角，1 = 展开到画面里
    this.hover = 0;
    this.hoverTarget = 0;
    this.pointer = new THREE.Vector2();
    this.time = 0;
    this.transition = null;
    this.jumpT = 0;               // 收藏新卡牌时的弹跳
    this.narrow = false;
    this.visible = true;
    this.screenBox = { left: 0, top: 0, width: 0, height: 0 };
    this._tmp = new THREE.Vector3();
    this.stats = { triangles: 0, drawCalls: 0 };
    this._dt = 0;
    this._layout();
  }

  // 成品里对材质的微调：红色外壳更亮更滑，铝件更金属
  _tweakMaterials() {
    const aniso = this.renderer.capabilities.getMaxAnisotropy();
    const treated = new Set();
    this.model.traverse(object => {
      if (!object.isMesh) return;
      for (const material of (Array.isArray(object.material) ? object.material : [object.material])) {
        if (!material || treated.has(material)) continue;
        treated.add(material);
        material.envMapIntensity = .8;
        if (/Vermilion|Raised red|Rear cover/.test(material.name)) {
          material.roughness = .28; material.metalness = .08;
          if ('clearcoat' in material) { material.clearcoat = .38; material.clearcoatRoughness = .22; }
        }
        if (/aluminium|Polished/.test(material.name)) { material.metalness = .85; material.roughness = .23; }
        if (/rubber|Charcoal/.test(material.name)) {
          material.roughness = .57;
          if ('clearcoat' in material) material.clearcoat = 0;
        }
        for (const k of ['map', 'normalMap', 'roughnessMap']) {
          if (material[k]) material[k].anisotropy = aniso;
        }
      }
    });
    // 只克隆两盏灯的材质：黄色 LOGO 和顶冠开关保持原样
    for (const [name, color, intensity] of [
      ['domedcobaltscanner', '#168eff', 2.2],
      ['yellowactionkey', '#ffd34e', 2.0],
    ]) {
      const lamp = findByKey(this.model, name);
      if (lamp && lamp.isMesh) {
        lamp.material = lamp.material.clone();
        lamp.material.emissive.set(color);
        lamp.material.emissiveIntensity = intensity;
        lamp.material.roughness = .24;
        lamp.material.metalness = .05;
      }
    }
  }

  // 0 = 合盖，1 = 全开（直接刮动画时间轴）
  setOpenAmount(v) {
    this.openAmount = clamp(v, 0, 1);
    let seconds = openSeconds(this.openAmount);
    if (this.clipDuration) seconds = Math.min(seconds, this.clipDuration);
    this.mixer.setTime(seconds);
  }

  _layout() {
    const w = innerWidth, h = innerHeight;
    this.narrow = w < 860;
    this.dockBox = dockBoxFor(this.narrow);
    // 屏幕坐标（左上原点）
    this.dockCenter = {
      x: this.dockBox.left + this.dockBox.w / 2,
      y: h - (this.dockBox.bottom + this.dockBox.h / 2),
    };
    this.viewerCenter = this.narrow
      ? { x: w * 0.5, y: h * 0.26 }
      : { x: w * 0.29, y: h * 0.5 };
    this.viewerMaxH = this.narrow ? Math.min(h * 0.34, 300) : Math.min(h * 0.62, 520);
    this.viewerMaxW = this.narrow ? w * 0.9 : w * 0.52;
    this.host.classList.toggle('narrow', this.narrow);
  }

  resize() {
    const w = innerWidth, h = innerHeight;
    if (!w || !h) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (this.renderer.getPixelRatio() !== dpr) this.renderer.setPixelRatio(dpr);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();
    this.renderer.setSize(w, h, false);
    this._layout();
    this._dirty = true;
  }

  // 屏幕像素 -> 摆放平面上的世界坐标
  screenPosition(sx, sy) {
    const v = new THREE.Vector3(
      (sx / innerWidth) * 2 - 1,
      -(sy / innerHeight) * 2 + 1,
      0.5
    ).unproject(this.camera);
    const dir = v.sub(this.camera.position);
    return dir.multiplyScalar((PLANE_Z - this.camera.position.z) / dir.z).add(this.camera.position);
  }

  setHover(on) { this.hoverTarget = on ? 1 : 0; this._dirty = true; }
  // 整体隐藏（主工程切到别的全屏界面时可以调用）
  setVisible(v) {
    this.visible = v !== false;
    this.root.visible = this.visible;
    // 光把 3D 根节点藏起来不够：隐藏期间 update() 直接 return，canvas 上留着上一帧的画面，
    // 图鉴模型会原样钉在屏幕上。canvas 本身也要一起藏。
    if (this.renderer && this.renderer.domElement) {
      this.renderer.domElement.style.visibility = this.visible ? '' : 'hidden';
    }
    this._dirty = true;
  }
  setPointer(nx, ny) {
    if (Math.abs(nx - this.pointer.x) > 0.004 || Math.abs(ny - this.pointer.y) > 0.004) this._dirty = true;
    this.pointer.set(nx, ny);
  }
  // 收藏新卡牌时弹一下
  pop() { this.jumpT = 1; this._dirty = true; }

  open() {
    this._dirty = true;
    if (this.transition) return;
    this.transition = { t: 0, dur: 0.78, fromFly: this.fly, toFly: 1, fromOpen: this.openAmount, toOpen: 1 };
  }

  close() {
    this._dirty = true;
    if (this.transition) return;
    this.transition = { t: 0, dur: 0.62, fromFly: this.fly, toFly: 0, fromOpen: this.openAmount, toOpen: 0 };
  }

  update(dt) {
    if (!this.model || this.visible === false) return;
    // raw：按真实时间推进，掉帧时开合过渡也能按点走完
    // d  ：给阻尼 / 呼吸这类逐帧插值用，封顶避免一次跳太远
    const raw = Math.min(dt || 0, 0.5);
    const d = Math.min(dt || 0, 0.05);
    this._dt = raw;
    this.time += raw;
    this.hover = lerp(this.hover, this.hoverTarget, 1 - Math.exp(-14 * d));

    if (this.transition) {
      const tr = this.transition;
      tr.t += raw;
      const k = smooth(Math.min(1, tr.t / tr.dur));
      this.fly = lerp(tr.fromFly, tr.toFly, k);
      this.setOpenAmount(lerp(tr.fromOpen, tr.toOpen, k));
      if (tr.t >= tr.dur) {
        this.fly = tr.toFly;
        this.setOpenAmount(tr.toOpen);
        this.transition = null;
      }
    }

    // 静止时不必每帧重画：这是第二个 WebGL 上下文（9.5 万面 / 240 次绘制），
    // 停靠状态下只有 3 px 的呼吸浮动。过渡 / 悬停 / 弹跳在动的时候每帧画，
    // 都停了就每 4 帧画一次（60 fps 下约 15 fps，足够撑住呼吸和摆动）。
    const moving = !!this.transition || Math.abs(this.hover - this.hoverTarget) > 0.002 || this.jumpT > 0.001;
    this._idleN = moving ? 0 : (this._idleN || 0) + 1;
    if (!moving && this._idleN % 4 !== 0 && this._dirty !== true) return;
    this._dirty = false;

    this._pose();
    this.renderer.render(this.scene, this.camera);
    this.stats.triangles = this.renderer.info.render.triangles;
    this.stats.drawCalls = this.renderer.info.render.calls;
  }

  _pose() {
    const h = innerHeight, w = innerWidth;
    const fly = this.fly;
    this.camera.updateMatrixWorld();

    // 1 像素对应多少世界单位（摆放平面上）
    const worldPerPx = (2 * Math.abs(PLANE_Z) * Math.tan(THREE.MathUtils.degToRad(FOV / 2))) / h;

    // 合盖时的长宽比
    const rClosed = (this.closedSize.x || 1) / (this.closedSize.y || 1);
    const rOpen = (this.openSize.x || 1) / (this.openSize.y || 1);

    // 停靠：把合盖后的模型整个塞进 dock 方框
    const dockPx = Math.min(this.dockBox.h, this.dockBox.w / rClosed) * (1 + 0.08 * this.hover);
    // 展开：把展开后的模型塞进画面区域
    const openPx = Math.min(this.viewerMaxH, this.viewerMaxW / rOpen);

    const scaleDock = dockPx * worldPerPx / (this.closedSize.y || 1);
    const scaleOpen = openPx * worldPerPx / (this.openSize.y || 1);
    let scale = lerp(scaleDock, scaleOpen, fly);

    // 收藏新卡牌的小弹跳
    this.jumpT = Math.max(0, this.jumpT - this._dt / 0.5);
    const jump = Math.sin(this.jumpT * Math.PI) * 0.12;
    scale *= (1 + jump);

    this.root.scale.setScalar(scale);

    // 目标屏幕点：悬浮 / 呼吸
    const bob = Math.sin(this.time * 0.85) * 3.2 * (1 - fly * 0.6);
    const sway = Math.sin(this.time * 0.5) * 0.022 * (1 - fly * 0.35);
    let sx = lerp(this.dockCenter.x, this.viewerCenter.x, fly);
    let sy = lerp(this.dockCenter.y, this.viewerCenter.y, fly) - bob;

    const p = this.screenPosition(sx, sy);
    this.root.position.copy(p);
    // 合盖时外框中心不在原点，补回来
    const k = (1 - this.openAmount);
    this.root.position.x -= this.closedOffset.x * scale * k;
    this.root.position.y -= this.closedOffset.y * scale * k;
    this.root.position.z -= this.closedOffset.z * scale * k;

    // 悬停时轻微跟着鼠标偏一点
    this.root.rotation.set(
      sway + this.pointer.y * 0.05 * (1 - fly * 0.6),
      this.pointer.x * 0.12 * (1 - fly * 0.6),
      0, 'YXZ'
    );

    this.root.updateMatrixWorld(true);
    this._computeScreenBox();
  }

  // 模型在屏幕上的实际投影范围（用来放可点击区和角标）
  _computeScreenBox() {
    const m = this.root.matrixWorld;
    const v = this._tmp;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (let i = 0; i < 8; i++) {
      v.set(
        (i & 1) ? this.localMax.x : this.localMin.x,
        (i & 2) ? this.localMax.y : this.localMin.y,
        (i & 4) ? this.localMax.z : this.localMin.z
      );
      v.applyMatrix4(m).project(this.camera);
      const x = (v.x * 0.5 + 0.5) * innerWidth;
      const y = (-v.y * 0.5 + 0.5) * innerHeight;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    this.screenBox.left = minX;
    this.screenBox.top = minY;
    this.screenBox.width = Math.max(0, maxX - minX);
    this.screenBox.height = Math.max(0, maxY - minY);
  }

  dispose() {
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode) {
      this.renderer.domElement.parentNode.removeChild(this.renderer.domElement);
    }
  }
}
