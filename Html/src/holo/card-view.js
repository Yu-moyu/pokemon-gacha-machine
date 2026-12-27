// 卡牌全屏视图：扭蛋开出来的 3D 镭射卡，以及从图鉴里点开的那张卡。
import { HoloCard } from './holo-card.js';

const numberOf = (entry) => String(entry.dex || entry.id).padStart(3, '0');

export class HoloView {
  constructor({ library, onSave, onClose } = {}) {
    this.library = library;
    this.onSave = onSave || (() => {});
    this.onClose = onClose || (() => {});
    this.session = 0;
    this.current = null;
    this.leaving = false;

    const root = document.createElement('div');
    root.id = 'holo-viewer';
    root.className = 'viewer';
    root.hidden = true;
    root.innerHTML = `
      <div class="viewer-layer"></div>
      <div class="viewer-top">
        <div class="viewer-title"><span class="viewer-number"></span><h2></h2><span class="viewer-badge" hidden>闪光</span></div>
        <button type="button" class="viewer-close" aria-label="关闭卡牌">✕</button>
      </div>
      <p class="viewer-loading" hidden>正在唤醒宝可梦…</p>
      <div class="viewer-actions"><button type="button" class="viewer-save"><b>收进图鉴</b><span>存进左下角的图鉴</span></button></div>
      <p class="viewer-hint">按住卡牌拖拽倾斜 · 滚轮缩放 · Esc 关闭</p>`;
    document.body.appendChild(root);
    this.root = root;
    this.layer = root.querySelector('.viewer-layer');
    this.numberEl = root.querySelector('.viewer-number');
    this.nameEl = root.querySelector('.viewer-title h2');
    this.badgeEl = root.querySelector('.viewer-badge');
    this.loadingEl = root.querySelector('.viewer-loading');
    this.saveBtn = root.querySelector('.viewer-save');

    this.saveBtn.addEventListener('click', () => this.save());
    root.querySelector('.viewer-close').addEventListener('click', () => this.dismiss());
    // 点卡牌以外的空白处也能关（拖拽卡牌不算：按下和抬起都落在背景上才算）
    let backdropDown = false;
    const onBackdrop = (event) => event.target === root || event.target === this.layer;
    root.addEventListener('pointerdown', (event) => { backdropDown = onBackdrop(event); });
    root.addEventListener('pointerup', (event) => {
      if (backdropDown && onBackdrop(event)) this.dismiss();
      backdropDown = false;
    });
    document.addEventListener('keydown', (event) => {
      if (root.hidden || event.key !== 'Escape') return;
      event.preventDefault();
      this.dismiss();
    });
    window.addEventListener('resize', () => { if (!root.hidden) this.current?.card.setEntrance(1); });
  }

  paint(entry, canSave) {
    this.numberEl.textContent = `#${numberOf(entry)}`;
    this.nameEl.textContent = `${entry.name.replace(/\s*·\s*闪光$/, '')} · ${entry.english || ''}`.trim();
    this.badgeEl.hidden = !entry.shiny;
    this.saveBtn.hidden = !canSave;
    this.loadingEl.hidden = true;
    this.loadingEl.textContent = '正在唤醒宝可梦…';
  }

  async open(id) {
    const token = ++this.session;
    this.dropCard();
    this.root.hidden = false;
    document.body.classList.add('viewer-open');
    const entry = this.library.entry(id);
    if (!entry) throw new Error(`找不到编号 ${id} 的宝可梦`);
    this.paint(entry, true);
    this.loadingEl.hidden = false;
    let loaded;
    try {
      loaded = await this.library.instantiate(id);
    } catch (error) {
      this.loadingEl.textContent = '卡牌角色加载失败';
      throw error;
    }
    if (token !== this.session) return;
    const card = new HoloCard(this.layer, loaded.entry, loaded.model, loaded.model.userData.cardAnimation || loaded.animation);
    this.current = { entry: loaded.entry, card, canSave: true };
    this.loadingEl.hidden = true;
    await this.playEntrance(card, token);
    if (this.current?.card !== card) return;
    card.setInteractive(true);
    card.cardElement.focus({ preventScroll: true });
  }

  // 图鉴里点开的卡：模型和动画已经在跑，直接把同一张卡交过来，不重新加载
  showPrepared(entry, prepared) {
    this.session += 1;
    this.dropCard();
    this.root.hidden = false;
    document.body.classList.add('viewer-open');
    this.paint(entry, false);
    this.layer.appendChild(prepared.element);
    prepared.scene.target.set(0, 0);
    prepared.scene.current.set(0, 0);
    prepared.scene.resize();
    prepared.setEntrance(1);
    this.current = { entry, card: prepared, canSave: false };
    prepared.setInteractive(true);
    prepared.cardElement.focus({ preventScroll: true });
  }

  playEntrance(card, token) {
    const start = performance.now();
    const duration = 1500;
    return new Promise((resolve) => {
      const step = (now) => {
        if (token !== this.session) return resolve();
        const t = Math.min(1, (now - start) / duration);
        card.setEntrance(t);
        if (t < 1) requestAnimationFrame(step);
        else resolve();
      };
      requestAnimationFrame(step);
    });
  }

  // 收进图鉴：卡牌翻着跟头飞回左下角的图鉴按钮，落位后由 main.js 入库并展开图鉴
  save() {
    const current = this.current;
    if (!current || !current.canSave || this.leaving) return;
    this.leaving = true;
    const card = current.card;
    let flying = false;
    try { card.beginReturn(); flying = true; } catch (error) { console.warn('卡牌回收动画不可用', error); }
    const start = performance.now();
    const duration = flying ? 950 : 0;
    const step = (now) => {
      if (this.current?.card !== card) { this.leaving = false; return; }
      const t = duration ? Math.min(1, (now - start) / duration) : 1;
      if (flying) card.setReturn(t);
      if (t < 1) { requestAnimationFrame(step); return; }
      this.leaving = false;
      this.onSave(current.entry);
      this.finish({ saved: true });
    };
    requestAnimationFrame(step);
  }

  dismiss() {
    if (this.leaving) return;
    this.finish({ saved: false });
  }

  finish(result) {
    this.session += 1;
    this.dropCard();
    this.root.hidden = true;
    document.body.classList.remove('viewer-open');
    this.onClose(result);
  }

  dropCard() {
    const current = this.current;
    this.current = null;
    current?.card.dispose();
    this.layer.replaceChildren();
  }
}
