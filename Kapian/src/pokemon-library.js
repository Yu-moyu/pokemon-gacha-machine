import * as THREE from 'three';
import { clone as cloneSkeleton } from 'three/addons/utils/SkeletonUtils.js';
import { createAssetLoader } from './asset-loader.js';
import { prepareSuicuneDisplay } from './suicune-display.js';
import { prepareVineDisplay } from './vine-display.js';
import { pickCardClips } from './pokemon-animation-policy.js';
import { applyCollectionEffects, cloneStyledMaterial } from './collection-effects.js';
import { measureModelBounds, measureBodyFrame } from './card-framing.js';

// Extracted verbatim from the gashapon project's src/focus.js (PokemonLibrary),
// with the machine-only dependencies removed. Materials, textures, animations,
// shiny shaders and card framing are unchanged.
export class PokemonLibrary {
  constructor(manifest) {
    this.entries = manifest;
    this.cache = new Map();
    this.framingCache = new Map();
    this.loader = createAssetLoader();
  }

  random(shiny = false) {
    const pool = this.entries.filter((item) => item.shiny === shiny);
    return pool[Math.floor(Math.random() * pool.length)];
  }

  entry(id) {
    return this.entries.find((item) => String(item.id) === String(id));
  }

  cachedIds() {
    return [...this.cache.keys()];
  }

  // Dropping the cached source frees its GPU buffers; any clone still on
  // screen keeps its own references and simply re-uploads on the next frame.
  release(id) {
    const cached = this.cache.get(String(id));
    this.cache.delete(String(id));
    this.framingCache.delete(String(id));
    cached?.then((gltf) => gltf.scene.traverse((object) => {
      object.geometry?.dispose();
      for (const material of [].concat(object.material)) {
        material.map?.dispose();
        material.dispose();
      }
    })).catch(() => {});
  }

  async instantiate(id) {
    const entry = this.entry(id);
    if (!entry) throw new Error(`找不到编号 ${id} 的宝可梦`);
    if (!this.cache.has(entry.id)) {
      this.cache.set(entry.id, this.loader.loadAsync(`./assets/${entry.file}`).catch((error) => {
        this.cache.delete(entry.id);
        throw error;
      }));
    }
    const gltf = await this.cache.get(entry.id);
    const source = cloneSkeleton(gltf.scene);
    const bodyOnly=['480','481','482'].includes(String(entry.dex||entry.id).replace('-shiny','').padStart(3,'0'));
    if(bodyOnly)source.traverse(o=>{if(o.isMesh)o.userData.frameWithoutTail=true;});
    // The curled-up alternative is not part of the standing/interaction poses.
    if (String(entry.dex || entry.id).replace('-shiny','').padStart(3,'0') === '027') {
      const alternate=[];source.traverse(o=>{if(o.isMesh && /_roll_mesh/i.test(o.name))alternate.push(o);});alternate.forEach(o=>o.removeFromParent());
    }
    const materials = new Map();
    source.traverse((object) => {
      if (!object.isMesh) return;
      // Warm-up renders cache SkinnedMesh bounds in the bind pose. Small facial
      // meshes (e.g. Ekans' eyes) then move far outside those bounds in idle poses
      // and disappear when zooming/rotating. The observation/card viewer only
      // shows one character: keep its animated parts drawn without per-frame
      // CPU skinning to rebuild bounds. Factory/background culling is unchanged.
      if (object.isSkinnedMesh) object.frustumCulled = false;
      const cloneMaterial = (material) => {
        if (!materials.has(material)) materials.set(material, cloneStyledMaterial(material));
        return materials.get(material);
      };
      object.material = Array.isArray(object.material) ? object.material.map(cloneMaterial) : cloneMaterial(object.material);
    });
    const wrapper = new THREE.Group();
    wrapper.name = `${entry.name} / display`;
    wrapper.add(source);
    source.rotation.y = -(entry.viewYaw || 0);
    source.updateMatrixWorld(true);
    const repaired = prepareSuicuneDisplay(source, gltf.animations, entry);
    const animations = prepareVineDisplay(source, repaired?.animations || gltf.animations, entry);
    const animation = repaired?.animation || animations.find((clip) => clip.name === entry.animation) || animations[0];
    // Centre and size on the posed body (median / percentiles of skinned vertices), so
    // tails never pull the body off-centre and coiled poses (Rayquaza) are measured as shown.
    let center, size, floor;
    const cachedFrame = this.framingCache.get(entry.id);
    await new Promise(resolve => setTimeout(resolve, 0));
    const body = cachedFrame?.body || (repaired?.bounds ? null : measureBodyFrame(source, animation));
    if (body) {
      center = body.center; size = body.size; floor = body.center.y;
    } else {
      const box = repaired?.bounds || new THREE.Box3().setFromObject(source);
      center = box.getCenter(new THREE.Vector3()); size = box.getSize(new THREE.Vector3()); floor = box.min.y;
    }
    source.position.sub(new THREE.Vector3(center.x, floor, center.z));
    const target = entry.sizeClass === 'large' || entry.size_class === '大体型' ? 1.7 : 1.35;
    const scale = target / Math.max(size.x, size.y, size.z, 0.01);
    wrapper.scale.setScalar(scale);
    wrapper.userData.displayScale = scale;
    wrapper.userData.bodyHeight = body ? size.y / 1.06 : size.y;
    wrapper.userData.updateEffects = await applyCollectionEffects(source, entry);
    // Frame the resting body, not the union of every attack/jump pose: the latter
    // makes the ordinary portrait tiny. Expressive actions may extend past the art window.
    const actions = pickCardClips(animations);
    wrapper.userData.cardAnimation = animation;
    wrapper.userData.cardActions = actions;
    await new Promise(resolve => setTimeout(resolve, 0));
    wrapper.userData.cardBounds = cachedFrame?.cardBounds || measureModelBounds(wrapper, animation, { robust: true });
    if (!cachedFrame) this.framingCache.set(entry.id, { body, cardBounds: wrapper.userData.cardBounds });
    return { model: wrapper, animation, animations, entry };
  }
}
