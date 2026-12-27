import * as THREE from 'three';

// ============ 粒子与闪光 ============
// 一次分配、循环复用：emit 只是往环形缓冲里写数据，不产生垃圾。
// 渲染用 Points + 加法混合，尺寸随距离衰减，寿命走 alpha。

function starTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0.0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.18, 'rgba(255,255,255,0.85)');
  grd.addColorStop(0.5, 'rgba(255,255,255,0.18)');
  grd.addColorStop(1.0, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 64, 64);
  // 十字星芒
  g.globalCompositeOperation = 'lighter';
  for (const rot of [0, Math.PI / 2]) {
    g.save();
    g.translate(32, 32);
    g.rotate(rot);
    const lg = g.createLinearGradient(-30, 0, 30, 0);
    lg.addColorStop(0, 'rgba(255,255,255,0)');
    lg.addColorStop(0.5, 'rgba(255,255,255,0.9)');
    lg.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = lg;
    g.fillRect(-30, -1.6, 60, 3.2);
    g.restore();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export class Sparkles {
  constructor(scene, max = 420) {
    this.max = max;
    this.cursor = 0;
    this.pos = new Float32Array(max * 3);
    this.vel = new Float32Array(max * 3);
    this.col = new Float32Array(max * 3);
    this.size = new Float32Array(max);
    this.life = new Float32Array(max);      // 剩余寿命（秒），<=0 表示空闲
    this.ttl = new Float32Array(max);
    this.grav = new Float32Array(max);
    this.drag = new Float32Array(max);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(this.col, 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1));
    geo.setAttribute('aLife', new THREE.BufferAttribute(this.life, 1));
    geo.setAttribute('aTtl', new THREE.BufferAttribute(this.ttl, 1));
    this.geo = geo;

    this.mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { uMap: { value: starTexture() }, uScale: { value: 600 } },
      vertexShader: `
        attribute float aSize; attribute float aLife; attribute float aTtl;
        attribute vec3 color; varying vec3 vCol; varying float vA;
        uniform float uScale;
        void main(){
          float k = aTtl > 0.0 ? clamp(aLife / aTtl, 0.0, 1.0) : 0.0;
          vCol = color;
          vA = smoothstep(0.0, 0.25, k) * (0.35 + 0.65 * k);
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = aSize * uScale / max(0.2, -mv.z) * (0.45 + 0.55 * k);
        }`,
      fragmentShader: `
        uniform sampler2D uMap; varying vec3 vCol; varying float vA;
        void main(){
          vec4 t = texture2D(uMap, gl_PointCoord);
          if (vA <= 0.001) discard;
          gl_FragColor = vec4(vCol * vA, t.a * vA);
        }`,
    });
    this.points = new THREE.Points(geo, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 9;
    scene.add(this.points);

    // 闪光：一盏点光，短时间内从峰值衰减到 0
    this.flashLight = new THREE.PointLight(0xfff0c8, 0, 6, 2);
    scene.add(this.flashLight);
    this.flashT = 0;
    this.flashDur = 0;
    this.flashPeak = 0;
  }

  // 在 origin 处放 n 颗火花
  emit(origin, n, o = {}) {
    const speed = o.speed != null ? o.speed : 1.0;
    const spread = o.spread != null ? o.spread : 1.0;   // 0 = 只向上喷，1 = 全向
    const cols = o.colors || [[1, 0.92, 0.62], [1, 1, 1], [0.62, 0.9, 1]];
    const ttl0 = o.ttl || 0.9;
    const size0 = o.size || 0.05;
    const grav = o.gravity != null ? o.gravity : -0.5;
    const drag = o.drag != null ? o.drag : 1.6;
    for (let k = 0; k < n; k++) {
      const i = this.cursor;
      this.cursor = (this.cursor + 1) % this.max;
      // 方向：全向时球面均匀，半球时偏向上方
      const u = Math.random() * 2 - 1;
      const th = Math.random() * Math.PI * 2;
      const s = Math.sqrt(1 - u * u);
      let dx = s * Math.cos(th), dy = u, dz = s * Math.sin(th);
      if (spread < 1) { dy = Math.abs(dy) * (1 - spread) + dy * spread; const L = Math.hypot(dx, dy, dz) || 1; dx /= L; dy /= L; dz /= L; }
      const v = speed * (0.35 + Math.random() * 0.9);
      this.pos[i * 3] = origin.x + dx * (o.radius || 0.02);
      this.pos[i * 3 + 1] = origin.y + dy * (o.radius || 0.02);
      this.pos[i * 3 + 2] = origin.z + dz * (o.radius || 0.02);
      this.vel[i * 3] = dx * v;
      this.vel[i * 3 + 1] = dy * v;
      this.vel[i * 3 + 2] = dz * v;
      const c = cols[Math.floor(Math.random() * cols.length)];
      this.col[i * 3] = c[0]; this.col[i * 3 + 1] = c[1]; this.col[i * 3 + 2] = c[2];
      this.size[i] = size0 * (0.5 + Math.random() * 1.2);
      this.ttl[i] = ttl0 * (0.55 + Math.random() * 0.9);
      this.life[i] = this.ttl[i];
      this.grav[i] = grav;
      this.drag[i] = drag;
    }
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.color.needsUpdate = true;
    this.geo.attributes.aSize.needsUpdate = true;
    this.geo.attributes.aTtl.needsUpdate = true;
  }

  flash(pos, color = 0xfff0c8, peak = 14, dur = 0.5) {
    this.flashLight.color.set(color);
    this.flashLight.position.copy(pos);
    this.flashPeak = peak;
    this.flashDur = dur;
    this.flashT = dur;
  }

  update(dt, pixelRatio = 1, viewportH = 900) {
    let any = false;
    for (let i = 0; i < this.max; i++) {
      if (this.life[i] <= 0) continue;
      any = true;
      this.life[i] -= dt;
      const d = Math.max(0, 1 - this.drag[i] * dt);
      this.vel[i * 3] *= d;
      this.vel[i * 3 + 1] = this.vel[i * 3 + 1] * d + this.grav[i] * dt;
      this.vel[i * 3 + 2] *= d;
      this.pos[i * 3] += this.vel[i * 3] * dt;
      this.pos[i * 3 + 1] += this.vel[i * 3 + 1] * dt;
      this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
      if (this.life[i] <= 0) this.life[i] = 0;
    }
    if (any) {
      this.geo.attributes.position.needsUpdate = true;
      this.geo.attributes.aLife.needsUpdate = true;
    }
    this.mat.uniforms.uScale.value = viewportH * pixelRatio * 0.9;

    if (this.flashT > 0) {
      this.flashT = Math.max(0, this.flashT - dt);
      const k = this.flashDur > 0 ? this.flashT / this.flashDur : 0;
      this.flashLight.intensity = this.flashPeak * k * k;
    } else if (this.flashLight.intensity !== 0) {
      this.flashLight.intensity = 0;
    }
  }
}
