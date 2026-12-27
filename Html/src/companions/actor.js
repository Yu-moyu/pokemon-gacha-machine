import * as THREE from 'three';
import { clone as cloneSkeleton } from 'three/addons/utils/SkeletonUtils.js';

const v = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

// 步行动画的根骨位移（前进漂移）要抹掉，否则模型会在原地「滑行」。
// 实测：漂移在 'origin' / 'Origin' 这根骨头上，而且前进方向每个模型都不一样
//   雷公 243 walk01  → origin 的 Y  0 → 2.25
//   正电 311 run01  → origin 的 Z  0 → 1
//   电飞鼠 587      → Origin 的 Z  0 → 398.7
// 所以不能写死轴，要自己找出漂移最大的那个轴再钉住。
function stripRootDrift(clip) {
  if (!/run01|walk01/.test(clip.name)) return clip;
  const copy = clip.clone();
  for (const track of copy.tracks) {
    if (!/^(origin|Origin)\.position$/.test(track.name)) continue;
    const values = track.values;
    let axis = -1, best = 0;
    for (let a = 0; a < 3; a++) {
      let min = Infinity, max = -Infinity;
      for (let i = a; i < values.length; i += 3) {
        if (values[i] < min) min = values[i];
        if (values[i] > max) max = values[i];
      }
      const range = max - min;
      if (range > best) { best = range; axis = a; }
    }
    if (axis < 0 || best < 1e-4) continue;     // 本来就没有位移（081 小磁怪）
    const first = values[axis];
    for (let i = axis; i < values.length; i += 3) values[i] = first;
  }
  return copy;
}

// 资源只准备一次：材质调参 + 抹掉步行的根位移 + 统计三角面
export function prepareAsset(asset) {
  if (asset.companion) return asset.companion;
  let rootBone = null;
  let triangles = 0;
  asset.scene.traverse(mesh => {
    if (mesh.isSkinnedMesh && !rootBone) rootBone = mesh.skeleton.bones[0]?.name || null;
    if (!mesh.isMesh) return;
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const material of materials) {
      if (!material) continue;
      if (material.isMeshStandardMaterial) material.envMapIntensity = 0.8;
      for (const property of ['map', 'normalMap', 'roughnessMap', 'metalnessMap']) {
        if (material[property]) material[property].anisotropy = 4;
      }
    }
    const geometry = mesh.geometry;
    const count = geometry.index ? geometry.index.count : (geometry.attributes.position?.count || 0);
    triangles += Math.floor(count / 3);
  });
  const clips = asset.animations.map(clip => stripRootDrift(clip));
  asset.companion = { clips, rootBone, triangles };
  return asset.companion;
}

// 一只精灵：root（世界位姿）→ placement（缩放 / 起跳偏移）→ rig（骨骼）
export class CompanionActor {
  constructor(asset, name, size, { floating = false, first = 'defaultwait01' } = {}) {
    const prepared = prepareAsset(asset);
    this.name = name;
    this.size = size;
    this.root = new THREE.Group();
    this.root.name = name;
    this.rig = cloneSkeleton(asset.scene);
    this.placement = new THREE.Group();
    this.placement.add(this.rig);
    this.root.add(this.placement);
    this.clips = prepared.clips;
    this.mixer = new THREE.AnimationMixer(this.rig);
    this.retiring = [];
    this.targetYaw = 0;
    this.time = 0;
    this.hop = 0;
    this.reactUntil = -1;
    this.reactYaw = 0;
    this.key = null;
    this.action = null;
    this.play(first, 0);
    this.mixer.update(0);
    this.rig.updateMatrixWorld(true);
    this.rig.traverse(mesh => {
      if (mesh.isSkinnedMesh) { mesh.skeleton.update(); mesh.computeBoundingBox(); }
      if (!mesh.isMesh) return;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      // 蒙皮网格动起来以后包围盒会失真，不关掉剔除会凭空消失（成品 focus.js 同样处理）
      mesh.frustumCulled = false;
    });
    const box = new THREE.Box3().setFromObject(this.rig, true);
    const center = box.getCenter(v());
    const extent = box.getSize(v());
    const scale = size / (floating ? Math.max(extent.x, extent.y, extent.z) : extent.y);
    this.placement.scale.setScalar(scale);
    this.rig.position.add(v(-center.x, floating ? -center.y : -box.min.y, -center.z));
  }

  has(key) {
    return this.clips.some(clip => clip.name.includes(key));
  }

  clipFor(key) {
    return this.clips.find(clip => clip.name.includes(key)) || null;
  }

  play(key, fade = 0.3, speed = 1, once = false) {
    // 反应期间不切片段（除了反应本身），否则游走者每帧的 play 会把反应动作顶掉
    if (this.reactUntil > this.time && this.reactClip && key !== this.reactClip) return;
    if (this.key === key) { this.action?.setEffectiveTimeScale(speed); return; }
    const clip = this.clipFor(key);
    if (!clip) {                       // 缺片段不要炸，退回待机
      if (this.key !== null && key !== 'defaultwait01') this.play('defaultwait01', fade, 1, false);
      return;
    }
    this.key = key;
    const next = this.mixer.clipAction(clip);
    this.retiring = this.retiring.filter(entry => entry.action !== next);
    const old = this.action;
    next.reset().setEffectiveWeight(1).setEffectiveTimeScale(speed);
    next.setLoop(once ? THREE.LoopOnce : THREE.LoopRepeat, once ? 1 : Infinity);
    next.clampWhenFinished = once;
    next.play();
    if (old && old !== next && fade > 0) {
      next.crossFadeFrom(old, fade, false);
      this.retiring.push({ action: old, until: this.mixer.time + fade });
    } else old?.stop();
    this.action = next;
  }

  // 被鼠标碰到：跳一下、转向镜头、播一段反应动作
  reactTo(camera, hopHeight = 0.06, clip = null) {
    this.reactUntil = this.time + 1.9;
    this.hopHeight = hopHeight;
    if (clip) this.reactClip = clip;
    if (camera) {
      this.reactYaw = Math.atan2(camera.position.x - this.root.position.x, camera.position.z - this.root.position.z);
    }
    return this;
  }

  update(dt) {
    this.time += dt;
    this.mixer.update(dt);
    this.retiring = this.retiring.filter(entry => {
      if (this.mixer.time < entry.until) return true;
      entry.action.stop();
      return false;
    });
    if (this.time < this.reactUntil) {
      this.targetYaw = this.reactYaw;
      const k = 1 - (this.reactUntil - this.time) / 1.9;
      this.hop = Math.sin(Math.min(1, k) * Math.PI) * (this.hopHeight || 0.05);
    } else if (this.hop) {
      this.hop = 0;
    }
    this.placement.position.y = this.hop;
    const delta = Math.atan2(Math.sin(this.targetYaw - this.root.rotation.y), Math.cos(this.targetYaw - this.root.rotation.y));
    this.root.rotation.y += delta * (1 - Math.exp(-dt * 7));
  }
}
