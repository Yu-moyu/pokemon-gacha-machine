import * as THREE from 'three';
import { createGalaxyFrame, createGalaxySky, createStarField } from './dreamscape/sky.js';
import { createDust, createLightShaft, createFireflies, addMoonlight, createHorizonMist } from './dreamscape/atmosphere.js';
import { createWetGround } from './dreamscape/wet-ground.js';
import { loadTexture } from './assets.js';

// ============ 深空背景 ============
// 银河天球 / 星点 / 尘埃 / 地平线雾环 / 萤火虫 / 体积光柱 / 湿地面 / 月光
// 全部搬自参考成品（D:\Pokemon\web\src\dreamscape），三颗行星是我们自己的（成品没有），保留。
// 所有随时间变化的 uniform 共用一个 time 对象，每帧只改它。
//
// 尺度：成品的场景约是我们的 3.4 倍（成品机器在 y=6.15，我们在 y=1.53），
// 所以凡是成品写死的坐标、距离、半径，统一乘 S。
const S = 0.29;
// 湿地面高度：平台 SP_Deck 的底面在 y=-0.1，再低一点避免和平台共面闪烁
const GROUND_Y = -0.11;

function rnd(seed) {
  let s = seed;
  return () => ((s = (s * 16807) % 2147483647) / 2147483647);
}

// 行星贴图：条纹气态行星 / 岩石行星 / 冰行星
function planetTexture(kind, seed) {
  const W = 512, H = 256;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  const r = rnd(seed);
  if (kind === 'gas') {
    const cols = ['#c98a5a', '#e0b07a', '#a9643c', '#f0cfa0', '#8a4f2e', '#d9a36b'];
    let y = 0;
    while (y < H) {
      const h = 6 + r() * 26;
      g.fillStyle = cols[Math.floor(r() * cols.length)];
      g.fillRect(0, y, W, h + 1);
      y += h;
    }
    // 风暴斑
    for (let i = 0; i < 5; i++) {
      g.fillStyle = `rgba(255,240,215,${0.15 + r() * 0.2})`;
      g.beginPath();
      g.ellipse(r() * W, r() * H, 18 + r() * 30, 6 + r() * 10, 0, 0, Math.PI * 2);
      g.fill();
    }
  } else if (kind === 'rock') {
    g.fillStyle = '#6b5a52'; g.fillRect(0, 0, W, H);
    for (let i = 0; i < 260; i++) {
      const rad = 3 + r() * 22;
      g.fillStyle = `rgba(${40 + Math.floor(r() * 60)},${30 + Math.floor(r() * 50)},${28 + Math.floor(r() * 45)},${0.2 + r() * 0.4})`;
      g.beginPath(); g.arc(r() * W, r() * H, rad, 0, Math.PI * 2); g.fill();
    }
  } else {
    const grd = g.createLinearGradient(0, 0, 0, H);
    grd.addColorStop(0, '#bfe6ff'); grd.addColorStop(0.5, '#7fc4ee'); grd.addColorStop(1, '#4b8fd0');
    g.fillStyle = grd; g.fillRect(0, 0, W, H);
    for (let i = 0; i < 90; i++) {
      g.fillStyle = `rgba(255,255,255,${0.08 + r() * 0.18})`;
      g.beginPath(); g.ellipse(r() * W, r() * H, 20 + r() * 60, 3 + r() * 8, 0, 0, Math.PI * 2); g.fill();
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  return t;
}

export function createSpace(scene, { renderer, camera, controls } = {}) {
  const group = new THREE.Group();
  group.name = 'Space';
  scene.add(group);

  const time = { value: 0 };

  // ---- 光照方向（照搬成品 index.js:45-49）----
  // 成品不是写死的：它取「相机看向目标的水平方向」，往右偏 0.16 弧度、往上抬 0.17 弧度。
  // 这样丁达尔光和尘埃的前向散射永远跟着镜头走，镜头绕机器转时不会穿帮。
  // 注意这里用的是我们自己的相机（fov 32 / 距离 7.7），不是照抄成品的数值。
  const viewDirection = controls
    ? new THREE.Vector3().subVectors(controls.target, camera.position)
    : new THREE.Vector3(0, 0, -1);
  const flatForward = new THREE.Vector3(viewDirection.x, 0, viewDirection.z).normalize();
  const flatRight = new THREE.Vector3().crossVectors(flatForward, new THREE.Vector3(0, 1, 0)).normalize();
  const lightDirection = flatForward.clone().multiplyScalar(Math.cos(.16))
    .addScaledVector(flatRight, Math.sin(.16))
    .multiplyScalar(Math.cos(.17)).add(new THREE.Vector3(0, Math.sin(.17), 0)).normalize();
  scene.userData.dreamLightDirection = lightDirection;

  // ---- 不参与景深的对象集合 ----
  // 成品的做法（scene.js:100-116）：景深通道渲染前把集合里的对象临时隐藏、渲染后恢复。
  // 不这么做的话，半透明的体积光柱、萤火虫、雾环会被景深的深度覆盖材质当成实体写进深度，
  // 整台机器会被它们糊掉 —— M4 试光柱时踩过这个坑，当时是直接放弃了。
  const noDepth = scene.userData.dreamNoDepth || (scene.userData.dreamNoDepth = new Set());

  // ---- 银河天球（成品的 dreamscape/sky.js）----
  // 银河核心原来在 azimuthOffset 0.42（偏右），结果画面中间和右边一样亮（实测 skyM 84.4 / skyR 84.0），
  // 天空没有明暗分布 → 发平。成品的天空是「左暗 33.5 / 中亮 120 / 右 61」，对比度 3.59。
  // 0.16 太靠中间（skyR 掉到 26），0.42 太靠右（skyM 和 skyR 一样亮）。取 0.26。
  const frame = createGalaxyFrame({
    viewDirection, azimuthOffset: 0.26, elevation: 0.07, tilt: 0.62,
  });
  // 先用 1×1 黑贴图占位，银河照片到了再换，不阻塞首屏
  const black = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
  black.needsUpdate = true;
  const sky = createGalaxySky({
    texture: black,
    frame,
    // 必须用 scene.fog.color（linear rgb(.026,.048,.084)），不能用 sRGB 十六进制。
    // 原来传的是 new THREE.Color('#0a2238') = linear(.003,.016,.040)，
    // 比 shader 里的天空中间色 vec3(.015,.028,.070) 还暗 4~5 倍 → 地平线出现一条暗带。
    fogColor: scene.fog ? scene.fog.color : new THREE.Color().setRGB(.026, .048, .084),
    time,
  });
  group.add(sky);
  // 成品 sky.js 的默认值是 .8。第 1+2 档（那时还没有丁达尔光）我们压到 .55，skyM ≈ 122.8 正好等于成品。
  // 搬进丁达尔光之后它会给天空整体叠一层光（实测 skyM 冲到 171.9，成品 120.2），
  // 所以必须把基础压到 .30 再让光束加回来：实测 skyM 118.3，和成品的 120.2 基本重合。
  sky.material.uniforms.galaxyGain.value = 0.46;
  loadTexture('./assets/space/milky-way-4k.jpg').then((t) => {
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.ClampToEdgeWrapping;
    t.needsUpdate = true;
    sky.material.uniforms.skyMap.value = t;
  }).catch((e) => {
    console.warn('[space] 银河贴图加载失败，只用程序化星云', e);
  });

  noDepth.add(sky);

  // ---- 4200 颗闪烁星（沿银带更密，少数带十字星芒）----
  const stars = createStarField({ frame, time, count: 4200 });
  group.add(stars);
  noDepth.add(stars);

  // ---- 行星（我们自己的）----
  const planets = [];
  const addPlanet = (kind, radius, pos, seed, opts = {}) => {
    const tex = planetTexture(kind, seed);
    const mat = new THREE.MeshStandardMaterial({
      map: tex, roughness: 0.9, metalness: 0.0,
      // 自发光用同一张贴图：行星远在 110~130 米外，key light 根本照不到它们，
      // 纯靠 map 的话球体就是一团黑。用 emissiveMap 才能在暗角里也看清条纹和陨石坑。
      emissive: new THREE.Color(0xffffff),
      emissiveMap: tex, emissiveIntensity: opts.glowK || 0.45,
      // 必须关雾：scene.fog 的 far 只有 36，行星在 110 米外，不关雾会被 100% 雾化成纯雾色（黑窟窿）。
      fog: false,
    });
    const m = new THREE.Mesh(new THREE.SphereGeometry(radius, 48, 32), mat);
    m.position.set(pos[0], pos[1], pos[2]);
    m.rotation.z = opts.tilt || 0.2;
    m.renderOrder = -6;
    group.add(m);
    planets.push({ mesh: m, spin: opts.spin || 0.02 });
    if (opts.ring) {
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(radius * 1.35, radius * 2.1, 96, 1),
        new THREE.MeshBasicMaterial({
          color: 0xd9c6a8, side: THREE.DoubleSide, transparent: true,
          opacity: 0.18, depthWrite: false, fog: false, toneMapped: false,
        })
      );
      ring.position.copy(m.position);
      ring.rotation.x = Math.PI / 2 - 0.35;
      ring.rotation.y = 0.2;
      ring.renderOrder = -5;
      group.add(ring);
    }
    return m;
  };
  // 行星原来 r9 的带环气态行星占了画面左上角整整 1/4（左上角亮度 61.5，成品同位置 31.7），
  // 它把「深空」填成了「一颗大行星的背景」。三颗都缩小、推远、降自发光，让它们退回点缀的位置。
  addPlanet('gas', 5.0, [-52, 30, -130], 11, { ring: true, tilt: 0.35, spin: 0.012, glowK: 0.42 });
  addPlanet('ice', 3.2, [44, -6, -115], 23, { tilt: 0.1, spin: 0.02, glowK: 0.42 });
  addPlanet('rock', 2.4, [20, 26, -110], 37, { tilt: 0.6, spin: 0.03, glowK: 0.38 });

  // ---- 2600 颗浮尘：逆光时会被打亮（前向散射），给深空一点纵深 ----
  const center = new THREE.Vector2(0, 0);
  const dust = createDust({ center, time, lightDirection, count: 2600, scale: S });
  group.add(dust);
  noDepth.add(dust);

  // ---- 萤火虫（成品 atmosphere.js 的 createFireflies，我们之前漏搬）----
  // 成品是 340 颗，铺在它 3.4 倍大的场景里；我们的相机近 3.4 倍，同样的数量在屏幕上
  // 密度会高约 11 倍（满屏"雪花"），所以降到 140。
  const motes = createFireflies({ center, time, count: 140, scale: S });
  group.add(motes);
  noDepth.add(motes);

  // ---- 地平线雾环（成品 atmosphere.js 的 createHorizonMist，我们之前漏搬）----
  // 一圈半径 72*S 的开口圆柱，底部颜色和 scene.fog.color 完全相同，
  // 所以湿地面淡出的地方和它无缝衔接，天地之间没有硬边。
  const mist = createHorizonMist({ center, fogColor: scene.fog.color, time, radius: 72 * S, scale: S });
  group.add(mist);
  noDepth.add(mist);

  // ---- 湿地面（成品 dreamscape/wet-ground.js）----
  // 借 three 自带 Reflector 拿反射贴图，然后换掉材质：fbm 噪声划水洼、涟漪、石板软缝、
  // 菲涅尔、水洼清晰反射 / 潮湿石板沿屏幕垂直方向拉丝、shader 内直接画激光环。
  // ring=1 保留成品同款激光环（缩放后半径 3.57，和几何发光环 SP_GlowRing 的 3.29 贴近）。
  const ground = createWetGround({
    renderer, camera, time, center, groundY: GROUND_Y, scale: S, ring: 1,
  });
  // 整块地面输出压到 .4（成品是 1）。原因：成品的相机在 20~37 米外俯视，画面下方整片是它的湿地面；
  // 我们的相机在 7.7 米平视，平台占了下方大半，而且平行光不随距离衰减，同样的亮度会把地面照成灰蓝一片。
  // 实测 .4 时四角 39.4 / 中心 113.2（成品 28.5 / 109.7），.25 时 37.9 / 111.4。
  ground.material.userData.dsUniforms.dsGain.value = 0.4;
  group.add(ground);

  // ---- 两根体积光柱（成品 index.js）----
  // M4 试过然后放弃了：景深通道用 overrideMaterial 重画场景时会把光柱的深度写进去，
  // 整台机器被判成"离焦"而糊掉。这次有 dreamNoDepth 集合兜底（scene.js 里包装了 bokeh.render），
  // 光柱对景深通道不可见，可以安全加上。
  // 坐标按 S 缩放：成品暖光柱 from(-8,12,10) → 我们 (-2.32,3.48,2.9)；月光柱 from(-30,34,-34) → (-8.7,9.9,-9.9)。
  const heroFrom = new THREE.Vector3(-8, 12, 10).multiplyScalar(S);
  const heroTarget = new THREE.Vector3(0, 2.8, .8).multiplyScalar(S);
  const heroDir = heroTarget.clone().sub(heroFrom);
  const heroEnd = heroFrom.clone().addScaledVector(heroDir, (GROUND_Y - heroFrom.y) / heroDir.y);
  const warmShaft = createLightShaft({
    from: heroFrom.clone().addScaledVector(heroDir, -.6),
    to: heroEnd,
    radiusTop: .35 * S, radiusBottom: 7.2 * S,
    color: '#ffdcae', intensity: .078, time,
  });
  const moonShaft = createLightShaft({
    from: new THREE.Vector3(-30, 34, -34).multiplyScalar(S),
    to: new THREE.Vector3(-14 * S, GROUND_Y, -12 * S),
    radiusTop: 1.2 * S, radiusBottom: 11 * S,
    color: '#7fa8ff', intensity: .115, time,
  });
  // 第三根：从机器右后方斜着打向镜头前的一束冷白光（成品没有，我们自己加的）。
  // 它穿过球罩和管道之间，把机器的轮廓从背景里"切"出来，也让画面右半边不再是一片平的黑。
  const backFrom = new THREE.Vector3(9.5, 13.5, -15).multiplyScalar(S);
  const backTo = new THREE.Vector3(2.6 * S, GROUND_Y, 2.2 * S);
  const backDir = backTo.clone().sub(backFrom);
  const backShaft = createLightShaft({
    from: backFrom,
    to: backFrom.clone().addScaledVector(backDir, (GROUND_Y - backFrom.y) / backDir.y),
    radiusTop: .5 * S, radiusBottom: 5.4 * S,
    color: '#cfe0ff', intensity: .085, time,
  });
  group.add(warmShaft, moonShaft, backShaft);
  noDepth.add(warmShaft);
  noDepth.add(moonShaft);
  noDepth.add(backShaft);

  // ---- 月光（成品 atmosphere.js 的 addMoonlight）----
  const lights = addMoonlight(scene, S);
  // 成品自带的半球光（#2b3d7a，0.3）摘掉：我们 createLights 里已经有 0.30 的半球光，
  // 两个叠起来会把第 1+2 档调好的四角暗部重新提亮。月光和平行光池保留。
  scene.remove(lights.sky);
  // 强度也要压：成品的机器在 y=6.15、周围是暖色棋盘平台，我们的机器在 y≈1.53、平台是深蓝，
  // 同样的照度打在我们更小更亮的机身上会直接把中心冲亮（实测中心 104.5 → 164.5）。
  // 压到 .35 / 1.6 后中心 113.2，成品 109.7。
  lights.moon.intensity = 0.35;
  lights.pool.intensity = 1.6;

  return {
    group, sky, planets, stars, dust, motes, mist, ground,
    shafts: [warmShaft, moonShaft, backShaft], lights, lightDirection,
    update(dt) {
      time.value += dt;
      for (const p of planets) p.mesh.rotation.y += p.spin * dt;
    },
  };
}
