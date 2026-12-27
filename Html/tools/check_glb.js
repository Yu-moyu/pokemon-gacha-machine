// 自测工具：解析 GLB 头部与 JSON 块，检查结构是否完整
// 用法：node tools/check_glb.js
const fs = require('fs');
const path = require('path');

function readGlb(file) {
  const buf = fs.readFileSync(file);
  if (buf.toString('utf8', 0, 4) !== 'glTF') throw new Error('不是 GLB：' + file);
  const version = buf.readUInt32LE(4);
  let off = 12, json = null, binLen = 0;
  while (off < buf.length) {
    const len = buf.readUInt32LE(off);
    const type = buf.toString('utf8', off + 4, off + 8);
    if (type === 'JSON') json = JSON.parse(buf.toString('utf8', off + 8, off + 8 + len));
    if (type.startsWith('BIN')) binLen = len;
    off += 8 + len;
  }
  return { version, json, binLen, size: buf.length };
}

const A = path.join(__dirname, '..', 'assets');
const rows = [];

// 场景
const scene = readGlb(path.join(A, 'scene', 'gacha_machine.glb'));
const names = (scene.json.nodes || []).map(n => n.name);
rows.push(['scene', scene.version, (scene.json.meshes || []).length, (scene.json.materials || []).length,
  (scene.json.animations || []).length, (scene.size / 1048576).toFixed(2)]);
fs.writeFileSync(path.join(__dirname, '_scene_nodes.txt'), names.join('\n'), 'utf8');
console.log('[check] scene 节点数 %d，材质 %d，动画 %d，%s MB',
  names.length, (scene.json.materials || []).length, (scene.json.animations || []).length, (scene.size / 1048576).toFixed(2));

// 精灵球
for (const f of ['pokeball_hi.glb', 'pokeball_lo.glb']) {
  const g = readGlb(path.join(A, 'ball', f));
  const anims = (g.json.animations || []).map(a => a.name);
  console.log('[check] %s v%d 网格 %d 材质 %d 动画 %s %s MB', f, g.version,
    (g.json.meshes || []).length, (g.json.materials || []).length, JSON.stringify(anims), (g.size / 1048576).toFixed(2));
}

// 30 只宝可梦
const manifest = JSON.parse(fs.readFileSync(path.join(A, 'pokemon', 'manifest.json'), 'utf8'));
let ok = 0, bad = [];
for (const m of manifest) {
  try {
    const g = readGlb(path.join(A, 'pokemon', m.file));
    const anims = (g.json.animations || []).length;
    const skins = (g.json.skins || []).length;
    if (anims < 1 || skins < 1) bad.push(`${m.id} anim=${anims} skin=${skins}`);
    else ok++;
    if (m.id === 'p001') {
      const mats = (g.json.materials || []).map(x => x.name);
      console.log('[check] p001 示例：动画 %d 皮肤 %d 网格 %d 材质 %s', anims, skins, (g.json.meshes || []).length, JSON.stringify(mats));
    }
  } catch (e) { bad.push(`${m.id} ${e.message}`); }
}
console.log('[check] 宝可梦 %d/%d 通过，失败：%s', ok, manifest.length, bad.length ? bad.join('; ') : '无');
console.log('[check] 宝可梦总大小 %.2f MB', manifest.reduce((s, x) => s + x.bytes, 0) / 1048576);
