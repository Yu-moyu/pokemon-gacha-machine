import * as THREE from 'three';
import { cardDataOf, TYPE_COLOR } from './carddata.js';

const CW = 512, CH = 716;

// 模型挂点（卡面坐标系）：画窗中心在卡面中心上方 0.46，模型浮在卡面前 0.35。
// cardview.js 摆模型时要按这个位置把顶点换算回卡面，所以单独导出来，别两边各写一份。
export const HOLDER_POS = new THREE.Vector3(0, 0.46, 0.35);

// 暖调复古配色：奶油纸 + 珊瑚红 + 黄铜金 + 墨绿
const BASE_C = {
  paper: '#f4e7ce',
  body: '#fbf4e4',
  coral: '#c9453a',
  coralDeep: '#a93429',
  teal: '#173f3f',
  tealDeep: '#0f2f2e',
  gold1: '#f0c466',
  gold2: '#c98a2b',
  brown: '#6b5137',
  tan: 'rgba(23,63,63,0.08)',
};

// 闪光卡：淡紫 + 冷白，金框换成淡金到淡紫的渐变（对照成品 holo-card.css 的 .is-shiny）
const SHINY_C = {
  ...BASE_C,
  paper: '#e6defc',
  body: '#fbf9ff',
  coral: '#7a4fd6',
  teal: '#1b3154',
  gold1: '#fff6c4',
  gold2: '#c9a6ff',
  brown: '#4d4668',
  tan: 'rgba(27,49,84,0.08)',
};

function rr(ctx, x, y, w, h, r) {          // 圆角矩形路径
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function star4(ctx, cx, cy, r, color) {     // 四角星闪光
  ctx.save();
  ctx.translate(cx, cy);
  ctx.fillStyle = color;
  ctx.shadowColor = color;
  ctx.shadowBlur = r * 0.8;
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const rad = i % 2 === 0 ? r : r * 0.28;
    ctx.lineTo(Math.cos(a) * rad, Math.sin(a) * rad);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function goldGrad(g, x0, y0, x1, y1, pal = BASE_C) {
  const grd = g.createLinearGradient(x0, y0, x1, y1);
  grd.addColorStop(0.0, pal.gold1);
  grd.addColorStop(0.5, pal.gold2);
  grd.addColorStop(1.0, pal.gold1);
  return grd;
}

function hexToRgb(h) {
  const s = h.replace('#', '');
  return [parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16)];
}

// 把属性色压暗一点当底色
function darken(hex, k) {
  const [r, g, b] = hexToRgb(hex);
  return `rgb(${Math.round(r * k)},${Math.round(g * k)},${Math.round(b * k)})`;
}

/**
 * 卡面：整张 2D canvas 画出来，再当贴图
 * @param {object} info { id, dex, nameZh, nameEn }
 */
export function makeCardFaceTexture(info) {
  const cv = document.createElement('canvas');
  cv.width = CW; cv.height = CH;
  const g = cv.getContext('2d');
  const shiny = /-shiny$/.test(info.id || '');
  const C = shiny ? SHINY_C : BASE_C;
  const dexStr = String(info.dex).padStart(3, '0');
  const D = cardDataOf(info.id, info.dex);
  const tc = TYPE_COLOR[D.type] || '#a8a878';
  const [tr, tg, tb] = hexToRgb(tc);
  const FONT = '"Microsoft YaHei", "PingFang SC", sans-serif';

  // ---- 1. 纸底 + 珊瑚红细描边 ----
  rr(g, 0, 0, CW, CH, 34); g.fillStyle = C.paper; g.fill();
  rr(g, 5, 5, CW - 10, CH - 10, 30);
  g.strokeStyle = C.coral; g.lineWidth = 3; g.stroke();

  // ---- 2. 黄铜金框 ----
  rr(g, 14, 14, CW - 28, CH - 28, 24); g.fillStyle = goldGrad(g, 0, 0, CW, CH, C); g.fill();

  // ---- 3. 卡身（奶油白）----
  rr(g, 30, 30, CW - 60, CH - 60, 16); g.fillStyle = C.body; g.fill();

  // ---- 4. 顶栏：图鉴号 + 英文名 + HP ----
  rr(g, 42, 46, 74, 36, 8); g.fillStyle = C.coral; g.fill();
  g.fillStyle = '#fff8ec'; g.font = 'bold 19px ' + FONT;
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText('No.' + dexStr, 79, 65);

  g.textAlign = 'left';
  g.font = 'bold 30px ' + FONT;
  g.fillStyle = C.teal;
  g.fillText(info.nameEn, 126, 65);
  if (shiny) {                                   // 名字后面挂一个闪光标
    const nw = g.measureText(info.nameEn).width;
    star4(g, 126 + nw + 18, 63, 11, '#ffd76a');
    g.font = 'bold 15px ' + FONT; g.fillStyle = C.coral;
    g.fillText('闪光', 126 + nw + 32, 66);
  }

  g.textAlign = 'right';
  g.font = 'bold 32px ' + FONT; g.fillStyle = C.teal;
  const hpText = String(D.hp);
  const hpW = g.measureText(hpText).width;
  g.fillText(hpText, 436, 65);
  // HP 标签跟着数字走：三位数（100 / 120）会把固定在 x=386 的标签压住
  g.font = '18px ' + FONT; g.fillStyle = C.brown;
  g.fillText('HP', 436 - hpW - 6, 67);
  g.beginPath(); g.arc(454, 64, 12, 0, Math.PI * 2); g.fillStyle = tc; g.fill();
  g.lineWidth = 2; g.strokeStyle = 'rgba(255,255,255,0.85)'; g.stroke();

  // ---- 5. 画窗（留给 3D 宝可梦）：属性色底 + 属性色光晕 ----
  const ax = 42, ay = 104, aw = 428, ah = 320;
  rr(g, ax, ay, aw, ah, 6);
  g.fillStyle = darken(tc, 0.22); g.fill();
  g.save(); rr(g, ax, ay, aw, ah, 6); g.clip();
  const glow = g.createRadialGradient(
    ax + aw / 2, ay + ah * 0.62, 10,
    ax + aw / 2, ay + ah * 0.62, aw * 0.62);
  glow.addColorStop(0, `rgba(${tr},${tg},${tb},0.62)`);
  glow.addColorStop(0.55, `rgba(${Math.round(tr * 0.6)},${Math.round(tg * 0.6)},${Math.round(tb * 0.6)},0.28)`);
  glow.addColorStop(1, `rgba(${tr},${tg},${tb},0)`);
  g.fillStyle = glow; g.fillRect(ax, ay, aw, ah);
  // 星点（固定随机种子，保证每次画出来一样）
  let seed = info.dex * 9301 + 49297;
  const rnd = () => ((seed = (seed * 9301 + 49297) % 233280) / 233280);
  g.fillStyle = 'rgba(255,244,220,0.82)';
  for (let i = 0; i < 46; i++) {
    const r = 0.6 + rnd() * 1.4;
    g.beginPath(); g.arc(ax + rnd() * aw, ay + rnd() * ah, r, 0, Math.PI * 2); g.fill();
  }
  g.restore();
  rr(g, ax, ay, aw, ah, 6);
  g.strokeStyle = shiny ? '#fff4b5' : C.gold2; g.lineWidth = 3;
  if (shiny) { g.shadowColor = '#c9a6ff'; g.shadowBlur = 14; }
  g.stroke();
  g.shadowBlur = 0;
  // 左上角：属性标签 + CAPSULE 标签
  rr(g, ax + 10, ay + 10, 58, 24, 12); g.fillStyle = tc; g.fill();
  g.fillStyle = '#fffdf6'; g.font = 'bold 14px ' + FONT;
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(D.type, ax + 39, ay + 23);
  rr(g, ax + 74, ay + 10, 138, 24, 4); g.fillStyle = 'rgba(12,20,28,0.78)'; g.fill();
  g.fillStyle = '#f0dcb4'; g.font = '13px Consolas, monospace';
  g.textAlign = 'left';
  g.fillText('CAPSULE / ' + dexStr, ax + 82, ay + 23);
  // 右上角：稀有度星
  for (let i = 0; i < 3; i++) {
    g.beginPath(); g.arc(ax + aw - 22 - i * 18, ay + 22, 6, 0, Math.PI * 2);
    g.fillStyle = i < D.rare ? '#ffd76a' : 'rgba(255,255,255,0.18)';
    g.fill();
  }
  star4(g, ax + aw - 30, ay + ah - 30, 13, '#fff0c8');

  // ---- 6. 招式行：能量点（属性色）+ 招式名 + 威力 ----
  for (let i = 0; i < 2; i++) {
    g.beginPath(); g.arc(58 + i * 32, 470, 13, 0, Math.PI * 2);
    g.fillStyle = tc; g.fill();
    g.beginPath(); g.arc(58 + i * 32, 470, 6, 0, Math.PI * 2);
    g.fillStyle = C.body; g.fill();
  }
  g.textAlign = 'left'; g.textBaseline = 'middle';
  g.font = 'bold 30px ' + FONT; g.fillStyle = C.teal;
  g.fillText(D.move, 116, 470);
  g.textAlign = 'right'; g.font = 'bold 30px ' + FONT; g.fillStyle = C.coral;
  g.fillText(String(D.dmg), 458, 470);

  // ---- 7. 说明文字 + 撤退费用 ----
  g.textAlign = 'left';
  g.font = '15px ' + FONT; g.fillStyle = C.brown;
  g.fillText(D.desc, 42, 518, 330);          // 超长就压缩，别压到右边的撤退费用
  g.textAlign = 'right';
  g.font = '13px ' + FONT; g.fillStyle = C.brown;
  g.fillText('撤退', 424, 518);
  for (let i = 0; i < D.retreat; i++) {
    g.beginPath(); g.arc(436 + i * 13 - (D.retreat - 1) * 0, 518, 5, 0, Math.PI * 2);
    g.fillStyle = tc; g.fill();
  }

  // ---- 8. 弱点 / 抵抗 两个胶囊 ----
  const pill = (x, w, label, right, accent) => {
    rr(g, x, 544, w, 48, 12);
    g.fillStyle = C.tan; g.fill();
    g.strokeStyle = 'rgba(23,63,63,0.22)'; g.lineWidth = 1; g.stroke();
    g.font = '15px ' + FONT; g.fillStyle = C.brown;
    g.textAlign = 'left'; g.textBaseline = 'middle';
    g.fillText(label, x + 14, 568);
    // 右侧：属性色小圆点 + 文字
    g.font = 'bold 15px ' + FONT; g.fillStyle = C.teal;
    g.textAlign = 'right';
    g.fillText(right, x + w - 14, 568);
    if (accent) {
      g.beginPath(); g.arc(x + w - 14 - g.measureText(right).width - 12, 568, 6, 0, Math.PI * 2);
      g.fillStyle = accent; g.fill();
    }
  };
  const wc = TYPE_COLOR[D.weak[0]];
  const rc = TYPE_COLOR[D.resist[0]];
  pill(42, 208, '弱点', D.weak[0] + ' ' + D.weak[1], wc);
  pill(262, 208, '抵抗', D.resist[0] + ' ' + D.resist[1], rc);

  // ---- 9. RULE 金色横条 ----
  rr(g, 42, 606, 428, 38, 6); g.fillStyle = goldGrad(g, 42, 0, 470, 0, C); g.fill();
  rr(g, 48, 611, 78, 28, 4); g.fillStyle = C.teal; g.fill();
  g.fillStyle = '#fff8ec'; g.font = 'bold 15px ' + FONT;
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText('RULE', 87, 625);
  g.textAlign = 'left'; g.font = '14px ' + FONT;
  g.fillStyle = '#3d2408';
  g.fillText('集齐 30 张卡牌即可解锁全部图鉴。', 138, 625);

  // ---- 10. 页脚 ----
  g.font = '13px Consolas, monospace'; g.fillStyle = C.brown;
  g.textAlign = 'left';  g.fillText(dexStr + ' / COLLECTION', 44, 668);
  g.textAlign = 'right'; g.fillText('CAPSULE · TYPE SERIES', 468, 668);

  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.userData = { canvas: cv };          // 卡牌墙要用这张 canvas
  return tex;
}

// 卡背（收纳时翻过去的那面）
export function makeCardBackTexture() {
  const cv = document.createElement('canvas');
  cv.width = CW; cv.height = CH;
  const g = cv.getContext('2d');
  rr(g, 0, 0, CW, CH, 34); g.fillStyle = BASE_C.paper; g.fill();
  rr(g, 5, 5, CW - 10, CH - 10, 30);
  g.strokeStyle = BASE_C.coral; g.lineWidth = 3; g.stroke();
  rr(g, 14, 14, CW - 28, CH - 28, 24); g.fillStyle = goldGrad(g, 0, 0, CW, CH); g.fill();
  rr(g, 30, 30, CW - 60, CH - 60, 16); g.fillStyle = BASE_C.teal; g.fill();
  rr(g, 40, 40, CW - 80, CH - 80, 12);
  g.strokeStyle = 'rgba(240,196,102,0.55)'; g.lineWidth = 2; g.stroke();
  // 精灵球
  const cx = CW / 2, cy = CH / 2 - 20, R = 118;
  g.beginPath(); g.arc(cx, cy, R, 0, Math.PI * 2); g.fillStyle = '#f6efe0'; g.fill();
  g.beginPath(); g.arc(cx, cy, R, Math.PI, Math.PI * 2); g.fillStyle = BASE_C.coral; g.fill();
  g.beginPath(); g.moveTo(cx - R, cy); g.lineTo(cx + R, cy);
  g.strokeStyle = '#2a211c'; g.lineWidth = 16; g.stroke();
  g.beginPath(); g.arc(cx, cy, 42, 0, Math.PI * 2); g.fillStyle = '#2a211c'; g.fill();
  g.beginPath(); g.arc(cx, cy, 30, 0, Math.PI * 2); g.fillStyle = '#f6efe0'; g.fill();
  g.beginPath(); g.arc(cx, cy, 14, 0, Math.PI * 2); g.fillStyle = '#e8dcc4'; g.fill();
  g.fillStyle = '#f6efe0';
  g.font = 'bold 26px "Microsoft YaHei", sans-serif';
  g.textAlign = 'center';
  g.fillText('POKÉMON CARD', cx, CH - 150);
  g.fillStyle = 'rgba(246,239,224,0.6)';
  g.font = '15px Consolas, monospace';
  g.fillText('CAPSULE · TYPE SERIES', cx, CH - 110);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

// 卡牌 3D 结构：卡体 + 卡面 + 全息箔 + 宝可梦
export function buildCard(info, pokemon, backTex) {
  const card = new THREE.Group();
  const w = 2.5, h = 3.5, r = 0.17;

  // --- 1. 卡体：圆角厚片（奶油纸色）---
  const s = new THREE.Shape();
  s.moveTo(-w / 2 + r, -h / 2);
  s.lineTo(w / 2 - r, -h / 2);  s.absarc(w / 2 - r, -h / 2 + r, r, -Math.PI / 2, 0, false);
  s.lineTo(w / 2, h / 2 - r);   s.absarc(w / 2 - r, h / 2 - r, r, 0, Math.PI / 2, false);
  s.lineTo(-w / 2 + r, h / 2);  s.absarc(-w / 2 + r, h / 2 - r, r, Math.PI / 2, Math.PI, false);
  s.lineTo(-w / 2, -h / 2 + r); s.absarc(-w / 2 + r, -h / 2 + r, r, Math.PI, Math.PI * 1.5, false);
  const body = new THREE.Mesh(
    new THREE.ExtrudeGeometry(s, {
      depth: 0.04, bevelEnabled: true,
      bevelSize: 0.015, bevelThickness: 0.015, bevelSegments: 2, curveSegments: 8,
    }),
    new THREE.MeshStandardMaterial({ color: 0xe9d7b8, roughness: 0.55, metalness: 0.05 })
  );
  body.position.z = -0.055;
  card.add(body);

  // --- 2. 卡面 ---
  const faceTex = makeCardFaceTexture(info);
  const face = new THREE.Mesh(
    new THREE.PlaneGeometry(w, h),
    new THREE.MeshBasicMaterial({ map: faceTex, transparent: true, toneMapped: false })
  );
  face.position.z = 0.005;
  card.add(face);
  face.name = 'CardFace';

  // 背面（收纳时翻过去看得到）
  if (backTex) {
    const back = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({ map: backTex, transparent: true, toneMapped: false })
    );
    back.position.z = -0.062;
    back.rotation.y = Math.PI;
    card.add(back);
  }

  // --- 3. 全息箔：金框一圈彩虹 + 画窗里的斜向流光 + 倾斜时才出现的闪点 + 指针高光 ---
  const holo = new THREE.Mesh(
    new THREE.PlaneGeometry(w, h),
    new THREE.ShaderMaterial({
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
      uniforms: {
        uTilt: { value: 0 },
        uPointer: { value: new THREE.Vector2(0.5, 0.5) },
        uTime: { value: 0 },
      },
      vertexShader: `
        varying vec2 vUv;
        void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `
        uniform float uTilt; uniform vec2 uPointer; uniform float uTime; varying vec2 vUv;
        float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        void main(){
          vec2 d = min(vUv, 1.0 - vUv);
          float edge = min(d.x * 2.5, d.y * 3.5);        // 到最近一条边的距离（世界单位）
          float frame = smoothstep(0.05, 0.075, edge) * (1.0 - smoothstep(0.15, 0.175, edge));
          float t = vUv.x * 2.2 + vUv.y * 1.6 + uTilt * 1.8;
          vec3 rainbow = 0.5 + 0.5 * cos(6.2831 * (t + vec3(0.0, 0.33, 0.67)));
          float tiltAmt = smoothstep(0.03, 0.45, abs(uTilt));
          float inten = 0.38 + 0.62 * tiltAmt;           // 正面淡、倾斜才亮

          // 画窗区域（和 card.js 里画的画窗对齐）
          float inArt = step(0.082, vUv.x) * step(vUv.x, 0.918) * step(0.408, vUv.y) * step(vUv.y, 0.855);
          // 斜向流光：随倾斜移动的两条亮带
          float band = sin((vUv.x * 1.4 + vUv.y * 2.2) * 6.2831 * 1.5 + uTilt * 9.0 + uTime * 0.6);
          float sheen = smoothstep(0.72, 1.0, band) * (0.25 + 0.75 * tiltAmt);
          // 闪点：倾斜时随机闪烁的小亮点
          vec2 cell = floor(vUv * vec2(46.0, 64.0));
          float tw = hash(cell);
          float spark = step(0.986, tw) * (0.5 + 0.5 * sin(uTime * 5.0 + tw * 40.0)) * tiltAmt;
          vec3 foil = rainbow * sheen * 0.30 + vec3(spark) * 0.85;

          float glare = smoothstep(0.26, 0.0, distance(vUv, uPointer));
          vec3 col = rainbow * frame * inten * 0.9 + foil * inArt + vec3(glare) * 0.22;
          gl_FragColor = vec4(col, 1.0);
        }`,
    })
  );
  holo.position.z = 0.02;
  card.add(holo);

  // --- 4. 宝可梦（浮在卡面前 0.35）---
  const holder = new THREE.Group();
  holder.position.copy(HOLDER_POS);       // 画窗中心在卡面中心上方 0.46
  holder.add(pokemon.model);
  card.add(holder);

  card.userData = { holo, holder, faceTex, pokemon, face };
  return card;
}
