// ============================================================================
// 野外游走宝可梦：皮卡丘(025) / 雷伊布(135) / 卡拉卡拉(104)
// ----------------------------------------------------------------------------
// 状态机、routine 列表、片段时长、转向阈值、跑走概率、候选节点选择：
//   全部抄自成品 D:/Pokemon/web/src/wildlife-companions.js 的 WanderingCompanion
// 路径：成品的草地环路 MEADOW_PATH 换成我们的小平台外侧湿地面环路（下面 LOOP）
// 尺寸按现实比例：皮卡丘 0.4 m / 雷伊布 0.8 m / 卡拉卡拉 0.4 m
// ============================================================================
import * as THREE from 'three';
import { loadGLTF } from '../assets.js';
import { CompanionActor, prepareAsset } from './actor.js';

const v = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const pick = list => list[Math.floor(Math.random() * list.length)];
const rand = (a, b) => a + Math.random() * (b - a);
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));

// 平台 SP_Deck 台面 y = 0；平台外的湿地面 y = -0.11（space.js 的 GROUND_Y）
const GROUND_Y = -0.11;

// 成品 MEADOW_PATH 的缩放比：成品机器球罩中心 y=6.15，我们是 1.53（space.js: S = 0.29）
const SCALE = 0.29;

// ---------- 片段表（名字实测自各自 GLB，用 includes 匹配）----------
// 025 / 135 是一套；104（卡拉卡拉）是另一套，名字完全不同。
const SPECIES = {
  pikachu: {
    wait: 'defaultwait01',
    walk: 'walk01',
    run: 'run01',
    idles: ['defaultidle01', 'defaultidle02', 'notice01', 'refresh01', 'glad01'],
    eat: ['eat01_start', 'eat01_loop', 'eat01_end'],
    rest: ['rest01_start', 'rest01_loop', 'rest01_end'],
    sleep: ['sleep01_start', 'sleep01_loop', 'sleep01_end'],
    glad: 'glad01', notice: 'notice01', roar: 'roar01', refresh: 'refresh01',
    routines: ['explore', 'happy', 'hop', 'refresh', 'eat', 'rest', 'sleep'],
  },
  jolteon: {
    wait: 'defaultwait01',
    walk: 'walk01',
    run: 'run01',
    idles: ['defaultidle01', 'defaultidle02', 'notice01', 'refresh01', 'glad01'],
    eat: ['eat01_start', 'eat01_loop', 'eat01_end'],
    rest: ['rest01_start', 'rest01_loop', 'rest01_end'],
    sleep: ['sleep01_start', 'sleep01_loop', 'sleep01_end'],
    glad: 'glad01', notice: 'notice01', roar: 'roar01', refresh: 'refresh01',
    routines: ['explore', 'alert', 'hop', 'refresh', 'eat', 'rest', 'sleep'],
  },
  cubone: {
    wait: 'kw01_wait01',
    walk: 'fi20_walk01',
    run: 'fi21_run01',
    idles: ['kw33_moveC01', 'kw32_happyB01', 'fi01_wait01'],
    eat: ['kw50_eatA01', 'kw50_eatB01', 'kw50_eatC01'],
    sleep: ['kw20_drowseA01', 'kw20_drowseB01', 'kw20_drowseC01'],
    glad: 'kw32_happyB01',
    routines: ['explore', 'bone-play', 'happy', 'eat', 'sleep'],
  },
};

// ---------- 环路：平台外侧湿地面上的闭合环（关键点 x,z，半径 5.3~8.1 m）----------
// 绕开平台（SP_Deck 半径 3.4）和输送带（CV_Belt: x ∈ [-6.6,1.42], z ∈ [-1.38,-1.02]）：
// 带子只到 x=-6.6 / x=1.42，所以环在左边 x=-7.9 处、 右边 x=5.6 处穿过去。
const LOOP = [
  [ 0.00,  5.30],   // 0 正前
  [ 4.60,  3.40],   // 1 右上
  [ 5.60, -0.60],   // 2 右（输送带右端 x=1.42 之外）
  [ 4.40, -4.40],   // 3 右后
  [ 0.00, -5.40],   // 4 正后
  [-5.00, -3.80],   // 5 左后
  [-7.90, -1.60],   // 6 最左（输送带左端 x=-6.6 之外）
  [-7.20,  1.60],   // 7 左前
  [-4.40,  4.20],   // 8 左上
];
// 成品把 MEADOW_PATH 分成「近处常出现」和「18% 概率长途」两组，这里照搬分组逻辑
const NEAR_NODES = [0, 1, 2, 7, 8];
const FAR_NODES  = [3, 4, 5, 6];

// 车道偏移：成品 ±0.65（皮卡丘 -0.65 / 雷伊布 +0.65 / 卡拉卡拉 0），
// 按我们的尺度（0.29）缩到 ±0.3，径向偏移，三只互不叠在一起
const LANE = { pikachu: -0.3, jolteon: 0.3, cubone: 0 };

// 成品里按「距离」筛候选节点用的 8 单位 → 8 * 0.29 ≈ 2.4 m
const NODE_MIN_DIST = 2.4;
// 成品 nearestFriend(18) / nearestFriend(9) → 18*0.29 ≈ 5.2 m / 9*0.29 ≈ 2.6 m
const FRIEND_RANGE = 5.2;
const FRIEND_NEAR = 2.6;

// ---------- 每只的配置 ----------
const CONFIGS = [
  { id: '025', kind: 'pikachu', name: '皮卡丘 / 平台外游走', size: 0.4,
    walkClip: 'walk01', runClip: 'run01', first: 'defaultwait01', start: 0, delay: 0 },
  { id: '135', kind: 'jolteon', name: '雷伊布 / 平台外游走', size: 0.8,
    walkClip: 'walk01', runClip: 'run01', first: 'defaultwait01', start: 2, delay: 1.5 },
  { id: '104', kind: 'cubone', name: '卡拉卡拉 / 平台外游走', size: 0.4,
    walkClip: 'fi20_walk01', runClip: 'fi21_run01', first: 'kw01_wait01', start: 8, delay: 3 },
];

// ============================================================================
// 步速：按片段时长反推
// ----------------------------------------------------------------------------
// actor.js 把步行动画里的「根骨前进位移」钉掉了（原地动画），所以模型必须
// 按这段位移原本的速率前进，否则脚会打滑。
// 位移写在骨骼局部空间 → 乘上骨骼的世界缩放才是米。
// 实测（GLB 原始数据）：
//   025 walk01 根位移 0.60 模型单位 / 2.033 s   run01 1.902 / 0.833 s
//   135 walk01 根位移 0.60 模型单位 / 1.633 s   run01 1.400 / 0.700 s
//   104 fi20_walk01 根位移 40 单位 / 2.033 s   fi21_run01 75 / 1.033 s  ← 脏数据
// ============================================================================
function strideMeters(asset, actor, clipKey) {
  const clip = asset.animations && asset.animations.find(c => c.name.includes(clipKey));
  if (!clip) return 0;
  const track = clip.tracks.find(t => /^(origin|Origin)\.position$/i.test(t.name));
  if (!track) return 0;
  // 每个轴的位移范围取最大（前进方向各模型不一样）
  let range = 0;
  for (let a = 0; a < 3; a++) {
    let min = Infinity, max = -Infinity;
    for (let i = a; i < track.values.length; i += 3) {
      if (track.values[i] < min) min = track.values[i];
      if (track.values[i] > max) max = track.values[i];
    }
    range = Math.max(range, max - min);
  }
  if (!(range > 0)) return 0;
  // 骨骼世界缩放 = 模型内部节点缩放 × actor 的 placement 缩放
  actor.rig.updateMatrixWorld(true);
  const bones = (actor.rig.skeleton && actor.rig.skeleton.bones) || [];
  const bone = bones.find(b => /^(origin|Origin)$/i.test(b.name)) || bones[0];
  let worldScale = 1;
  if (bone) {
    const scale = new THREE.Vector3();
    bone.matrixWorld.decompose(new THREE.Vector3(), new THREE.Quaternion(), scale);
    worldScale = Math.max(Math.abs(scale.x), Math.abs(scale.y), Math.abs(scale.z));
  }
  return range * worldScale;
}

// 步幅必须是身体尺寸的同量级（0.2~1.5 个身高 / 每个片段周期）。
// 这一族 GLB 的根位移不可靠：「MOVE ENTIRE CHARACTER」节点把骨骼单独放大了
// 1.2~2.0 倍，网格却是另外缩放的，所以换算出来的步幅会是身高的 3 倍（皮卡丘：
// 0.6 骨骼单位 × 2.0047 = 1.2 m，身高才 0.4 m）；卡拉卡拉更夸张
// （fi20_walk01 根位移 40 骨骼单位，而它模型内部节点缩放只有 0.01）。
// 落在合理区间外就说明这段位移是脏数据，改用按成品相对步速估出来的步幅。
function locomotionSpeeds(asset, actor, cfg) {
  const duration = key => {
    const clip = asset.animations && asset.animations.find(c => c.name.includes(key));
    return (clip && clip.duration) || 1.5;
  };
  const speedOf = (clipKey, fallbackStride) => {
    const stride = strideMeters(asset, actor, clipKey);
    if (stride >= actor.size * 0.2 && stride <= actor.size * 2.5) return stride / duration(clipKey);
    return fallbackStride / duration(clipKey);
  };
  return {
    // 回退步幅按成品的相对步速给：走 1.25 个身高 / 周期、跑 1.15 个身高 / 周期。
    // 成品的相对步速：walkSpeed 1.375 ÷ 身高 2.2 = 0.62 身高/秒（× 2.033 s = 1.27 身高/周期），
    // runSpeed 3.1 ÷ 2.2 = 1.41 身高/秒（× 0.833 s = 1.17 身高/周期）。
    walkSpeed: speedOf(cfg.walkClip, actor.size * 1.25),
    runSpeed: speedOf(cfg.runClip, actor.size * 1.15),
  };
}

// ============================================================================
// 游走者：抄自成品 wildlife-companions.js 的 WanderingCompanion
// ============================================================================
class Wanderer {
  constructor(actor, { species, walkSpeed, runSpeed, startYaw = 0, delay = 0, peers = () => [] }) {
    this.actor = actor;
    this.species = species;
    this.peers = peers;
    this.clips = SPECIES[species];
    this.walkSpeed = walkSpeed * 1.25;      // 成品的写法：walkSpeed * 1.25
    this.runSpeed = runSpeed;
    this.lane = LANE[species];
    // 环路节点：基础关键点 + 径向车道偏移
    this.nodes = LOOP.map(([x, z]) => {
      const len = Math.hypot(x, z) || 1;
      const r = len + this.lane;
      return v(x / len * r, GROUND_Y, z / len * r);
    });
    this.start = CONFIGS.find(c => c.kind === species).start;
    this.node = this.start;
    this.destination = this.node;
    this.direction = species === 'jolteon' ? -1 : 1;
    this.visits = 0;
    this.lastRoutine = '';
    this.velocity = 0;
    this.queue = [];
    this.task = { kind: 'wait', time: delay + rand(.5, 2) };
    this.target = v();
    this.offset = v();
    actor.root.position.copy(this.nodes[this.start]);
    actor.root.rotation.y = actor.targetYaw = startYaw;
    this.has = key => actor.clips.some(clip => clip.name.includes(key));
  }

  duration(key) {
    const clip = this.actor.clips.find(c => c.name.includes(key));
    return (clip && clip.duration) || 1.5;
  }

  // 先赶到某个不同的地方，再在那儿做一件-species 的事；
  // 同一只不会连着做两个相同的 routine。
  plan() {
    const count = this.nodes.length;
    const candidates = Math.random() < .18 ? FAR_NODES : NEAR_NODES;
    let choices = candidates.filter(i => this.nodes[i].distanceTo(this.actor.root.position) > NODE_MIN_DIST);
    if (!choices.length) choices = candidates.filter(i => i !== this.node);
    let destination = pick(choices);
    // 附近的朋友可能吸引它过去（走同一条安全环路）
    const friend = this.nearestFriend(FRIEND_RANGE);
    if (friend && friend.node !== this.node && Math.random() < .22) destination = friend.node;
    const clockwise = (destination - this.node + count) % count;
    const anticlockwise = (this.node - destination + count) % count;
    this.direction = clockwise <= anticlockwise ? 1 : -1;
    this.destination = destination;
    const legs = [];
    if (this.actor.root.position.distanceTo(this.nodes[this.node]) > .15) legs.push(this.node);
    let index = this.node;
    while (index !== destination) {
      index = (index + this.direction + count) % count;
      legs.push(index);
    }
    for (const node of legs) {
      const run = this.species === 'jolteon' ? Math.random() < .6 : Math.random() < .35;
      this.queue.push({ kind: 'turn', at: this.nodes[node].clone() }, { kind: 'move', run, node });
    }
    this.queue.push({ kind: 'arrive', time: .1 });
  }

  nearestFriend(range) {
    let nearest = null, distance = range;
    for (const other of this.peers()) {
      if (other === this) continue;
      const d = this.actor.root.position.distanceTo(other.actor.root.position);
      if (d < distance) { distance = d; nearest = other; }
    }
    return nearest;
  }

  activity() {
    this.visits++;
    const c = this.clips, steps = [];
    const once = key => { if (this.has(key)) steps.push({ kind: 'once', key, time: this.duration(key) }); };
    const hold = (key, time) => { if (this.has(key)) steps.push({ kind: 'hold', key, time }); };
    const sequence = (keys, time) => { if (!keys) return; once(keys[0]); hold(keys[1], time); once(keys[2]); };
    const friend = this.nearestFriend(FRIEND_NEAR);
    if (friend) {
      steps.push({ kind: 'look', at: friend.actor.root.position.clone(), time: .75 });
      once(this.species === 'cubone' ? c.glad : (this.species === 'pikachu' ? c.glad : c.notice));
    }
    // routine 列表按 species 固定；不重复上一种；sleep 三次里才轮到一次
    const routine = pick(c.routines.filter(key => key !== this.lastRoutine && (key !== 'sleep' || this.visits % 3 === 0)));
    this.lastRoutine = routine;
    this.actor.root.userData.routine = routine;
    if (routine === 'explore') {
      // 原地四处看看
      const yaw = this.actor.root.rotation.y + rand(-.9, .9);
      steps.push({ kind: 'look', at: this.actor.root.position.clone().add(v(Math.sin(yaw) * 1.2, 0, Math.cos(yaw) * 1.2)), time: 1 });
      once(pick(c.idles));
    } else if (routine === 'bone-play') {
      // 卡拉卡拉：摆骨头 → 挥两下 → 开心
      once('kw33_moveC01'); once('ba20_buturi01'); once('kw32_happyB01');
    } else if (routine === 'happy') once(c.glad);
    else if (routine === 'alert') { once(c.notice); once(c.roar); }
    else if (routine === 'refresh') once(c.refresh);
    else if (routine === 'eat') sequence(c.eat, rand(2, 4));
    else if (routine === 'rest') sequence(c.rest, rand(3, 6));
    else if (routine === 'sleep') sequence(c.sleep, rand(4, 7));
    else if (routine === 'hop') {
      once('jumpup01_start'); hold('jumpup01_loop', .12);
      once('jumpdown01_start'); hold('jumpdown01_loop', .12); once('land02');
    }
    hold(c.wait, rand(.5, 1.4));
    this.queue.push(...steps);
  }

  update(dt) {
    const actor = this.actor, task = this.task;
    actor.root.userData.activity = task.kind === 'move' ? (task.run ? 'run' : 'walk') : (task.key || task.kind);
    if (task.kind === 'arrive') {
      this.velocity = 0;
      this.activity(); this.next();
    } else if (task.kind === 'turn' || task.kind === 'look') {
      const desired = Math.atan2(task.at.x - actor.root.position.x, task.at.z - actor.root.position.z);
      actor.targetYaw = desired;
      actor.play(task.kind === 'look' ? this.clips.wait : this.clips.walk, .3, task.kind === 'look' ? 1 : .55);
      this.target.copy(task.at);
      task.elapsed = (task.elapsed || 0) + dt;
      if (task.kind === 'look' ? task.elapsed >= task.time : Math.abs(wrap(desired - actor.root.rotation.y)) < .25 || task.elapsed > 1.4) this.next();
    } else if (task.kind === 'move') {
      const speed = task.run ? this.runSpeed : this.walkSpeed;
      const offset = this.offset.copy(this.target).sub(actor.root.position).setY(0);
      const distance = offset.length();
      const heading = Math.atan2(offset.x, offset.z);
      const turnFactor = Math.max(.2, Math.cos(wrap(heading - actor.root.rotation.y)));
      // 每一段都缓入缓出；动画速率跟着实际行进速度 → 脚不打滑
      this.velocity = THREE.MathUtils.damp(this.velocity, speed * Math.min(1, .2 + distance) * turnFactor, 5, dt);
      actor.play(task.run ? this.clips.run : this.clips.walk, .3, Math.max(.2, this.velocity / speed));
      const step = Math.min(distance, this.velocity * dt);
      if (distance > 1e-3) {
        actor.targetYaw = Math.atan2(offset.x, offset.z);
        actor.root.position.addScaledVector(offset.normalize(), step);
      }
      if (distance < .05) { actor.root.position.copy(this.target); this.node = task.node; this.velocity = 0; this.next(); }
    } else {
      // 片段缺了不要炸：actor.play 自己会退回 defaultwait01
      actor.play(task.key || this.clips.wait, .35, 1, task.kind === 'once');
      if ((task.time -= dt) <= 0) this.next();
    }
    actor.update(dt);
  }

  next() {
    if (!this.queue.length) this.plan();
    this.task = this.queue.shift();
  }
}

// ============================================================================
// 对外接口
// ============================================================================
export function installWildlife({ group, scene, camera, noDepth } = {}) {
  // group 没给就自己建一个挂到场景里
  const parent = group || (() => {
    const g = new THREE.Group();
    g.name = 'Wildlife / 野外游走宝可梦';
    if (scene) scene.add(g);
    return g;
  })();

  const actors = [];                       // 对外：{ root, name, kind }
  const wanderers = [];
  const failed = [];
  const stats = { triangles: 0, actors: 0, loadMs: 0 };
  let built = false;

  // 资源路径按模块自身的位置算（和 companions/index.js 一样）
  const assetUrl = id => new URL('../../assets/companions/' + id + '.glb', import.meta.url).href;

  const ready = (async () => {
    const t0 = performance.now();
    for (const cfg of CONFIGS) {
      try {
        const asset = await loadGLTF(assetUrl(cfg.id));
        const prepared = prepareAsset(asset);
        const actor = new CompanionActor(asset, cfg.name, cfg.size, { floating: false, first: cfg.first });
        parent.add(actor.root);
        stats.triangles += prepared.triangles;
        actors.push({ root: actor.root, name: cfg.name, kind: cfg.kind, actor });
        stats.actors = actors.length;
        const speeds = locomotionSpeeds(asset, actor, cfg);
        // 起始朝向 = 沿环路走到下一个节点的方向
        const nodes = LOOP.map(([x, z]) => {
          const len = Math.hypot(x, z) || 1;
          const r = len + LANE[cfg.kind];
          return v(x / len * r, GROUND_Y, z / len * r);
        });
        const from = nodes[cfg.start], to = nodes[(cfg.start + 1) % nodes.length];
        const startYaw = Math.atan2(to.x - from.x, to.z - from.z);
        wanderers.push(new Wanderer(actor, {
          species: cfg.kind,
          walkSpeed: speeds.walkSpeed,
          runSpeed: speeds.runSpeed,
          startYaw,
          delay: cfg.delay,
          peers: () => wanderers,
        }));
      } catch (e) {
        failed.push(cfg.id);
        console.warn('[wildlife] ' + cfg.id + '.glb 加载失败，这一只先不出现：', (e && e.message) || e);
      }
    }
    built = true;
    stats.loadMs = Math.round(performance.now() - t0);
    stats.actors = actors.length;
    return { ok: failed.length === 0, failed, actors: actors.length, loadMs: stats.loadMs };
  })();

  // 任何失败都不许 reject：ready 永远 resolve（失败信息在 resolve 的值里）
  const readySettled = ready.catch(e => {
    console.warn('[wildlife] 初始化时出错，已跳过部分精灵：', (e && e.message) || e);
    built = true;
    return { ok: false, failed: failed.concat('init'), actors: actors.length, loadMs: stats.loadMs };
  });

  function update(dt, time) {          // time 备用：目前用 dt 就够
    if (!built) return;                  // 资源没到之前空转
    dt = Math.min(Math.max(dt, 0), .1);
    for (const w of wanderers) w.update(dt);
  }

  // camera / noDepth 留着和 index.js 的安装接口一致：
  // 这三只在平台外，和平台上的宝可梦一样应该参与景深，所以不进 noDepth。
  return { group: parent, ready: readySettled, update, actors, stats };
}
