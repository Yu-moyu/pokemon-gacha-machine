import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

// 成品搬过来的道具 / 图鉴模型（box-v5、cart-v5、handbag-v5、display_props、pokedex）
// 用的是 EXT_meshopt_compression，不挂解码器 GLTFLoader 会直接抛错。
// 解码器是 three 自带的纯 JS + 内嵌 wasm，不需要额外下载文件。
const gltfLoader = new GLTFLoader();
gltfLoader.setMeshoptDecoder(MeshoptDecoder);
const gltfCache = new Map();
const texCache = new Map();

// 加载 GLB（带缓存，可回报进度 0~1）
export function loadGLTF(url, onProgress) {
  if (gltfCache.has(url)) return Promise.resolve(gltfCache.get(url));
  return gltfLoader.loadAsync(url, e => {
    if (onProgress && e.total) onProgress(e.loaded / e.total);
  }).then(gltf => {
    gltfCache.set(url, gltf);
    return gltf;
  });
}

// 加载 JSON
export function loadJSON(url) {
  return fetch(url).then(r => {
    if (!r.ok) throw new Error('读取失败 ' + url + ' (' + r.status + ')');
    return r.json();
  });
}

// 加载贴图
export function loadTexture(url) {
  if (texCache.has(url)) return Promise.resolve(texCache.get(url));
  return new THREE.TextureLoader().loadAsync(url).then(tex => {
    tex.colorSpace = THREE.SRGBColorSpace;
    texCache.set(url, tex);
    return tex;
  });
}
