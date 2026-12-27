import * as THREE from 'three';

// 1) 枢轴：把一组物体挂到共同转轴上（转动把手、搅拌桨、出货门都要用）
export function makePivot(scene, name, pos) {
  const pivot = new THREE.Group();
  pivot.name = name;
  pivot.position.copy(pos);
  scene.add(pivot);
  pivot.updateMatrixWorld(true);
  return pivot;
}
export function attachToPivot(pivot, objs) {
  for (const o of objs) pivot.attach(o);
}

// 2) 缓动 + 补间
export const easeInOut = k => (k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2);
export const easeOutBack = k => {
  const c1 = 1.70158, c3 = c1 + 1;
  return 1 + c3 * Math.pow(k - 1, 3) + c1 * Math.pow(k - 1, 2);
};
export function tween(dur, onUpdate, onDone) {
  const t0 = performance.now();
  (function step(now) {
    const k = Math.min(1, (now - t0) / (dur * 1000));
    onUpdate(k);
    if (k < 1) requestAnimationFrame(step);
    else if (onDone) onDone();
  })(performance.now());
}

// 3) 射线点击
const ray = new THREE.Raycaster();
const mouse = new THREE.Vector2();
export function pick(event, camera, targets, dom) {
  const r = dom.getBoundingClientRect();
  mouse.x = ((event.clientX - r.left) / r.width) * 2 - 1;
  mouse.y = -((event.clientY - r.top) / r.height) * 2 + 1;
  ray.setFromCamera(mouse, camera);
  const hit = ray.intersectObjects(targets, true);
  return hit.length ? hit[0] : null;
}

// 4) 相机补间（位置 / 注视点 / FOV 一起插值）
export function tweenCamera(camera, state, to, dur, onDone) {
  const p0 = camera.position.clone(), t0 = state.target.clone(), f0 = camera.fov;
  tween(dur, k => {
    const e = easeInOut(k);
    camera.position.lerpVectors(p0, to.pos, e);
    state.target.lerpVectors(t0, to.target, e);
    camera.fov = f0 + (to.fov - f0) * e;
    camera.updateProjectionMatrix();
    camera.lookAt(state.target);
  }, onDone);
}

// 5) 阻尼弹簧（罩内球翻滚、卡牌回弹都用它）
export class Spring {
  constructor(stiffness = 60, damping = 8) { this.k = stiffness; this.c = damping; this.x = 0; this.v = 0; this.target = 0; }
  update(dt) {
    const a = -this.k * (this.x - this.target) - this.c * this.v;
    this.v += a * dt; this.x += this.v * dt; return this.x;
  }
}

// —— 下面几个是后面阶段会用到的补充工具 ——

// 6) 按包围盒把物体缩放到指定高度，脚底对齐 y=0，并在 x/z 上居中。
// maxExtent：最长的那条边也不许超过它（趴着的宽体模型只按高度算会撑出去一截）。
export function fitToHeight(obj, height, maxExtent = Infinity) {
  obj.updateMatrixWorld(true);
  // SkinnedMesh 的 boundingBox 是缓存的，SkeletonUtils.clone 还会把它连同源模型一起复制过来。
  // 源模型只要在别处量过一次（开球特写就量过），克隆体就永远拿着那个姿势的框 —— 绑定姿势和
  // 待机姿势差很多的模型（凤凰 / 烈空坐）会一个撑出画窗、一个缩成一个点。量之前必须作废。
  obj.traverse(o => { if (o.isSkinnedMesh) o.boundingBox = null; });
  const box = new THREE.Box3().setFromObject(obj);
  const size = new THREE.Vector3();
  box.getSize(size);
  const k = Math.min(height / (size.y || 1), maxExtent / (Math.max(size.x, size.y, size.z) || 1));
  obj.scale.multiplyScalar(k);
  obj.updateMatrixWorld(true);
  const box2 = new THREE.Box3().setFromObject(obj);
  const c = box2.getCenter(new THREE.Vector3());
  obj.position.x -= c.x;
  obj.position.z -= c.z;
  obj.position.y -= box2.min.y;
  return obj;
}

// 7) 线性插值 / 限幅
export const lerp = (a, b, k) => a + (b - a) * k;
export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

// 8) 精灵球实例化：低模有 6 个材质 → 6 个 InstancedMesh，共用同一份矩阵
export function makeBallInstances(loGltf, max) {
  const meshes = [];
  loGltf.scene.traverse(o => { if (o.isMesh) meshes.push(o); });
  const group = new THREE.Group();
  group.name = 'BallInstances';
  const inst = meshes.map(m => {
    const im = new THREE.InstancedMesh(m.geometry, m.material, max);
    im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    im.frustumCulled = false;
    im.count = 0;
    im.castShadow = true;
    group.add(im);
    return im;
  });
  const dummy = new THREE.Object3D();
  return {
    group,
    meshes: inst,
    // 第 i 颗球：位置 / 朝向 / 半径
    set(i, pos, quat, radius) {
      dummy.position.copy(pos);
      dummy.quaternion.copy(quat);
      dummy.scale.setScalar(radius);      // 低模半径已经是 1.0
      dummy.updateMatrix();
      for (const im of inst) im.setMatrixAt(i, dummy.matrix);
    },
    commit(n) {
      for (const im of inst) { im.count = n; im.instanceMatrix.needsUpdate = true; }
    },
  };
}
