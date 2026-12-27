import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { BokehPass } from 'three/addons/postprocessing/BokehPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { loadGLTF, loadJSON, loadTexture } from './assets.js';
import { makeBallInstances } from './util.js';
import { woodTexture, rugTexture, signTexture, badgeTexture, fresnelGlass, makeContactShadow, settlePile, streetTexture, posterTexture } from './art.js';

// 场景美术预览：只有静态摆位，没有交互。正式页面是 index.html。
const errBox = document.getElementById('err');
function fail(e) {
  console.error(e);
  errBox.style.display = 'block';
  errBox.textContent += (e && e.stack ? e.stack : e) + '\n';
}
addEventListener('error', ev => fail(ev.error || ev.message));
addEventListener('unhandledrejection', ev => fail(ev.reason));

const q = new URLSearchParams(location.search);
const GLB = q.get('glb') || './assets/scene/shop_v2.glb';
const ANCH = q.get('anch') || './assets/scene/anchors.json';
const num = (k, d) => (q.has(k) ? Number(q.get(k)) : d);

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = num('exp', 0.85);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
document.getElementById('stage').appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xe6d4b6);
{
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = num('env', 0.45);
  pmrem.dispose();
}

const camera = new THREE.PerspectiveCamera(num('fov', 32), innerWidth / innerHeight, 0.1, 60);
const camState = { target: new THREE.Vector3(0, num('ty', 1.22), 0) };
camera.position.set(num('cx', 0), num('cy', 1.72), num('cz', 6.1));
camera.lookAt(camState.target);

scene.add(new THREE.HemisphereLight(0xfff0dc, 0x8a6c52, num('hemi', 0.30)));
const key = new THREE.DirectionalLight(0xffe6c4, num('key', 2.1));
key.position.set(-3.4, 5.4, 4.6);
key.target.position.set(0, 1.2, 0);
key.castShadow = true;
key.shadow.mapSize.set(2048, 2048);
key.shadow.camera.left = -4.5; key.shadow.camera.right = 4.5;
key.shadow.camera.top = 4.5; key.shadow.camera.bottom = -4.5;
key.shadow.camera.near = 1; key.shadow.camera.far = 18;
key.shadow.bias = -0.0004;
key.shadow.normalBias = 0.02;
key.shadow.radius = 3;
scene.add(key, key.target);
const fill = new THREE.DirectionalLight(0xd6e4ff, num('fill', 0.28));
fill.position.set(3.6, 2.4, 3.6);
scene.add(fill);
const rim = new THREE.DirectionalLight(0xffd6a0, num('rim', 1.0));
rim.position.set(2.4, 3.8, -3.4);
scene.add(rim);


(async () => {
  const [gltf, A, lo, pats] = await Promise.all([
    loadGLTF(GLB),
    loadJSON(ANCH),
    loadGLTF('./assets/ball/pokeball_lo.glb'),
    Promise.all(['slowpoke', 'gengar', 'pika'].map(n => loadTexture('./assets/patterns/' + n + '.png'))),
  ]);
  const world = gltf.scene;
  scene.add(world);
  // 吊灯的暖光（位置来自 anchors.lamps）
  for (const lp of (A.lamps || [])) {
    const pl = new THREE.PointLight(0xffb469, num('sconce', 4.2), 8, 2);
    pl.position.set(lp[0], lp[1], lp[2]);
    scene.add(pl);
  }
  world.updateMatrixWorld(true);

  const dome = world.getObjectByName('GM_Dome');
  dome.material = new THREE.MeshPhysicalMaterial({
    color: 0xf6fbff, roughness: 0.04, metalness: 0,
    transmission: 0.96, ior: 1.45, thickness: 0.006, transparent: true, envMapIntensity: 1.4,
  });
  dome.castShadow = false;
  dome.renderOrder = 3;
  const shell = new THREE.Mesh(dome.geometry, fresnelGlass(0xeaf6ff, '0.0', '0.62'));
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

  const wood = woodTexture();
  wood.repeat.set(6, 4);
  world.getObjectByName('EN_Floor').material = new THREE.MeshStandardMaterial({ map: wood, roughness: 0.42 });
  world.getObjectByName('EN_Rug').material = new THREE.MeshStandardMaterial({ map: rugTexture(), roughness: 0.95 });
  world.getObjectByName('GM_SignFace').material = new THREE.MeshStandardMaterial({ map: signTexture(), roughness: 0.4 });

  // 橱窗玻璃 / 街景 / 海报
  const win = world.getObjectByName('EN_WinGlass');
  if (win) { win.material = fresnelGlass(0xeaf6ff, '0.0', '0.22'); win.renderOrder = 4; win.castShadow = false; }
  const street = world.getObjectByName('EN_Street');
  if (street) street.material = new THREE.MeshBasicMaterial({ map: streetTexture(), toneMapped: true });
  for (const tag of ['L', 'R']) {
    const po = world.getObjectByName('EN_Poster_' + tag);
    if (po) po.material = new THREE.MeshStandardMaterial({ map: posterTexture(tag), roughness: 0.75 });
  }

  const noShadow = /^(EN_Sconce|EN_Item|EN_ShelfBrk|EN_Poster|EN_Street|EN_WinGlass|EN_Lamp|GM_Rivet|GM_Bulb|GM_Led|GM_Indicator)|^MX_.*_n$/;
  world.traverse(o => {
    if (!o.isMesh) return;
    o.receiveShadow = true;
    if (o.material && o.material.map) o.material.map.anisotropy = 8;
    o.castShadow = !noShadow.test(o.name) && !/Glass|Dome|Bulb|Led|Indicator|ScreenFace/.test(o.name);
    if (o.material && o.material.anisotropy) { o.material.anisotropy = 0; o.material.needsUpdate = true; }
  });

  const ao = makeContactShadow(2.3, 2.0);
  ao.position.set(0, 0.008, 0.06);
  scene.add(ao);

  A.screens.forEach((s, i) => {
    const m = new THREE.Mesh(
      new THREE.CircleGeometry(s.r, 48),
      new THREE.MeshBasicMaterial({ map: badgeTexture(pats[i].image), toneMapped: false }));
    m.position.set(s.pos[0], s.pos[1], s.pos[2]);
    m.renderOrder = 5;
    scene.add(m);
  });

  // 球：带上 5 颗、顶部排队 5 颗、球罩约一半
  const inst = makeBallInstances(lo, 80);
  scene.add(inst.group);
  const BR = A.ball.r;
  let n = 0;
  const qa = new THREE.Quaternion();
  let seed = 99;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const addBall = (pos, r) => {
    qa.setFromEuler(new THREE.Euler(rnd() * 6.28, rnd() * 6.28, rnd() * 6.28));
    inst.set(n++, pos, qa, r);
  };
  for (const x of [-2.9, -2.1, -1.25, -0.35, 0.62]) {
    addBall(new THREE.Vector3(x, A.belt.top + BR, A.belt.z + (rnd() - 0.5) * 0.08), BR);
  }
  const path = A.pipe.path.map(p => new THREE.Vector3(p[0], p[1], p[2]));
  const step = A.pipe.len / (path.length - 1);
  const at = (s) => {
    const f = Math.min(path.length - 1.001, Math.max(0, s / step));
    const i = Math.floor(f);
    return path[i].clone().lerp(path[i + 1], f - i);
  };
  for (let k = 0; k < 5; k++) addBall(at(A.pipe.len - 0.28 - k * 0.155), A.pipe.ballR);
  const dc = new THREE.Vector3(A.dome.center[0], A.dome.center[1], A.dome.center[2]);
  for (const p of settlePile(num('pile', 30), BR, dc, A.dome.r, A.dome.floor)) addBall(p, BR);
  inst.commit(n);

  const ribs = new THREE.InstancedMesh(
    new THREE.BoxGeometry(0.026, 0.02, 0.34),
    new THREE.MeshStandardMaterial({ color: 0x4a4a52, roughness: 0.5, metalness: 0.2 }), 48);
  const dm = new THREE.Object3D();
  let ri = 0;
  for (let x = A.belt.x0 + 0.2; x < A.belt.x1 - 0.05; x += 0.36) {
    dm.position.set(x, A.belt.top + 0.008, A.belt.z);
    dm.updateMatrix();
    ribs.setMatrixAt(ri++, dm.matrix);
  }
  ribs.count = ri;
  ribs.receiveShadow = true;
  scene.add(ribs);

  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  composer.addPass(new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), num('bloom', 0.30), 0.6, 1.2));
  composer.addPass(new BokehPass(scene, camera, { focus: num('focus', 6.1), aperture: num('ap', 0.0018), maxblur: 0.006 }));
  composer.addPass(new OutputPass());

  addEventListener('resize', () => {
    renderer.setSize(innerWidth, innerHeight);
    composer.setSize(innerWidth, innerHeight);
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
  });

  window.__app = { THREE, renderer, scene, camera, world, A, inst, composer };
  let frames = 0;
  renderer.setAnimationLoop(() => {
    composer.render();
    if (++frames === 3) window.__ready = true;
  });
})().catch(fail);
