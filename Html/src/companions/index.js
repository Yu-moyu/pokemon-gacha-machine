import * as THREE from 'three';
import { loadGLTF } from '../assets.js';
import { CompanionActor, prepareAsset } from './actor.js';
import { RepairWorker, RepairSparks, circuitPanel } from './repair.js';
import { DeckWalker } from './walker.js';
import { Flyer } from './flyer.js';
import { MewVisitor } from './visitor.js';
import { installLegendaries } from './legendary.js';
import { installWildlife } from './wildlife.js';
import { installSkyRayquaza } from './sky.js';
import { REPAIR_STATIONS, FLIGHT_PATH, SIZES, ZONES, RAIKOU_FALLBACK, RAIKOU_GROUND } from './layout.js';

const v = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

// 资源路径按模块自身的位置算，开发测试页放在 dev/ 下也能正常加载
const assetUrl = id => new URL('../../assets/companions/' + id + '.glb', import.meta.url).href;

const IDS = ['081', '311', '312', '243', '587', '151'];

// 每只精灵的反应动作（被鼠标碰到时播）
const REACT_CLIP = {
  magnemite: 'rangeattack02_start',
  plusle: 'glad01',
  minun: 'notice01',
  raikou: 'defaultidle01',
  emolga: 'fi21_run01',
  mew: 'notice01',
  reshiram: 'defaultwait01',
  zekrom: 'defaultwait01',
  pikachu: 'glad01',
  jolteon: 'glad01',
  cubone: 'kw32_happyB01',
  rayquaza: 'walk01',
};

// 不阻塞页面：同步返回控制对象，模型在后台加载，ready 之后 update 才有内容。
// （写成同步函数是为了让调用方 await / 不 await 两种写法都能拿到同一个对象。）
export function installCompanions({ scene, camera, renderer, A, world, controls, onProgress = () => {} }) {
  const group = new THREE.Group();
  group.name = 'Companions / 场景宝可梦';
  scene.add(group);

  // 景深通道要把纯发光 / 加色的东西排除掉，否则整台机器会被判成离焦糊掉
  const noDepth = scene.userData.dreamNoDepth || (scene.userData.dreamNoDepth = new Set());

  const actors = [];                 // 对外：{ root, name, kind }
  const registry = new Map();        // root -> { actor, react }
  const workers = [];
  const walkers = [];
  const modules = [];                // 子模块（雷希拉姆/捷克罗姆、皮卡丘/雷伊布/卡拉卡拉、烈空坐、雷公）
  let flyer = null;
  let mew = null;
  let built = false;
  let time = 0;

  const stats = { triangles: 0, actors: 0, loadMs: 0 };

  function register(actor, name, kind) {
    const entry = { root: actor.root, name, kind };
    actors.push(entry);
    registry.set(actor.root, { actor, react: REACT_CLIP[kind] || 'defaultwait01' });
    stats.actors = actors.length;
    return entry;
  }

  // 子模块的精灵：只补登记（拾取 / 反应），行为由子模块自己管
  function adopt(entry) {
    if (!entry || !entry.actor || actors.includes(entry)) return;
    actors.push(entry);
    registry.set(entry.root, { actor: entry.actor, react: REACT_CLIP[entry.kind] || 'defaultwait01' });
    stats.actors = actors.length;
  }

  function addAsset(id, name, kind, size, opts) {
    const asset = assets[id];
    if (!asset) return null;
    const prepared = prepareAsset(asset);
    const actor = new CompanionActor(asset, name, size, opts);
    group.add(actor.root);
    stats.triangles += prepared.triangles;
    register(actor, name, kind);
    return actor;
  }

  // ---- 后台加载 ----
  const assets = {};
  const failed = [];
  const ready = (async () => {
    const t0 = performance.now();
    let done = 0;
    await Promise.all(IDS.map(async id => {
      try {
        assets[id] = await loadGLTF(assetUrl(id));
      } catch (e) {
        failed.push(id);
        console.warn('[companions] ' + id + '.glb 加载失败，这一只先不出现：', e?.message || e);
      }
      done++;
      onProgress(done / IDS.length, done, IDS.length);
    }));

    // ---- 小磁怪 ×4（成品就是 4 只）：修机器正面 / 右侧、提升塔正面 / 右侧的电路板 ----
    for (const station of REPAIR_STATIONS) {
      const actor = addAsset('081', station.name, 'magnemite', SIZES.magnemite, { floating: true, first: 'defaultwait01' });
      if (!actor) break;
      actor.root.position.fromArray(station.root);
      actor.root.rotation.y = actor.targetYaw = station.yaw;
      const panel = circuitPanel(group, v(...station.panel.pos), v(...station.panel.normal), station.panel.scale);
      const sparks = new RepairSparks(group, panel.contact);
      noDepth.add(sparks.lines);          // 电火花是加色线段，不能进景深深度通道
      noDepth.add(sparks.glow);
      const worker = new RepairWorker(actor, station, sparks, panel);
      worker.hands = ['left_hand', 'right_hand']
        .map(name => actor.rig.getObjectByName(name))
        .filter(Boolean);
      workers.push(worker);
    }

    // ---- 平台上走动的拍拍（按现实比例放大后挪到平台前侧）----
    const walkersSpec = [
      { id: '311', name: '正电拍拍 / 平台左前巡逻', kind: 'plusle', size: SIZES.plusle,
        zone: ZONES.left, move: { clip: 'run01', speed: 0.55 }, idles: ['defaultidle02', 'glad01'], delay: 0 },
      { id: '312', name: '负电拍拍 / 平台右前巡逻', kind: 'minun', size: SIZES.minun,
        zone: ZONES.right, move: { clip: 'run01', speed: 0.52 }, idles: ['defaultidle01', 'glad01', 'notice01'], delay: 1.4 },
    ];
    for (const spec of walkersSpec) {
      const actor = addAsset(spec.id, spec.name, spec.kind, spec.size, { floating: false, first: 'defaultwait01' });
      if (!actor) continue;
      walkers.push(new DeckWalker(actor, {
        zone: spec.zone, move: spec.move, wait: 'defaultwait01', idles: spec.idles, delay: spec.delay,
      }));
    }

    // ---- 电飞鼠：机器上方绕圈 ----
    const flyerActor = addAsset('587', '电飞鼠 / 绕场滑翔', 'emolga', SIZES.emolga, { floating: true, first: 'fi21_run01' });
    if (flyerActor) flyer = new Flyer(flyerActor, FLIGHT_PATH, { speed: 1.5, clip: 'fi21_run01' });

    // ---- 梦幻来访：从画外飞进来，在球罩旁边悬停一会儿再飞走（模型加载失败就跳过）----
    const mewActor = addAsset('151', '梦幻 / 不速之客', 'mew', SIZES.mew, { floating: true, first: 'defaultwait01' });
    if (mewActor) mew = new MewVisitor(mewActor, { camera });

    // 平台上的几只先跑起来；子模块自己管自己的加载完成
    built = true;

    // ---- 子模块：成品里另外 8 只 ----
    modules.push(installLegendaries({ group, scene, camera, noDepth }));
    modules.push(installWildlife({ group, scene, camera, noDepth }));
    modules.push(installSkyRayquaza({ group, scene, camera, noDepth }));

    // ---- 雷公：lightning.js 的 installRaikou（成品 12 段状态机 + 金色闪电）----
    // 模块要调用方先建好 actor，所以这里先 addAsset（同时登记进 actors / registry），
    // 再把 actor 交给模块接管行为。模块缺失 / 出错就退回"平台外湿地面游走"，不影响其它精灵。
    let raikouActor = null;
    let raikou = null;
    try {
      const mod = await import('./lightning.js');
      if (typeof mod.installRaikou === 'function') {
        raikouActor = addAsset('243', '雷公 / 平台外巡视与放电', 'raikou', SIZES.raikou, { floating: false, first: 'defaultwait01' });
        if (raikouActor) raikou = mod.installRaikou({ group, scene, camera, noDepth, actor: raikouActor, layout: RAIKOU_GROUND });
      }
    } catch (e) {
      console.warn('[companions] lightning.js 不可用，雷公先在平台外游走：', e?.message || e);
    }
    if (raikou && raikou.actor) {
      // 登记已经由 addAsset 做过，这里只把它挂进每帧更新
      modules.push({ ready: Promise.resolve(), update: raikou.update, actors: [], stats: raikou.stats });
    } else if (raikouActor) {
      walkers.push(new DeckWalker(raikouActor, {
        zone: RAIKOU_FALLBACK.zone, groundY: RAIKOU_FALLBACK.groundY,
        move: { clip: 'walk01', speed: 0.34 }, wait: 'defaultwait01', idles: ['defaultidle01'], delay: 2.6,
      }));
    }

    await Promise.all(modules.map(m => m.ready));
    for (const m of modules) {
      for (const entry of m.actors) adopt(entry);
      stats.triangles += m.stats?.triangles || 0;
    }
    stats.loadMs = Math.round(performance.now() - t0);
    stats.actors = actors.length;
    return { ok: failed.length === 0, failed, actors: actors.length, loadMs: stats.loadMs };
  })();
  // 任何失败都不许 reject：ready 永远 resolve（失败信息在 resolve 的值里）
  const readySettled = ready.catch(e => {
    console.warn('[companions] 初始化时出错，已跳过部分精灵：', e?.message || e);
    built = true;
    return { ok: false, failed: [...failed, 'init'], actors: actors.length, loadMs: stats.loadMs };
  });

  // ---- 每帧 ----
  function update(dt) {
    if (!built) return;                 // 资源没到之前空转
    dt = Math.min(Math.max(dt, 0), .1);
    time += dt;
    for (const worker of workers) worker.update(time, dt);
    for (const walker of walkers) walker.update(dt);
    flyer?.update(dt);
    mew?.update(dt);
    for (const m of modules) m.update(dt, time);
  }

  // ---- 射线拾取：返回被碰到的那只精灵 ----
  function pick(raycaster) {
    if (!raycaster || !actors.length) return null;
    // three 的射线不会跳过 invisible 的物体，藏起来的那只（比如没到访的梦幻）要自己滤掉
    const roots = actors.filter(entry => {
      let node = entry.root;
      while (node) { if (!node.visible) return false; node = node.parent; }
      return true;
    }).map(entry => entry.root);
    if (!roots.length) return null;
    const hits = raycaster.intersectObjects(roots, true);
    if (!hits.length) return null;
    let node = hits[0].object;
    while (node) {
      const found = actors.find(entry => entry.root === node);
      if (found) return found;
      node = node.parent;
    }
    return null;
  }

  // ---- 被鼠标碰到：惊跳 + 转向镜头 + 播一段反应动作 ----
  function react(actor) {
    if (!actor) return null;
    const record = registry.get(actor.root);
    if (!record) return null;
    record.actor.reactTo(camera, 0.05, record.react);
    record.actor.play(record.react, .2, 1, true);
    return actor;
  }

  return { group, ready: readySettled, update, pick, react, actors, stats };
}
