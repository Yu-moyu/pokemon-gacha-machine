// 从成品 pokemon-v5 的 GLB 里抽出「点击互动」动作片段，存成我们自己用的 JSON。
// 用法：node extract_anims.js <我们的 manifest.json> <成品 pokemon-v5 目录> <成品 v5 manifest.json> <输出目录>
//
// 为什么不用成品 GLB 直接播：成品每只 2.5~11 MB（带网格和 4K 贴图），我们自己的 pXXX.glb 已经降到 0.3~1.4 MB。
// 骨骼名两边同源，所以只要把动画轨道（按骨骼名）抽出来，运行时挂到我们自己的模型上就行。
//
// 三道压缩（不改变观感）：
//   ① 成品是「每帧全骨骼采样」，绝大多数骨骼的平移/缩放整段只在小数点后第 4 位抖动 → 压成首尾 2 个关键帧；
//   ② 恒定且等于我们模型静止值的轨道直接丢掉；
//   ③ 数值量化成 Int16（每条轨道自带 min / range）。
// 轨道名在运行时换成我们模型里那个节点的 uuid（PropertyBinding 按 uuid 也能找节点，不受重名影响）。
const fs = require('fs');
const path = require('path');

const [, , OUR_MANIFEST, V5_DIR, V5_MANIFEST, OUT_DIR] = process.argv;

function readGLB(file) {
  const b = fs.readFileSync(file);
  const jsonLen = b.readUInt32LE(12);
  const json = JSON.parse(b.slice(20, 20 + jsonLen).toString('utf8'));
  const binStart = 20 + jsonLen;
  const binLen = b.readUInt32LE(binStart);
  const bin = b.slice(binStart + 8, binStart + 8 + binLen);
  return { json, bin };
}

function accessorArray(json, bin, index) {
  const acc = json.accessors[index];
  const view = json.bufferViews[acc.bufferView];
  const comps = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }[acc.type];
  const bytes = { 5126: 4, 5123: 2, 5121: 1, 5125: 4, 5122: 2, 5120: 1 }[acc.componentType];
  const stride = view.byteStride || comps * bytes;
  const base = (view.byteOffset || 0) + (acc.byteOffset || 0);
  const out = new Float32Array(acc.count * comps);
  for (let i = 0; i < acc.count; i++) {
    for (let c = 0; c < comps; c++) {
      const o = base + i * stride + c * bytes;
      let v;
      if (bytes === 4) v = acc.componentType === 5126 ? bin.readFloatLE(o) : bin.readInt32LE(o);
      else if (bytes === 2) v = acc.componentType === 5123 ? bin.readUInt16LE(o) : bin.readInt16LE(o);
      else v = acc.componentType === 5121 ? bin.readUInt8(o) : bin.readInt8(o);
      if (acc.normalized) v = bytes === 1 ? v / 255 : v / 65535;
      out[i * comps + c] = v;
    }
  }
  return { data: out, comps, count: acc.count };
}

function b64(typed) {
  return Buffer.from(typed.buffer, typed.byteOffset, typed.byteLength).toString('base64');
}

// 互动片段：成品 pokemon-animation-policy.js 的 pickInteractionClips 里挑最便宜的两段。
// roar / attack 片段 4~5 秒、每只要多 1~3 MB，不划算。
const WANT = [/glad01/, /notice01/];

// 「整段几乎不动」的阈值。模型身高约 1 个单位，2e-3 的位移和 0.6° 的转动肉眼看不出来。
const EPS_T = 2e-3;
const EPS_R = 0.99995;      // 四元数点积阈值（≈0.57°）

const ours = JSON.parse(fs.readFileSync(OUR_MANIFEST, 'utf8'));
const v5 = JSON.parse(fs.readFileSync(V5_MANIFEST, 'utf8'));
const v5ByDex = new Map(v5.map(e => [Number(e.dex), e]));
fs.mkdirSync(OUT_DIR, { recursive: true });

const report = [];
// 没有互动片段的也写一个空文件：运行时会去 fetch 这只的 JSON，缺文件就是一条 404 console error。
// 空 clips 数组会让 focus.js 走"原地跳 + 转半圈"的兜底互动。
function writeEmpty(entry) {
  fs.writeFileSync(path.join(OUT_DIR, entry.id + '.json'),
    JSON.stringify({ id: entry.id, dex: entry.dex, version: 3, clips: [] }));
}
for (const entry of ours) {
  const src = v5ByDex.get(Number(entry.dex));
  if (!src) { writeEmpty(entry); report.push({ id: entry.id, dex: entry.dex, skipped: '成品里没有这只' }); continue; }
  const v5file = path.join(V5_DIR, path.basename(src.file));
  const ourFile = path.join(path.dirname(OUR_MANIFEST), entry.file);
  if (!fs.existsSync(v5file) || !fs.existsSync(ourFile)) { writeEmpty(entry); report.push({ id: entry.id, skipped: '文件缺失' }); continue; }

  const A = readGLB(v5file).json;
  const B = readGLB(v5file).bin;
  const O = readGLB(ourFile).json;

  const ourNodes = new Map();
  (O.nodes || []).forEach(n => { if (n.name) ourNodes.set(n.name, n); });

  const picked = [];
  for (const re of WANT) {
    if (picked.length >= 2) break;
    const anim = (A.animations || []).find(a => re.test(a.name) && !/start|end|loop/i.test(a.name));
    if (anim && !picked.includes(anim)) picked.push(anim);
  }
  if (!picked.length) { writeEmpty(entry); report.push({ id: entry.id, dex: entry.dex, name: entry.name, skipped: '成品里没有可用的互动片段' }); continue; }

  const clips = [];
  let flat = 0, dropped = 0, droppedMissing = 0, droppedWeights = 0;
  for (const anim of picked) {
    const tracks = [];
    const timeSets = [];
    const timeKey = new Map();
    const timeIndex = (arr) => {
      const key = Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength).toString('base64');
      if (!timeKey.has(key)) { timeKey.set(key, timeSets.length); timeSets.push(key); }
      return timeKey.get(key);
    };
    let duration = 0;
    for (const ch of anim.channels) {
      if (!ch.target || ch.target.node == null) continue;
      if (ch.target.path === 'weights') { droppedWeights++; continue; }
      const node = A.nodes[ch.target.node];
      const our = node && node.name ? ourNodes.get(node.name) : null;
      if (!our) { droppedMissing++; continue; }
      const sampler = anim.samplers[ch.sampler];
      const times = accessorArray(A, B, sampler.input);
      let values = accessorArray(A, B, sampler.output);
      let interp = sampler.interpolation || 'LINEAR';
      if (interp === 'CUBICSPLINE') {
        // glTF 的 CUBICSPLINE：每个关键帧存 3 组值（入切线 / 值 / 出切线），stride 要 ×3。
        // 成品片段全部是这种格式。直接按普通 stride 存，运行时 three 会用
        // values.length / times.length 推 itemSize，变成 3 倍（旋转轨道变成 12 维"四元数"），
        // 一播模型就被扯歪、缩小、挪走。这里只取"值"那一组，重排成 LINEAR ——
        // 源文件本来就是逐帧采样，线性插值和三次样条看不出区别，数据量还降到 1/3。
        const comps = values.comps;
        const n = times.count;
        const out = new Float32Array(n * comps);
        for (let i = 0; i < n; i++) {
          for (let c = 0; c < comps; c++) out[i * comps + c] = values.data[i * comps * 3 + comps + c];
        }
        values = { data: out, comps, count: n };
        interp = 'LINEAR';
      }
      duration = Math.max(duration, times.data[times.count - 1] || 0);
      const isRot = ch.target.path === 'rotation';
      // ① 整段几乎不动？
      let still = true;
      if (isRot) {
        for (let i = 1; i < values.count && still; i++) {
          let dot = 0;
          for (let c = 0; c < 4; c++) dot += values.data[i * 4 + c] * values.data[c];
          if (Math.abs(dot) < EPS_R) still = false;
        }
      } else {
        for (let i = 1; i < values.count && still; i++) {
          for (let c = 0; c < values.comps; c++) {
            if (Math.abs(values.data[i * values.comps + c] - values.data[c]) > EPS_T) { still = false; break; }
          }
        }
      }
      let tArr = times.data, vArr = values.data;
      if (still) {
        flat++;
        const rest = isRot ? our.rotation : ch.target.path === 'translation' ? our.translation : our.scale;
        let same = false;
        if (rest) {
          same = true;
          for (let c = 0; c < values.comps; c++) {
            const b = rest[c] == null ? (ch.target.path === 'scale' ? 1 : 0) : rest[c];
            if (Math.abs(values.data[c] - b) > 1e-4) { same = false; break; }
          }
          if (isRot && !same) {
            same = true;
            for (let c = 0; c < 4; c++) if (Math.abs(values.data[c] + rest[c]) > 1e-4) { same = false; break; }
          }
        }
        if (same) { dropped++; continue; }        // ② 和静止姿态一样 → 整条丢掉
        if (values.count > 2) {
          tArr = new Float32Array([times.data[0], times.data[times.count - 1]]);
          vArr = new Float32Array(values.comps * 2);
          for (let c = 0; c < values.comps; c++) { vArr[c] = values.data[c]; vArr[values.comps + c] = values.data[c]; }
        }
      }
      // ③ 量化成 Int16
      let min = Infinity, max = -Infinity;
      for (let i = 0; i < vArr.length; i++) { if (vArr[i] < min) min = vArr[i]; if (vArr[i] > max) max = vArr[i]; }
      const range = Math.max(max - min, 1e-9);
      const q = new Int16Array(vArr.length);
      for (let i = 0; i < vArr.length; i++) q[i] = Math.round((vArr[i] - min) / range * 65535) - 32768;
      tracks.push({
        node: node.name,
        path: ch.target.path,
        interp,
        t: timeIndex(tArr),
        min, range,
        stride: values.comps,
        count: tArr.length,
        values: b64(q),
      });
    }
    if (tracks.length) clips.push({ name: anim.name, duration, timeSets, tracks });
  }

  const out = { id: entry.id, dex: entry.dex, version: 3, clips };
  const outFile = path.join(OUT_DIR, entry.id + '.json');
  fs.writeFileSync(outFile, JSON.stringify(out));
  report.push({
    id: entry.id, dex: entry.dex, name: entry.name,
    clips: clips.map(c => c.name.replace(/^.*\|\s*/, '').replace(/\.gfbanm$/, '') + ' (' + c.duration.toFixed(2) + 's,' + c.tracks.length + '轨)'),
    bytes: fs.statSync(outFile).size, flat, dropped, droppedMissing, droppedWeights,
  });
}
console.log(JSON.stringify(report));
let total = 0, worst = 0;
for (const r of report) { total += r.bytes || 0; worst = Math.max(worst, r.bytes || 0); }
console.log('TOTAL', total, 'WORST', worst, 'COUNT', report.filter(r => r.bytes).length);
