import { PokedexView } from './pokedex-view.js';
import { PokedexDom } from './pokedex-dom.js';
import { enhancePokedex } from './pokedex-look.js';
import { applyPokedexTextures } from './pokedex-textures.js';
import { injectPokedexStyle } from './pokedex-style.js';
import { loadGLTF } from '../assets.js';
import { POKEDEX_GLB } from './pokedex-paths.js';
import { clamp } from './pokedex-util.js';

class PokedexApp {
  constructor({ store, manifest, ui, sound } = {}) {
    this.store = store || null;
    this.manifest = manifest || [];
    this.ui = ui || null;
    this.sound = sound || null;

    injectPokedexStyle();
    this.dom = new PokedexDom({
      store: this.store,
      manifest: this.manifest,
      onOpen: () => this.open(),
      onClose: () => this.close(),
    });

    this.view = null;
    this.look = null;
    this.stats = { triangles: 0, drawCalls: 0, loadMs: 0 };
    this._open = false;
    this._loaded = false;

    // isOpen 是 getter（对外接口约定）
    Object.defineProperty(this, 'isOpen', {
      get: () => this._open,
      enumerable: true,
      configurable: true,
    });

    this._onResize = () => this._resize();
    addEventListener('resize', this._onResize);
    this._onKey = (e) => this._key(e);
    addEventListener('keydown', this._onKey);
    this._onMove = (e) => this._move(e);
    addEventListener('pointermove', this._onMove, { passive: true });

    this.dom.setCount(this.dom.cardCount());
    this._syncBadge();
  }

  // ---------------- 资源加载（后台，不阻塞页面） ----------------

  async _load() {
    const t0 = performance.now();
    try {
      const asset = await loadGLTF(POKEDEX_GLB);
      const view = new PokedexView({ asset, host: this.dom.root });
      this.view = view;
      this.look = enhancePokedex(view);
      try {
        await applyPokedexTextures(view);
      } catch (e) {
        console.warn('[pokedex] 材质贴图增强失败，保留模型原始材质', e);
      }
      view.resize();
      this._loaded = true;
      this.stats.loadMs = Math.round(performance.now() - t0);
      return true;
    } catch (e) {
      // 资源挂了也不能让功能消失：降级成纯 DOM 的图鉴按钮
      console.warn('[pokedex] 图鉴模型加载失败，降级为纯 DOM 图鉴按钮', e);
      this.dom.enableFallback();
      this.stats.loadMs = Math.round(performance.now() - t0);
      return false;
    }
  }

  // ---------------- 每帧 ----------------

  update(dt) {
    if (!this.view) return;
    this.view.update(dt);
    if (this.look) this.look.update(dt);
    const b = this.view.screenBox;
    this.dom.setModelBox(b, this.view.fly < 0.02, this.view.fly < 0.5);
    this.stats.triangles = this.view.stats.triangles;
    this.stats.drawCalls = this.view.stats.drawCalls;
  }

  // ---------------- 开关 ----------------

  open() {
    if (this._open) return;
    this._open = true;
    this.dom.showPanel(true);
    if (this.view) this.view.open();
    if (this.sound && this.sound.click) { try { this.sound.click(); } catch (e) { } }
  }

  close() {
    if (!this._open) return;
    this._open = false;
    this.dom.showPanel(false);
    if (this.view) this.view.close();
  }

  // 可选：主工程切到别的全屏界面（比如卡牌视图）时可以把左下角入口收起来
  setDockVisible(v) {
    this._dockVisible = v !== false;
    if (this.view) this.view.setVisible(this._dockVisible);
    this.dom.setDockVisible(this._dockVisible);
  }

  // 卡牌刚入包时调用：角标 +1、模型跳一下
  notifyCardSaved() {
    this._syncBadge();
    this.dom.popBadge();
    if (this.view) this.view.pop();
  }

  _syncBadge() {
    this.dom.setCount(this.dom.cardCount());
  }

  // ---------------- 事件 ----------------

  _key(e) {
    if (!this._open) return;
    if (e.key === 'Escape') { e.preventDefault(); this.close(); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); this.dom.prev(); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); this.dom.next(); }
  }

  _move(e) {
    if (!this.view) return;
    const b = this.view.screenBox;
    const inside = e.clientX >= b.left && e.clientX <= b.left + b.width &&
      e.clientY >= b.top && e.clientY <= b.top + b.height;
    const hover = inside && this.view.fly < 0.5;
    this.view.setHover(hover);
    if (hover) {
      this.view.setPointer(
        clamp((e.clientX / innerWidth) * 2 - 1, -1, 1),
        clamp((e.clientY / innerHeight) * 2 - 1, -1, 1)
      );
    } else {
      this.view.setPointer(0, 0);
    }
  }

  _resize() {
    if (this.view) this.view.resize();
  }
}

/**
 * 装一个左下角的宝可梦图鉴。
 *
 *   const pokedex = await installPokedex({ renderer, scene, camera, store, manifest, ui, sound });
 *
 * 返回对象：
 *   ready            Promise（模型加载完就 resolve，失败也不 reject）
 *   update(dt)       每帧调用
 *   open() / close() 打开 / 关闭图鉴
 *   isOpen           getter：当前是否打开
 *   notifyCardSaved() 卡牌刚入包时调用
 *   stats            { triangles, drawCalls, loadMs }
 *
 * 渲染走独立的 WebGLRenderer + 独立 canvas，不碰主场景，也不影响主渲染器的后处理链。
 */
export async function installPokedex({ renderer, scene, camera, store, manifest, ui, sound } = {}) {
  const app = new PokedexApp({ store, manifest, ui, sound });
  app.ready = app._load();          // 后台加载 pokedex.glb，不阻塞页面
  app.ready.catch(() => { });       // ready 永远不 reject
  if (typeof window !== 'undefined') window.__pokedex = app;
  return app;
}
