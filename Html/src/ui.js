// DOM 界面：提示、收藏按钮、右下角收集栏、吐司
export class UI {
  constructor(root) {
    this.root = root;

    this.hintEl = document.createElement('div');
    this.hintEl.className = 'hint';
    root.appendChild(this.hintEl);

    this.collectBtn = document.createElement('button');
    this.collectBtn.className = 'side-btn collect';
    this.collectBtn.innerHTML = '<b>收藏</b><span>收藏成卡牌</span>';
    this.collectBtn.style.display = 'none';
    root.appendChild(this.collectBtn);

    this.backBtn = document.createElement('button');
    this.backBtn.className = 'side-btn back';
    this.backBtn.innerHTML = '<b>返回</b>';
    this.backBtn.style.display = 'none';
    root.appendChild(this.backBtn);

    this.bar = document.createElement('div');
    this.bar.className = 'collection';
    root.appendChild(this.bar);

    this.toastEl = document.createElement('div');
    this.toastEl.className = 'toast';
    root.appendChild(this.toastEl);
    this._toastTimer = 0;
  }

  // 全图鉴面板：盖在整页上的 iframe，里面原样跑 Kapian 那套卡牌网页。
  // iframe 只在打开时建、关闭时拆——那页自己带 WebGL 和模型，留在后台会一直占显存。
  addDexAllPanel() {
    const panel = document.createElement('div');
    panel.className = 'dex-all-panel';
    panel.hidden = true;
    panel.innerHTML = '<div class="dex-all-bar"><span>全图鉴</span>'
      + '<button type="button" class="dex-all-close" aria-label="关闭全图鉴">×</button></div>';
    document.body.appendChild(panel);

    const close = () => { panel.hidden = true; panel.querySelector('iframe')?.remove(); };
    const open = () => {
      if (!panel.hidden) return;
      const frame = document.createElement('iframe');
      frame.src = './kapian/index.html';
      frame.title = '全图鉴';
      panel.appendChild(frame);
      panel.hidden = false;
    };
    panel.querySelector('.dex-all-close').onclick = (e) => { e.stopPropagation(); close(); };
    addEventListener('keydown', (e) => { if (e.key === 'Escape' && !panel.hidden) close(); });
    return { open, close, isOpen: () => !panel.hidden };
  }

  // 左上角的金币数（马里奥那种金币）+ 去飞机大战赚金币的入口
  addCoinHud(coins, gameUrl) {
    const box = document.createElement('div');
    box.className = 'coins';
    box.title = '扭一次要 4 枚金币';
    box.innerHTML = '<svg class="coin-icon" viewBox="0 0 32 32" aria-hidden="true">'
      + '<circle cx="16" cy="16" r="15" fill="#a8650a"/>'
      + '<circle cx="16" cy="16" r="13.4" fill="#f6bd1c"/>'
      + '<circle cx="16" cy="16" r="10.4" fill="#ffd94a" stroke="#c4820c" stroke-width="1"/>'
      + '<rect x="13.2" y="8" width="5.6" height="16" rx="2.4" fill="#f6bd1c" stroke="#a8650a" stroke-width="1.3"/>'
      + '<path d="M6.6 12.4A10.6 10.6 0 0 1 14.6 5.6" fill="none" stroke="#fff6b8" stroke-width="1.8" stroke-linecap="round"/>'
      + '</svg><b class="coin-num"></b>';
    const num = box.querySelector('.coin-num');
    const earn = document.createElement('a');
    earn.className = 'earn-btn';
    earn.href = gameUrl;
    earn.target = '_blank';
    earn.rel = 'noopener';
    earn.title = '去飞机大战赚金币';
    earn.textContent = '✈ 去赚金币';
    box.appendChild(earn);
    this.root.appendChild(box);

    const set = (n) => {
      num.textContent = String(n);
      box.classList.toggle('short', n < 4);
    };
    set(coins);
    return {
      set,
      // 金币不够时晃一下，把视线引到这行
      shake() {
        box.classList.remove('shake');
        void box.offsetWidth;
        box.classList.add('shake');
      },
    };
  }

  // 左上角（返回按钮下面）的音效开关
  addMuteButton(sound) {
    const b = document.createElement('button');
    b.className = 'mute-btn';
    b.type = 'button';
    b.title = '音效开关';
    b.textContent = sound.muted ? '🔇' : '🔊';
    b.onclick = (e) => {
      e.stopPropagation();
      sound.setMuted(!sound.muted);
      b.textContent = sound.muted ? '🔇' : '🔊';
    };
    this.root.appendChild(b);
    return b;
  }

  hint(text) {
    this.hintEl.textContent = text || '';
    this.hintEl.style.opacity = text ? '1' : '0';
  }

  showCollect(fn) {
    this.collectBtn.style.display = fn ? 'flex' : 'none';
    this.collectBtn.onclick = fn ? (e) => { e.stopPropagation(); fn(); } : null;
  }

  showBack(fn) {
    this.backBtn.style.display = fn ? 'block' : 'none';
    this.backBtn.onclick = fn ? (e) => { e.stopPropagation(); fn(); } : null;
  }

  // 右下角收集栏：最多 8 个，超出折叠成 +N
  setCollection(list, onPick) {
    this.bar.innerHTML = '';
    const shown = list.slice(0, 8);
    shown.forEach((c) => {
      const b = document.createElement('button');
      b.className = 'ballicon';
      b.title = c.name;
      b.onclick = (e) => { e.stopPropagation(); onPick(c); };
      this.bar.appendChild(b);
    });
    if (list.length > 8) {
      const more = document.createElement('div');
      more.className = 'more';
      more.textContent = '+' + (list.length - 8);
      this.bar.appendChild(more);
    }
    this.bar.style.display = list.length ? 'flex' : 'none';
  }

  toast(text, dur = 1500) {
    this.toastEl.textContent = text;
    this.toastEl.classList.add('show');
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => this.toastEl.classList.remove('show'), dur);
  }
}
