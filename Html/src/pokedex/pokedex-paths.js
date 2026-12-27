// 资源路径按模块自身位置解析（import.meta.url），页面放在站点根还是 dev/ 下都不会 404
const BASE = new URL('../../assets/pokedex/', import.meta.url);
export const POKEDEX_GLB = new URL('pokedex.glb', BASE).href;
export const POKEDEX_ATLAS = new URL('pokedex-material-atlas-v1.png', BASE).href;
export const POKEDEX_REF = (name) => new URL('reference/' + name, BASE).href;
