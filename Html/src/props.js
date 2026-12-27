// 地面道具 + 散落精灵球
// ---------------------------------------------------------------------------
// 平台上摆三件成品道具（小推车 / 手提包 / 问号盒），地上散落一批精灵球。
// 球是真正的 Rapier 动态刚体：会互相撞、撞台面、撞机器底座、撞道具，
// 鼠标划过时 poke() 会把它拨出去。
//
// 物理复用主循环的 physics.world / physics.R（见 src/physics.js），
// 本模块只往那个世界里加碰撞体，不新建 World，也不改 physics.js。
//
// 尺寸全部是从 assets/scene/shop_v3.glb 的包围盒量出来的（见下方常量注释）。
//
// 对外接口：
//   const props = installProps({ scene, A, world, physics, renderer, camera });
//   props.group     THREE.Group（已 add 到 scene）
//   props.ready     Promise，资源就绪后 resolve（失败也不 reject，只 warn 一次）
//   props.update(dt) 每帧调用：把刚体位姿同步到实例矩阵
//   props.poke(raycaster, strength) 射线拨球，命中返回 true
//   props.balls     [{ mesh, body, radius, instance, type }]
//                   注意：球按类型用 InstancedMesh 渲染（几何/材质全类型共享一份），
//                   mesh 指向该球所属类型的 InstancedMesh，instance 是它在里面的实例号；
//                   单颗球的位姿请用 body.translation() / body.rotation() 读。
//   props.stats     { triangles, balls, colliders, loadMs }
import * as THREE from 'three';
import { loadGLTF } from './assets.js';
import { fitToHeight } from './util.js';
import { mulberry32 } from './art.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// 资源路径按本模块的位置解析（相对 import.meta.url）：
// 这样页面在站点根目录（index.html）还是在 dev/ 下（dev/props.html）都找得到。
const ASSET = (rel) => new URL(rel, import.meta.url).href;

const URLS = {
  cart: ASSET('../assets/props/cart-v5.glb'),
  box: ASSET('../assets/props/box-v5.glb'),
  handbag: ASSET('../assets/props/handbag-v5.glb'),
  display: ASSET('../assets/props/display_props.glb'),
  // 地上的红白球用低模：hi 是 13346 面/颗 × 10 颗 = 13.3 万面，而且主渲染 + transmission + 阴影
  // 三遍都要画（每帧 40 万面）。地上的球在画面里只有几十个像素，lo（1334 面）看不出区别。
  pokeball: ASSET('../assets/ball/pokeball_lo.glb'),
};

// ---------- 场景尺寸（全部实测自 shop_v3.glb）----------
// SP_Deck:  x/z ±3.4,  y ∈ [-0.1, 0]  →  台面正好在 y = 0
const DECK = { top: 0, radius: 3.4, thickness: 0.5, rimR: 3.24, rimH: 0.09, rimSeg: 16 };
// 机器 + 出货托盘的外轮廓：GM_BaseKick x ±0.65 / z ±0.55，GM_Tray 伸到 z=0.87
const MACHINE = { x: 0.72, zBack: -0.60, zFront: 0.95, fenceH: 0.30, fenceT: 0.05 };
// CV_Tower：输送带塔架，站在台面上（x 1.395~1.865, z -1.435~-0.965, 高 1.02）
const TOWER = { x: 1.63, z: -1.20, hx: 0.25, hz: 0.25, h: 1.02 };
// TP_Post：玻璃管的立柱
const POST = { x: 1.62, z: -1.47, hx: 0.022, hz: 0.022, h: 1.70 };

// ---------- 道具摆放 ----------
// height = 摆好之后的高度（米）。相对 2.9 m 高的机器：小推车 ~0.56，手提包 ~0.35，问号盒 ~0.45。
// x/z 是平台坐标（圆心为原点）。托盘正前方（|x| < 0.9 且 z > 0.3）必须留空，扭出来的球要从那儿滚出来。
// mass = 动态刚体的质量（场景里一颗球约 0.012）。没有 mass 的就是静态碰撞体。
// 小推车按现实比例放大到 1.0 m（真实手推车把手高度），问号盒 0.62 m；
// 问号盒和手提包改成真正的动态刚体：球能撞动它们，盒子很重几乎推不动。
const PROP_DEFS = [
  { key: 'cart', url: URLS.cart, height: 1.0, x: -2.20, z: 0.00, ry: 0.25 },
  { key: 'box', url: URLS.box, height: 0.62, x: 2.20, z: 0.35, ry: -0.55, mass: 5.0 },
  // handbag-v5.glb 里除了手提包还有一个"电视与底座"的杂项，只取名为 Empty 的那棵子树
  { key: 'handbag', url: URLS.handbag, height: 0.35, x: -2.60, z: 1.80, ry: 1.25, pick: 'Empty', mass: 0.15,
    // 碰撞盒只算包身，背带（STRAP）和卡片（CARD）摊在地上，不该挡住球
    exclude: /STRAP|CARD/ },
];

// ---------- 散落精灵球 ----------
// 红白球用自己的 pokeball_hi.glb（standard_OpenClose 动画第 0 帧 = 合着）；
// 其余五种来自 display_props.glb（节点名 Pokeball_ultra / great / master / safari / luxury）。
const BALL_DEFS = [
  { key: 'standard', src: 'pokeball', count: 10 },
  { key: 'ultra', src: 'display', count: 4 },
  { key: 'great', src: 'display', count: 3 },
  { key: 'master', src: 'display', count: 3 },
  { key: 'safari', src: 'display', count: 3 },
  { key: 'luxury', src: 'display', count: 3 },
];

// 三堆 + 零散几颗。堆用抖动过的六边形格点，保证初始不重叠。
const CLUSTERS = [
  { x: 2.45, z: -1.15, n: 6, spread: 0.40 },
  { x: -2.65, z: 1.05, n: 6, spread: 0.40 },
  { x: 2.45, z: 1.55, n: 5, spread: 0.34 },
];
const SINGLES = [
  [2.65, -0.55], [-2.95, 0.70], [1.05, 2.75], [-1.95, -1.95], [2.85, 0.90],
  [-2.35, -1.15], [0.55, -2.35], [-1.60, -1.60], [2.30, -1.95],
];

// ---------- 球的物理参数 ----------
// 之前太"轻"：鼠标一划过球就滑出去 0.8 m，看着轻飘飘的。
// 密度、阻尼、摩擦都加大、弹性调小：球更沉、滚两下就停，也不会被弹起来。
// 实测（2026-12，无头浏览器里拨最孤立的那颗球）：阻尼 0.62 时一颗球滚出 0.69 m，还是偏轻；
// 改成下面这组后同样一拨只滚约 0.27 m（球直径 0.2 m 左右），手感是"推一下、顿住"。
const BALL_PHYS = {
  density: 2.4, friction: 0.86, restitution: 0.06,
  linearDamping: 1.25, angularDamping: 2.4,
  radiusScale: [0.93, 1.07],   // 每颗球半径有 ±7% 随机，看起来不那么机械
  maxTilt: 0.30,              // ≤17°，在摩擦系数 0.86 的摩擦锥内，歪着也能停住
};

// ---------- 拨球 ----------
// dv = 划过后给球的速度增量（m/s），up = 向上分量。都比原来小一半以上，
// 再加每颗球 0.35 s 的冷却，避免鼠标停在球上时每帧都被推一遍。
const POKE = { dv: 0.65, up: 0.10, margin: 0.015, cooldown: 0.35 };

// 球的总数（BALL_DEFS 里的 count 加起来）
const TOTAL_BALLS = BALL_DEFS.reduce((s, d) => s + d.count, 0);

const UP = new THREE.Vector3(0, 1, 0);

// 每帧复用的临时量，别在 update / poke 里 new
const _v = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _m4 = new THREE.Matrix4();
const _dummy = new THREE.Object3D();
const _box = new THREE.Box3();

// ============================================================================
// 小工具
// ============================================================================

function trianglesOf(geometry) {
  if (!geometry) return 0;
  const n = geometry.index ? geometry.index.count : (geometry.attributes.position ? geometry.attributes.position.count : 0);
  return n / 3;
}

// 把一棵子树里的网格按材质合并成若干块几何（几何已经烘焙到 root 的局部空间）。
// 成品道具动辄两三百个网格（box-v5 有 347 个），合并后 draw call 能降一个数量级。
function bakeByMaterial(meshes, rootInverse) {
  const byMat = new Map();
  const loose = [];
  for (const o of meshes) {
    if (!o.geometry || !o.material || Array.isArray(o.material)) { loose.push(o); continue; }
    const g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
    for (const k of Object.keys(g.attributes)) {
      if (k !== 'position' && k !== 'normal' && k !== 'uv') g.deleteAttribute(k);
    }
    if (!g.attributes.normal) g.computeVertexNormals();
    if (!g.attributes.uv) {
      g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    }
    g.morphAttributes = {};
    g.applyMatrix4(_m4.multiplyMatrices(rootInverse, o.matrixWorld));
    let list = byMat.get(o.material);
    if (!list) { list = []; byMat.set(o.material, list); }
    list.push(g);
  }
  const parts = [];
  for (const [mat, list] of byMat) {
    const merged = mergeGeometries(list, false);
    if (merged) {
      parts.push({ material: mat, geometry: merged });
    } else {
      for (const g of list) parts.push({ material: mat, geometry: g });
    }
    for (const g of list) g.dispose();
  }
  for (const o of loose) {
    // 多材质网格合不了：几何照样烘到 root 空间，材质数组原样保留（groups 还在）
    const g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
    for (const k of Object.keys(g.attributes)) {
      if (k !== 'position' && k !== 'normal' && k !== 'uv') g.deleteAttribute(k);
    }
    if (!g.attributes.normal) g.computeVertexNormals();
    if (!g.attributes.uv) {
      g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    }
    g.applyMatrix4(_m4.multiplyMatrices(rootInverse, o.matrixWorld));
    parts.push({ material: o.material, geometry: g });
  }
  return parts;
}

// 收集一棵子树里的网格
function collectMeshes(root) {
  const list = [];
  root.traverse(o => {
    if (o.isMesh && o.geometry && o.material) list.push(o);
  });
  return list;
}

// 贴图各向异性 8（和 scene.js 里处理 shop_v3.glb 的做法一致）
function tuneMaterial(mat) {
  const list = Array.isArray(mat) ? mat : [mat];
  for (const m of list) {
    if (!m) continue;
    if (m.map) m.map.anisotropy = 8;
    if (m.normalMap) m.normalMap.anisotropy = 8;
  }
}

// ============================================================================
// 主入口
// ============================================================================

// 注意：这里刻意不是 async —— installProps 必须"立刻"把接口对象交出去，
// 资源在后台加载（ready 这个 promise）。
// 返回的是普通对象：父代理写 "await installProps(...)"（await 对非 thenable
// 直接原样返回）或直接 installProps(...) 都能拿到同一个对象。
export function installProps({ scene, A, world, physics, renderer, camera }) {
  const group = new THREE.Group();
  group.name = 'GroundProps';
  scene.add(group);

  const balls = [];
  const movers = [];                  // 动态道具（问号盒 / 手提包）：每帧把刚体位姿同步回模型
  let clock = 0;                      // 累计时间，给拨球冷却用
  const stats = { triangles: 0, balls: 0, colliders: 0, loadMs: 0 };
  const t0 = (typeof performance !== 'undefined' ? performance.now() : Date.now());

  let settle = () => {};
  const ready = new Promise(res => { settle = res; });

  const api = {
    group,
    ready,
    balls,
    stats,
    // 每帧：把刚体的位置/旋转同步到实例矩阵
    update(dt = 1 / 60) {
      clock += dt;
      for (const m of movers) {
        const t = m.body.translation();
        const r = m.body.rotation();
        m.holder.position.set(t.x, t.y, t.z);
        m.holder.quaternion.set(r.x, r.y, r.z, r.w);
      }
      if (!balls.length) return;
      for (const b of balls) {
        const t = b.body.translation();
        const r = b.body.rotation();
        _dummy.position.set(t.x, t.y, t.z);
        _dummy.quaternion.set(r.x, r.y, r.z, r.w);
        _dummy.scale.setScalar(b.scale);
        _dummy.updateMatrix();
        for (const im of b.instances) im.setMatrixAt(b.instance, _dummy.matrix);
      }
      for (const b of balls) for (const im of b.instances) im.instanceMatrix.needsUpdate = true;
    },
    // 鼠标拨球：射线命中（或贴着）某颗球就沿射线方向给一个冲量，带一点向上分量
    poke(raycaster, strength = 1) {
      if (!balls.length || !raycaster || !raycaster.ray) return false;
      const o = raycaster.ray.origin;
      const d = raycaster.ray.direction;
      let best = -1, bestT = Infinity;
      for (let i = 0; i < balls.length; i++) {
        const b = balls[i];
        const p = b.body.translation();
        const vx = p.x - o.x, vy = p.y - o.y, vz = p.z - o.z;
        const t = vx * d.x + vy * d.y + vz * d.z;
        if (t <= 0) continue;                       // 在射线后面
        const cx = vx - d.x * t, cy = vy - d.y * t, cz = vz - d.z * t;
        const dist = Math.sqrt(cx * cx + cy * cy + cz * cz);
        if (dist <= b.radius + POKE.margin && t < bestT) { bestT = t; best = i; }
      }
      if (best < 0) return false;
      const b = balls[best];
      // 冷却：鼠标停在球上时不会每帧都被推一遍
      if (clock - (b.pokedAt === undefined ? -9 : b.pokedAt) < POKE.cooldown) return false;
      b.pokedAt = clock;
      const m = b.body.mass();
      const s = strength;
      _v.set(d.x * POKE.dv, d.y * POKE.dv, d.z * POKE.dv);
      _v.y += POKE.up;                              // 抬一点，滚起来更自然
      _v.multiplyScalar(m * s);
      b.body.wakeUp();
      // 作用点在球心：先滑出去，摩擦再把它带成滚动（比直接加力矩好预测，不会弹飞）
      b.body.applyImpulse({ x: _v.x, y: _v.y, z: _v.z }, true);
      return true;
    },
  };
  // ---------------- 后台加载 ----------------
  (async () => {
    try {
      await build();
    } catch (e) {
      console.warn('[props] 地面道具加载失败，已降级：' + (e && e.stack ? e.stack : e));
    }
    stats.loadMs = Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0);
    settle(api);
  })();

  return api;

  // ==========================================================================
  // 内部构建流程
  // ==========================================================================
  async function build() {
    // 等物理世界就绪（父代理可能先调 installProps 再 init 物理）
    const ok = await waitPhysics();
    if (!ok) {
      console.warn('[props] 物理世界没起来，地面道具只出模型不出碰撞');
      return;
    }
    const R = physics.R;
    const rapier = physics.world;

    // 台面高度：优先从 shop_v3.glb 的 SP_Deck 量，量不到就用常量 0
    const deckTop = measureDeckTop(world);

    // ---- 1. 道具模型 ----
    const loaded = await Promise.all([
      loadSafe(URLS.cart), loadSafe(URLS.box), loadSafe(URLS.handbag),
      loadSafe(URLS.display), loadSafe(URLS.pokeball),
    ]);
    const [cartGltf, boxGltf, bagGltf, dispGltf, ballGltf] = loaded;

    const propBoxes = [];
    for (let i = 0; i < PROP_DEFS.length; i++) {
      const def = PROP_DEFS[i];
      const gltf = [cartGltf, boxGltf, bagGltf][i];
      if (!gltf) { console.warn('[props] 道具缺失：' + def.key); continue; }
      const root = def.pick ? (gltf.scene.children.find(c => c.name === def.pick) || gltf.scene) : gltf.scene;
      root.updateMatrixWorld(true);

      // 按材质合并（几何烘到 root 空间）
      const meshes = collectMeshes(root);
      const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
      const parts = bakeByMaterial(meshes, inv);

      // 合并后几何的真实包围盒（顶点算的，比"变换后的包围盒"准）
      let gbox = null;
      for (const p of parts) {
        p.geometry.computeBoundingBox();
        gbox = gbox ? gbox.union(p.geometry.boundingBox) : p.geometry.boundingBox.clone();
      }
      if (!gbox) { console.warn('[props] 道具没有网格：' + def.key); continue; }
      const gc = gbox.getCenter(new THREE.Vector3());

      // 把几何挪到原点：这样绕 Y 旋转才是绕道具自己的中心转
      // （fitToHeight 只挪 position，绕原点转会把道具甩出去）
      for (const p of parts) p.geometry.translate(-gc.x, -gc.y, -gc.z);

      const holder = new THREE.Group();
      holder.name = 'Prop_' + def.key;
      let tris = 0;
      for (const p of parts) {
        const m = new THREE.Mesh(p.geometry, p.material);
        m.castShadow = true;
        m.receiveShadow = true;
        tuneMaterial(m.material);
        tris += trianglesOf(m.geometry);
        holder.add(m);
      }
      group.add(holder);

      // 按目标高度缩放，脚底贴台面，x/z 居中到摆放点
      fitToHeight(holder, def.height);
      holder.position.x += def.x;
      holder.position.z += def.z;
      holder.position.y += deckTop;
      holder.rotation.y = def.ry;
      holder.updateMatrixWorld(true);

      // 碰撞盒：道具的包围盒（手提包去掉摊在地上的背带和卡片）
      const hit = [];
      root.traverse(o => {
        if (!o.isMesh || !o.geometry) return;
        if (def.exclude && def.exclude.test(o.name)) return;
        hit.push(o);
      });
      let cbox = null;
      for (const o of hit) {
        o.geometry.computeBoundingBox();
        _box.copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld);
        cbox = cbox ? cbox.union(_box) : _box.clone();
      }
      if (cbox) {
        // root 空间 → holder 局部空间（几何已经按 -gc 平移过，holder 的缩放就是 fitToHeight 的 k）。
        // 以前是拿"旋转后的世界 AABB"当碰撞盒，道具一斜盒子就比实物大一圈；现在用局部盒 + 朝向，贴合实物。
        const k = holder.scale.x;
        cbox.min.sub(gc); cbox.max.sub(gc);
        cbox.min.multiplyScalar(k); cbox.max.multiplyScalar(k);
        const lc = cbox.getCenter(new THREE.Vector3());
        const hs = cbox.getSize(new THREE.Vector3()).multiplyScalar(0.5);
        // 摆球用的世界 AABB：把局部盒 8 个角转到世界再取包围
        const world = new THREE.Box3();
        for (let i = 0; i < 8; i++) {
          _v.set(i & 1 ? cbox.max.x : cbox.min.x, i & 2 ? cbox.max.y : cbox.min.y, i & 4 ? cbox.max.z : cbox.min.z)
            .applyMatrix4(holder.matrixWorld);
          world.expandByPoint(_v);
        }
        const wc = world.getCenter(new THREE.Vector3());
        propBoxes.push({
          minX: world.min.x, maxX: world.max.x,
          minZ: world.min.z, maxZ: world.max.z,
          cx: wc.x, cz: wc.z,
        });
        const shape = R.ColliderDesc.cuboid(Math.max(0.02, hs.x), Math.max(0.02, hs.y), Math.max(0.02, hs.z))
          .setFriction(0.85)
          .setRestitution(0.04);
        if (def.mass) {
          // 动态刚体：刚体原点放在道具底面中心，碰撞盒相对它偏移；质量写在碰撞体上
          const body = rapier.createRigidBody(
            R.RigidBodyDesc.dynamic()
              .setTranslation(holder.position.x, holder.position.y, holder.position.z)
              .setRotation(quatY(def.ry))
              .setLinearDamping(0.9)
              .setAngularDamping(2.2));
          rapier.createCollider(shape.setTranslation(lc.x, lc.y, lc.z).setMass(def.mass), body);
          movers.push({ holder, body, key: def.key });
        } else {
          // 静态碰撞体：位置 / 朝向直接写在碰撞体上
          const c = lc.clone().applyAxisAngle(UP, def.ry).add(holder.position);
          rapier.createCollider(
            shape.setTranslation(c.x, c.y, c.z).setRotation(quatY(def.ry)));
        }
        stats.colliders++;
      }
      stats.triangles += tris;
    }

    // ---- 2. 球模型 ----
    const ballProtos = new Map();   // key -> { parts:[{material, geometry}], unit }
    if (ballGltf) {
      const p = makeStandardBall(ballGltf);
      if (p) ballProtos.set('standard', p);
    }
    if (dispGltf) {
      for (const key of ['ultra', 'great', 'master', 'safari', 'luxury']) {
        const p = makeDisplayBall(dispGltf, key);
        if (p) ballProtos.set(key, p);
      }
    }

    // ---- 3. 摆球 ----
    const rand = mulberry32(20261209);
    const baseR = (A && A.ball && A.ball.r) || 0.105;
    const slots = ballSlots(rand, propBoxes);
    const typeNames = [];
    for (const d of BALL_DEFS) for (let i = 0; i < d.count; i++) typeNames.push(d.key);
    // 类型顺序打散，别让同一种连成一片
    for (let i = typeNames.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      const t = typeNames[i]; typeNames[i] = typeNames[j]; typeNames[j] = t;
    }

    // 按类型建 InstancedMesh（几何和材质全类型共享一份）
    const byType = new Map();
    for (const [key, proto] of ballProtos) {
      const n = typeNames.filter(t => t === key).length;
      if (!n) continue;
      const inst = proto.parts.map(p => {
        const im = new THREE.InstancedMesh(p.geometry, p.material, n);
        im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        im.frustumCulled = false;
        im.count = n;
        im.castShadow = true;
        im.receiveShadow = true;
        tuneMaterial(p.material);
        group.add(im);
        return im;
      });
      byType.set(key, { proto, inst, used: 0 });
    }

    const typeCursor = new Map();
    for (let i = 0; i < slots.length; i++) {
      const slot = slots[i];
      let key = typeNames[i];
      // 该类型的原型没加载成功就换成另一个
      if (!byType.has(key)) {
        const alt = [...byType.keys()];
        if (!alt.length) break;
        key = alt[i % alt.length];
      }
      const entry = byType.get(key);
      const idx = typeCursor.get(key) || 0;
      entry.used = Math.max(entry.used, idx + 1);
      typeCursor.set(key, idx + 1);

      const [rs, re] = BALL_PHYS.radiusScale;
      const radius = baseR * (rs + rand() * (re - rs));
      const unit = entry.proto.unit;                  // 模型自身的半高（1 左右）
      const scale = radius / unit;

      // 初始姿态：随机朝向 + 一部分微微歪着
      const yaw = rand() * Math.PI * 2;
      const tilt = rand() < 0.45 ? rand() * BALL_PHYS.maxTilt : 0;
      const axis = rand() * Math.PI * 2;
      _q.setFromAxisAngle(UP, yaw);
      _q2.setFromAxisAngle(_v.set(Math.cos(axis), 0, Math.sin(axis)), tilt);
      _q.multiply(_q2);

      const y = deckTop + radius + 0.012;
      const body = rapier.createRigidBody(
        R.RigidBodyDesc.dynamic()
          .setTranslation(slot.x, y, slot.z)
          .setRotation({ x: _q.x, y: _q.y, z: _q.z, w: _q.w })
          .setLinearDamping(BALL_PHYS.linearDamping)
          .setAngularDamping(BALL_PHYS.angularDamping)
          .setCcdEnabled(false));                     // 球速不快，不开 CCD
      rapier.createCollider(
        R.ColliderDesc.ball(radius)
          .setDensity(BALL_PHYS.density)
          .setFriction(BALL_PHYS.friction)
          .setRestitution(BALL_PHYS.restitution),
        body);
      body.setAngvel({ x: (rand() - 0.5) * 1.2, y: (rand() - 0.5) * 1.2, z: (rand() - 0.5) * 1.2 }, true);

      balls.push({ mesh: entry.inst[0], instances: entry.inst, instance: idx, body, radius, scale, type: key });
      stats.balls++;
    }
    for (const [, entry] of byType) {
      for (const im of entry.inst) { im.count = entry.used; im.instanceMatrix.needsUpdate = true; }
    }
    // 每种类型的三角面只算一份（几何是共享的）
    for (const [, entry] of byType) stats.triangles += entry.proto.tris;

    // ---- 4. 静态碰撞体 ----
    // 台面：给足厚度，球不会穿到平台下面
    rapier.createCollider(
      R.ColliderDesc.cylinder(DECK.thickness / 2, DECK.radius)
        .setTranslation(0, deckTop - DECK.thickness / 2, 0)
        .setFriction(0.72)
        .setRestitution(0.04));
    stats.colliders++;

    // 台沿：一圈矮墙，球被拨得再远也不会滚下平台
    const seg = DECK.rimSeg;
    const halfW = DECK.rimR * Math.tan(Math.PI / seg) * 1.02;
    for (let i = 0; i < seg; i++) {
      const a = (i / seg) * Math.PI * 2;
      rapier.createCollider(
        R.ColliderDesc.cuboid(halfW, DECK.rimH / 2, 0.04)
          .setTranslation(Math.cos(a) * DECK.rimR, deckTop + DECK.rimH / 2, Math.sin(a) * DECK.rimR)
          .setRotation(quatY(-(a + Math.PI / 2)))
          .setFriction(0.5)
          .setRestitution(0.06));
      stats.colliders++;
    }

    // 机器 + 出货口的护栏：把地面的球挡在机器外面，
    // 免得滚进出货托盘那块、干扰扭蛋流程。
    // 护栏只围不封中间：滑道上的球要从 z=0.5 滚到托盘停点 z=0.71，
    // 护栏在 z=0.95 / x=±0.72，滑道球根本碰不到。
    const fh = MACHINE.fenceH / 2, ft = MACHINE.fenceT / 2;
    const zMid = (MACHINE.zBack + MACHINE.zFront) / 2;
    const zHalf = (MACHINE.zFront - MACHINE.zBack) / 2;
    addBox(rapier, R, 0, deckTop + fh, MACHINE.zBack, MACHINE.x, fh, ft);
    addBox(rapier, R, -MACHINE.x, deckTop + fh, zMid, ft, fh, zHalf);
    addBox(rapier, R, MACHINE.x, deckTop + fh, zMid, ft, fh, zHalf);
    addBox(rapier, R, 0, deckTop + fh, MACHINE.zFront, MACHINE.x, fh, ft);
    stats.colliders += 4;

    // 输送带塔架和管子立柱
    addBox(rapier, R, TOWER.x, deckTop + TOWER.h / 2, TOWER.z, TOWER.hx, TOWER.h / 2, TOWER.hz);
    addBox(rapier, R, POST.x, deckTop + POST.h / 2, POST.z, POST.hx, POST.h / 2, POST.hz);
    stats.colliders += 2;
  }

  // --------------------------------------------------------------------------
  // 等待物理世界
  // --------------------------------------------------------------------------
  async function waitPhysics() {
    for (let i = 0; i < 600; i++) {
      if (physics && physics.world && physics.R) return true;
      await new Promise(r => setTimeout(r, 50));
    }
    return false;
  }

  // --------------------------------------------------------------------------
  // 台面高度
  // --------------------------------------------------------------------------
  function measureDeckTop(w) {
    const deck = w && typeof w.getObjectByName === 'function' ? w.getObjectByName('SP_Deck') : null;
    if (!deck) return DECK.top;
    const b = new THREE.Box3().setFromObject(deck);
    return Math.abs(b.max.y - DECK.top) < 0.02 ? b.max.y : DECK.top;
  }

  // --------------------------------------------------------------------------
  // 球的摆放位置：几堆 + 零散
  // --------------------------------------------------------------------------
  function ballSlots(rand, propBoxes) {
    const out = [];
    const fits = (x, z) => {
      // 机器护栏 / 塔架 / 托盘正前方 / 台沿内侧，都不能摆
      if (Math.abs(x) < MACHINE.x + 0.16 && z > MACHINE.zBack - 0.16 && z < MACHINE.zFront + 0.16) return false;
      if (Math.abs(x) < 0.95 && z > 0.3) return false;
      if (Math.abs(x - TOWER.x) < TOWER.hx + 0.14 && Math.abs(z - TOWER.z) < TOWER.hz + 0.14) return false;
      if (Math.hypot(x, z) > DECK.rimR - 0.16) return false;
      // 道具脚下
      for (const b of propBoxes) {
        if (x > b.minX - 0.16 && x < b.maxX + 0.16 && z > b.minZ - 0.16 && z < b.maxZ + 0.16) return false;
      }
      return true;
    };
    const tooClose = (x, z) => {
      for (const s of out) if (Math.hypot(s.x - x, s.z - z) < 0.225) return true;
      return false;
    };
    // 几堆：抖动过的六边形格点，保证初始不重叠
    for (const c of CLUSTERS) {
      const pts = [];
      const Rr = Math.ceil(Math.sqrt(c.n)) + 2;
      const sp = 0.235;
      for (let q = -Rr; q <= Rr; q++) {
        for (let r = -Rr; r <= Rr; r++) {
          pts.push([(q + r * 0.5) * sp, r * sp * 0.866]);
        }
      }
      pts.sort((a, b) => (a[0] * a[0] + a[1] * a[1]) - (b[0] * b[0] + b[1] * b[1]));
      const rot = rand() * Math.PI * 2;
      const cr = Math.cos(rot), sr = Math.sin(rot);
      let taken = 0;
      for (let i = 0; i < pts.length && taken < c.n; i++) {
        const lx = pts[i][0] + (rand() - 0.5) * 0.07;
        const lz = pts[i][1] + (rand() - 0.5) * 0.07;
        const x = c.x + lx * cr - lz * sr;
        const z = c.z + lx * sr + lz * cr;
        if (!fits(x, z) || tooClose(x, z)) continue;
        out.push({ x, z });
        taken++;
      }
    }
    // 零散几颗
    for (const s of SINGLES) {
      const x = s[0] + (rand() - 0.5) * 0.09;
      const z = s[1] + (rand() - 0.5) * 0.09;
      if (fits(x, z) && !tooClose(x, z)) out.push({ x, z });
    }
    // 还不够就再撒一些（保证球数正好）
    let guard = 0;
    while (out.length < TOTAL_BALLS && guard++ < 2000) {
      const a = rand() * Math.PI * 2;
      const r = 1.25 + rand() * 1.65;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      if (!fits(x, z) || tooClose(x, z)) continue;
      out.push({ x, z });
    }
    return out.slice(0, TOTAL_BALLS);
  }
}

// ============================================================================
// 工具
// ============================================================================

function addBox(world, R, x, y, z, hx, hy, hz, friction = 0.55, restitution = 0.05) {
  world.createCollider(
    R.ColliderDesc.cuboid(hx, hy, hz)
      .setTranslation(x, y, z)
      .setFriction(friction)
      .setRestitution(restitution));
}

function quatY(angle) {
  return { x: 0, y: Math.sin(angle / 2), z: 0, w: Math.cos(angle / 2) };
}

// 把模型烘成一组 { material, geometry }，几何以球心为原点、半高 unit
function makeBallProto(root, meshes) {
  root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const parts = bakeByMaterial(meshes, inv);
  let tris = 0;
  const min = new THREE.Vector3(Infinity, Infinity, Infinity);
  const max = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
  for (const p of parts) {
    tris += trianglesOf(p.geometry);
    p.geometry.computeBoundingBox();
    min.min(p.geometry.boundingBox.min);
    max.max(p.geometry.boundingBox.max);
  }
  const size = max.clone().sub(min);
  const center = min.clone().add(max).multiplyScalar(0.5);
  for (const p of parts) p.geometry.translate(-center.x, -center.y, -center.z);
  return { parts, tris, unit: size.y / 2 || 1, size };
}

// 红白球：pokeball_hi.glb（带 standard_OpenClose 开合动画，第 0 帧 = 合着）
function makeStandardBall(gltf) {
  const root = gltf.scene.getObjectByName('Pokeball_standard') || gltf.scene;
  // 把开合动画停在第 0 帧（合着），再取几何
  if (gltf.animations && gltf.animations.length) {
    const mixer = new THREE.AnimationMixer(root);
    const action = mixer.clipAction(gltf.animations[0]);
    action.play();
    action.paused = true;
    mixer.setTime(0);
  }
  root.updateMatrixWorld(true);
  const meshes = collectMeshes(root);
  if (!meshes.length) return null;
  return makeBallProto(root, meshes);
}

// display_props.glb 里的球：节点名是 "Pokeball_<类型> / scene copy"
function makeDisplayBall(gltf, key) {
  let node = null;
  gltf.scene.traverse(o => {
    if (!node && o.name && o.name.replace(/[ _]+/g, '').startsWith('Pokeball' + key)) node = o;
  });
  if (!node) return null;
  node.updateMatrixWorld(true);
  const meshes = collectMeshes(node);
  if (!meshes.length) return null;
  return makeBallProto(node, meshes);
}

// 加载失败不许抛错：返回 null，降级少几个道具/球
async function loadSafe(url) {
  try {
    return await loadGLTF(url);
  } catch (e) {
    console.warn('[props] 资源加载失败：' + url + ' — ' + (e && e.message ? e.message : e));
    return null;
  }
}
