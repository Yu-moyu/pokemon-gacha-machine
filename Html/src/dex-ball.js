import * as THREE from 'three';
import { loadGLTF } from './assets.js';
import { createStudioEnvironment } from './studio-environment.js';

// 右下角的大师球：点一下开全图鉴。自己一个很小的 renderer，不碰主场景的后处理链。
export function installDexBall({ onClick }) {
  const host = document.createElement('div');
  host.className = 'dex-ball';
  const canvas = document.createElement('canvas');
  host.appendChild(canvas);
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'dex-ball-btn';
  btn.title = '查询全图鉴';
  btn.setAttribute('aria-label', '全图鉴');
  btn.onclick = (e) => { e.stopPropagation(); onClick(); };
  host.appendChild(btn);
  document.body.appendChild(host);

  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setSize(96, 96, false);
  renderer.setClearColor(0x000000, 0);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;

  const scene = new THREE.Scene();
  scene.environment = createStudioEnvironment(renderer);
  const key = new THREE.DirectionalLight(0xffffff, 1.4);
  key.position.set(-2, 3, 4);
  scene.add(key);

  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 20);
  camera.position.set(0, 0.2, 4.4);
  camera.lookAt(0, 0, 0);

  const pivot = new THREE.Group();
  scene.add(pivot);

  let ready = false;
  loadGLTF('./assets/ball/masterball.glb').then((gltf) => {
    const ball = gltf.scene;
    // 归一化到统一大小并居中，不依赖这个 GLB 原本的尺寸和原点
    const box = new THREE.Box3().setFromObject(ball);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const k = 1.7 / Math.max(size.x, size.y, size.z);
    ball.scale.multiplyScalar(k);
    ball.position.sub(center.multiplyScalar(k));
    pivot.add(ball);
    ready = true;
  });

  let t = 0;
  let hover = false;
  btn.addEventListener('pointerenter', () => { hover = true; });
  btn.addEventListener('pointerleave', () => { hover = false; });

  return {
    update(dt) {
      if (!ready) return;
      t += dt;
      // 左右晃而不是整圈转：正面的 M 一直看得见
      pivot.rotation.set(0.32, Math.sin(t * 0.9) * 0.55, 0);
      pivot.position.y = Math.sin(t * 1.7) * 0.05;
      pivot.scale.setScalar(pivot.scale.x + ((hover ? 1.14 : 1) - pivot.scale.x) * 0.18);
      renderer.render(scene, camera);
    },
  };
}
