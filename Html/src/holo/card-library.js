// 把主工程自己的宝可梦模型（assets/pokemon/pXXX.glb + anim/*.json）接到 Kapian 的 3D 镭射卡上。
// 和 Kapian 的 PokemonLibrary 的差别只有两处：模型来自主工程的 pXXX 编号清单，
// 互动片段（glad01 / notice01）由 pokeanim.js 按骨骼 uuid 现场挂上去。
import * as THREE from 'three';
import { clone as cloneSkeleton } from 'three/addons/utils/SkeletonUtils.js';
import { loadGLTF } from '../assets.js';
import { loadPokeAnims, buildClips } from '../pokeanim.js';
import { prepareVineDisplay } from './vine-display.js';
import { pickCardClips } from './pokemon-animation-policy.js';
import { applyCollectionEffects, cloneStyledMaterial } from './collection-effects.js';
import { measureModelBounds, measureBodyFrame } from './card-framing.js';

// 卡面大标题用英文名（和卡牌画廊一致），中文名在卡牌视图标题里显示
const EN = {
  p001: 'Pikachu', p002: 'Gengar', p003: 'Slowbro', p004: 'Charmander', p005: 'Squirtle',
  p006: 'Bulbasaur', p007: 'Charizard', p008: 'Blastoise', p009: 'Venusaur', p010: 'Eevee',
  p011: 'Jolteon', p012: 'Vaporeon', p013: 'Espeon', p014: 'Umbreon', p015: 'Mewtwo',
  p016: 'Mew', p017: 'Lugia', p018: 'Ho-Oh', p019: 'Rayquaza', p020: 'Dragonite',
  p021: 'Gyarados', p022: 'Snorlax', p023: 'Psyduck', p024: 'Meowth', p025: 'Butterfree',
  p026: 'Togepi', p027: 'Ditto', p028: 'Haunter', p029: 'Lucario', p030: 'Arceus',
  // 闪光版：卡面名字和普通版一样，闪光靠卡面和模型配色区分
  'p001-shiny': 'Pikachu', 'p010-shiny': 'Eevee', 'p016-shiny': 'Mew',
  'p023-shiny': 'Psyduck', 'p027-shiny': 'Ditto',
};

export class CardLibrary {
  constructor(manifest) {
    this.entries = manifest.map((entry) => ({ ...entry, english: EN[entry.id] || entry.name }));
  }

  entry(id) {
    return this.entries.find((item) => String(item.id) === String(id));
  }

  async instantiate(id) {
    const entry = this.entry(id);
    if (!entry) throw new Error(`找不到编号 ${id} 的宝可梦`);
    const gltf = await loadGLTF(`./assets/pokemon/${entry.file}`);
    const source = cloneSkeleton(gltf.scene);
    // 开球特写（focus.js）直接改的是这份缓存模型的根节点缩放和位置，卡牌要的是原始姿态
    source.position.set(0, 0, 0);
    source.scale.set(1, 1, 1);

    const materials = new Map();
    source.traverse((object) => {
      if (!object.isMesh) return;
      // 预热时缓存的是绑定姿势的包围盒，脸部这类小网格在待机姿势里会跑到框外被裁掉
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
    const animations = prepareVineDisplay(
      source,
      [...gltf.animations, ...buildClips(source, await loadPokeAnims(entry.id))],
      entry,
    );
    const animation = animations[0];
    // 按摆好姿势的身体（蒙皮顶点的分位数）居中和定尺寸，尾巴再长也不会把身体挤出画窗
    const body = measureBodyFrame(source, animation);
    source.position.sub(body.center);
    wrapper.scale.setScalar(1.35 / Math.max(body.size.x, body.size.y, body.size.z, 0.01));
    wrapper.userData.updateEffects = await applyCollectionEffects(source, entry);
    wrapper.userData.cardAnimation = animation;
    wrapper.userData.cardActions = pickCardClips(animations);
    // 卡面画窗按静止身体取景，而不是所有攻击 / 跳跃姿势的并集，否则平常的立绘会缩得很小
    wrapper.userData.cardBounds = measureModelBounds(wrapper, animation, { robust: true });
    return { model: wrapper, animation, animations, entry };
  }
}
