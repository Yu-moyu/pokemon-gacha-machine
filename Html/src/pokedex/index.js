// 左下角的宝可梦图鉴：停靠时是一个小模型，点开后飞到场中展开成翻卡图鉴（Kapian 的 PokedexPack）。
// 卡牌本身不落库到别处——收藏的卡就是图鉴里的卡，卡面缩略图走 assets/card-thumbs/<id>.jpg。
import { PokedexPack } from './pokedex-pack.js';
import { enhancePokedex } from './pokedex-look.js';
import { applyPokedexTextures } from './pokedex-textures.js';
import { loadGLTF } from '../assets.js';
import { POKEDEX_GLB } from './pokedex-paths.js';
import { CardLibrary } from '../holo/card-library.js';

// 停靠时模型的高度（px）。原来那版图鉴画布是 200px，这里收小一圈。
const DOCK_PIXELS = 118;
const TOUR_DWELL = 700;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function installPokedex({ store, manifest, blocked, onOpenCard, onViewChange } = {}) {
  const root = document.createElement('div');
  root.id = 'dex-root';
  document.body.appendChild(root);

  const button = document.createElement('button');
  button.type = 'button';
  button.id = 'pack-button';     // 卡牌回收动画（holo-card.beginReturn）按这个 id 找落点
  button.className = 'dex-dock';
  button.title = '打开图鉴';
  button.setAttribute('aria-label', '打开宝可梦图鉴');
  const badge = document.createElement('span');
  badge.className = 'dex-dock-badge';
  badge.hidden = true;
  button.appendChild(badge);
  document.body.appendChild(button);

  const library = new CardLibrary(manifest || []);
  const dexCards = () => (store.data.cards || [])
    .map((card) => library.entry(card.id))
    .filter(Boolean)
    .map((entry) => ({ pokemonId: entry.id, image: `./assets/card-thumbs/${entry.id}.jpg`, entry }));

  const tourButton = document.createElement('button');
  tourButton.className = 'pokedex-tour';
  tourButton.setAttribute('aria-pressed', 'false');
  tourButton.innerHTML = '<span>↻</span><strong>自动翻卡</strong><small>第一张翻到最后再翻回来</small>';

  let tourToken = 0;
  let tourRunning = false;
  const paintTour = () => {
    tourButton.setAttribute('aria-pressed', String(tourRunning));
    tourButton.querySelector('strong').textContent = tourRunning ? '停止翻卡' : '自动翻卡';
  };
  const stopTour = () => {
    if (!tourRunning) return;
    tourToken += 1;
    tourRunning = false;
    paintTour();
  };
  async function runTour() {
    const pack = app.pack;
    if (!pack || !pack.viewer) return;
    const token = ++tourToken;
    tourRunning = true;
    paintTour();
    while (token === tourToken && pack.viewer && !pack.idle) await sleep(60);
    for (const direction of [1, -1]) {
      for (let step = 0; step < pack.store.cards.length - 1; step += 1) {
        if (token !== tourToken || !pack.viewer) return;
        pack.switchCard(direction);
        while (token === tourToken && pack.viewer && !pack.idle) await sleep(40);
        await sleep(TOUR_DWELL);
      }
    }
    if (token !== tourToken) return;
    tourToken += 1;
    tourRunning = false;
    paintTour();
  }

  const app = {
    pack: null,
    look: null,
    ready: null,
    dockVisible: true,
    stats: { triangles: 0, drawCalls: 0, loadMs: 0 },

    get isOpen() { return !!this.pack?.viewer; },

    open() {
      const pack = this.pack;
      if (!pack || pack.viewer || pack.transition || pack.receiving) return;
      pack.openViewer();
    },

    // 模型在卡牌飞行途中不接关闭请求，等它空下来再合上
    async close() {
      const pack = this.pack;
      if (!pack?.viewer) return;
      stopTour();
      while (pack.viewer && !pack.idle) await sleep(40);
      if (pack.viewer) pack.closeViewer();
    },

    setDockVisible(visible) {
      this.dockVisible = visible !== false;
      root.classList.toggle('dock-hidden', !this.dockVisible);
      // 用 visibility 而不是 hidden：卡牌回收动画要拿这个按钮的位置当落点
      button.style.visibility = this.dockVisible ? '' : 'hidden';
    },

    // 卡牌刚入库：角标 +1，并把这张卡亮在图鉴上
    notifyCardSaved(id) {
      this.syncBadge();
      button.classList.remove('pop');
      void button.offsetWidth;
      button.classList.add('pop');
      const show = () => {
        const pack = this.pack;
        if (!pack) return;
        pack.store.cards = dexCards();
        const index = pack.store.cards.findIndex((card) => card.pokemonId === id);
        if (index >= 0) pack.selectedIndex = index;
        this.open();
      };
      if (this.pack) show(); else this.ready.then(show);
    },

    syncBadge() {
      const count = (store.data.cards || []).length;
      badge.textContent = String(count);
      badge.hidden = !count;
    },

    update(dt) {
      const pack = this.pack;
      if (!pack) return;
      const busy = pack.viewer || pack.transition || pack.opening || pack.receiving
        || pack.cardReveal || pack.cardSwitch || pack.selection;
      if (!this.dockVisible && !busy) return;
      this.look?.update(dt);
      pack.update(dt);
      this.stats.triangles = pack.renderer.info.render.triangles;
      this.stats.drawCalls = pack.renderer.info.render.calls;
    },
  };

  app.syncBadge();

  const t0 = performance.now();
  app.ready = (async () => {
    try {
      const asset = await loadGLTF(POKEDEX_GLB);
      const pack = new PokedexPack({
        asset,
        store: { cards: dexCards() },
        library,
        button,
        host: root,
        dockPixels: DOCK_PIXELS,
        onSelect: (card, prepared) => { if (prepared) onOpenCard?.(card.entry, prepared); },
        onViewChange: (active) => {
          tourButton.classList.toggle('visible', active);
          if (!active) stopTour();
          onViewChange?.(active);
        },
      });
      app.pack = pack;
      app.look = enhancePokedex(pack);
      try {
        await applyPokedexTextures(pack);
      } catch (e) {
        console.warn('[pokedex] 材质贴图增强失败，保留模型原始材质', e);
      }
      pack.resize();
      root.appendChild(tourButton);
      app.stats.loadMs = Math.round(performance.now() - t0);
      return true;
    } catch (e) {
      console.warn('[pokedex] 图鉴模型加载失败', e);
      button.style.display = 'none';
      app.stats.loadMs = Math.round(performance.now() - t0);
      return false;
    }
  })();
  app.ready.catch(() => { });

  button.addEventListener('click', () => {
    if (blocked?.()) return;
    if (app.pack) app.open();
    else app.ready.then((ok) => { if (ok) app.open(); });
  });
  tourButton.addEventListener('click', () => (tourRunning ? stopTour() : runTour()));
  root.addEventListener('wheel', stopTour, { capture: true, passive: true });
  root.addEventListener('pointerdown', (event) => {
    if (!event.target.closest?.('.pokedex-tour')) stopTour();
  }, { capture: true });
  document.addEventListener('keydown', (event) => {
    const pack = app.pack;
    if (!pack?.viewer) return;
    if (event.key === 'Escape') { event.preventDefault(); app.close(); }
    else if (event.key === 'a' || event.key === 'A' || event.key === 'ArrowLeft') { stopTour(); pack.switchCard(-1); }
    else if (event.key === 'd' || event.key === 'D' || event.key === 'ArrowRight') { stopTour(); pack.switchCard(1); }
  });

  if (typeof window !== 'undefined') window.__pokedex = app;
  return app;
}
