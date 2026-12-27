// 点击互动动作：成品 pokemon-v5 里的 glad01 / notice01 片段（tools/extract_anims.js 抽出来的）。
// 我们的 pXXX.glb 只带一段待机循环，所以互动片段要单独加载，再按骨骼名挂到我们的模型上。
import * as THREE from 'three';
import { loadJSON } from './assets.js';

const cache = new Map();
const pending = new Map();

function bytes(b64) {
  const bin = atob(b64);
  const u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  return u8;
}

function decodeTimes(b64) {
  const u8 = bytes(b64);
  return new Float32Array(u8.buffer, 0, u8.byteLength >> 2);
}

// Int16 → Float32：v = min + (q + 32768) * range / 65535
function decodeValues(track) {
  const u8 = bytes(track.values);
  const i16 = new Int16Array(u8.buffer, 0, u8.byteLength >> 1);
  const out = new Float32Array(i16.length);
  const k = track.range / 65535;
  for (let i = 0; i < i16.length; i++) out[i] = track.min + (i16[i] + 32768) * k;
  return out;
}

// 加载某只宝可梦的互动片段数据（没有就 resolve null，不抛错）
export function loadPokeAnims(id) {
  if (cache.has(id)) return Promise.resolve(cache.get(id));
  if (pending.has(id)) return pending.get(id);
  const p = loadJSON(`./assets/pokemon/anim/${id}.json`)
    .then(j => { cache.set(id, j); return j; })
    .catch(() => { cache.set(id, null); return null; });
  pending.set(id, p);
  return p;
}

// 把轨道挂到具体模型上。轨道名用节点的 uuid：PropertyBinding.findNode 既比 name 也比 uuid，
// 用 uuid 就不怕 GLTFLoader 给重名节点加 _1 / _2 后缀。
export function buildClips(model, data) {
  if (!data || !Array.isArray(data.clips)) return [];
  const byName = new Map();
  const byBase = new Map();
  model.traverse(o => {
    if (!o.name) return;
    if (!byName.has(o.name)) byName.set(o.name, o);
    const base = o.name.replace(/_\d+$/, '');
    if (!byBase.has(base)) byBase.set(base, o);
  });
  const find = (name) => byName.get(name)
    || byName.get(THREE.PropertyBinding.sanitizeNodeName(name))
    || byBase.get(name);
  const out = [];
  for (const c of data.clips) {
    const times = c.timeSets.map(decodeTimes);
    const tracks = [];
    for (const t of c.tracks) {
      const node = find(t.node);
      if (!node) continue;
      const values = decodeValues(t);
      const tt = times[t.t];
      let track;
      if (t.path === 'rotation') track = new THREE.QuaternionKeyframeTrack(node.uuid + '.quaternion', tt, values);
      else if (t.path === 'translation') track = new THREE.VectorKeyframeTrack(node.uuid + '.position', tt, values);
      else if (t.path === 'scale') track = new THREE.VectorKeyframeTrack(node.uuid + '.scale', tt, values);
      else continue;
      if (t.interp === 'STEP') track.setInterpolation(THREE.InterpolateDiscrete);
      tracks.push(track);
    }
    if (tracks.length) out.push(new THREE.AnimationClip(c.name, c.duration, tracks));
  }
  return out;
}
