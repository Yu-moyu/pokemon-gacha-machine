import * as THREE from 'three';

// ============ 程序化贴图（画在 canvas 上，贴到导出的网格上）============
// 注意：glTF 的 v 是翻转过的，所以这些贴图一律 flipY = false

export function woodTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 1024;
  const g = c.getContext('2d');
  let seed = 11;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const planks = 8, pw = 1024 / planks;
  for (let i = 0; i < planks; i++) {
    g.fillStyle = 'hsl(' + (22 + rnd() * 8) + ',' + (30 + rnd() * 8) + '%,' + (33 + rnd() * 8) + '%)';
    g.fillRect(i * pw, 0, pw, 1024);
    for (let k = 0; k < 70; k++) {
      g.strokeStyle = 'rgba(58,28,8,' + (0.03 + rnd() * 0.06) + ')';
      g.lineWidth = 1 + rnd() * 1.6;
      const x = i * pw + rnd() * pw;
      g.beginPath(); g.moveTo(x, 0);
      g.bezierCurveTo(x + (rnd() - 0.5) * 9, 340, x + (rnd() - 0.5) * 9, 680, x, 1024);
      g.stroke();
    }
    g.fillStyle = 'rgba(28,13,4,0.6)';
    g.fillRect(i * pw, 0, 2, 1024);
    const ys = rnd() * 1024;
    g.fillRect(i * pw, ys, pw, 2);
    g.fillRect(i * pw, (ys + 512) % 1024, pw, 2);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.flipY = false;
  t.anisotropy = 8;
  return t;
}

export function rugTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 1024;
  const g = c.getContext('2d');
  g.fillStyle = '#1f4a49'; g.fillRect(0, 0, 1024, 1024);
  const ring = (r, w, col) => {
    g.beginPath(); g.arc(512, 512, r, 0, Math.PI * 2);
    g.lineWidth = w; g.strokeStyle = col; g.stroke();
  };
  ring(499, 12, '#d8c6a4');
  ring(474, 5, '#c9503f');
  ring(446, 3, 'rgba(232,217,189,.45)');
  g.save();
  g.beginPath(); g.arc(512, 512, 430, 0, Math.PI * 2); g.clip();
  g.strokeStyle = 'rgba(232,217,189,.13)'; g.lineWidth = 2;
  for (let i = -1024; i < 2048; i += 46) {
    g.beginPath(); g.moveTo(i, 0); g.lineTo(i + 1024, 1024); g.stroke();
    g.beginPath(); g.moveTo(i + 1024, 0); g.lineTo(i, 1024); g.stroke();
  }
  g.restore();
  ring(150, 10, '#e8d9bd');
  ring(126, 4, '#c9503f');
  g.beginPath(); g.arc(512, 512, 96, 0, Math.PI * 2); g.fillStyle = '#c9503f'; g.fill();
  g.beginPath(); g.arc(512, 512, 62, 0, Math.PI * 2); g.fillStyle = '#e8d9bd'; g.fill();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.flipY = false;
  t.anisotropy = 8;
  return t;
}

export function signTexture() {
  const c = document.createElement('canvas'); c.width = 1024; c.height = 264;
  const g = c.getContext('2d');
  g.fillStyle = '#f1e4cc'; g.fillRect(0, 0, 1024, 264);
  g.strokeStyle = '#c9503f'; g.lineWidth = 7;
  g.strokeRect(18, 18, 988, 228);
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillStyle = '#b3382b';
  g.font = '900 128px "Arial Black", "Microsoft YaHei", sans-serif';
  g.fillText('POKÉMON', 512, 102);
  g.fillStyle = '#1f4a49';
  g.font = '700 54px "Microsoft YaHei", "PingFang SC", sans-serif';
  g.fillText('宝可梦扭蛋机 · CAPSULE MACHINE', 512, 204);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.flipY = false;
  t.anisotropy = 8;
  return t;
}

// 屏幕上的圆形徽章：把你给的图案裁成圆、加一圈暖色描边
export function badgeTexture(img) {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#0f1a2c'; g.fillRect(0, 0, 256, 256);
  g.save();
  g.beginPath(); g.arc(128, 128, 112, 0, Math.PI * 2); g.clip();
  const s = Math.min(216 / img.width, 216 / img.height);
  const w = img.width * s, h = img.height * s;
  g.imageSmoothingQuality = 'high';
  g.drawImage(img, 128 - w / 2, 128 - h / 2, w, h);
  g.restore();
  g.beginPath(); g.arc(128, 128, 114, 0, Math.PI * 2);
  g.lineWidth = 5; g.strokeStyle = 'rgba(255,214,150,.5)'; g.stroke();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

// 操作面板贴图：整块画在一张 canvas 上，贴到 GM_PanelFace 上。
//
// 面板世界尺寸 0.86 × 0.28（宽高比 3.07），贴图用 1024 × 334。
// 坐标换算（glTF 的 v 是翻转的，flipY=false，所以画布第 0 行是模型顶部）：
//   画布 x = (世界x + 0.43) / 0.86 × 1024
//   画布 y = (0.89 - 世界y) / 0.28 × 334
// 屏幕、按钮、投币口的位置都按这个公式从世界坐标算出来，和 geometry 对得上。
export const PANEL = {
  W: 1024, H: 334,
  // 三块屏幕：世界 x 中心 -0.206 / 0 / 0.206，y 中心 0.80，宽 0.161 高 0.135
  screens: [
    { x: 267, y: 105, w: 192, h: 152 },
    { x: 512, y: 105, w: 192, h: 152 },
    { x: 757, y: 105, w: 192, h: 152 },
  ],
};

export function panelTexture() {
  const { W, H, screens } = PANEL;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d');

  // 底：深蓝拉丝，带一点上下渐变
  const bg = g.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#1c2c48');
  bg.addColorStop(0.5, '#152238');
  bg.addColorStop(1, '#0f1a2c');
  g.fillStyle = bg; g.fillRect(0, 0, W, H);
  g.strokeStyle = 'rgba(255,255,255,0.035)'; g.lineWidth = 1;
  for (let y = 3; y < H; y += 6) { g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke(); }

  // 内描一圈金线
  g.strokeStyle = '#c79a3e'; g.lineWidth = 4;
  g.strokeRect(8, 8, W - 16, H - 16);
  g.strokeStyle = 'rgba(255,226,170,0.35)'; g.lineWidth = 1.5;
  g.strokeRect(14, 14, W - 28, H - 28);

  // ---- 三块屏幕的凹槽边框（屏幕本体由运行时贴片盖在上面）----
  for (const s of screens) {
    const x0 = s.x - s.w / 2, y0 = s.y - s.h / 2;
    // 外框：金属倒角
    g.fillStyle = '#2b3a55';
    roundRect(g, x0 - 12, y0 - 12, s.w + 24, s.h + 24, 16); g.fill();
    g.fillStyle = '#0a101c';
    roundRect(g, x0 - 6, y0 - 6, s.w + 12, s.h + 12, 10); g.fill();
    // 上沿高光
    g.strokeStyle = 'rgba(160,200,255,0.35)'; g.lineWidth = 2;
    g.beginPath(); g.moveTo(x0 - 8, y0 - 9); g.lineTo(x0 + s.w + 8, y0 - 9); g.stroke();
    // 屏幕底色（贴片没加载完时也不至于黑）
    g.fillStyle = '#0d1626';
    roundRect(g, x0, y0, s.w, s.h, 7); g.fill();
  }

  // ---- 屏幕下方的青色进度条 ----
  screens.forEach((s, i) => {
    const bw = 150, bx = s.x - bw / 2, by = s.y + s.h / 2 + 20;
    g.fillStyle = '#0a1220'; roundRect(g, bx - 3, by - 3, bw + 6, 14, 7); g.fill();
    g.fillStyle = '#30edff'; roundRect(g, bx, by, bw * [0.72, 0.45, 0.88][i], 8, 4); g.fill();
  });

  // ---- 三个按钮：红 / 白 / 黄 ----
  const btnY = 268, btnX = [377, 512, 647], btnR = 26;
  const btnCol = [['#e5242d', '#ff8a8a'], ['#f2f6f8', '#ffffff'], ['#ffc209', '#ffe98a']];
  btnX.forEach((bx, i) => {
    g.fillStyle = '#0a1220';
    g.beginPath(); g.arc(bx, btnY + 3, btnR + 5, 0, Math.PI * 2); g.fill();
    const grd = g.createRadialGradient(bx - 8, btnY - 9, 2, bx, btnY, btnR);
    grd.addColorStop(0, btnCol[i][1]); grd.addColorStop(1, btnCol[i][0]);
    g.fillStyle = grd;
    g.beginPath(); g.arc(bx, btnY, btnR, 0, Math.PI * 2); g.fill();
    g.strokeStyle = 'rgba(0,0,0,0.35)'; g.lineWidth = 2;
    g.beginPath(); g.arc(bx, btnY, btnR, 0, Math.PI * 2); g.stroke();
  });

  // ---- 投币口（左侧）----
  g.fillStyle = '#8fa0aa'; roundRect(g, 80, 206, 82, 104, 8); g.fill();
  g.fillStyle = 'rgba(255,255,255,0.35)'; g.fillRect(84, 210, 74, 4);
  g.fillStyle = '#14181d'; roundRect(g, 113, 222, 16, 68, 5); g.fill();
  g.fillStyle = '#d8a548'; g.font = '800 15px "Arial Black", sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText('COIN', 121, 298);

  // ---- 摇杆（右侧）----
  g.fillStyle = '#24354d';
  g.beginPath(); g.arc(904, 258, 44, 0, Math.PI * 2); g.fill();
  g.strokeStyle = '#8fa0aa'; g.lineWidth = 3;
  g.beginPath(); g.arc(904, 258, 44, 0, Math.PI * 2); g.stroke();
  const sg = g.createRadialGradient(896, 248, 2, 904, 256, 28);
  sg.addColorStop(0, '#ff8a8a'); sg.addColorStop(1, '#c70507');
  g.fillStyle = sg;
  g.beginPath(); g.arc(904, 256, 28, 0, Math.PI * 2); g.fill();

  // ---- 文字 ----
  g.fillStyle = 'rgba(216,165,72,0.92)';
  g.font = '800 19px "Arial Black", "Microsoft YaHei", sans-serif';
  g.fillText('SELECT', 377, 312);
  g.fillText('TURN', 512, 312);
  g.fillText('COLLECT', 647, 312);

  // ---- PRESS 贴纸（右上角）----
  g.save();
  g.translate(884, 46); g.rotate(-0.12);
  g.fillStyle = '#f1e4cc'; roundRect(g, -52, -19, 104, 38, 6); g.fill();
  g.strokeStyle = '#c9503f'; g.lineWidth = 3; roundRect(g, -52, -19, 104, 38, 6); g.stroke();
  g.fillStyle = '#b3382b'; g.font = '900 19px "Arial Black", sans-serif';
  g.fillText('PRESS', 0, 1);
  g.restore();

  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  // art.js 里其他贴图都写 flipY = false，因为它们贴在 glTF 导出的网格上（UV 已经翻转过）。
  // 这张贴的是新建的 PlaneGeometry，UV 没翻，所以要用默认的 flipY = true，
  // 否则整张图会上下颠倒（按钮跑到屏幕上面、文字跑到最顶上）。
  t.anisotropy = 8;
  return t;
}

// 圆角矩形路径
function roundRect(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

// 菲涅尔玻璃：正对视线几乎全透，轮廓边缘变实（管道 / 出货门 / 球罩外壳都用它）
export function fresnelGlass(color, lo, hi) {
  const pm = new THREE.MeshStandardMaterial({
    color, roughness: 0.06, metalness: 0, transparent: true, opacity: 1,
    depthWrite: false, side: THREE.DoubleSide, envMapIntensity: 1.6,
  });
  pm.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <dithering_fragment>',
      '#include <dithering_fragment>\n' +
      'float fres = pow(1.0 - abs(dot(normalize(vNormal), normalize(vViewPosition))), 2.2);\n' +
      'gl_FragColor.a = mix(' + lo + ', ' + hi + ', fres);'
    );
  };
  return pm;
}

// 机身落地的假 AO：一张径向渐变贴在地上，让机器"坐"住
export function makeContactShadow(w, d) {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(128, 128, 30, 128, 128, 128);
  grd.addColorStop(0, 'rgba(20,8,2,0.55)');
  grd.addColorStop(0.55, 'rgba(20,8,2,0.26)');
  grd.addColorStop(1, 'rgba(20,8,2,0)');
  g.fillStyle = grd; g.fillRect(0, 0, 256, 256);
  const m = new THREE.Mesh(
    new THREE.PlaneGeometry(w, d),
    new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false }));
  m.rotation.x = -Math.PI / 2;
  m.renderOrder = 1;
  return m;
}

// 球罩里的球堆：位置约束松弛（不是物理引擎），结果每次一样
export function settlePile(n, r, center, R, floorY) {
  let seed = 2026;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const pts = [];
  const spread = Math.max(0.3, (R - r) * 0.95);     // 初始撒点范围跟着球罩大小走
  for (let i = 0; i < n; i++) {
    pts.push(new THREE.Vector3(
      center.x + (rnd() - 0.5) * spread,
      floorY + r + rnd() * 0.55,
      center.z + (rnd() - 0.5) * spread));
  }
  const lim = R - r - 0.006;
  const d = new THREE.Vector3();
  for (let it = 0; it < 400; it++) {
    for (const p of pts) p.y -= 0.004;
    for (let k = 0; k < 3; k++) {
      for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
        d.subVectors(pts[j], pts[i]);
        const dist = d.length();
        if (dist < 2 * r && dist > 1e-6) {
          const push = (2 * r - dist) / 2;
          d.multiplyScalar(push / dist);
          pts[i].sub(d); pts[j].add(d);
        }
      }
      for (const p of pts) {
        d.subVectors(p, center);
        const L = d.length();
        if (L > lim) p.copy(center).addScaledVector(d, lim / L);
        if (p.y < floorY + r) p.y = floorY + r;
      }
    }
  }
  return pts;
}

// 窗外街景：暖色傍晚的天空 + 一排老房子 + 路灯 / 遮阳篷 / 树（橱窗后面那一块）
export function streetTexture() {
  const W = 1024, H = 630;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d');
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

  const sky = g.createLinearGradient(0, 0, 0, 440);
  sky.addColorStop(0, '#8fc0e6');
  sky.addColorStop(0.55, '#cfe2ea');
  sky.addColorStop(1, '#f7dcae');
  g.fillStyle = sky; g.fillRect(0, 0, W, H);
  // 云
  g.fillStyle = 'rgba(255,255,255,0.55)';
  for (let i = 0; i < 7; i++) {
    const x = rnd() * W, y = 40 + rnd() * 150, s = 30 + rnd() * 50;
    for (let k = 0; k < 4; k++) {
      g.beginPath(); g.ellipse(x + k * s * 0.7, y + (rnd() - 0.5) * 14, s, s * 0.42, 0, 0, Math.PI * 2); g.fill();
    }
  }
  // 远处的房子
  const wallCols = ['#b9775a', '#c79f74', '#965a44', '#a48d75', '#78848a', '#c08f68'];
  const house = (x, w, top, col) => {
    g.fillStyle = col; g.fillRect(x, top, w, 470 - top);
    g.fillStyle = 'rgba(60,30,20,0.28)'; g.fillRect(x, top, w, 8);
    g.fillStyle = 'rgba(40,24,18,0.35)'; g.fillRect(x + w - 6, top, 6, 470 - top);
    // 窗
    const cols = Math.max(2, Math.floor(w / 34)), rows = Math.max(2, Math.floor((470 - top - 30) / 46));
    for (let r = 0; r < rows; r++) for (let k = 0; k < cols; k++) {
      const wx = x + 10 + k * (w - 20) / cols, wy = top + 22 + r * 46;
      const lit = rnd() < 0.45;
      g.fillStyle = lit ? '#ffd88a' : '#5d6b78';
      g.fillRect(wx, wy, 16, 24);
      g.fillStyle = 'rgba(255,255,255,0.35)';
      g.fillRect(wx, wy, 16, 3);
    }
  };
  let x = -20;
  while (x < W + 20) {
    const w = 70 + rnd() * 70;
    house(x, w, 230 + rnd() * 110, wallCols[Math.floor(rnd() * wallCols.length)]);
    x += w + 2;
  }
  // 遮阳篷（右三分之一）
  const awn = (ax, aw, col) => {
    for (let k = 0; k < 8; k++) {
      g.fillStyle = k % 2 ? '#f3e7d0' : col;
      g.fillRect(ax + k * aw / 8, 372, aw / 8, 30);
    }
    g.fillStyle = 'rgba(40,20,10,0.25)'; g.fillRect(ax, 402, aw, 5);
  };
  awn(700, 190, '#c9503f');
  awn(96, 150, '#1f5a59');
  // 路灯（左三分之一）
  g.fillStyle = '#2b2f36';
  g.fillRect(238, 250, 7, 220);
  g.fillRect(238, 250, 46, 6);
  g.beginPath(); g.arc(284, 262, 13, 0, Math.PI * 2); g.fillStyle = '#ffe9b0'; g.fill();
  g.beginPath(); g.arc(284, 262, 30, 0, Math.PI * 2); g.fillStyle = 'rgba(255,220,150,0.25)'; g.fill();
  // 树（右三分之一）
  g.fillStyle = '#6b4526'; g.fillRect(868, 330, 12, 140);
  for (let k = 0; k < 9; k++) {
    g.beginPath(); g.arc(850 + rnd() * 50, 290 + rnd() * 60, 26 + rnd() * 16, 0, Math.PI * 2);
    g.fillStyle = k % 2 ? '#5f8f5a' : '#4f7d4c'; g.fill();
  }
  // 人行道
  g.fillStyle = '#b9aa98'; g.fillRect(0, 470, W, H - 470);
  g.fillStyle = 'rgba(60,40,30,0.18)';
  for (let i = 0; i < 12; i++) g.fillRect(i * 90, 470, 2, H - 470);
  g.fillStyle = 'rgba(40,25,15,0.22)'; g.fillRect(0, 470, W, 6);
  // 整体压一层暖雾，模拟玻璃外的空气感
  g.fillStyle = 'rgba(255,236,200,0.07)'; g.fillRect(0, 0, W, H);

  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.flipY = false;
  t.anisotropy = 4;
  return t;
}

// 墙上海报：两张复古玩具店海报（纯画布，不依赖外部图片）
export function posterTexture(variant = 'L') {
  const W = 720, H = 432;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d');
  g.textAlign = 'center'; g.textBaseline = 'middle';
  if (variant === 'L') {
    g.fillStyle = '#efe2c8'; g.fillRect(0, 0, W, H);
    g.strokeStyle = '#c9503f'; g.lineWidth = 10; g.strokeRect(16, 16, W - 32, H - 32);
    // 大圆 + 精灵球剪影
    g.beginPath(); g.arc(200, 216, 120, 0, Math.PI * 2); g.fillStyle = '#c9503f'; g.fill();
    g.beginPath(); g.arc(200, 216, 120, Math.PI, 0); g.fillStyle = '#f6ecd8'; g.fill();
    g.fillStyle = '#1f2a36'; g.fillRect(80, 210, 240, 12);
    g.beginPath(); g.arc(200, 216, 30, 0, Math.PI * 2); g.fillStyle = '#f6ecd8'; g.fill();
    g.beginPath(); g.arc(200, 216, 30, 0, Math.PI * 2); g.lineWidth = 10; g.strokeStyle = '#1f2a36'; g.stroke();
    g.fillStyle = '#1f4a49';
    g.font = '900 78px "Arial Black", "Microsoft YaHei", sans-serif';
    g.fillText('CAPSULE', 500, 150);
    g.fillStyle = '#b3382b';
    g.font = '700 56px "Microsoft YaHei", "PingFang SC", sans-serif';
    g.fillText('扭蛋玩具', 500, 232);
    g.fillStyle = '#6b5a48';
    g.font = '600 30px "Microsoft YaHei", sans-serif';
    g.fillText('每颗都有惊喜', 500, 300);
    g.fillStyle = '#d8a548'; g.fillRect(380, 330, 240, 8);
  } else {
    g.fillStyle = '#1f4a49'; g.fillRect(0, 0, W, H);
    g.strokeStyle = '#e8d9bd'; g.lineWidth = 10; g.strokeRect(16, 16, W - 32, H - 32);
    // 放射星芒
    g.save(); g.translate(200, 216);
    for (let i = 0; i < 16; i++) {
      g.rotate(Math.PI * 2 / 16);
      g.fillStyle = i % 2 ? 'rgba(232,217,189,0.16)' : 'rgba(216,165,72,0.22)';
      g.beginPath(); g.moveTo(0, 0); g.lineTo(160, -22); g.lineTo(160, 22); g.closePath(); g.fill();
    }
    g.restore();
    g.beginPath(); g.arc(200, 216, 70, 0, Math.PI * 2); g.fillStyle = '#d8a548'; g.fill();
    g.fillStyle = '#1f4a49';
    g.font = '900 60px "Arial Black", sans-serif';
    g.fillText('GO', 200, 218);
    g.fillStyle = '#f1e4cc';
    g.font = '900 76px "Arial Black", "Microsoft YaHei", sans-serif';
    g.fillText('GACHA', 500, 150);
    g.fillStyle = '#e8b25a';
    g.font = '700 54px "Microsoft YaHei", "PingFang SC", sans-serif';
    g.fillText('幸运扭蛋', 500, 232);
    g.fillStyle = 'rgba(241,228,204,0.75)';
    g.font = '600 30px "Microsoft YaHei", sans-serif';
    g.fillText('集齐 30 张卡牌解锁图鉴', 500, 300);
    g.fillStyle = '#c9503f'; g.fillRect(380, 330, 240, 8);
  }
  // 纸面颗粒
  g.fillStyle = 'rgba(120,90,60,0.05)';
  for (let i = 0; i < 900; i++) g.fillRect((i * 7919) % W, (i * 104729) % H, 2, 2);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.flipY = false;
  t.anisotropy = 8;
  return t;
}

// 固定种子随机
export function mulberry32(a) {
  return function () {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
