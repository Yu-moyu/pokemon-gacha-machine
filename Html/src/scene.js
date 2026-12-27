import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { loadGLTF, loadJSON } from './assets.js';
import { scenePixelRatio } from './render-budget.js';
import { createStudioEnvironment } from './studio-environment.js';
import { woodTexture, rugTexture, signTexture, fresnelGlass, makeContactShadow, streetTexture, posterTexture } from './art.js';
import { createSpace } from './space.js';
import { addDetails } from './details.js';

// 场景模式：默认「深空主场景」；地址栏加 ?shop=1 切回玩具店橱窗（机器本体完全一样）
export const MODE = new URLSearchParams(location.search).get('shop') ? 'shop' : 'space';
const SHOP = MODE === 'shop';

// 进场总览：不是机器正面，而是从右前方、略高处斜着看整个平台 —— 机器居中，
// 输送带从左后方一路伸进来，地面上的道具和精灵都在画面里（和成品进场画面同一个思路）。
// 方位角 0.42 rad、俯角约 23°、距离 10.3，都在 OrbitControls 的限制内（±0.72 / 4.2~12.5 / 0.55~1.55）。
// 俯角压到约 11°（原来 23°）：再高就只剩地面、看不到银河和光柱了，画面会发平。
// 方位角 0.40 rad、距离 10.6，都在 OrbitControls 的限制内（±0.72 / 4.2~12.5 / 0.55~1.55）。
export const VIEW_MAIN = { pos: new THREE.Vector3(4.05, 3.46, 9.59), target: new THREE.Vector3(0, 1.45, 0), fov: 32 };
// 进场动画的起点：更远更偏，1.8 秒滑到 VIEW_MAIN
export const VIEW_INTRO = { pos: new THREE.Vector3(7.8, 5.6, 10.6), target: VIEW_MAIN.target.clone(), fov: 32 };
// 扭蛋时的面板特写：三屏 + 把手 + 出货口
export const VIEW_PANEL = { pos: new THREE.Vector3(0, 1.05, 3.35), target: new THREE.Vector3(0, 0.72, 0.45), fov: 32 };

// ---------- 渲染器 ----------
export function createRenderer(container) {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  // 像素比必须走 render-budget 的两道闸（最多 1.5 + 总像素封顶 368 万）。
  // 原来是 Math.min(devicePixelRatio, 2) 没有封顶，超宽屏 + 系统缩放时画布会冲到 500~1255 万像素，
  // 显存不够 → 渲染目标分配失败 → 画面中央大块纯黑、边缘阶梯状锯齿。
  renderer.setPixelRatio(scenePixelRatio(innerWidth, innerHeight, window.devicePixelRatio));
  renderer.setSize(innerWidth, innerHeight);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = SHOP ? 0.85 : 1.05;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  // 球罩是 transmission 材质：three 每帧要额外把整个不透明场景再渲染一遍到 transmission 缓冲。
  // 这个缓冲本来就是糊的，半分辨率肉眼几乎看不出差别，开球特写时能省下一大块。
  renderer.transmissionResolutionScale = 0.5;
  container.appendChild(renderer.domElement);
  return renderer;
}

// ---------- 场景与环境光 ----------
// 深空的「地平线色」：linear 空间的 rgb(.026, .048, .084)。
// 这个值同时是 ① scene.background ② scene.fog 的颜色 ③ 银河天球 shader 的 horizonColor。
// 三者必须完全一致，否则远地面和天空之间会出现一条硬边。
// 数值抄自成品 dreamscape/index.js:35；成品的场景尺度约是我们的 3.4 倍（机器在 y=6.15，我们在 y=1.53），
// 所以雾的 near/far 从 20/125 缩到 6/36。
export const HORIZON = new THREE.Color().setRGB(.026, .048, .084);

export function createScene(renderer) {
  const scene = new THREE.Scene();
  if (SHOP) {
    scene.background = new THREE.Color(0xe6d4b6);
  } else {
    scene.background = HORIZON.clone();
    scene.fog = new THREE.Fog(HORIZON, 6, 36);
  }
  // 环境反射：深空用夜空天球 + 三块柔光板（成品 studio-environment.js），玩具店用暖色影棚。
  // 强度从 0.38 提到 1.0：RoomEnvironment 是一间均匀亮的大白屋，0.38 只是把它的灰白压暗；
  // 换成影棚后暗部本来就很黑，强度给足才能让黄铜和球罩上出现清晰的高光带。
  scene.environment = createStudioEnvironment(renderer, { hero: !SHOP });
  scene.environmentIntensity = SHOP ? 0.45 : 1.0;
  return scene;
}

// ---------- 相机 ----------
export function createCamera() {
  const camera = new THREE.PerspectiveCamera(VIEW_MAIN.fov, innerWidth / innerHeight, 0.1, 400);
  camera.position.copy(VIEW_MAIN.pos);
  const state = { target: VIEW_MAIN.target.clone() };
  camera.lookAt(state.target);
  return { camera, state };
}

// ---------- 灯光 ----------
export function createLights(scene) {
  if (SHOP) {
    scene.add(new THREE.HemisphereLight(0xfff0dc, 0x8a6c52, 0.30));
    const key = new THREE.DirectionalLight(0xffe6c4, 2.1);
    key.position.set(-3.4, 5.4, 4.6);
    key.target.position.set(0, 1.2, 0);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.camera.left = -5.5; key.shadow.camera.right = 5.5;
    key.shadow.camera.top = 5.5; key.shadow.camera.bottom = -5.5;
    key.shadow.camera.near = 1; key.shadow.camera.far = 20;
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = 0.02;
    key.shadow.radius = 3;
    scene.add(key, key.target);
    const fill = new THREE.DirectionalLight(0xd6e4ff, 0.28);
    fill.position.set(3.6, 2.4, 3.6);
    scene.add(fill);
    const rim = new THREE.DirectionalLight(0xffd6a0, 1.0);
    rim.position.set(2.4, 3.8, -3.4);
    scene.add(rim);
    return { key, fill, rim };
  }

  // 深空：暖色主光打亮机器，冷色轮廓光把球罩和招牌从背景里勾出来
  scene.add(new THREE.HemisphereLight(0x9fc4ff, 0x141020, 0.30));
  const key = new THREE.DirectionalLight(0xfff0dc, 1.75);
  key.position.set(-3.8, 5.8, 5.4);
  key.target.position.set(0, 1.4, 0);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.camera.left = -5.5; key.shadow.camera.right = 5.5;
  key.shadow.camera.top = 5.5; key.shadow.camera.bottom = -5.5;
  key.shadow.camera.near = 1; key.shadow.camera.far = 22;
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.02;
  key.shadow.radius = 3;
  scene.add(key, key.target);

  const rim = new THREE.DirectionalLight(0x6fb6ff, 1.6);
  rim.position.set(3.6, 4.4, -4.4);
  scene.add(rim);

  const fill = new THREE.DirectionalLight(0xbcd0ff, 0.34);
  fill.position.set(3.8, 2.2, 3.8);
  scene.add(fill);

  // 平台发光环在机器脚下投一点冷光
  const ring = new THREE.PointLight(0x58c8ff, 5.5, 9, 2);
  ring.position.set(0, 0.4, 2.7);
  scene.add(ring);
  return { key, fill, rim, ring };
}

// ---------- 后处理（景深由 main 插在泛光和输出之间）----------
export function createComposer(renderer, scene, camera) {
  // 画布的 antialias 只覆盖默认帧缓冲，不覆盖离屏后处理目标——所以泛光之后边缘会有锯齿。
  // 给 composer 一个 4× MSAA 的渲染目标（参考成品同样做法）；窗口太窄或显卡不支持时退回 0。
  const samples = innerWidth >= 800 ? Math.min(4, renderer.capabilities.maxSamples || 0) : 0;
  const rt = new THREE.WebGLRenderTarget(innerWidth, innerHeight, {
    type: THREE.HalfFloatType,
    samples,
  });
  const composer = new EffectComposer(renderer, rt);
  composer.setSize(innerWidth, innerHeight);   // 让 composer 按 CSS 尺寸 × 像素比记账
  composer.addPass(new RenderPass(scene, camera));
  // 泛光参数抄自成品 installDreamscape:84-86（threshold / strength / radius）。
  // 原来我们是 0.46 / 0.7 / 0.92 —— strength 偏高会把发光环的蓝光散到整个画面，把背景染灰。
  const bloom = SHOP
    ? new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.30, 0.6, 1.2)
    : new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.36, 0.62, 0.92);
  if (!SHOP) {
    // 成品 installDreamscape:87-88：bloom 的 5 个 mip 层从暖白渐变到紫蓝，
    // 外圈辉光是紫蓝色的（"violet-blue large-scale halation"）。不设的话默认全白，辉光会把画面染白。
    const tints = [[1.0, .96, .9], [1.0, .92, .92], [.88, .86, 1.05], [.72, .78, 1.15], [.66, .62, 1.2]];
    bloom.bloomTintColors.forEach((tint, i) => tint.set(...tints[i]));
  }
  composer.addPass(bloom);
  composer.addPass(new OutputPass());
  return { composer, bloom };
}

// ---------- 载入场景并修正材质 ----------
export async function loadWorld(scene, ctx, onProgress) {
  const glb = SHOP ? './assets/scene/shop_v2.glb' : './assets/scene/shop_v3.glb';
  const anc = SHOP ? './assets/scene/anchors_shop.json' : './assets/scene/anchors.json';
  const [gltf, A] = await Promise.all([
    loadGLTF(glb, onProgress),
    loadJSON(anc),
  ]);
  const world = gltf.scene;
  scene.add(world);
  world.updateMatrixWorld(true);

  let space = null;
  // ctx = { renderer, camera, controls }：湿地面要渲染器（拿反射贴图）和相机，
  // 光照方向要 controls.target（成品 index.js 的算法，见 space.js）
  if (!SHOP) space = createSpace(scene, ctx);

  // 玻璃球罩：必须用 transmission，否则看不见里面的球
  const dome = world.getObjectByName('GM_Dome');
  dome.material = new THREE.MeshPhysicalMaterial({
    color: 0xf6fbff, roughness: 0.04, metalness: 0,
    transmission: 0.96, ior: 1.45, thickness: 0.006, transparent: true,
    envMapIntensity: SHOP ? 1.4 : 1.9,
  });
  dome.castShadow = false;
  dome.renderOrder = 3;
  // 外面再套一层菲涅尔外壳，边缘才有玻璃的轮廓感
  const shell = new THREE.Mesh(dome.geometry, fresnelGlass(SHOP ? 0xeaf6ff : 0xcfeaff, '0.0', SHOP ? '0.62' : '0.78'));
  shell.position.copy(dome.position);
  shell.scale.setScalar(1.003);
  shell.renderOrder = 3;
  scene.add(shell);

  const tube = world.getObjectByName('TP_GlassTube');
  tube.material = fresnelGlass(0xd4ecff, '0.15', '0.96');
  tube.renderOrder = 4;
  tube.castShadow = false;

  const door = world.getObjectByName('GM_OutletDoor');
  door.material = fresnelGlass(0xe8f4ff, '0.05', '0.80');
  door.renderOrder = 4;
  door.castShadow = false;

  // 招牌
  const signFace = world.getObjectByName('GM_SignFace');
  if (signFace) signFace.material = new THREE.MeshStandardMaterial({ map: signTexture(), roughness: 0.4 });

  // ---- 深空材质校正（让平台和发光环融进夜空，不再和天空抢亮度）----
  // 实测（_verify/isolate.js）：关掉 world 后左下角亮度从 79.5 掉到 18.4，
  // 关掉 bloom 后从 79.5 掉到 43.8 —— 也就是说画面下方两角的亮度几乎全是
  // 「发光环本体 + 它的 bloom 散射」贡献的。成品同一位置只有 13~16（几乎纯黑）。
  //
  // 关键：外环（SP_GlowRing，半径 3.29）和内环（SP_GlowRing2，半径 2.07）必须分开调。
  // 扫描 24 组（_verify/tune3.js）证明内环几乎不影响四角（1.6 ↔ 2.2 差异 < 1），
  // 因为它整个落在画面中间；而外环每降 0.4，左下角就暗 6 个单位。
  // 所以：外环压到 0.6（保四角），内环留在 2.2（保中心亮度）。
  if (!SHOP) {
    const glow1 = world.getObjectByName('SP_GlowRing');
    if (glow1) glow1.material.emissiveIntensity = 0.6;
    const glow2 = world.getObjectByName('SP_GlowRing2');
    if (glow2) glow2.material.emissiveIntensity = 2.2;
  }

  // 阴影开关 + 贴图各向异性
  const noShadow = /^(EN_Sconce|EN_Item|EN_ShelfBrk|EN_Poster|EN_Street|EN_WinGlass|EN_Lamp|GM_Rivet|GM_Bulb|GM_Led|GM_Indicator|GM_Grille)|^MX_.*_n$|^SP_TrackLamp/;
  world.traverse(o => {
    if (!o.isMesh) return;
    o.receiveShadow = true;
    if (o.material && o.material.map) o.material.map.anisotropy = 8;
    o.castShadow = !noShadow.test(o.name) && !/Glass|Dome|Bulb|Led|Indicator|ScreenFace|GlowRing/.test(o.name);
    // Blender 的 Principled 各向异性导出后 three 算不出切线会出 NaN，统一归零
    if (o.material && o.material.anisotropy) { o.material.anisotropy = 0; o.material.needsUpdate = true; }
  });

  // 玩具店外壳相关的节点（深空版里不存在，全部要判空）
  const floor = world.getObjectByName('EN_Floor');
  if (floor) {
    const wood = woodTexture();
    wood.repeat.set(6, 4);
    floor.material = new THREE.MeshStandardMaterial({ map: wood, roughness: 0.42, metalness: 0.0 });
  }
  const rug = world.getObjectByName('EN_Rug');
  if (rug) rug.material = new THREE.MeshStandardMaterial({ map: rugTexture(), roughness: 0.95 });
  const win = world.getObjectByName('EN_WinGlass');
  if (win) { win.material = fresnelGlass(0xeaf6ff, '0.0', '0.22'); win.renderOrder = 4; win.castShadow = false; }
  const street = world.getObjectByName('EN_Street');
  if (street) street.material = new THREE.MeshBasicMaterial({ map: streetTexture(), toneMapped: true });
  for (const tag of ['L', 'R']) {
    const po = world.getObjectByName('EN_Poster_' + tag);
    if (po) po.material = new THREE.MeshStandardMaterial({ map: posterTexture(tag), roughness: 0.75 });
  }

  // 吊灯的暖光（深空版没有 A.lamps）
  for (const lp of (A.lamps || [])) {
    const pl = new THREE.PointLight(0xffb469, 4.2, 8, 2);
    pl.position.set(lp[0], lp[1], lp[2]);
    scene.add(pl);
  }

  const ao = makeContactShadow(SHOP ? 2.3 : 2.7, SHOP ? 2.0 : 2.4);
  ao.position.set(0, 0.008, 0.06);
  scene.add(ao);

  // 成品独有的细节部件：三块发光屏幕、三个按钮、投币口、摇杆、侧面手摇柄。
  // 单独加载成新文件，不动 shop_v3.glb（备份目录没有 git，改坏了没法回退）。
  const details = await addDetails(scene, world);

  return { world, A, dome, tube, door, space, details };
}
