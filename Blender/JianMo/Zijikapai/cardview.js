import * as THREE from 'three';
import { loadGLTF } from './assets.js';
import { buildCard, makeCardBackTexture, makeCardFaceTexture, HOLDER_POS } from './card.js';
import { tween, easeInOut, easeOutBack, Spring, clamp, fitToHeight } from './util.js';
import { clone as skeletonClone } from 'three/addons/utils/SkeletonUtils.js';

const EN = {
  p001: 'Pikachu', p002: 'Gengar', p003: 'Slowbro', p004: 'Charmander', p005: 'Squirtle',
  p006: 'Bulbasaur', p007: 'Charizard', p008: 'Blastoise', p009: 'Venusaur', p010: 'Eevee',
  p011: 'Jolteon', p012: 'Vaporeon', p013: 'Espeon', p014: 'Umbreon', p015: 'Mewtwo',
  p016: 'Mew', p017: 'Lugia', p018: 'Ho-Oh', p019: 'Rayquaza', p020: 'Dragonite',
  p021: 'Gyarados', p022: 'Snorlax', p023: 'Psyduck', p024: 'Meowth', p025: 'Butterfree',
  p026: 'Togepi', p027: 'Ditto', p028: 'Haunter', p029: 'Lucario', p030: 'Arceus',
  // 闪光版：名字和普通版一样，闪光靠卡面和模型配色区分
  'p001-shiny': 'Pikachu', 'p010-shiny': 'Eevee', 'p016-shiny': 'Mew',
  'p023-shiny': 'Psyduck', 'p027-shiny': 'Ditto',
};
export { EN };

// 缩略图缓存的版本号：快照实现一旦改动（尤其是视口/DPR 算法），旧缓存里的图可能是坏的，
// 但浏览器不会自动刷新它们。改这里的数字就能让旧缓存整体作废，墙里按需重建。
const THUMB_VERSION = 4;      // 模型摆位改过（按投影并集收进画窗），旧缩略图整体作废
const THUMB_DB = 'gacha.cardthumbs2';

// 卡面摆位：个别模型按整包包围盒 fit 会摆歪。妙蛙花是趴着的，两根藤蔓朝镜头伸出 4.3 个单位，
// fit 之后身体整个退到卡面后面（卡面上只剩两个藤蔓尖），所以这里单独处理：藏掉藤蔓、只按
// 身体算包围盒、转成 3/4 侧视、再往前推一点，让它像别的模型一样站在画窗里。
const CARD_PLACE = {
  p006: { hide: ['tuta'], fit: 1.25, rotY: -35, z: 0.25 },
  p009: { hide: ['vine'], fit: 1.25, rotY: -55, z: 0.45 },
};

function placeCardModel(id, model) {
  const o = CARD_PLACE[id] || null;
  const hid = [];
  if (o && o.hide) {
    model.traverse((m) => {
      if (m.isMesh && o.hide.some((k) => (m.name || '').toLowerCase().includes(k))) hid.push([m.parent, m]);
    });
    // 先把它们摘出去，fitToHeight 的包围盒里就不会算上藤蔓
    for (const [p, m] of hid) if (p) p.remove(m);
  }
  fitToHeight(model, o ? o.fit : 1.25);
  model.position.y = -0.52;
  if (o) {
    if (o.rotY) model.rotation.y = (o.rotY * Math.PI) / 180;
    model.position.z += o.z || 0;
    // 挂回原来的父节点但设成不可见：几何体跟卡牌一起释放，不会漏
    for (const [p, m] of hid) { m.visible = false; if (p) p.add(m); }
  }
}

// 相机到卡牌平面（z=0）的距离。卡高 3.5 → 画面高度约 69%。
const CAMERA_Z = 8.0;

// 离轴视差（照搬成品 holo-card.js:126-136 的做法）：
// 卡牌本体钉在 z=0 平面当"窗口"，拖拽时移动的是相机而不是卡牌。窗口在屏幕上纹丝不动，
// 只有窗口前后的内容（模型在 z=+0.35）随视角位移并产生透视剪切 —— 立体感来自这里。
// 之前是整卡刚体旋转，模型和卡面刚性绑死，两者之间没有任何相对位移。
const PARALLAX_DEPTH = 1;
const EYE_X = 2.2;      // 视角横向最大偏移（世界单位）
const EYE_Y = 1.5;      // 视角纵向最大偏移
const SPRING_MAX = 0.49; // 弹簧限幅，拖拽量归一化用

// 画窗在卡面坐标系里的矩形：card.js 里 ax=42 ay=104 aw=428 ah=320 / 512×716 换算到 2.5×3.5 的卡面上。
// 模型被裁在这个矩形里（成品 holo-card.css:20 的 overflow:hidden），否则离轴视差一拖，
// 模型的耳朵 / 尾巴就会压到画窗边框和标题文字上。
const WINDOW_RECT = { x0: -1.045, x1: 1.045, y0: -0.322, y1: 1.2425 };
const FACE_Z = 0.005;      // 卡面平面（card.js 里 face.position.z）

// 模型浮在卡面前面（z=+0.35），比卡面离镜头近，透视会把它放大：卡面坐标 y=1.19 的点，
// 投影到卡面上已经是 1.24 —— 正好压在画窗上沿。待机动画里身子还会上下浮动（梦幻最高浮出 0.2），
// 所以不能只按某一帧摆。按「整段待机动画的投影并集」量一次，超出画窗就缩一点，再把超出的部分推回来。
// （成品的 fitCardBounds 是同一套思路：按投影后的轮廓迭代缩放 + 挪中心，而不是按包围盒直接摆。）
function fitModelToWindow(card, mixer, clip) {
  const holder = card.userData.holder;
  const model = card.userData.pokemon.model;
  const v = new THREE.Vector3();
  const inv = new THREE.Matrix4();
  const PAD = 0.04;
  const times = clip ? [0, 0.2, 0.4, 0.6, 0.8].map(k => k * clip.duration) : [0];

  // 顶点 → holder 坐标系 → 加上挂点换算到卡面 → 按静止机位（z=CAMERA_Z）透视到卡面上
  const measure = () => {
    const b = { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity };
    for (const t of times) {
      if (clip) mixer.setTime(t);
      holder.updateMatrixWorld(true);
      inv.copy(holder.matrixWorld).invert();
      holder.traverse((o) => {
        if (!o.isMesh || !o.visible || !o.geometry || !o.geometry.attributes.position) return;
        const pos = o.geometry.attributes.position;
        for (let i = 0; i < pos.count; i++) {
          o.getVertexPosition(i, v);                 // 蒙皮后的真实顶点
          v.applyMatrix4(o.matrixWorld).applyMatrix4(inv);
          const f = CAMERA_Z / (CAMERA_Z - (v.z + HOLDER_POS.z));
          const px = v.x * f, py = (v.y + HOLDER_POS.y) * f;
          if (px < b.x0) b.x0 = px;
          if (px > b.x1) b.x1 = px;
          if (py < b.y0) b.y0 = py;
          if (py > b.y1) b.y1 = py;
        }
      });
    }
    return b;
  };

  const b = measure();
  const k = Math.min(1,
    (WINDOW_RECT.x1 - WINDOW_RECT.x0 - 2 * PAD) / (b.x1 - b.x0),
    (WINDOW_RECT.y1 - WINDOW_RECT.y0 - 2 * PAD) / (b.y1 - b.y0));
  if (k < 1) model.scale.multiplyScalar(k);

  // 缩放会改变投影，再量一次；位移按模型原点的透视系数换算回 holder 空间
  for (let i = 0; i < 2; i++) {
    const c = measure();
    const f = CAMERA_Z / (CAMERA_Z - (HOLDER_POS.z + model.position.z));
    const dx = Math.max(0, c.x1 - (WINDOW_RECT.x1 - PAD)) - Math.max(0, (WINDOW_RECT.x0 + PAD) - c.x0);
    const dy = Math.max(0, c.y1 - (WINDOW_RECT.y1 - PAD)) - Math.max(0, (WINDOW_RECT.y0 + PAD) - c.y0);
    if (Math.abs(dx) < 1e-3 && Math.abs(dy) < 1e-3) break;
    model.position.x -= dx / f;
    model.position.y -= dy / f;
  }
  if (clip) mixer.setTime(0.4);      // 摆回入场姿势
}

// 卡牌叠加层：独立 scene + 独立相机，renderer.autoClear=false 之后画在主画面上
export class CardView {
  constructor({ renderer, mainScene, bokeh, store, manifest, halftone, onExit, onEnter, blocked, onSave }) {
    this.onSave = onSave || null;
    this.renderer = renderer;
    this.bokeh = bokeh;
    this.store = store;
    this.manifest = manifest || [];
    this.halftone = halftone;
    this.onExit = onExit;
    this.onEnter = onEnter;
    this.blocked = blocked;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(35, innerWidth / innerHeight, 0.1, 50);
    this.camera.position.set(0, 0, CAMERA_Z);
    this.camera.lookAt(0, 0, 0);
    this.scene.environment = mainScene.environment;
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x445566, 1.05));
    const key = new THREE.DirectionalLight(0xffffff, 2.8);
    key.position.set(-3, 4, 6);
    this.scene.add(key);
    const rim = new THREE.DirectionalLight(0xffd9a0, 1.1);
    rim.position.set(3, -2, 4);
    this.scene.add(rim);
    // 正面补光：深色模型（路卡利欧这种深蓝）靠 key 侧光会发闷，补一盏几乎正面的
    const fill = new THREE.DirectionalLight(0xffffff, 1.15);
    fill.position.set(1.0, 0.8, 7);
    this.scene.add(fill);

    this.holder = new THREE.Group();      // 入场 / 收纳位移
    this.scene.add(this.holder);
    this.card = null;
    this.info = null;
    this.pokemonId = null;

    this.active = false;
    this.saving = false;
    this.dragging = false;
    this.fromWall = false;
    this.ready = false;

    this.spX = new Spring(120, 14);
    this.spY = new Spring(120, 14);
    this.ray = new THREE.Raycaster();
    this.ndc = new THREE.Vector2();
    this.backTex = makeCardBackTexture();
    this.faceUrls = new Map();
    this.flatUrls = new Map();
    this._queued = new Set();
    this._q = [];
    this._busy = false;
    this._io = null;

    this._buildDom();
    this._bindEvents();
  }

  // ---------------- DOM ----------------
  _buildDom() {
    const ui = document.createElement('div');
    ui.id = 'cardui';
    ui.innerHTML = `
      <div class="cname"><b></b><span></span></div>
      <button class="csave"><i></i><span><b>收纳卡牌</b><em>保存这张卡牌</em></span></button>
      <button class="cback">返回</button>
      <div class="chint">拖拽移动视角 · 视差变化会产生立体感与闪光</div>`;
    document.body.appendChild(ui);
    this.dom = ui;
    this.domName = ui.querySelector('.cname b');
    this.domSub = ui.querySelector('.cname span');
    this.domSave = ui.querySelector('.csave');
    this.domBack = ui.querySelector('.cback');

    // 卡牌包（主场景也常驻）
    const pack = document.createElement('button');
    pack.id = 'pack';
    pack.title = '卡牌包';
    pack.innerHTML = '<span class="pk-ball"></span><span class="badge"></span>';
    document.body.appendChild(pack);
    this.pack = pack;
    this.badge = pack.querySelector('.badge');

    // 卡牌墙
    const wall = document.createElement('div');
    wall.id = 'wall';
    wall.innerHTML = '<div class="wtitle">卡牌墙</div><div class="wgrid"></div><button class="wback">返回</button>';
    document.body.appendChild(wall);
    this.wall = wall;
    this.wgrid = wall.querySelector('.wgrid');

    this.updateBadge();
  }

  _bindEvents() {
    this.domSave.onclick = (e) => { e.stopPropagation(); this.save(); };
    this.domBack.onclick = (e) => { e.stopPropagation(); this.close(); };
    this.pack.onclick = (e) => { e.stopPropagation(); this.showWall(); };
    this.wall.querySelector('.wback').onclick = (e) => { e.stopPropagation(); this.hideWall(); };

    const cv = this.renderer.domElement;
    cv.addEventListener('pointerdown', (e) => {
      if (!this.active || this.saving || !this.ready) return;
      this.dragging = true;
      this.lastX = e.clientX; this.lastY = e.clientY;
      this.spX.v = 0; this.spY.v = 0;
    });
    cv.addEventListener('pointermove', (e) => {
      if (!this.active) return;
      this._updatePointer(e);
      if (!this.dragging) return;
      const dx = e.clientX - this.lastX, dy = e.clientY - this.lastY;
      this.lastX = e.clientX; this.lastY = e.clientY;
      this.spY.x = clamp(this.spY.x + dx * 0.006, -SPRING_MAX, SPRING_MAX);
      this.spX.x = clamp(this.spX.x + dy * 0.006, -SPRING_MAX, SPRING_MAX);
      this.spY.target = this.spY.x;
      this.spX.target = this.spX.x;
    });
    addEventListener('pointerup', () => {
      if (!this.active) return;
      this.dragging = false;
      this.spY.target = 0;
      this.spX.target = 0;
    });
    addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      if (this.wall.style.display === 'flex') { this.hideWall(); return; }
      if (this.active && !this.saving) this.close();
    });
    addEventListener('resize', () => {
      this.camera.aspect = innerWidth / innerHeight;
      this.camera.updateProjectionMatrix();
    });
  }

  _updatePointer(e) {
    if (!this.card) return;
    this.ndc.set((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
    this.ray.setFromCamera(this.ndc, this.camera);
    const hit = this.ray.intersectObject(this.card.userData.face, false);
    if (hit.length && hit[0].uv) {
      this.card.userData.holo.material.uniforms.uPointer.value.copy(hit[0].uv);
    }
  }

  updateBadge() {
    const n = this.store.data.cards.length;
    this.badge.textContent = n > 99 ? '99+' : String(n);
    this.badge.style.display = n ? 'block' : 'none';
  }

  // ---------------- 打开 / 关闭 ----------------
  async open(entry, { fromWall = false } = {}) {
    if (this.active) this._teardownCard();
    this.info = {
      id: entry.id,
      dex: entry.dex,
      nameZh: entry.name,
      nameEn: EN[entry.id] || entry.name,
    };
    this.pokemonId = entry.id;
    this.fromWall = fromWall;

    this.domName.textContent = '#' + String(entry.dex).padStart(3, '0') + ' ' + entry.name;
    this.domSub.textContent = (this.info.nameEn || '').toUpperCase() + ' · POKÉMON';
    this.dom.style.display = 'block';
    this.pack.style.display = 'flex';
    this.wall.style.display = 'none';
    if (this.onEnter) this.onEnter();

    // 背景虚得更狠，并且压暗
    this.bokeh.enabled = true;
    if (this.bokeh.uniforms['maxblur']) this.bokeh.uniforms['maxblur'].value = 0.02;
    if (this.bokeh.uniforms['focus']) this.bokeh.uniforms['focus'].value = 1.4;
    if (this.halftone) { this.halftone.enabled = true; this.halftone.uniforms.uOpacity.value = 1; }

    this.active = true;
    this.saving = false;
    this.ready = false;
    this.openToken = (this.openToken || 0) + 1;
    const token = this.openToken;

    const g = await loadGLTF(`./assets/pokemon/${entry.id}.glb`);
    if (!this.active || token !== this.openToken) return;   // 加载途中被关掉了
    const model = skeletonClone(g.scene);
    // 先摆到动画姿势再量尺寸：凤凰/烈空坐这类模型的绑定姿势和待机姿势差很多，
    // 按绑定姿势 fit 会一个撑出画窗、一个缩成一个点
    const mixer = new THREE.AnimationMixer(model);
    if (g.animations && g.animations.length) {
      mixer.clipAction(g.animations[0]).play();
      mixer.update(0.4);
    }
    placeCardModel(entry.id, model);

    const card = buildCard(this.info, { model, mixer }, this.backTex);
    fitModelToWindow(card, mixer, g.animations && g.animations[0]);
    this.card = card;
    this.holder.add(card);

    // 入场：从远处飞进来
    this.holder.position.set(0, 0.6, -9);
    this.holder.scale.setScalar(0.35);
    this.holder.rotation.set(0, -0.6, 0);
    this.spX.x = 0; this.spX.v = 0; this.spX.target = 0;
    this.spY.x = 0; this.spY.v = 0; this.spY.target = 0;

    const t0 = { p: this.holder.position.clone(), s: 0.35, ry: -0.6 };
    tween(0.8, (k) => {
      const e = easeOutBack(k);
      this.holder.position.set(0, t0.p.y * (1 - e), t0.p.z * (1 - e));
      this.holder.scale.setScalar(t0.s + (1 - t0.s) * e);
      this.holder.rotation.y = t0.ry * (1 - e);
    }, () => {
      this.holder.position.set(0, 0, 0);
      this.holder.scale.setScalar(1);
      this.holder.rotation.set(0, 0, 0);
      this.ready = true;
    });
  }

  close() {
    if (!this.active) return;
    this.dom.style.display = 'none';
    this.pack.style.display = 'flex';
    this.active = false;
    this.ready = false;
    if (this.halftone) { this.halftone.enabled = false; this.halftone.uniforms.uOpacity.value = 0; }
    this._teardownCard();
    const res = { saved: !!this.lastSaved, fromWall: this.fromWall };
    this.lastSaved = false;
    this.fromWall = false;
    if (this.onExit) this.onExit(res);
  }

  _teardownCard() {
    if (!this.card) return;
    this.holder.remove(this.card);
    this._disposeCard(this.card);
    this.card = null;
  }

  _disposeCard(card) {
    card.traverse((o) => {
      if (o.isMesh) {
        if (o.geometry) o.geometry.dispose();
        if (o.material) {
          if (o.material.map && o.material.map !== this.backTex) o.material.map.dispose();
          o.material.dispose();
        }
      }
    });
  }

  // ---------------- 收纳 ----------------
  save() {
    if (!this.active || !this.ready || this.saving) return;
    this.saving = true;
    this.domSave.style.pointerEvents = 'none';
    if (this.onSave) this.onSave();

    // 卡牌墙要用的缩略图：正交相机正拍一张（含 3D 宝可梦）
    const snap = this._snapshotCard();
    if (snap) { this.faceUrls.set(this.info.id, snap); this._idbPut(this.info.id, snap); }

    // 先存
    const isNew = !this.store.data.cards.some((c) => c.id === this.info.id);
    if (isNew) {
      this.store.data.cards.push({ id: this.info.id, at: Date.now() });
      this.store.save();
    }
    this.lastSaved = true;

    // 卡牌包在屏幕上的位置 → 世界坐标
    const r = this.pack.getBoundingClientRect();
    const nx = ((r.left + r.width / 2) / innerWidth) * 2 - 1;
    const ny = -((r.top + r.height / 2) / innerHeight) * 2 + 1;
    const halfH = Math.tan(THREE.MathUtils.degToRad(35 / 2)) * this.camera.position.z;
    const halfW = halfH * (innerWidth / innerHeight);
    const to = new THREE.Vector3(nx * halfW, ny * halfH, 0);

    const from = this.holder.position.clone();
    const s0 = this.holder.scale.x;
    tween(0.6, (k) => {
      const e = easeInOut(k);
      this.holder.position.lerpVectors(from, to, e);
      this.holder.scale.setScalar(s0 + (0.15 - s0) * e);
      this.holder.rotation.y = e * Math.PI * 4;      // 转 2 圈，正好翻到背面
      this.holder.rotation.x = e * 0.25;
    }, () => {
      this.updateBadge();
      this.pack.classList.remove('pop');
      void this.pack.offsetWidth;
      this.pack.classList.add('pop');
      this.close();
      this.saving = false;
      this.domSave.style.pointerEvents = '';
    });
  }

  // ---------------- 卡牌墙 ----------------
  _snapshotCard() {
    if (!this.card) return null;
    const W = 384, H = 538, r = this.renderer;   // 墙上显示 361 px 宽，384 正好 1:1
    const gl = r.getContext();
    if (gl && gl.isContextLost()) return null;   // 上下文暂失（如页面刚加载）时别拍，等下次
    try {
      if (!this._snapCv) {
        this._snapCv = document.createElement('canvas');
        this._snapCv.width = W; this._snapCv.height = H;
      }
      const cam = new THREE.OrthographicCamera(-1.271, 1.271, 1.78, -1.78, 0.01, 20);
      cam.position.set(0, 0, 6);
      cam.lookAt(0, 0, 0);

      const rot = this.card.rotation.clone();
      this.card.rotation.set(0, 0, 0);
      this.card.updateMatrixWorld(true);

      // 直接画到画布上再抓像素：只有这样才能走完整的色调映射（渲染到 RT 时 three 会关掉 tonemapping）
      // 注意单位：getDrawingBufferSize / drawImage 用设备像素，setViewport / setScissor 用 CSS 像素
      // （three 内部会再乘一次 pixelRatio）。混用的话，dpr≠1 的屏幕上会把视口恢复成 1.5~2 倍大，
      // 收纳卡牌后整个画面被放大并以左下角为原点。
      const dpr = r.getPixelRatio();
      const db = new THREE.Vector2(); r.getDrawingBufferSize(db);
      const css = new THREE.Vector2(); r.getSize(css);
      const pw = Math.round(W * dpr), ph = Math.round(H * dpr);
      const ox = Math.round((db.x - pw) / 2), oy = Math.round((db.y - ph) / 2);
      const prevRT = r.getRenderTarget();
      const prevAlpha = r.getClearAlpha();
      r.setRenderTarget(null);
      r.setScissorTest(true);
      r.setViewport(ox / dpr, oy / dpr, W, H);
      r.setScissor(ox / dpr, oy / dpr, W, H);
      r.setClearAlpha(0);
      r.clear();
      r.render(this.scene, cam);
      const g = this._snapCv.getContext('2d');
      g.clearRect(0, 0, W, H);
      g.drawImage(r.domElement, ox, db.y - oy - ph, pw, ph, 0, 0, W, H);
      // 兜底：如果这一帧没画上（上下文暂失、视口算错、DPR 处理写错），拍到的就是一张黑图，
      // 或者只是卡牌被放大的局部（大片黑 + 一条卡边）。这种图绝不能进缓存，
      // 否则卡牌墙里会出现一块黑板 + 一条卡牌边缘。
      // 实测：正常卡牌缩略图 平均亮度 ~175 / 近黑像素 ~0.4%；坏图 ~67 / ~62%。
      let blank = false;
      try {
        const px = g.getImageData(0, 0, W, H).data;
        let lum = 0, dark = 0, n = 0;
        for (let i = 0; i < px.length; i += 4 * 37) {
          const L = px[i] * 0.299 + px[i + 1] * 0.587 + px[i + 2] * 0.114;
          lum += L; n++;
          if (L < 25) dark++;
        }
        blank = !!n && (lum / n < 100 || dark / n > 0.35);
      } catch (ex) { blank = false; }
      r.setScissorTest(false);
      if (blank) {
        console.warn('[card] 快照是空图，丢弃（交给卡牌墙重建）');
        r.setViewport(0, 0, css.x, css.y);
        r.setClearAlpha(prevAlpha);
        r.setRenderTarget(prevRT);
        this.card.rotation.copy(rot);
        return null;
      }
      r.setViewport(0, 0, css.x, css.y);
      r.setClearAlpha(prevAlpha);
      r.setRenderTarget(prevRT);
      this.card.rotation.copy(rot);
      // 转 JPEG（PNG 编码要 0.3~0.5 s，JPEG 只要几十毫秒），圆角处用墙的底色填
      if (!this._jpgCv) {
        this._jpgCv = document.createElement('canvas');
        this._jpgCv.width = W; this._jpgCv.height = H;
      }
      const jg = this._jpgCv.getContext('2d');
      jg.fillStyle = '#1e120a';
      jg.fillRect(0, 0, W, H);
      jg.drawImage(this._snapCv, 0, 0);
      return this._jpgCv.toDataURL('image/jpeg', 0.92);
    } catch (e) {
      console.warn('card snapshot failed', e);
      return null;
    }
  }

  showWall() {
    if (this.active) return;
    if (this.blocked && this.blocked()) return;      // 扭蛋/开球过程中不抢镜头
    if (this.wall.style.display === 'flex') { this.hideWall(); return; }
    this.wgrid.innerHTML = '';
    const cards = this.store.data.cards;
    if (!cards.length) {
      this.wgrid.innerHTML = '<div class="wempty">还没有卡牌，先去扭一颗吧</div>';
    }
    for (const c of cards) {
      const div = document.createElement('div');
      div.className = 'wcard';
      div.dataset.id = c.id;
      const img = document.createElement('img');
      img.src = this._faceUrl(c.id);
      div.appendChild(img);
      div.onclick = (e) => {
        e.stopPropagation();
        this.hideWall();
        const entry = this._entryOf(c.id);
        if (entry) this.open(entry, { fromWall: true });
      };
      this.wgrid.appendChild(div);
    }
    this.wall.style.display = 'flex';
    this._initIO();
    this._applyAll();
  }

  // 缓存里的图可能是坏的（旧实现拍出来的"放大局部"，看起来就是一块黑板 + 一条卡边）。
  // 读之前先验一下：解码到一张很小的画布上，平均亮度太低就当没有，交给重建。
  _thumbValid(url) {
    if (!url) return Promise.resolve(false);
    return new Promise((res) => {
      try {
        const img = new Image();
        img.onload = () => {
          try {
            const c = document.createElement('canvas');
            c.width = 32; c.height = 45;
            const g = c.getContext('2d');
            g.drawImage(img, 0, 0, 32, 45);
            const px = g.getImageData(0, 0, 32, 45).data;
            let lum = 0, dark = 0, n = 0;
            for (let i = 0; i < px.length; i += 4) {
              const L = px[i] * 0.299 + px[i + 1] * 0.587 + px[i + 2] * 0.114;
              lum += L; n++;
              if (L < 25) dark++;
            }
            // 正常卡牌：平均亮度 ~175、近黑像素 ~0.4%；坏图：~67 / ~62%
            res(n > 0 && lum / n >= 100 && dark / n <= 0.35);
          } catch (e) { res(true); }         // 解不出来就先信它
        };
        img.onerror = () => res(false);
        img.src = url;
      } catch (e) { res(true); }
    });
  }

  // 第一次打开墙：一次性把缓存读出来，命中的直接换图，没命中的进"视野内重建"队列
  async _applyAll() {
    const all = await this._idbGetAll();
    for (const el of this.wgrid.querySelectorAll('.wcard')) {
      const id = el.dataset.id;
      const img = el.querySelector('img');
      if (this.faceUrls.has(id)) { if (img) img.src = this.faceUrls.get(id); continue; }
      const hit = all.get(id);
      if (hit && await this._thumbValid(hit)) {
        this.faceUrls.set(id, hit);
        if (img) img.src = hit;
      } else if (this._io) {
        this._io.observe(el);
      }
    }
  }

  // 缩略图：内存 → IndexedDB → （都没有才）进视野时重建，一次一张
  async _applyFace(id, el) {
    if (!el) return;
    const img = el.querySelector('img');
    if (this.faceUrls.has(id)) { img.src = this.faceUrls.get(id); return; }
    const cached = await this._idbGet(id);
    if (cached && await this._thumbValid(cached)) {
      if (!this.faceUrls.has(id)) this.faceUrls.set(id, cached);
      if (img) img.src = this.faceUrls.get(id);
      return;
    }
    if (this._io && !this.faceUrls.has(id)) this._io.observe(el);
  }

  _initIO() {
    if (!this._io) {
      this._io = new IntersectionObserver((entries) => {
        for (const e of entries) {
          if (!e.isIntersecting) continue;
          const id = e.target.dataset.id;
          if (!id || this.faceUrls.has(id) || this._queued.has(id)) continue;
          this._queued.add(id);
          this._q.push(id);
        }
        this._pump();
      }, { root: this.wgrid, rootMargin: '260px 0px' });
    }
    if (this._io.disconnect) this._io.disconnect();
  }

  // 缩略图缓存（IndexedDB），第二次打开就是秒出
  _idb() {
    if (!this._dbp) {
      this._dbp = new Promise((res) => {
        try {
          const rq = indexedDB.open(THUMB_DB, 1);
          rq.onupgradeneeded = () => { rq.result.createObjectStore('t', { keyPath: 'id' }); };
          rq.onsuccess = () => res(rq.result);
          rq.onerror = () => res(null);
        } catch (e) { res(null); }
      });
    }
    return this._dbp;
  }

  async _idbGet(id) {
    const db = await this._idb();
    if (!db) return null;
    return new Promise((res) => {
      try {
        const rq = db.transaction('t', 'readonly').objectStore('t').get(id);
        // 版本对不上说明是旧实现拍的（可能是一张放大的局部），直接当没有
        rq.onsuccess = () => res(rq.result && rq.result.v === THUMB_VERSION ? rq.result.url : null);
        rq.onerror = () => res(null);
      } catch (e) { res(null); }
    });
  }

  async _idbPut(id, url) {
    const db = await this._idb();
    if (!db) return;
    try { db.transaction('t', 'readwrite').objectStore('t').put({ id, url, v: THUMB_VERSION }); } catch (e) { }
  }

  // 一次把整张表读出来，别一张一张查
  async _idbGetAll() {
    const db = await this._idb();
    const m = new Map();
    if (!db) return m;
    return new Promise((res) => {
      try {
        const rq = db.transaction('t', 'readonly').objectStore('t').openCursor();
        rq.onsuccess = (e) => {
          const c = e.target.result;
          if (c) {
            if (c.value.v === THUMB_VERSION) m.set(c.value.id, c.value.url);   // 旧版本缓存作废
            c.continue();
          } else res(m);
        };
        rq.onerror = () => res(m);
      } catch (e) { res(m); }
    });
  }

  async _pump() {
    if (this._busy) return;
    this._busy = true;
    try {
      while (this._q.length) {
        const id = this._q.shift();
        if (this.active || this.faceUrls.has(id)) continue;
        const ok = await this._buildSnap(id);
        if (!ok) this._queued.delete(id);
      }
    } finally {
      this._busy = false;
    }
  }

  async _buildSnap(id) {
    const entry = this._entryOf(id);
    if (!entry) return false;
    let card = null;
    try {
      const g = await loadGLTF(`./assets/pokemon/${id}.glb`);
      if (this.active) return true;                 // 已经点进卡牌视图了，别抢
      const model = skeletonClone(g.scene);
      // 摆到动画姿势再 fit（绑定姿势和待机姿势差很多的模型才量得准）
      const mixer = new THREE.AnimationMixer(model);
      if (g.animations && g.animations.length) {
        mixer.clipAction(g.animations[0]).play();
        mixer.update(0.4);            // 摆到动画姿势，和当场拍的保持一致
      }
      placeCardModel(id, model);
      card = buildCard(
        { id, dex: entry.dex, nameEn: EN[id] || id },
        { model, mixer }, this.backTex);
      fitModelToWindow(card, mixer, g.animations && g.animations[0]);
      this.holder.position.set(0, 0, 0);
      this.holder.rotation.set(0, 0, 0);
      this.holder.scale.setScalar(1);
      this.holder.add(card);
      this.card = card;
      card.updateMatrixWorld(true);
      const url = this._snapshotCard();
      this.holder.remove(card);
      this.card = null;
      this._disposeCard(card);
      if (!url) return false;
      this.faceUrls.set(id, url);
      this._idbPut(id, url);
      const img = this.wgrid.querySelector(`.wcard[data-id="${id}"] img`);
      if (img) img.src = url;
      return true;
    } catch (e) {
      if (card) { this.holder.remove(card); this.card = null; this._disposeCard(card); }
      return false;
    }
  }

  hideWall() {
    this.wall.style.display = 'none';
  }

  _entryOf(id) {
    const m = this.manifest;
    const rec = m && m.find((x) => x.id === id);
    return rec || { id, name: id, dex: 0 };
  }

  _faceUrl(id) {
    if (this.faceUrls.has(id)) return this.faceUrls.get(id);          // 3D 快照
    if (this.flatUrls.has(id)) return this.flatUrls.get(id);          // 纯画布兜底
    const rec = this._entryOf(id);
    const tex = makeCardFaceTexture({ id, dex: rec.dex || 0, nameEn: EN[id] || id });
    const url = tex.userData.canvas.toDataURL('image/png');
    tex.dispose();
    this.flatUrls.set(id, url);
    return url;
  }

  // ---------------- 每帧 ----------------
  update(dt) {
    if (!this.active || !this.card) return;
    if (!this.dragging) {
      this.spX.update(dt);
      this.spY.update(dt);
    }
    // 拖拽量归一化到 -1..1：横向拖 = 视角左右移，纵向拖 = 视角上下移
    const x = this.spY.x / SPRING_MAX, y = this.spX.x / SPRING_MAX;
    const eyeX = -x * EYE_X * PARALLAX_DEPTH, eyeY = y * EYE_Y * PARALLAX_DEPTH;
    const cam = this.camera;
    cam.position.set(eyeX, eyeY, CAMERA_Z);
    cam.quaternion.identity();
    cam.updateProjectionMatrix();
    // 把 z=0 平面钉在屏幕上：只改投影矩阵的切变项，窗口位置不变
    const halfHeight = CAMERA_Z * Math.tan(THREE.MathUtils.degToRad(cam.fov / 2));
    cam.projectionMatrix.elements[8] = -eyeX / (halfHeight * cam.aspect);
    cam.projectionMatrix.elements[9] = -eyeY / halfHeight;
    cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
    cam.updateMatrixWorld();
    const u = this.card.userData.holo.material.uniforms;
    u.uTilt.value = this.spY.x + this.spX.x;
    if (u.uTime) u.uTime.value = (this._t = (this._t || 0) + dt);
    if (this.card.userData.pokemon) this.card.userData.pokemon.mixer.update(dt);
  }

  render() {
    if (!this.active) return;
    const r = this.renderer;
    r.clearDepth();
    // 收纳动画里卡牌要翻 2 圈，画窗在屏幕上是斜的，轴对齐的 scissor 裁不准 —— 那 0.6 秒不裁
    if (this.saving || !this.card) {
      r.setScissorTest(false);
      r.render(this.scene, this.camera);
      return;
    }
    // 分两遍画：先画整张卡，再只画模型 —— 模型被 scissor 限制在画窗的屏幕矩形里。
    // 单遍做不到：scissor 只能按屏幕矩形裁，没法只对模型生效。
    const holder = this.card.userData.holder;
    holder.visible = false;
    r.setScissorTest(false);
    r.render(this.scene, this.camera);          // 这一遍顺带把 matrixWorld 全部刷新
    holder.visible = true;
    for (const c of this.card.children) c.visible = c === holder;
    const rect = this._windowRect();
    if (rect) {
      r.setScissor(rect.x, rect.y, rect.w, rect.h);
      r.setScissorTest(true);
    }
    r.render(this.scene, this.camera);
    for (const c of this.card.children) c.visible = true;
    r.setScissorTest(false);
  }

  // 画窗四角投影到屏幕，返回 CSS 像素矩形（y 从底边算起，gl.scissor 的口径；
  // three 内部还会再乘一次 pixelRatio）
  _windowRect() {
    const cam = this.camera, m = this.card.matrixWorld;
    const p = this._pv || (this._pv = new THREE.Vector3());
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const x of [WINDOW_RECT.x0, WINDOW_RECT.x1]) {
      for (const y of [WINDOW_RECT.y0, WINDOW_RECT.y1]) {
        p.set(x, y, FACE_Z).applyMatrix4(m).project(cam);
        const sx = (p.x * 0.5 + 0.5) * innerWidth, sy = (p.y * 0.5 + 0.5) * innerHeight;
        x0 = Math.min(x0, sx); x1 = Math.max(x1, sx);
        y0 = Math.min(y0, sy); y1 = Math.max(y1, sy);
      }
    }
    const w = x1 - x0, h = y1 - y0;
    if (!(w > 1 && h > 1)) return null;         // 卡牌还没进画面 / 背对镜头
    return { x: Math.floor(x0), y: Math.floor(y0), w: Math.ceil(w), h: Math.ceil(h) };
  }
}
