import * as THREE from 'three';
import { createRenderer, createScene, createCamera, createLights, createComposer, loadWorld, MODE, VIEW_MAIN, VIEW_INTRO } from './scene.js';
import { scenePixelRatio } from './render-budget.js';
import { loadGLTF, loadJSON, loadTexture } from './assets.js';
import { Conveyor } from './conveyor.js';
import { Physics, PHYS } from './physics.js';
import { Machine } from './machine.js';
import { FocusBall } from './focus.js';
// ?v= 是为了绕开浏览器里"看起来还是新的"旧缓存：这些模块改过、旧的又还在缓存有效期内，
// 浏览器根本不会来问服务器，页面就会一直卡在"正在装载扭蛋机…"。
import { HoloView } from './holo/card-view.js?v=2';
import { CardLibrary } from './holo/card-library.js';
import { UI } from './ui.js?v=2';
import { Store, RESET_ON_REFRESH } from './store.js?v=2';
import { pick, clamp, easeInOut } from './util.js';
import { BokehPass } from 'three/addons/postprocessing/BokehPass.js';
import { GodRaysPass } from './dreamscape/god-rays.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { Sparkles } from './fx.js';
import { Sound } from './sound.js';
import { createGradePass } from './dreamscape/grade-pass.js';
import { installProps } from './props.js';
import { installPokedex } from './pokedex/index.js?v=2';
import { installDexBall } from './dex-ball.js';
import { installCompanions } from './companions/index.js';
import { getCoins, spendCoins, watchCoins, PULL_COST } from './wallet.js';

const boot = document.getElementById('boot');
const bootBar = boot.querySelector('.bar i');
const errBox = document.getElementById('err');

// 闪光宝可梦的出货概率。成品是 F12 面板里的 goldChance（默认 50%，为了演示方便调得很高）；
// 这里只有 5 只闪光，给 20% 已经很容易遇到。想指定某一只就用 window.__forceBall = 'p001-shiny'。
const SHINY_CHANCE = 0.2;

function fail(e) {
  console.error(e);
  errBox.style.display = 'block';
  errBox.textContent += (errBox.textContent ? '\n' : '') + (e && e.stack ? e.stack : e);
  boot.classList.add('hide');
}
addEventListener('error', ev => fail(ev.error || ev.message));
addEventListener('unhandledrejection', ev => fail(ev.reason));

const renderer = createRenderer(document.getElementById('stage'));
const scene = createScene(renderer);
const { camera, state: camState } = createCamera();
createLights(scene);
const { composer, bloom } = createComposer(renderer, scene, camera);
renderer.autoClear = false;      // 卡牌叠加层要自己控 clear

const ui = new UI(document.getElementById('ui'));
const store = new Store();
const fx = new Sparkles(scene);
const sound = new Sound();
ui.addMuteButton(sound);
const dexPanel = ui.addDexAllPanel();
const dexBall = installDexBall({ onClick: () => dexPanel.open() });
// 金币和飞机大战共用一个钱包：点「去赚金币」开新标签页过去打，赚到多少这边就显示多少
const coinHud = ui.addCoinHud(getCoins(), './game1/Polus.html');
watchCoins((n) => { coinHud.set(n); if (S.mode === 'IDLE') idleHint(); });
// 刷新重置：收集记录在 localStorage，卡牌墙缩略图在 IndexedDB，两边都要清
if (RESET_ON_REFRESH) {
  for (const db of ['gacha.cardthumbs2', 'gacha.cardthumbs']) {
    try { indexedDB.deleteDatabase(db); } catch (e) { }
  }
}

// ---------- 窗口自适应 ----------
function onResize() {
  const w = innerWidth, h = innerHeight;
  // 窗口变化时像素比要重新过一遍 render-budget 的封顶（最多 1.5 + 总像素 368 万）。
  // 不重算的话：先小窗口打开、再最大化，画布就会按旧像素比放大，显存照样爆。
  renderer.setPixelRatio(scenePixelRatio(w, h, window.devicePixelRatio));
  renderer.setSize(w, h);
  composer.setSize(w, h);
  camera.aspect = w / h;
  camera.fov = w / h < 1.6 ? 32 * (1.6 / (w / h)) : 32;
  camera.updateProjectionMatrix();
}
addEventListener('resize', onResize);
onResize();

// ---------- 全局状态 ----------
const S = {
  mode: 'BOOT',        // IDLE / CRANKING / SETTLE / DISPENSE / AWAIT_PICK / FOCUS / OPENING / POKEMON / CLOSING / COLLECTED / CARD
  t: 0,
  ball: null,          // {id,name,dex}
  reopened: false,
  doorClosed: true,
};
function setMode(m) { S.mode = m; window.__mode = m; }

let world = null, A = null, physics = null, conveyor = null, machine = null, focus = null, bokeh = null, cardView = null, cardLibrary = null, halftone = null, manifest = [], space = null, grade = null, godRays = null, props = null, pokedex = null, dockVis = true, companions = null;
const dom = renderer.domElement;

// ---------- 轨道相机：主场景里左键拖拽旋转、滚轮缩放 ----------
const controls = new OrbitControls(camera, dom);
controls.target.copy(camState.target);
controls.enableDamping = true;
controls.dampingFactor = 0.075;
controls.enablePan = false;
controls.rotateSpeed = 0.55;
controls.zoomSpeed = 0.7;
controls.minDistance = 4.2;
controls.maxDistance = 12.5;
controls.minPolarAngle = 0.55;      // 别从正上方俯视
controls.maxPolarAngle = 1.55;      // 别钻到平台下面
controls.minAzimuthAngle = -0.72;   // 左右各 41°，转不到传送带背面
controls.maxAzimuthAngle = 0.72;
controls.update();
// 用户停手时把机位记下来，扭蛋结束后回到这里
controls.addEventListener('end', () => {
  if (machine && !machine.camTweening) {
    machine.home.pos.copy(camera.position);
    machine.home.target.copy(controls.target);
  }
});
const inSceneMode = () => S.mode === 'IDLE' || S.mode === 'CRANKING' || S.mode === 'SETTLE'
  || S.mode === 'DISPENSE' || S.mode === 'AWAIT_PICK' || S.mode === 'COLLECTED';

// ---------- 进场镜头 ----------
// 进场不是直接停在扭蛋机正面，而是从一个更远更偏的机位滑到「总览」机位（VIEW_MAIN）。
// 动画期间关掉轨道控制，结束后把控制权交还给 OrbitControls。
let introT = -1;
function startIntro() {
  introT = 0;
  camera.position.copy(VIEW_INTRO.pos);
  camState.target.copy(VIEW_INTRO.target);
  controls.target.copy(camState.target);
  camera.lookAt(camState.target);
}

// ---------- 交互 ----------
let downPt = null, lastPt = null, moved = 0;

// 鼠标划过：地上的精灵球被拨开（props.poke），场景里的宝可梦被碰到会惊一下（companions.react）。
// 只在场内模式生效：看球 / 看卡牌时镜头贴在眼前 1.4 m，射线打到的是特写里的东西。
const hoverRay = new THREE.Raycaster();
const hoverNdc = new THREE.Vector2();
let hoverAt = 0;
// 鼠标位置 → 一条射线（悬停和点击共用）
function castAt(e) {
  const r = dom.getBoundingClientRect();
  hoverNdc.x = ((e.clientX - r.left) / r.width) * 2 - 1;
  hoverNdc.y = -((e.clientY - r.top) / r.height) * 2 + 1;
  hoverRay.setFromCamera(hoverNdc, camera);
  return hoverRay;
}
function hoverScene(e) {
  if (!inSceneMode() || (!props && !companions)) return;
  castAt(e);
  if (props) props.poke(hoverRay, 1);
  if (!companions) return;
  // 骨骼网格的射线检测比球贵得多，节流到每 120 ms 一次
  const now = performance.now();
  if (now - hoverAt < 120) return;
  hoverAt = now;
  const who = companions.pick(hoverRay);
  if (who) companions.react(who);
}

dom.addEventListener('pointerdown', (e) => {
  downPt = { x: e.clientX, y: e.clientY };
  lastPt = { x: e.clientX, y: e.clientY };
  moved = 0;
  if (S.mode === 'FOCUS' || S.mode === 'POKEMON') focus.dragging = true;
});

dom.addEventListener('pointermove', (e) => {
  if (!downPt) hoverScene(e);     // 没按键 = 悬停，拨球 / 碰精灵；按着拖 = 转镜头，不碰
  if (!downPt) return;
  moved = Math.max(moved, Math.hypot(e.clientX - downPt.x, e.clientY - downPt.y));
  if (moved > 6 && (S.mode === 'FOCUS' || S.mode === 'POKEMON')) {
    focus.onDrag(e.clientX - lastPt.x, e.clientY - lastPt.y);
  }
  lastPt = { x: e.clientX, y: e.clientY };
});

dom.addEventListener('pointerup', (e) => {
  if (!downPt) return;
  const dist = Math.hypot(e.clientX - downPt.x, e.clientY - downPt.y);
  downPt = null;
  if (focus) focus.dragging = false;
  if (dist > 6) return;
  handleClick(e);
});

dom.addEventListener('wheel', (e) => {
  if (!focus) return;
  // 滚轮缩放的是小精灵本身（不是球、也不是镜头）；球还合着的时候没有精灵可缩
  if (S.mode !== 'POKEMON') return;
  e.preventDefault();
  focus.zoomPoke(e.deltaY, e.deltaMode);
}, { passive: false });

addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && S.mode === 'POKEMON') closeBall();
});

function handleClick(e) {
  if (!machine) return;
  if (S.mode === 'IDLE') {
    if (pick(e, camera, [machine.wheelHit], dom)) startCrank();
  } else if (S.mode === 'AWAIT_PICK') {
    if (pick(e, camera, [focus.hit], dom)) enterFocus();
  } else if (S.mode === 'FOCUS') {
    if (pick(e, camera, [focus.hit], dom)) openBall();
  } else if (S.mode === 'POKEMON') {
    // 点小精灵 = 播一段互动动作；点下面的球 = 收起。
    // 用真实网格判：射线先碰到谁就是谁。小精灵站在球的上沿，它俩的包围球是互相盖住的
    // —— 只判包围球的话，点球心会被当成点小精灵（球永远收不起来），
    // 改成比两个包围球的距离又会反过来（球的包围球大一圈，点小精灵会被判成点球）。
    // 真实网格都没碰到时，才退回包围代理（球放大一圈是为了好点）。
    const ray = castAt(e);
    const real = ray.intersectObjects(focus.poke && focus.poke.model ? [focus.poke.model, focus.ballRoot] : [focus.ballRoot], true);
    let who = null;
    if (real.length) {
      let node = real[0].object;
      while (node && !who) {
        if (focus.poke && node === focus.poke.model) who = 'poke';
        else if (node === focus.ballRoot) who = 'ball';
        node = node.parent;
      }
    }
    if (!who) {
      if (focus.pokeHit.visible && ray.intersectObject(focus.pokeHit, true).length) who = 'poke';
      else if (ray.intersectObject(focus.hit, true).length) who = 'ball';
    }
    if (who === 'poke') {
      if (focus.playInteraction()) {
        sound.sparkle();
        const p = focus.pokeHolder.getWorldPosition(new THREE.Vector3());
        fx.emit(p, 60, { speed: 1.2, spread: 0.8, ttl: 0.8, size: 0.045, radius: 0.22, gravity: -0.2 });
      }
    } else if (who === 'ball') closeBall();
  }
}

// ---------- 状态流转 ----------
function idleHint() {
  ui.hint(getCoins() >= PULL_COST ? `点右边的红色转盘，开始扭蛋（每次 ${PULL_COST} 金币）` : '金币不够了，点左上角「去赚金币」');
}

function startCrank() {
  if (S.mode !== 'IDLE') return;
  if (!spendCoins(PULL_COST)) {
    coinHud.set(getCoins());
    coinHud.shake();
    sound.deny();
    ui.toast(`金币不够：扭一次要 ${PULL_COST} 枚`, 1800);
    ui.hint('点左上角「去赚金币」，打飞机赚金币');
    return;
  }
  coinHud.set(getCoins());
  setMode('CRANKING');
  S.t = 0;
  ui.hint('');
  machine.startCrank(2.4);
  sound.click();
  conveyor.jiggleDome();     // 每颗球吃一个随机冲量
  physics.startMixer();      // 桨叶真的转起来，把球搅起来
}

function startDispense() {
  setMode('DISPENSE');
  // 抽一只（已收集过的权重降到 40%；全收完自然等权）
  let rec;
  if (window.__forceBall) {
    rec = manifest.find(m => m.id === window.__forceBall) || manifest[0];
  } else {
    // 先掷一次骰子决定普通池还是闪光池，再在池子里按权重抽（已收集过的权重降到 40%）
    const pool = Math.random() < SHINY_CHANCE ? manifest.filter(m => m.shiny) : manifest.filter(m => !m.shiny);
    const got = new Set(store.data.collected.map(c => c.id));
    const w = pool.map(m => (got.has(m.id) ? 0.4 : 1));
    let r = Math.random() * w.reduce((a, b) => a + b, 0);
    rec = pool[pool.length - 1];
    for (let i = 0; i < pool.length; i++) {
      r -= w[i];
      if (r <= 0) { rec = pool[i]; break; }
    }
  }
  window.__forceBall = null;
  S.ball = rec;
  S.reopened = false;
  // 奖品一选定就开始预载模型：球滚出来的那 1~2 秒正好用来加载 / 上传，
  // 不用等到玩家点球那一帧才开始（那是开球卡顿的主要来源之一）
  if (rec) focus.preload(rec.id).catch(() => {});

  const released = conveyor.releaseFront();   // 队首那颗从管口掉进球罩（物理接管）
  S.doorClosed = false;

  machine.openDoor(0.25, () => {
    // 门开了：挑一颗罩内的球放到滑道起点，让它自己滚出来
    conveyor.takeFromDome();
    const chute = conveyor.focusOwnsChute();   // 滑道球交给 focus 的高模球显示
    if (chute) focus.attachPhysics(chute.body);
  });
}

function enterFocus() {
  if (S.mode !== 'AWAIT_PICK') return;
  setMode('FOCUS');
  machine.showHalo(false);
  ui.hint('');
  focus.focusIn(() => ui.hint('再点一次精灵球，把它打开'));
  // 提前把模型挂进场景（缩到极小），让它在飞向画面中心的那 0.7 秒里就把几何和贴图上传好，
  // 这样开球那一帧不会卡
  focus.preload(S.ball.id).catch(fail);
}

function openBall() {
  if (S.mode !== 'FOCUS' || focus.flying) return;     // 球还在飞向画面中心，先别开
  setMode('OPENING');
  ui.hint('');
  // 开球：闪光 + 一圈火花
  const hp = focus.holder.position;
  sound.open();
  fx.flash(new THREE.Vector3(hp.x, hp.y + 0.12, hp.z + 0.35), 0xfff0c8, 16, 0.75);
  fx.emit(hp, 90, { speed: 1.5, spread: 1, ttl: 1.0, size: 0.05, radius: 0.12 });
  focus.open(() => {
    setMode('POKEMON');
    focus.showPokemon(S.ball.id);
    sound.sparkle();
    // 宝可梦登场：再喷一次，偏向上方
    fx.emit(focus.holder.position, 130, { speed: 1.9, spread: 0.55, ttl: 1.25, size: 0.06, radius: 0.16, gravity: -0.35 });
    ui.hint('拖拽旋转 · 滚轮缩放小精灵 · 点一下小精灵有动作 · 点球收起');
    ui.showCollect(() => openCard());
    ui.showBack(() => closeBall());
  });
}

function closeBall() {
  if (S.mode !== 'POKEMON') return;
  setMode('CLOSING');
  ui.hint('');
  ui.showCollect(null);
  ui.showBack(null);
  focus.close(() => {
    renderer.toneMappingExposure = focus.baseExposure;
    setMode('COLLECTED');
    focus.flyToCorner(() => {
      if (!S.reopened) collectBall();
      machine.resetScreens();
      setMode('IDLE');
      idleHint();
    });
  });
}

function collectBall() {
  const b = S.ball;
  const first = !store.has(b.id);
  store.add({ id: b.id, name: b.name, dex: b.dex, at: Date.now() });
  ui.setCollection(store.unique(), (entry) => reopenBall(entry));
  if (first) { ui.toast(`获得 ${b.name}！`, 1500); sound.collect(); }
}

function reopenBall(entry) {
  if (S.mode !== 'IDLE') return;
  S.ball = { id: entry.id, name: entry.name, dex: entry.dex };
  S.reopened = true;
  setMode('POKEMON');
  focus.reopenAtCenter();
  focus.showPokemon(entry.id);
  ui.hint('拖拽旋转 · 滚轮缩放小精灵 · 点一下小精灵有动作 · 点球收起');
  ui.showCollect(() => openCard());
  ui.showBack(() => closeBall());
}

// ---------- 卡牌 ----------
function openCard() {
  if (S.mode !== 'POKEMON' || !cardView) return;
  const b = S.ball;
  focus.hideAll();                    // 半空的球收掉，背景只留场景
  setMode('CARD');
  S.cardFromDex = false;
  ui.showCollect(null);
  ui.showBack(null);
  ui.hint('');
  renderer.toneMappingExposure = 0.55;
  cardView.open(b.id).catch(fail);
}

// 图鉴里点开一张卡：机器停在原地，卡牌视图盖在上面
function openDexCard(entry, prepared) {
  if (S.mode !== 'IDLE' || !cardView) return;
  S.cardFromDex = true;
  setMode('CARD');
  ui.hint('');
  renderer.toneMappingExposure = 0.55;
  cardView.showPrepared(entry, prepared);
}

function exitCardView(how) {
  if (S.mode !== 'CARD') return;
  renderer.toneMappingExposure = focus.baseExposure;
  // 收纳成卡牌 → 入库，图鉴角标 +1，并把这张卡亮在图鉴上
  if (how.saved && S.ball) {
    store.addCard(S.ball.id);
    if (pokedex) pokedex.notifyCardSaved(S.ball.id);
  }
  // 只要是从扭出来的球进来的，这只球都记进球栏（收纳成卡牌了也不能把球弄丢）
  if (!S.cardFromDex && S.ball) {
    const first = !store.has(S.ball.id);
    store.add({ id: S.ball.id, name: S.ball.name, dex: S.ball.dex, at: Date.now() });
    ui.setCollection(store.unique(), (entry) => reopenBall(entry));
    if (first) ui.toast(`获得 ${S.ball.name}！`, 1500);
  }
  machine.resetScreens();
  setMode('IDLE');
  S.reopened = false;
  S.cardFromDex = false;
  idleHint();
}

// ---------- 每帧逻辑 ----------
function updateState(dt) {
  if (S.mode === 'CRANKING') {
    S.t += dt;
    // 扭蛋过程中持续补搅：只靠起手那一下球飞不起来
    S.pulse = (S.pulse || 0) + dt;
    if (S.pulse >= 0.16) { S.pulse = 0; physics.agitate(0.55); sound.crankTick(); }
    if (S.t >= 2.4) { S.t = 0; setMode('SETTLE'); machine.lockScreens(); physics.stopMixer(); }
  } else if (S.mode === 'SETTLE') {
    S.t += dt;
    if (S.t >= 0.42) machine.stopFlicker();
    if (S.t >= 0.8) { S.t = 0; startDispense(); }
  } else if (S.mode === 'DISPENSE') {
    const st = physics.chuteState();
    // 球过了门再关门
    if (!S.doorClosed && st.z > A.door.hinge[2] + 0.02) {
      S.doorClosed = true;
      machine.closeDoor(0.2);
    }
    // 停稳了就交回托盘；超时兜底，绝不卡在 DISPENSE
    if (st.ready || st.age > PHYS.dispense.timeout) {
      physics.snapChuteToTray();
      focus.settleToTray();
      machine.showHalo(true);
      sound.drop();
      fx.emit(A.tray.stop ? new THREE.Vector3(A.tray.stop[0], A.tray.stop[1], A.tray.stop[2]) : focus.trayStop, 40,
        { speed: 0.8, spread: 0.4, ttl: 0.7, size: 0.035, radius: 0.08, gravity: -0.2 });
      setMode('AWAIT_PICK');
      ui.hint('点一下托盘里的精灵球');
      if (!S.doorClosed) { S.doorClosed = true; machine.closeDoor(0.2); }
    }
  }
}

// 景深：看场景时焦点跟着镜头注视点走；看球/看卡牌时焦点落在眼前 1.4 m
function applyDof() {
  if (!bokeh) return;
  const u = bokeh.uniforms;
  const inScene = S.mode === 'IDLE' || S.mode === 'CRANKING' || S.mode === 'SETTLE'
    || S.mode === 'DISPENSE' || S.mode === 'AWAIT_PICK' || S.mode === 'COLLECTED';
  if (inScene) {
    u.focus.value = camera.position.distanceTo(camState.target);
    u.maxblur.value = 0.006;
  } else {
    u.focus.value = 1.4;
    u.maxblur.value = S.mode === 'CARD' ? 0.02 : 0.012;
  }
}

// ---------- 装场景 ----------
(async () => {
  const res = await loadWorld(scene, { renderer, camera, controls }, k => { bootBar.style.width = (k * 55).toFixed(0) + '%'; });
  world = res.world;
  A = res.A;
  space = res.space || null;

  const [lo, mani, pats, icons] = await Promise.all([
    loadGLTF('./assets/ball/pokeball_lo.glb'),
    loadJSON('./assets/pokemon/manifest.json'),
    Promise.all(['slowpoke', 'gengar', 'pika'].map(n => loadTexture(`./assets/patterns/${n}.png`))),
    // 面板三屏用的图标：成品的发光线条剪影（橙 / 蓝 / 绿）
    Promise.all(['screen-icon-0', 'screen-icon-2', 'screen-icon-3'].map(n => loadTexture(`./assets/parts/${n}.webp`))),
  ]);
  manifest = mani;
  bootBar.style.width = '80%';

  physics = new Physics({ A });
  await physics.init();
  bootBar.style.width = '76%';

  // 地面道具 + 散落精灵球（props.js）：小推车 / 手提包 / 问号盒 + 26 颗真刚体精灵球。
  // 碰撞体加在同一个 physics.world 里，所以球会撞台面、撞机器底座、撞道具、互相撞。
  // 返回的是普通对象，资源在后台加载（props.ready），不等它，不拖慢开机。
  props = installProps({ scene, A, world, physics, renderer, camera });

  conveyor = new Conveyor({ scene, A, loGltf: lo, physics, world });

  const hi = await loadGLTF('./assets/ball/pokeball_hi.glb');
  bootBar.style.width = '92%';

  machine = new Machine({ scene, world, A, camera, camState, patterns: pats, ui, physics, icons });
  machine.resetScreens();

  // 场景里的宝可梦（companions/）：小磁怪在修机器侧板和提升塔电路、正电拍拍 / 负电拍拍 /
  // 雷公在平台上走动、电飞鼠绕场滑翔、梦幻偶尔来访。同步返回，模型后台加载；
  // 哪只 GLB 挂了就少那只，不会抛错。必须排在景深包装器之前装：
  // 电火花要进 dreamNoDepth，包装器得在集合已经存在时装上（?shop=1 模式下集合是它建的）。
  companions = installCompanions({ scene, camera, renderer, A, world, controls });

  // 景深：插在泛光和 OutputPass 之间
  bokeh = new BokehPass(scene, camera, { focus: 6.1, aperture: 0.0018, maxblur: 0.006 });
  composer.insertPass(bokeh, composer.passes.length - 1);

  // ---- 景深通道要跳过 dreamNoDepth 集合（照搬成品 scene.js:100-116）----
  // BokehPass 会用 overrideMaterial 把整个场景重画一遍来写深度。半透明的体积光柱、萤火虫、
  // 地平线雾环在这一遍里会被当成不透明实体写进深度，整台机器就被判成"离焦"糊掉了
  // —— M4 试光柱时踩过这个坑，当时是直接放弃了。
  // 成品的做法：深度那一遍渲染前把集合里的对象临时隐藏、渲染完恢复；
  // 顺手关掉 shadowMap.autoUpdate，让这一遍复用已有的阴影贴图（少算一次阴影）。
  {
    // 集合本身存在就装（不管此刻里面有没有东西）：?shop=1 模式下 space.js 不建这个集合，
    // 是 installCompanions 建的，电火花是它异步加载完才加进去的 —— 判 size 会漏装，
    // 电火花就会写进景深深度，把机器判成离焦。
    const noDepth = scene.userData.dreamNoDepth;
    if (noDepth) {
      const renderDepth = bokeh.render.bind(bokeh);
      bokeh.render = (...args) => {
        const hidden = [];
        noDepth.forEach((o) => { if (o.visible) { o.visible = false; hidden.push(o); } });
        renderer.shadowMap.autoUpdate = false;
        try { renderDepth(...args); } finally {
          renderer.shadowMap.autoUpdate = true;
          hidden.forEach((o) => { o.visible = true; });
        }
      };
    }
  }

  // ---- 丁达尔光（成品 dreamscape/god-rays.js）----
  // 屏幕空间体积光：天空球 shader 输出 alpha=0，所以 sky = 1 - step(.5, a) 能认出哪些像素是天空，
  // 机器/招牌/管道自然成为遮挡物，光从它们之间的缝隙里射出来。沿视线反方向步进 56 次，
  // 每次 ×0.968 衰减，起点用 hash(gl_FragCoord.xy) 抖动去条纹；半分辨率渲染后合成。
  // 位置必须在 RenderPass 之后、泛光之前（成品顺序 Render → GodRays → Bokeh → Bloom → Grade → Output）。
  // depthTexture 传 null：成品也是传 null，shader 里声明了这个 uniform 但没用它。
  if (MODE !== 'shop') {
    godRays = new GodRaysPass(null, camera);
    // 成品是 .17。直接照搬会把我们的天空从 123 冲到 172（成品 120.2）——我们的光源
    // 落在画面中心偏右上，整屏都被 falloff 覆盖到。之前压到 .06 几乎看不出光束；
    // 用户明确要"加强丁达尔"，所以提到 .11：光束明显，但不至于把银河冲白。
    godRays.compositeMaterial.uniforms.intensity.value = 0.11;
    composer.insertPass(godRays, 1);
  }

  // 网点（半调）纹理：只加在背景上，卡牌本身是第二次 render 画上去的，不会被网点盖住
  halftone = new ShaderPass({
    uniforms: { tDiffuse: { value: null }, uOpacity: { value: 0 } },
    vertexShader: `varying vec2 vUv;
      void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `uniform sampler2D tDiffuse; uniform float uOpacity; varying vec2 vUv;
      void main(){
        vec4 c = texture2D(tDiffuse, vUv);
        vec2 p = mod(gl_FragCoord.xy, 4.0) - 2.0;
        float d = 1.0 - smoothstep(0.55, 1.35, length(p));
        c.rgb = c.rgb * mix(1.0, 0.70, uOpacity) * (1.0 - d * uOpacity * 0.26);
        gl_FragColor = c;
      }`,
  });
  halftone.enabled = false;
  composer.insertPass(halftone, composer.passes.length - 1);

  // 调色（成品的 dreamscape/grade-pass.js）：必须排在景深和网点之后、OutputPass 之前。
  // 它在线性 HDR 空间做 4 件事：
  //   ① split-toning：暗部染青靛 vec3(.80,.93,1.22)，高光染暖奶油 vec3(1.08,1.0,.90)
  //   ② 暗角：四角压到 38% 亮度（col *= mix(.38, 1.0, vig)）—— 「深邃」的主要来源
  //   ③ 镜头色散：画面边缘 RGB 分离
  //   ④ 动态颗粒
  // crt（老屏幕扫描线 + 磷光点阵）先关掉，那个质感不一定适合深空。
  // strength 1.0 → 1.3：扫描 36+24 组（_verify/tune2.js / tune3.js）的最优解。
  // 实测四角/中心比从 0.69 压到 0.29（成品 0.26），四角平均亮度 27.4（成品 28.5）。
  // 注意这是线性 HDR 空间的乘法，经 ACES + sRGB 编码后只剩约 1/2.2 的效果，
  // 所以 sRGB 上的目标值要按线性值反推，不能直接照抄成品的 sRGB 数字。
  // 1.45 会把上方两角压到 12（成品 31.7），过暗；1.3 是「四角够暗 + 上方还有天空」的平衡点。
  // 只在深空模式插：玩具店橱窗（?shop=1）是暖色明亮风格，暗角 + 青靛暗部会把它整个染掉。
  if (MODE !== 'shop') {
    grade = createGradePass();
    grade.uniforms.crt.value = 0;
    grade.uniforms.strength.value = 1.3;
    composer.insertPass(grade, composer.passes.length - 1);
  }

  focus = new FocusBall({
    scene, camera, camState, renderer, bokeh, hiGltf: hi, ui, store, A,
  });

  cardLibrary = new CardLibrary(manifest);
  cardView = new HoloView({
    library: cardLibrary,
    onSave: () => sound.card(),
    onClose: (res) => exitCardView(res || {}),
  });

  ui.setCollection(store.unique(), (entry) => reopenBall(entry));

  // 左下角宝可梦图鉴（pokedex/）：独立 renderer + 独立 canvas，不碰主场景后处理链。
  // 模型在后台加载（pokedex.ready），这里立刻返回，不拖慢开机。
  pokedex = await installPokedex({
    store, manifest,
    blocked: () => S.mode !== 'IDLE',
    onOpenCard: (entry, prepared) => openDexCard(entry, prepared),
  });

  window.__app = {
    THREE, renderer, scene, camera, camState, composer, bloom, bokeh, halftone, grade, godRays,
    world, A, physics, conveyor, machine, focus, cardView, cardLibrary, ui, store, S, manifest, space, controls, fx, props, pokedex, companions,
  };
  window.__api = {
    startCrank, enterFocus, openBall, closeBall, startDispense, openCard,
    // 调试 / 自测用：把模拟快进若干秒（不等真实帧）
    sim(seconds, step = 0.02) {
      for (let t = 0; t < seconds; t += step) {
        physics.update(step); conveyor.update(step); machine.update(step); focus.update(step); updateState(step);
        if (props) props.update(step);
      }
      return S.mode;
    },
  };

  bootBar.style.width = '100%';
  setTimeout(() => {
    boot.classList.add('hide');
    setMode('IDLE');
    startIntro();
    idleHint();
  }, 200);
})().catch(fail);

// ---------- 主循环 ----------
const clock = new THREE.Clock();
let fpsAcc = 0, fpsN = 0;
const fpsEl = document.createElement('div');
fpsEl.style.cssText = 'position:fixed;right:10px;top:8px;z-index:40;font:12px Consolas,monospace;color:#8a7a66;pointer-events:none;display:none';
document.body.appendChild(fpsEl);
const showFps = location.search.includes('debug');
if (showFps) fpsEl.style.display = 'block';

let lastNow = performance.now();
function tick() {
  requestAnimationFrame(tick);
  const now = performance.now();
  const realDt = (now - lastNow) / 1000;
  lastNow = now;
  const dt = Math.min(realDt, 0.05);      // 模拟步长封顶，掉帧时不会一下跳太远

  // 轨道相机只在主场景里、且镜头没被扭蛋特写接管时生效
  if (introT >= 0) {
    introT += realDt / 1.8;
    const k = Math.min(1, introT);
    camera.position.lerpVectors(VIEW_INTRO.pos, VIEW_MAIN.pos, easeInOut(k));
    camState.target.copy(VIEW_MAIN.target);
    controls.target.copy(camState.target);
    camera.lookAt(camState.target);
    controls.enabled = false;
    if (k >= 1) { introT = -1; controls.update(); }
  } else {
    const orbitOn = inSceneMode() && !(machine && machine.camTweening);
    controls.enabled = orbitOn;
    if (orbitOn) { controls.update(); camState.target.copy(controls.target); }
  }

  if (physics) physics.update(realDt);      // 物理按真实时间推进（内部有步数上限兜底）
  if (conveyor) conveyor.update(dt);
  if (machine) machine.update(dt);
  if (focus) focus.update(dt);
  if (props) props.update(dt);
  if (companions) companions.update(dt);
  if (pokedex) {
    // 卡牌全屏视图里把左下角图鉴入口收起来，免得压到卡牌；其余时候都在
    const vis = S.mode !== 'CARD';
    if (vis !== dockVis) { dockVis = vis; pokedex.setDockVisible(vis); }
    pokedex.update(dt);
  }
  if (space) space.update(realDt, renderer.getPixelRatio());
  fx.update(realDt, renderer.getPixelRatio(), innerHeight);
  if (grade) {
    grade.uniforms.dsTime.value += realDt;
    grade.uniforms.pixelRatio.value = renderer.getPixelRatio();
  }
  if (machine && focus) updateState(dt);
  applyDof();

  // 湿地面靠这个帧号去重（成品 scene.js:195）：同一帧里颜色通道和 transmission 通道
  // 都会访问这块地面，只需要渲染一次反射贴图。不递增的话第二次之后就永远不刷新了。
  scene.userData.mainRenderFrame = (scene.userData.mainRenderFrame || 0) + 1;
  if (godRays) {
    godRays.enabled = true;
    godRays.lightDirection.copy(scene.userData.dreamLightDirection);
    camera.updateMatrixWorld(true);
    godRays.update();
  }

  renderer.clear();
  // 图鉴展开时整屏被模糊背景盖住，主场景那一帧就不用再画了（图鉴自己那个 canvas 还在每帧渲染）
  if (!pokedex?.isOpen) composer.render();
  // 全图鉴面板盖满整页，大师球那一下也被盖住了，省掉它那一帧
  if (!dexPanel.isOpen()) dexBall.update(realDt);

  fpsAcc += realDt; fpsN++;
  if (fpsAcc >= 0.5) {
    const fps = Math.round(fpsN / fpsAcc);
    window.__fps = fps;
    if (showFps) fpsEl.textContent = fps + ' fps · ' + renderer.info.render.triangles.toLocaleString() + ' tri';
    fpsAcc = 0; fpsN = 0;
  }
}
tick();
