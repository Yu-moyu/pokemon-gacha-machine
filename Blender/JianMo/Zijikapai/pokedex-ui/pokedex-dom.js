import { makeCardFaceTexture } from '../card.js';
import { EN } from '../cardview.js';
import { dockBoxFor } from './pokedex-view.js';

const THUMB_DB = 'gacha.cardthumbs2';
const THUMB_VERSION = 3;     // 和 cardview.js 的 THUMB_VERSION 对齐，旧版本缓存直接当没有

// 图鉴的 DOM 部分：左下角入口、角标、卡牌浏览面板。
// 全部挂在 document.body 上，不碰 #ui / #pack / #wall。
export class PokedexDom {
  constructor({ store, manifest, onOpen, onClose } = {}) {
    this.store = store || null;
    this.manifest = manifest || [];
    this.onOpen = onOpen || null;
    this.onClose = onClose || null;

    const root = document.createElement('div');
    root.id = 'pokedex-root';
    root.innerHTML = `
      <div class="px-hit" title="宝可梦图鉴"></div>
      <div class="px-badge"></div>
      <button class="px-fallback" type="button">图鉴<small>点击打开</small></button>
      <div class="px-scrim"></div>
      <div class="px-panel">
        <button class="px-close" type="button">关闭</button>
        <div class="px-card">
          <div class="px-frame">
            <canvas class="px-face" width="512" height="716"></canvas>
            <div class="px-empty">
              <b>还没有卡牌</b>
              <span>先去扭一颗吧<br>收藏成卡牌后就能在这里翻阅了</span>
            </div>
          </div>
          <div class="px-meta"><b class="px-name"></b><span class="px-dex"></span></div>
          <div class="px-count"></div>
          <div class="px-bar">
            <button class="px-prev" type="button">‹ 上一张</button>
            <button class="px-next" type="button">下一张 ›</button>
          </div>
          <div class="px-tip">← / → 翻页 · Esc 关闭 · 点空白处也能关</div>
          <div class="px-src"></div>
        </div>
      </div>`;
    document.body.appendChild(root);
    this.root = root;

    this.hit = root.querySelector('.px-hit');
    this.badge = root.querySelector('.px-badge');
    this.fallback = root.querySelector('.px-fallback');
    this.scrim = root.querySelector('.px-scrim');
    this.panel = root.querySelector('.px-panel');
    this.closeBtn = root.querySelector('.px-close');
    this.frame = root.querySelector('.px-frame');
    this.faceCanvas = root.querySelector('.px-face');
    this.emptyEl = root.querySelector('.px-empty');
    this.nameEl = root.querySelector('.px-name');
    this.dexEl = root.querySelector('.px-dex');
    this.countEl = root.querySelector('.px-count');
    this.srcEl = root.querySelector('.px-src');
    this.prevBtn = root.querySelector('.px-prev');
    this.nextBtn = root.querySelector('.px-next');

    this.list = [];
    this.index = 0;
    this._faceToken = 0;
    this._dbp = null;
    this.faceSource = '';
    this._count = 0;
    this._badgeVisible = true;
    this._dockVisible = true;

    this.hit.addEventListener('click', (e) => { e.stopPropagation(); this.onOpen && this.onOpen(); });
    this.fallback.addEventListener('click', (e) => { e.stopPropagation(); this.onOpen && this.onOpen(); });
    this.scrim.addEventListener('click', (e) => { e.stopPropagation(); this.onClose && this.onClose(); });
    this.closeBtn.addEventListener('click', (e) => { e.stopPropagation(); this.onClose && this.onClose(); });
    this.prevBtn.addEventListener('click', (e) => { e.stopPropagation(); this.prev(); });
    this.nextBtn.addEventListener('click', (e) => { e.stopPropagation(); this.next(); });
  }

  // ---------------- 入口 / 角标 ----------------

  // 模型在屏幕上的位置 -> 可点击区和角标的位置
  setModelBox(box, hitVisible, badgeVisible) {
    this.hit.style.left = box.left + 'px';
    this.hit.style.top = box.top + 'px';
    this.hit.style.width = Math.max(10, box.width) + 'px';
    this.hit.style.height = Math.max(10, box.height) + 'px';
    this.hit.classList.toggle('on', !!hitVisible && this._dockVisible !== false);
    this.badge.style.left = (box.left + box.width - 8) + 'px';
    this.badge.style.top = (box.top + 2) + 'px';
    this._badgeVisible = badgeVisible !== false;
    this._syncBadge();
  }

  setCount(n) {
    this._count = n || 0;
    this.badge.textContent = this._count > 99 ? '99+' : String(this._count);
    this._syncBadge();
  }

  _syncBadge() {
    this.badge.classList.toggle('show', this._count > 0 && this._badgeVisible !== false && this._dockVisible !== false);
  }

  // 外部（例如主工程的卡牌视图打开时）可以先把左下角入口藏起来
  setDockVisible(v) {
    this._dockVisible = v !== false;
    if (!this._dockVisible) this.hit.classList.remove('on');
    this.fallback.style.display = this._dockVisible ? '' : 'none';
    this._syncBadge();
  }

  popBadge() {
    this.badge.classList.remove('pop');
    void this.badge.offsetWidth;
    this.badge.classList.add('pop');
  }

  // 模型没加载出来时的纯 DOM 入口
  enableFallback() {
    const box = dockBoxFor(innerWidth < 860);
    const cx = box.left + box.w / 2;
    const cy = innerHeight - (box.bottom + box.h / 2);
    this.fallback.style.left = (cx - 52) + 'px';
    this.fallback.style.top = (cy - 52) + 'px';
    this.fallback.classList.add('on');
    this.hit.classList.remove('on');
    this.badge.classList.remove('show');
  }

  // ---------------- 面板 ----------------

  showPanel(on) {
    this.panel.classList.toggle('on', !!on);
    this.scrim.classList.toggle('on', !!on);
    if (on) this.refresh();
  }

  cardCount() {
    const data = this.store && this.store.data ? this.store.data : {};
    const cards = Array.isArray(data.cards) ? data.cards : [];
    return cards.length;
  }

  _entryOf(id) {
    const m = (this.manifest || []).find(x => x.id === id);
    if (m) return m;
    const collected = (this.store && this.store.data && this.store.data.collected) || [];
    const c = collected.find(x => x && x.id === id);
    return c || { id, name: id, dex: 0 };
  }

  _entries() {
    const data = this.store && this.store.data ? this.store.data : {};
    const cards = Array.isArray(data.cards) ? data.cards : [];
    const seen = new Set();
    const out = [];
    for (const c of cards) {
      if (!c || !c.id || seen.has(c.id)) continue;
      seen.add(c.id);
      const rec = this._entryOf(c.id);
      out.push({ id: c.id, name: rec.name || c.id, dex: rec.dex || 0 });
    }
    return out;
  }

  refresh() {
    this.list = this._entries();
    if (this.index >= this.list.length) this.index = Math.max(0, this.list.length - 1);
    this._updateMeta();
    this._renderFace(0);
  }

  _updateMeta() {
    const n = this.list.length;
    if (!n) {
      this.countEl.textContent = '';
      this.nameEl.textContent = '';
      this.dexEl.textContent = '';
      this.emptyEl.classList.add('on');
      this.srcEl.textContent = '';
    } else {
      const e = this.list[this.index];
      this.countEl.textContent = '第 ' + (this.index + 1) + ' / ' + n + ' 张';
      this.nameEl.textContent = e.name;
      this.dexEl.textContent = '#' + String(e.dex || 0).padStart(3, '0');
      this.emptyEl.classList.remove('on');
    }
    this.prevBtn.disabled = n < 2;
    this.nextBtn.disabled = n < 2;
  }

  next() { this._step(1); }
  prev() { this._step(-1); }

  _step(dir) {
    const n = this.list.length;
    if (n < 2) return;
    this.index = (this.index + dir + n) % n;
    this._updateMeta();
    this._renderFace(dir);
  }

  _flip(dir) {
    this.frame.classList.remove('flip-next', 'flip-prev');
    void this.frame.offsetWidth;
    if (dir > 0) this.frame.classList.add('flip-next');
    else if (dir < 0) this.frame.classList.add('flip-prev');
  }

  // 卡面来源：优先卡牌墙缓存的 3D 快照（IndexedDB），拿不到就用 makeCardFaceTexture 现画
  async _renderFace(dir) {
    const token = ++this._faceToken;
    const entry = this.list[this.index];
    if (!entry) return;
    this._flip(dir);
    const cv = this.faceCanvas;
    const g = cv.getContext('2d');
    g.fillStyle = '#241708';
    g.fillRect(0, 0, cv.width, cv.height);

    let img = null;
    let from = 'canvas';
    try {
      const url = await this._idbGet(entry.id);
      if (url && await this._thumbValid(url)) {
        img = await this._loadImage(url);
        from = 'idb';
      }
    } catch (e) { /* 读不到就退回纯卡面 */ }
    if (token !== this._faceToken) return;

    if (img) {
      g.drawImage(img, 0, 0, cv.width, cv.height);
    } else {
      const tex = makeCardFaceTexture({
        id: entry.id,
        dex: entry.dex,
        nameEn: EN[entry.id] || entry.name || entry.id,
      });
      g.drawImage(tex.image, 0, 0, cv.width, cv.height);
      tex.dispose();
    }
    this.faceSource = from;
    this.srcEl.textContent = from === 'idb' ? '卡面：卡牌墙快照' : '卡面：makeCardFaceTexture';
  }

  // ---------------- IndexedDB 缩略图 ----------------

  _idb() {
    if (!this._dbp) {
      this._dbp = new Promise((res) => {
        try {
          const rq = indexedDB.open(THUMB_DB, 1);
          rq.onupgradeneeded = () => {
            const db = rq.result;
            if (!db.objectStoreNames.contains('t')) db.createObjectStore('t', { keyPath: 'id' });
          };
          rq.onsuccess = () => res(rq.result);
          rq.onerror = () => res(null);
          rq.onblocked = () => res(null);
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
        rq.onsuccess = () => {
          const v = rq.result;
          res(v && v.v === THUMB_VERSION ? v.url : null);
        };
        rq.onerror = () => res(null);
      } catch (e) { res(null); }
    });
  }

  // 旧实现拍出来的坏图（黑板 + 一条卡边）不能进缓存，读之前先验一下亮度
  _thumbValid(url) {
    if (!url) return Promise.resolve(false);
    return new Promise((res) => {
      try {
        const img = new Image();
        img.onload = () => {
          try {
            const c = document.createElement('canvas');
            c.width = 32; c.height = 45;
            const g = c.getContext('2d', { willReadFrequently: true });
            g.drawImage(img, 0, 0, 32, 45);
            const px = g.getImageData(0, 0, 32, 45).data;
            let lum = 0, dark = 0, n = 0;
            for (let i = 0; i < px.length; i += 4) {
              const L = px[i] * 0.299 + px[i + 1] * 0.587 + px[i + 2] * 0.114;
              lum += L; n++;
              if (L < 25) dark++;
            }
            res(n > 0 && lum / n >= 100 && dark / n <= 0.35);
          } catch (e) { res(true); }
        };
        img.onerror = () => res(false);
        img.src = url;
      } catch (e) { res(true); }
    });
  }

  _loadImage(url) {
    return new Promise((res, rej) => {
      const im = new Image();
      im.onload = () => res(im);
      im.onerror = () => rej(new Error('缩略图解码失败'));
      im.src = url;
    });
  }
}
