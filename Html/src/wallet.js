// 金币钱包：和飞机大战（game1/Polus.html）共用同一个 localStorage 键。
// 飞机大战里每吃到一枚金币就往这个键里 +1；扭蛋机这边每扭一次扣 PULL_COST 枚。
export const WALLET_KEY = 'gacha.coins';
export const START_COINS = 4;     // 第一次进来默认给 4 枚，正好够扭一次
export const PULL_COST = 4;       // 扭一次要投的金币数

function read() {
  try {
    const n = parseInt(localStorage.getItem(WALLET_KEY), 10);
    if (Number.isFinite(n) && n >= 0) return n;
  } catch (e) { /* 读不到（隐私模式等）就当第一次进来 */ }
  return null;
}

export function setCoins(n) {
  const v = Math.max(0, Math.floor(n));
  try { localStorage.setItem(WALLET_KEY, String(v)); } catch (e) { }
  return v;
}

export function getCoins() {
  const n = read();
  if (n !== null) return n;
  setCoins(START_COINS);
  return START_COINS;
}

export function spendCoins(cost) {
  const n = getCoins();
  if (n < cost) return false;
  setCoins(n - cost);
  return true;
}

// 飞机大战在另一个标签页里改了这个键，storage 事件会推过来；切回这个标签页时再读一次兜底。
export function watchCoins(fn) {
  addEventListener('storage', (e) => { if (e.key === WALLET_KEY) fn(getCoins()); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) fn(getCoins()); });
}
