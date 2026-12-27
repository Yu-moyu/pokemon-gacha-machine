import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { LoadingManager, TextureLoader } from 'three';

// Bound simultaneous download/decode work so the gallery never parses every
// character at once. The original geometry/materials stay intact.
let active = 0;
const waiting = [];
const limit = matchMedia('(pointer: coarse)').matches ? 2 : 3;
function pump() {
  while (active < limit && waiting.length) {
    const { task, resolve, reject } = waiting.shift();
    active++;
    task().then(resolve, reject).finally(() => { active--; setTimeout(pump, 0); });
  }
}
export function createAssetLoader() {
  const makeLoader = () => {
    const manager = new LoadingManager();
    const loader = new GLTFLoader(manager).setMeshoptDecoder(MeshoptDecoder);
    // Desktop embedded browsers can expose createImageBitmap yet leave a decode
    // pending indefinitely too. Use the same tested HTML decoder on every device.
    loader.register(parser => {
      parser.textureLoader = new TextureLoader(manager).setCrossOrigin('anonymous');
      return { name: 'TextureDecodeCompatibility' };
    });
    return loader;
  };
  return {
    loadAsync(url) {
      return new Promise((resolve, reject) => {
        waiting.push({ task: () => makeLoader().loadAsync(url), resolve, reject });
        pump();
      });
    },
  };
}
