export const SAVE_KEY = 'gacha.v1';
// 刷新页面就重置收集（用户明确要的功能）。地址栏加 ?keep=1 可以保留存档，方便调试和截图。
export const RESET_ON_REFRESH = !new URLSearchParams(location.search).has('keep');

export class Store {
  constructor() {
    if (RESET_ON_REFRESH) {
      try { localStorage.removeItem(SAVE_KEY); } catch (e) { }
    }
    this.data = this.load();
  }
  load() {
    try {
      const s = JSON.parse(localStorage.getItem(SAVE_KEY));
      if (s && Array.isArray(s.collected)) {
        if (!Array.isArray(s.cards)) s.cards = [];
        // 旧存档里可能堆了同一只的重复记录，读档时顺手清掉
        const seen = new Set();
        s.collected = s.collected.filter(c => {
          if (!c || seen.has(c.id)) return false;
          seen.add(c.id);
          return true;
        });
        return s;
      }
    } catch (e) { /* 首次打开或存档损坏，重建 */ }
    return { collected: [], cards: [] };
  }
  save() {
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(this.data)); } catch (e) { }
  }
  has(id) {
    return this.data.collected.some(c => c.id === id);
  }
  add(entry) {
    // 同一只只记一条：合球收集和收纳成卡牌都会走到这里，重复 push 会让存档越堆越大
    const i = this.data.collected.findIndex(c => c.id === entry.id);
    if (i >= 0) this.data.collected[i] = entry;
    else this.data.collected.push(entry);
    this.save();
  }
  // 收纳成卡牌：图鉴里翻的就是这份清单
  addCard(id) {
    if (this.data.cards.some(c => c.id === id)) return false;
    this.data.cards.push({ id, at: Date.now() });
    this.save();
    return true;
  }
  hasCard(id) {
    return this.data.cards.some(c => c.id === id);
  }
  list() {
    return this.data.collected;
  }
  // 显示用：按 id 去重
  unique() {
    const seen = new Set(), out = [];
    for (const c of this.data.collected) {
      if (seen.has(c.id)) continue;
      seen.add(c.id);
      out.push(c);
    }
    return out;
  }
}
