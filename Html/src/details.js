// 成品细节搬运（第 2 版：把手 / 螺丝 / 球罩印字 / 管道环 + 印字）
//
// 第 1 版只搬了面板贴图 + 手轮 + 7 个发光环。对照成品（dreamscape/crank.js、glass-print.js、
// tube-lettering.js）之后补齐：
//   · 把手：成品把手 = 手轮 + 毂帽 + 黄铜领环 + 5 根铬辐条 + 黄铜内环 + 12 颗铆钉 + 橡胶外圈。
//     我们原来只搬了手轮本体，所以看着"空"。现在按成品补齐、整体放大 1.55 倍，
//     再加一块深蓝安装法兰 + 8 颗螺丝。
//   · 螺丝：面板四角、侧门、顶盖、颈圈、顶冠、进料口法兰、托盘、提升塔，共 60 多颗。
//     坐标不写死，全部用射线打到模型表面再贴上去（写死坐标一定会"浮空"）。
//   · 球罩印字：成品 glass-print.js 的印字贴图 + 颈/顶半调网点。成品是改玻璃材质的着色器，
//     我们改成"贴在球罩外面的一层薄壳"，不动原材质，风险更低。
//   · 管道：7 个青色发光环改成箍在管外壁上（原来环半径 0.105 < 管内壁 0.130，环悬在管里），
//     每个环配一个卡箍 + 环下 0.09 m 的铜绕组，再贴成品 tube-lettering.js 的印字。
//
// 尺度：成品机器顶在 y=6.15，我们的机器顶在 y≈2.4，整机比例系数 S = 0.29。
// 几何实测：_verify/measure_profile.js（球罩/颈圈/顶冠/进料口）、measure_tube4.js（管道）。
import * as THREE from 'three';
import { loadGLTF } from './assets.js';
import { panelTexture, mulberry32 } from './art.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const S = 0.29;
// 把手整体放大：成品 crank.js 把摇柄 pivot 放大成 scale(1.2, 1.55, 1.55)，X 是轴向
const CRANK_SCALE = new THREE.Vector3(S * 1.2, S * 1.55, S * 1.55);
// 默认机位（scene.js 的 VIEW_MAIN.pos）：印字要朝这一面
const CAM = new THREE.Vector3(4.05, 3.46, 9.59);

// 球罩：半径 0.8、球心 (0, 1.53, 0)；颈圈顶面 y = 1.107，球罩从这里露出来
const DOME = { center: new THREE.Vector3(0, 1.53, 0), radius: 0.8, thetaMax: 122.5 * Math.PI / 180 };
// 玻璃管：外壁半径 0.137、内壁 0.130（实测）
const TUBE_OUTER = 0.135;

const UP = new THREE.Vector3(0, 1, 0);
const ONE = new THREE.Vector3(1, 1, 1);
const _ray = new THREE.Raycaster();

// ---------------------------------------------------------------------------
// 小工具
// ---------------------------------------------------------------------------

// 把一组根节点装进一个 Group，整体缩放，再把 anchor 的包围盒中心挪到 target
function placeGroup(meshes, anchor, target, scale) {
  const g = new THREE.Group();
  for (const m of meshes) g.add(m);          // add 会自动从原来的父节点摘下来
  g.scale.copy(scale);
  g.updateMatrixWorld(true);
  const c = new THREE.Box3().setFromObject(anchor).getCenter(new THREE.Vector3());
  g.position.add(target.clone().sub(c));
  g.updateMatrixWorld(true);
  return g;
}

// 在 gltf.scene 里按关键字找网格（GLTFLoader 会把名字里的空格换成下划线）
function findAll(root, ...keys) {
  const out = [];
  root.traverse(o => { if (o.isMesh && keys.some(k => o.name.includes(k))) out.push(o); });
  return out;
}

// 射线贴面：从 origin 沿 dir 打模型，返回命中点和外法线（打不到返回 null）
function snap(mesh, origin, dir) {
  if (!mesh) return null;
  _ray.set(origin, dir.clone().normalize());
  _ray.far = 12;
  const hits = _ray.intersectObject(mesh, true);
  if (!hits.length) return null;
  const h = hits[0];
  const n = h.face ? h.face.normal.clone().transformDirection(h.object.matrixWorld) : dir.clone().negate();
  if (n.dot(dir) > 0) n.negate();
  return { point: h.point.clone(), normal: n.normalize() };
}

// 一颗螺丝 = 圆柱头 + 十字槽。矩阵列表 → 两个合并网格（头 / 槽）
function buildScrews(mats, group) {
  if (!mats.length) return 0;
  const head = new THREE.CylinderGeometry(0.0105, 0.0105, 0.006, 10).translate(0, 0.003, 0);
  const slotA = new THREE.BoxGeometry(0.017, 0.0016, 0.0032).translate(0, 0.0062, 0);
  const slotB = new THREE.BoxGeometry(0.0032, 0.0016, 0.017).translate(0, 0.0062, 0);
  const heads = [], slots = [];
  for (const m of mats) {
    heads.push(head.clone().applyMatrix4(m));
    slots.push(slotA.clone().applyMatrix4(m), slotB.clone().applyMatrix4(m));
  }
  const steel = new THREE.MeshStandardMaterial({ color: 0xc9d2dc, metalness: 1, roughness: 0.28, envMapIntensity: 1.3 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x14171c, metalness: 0.2, roughness: 0.85 });
  const h = new THREE.Mesh(mergeGeometries(heads), steel);
  const s = new THREE.Mesh(mergeGeometries(slots), dark);
  h.name = 'Machine screws / heads';
  s.name = 'Machine screws / slots';
  h.receiveShadow = true;
  group.add(h, s);
  return mats.length;
}

function screwMatrix(list, hit, spin = 0) {
  if (!hit) return 0;
  const q = new THREE.Quaternion().setFromUnitVectors(UP, hit.normal);
  q.multiply(new THREE.Quaternion().setFromAxisAngle(UP, spin));
  // 往里嵌 0.8 mm：保证螺丝头是"贴着"而不是"浮着"
  const p = hit.point.clone().addScaledVector(hit.normal, -0.0008);
  list.push(new THREE.Matrix4().compose(p, q, ONE));
  return 1;
}

// ---------------------------------------------------------------------------
// 把手细节（抄自成品 dreamscape/crank.js 的 enhanceCrank，尺寸是成品手轮的单位）
// ---------------------------------------------------------------------------
function crankDetail() {
  const chrome = new THREE.MeshPhysicalMaterial({ color: 0xdfe6ee, metalness: 1, roughness: 0.14, clearcoat: 0.6, clearcoatRoughness: 0.08 });
  const brass = new THREE.MeshPhysicalMaterial({ color: 0xd8a64a, metalness: 1, roughness: 0.24, clearcoat: 0.4 });
  const rubber = new THREE.MeshStandardMaterial({ color: 0x1d1f24, roughness: 0.75 });
  const face = 0.046;            // 手轮外端面（手轮厚 0.092，中心在原点）
  const g = new THREE.Group();
  g.name = 'Crank detail';

  // 铬毂帽 + 黄铜领环
  const cap = new THREE.Mesh(new THREE.SphereGeometry(0.085, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2), chrome);
  cap.rotation.z = -Math.PI / 2;
  cap.position.x = face + 0.01;
  const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.115, 0.125, 0.03, 40), brass);
  collar.rotation.z = Math.PI / 2;
  collar.position.x = face;
  g.add(cap, collar);

  // 5 根铬辐条
  for (let i = 0; i < 5; i++) {
    const angle = i / 5 * Math.PI * 2;
    const spoke = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.026, 0.26, 12), chrome);
    spoke.position.set(face - 0.005, Math.cos(angle) * 0.19, Math.sin(angle) * 0.19);
    spoke.rotation.x = angle;
    g.add(spoke);
  }
  // 黄铜内环
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.014, 10, 72), brass);
  ring.rotation.y = Math.PI / 2;
  ring.position.x = face;
  g.add(ring);
  // 轮缘上 12 颗铬铆钉
  for (let i = 0; i < 12; i++) {
    const angle = i / 12 * Math.PI * 2;
    const stud = new THREE.Mesh(new THREE.SphereGeometry(0.016, 12, 8), chrome);
    stud.position.set(face + 0.004, Math.cos(angle) * 0.375, Math.sin(angle) * 0.375);
    g.add(stud);
  }
  // 外圈橡胶握带
  const grip = new THREE.Mesh(new THREE.TorusGeometry(0.405, 0.024, 12, 96), rubber);
  grip.rotation.y = Math.PI / 2;
  grip.position.x = 0.015;
  g.add(grip);

  g.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  // 抵消 pivot 的非等比缩放，让细节保持真实比例（成品是 1/1.2*1.3）
  g.scale.set(1.3 / 1.2, 1, 1);
  return g;
}

// ---------------------------------------------------------------------------
// 球罩印字（抄自成品 dreamscape/glass-print.js 的 drawPrint）
// ---------------------------------------------------------------------------
async function loadFont() {
  try {
    const url = new URL('../assets/fonts/paytone-one.ttf', import.meta.url).href;
    const face = new FontFace('Dreamscape Paytone', 'url(' + url + ')');
    await face.load();
    document.fonts.add(face);
    return '"Dreamscape Paytone", "Arial Black", sans-serif';
  } catch (e) {
    return '"Arial Black", "Helvetica Neue", sans-serif';
  }
}

// 球罩贴图在纬度 φ 处横向被压缩 cos φ 倍：把这个倍数补回来，字和网点在球面上才是正圆 / 正常比例
function domeSqueeze(v) {
  const theta = (1 - v) * DOME.thetaMax;
  const pxX = 4096 / (2 * Math.PI * DOME.radius * Math.max(0.06, Math.sin(theta)));
  const pxY = 1152 / (DOME.radius * DOME.thetaMax);
  return pxX / pxY;
}

function drawDomePrint(font) {
  const W = 4096, H = 1152;
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const g = canvas.getContext('2d');
  g.clearRect(0, 0, W, H);
  g.fillStyle = g.strokeStyle = '#fff';
  g.lineCap = 'round'; g.lineJoin = 'round';
  // u 绕球一圈；v = 0 在颈圈、1 在顶冠（画布 y 是反的）。
  // 正面朝向默认机位：FRONT_U = 0.5 - atan2(机位.z, 机位.x) / 2π
  const FRONT_U = 0.5 - Math.atan2(CAM.z, CAM.x) / (Math.PI * 2);
  const at = (du, v) => [((FRONT_U + du) % 1 + 1) % 1 * W, (1 - v) * H];

  const text = (str, du, v, size, opts = {}) => {
    const [x, y] = at(du, v);
    g.save();
    g.translate(x, y);
    g.scale(domeSqueeze(v), 1);
    g.rotate(opts.rotate || 0);
    g.font = (opts.weight || '') + ' ' + size + 'px ' + (opts.font || font);
    g.textAlign = opts.align || 'center';
    g.textBaseline = 'middle';
    g.globalAlpha = opts.alpha === undefined ? 1 : opts.alpha;
    if (opts.spacing) g.letterSpacing = opts.spacing + 'px';
    g.fillText(str, 0, 0);
    g.restore();
  };
  const plus = (du, v, r, w = 7, alpha = 1) => {
    const [x, y] = at(du, v);
    const k = domeSqueeze(v);
    g.save(); g.globalAlpha = alpha; g.lineWidth = w;
    g.beginPath(); g.moveTo(x - r * k, y); g.lineTo(x + r * k, y); g.moveTo(x, y - r); g.lineTo(x, y + r); g.stroke();
    g.restore();
  };
  const cross = (du, v, r, w = 6, alpha = 1) => {
    const [x, y] = at(du, v);
    const k = domeSqueeze(v);
    g.save(); g.globalAlpha = alpha; g.lineWidth = w;
    g.beginPath(); g.moveTo(x - r * k, y - r); g.lineTo(x + r * k, y + r); g.moveTo(x - r * k, y + r); g.lineTo(x + r * k, y - r); g.stroke();
    g.restore();
  };
  const ball = (du, v, r) => {
    const [x, y] = at(du, v);
    const k = domeSqueeze(v);
    g.save(); g.lineWidth = r * 0.14;
    g.beginPath(); g.ellipse(x, y, r * k, r, 0, 0, Math.PI * 2); g.stroke();
    g.beginPath(); g.moveTo(x - r * k, y); g.lineTo(x - r * 0.34 * k, y); g.moveTo(x + r * 0.34 * k, y); g.lineTo(x + r * k, y); g.stroke();
    g.beginPath(); g.ellipse(x, y, r * 0.3 * k, r * 0.3, 0, 0, Math.PI * 2); g.stroke();
    g.beginPath(); g.ellipse(x, y, r * 0.12 * k, r * 0.12, 0, 0, Math.PI * 2); g.fill();
    g.restore();
  };
  const halftoneDisc = (du, v, r, step) => {
    const [cx, cy] = at(du, v);
    const k = domeSqueeze(v);
    g.save();
    for (let y = -r; y <= r; y += step) for (let x = -r; x <= r; x += step) {
      const d = Math.hypot(x, y) / r;
      if (d > 1) continue;
      // 网点往右上角渐小，像印刷渐变
      const t = THREE.MathUtils.clamp((x - y) / (2.2 * r) + 0.5, 0, 1);
      const dot = step * 0.46 * (1 - t) * (1 - d * 0.35);
      if (dot < 1.2) continue;
      g.beginPath(); g.ellipse(cx + x * k, cy + y, dot * k, dot, 0, 0, Math.PI * 2); g.fill();
    }
    g.restore();
  };
  // 颈 / 顶的半调网点带（成品在玻璃着色器里按屏幕像素算，我们直接画进贴图）
  const halftoneBand = (v0, v1, amountAt, cell) => {
    const pxY = H / (DOME.radius * DOME.thetaMax);
    const pitchY = cell * pxY;
    g.save();
    g.globalAlpha = 0.82;
    let row = 0;
    for (let y = 0; y < H; y += pitchY, row++) {
      const v = 1 - (y + pitchY / 2) / H;
      if (v < v0 || v > v1) continue;
      const amount = amountAt(v);
      if (amount < 0.05) continue;
      const theta = (1 - v) * DOME.thetaMax;
      const pxX = W / (2 * Math.PI * DOME.radius * Math.max(0.06, Math.sin(theta)));
      const pitchX = cell * pxX;
      const r = cell * 0.45 * amount;
      for (let x = (row % 2) * pitchX / 2; x < W + r * pxX; x += pitchX) {
        g.beginPath(); g.ellipse(x, y + pitchY / 2, r * pxX, r * pxY, 0, 0, Math.PI * 2); g.fill();
      }
    }
    g.restore();
  };
  const smooth = (a, b, x) => { const t = THREE.MathUtils.clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  halftoneBand(0.02, 0.30, v => Math.pow(1 - smooth(0.02, 0.30, v), 1.35) * 0.72, 0.0238);
  halftoneBand(0.86, 1.00, v => Math.pow(smooth(0.86, 1.0, v), 1.6) * 0.9, 0.0238);

  // 正面：半调徽标 + 精灵球标记 + 大号数字和说明
  halftoneDisc(-0.075, 0.52, 230, 22);
  ball(-0.075, 0.52, 108);
  text('55', 0.085, 0.58, 250, { spacing: 4 });
  text('POKÉMON INSIDE', 0.085, 0.41, 64, { spacing: 10 });
  g.save(); g.globalAlpha = 0.9; g.lineWidth = 6;
  { const [x0, y0] = at(0.035, 0.345), [x1] = at(0.135, 0.345); g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y0); g.stroke(); }
  g.restore();
  text('CAPSULE WORKS · No.001', 0.085, 0.30, 38, { spacing: 8, alpha: 0.85 });

  // 零散标记 + 斜贴的标签
  plus(-0.16, 0.78, 26); plus(0.03, 0.84, 18); plus(0.17, 0.72, 22, 6, 0.9); plus(-0.21, 0.36, 18, 5, 0.8);
  cross(-0.01, 0.66, 14, 5, 0.85); cross(0.21, 0.5, 16, 5, 0.8); cross(-0.13, 0.22, 12, 5, 0.7);
  text('TURN', 0.16, 0.86, 54, { rotate: -0.32, spacing: 6 });
  { const [x, y] = at(0.16, 0.86); const k = domeSqueeze(0.86);
    g.save(); g.translate(x, y); g.scale(k, 1); g.rotate(-0.32); g.lineWidth = 5; g.strokeRect(-110, -44, 220, 88); g.restore(); }
  text('↻  DISCOVER · COLLECT', -0.12, 0.16, 40, { spacing: 10, alpha: 0.9 });

  // 背面（只有绕过去才看得到）：安静一点的重复
  text('POKÉ CAPSULE', 0.5, 0.55, 120, { spacing: 14, alpha: 0.9 });
  ball(0.36, 0.55, 70); ball(0.64, 0.55, 70);
  plus(0.42, 0.75, 18); plus(0.58, 0.32, 18); cross(0.5, 0.78, 14, 5);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.anisotropy = 8;
  texture.name = 'Glass dome / white screen print';
  return texture;
}

// ---------------------------------------------------------------------------
// 管道印字（抄自成品 dreamscape/tube-lettering.js 的 createTubeLettering）
// 画布 x = 沿管长（4096 px），y = 绕管一圈（768 px）。两个方向的像素密度不一样，
// 所以先 setTransform 成"1 个单位 = 1 米"，之后画什么都按米算，字才不会被拉长。
// ---------------------------------------------------------------------------
function drawTubePrint(length, radius) {
  const W = 2048, H = 384;
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const g = canvas.getContext('2d');
  g.clearRect(0, 0, W, H);
  const C = 2 * Math.PI * radius;
  const k = C / 768;                       // 成品画布 768 px = 一圈
  g.fillStyle = g.strokeStyle = '#ffffff';
  g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineCap = 'square';
  g.setTransform(W / length, 0, 0, H / C, 0, 0);
  const at = (f, angle, draw) => {
    g.save();
    g.translate((1 - f) * length, (0.5 - angle / (Math.PI * 2)) * C);
    draw();
    g.restore();
  };
  const text = (f, angle, value, size, alpha = 1, rotation = 0) => at(f, angle, () => {
    g.rotate(rotation); g.globalAlpha = alpha;
    g.font = 'bold ' + (size * k) + 'px "Consolas", "Courier New", monospace';
    g.fillText(value, 0, 0);
  });
  const arrow = (f, angle) => at(f, angle, () => {
    const a = 24 * k;
    g.lineWidth = 5 * k;
    g.beginPath(); g.moveTo(a, 0); g.lineTo(-a, 0); g.moveTo(-a * 0.33, -a * 0.5); g.lineTo(-a, 0); g.lineTo(-a * 0.33, a * 0.5); g.stroke();
  });
  const cross = (f, angle) => at(f, angle, () => {
    const a = 9 * k;
    g.lineWidth = 4 * k;
    g.beginPath(); g.moveTo(-a, 0); g.lineTo(a, 0); g.moveTo(0, -a); g.lineTo(0, a); g.stroke();
  });
  const ticks = f => at(f, 0, () => {
    g.lineWidth = 3 * k;
    g.beginPath(); g.moveTo(0, -61 * k); g.lineTo(0, 61 * k); g.stroke();
    for (let i = -3; i <= 3; i++) {
      g.beginPath(); g.moveTo(0, i * 19 * k); g.lineTo((i === 0 ? 17 : 9) * k, i * 19 * k); g.stroke();
    }
  });

  // 文字都放在"发光环 + 铜绕组"之间的空档里。
  // 环在 f = 0.10 + i*0.1367（f 从储球罐算起），绕组在环下 0.09 m。
  // 竖直段是 f ∈ [0, 0.34]：LIFT / 01 / 02 竖着写；弯头处写 A；拱段写 FEED / PK-01 / B。
  text(0.047, 0.02, 'LIFT', 35, 1, -Math.PI / 2);
  text(0.185, 0.05, '01', 37, 0.95, -Math.PI / 2);
  ticks(0.200);
  text(0.320, 0.05, '02', 37, 0.95, -Math.PI / 2);
  ticks(0.335);
  text(0.458, 0.10, 'A', 34);
  cross(0.480, -0.36);
  text(0.595, 0.25, 'FEED / 05', 42);
  text(0.595, -0.18, 'CAPSULE LINE', 21, 0.85);
  at(0.595, 0.55, () => {
    g.lineWidth = 3 * k;
    g.beginPath(); g.moveTo(-126 * k, 10 * k); g.lineTo(-126 * k, -6 * k); g.lineTo(-90 * k, -6 * k);
    g.moveTo(90 * k, -6 * k); g.lineTo(126 * k, -6 * k); g.lineTo(126 * k, 10 * k); g.stroke();
  });
  text(0.730, 0.25, 'PK-01', 36, 0.95);
  text(0.730, -0.10, 'RESERVE', 22, 0.8);
  arrow(0.700, 0.03); arrow(0.760, 0.03);
  text(0.868, 0.10, 'B', 32);
  cross(0.890, -0.37);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  texture.name = 'Glass feed tube / white technical screen print';
  return texture;
}

// ---------------------------------------------------------------------------
// 玻璃管中心线。管子是扫掠面：顶点按"环"排列（实测 157 环 × 40 顶点，每环都是半径 0.135 的正圆），
// 所以按环取质心就是精确的中心线。
// （之前用"按弧长分箱迭代取质心"，在弯头处会发散成锯齿：环半径 0.135 比箱厚 0.06 大得多，
//   斜着切过弯头时每箱的质心会偏向一侧，越迭代越歪。）
// 返回的轴线从储球罐（塔顶，y 低）走向球罩。
// ---------------------------------------------------------------------------
function tubeAxis(mesh) {
  const pos = mesh.geometry.attributes.position;
  const n = pos.count;
  const pts = new Array(n);
  const v = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
    pts[i] = v.clone();
  }
  // 找环长：试 n 的约数，取"每组顶点到质心的距离几乎相等（一个圆）"的最大环长
  let ring = 0, radius = 0;
  for (let M = 8; M <= 120; M++) {
    if (n % M) continue;
    let ok = true, sum = 0, groups = 0;
    for (let i = 0; i + M <= n && ok; i += M) {
      const c = new THREE.Vector3();
      for (let k = i; k < i + M; k++) c.add(pts[k]);
      c.multiplyScalar(1 / M);
      let rmin = Infinity, rmax = 0;
      for (let k = i; k < i + M; k++) {
        const d = pts[k].distanceTo(c);
        if (d < rmin) rmin = d;
        if (d > rmax) rmax = d;
      }
      if (rmax <= 1e-6 || (rmax - rmin) / rmax > 0.15) ok = false;
      sum += (rmin + rmax) / 2; groups++;
    }
    if (ok && M > ring) { ring = M; radius = sum / groups; }
  }
  if (!ring) return null;
  const axis = [];
  for (let i = 0; i + ring <= n; i += ring) {
    const c = new THREE.Vector3();
    for (let k = i; k < i + ring; k++) c.add(pts[k]);
    axis.push(c.multiplyScalar(1 / ring));
  }
  // 统一成"从储球罐（塔顶，y 低）走向球罩"
  if (axis[0].y > axis[axis.length - 1].y) axis.reverse();
  return { axis, outer: radius, ring };
}

// 沿中心线扫一圈，做一层贴在管外壁上的印字薄壳。
// uv.x = 1 - f（f 从储球罐算起），uv.y = 0.5 + 角度 / 2π（角度 0 = 朝默认机位）
function tubeDecalGeometry(curve, radius, N = 96, M = 28) {
  const count = (N + 1) * (M + 1);
  const pos = new Float32Array(count * 3);
  const nrm = new Float32Array(count * 3);
  const uv = new Float32Array(count * 2);
  const idx = [];
  const p = new THREE.Vector3(), t = new THREE.Vector3();
  const front = new THREE.Vector3(), across = new THREE.Vector3();
  for (let i = 0; i <= N; i++) {
    const f = i / N;
    curve.getPointAt(f, p);
    curve.getTangentAt(f, t).normalize();
    front.copy(CAM).sub(p);
    front.addScaledVector(t, -front.dot(t)).normalize();
    across.crossVectors(t, front).normalize();
    for (let j = 0; j <= M; j++) {
      const a = -Math.PI + (j / M) * Math.PI * 2;
      const ca = Math.cos(a), sa = Math.sin(a);
      const nx = front.x * ca + across.x * sa;
      const ny = front.y * ca + across.y * sa;
      const nz = front.z * ca + across.z * sa;
      const o = (i * (M + 1) + j) * 3;
      pos[o] = p.x + nx * radius; pos[o + 1] = p.y + ny * radius; pos[o + 2] = p.z + nz * radius;
      nrm[o] = nx; nrm[o + 1] = ny; nrm[o + 2] = nz;
      const q = (i * (M + 1) + j) * 2;
      uv[q] = 1 - f; uv[q + 1] = 0.5 + a / (Math.PI * 2);
    }
  }
  for (let i = 0; i < N; i++) for (let j = 0; j < M; j++) {
    const a = i * (M + 1) + j, b = a + 1, c = a + (M + 1), d = c + 1;
    idx.push(a, b, c, b, d, c);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(idx);
  return geo;
}

// 管道零件：7 个青色发光环（箍在外壁上）+ 7 个卡箍 + 7 组铜绕组
function addTubeParts(group, curve, outer, length) {
  const ringMat = new THREE.MeshStandardMaterial({ color: 0x0dbfd9, emissive: 0x30edff, emissiveIntensity: 2.4, roughness: 0.3 });
  const copper = new THREE.MeshStandardMaterial({ color: 0xc97b3c, metalness: 1, roughness: 0.32, envMapIntensity: 1.4 });
  const steel = new THREE.MeshStandardMaterial({ color: 0x9aa4b0, metalness: 1, roughness: 0.35, envMapIntensity: 1.2 });
  const ringGeo = new THREE.TorusGeometry(outer + 0.008, 0.011, 12, 40);
  const coilGeo = new THREE.TorusGeometry(outer + 0.005, 0.0055, 8, 36);
  const bandGeo = new THREE.CylinderGeometry(outer + 0.004, outer + 0.004, 0.03, 36, 1, true);
  const lugGeo = new THREE.BoxGeometry(0.034, 0.014, 0.026);
  const boltGeo = new THREE.CylinderGeometry(0.006, 0.006, 0.05, 10);
  const zAxis = new THREE.Vector3(0, 0, 1);
  const yAxis = new THREE.Vector3(0, 1, 0);
  const p = new THREE.Vector3(), t = new THREE.Vector3();
  const front = new THREE.Vector3(), across = new THREE.Vector3();
  const frame = f => {
    curve.getPointAt(f, p);
    curve.getTangentAt(f, t).normalize();
    front.copy(CAM).sub(p);
    front.addScaledVector(t, -front.dot(t)).normalize();
    across.crossVectors(t, front).normalize();
  };
  const RINGS = 7;
  let made = 0;
  for (let i = 0; i < RINGS; i++) {
    const f = 0.10 + (i / (RINGS - 1)) * 0.82;
    // 发光环
    frame(f);
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.position.copy(p);
    ring.quaternion.setFromUnitVectors(zAxis, t);
    group.add(ring);
    // 卡箍：钢带 + 朝镜头一侧的凸耳和螺栓
    const band = new THREE.Mesh(bandGeo, steel);
    band.position.copy(p);
    band.quaternion.setFromUnitVectors(yAxis, t);
    group.add(band);
    const lug = new THREE.Group();
    lug.position.copy(p);
    lug.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(across, front, t));
    const block = new THREE.Mesh(lugGeo, steel);
    block.position.set(0, outer + 0.011, 0);
    const bolt = new THREE.Mesh(boltGeo, copper);
    bolt.rotation.z = Math.PI / 2;
    bolt.position.set(0, outer + 0.013, 0);
    lug.add(block, bolt);
    group.add(lug);
    // 环下 0.09 m 的铜绕组：3 圈
    for (let k = 0; k < 3; k++) {
      const fc = f + (0.09 + (k - 1) * 0.0125) / length;
      if (fc > 0.995) continue;
      frame(fc);
      const coil = new THREE.Mesh(coilGeo, copper);
      coil.position.copy(p);
      coil.quaternion.setFromUnitVectors(zAxis, t);
      group.add(coil);
    }
    made++;
  }
  return made;
}

// ---------------------------------------------------------------------------
// 主入口
// ---------------------------------------------------------------------------
export async function addDetails(scene, world) {
  const group = new THREE.Group();
  group.name = 'DETAILS_fromProduct';
  scene.add(group);
  world.updateMatrixWorld(true);

  // ---------- 1. 面板换成整张贴图 ----------
  // 按钮、投币口、摇杆、文字、进度条、屏幕凹槽全画在贴图上。
  // 不能直接换 GM_PanelFace 的材质：真正露在最外面的是 MX_NavyPanel_n，GM_PanelFace 在它后面。
  const panel = new THREE.Mesh(
    new THREE.PlaneGeometry(0.86, 0.28),
    new THREE.MeshStandardMaterial({ map: panelTexture(), roughness: 0.55, metalness: 0.1 })
  );
  panel.position.set(0, 0.75, 0.51);
  panel.receiveShadow = true;
  group.add(panel);

  // ---------- 2. 把手：手轮 + 成品细节 + 安装法兰 ----------
  const ctrl = await loadGLTF('./assets/parts/opt_controls.glb');
  const wheelParts = findAll(ctrl.scene, 'handwheel', 'crank');
  if (wheelParts.length) {
    const wheel = wheelParts.find(m => m.name.includes('handwheel') && !m.name.includes('spoke')) || wheelParts[0];
    ctrl.scene.updateMatrixWorld(true);
    const wheelCenter = new THREE.Box3().setFromObject(wheel).getCenter(new THREE.Vector3());
    // 轴承内端面贴机身右侧 x = 0.55：手轮中心落在 x = 0.55 + (2.08 - 1.73) * 0.348
    const wg = placeGroup(wheelParts, wheel, new THREE.Vector3(0.672, 0.53, 0), CRANK_SCALE);
    const detail = crankDetail();
    detail.position.copy(wheelCenter);
    wg.add(detail);
    group.add(wg);
    wg.traverse(o => {
      if (!o.isMesh) return;
      o.receiveShadow = true;
      o.castShadow = true;
      const m = o.material;
      if (m && m.clearcoat) m.clearcoat = Math.min(m.clearcoat, 0.6);
      if (m && m.anisotropy) { m.anisotropy = 0; m.needsUpdate = true; }
    });
  }

  // 黄铜安装法兰：垫在轴承和机身之间，8 颗螺丝固定（机身侧面是白色 + 金色包边，法兰用黄铜配色）
  const navy = new THREE.MeshStandardMaterial({ color: 0xd8a64a, metalness: 1, roughness: 0.3, envMapIntensity: 1.3 });
  const flange = new THREE.Mesh(new THREE.CylinderGeometry(0.145, 0.145, 0.014, 48), navy);
  flange.rotation.z = Math.PI / 2;
  flange.position.set(0.556, 0.53, 0);
  flange.castShadow = true;
  flange.receiveShadow = true;
  group.add(flange);

  // ---------- 3. 螺丝：全部射线贴面 ----------
  const rnd = mulberry32(20261207);
  const spin = () => rnd() * Math.PI;
  const mats = [];
  const body = world.getObjectByName('GM_Body');
  const frame_ = world.getObjectByName('GM_PanelFrame');
  const collar = world.getObjectByName('GM_Collar');
  const crown = world.getObjectByName('GM_CrownRing');
  const port = world.getObjectByName('TP_PortRing');
  const tray = world.getObjectByName('GM_Tray');
  const tower = world.getObjectByName('CV_Tower');
  let want = 0;
  const put = (mesh, origin, dir) => { want++; screwMatrix(mats, snap(mesh, origin, dir), spin()); };

  // 法兰上的 8 颗
  for (let i = 0; i < 8; i++) {
    const a = (i + 0.5) / 8 * Math.PI * 2;
    want++;
    screwMatrix(mats, {
      point: new THREE.Vector3(0.563, 0.53 + Math.cos(a) * 0.12, Math.sin(a) * 0.12),
      normal: new THREE.Vector3(1, 0, 0),
    }, spin());
  }
  // 面板框四角
  for (const x of [-0.445, 0.445]) for (const y of [0.605, 0.895]) put(frame_, new THREE.Vector3(x, y, 2), new THREE.Vector3(0, 0, -1));
  // 侧门：左右各 4 颗
  for (const side of [-1, 1]) for (const y of [0.17, 0.87]) for (const z of [-0.36, 0.36]) {
    put(body, new THREE.Vector3(side * 2, y, z), new THREE.Vector3(-side, 0, 0));
  }
  // 顶盖 4 颗
  for (const x of [-0.46, 0.46]) for (const z of [-0.36, 0.36]) put(body, new THREE.Vector3(x, 2, z), new THREE.Vector3(0, -1, 0));
  // 颈圈顶面 16 颗（球罩坐在颈圈里）
  for (let i = 0; i < 16; i++) {
    const a = (i + 0.5) / 16 * Math.PI * 2;
    put(collar, new THREE.Vector3(Math.cos(a) * 0.67, 2, Math.sin(a) * 0.67), new THREE.Vector3(0, -1, 0));
  }
  // 顶冠 12 颗
  for (let i = 0; i < 12; i++) {
    const a = (i + 0.5) / 12 * Math.PI * 2;
    put(crown, new THREE.Vector3(Math.cos(a) * 2, 2.272, Math.sin(a) * 2), new THREE.Vector3(-Math.cos(a), 0, -Math.sin(a)));
  }
  // 进料口法兰 8 颗（管子穿过的地方跳过）
  const portBox = port ? new THREE.Box3().setFromObject(port) : null;
  if (portBox) {
    const c = portBox.getCenter(new THREE.Vector3());
    for (let i = 0; i < 8; i++) {
      const a = (i + 0.5) / 8 * Math.PI * 2;
      const o = new THREE.Vector3(c.x + Math.cos(a) * 0.168, 3, c.z + Math.sin(a) * 0.168);
      const hit = snap(port, o, new THREE.Vector3(0, -1, 0));
      if (hit && hit.point.distanceTo(new THREE.Vector3(hit.point.x, 2.35, -0.387)) > 0.15) { want++; screwMatrix(mats, hit, spin()); }
    }
  }
  // 出货托盘：两侧各 2 颗 + 前沿 4 颗
  for (const side of [-1, 1]) for (const z of [0.56, 0.76]) put(tray, new THREE.Vector3(side * 2, 0.16, z), new THREE.Vector3(-side, 0, 0));
  for (const x of [-0.2, -0.07, 0.07, 0.2]) put(tray, new THREE.Vector3(x, 0.16, 2), new THREE.Vector3(0, 0, -1));
  // 提升塔：正面 4 颗 + 右侧面 4 颗
  for (const x of [1.42, 1.82]) for (const y of [0.12, 0.92]) put(tower, new THREE.Vector3(x, y, 0), new THREE.Vector3(0, 0, -1));
  for (const z of [-1.38, -1.02]) for (const y of [0.12, 0.92]) put(tower, new THREE.Vector3(3, y, z), new THREE.Vector3(-1, 0, 0));
  const screws = buildScrews(mats, group);

  // ---------- 4. 球罩印字 ----------
  const font = await loadFont();
  const domePrint = drawDomePrint(font);
  const printMat = new THREE.MeshStandardMaterial({
    map: domePrint, transparent: true, depthWrite: false, roughness: 0.5, metalness: 0,
    emissive: 0xffffff, emissiveMap: domePrint, emissiveIntensity: 0.10,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  });
  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(DOME.radius + 0.004, 72, 40, 0, Math.PI * 2, 0, DOME.thetaMax),
    printMat
  );
  dome.name = 'Glass dome / screen print';
  dome.position.copy(DOME.center);
  dome.renderOrder = 5;
  group.add(dome);

  // ---------- 5. 管道：发光环 + 卡箍 + 绕组 + 印字 ----------
  let rings = 0;
  const tube = world.getObjectByName('TP_GlassTube');
  if (tube) {
    const info = tubeAxis(tube);
    if (info && info.axis.length >= 4) {
      const curve = new THREE.CatmullRomCurve3(info.axis, false, 'centripetal');
      curve.arcLengthDivisions = 600;
      const length = curve.getLength();
      rings = addTubeParts(group, curve, info.outer, length);
      const tubePrint = drawTubePrint(length, info.outer + 0.0025);
      const decal = new THREE.Mesh(
        tubeDecalGeometry(curve, info.outer + 0.0025),
        new THREE.MeshStandardMaterial({
          map: tubePrint, transparent: true, depthWrite: false, roughness: 0.45, metalness: 0,
          emissive: 0xffffff, emissiveMap: tubePrint, emissiveIntensity: 0.10,
          polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
        })
      );
      decal.name = 'Glass feed tube / screen print';
      decal.renderOrder = 5;
      group.add(decal);
      console.log('[details] 管道中心线 ' + info.axis.length + ' 环（每环 ' + info.ring + ' 顶点）/ 长 ' + length.toFixed(2) + ' m / 外壁半径 ' + info.outer.toFixed(3));
    } else {
      console.warn('[details] 管道中心线点数不足，跳过管道细节');
    }
  }

  // ---------- 6. 收起压在面板上的原有简化件 ----------
  const replaced = /^(GM_Indicator_\d+|GM_Led_\d+)$/;
  let hidden = 0;
  world.traverse(o => {
    if (o.isMesh && replaced.test(o.name)) { o.visible = false; hidden++; }
  });

  // ---------- 7. 剔掉面板上原有的 3 个金色圆环 ----------
  // 它们在 GLB 里和全机的黄铜件合并成了 MX_Brass* / MX_BrassPolish* 这几个大网格，
  // 没法按名字隐藏，只能按位置把落在面板正面区域里的三角形剔掉。
  const RING = { x: 0.46, y0: 0.66, y1: 0.92, z: 0.485 };
  const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3();
  let culled = 0;
  for (const name of ['MX_Brass_n', 'MX_Brass_s', 'MX_BrassPolish_n', 'MX_BrassPolish_s']) {
    const m = world.getObjectByName(name);
    if (!m || !m.geometry.index) continue;
    const g = m.geometry, pos = g.attributes.position, idx = g.index;
    const keep = [];
    for (let i = 0; i < idx.count; i += 3) {
      const i0 = idx.getX(i), i1 = idx.getX(i + 1), i2 = idx.getX(i + 2);
      _a.fromBufferAttribute(pos, i0).applyMatrix4(m.matrixWorld);
      _b.fromBufferAttribute(pos, i1).applyMatrix4(m.matrixWorld);
      _c.fromBufferAttribute(pos, i2).applyMatrix4(m.matrixWorld);
      const cx = (_a.x + _b.x + _c.x) / 3;
      const cy = (_a.y + _b.y + _c.y) / 3;
      const cz = (_a.z + _b.z + _c.z) / 3;
      if (Math.abs(cx) < RING.x && cy > RING.y0 && cy < RING.y1 && cz > RING.z) { culled++; continue; }
      keep.push(i0, i1, i2);
    }
    g.setIndex(keep);
  }

  console.log('[details] 面板贴图已换 · 螺丝 ' + screws + '/' + want + ' 颗 · 管道环 ' + rings + ' 个 · 收起简化件 ' + hidden + ' 个 · 剔掉圆环三角形 ' + culled + ' 个');
  return { group, screws, rings };
}
