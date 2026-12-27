import * as THREE from 'three';
import { tween, easeInOut, easeOutBack, fitToHeight } from './util.js';
import { loadGLTF } from './assets.js';
import { loadPokeAnims, buildClips } from './pokeanim.js';

const BALL_R_FOCUS = 0.17;

// 聚焦观察：托盘里的球 → 画面中心 → 开球 → 宝可梦 → 合球 → 收进右下角
export class FocusBall {
  constructor({ scene, camera, camState, renderer, bokeh, hiGltf, ui, store, A }) {
    this.scene = scene;
    this.camera = camera;
    this.camState = camState;
    this.renderer = renderer;
    this.bokeh = bokeh;
    this.ui = ui;
    this.store = store;

    // 托盘上球停的位置；出货时球从门后的暗处滚出来
    this.BALL_R_TRAY = A.ball.r;          // 托盘上的球径跟场景走
    this.trayStop = new THREE.Vector3(A.tray.stop[0], A.tray.stop[1], A.tray.stop[2]);
    this.doorOut = new THREE.Vector3(A.tray.stop[0], A.tray.stop[1], 0.40);

    this.baseExposure = renderer.toneMappingExposure;

    // 球本体（高模，带开合动画）
    this.root = new THREE.Group();
    this.root.name = 'FocusBall';
    this.tilt = new THREE.Group();
    this.tilt.add(this.root);
    this.holder = new THREE.Group();
    this.holder.add(this.tilt);
    this.holder.visible = false;
    scene.add(this.holder);

    this.ballRoot = hiGltf.scene;
    this.ballRoot.scale.setScalar(1);
    this.root.add(this.ballRoot);

    this.mixer = new THREE.AnimationMixer(this.ballRoot);
    this.action = this.mixer.clipAction(hiGltf.animations[0]);
    this.action.play();
    this.action.paused = true;
    this.setLidFrame(0);

    // 宝可梦容器
    this.pokeHolder = new THREE.Group();
    this.pokeHolder.position.set(0, 0.02, 0);
    this.root.add(this.pokeHolder);
    // 点击代理：罩在小精灵身上。点它 = 互动；点下面的球 = 收起。
    this.pokeHit = new THREE.Mesh(
      new THREE.SphereGeometry(1, 12, 10),
      new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false })
    );
    this.pokeHit.name = 'PokeHit';
    this.pokeHit.visible = false;
    this.pokeHolder.add(this.pokeHit);
    this.poke = null;          // { model, mixer }
    this.pokeId = null;
    this.pokeCache = new Map();

    // 点击代理（球在画面中心时更好点）
    this.hit = new THREE.Mesh(
      new THREE.SphereGeometry(1, 12, 10),
      new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false })
    );
    this.hit.name = 'FocusBallHit';
    this.hit.visible = false;
    scene.add(this.hit);

    this.mode = 'hidden';      // hidden | physics | tray | focus | flying
    this.flying = false;
    this.physicsBody = null;   // 滚动中的球：位置 / 旋转每帧从刚体抄
    this.openAmount = 0;
    this.spinSpeed = 0;
    this.spinVel = 0;
    this.dragging = false;
    this.autoSpin = 0;
    this.zoom = 1;
    // 滚轮缩放的是小精灵本身（不是球、也不是镜头）
    this.pokeZoom = 1;
    this.pokeZoomTarget = 1;
    this.pokeReveal = 0.001;     // 出场 / 收起的缩放：补间只改它，update 里再乘上 pokeZoom
    this.hopT = -1;              // 没有互动片段时的原地跳
    this.interaction = null;     // 正在播的互动动作
    this.lastClip = null;

    // 交互用的临时量
    this._q = new THREE.Quaternion();
  }

  // ---------- 动画帧控制 ----------
  setLidFrame(f) {
    this.action.time = Math.max(0, Math.min(60, f)) / 24;
    this.mixer.update(0);
  }

  // ---------- 出货：球由物理引擎驱动，这里只负责显示 ----------
  // 物理球从门后滚出来期间，高模球每帧从刚体抄位置和旋转，
  // 这样后面开球动画接着的是同一个球，不会跳变。
  attachPhysics(body) {
    this.physicsBody = body;
    this.holder.visible = true;
    this.hit.visible = false;          // 滚落途中不可点
    this.mode = 'physics';
    this.holder.position.copy(this.doorOut);
    this.root.quaternion.identity();
    this.tilt.rotation.set(0, 0, 0);
    this.setLidFrame(0);
    this.setScale(this.BALL_R_TRAY);
    this.hidePoke(0);
  }

  // 停稳（或超时兜底）后：吸附到托盘停点，交回托盘状态
  settleToTray() {
    this.physicsBody = null;
    this.holder.position.copy(this.trayStop);
    this.root.quaternion.identity();
    this.tilt.rotation.set(0, 0, 0);
    this.mode = 'tray';
    this.setHitAtTray();
  }

  setScale(r) {
    this.ballRoot.scale.setScalar(r);
  }

  // 停在托盘时，点击代理跟着球走（托盘球在屏幕上只有几十像素，代理放大到 0.19）
  setHitAtTray() {
    this.hit.visible = true;
    this.hit.position.copy(this.trayStop);
    this.hit.scale.setScalar(0.19);
  }

  // ---------- 进入聚焦 ----------
  focusIn(onDone) {
    const dir = new THREE.Vector3().subVectors(this.camState.target, this.camera.position).normalize();
    const to = this.camera.position.clone().addScaledVector(dir, 1.4);
    const from = this.holder.position.clone();
    const r0 = this.ballRoot.scale.x;
    this.mode = 'focus';
    this.flying = true;                // 飞向画面中心途中：点球不算数（否则开球的 y 补间会和飞行补间打架，球会掉到镜头外面）
    this.hit.visible = false;          // 飞向画面中心途中不可点，落位后再打开
    this.zoom = 1;
    this.tilt.rotation.set(0, 0, 0);
    this.root.rotation.set(0, 0, 0);
    this.holder.rotation.set(0, 0, 0);

    // 景深 + 压暗
    this.bokeh.enabled = true;
    if (this.bokeh.uniforms && this.bokeh.uniforms['focus']) this.bokeh.uniforms['focus'].value = 1.4;
    tween(0.35, k => {
      this.renderer.toneMappingExposure = this.baseExposure + (this.baseExposure * 0.7 - this.baseExposure) * k;
    });

    tween(0.7, k => {
      const e = easeInOut(k);
      this.holder.position.lerpVectors(from, to, e);
      this.ballRoot.scale.setScalar(r0 + (BALL_R_FOCUS - r0) * e);
    }, () => {
      this.hit.visible = true;
      this.flying = false;
      this.mode = 'focus';
      if (onDone) onDone();
    });
  }

  // ---------- 开球 ----------
  open(onDone) {
    if (this.flying) return;
    if (this.mode !== 'focus' && this.mode !== 'open') return;
    this.mode = 'opening';
    this.autoSpin = 0;
    // 开球前把球的朝向归到 0（铰链在 -Z），这样盖子往后方翻开，不会挡在宝可梦前面
    const ry0 = this.holder.rotation.y;
    const ry1 = Math.round(ry0 / (Math.PI * 2)) * Math.PI * 2;
    tween(0.9, k => { this.holder.rotation.y = ry0 + (ry1 - ry0) * easeInOut(k); });
    // 打开后宝可梦要站到球上，整体下移一点让头不出画
    const y0 = this.holder.position.y;
    tween(0.9, k => {
      const e = easeInOut(k);
      this.holder.position.y = y0 - 0.13 * e;
    });
    const dur = 1.0;
    tween(dur, k => {
      this.setLidFrame(24 * k);
    }, () => {
      this.setLidFrame(24);
      this.mode = 'open';
      if (onDone) onDone();
    });
  }

  // ---------- 合球 ----------
  close(onDone) {
    this.mode = 'closing';
    const y0 = this.holder.position.y;
    tween(0.7, k => {
      this.holder.position.y = y0 + 0.13 * easeInOut(k);
    });
    tween(0.3, k => {
      this.pokeReveal = Math.max(0.001, 1 - k);
    }, () => {
      this.hidePoke(0);
      tween(1.0, k => {
        this.setLidFrame(36 + 24 * k);
      }, () => {
        this.setLidFrame(60);
        this.mode = 'focus';
        if (onDone) onDone();
      });
    });
  }

  // ---------- 宝可梦 ----------
  // 预载：把模型挂到球里（缩到极小），几何 / 贴图在随后的几帧里就上传完了
  async preload(id) {
    const data = await this.loadPokemon(id);
    // 预载的 promise 可能比开球晚到（模型 + 互动片段有几 MB）。这时小精灵已经在出场，
    // 再把 pokeReveal 打回 0.001 就等于把它藏起来 —— 它会永远不出现。已经在开 / 已经开着就别碰。
    if (this.mode === 'opening' || this.mode === 'open' || this.mode === 'closing') return data;
    if (this.poke !== data) {
      if (this.poke) this.pokeHolder.remove(this.poke.model);
      this.poke = data;
      this.pokeId = id;
      this.pokeHolder.add(data.model);
    }
    this.pokeReveal = 0.001;
    this._placePokeHit(data);
    data.mixer.setTime(0);
    return data;
  }

  async showPokemon(id, onDone) {
    const data = await this.loadPokemon(id);
    // 等模型的那几帧里用户可能已经按了返回 / 合了球：这时别再把小精灵放出来
    if (this.mode !== 'open') return;
    if (this.poke && this.poke !== data) {
      this.pokeHolder.remove(this.poke.model);
    }
    this.poke = data;
    this.pokeId = id;
    this.pokeHolder.add(data.model);
    this.pokeReveal = 0.001;
    this.pokeZoom = this.pokeZoomTarget = 1;
    this.hopT = -1;
    this._placePokeHit(data);
    data.mixer.setTime(0);
    tween(0.4, k => {
      this.pokeReveal = Math.max(0.001, easeOutBack(k));
    }, () => onDone && onDone());
  }

  // 点击代理跟着模型走：中心放在包围盒中心，形状按包围盒三个方向各自的一半（椭球，比正球贴合）
  _placePokeHit(data) {
    // 必须用「蒙皮后的真实顶点」量，和 fitToHeight 同一口径：有的模型网格本身是大单位
    // （原始几何 3.8 个单位高），蒙皮矩阵里带缩放，套完骨骼才是 0.45 m。
    // 直接用 geometry.boundingBox 会量出 3 倍大的框，中心还偏到脚下去 —— 点球就永远点不到。
    // 在模型自己的坐标系里量，再乘上 fitToHeight 给的缩放 / 位移，换算到 pokeHolder 坐标系。
    // 不走世界矩阵：预载时 holder 可能缩到 0.001，用世界坐标反算会爆。
    data.model.updateMatrixWorld(true);
    const inv = new THREE.Matrix4().copy(data.model.matrixWorld).invert();
    const box = new THREE.Box3();
    const tmp = new THREE.Box3();
    const v = new THREE.Vector3();
    data.model.traverseVisible(o => {
      if (!o.isMesh || !o.geometry || !o.geometry.attributes.position) return;
      const pos = o.geometry.attributes.position;
      tmp.makeEmpty();
      for (let i = 0; i < pos.count; i++) {
        o.getVertexPosition(i, v);          // SkinnedMesh 会套骨骼矩阵
        v.applyMatrix4(o.matrixWorld).applyMatrix4(inv);
        tmp.expandByPoint(v);
      }
      box.union(tmp);
    });
    box.applyMatrix4(data.model.matrix);
    const c = box.getCenter(new THREE.Vector3());
    const s = box.getSize(new THREE.Vector3());
    this.pokeHit.position.copy(c);
    this.pokeHit.scale.set(Math.max(s.x, 0.02) * 0.5, Math.max(s.y, 0.02) * 0.5, Math.max(s.z, 0.02) * 0.5);
    this.pokeHit.visible = true;
  }

  // 滚轮：缩放小精灵本身
  zoomPoke(deltaY, deltaMode = 0) {
    if (this.mode !== 'open' || !this.poke) return;
    const px = deltaY * (deltaMode === 1 ? 16 : deltaMode === 2 ? 300 : 1);
    this.pokeZoomTarget = Math.min(1.8, Math.max(0.5, this.pokeZoomTarget * Math.exp(-px * 0.0012)));
  }

  // 点击小精灵：播一段互动动作（成品里抽出来的 glad01 / notice01）。
  // 没有片段的（巴大蝶 / 百变怪 / 波克比）就原地跳一下 + 转半圈。
  playInteraction() {
    const d = this.poke;
    if (!d || this.mode !== 'open') return false;
    if (d.clips && d.clips.length) {
      if (d.interactionAction) return false;          // 正在播，等它播完
      const pool = d.clips.filter(c => c !== this.lastClip);
      const list = pool.length ? pool : d.clips;
      const clip = list[Math.floor(Math.random() * list.length)];
      this.lastClip = clip;
      const act = d.mixer.clipAction(clip);
      act.reset();
      act.setLoop(THREE.LoopOnce, 1);
      act.clampWhenFinished = true;
      if (d.idle) d.idle.fadeOut(0.18);
      act.fadeIn(0.18).play();
      d.interactionAction = act;
    } else {
      if (this.hopT >= 0) return false;
      this.hopT = 0;
    }
    return true;
  }

  async loadPokemon(id) {
    // 缓存的是 promise，不是结果：扭蛋时 startDispense 和 enterFocus 会先后各预载一次，
    // 只缓存结果的话两次调用各发一次请求、各建一个模型，后到的那次会把先到的覆盖掉。
    if (this.pokeCache.has(id)) return this.pokeCache.get(id);
    const pending = (async () => {
    const g = await loadGLTF(`./assets/pokemon/${id}.glb`);
    const model = g.scene;
    const mixer = new THREE.AnimationMixer(model);
    let idle = null;
    if (g.animations && g.animations.length) {
      idle = mixer.clipAction(g.animations[0]);
      idle.play();
      mixer.update(0.4);      // 先摆到待机姿势再量：绑定姿势和待机姿势差很多的模型（烈空坐）按绑定姿势量会缩成一个点
    }
    // 藤蔓 / 触手是攻击专用网格（成品 vine-display.js:5-20）：GLB 里没有可见性动画，待机时它们
    // 直挺挺朝镜头伸出 4 个单位，会直接从精灵球里穿出去；还会把包围盒撑大，按并集居中之后
    // 身体整个退到球后面。卡牌视图的 placeCardModel 也是这么处理的：先摘掉再量，量完挂回去。
    const vines = [];
    model.traverse(o => {
      if (o.isMesh && /(?:tuta|vine)_mesh/i.test(o.name)) vines.push([o.parent, o]);
    });
    for (const [p, m] of vines) if (p) p.remove(m);
    // 球径 0.34：高度 0.45 是既有口径，再加一条「最长的边也不超过 0.45」，趴着的宽体模型
    // （妙蛙花宽 1.94 高 1.39）就不会比球还宽了。
    fitToHeight(model, 0.45, 0.45);
    for (const [p, m] of vines) { m.visible = false; if (p) p.add(m); }
    const data = { model, mixer, idle, clips: [], interactionAction: null };
    // 互动片段：后台加载（每只 0.1~1.5 MB），到了再挂到 mixer 上
    data.clipsReady = loadPokeAnims(id).then(j => { data.clips = buildClips(model, j); return data.clips; });
    mixer.addEventListener('finished', (e) => {
      if (e.action !== data.interactionAction) return;
      e.action.fadeOut(0.25);
      data.interactionAction = null;
      if (data.idle) data.idle.reset().fadeIn(0.25).play();
    });
    return data;
    })();
    this.pokeCache.set(id, pending);
    return pending;
  }

  hidePoke(dur = 0.3) {
    this.pokeReveal = 0.001;
    this.pokeHit.visible = false;
    this.hopT = -1;
    const d = this.poke;
    if (d && d.interactionAction) {
      d.interactionAction.stop();
      d.interactionAction = null;
      if (d.idle) d.idle.reset().play();
    }
  }

  // 切到卡牌视图时整个收起来（背景留场景，不留半空一颗球）
  hideAll() {
    this.holder.visible = false;
    this.hit.visible = false;
    this.hidePoke(0);
    this.mode = 'hidden';
  }

  // ---------- 合球后飞到右下角 ----------
  flyToCorner(onDone) {
    this.hit.visible = false;
    const ndc = new THREE.Vector3(0.80, -0.75, 0.5).unproject(this.camera);
    const dir = ndc.sub(this.camera.position).normalize();
    const to = this.camera.position.clone().addScaledVector(dir, 1.4);
    const from = this.holder.position.clone();
    const r0 = this.ballRoot.scale.x;
    tween(0.6, k => {
      const e = easeInOut(k);
      this.holder.position.lerpVectors(from, to, e);
      this.ballRoot.scale.setScalar(r0 + (0.03 - r0) * e);
      this.holder.rotation.z = e * 0.6;
    }, () => {
      this.holder.visible = false;
      this.holder.rotation.set(0, 0, 0);
      this.mode = 'hidden';
      if (onDone) onDone();
    });
  }

  // ---------- 从收藏图标重新查看（球已经是打开的）----------
  reopenAtCenter() {
    this.flying = false;
    const dir = new THREE.Vector3().subVectors(this.camState.target, this.camera.position).normalize();
    this.holder.position.copy(this.camera.position).addScaledVector(dir, 1.4);
    this.holder.position.y -= 0.13;      // 和开球后的构图保持一致
    this.holder.visible = true;
    this.holder.rotation.set(0, 0, 0);
    this.root.rotation.set(0, 0, 0);
    this.tilt.rotation.set(0, 0, 0);
    this.setScale(BALL_R_FOCUS);
    this.setLidFrame(30);
    this.hit.visible = true;
    this.hit.position.copy(this.holder.position);
    this.mode = 'open';
    this.bokeh.enabled = true;
    this.renderer.toneMappingExposure = this.baseExposure * 0.7;
  }

  // ---------- 拖拽旋转 ----------
  onDrag(dx, dy) {
    if (this.mode !== 'focus' && this.mode !== 'open') return;
    const d = dx * 0.008;
    this.holder.rotation.y += d;
    this.spinVel = d;                 // 松手后的惯性
    this.tilt.rotation.x = Math.max(-0.5, Math.min(0.5, this.tilt.rotation.x + dy * 0.006));
    this.autoSpin = 0;
  }

  // ---------- 每帧 ----------
  update(dt) {
    if (this.mode === 'physics' && this.physicsBody) {
      const t = this.physicsBody.translation();
      const r = this.physicsBody.rotation();
      this.holder.position.set(t.x, t.y, t.z);
      this.root.quaternion.set(r.x, r.y, r.z, r.w);
    }
    if (this.mode === 'focus' || this.mode === 'open') {
      // 松手后带惯性（每帧 ×0.9），停稳了再恢复自转
      if (!this.dragging) {
        if (Math.abs(this.spinVel) > 0.0002) {
          this.holder.rotation.y += this.spinVel;
          this.spinVel *= 0.9;
        } else if (this.mode === 'focus') {
          this.holder.rotation.y += Math.PI * 2 * 0.4 * dt;
        }
        this.tilt.rotation.x *= Math.max(0, 1 - dt * 3);
      }
      this.holder.scale.setScalar(this.zoom);
      this.hit.position.copy(this.holder.position);
      this.hit.scale.setScalar(BALL_R_FOCUS * 1.25);
    }
    // 小精灵：滚轮缩放（带阻尼）× 出场缩放；没有互动片段时点一下会原地跳
    if (this.poke) {
      this.pokeZoom += (this.pokeZoomTarget - this.pokeZoom) * Math.min(1, dt * 12);
      let s = Math.max(0.001, this.pokeReveal * this.pokeZoom);
      let y = 0.02, ry = 0;
      if (this.hopT >= 0) {
        this.hopT += dt;
        const k = this.hopT / 0.62;
        if (k >= 1) this.hopT = -1;
        else {
          y += Math.sin(k * Math.PI) * 0.11;
          ry = Math.sin(k * Math.PI) * 0.5;
          s *= 1 + Math.sin(k * Math.PI * 2) * 0.06;
        }
      }
      this.pokeHolder.scale.setScalar(s);
      this.pokeHolder.position.y = y;
      this.pokeHolder.rotation.y = ry;
      this.poke.mixer.update(dt);
    }
    this.mixer.update(0);
  }
}
