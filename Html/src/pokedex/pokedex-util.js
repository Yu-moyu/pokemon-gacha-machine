// 图鉴模块自带的小工具（和主工程 src/util.js 分开，避免互相影响）
export const smooth = (t) => { t = Math.min(1, Math.max(0, t)); return t * t * (3 - 2 * t); };
export const lerp = (a, b, k) => a + (b - a) * k;
export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

// 名字归一化：'Domed cobalt scanner' -> 'domedcobaltscanner'
export const nameKey = (name) => (name || '').replace(/[^a-z0-9]/gi, '').toLowerCase();

export function findByKey(root, key) {
  const k = nameKey(key);
  let found = null;
  root.traverse((o) => { if (!found && nameKey(o.name).includes(k)) found = o; });
  return found;
}

export function findAllByKey(root, key) {
  const k = nameKey(key);
  const out = [];
  root.traverse((o) => { if (nameKey(o.name).includes(k)) out.push(o); });
  return out;
}
