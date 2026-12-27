import * as THREE from 'three';

const TAU = Math.PI * 2;
// 成品 legendary-energy.js 里的 smoothstep 包装：smooth(a, b, x) = smoothstep(x, a, b)
const smooth = (a, b, x) => THREE.MathUtils.smoothstep(x, a, b);
const v = () => new THREE.Vector3();
const rand = (a, b) => a + Math.random() * (b - a);

// ---------------------------------------------------------------------------
// 抄自成品 lightning-strokes.js：分叉闪电（实例化四边形，稳定线宽，不是 1px 的 Line）
// 成品用 HDR 紫罗兰配色；这里保持不变，捷克罗姆的放电就是这个颜色。
// ---------------------------------------------------------------------------
export function createLightningStrokes(positions, styles = new Float32Array(positions.length / 3).fill(1), tint = {}) {
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, -1, 1, 0, 1, 1, 0], 3));
  geometry.setIndex([0, 1, 2, 2, 1, 3]);
  const buffer = new THREE.InstancedInterleavedBuffer(positions, 6).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('arcStart', new THREE.InterleavedBufferAttribute(buffer, 3, 0));
  geometry.setAttribute('arcEnd', new THREE.InterleavedBufferAttribute(buffer, 3, 3));
  const styleBuffer = new THREE.InstancedBufferAttribute(styles, 2).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('arcStyle', styleBuffer);
  geometry.instanceCount = positions.length / 6;
  const material = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, toneMapped: false,
    uniforms: {
      resolution: { value: new THREE.Vector2(1, 1) }, power: { value: 0 }, width: { value: 5.5 },
      coreColor: { value: new THREE.Vector3(...(tint.core || [8, 3.8, 18])) },
      coronaColor: { value: new THREE.Vector3(...(tint.corona || [2.6, .16, 8.5])) },
    },
    vertexShader: `attribute vec3 arcStart,arcEnd; attribute vec2 arcStyle; uniform vec2 resolution; uniform float width;
      varying float across; varying float intensity; void main(){
        vec4 a=projectionMatrix*modelViewMatrix*vec4(arcStart,1.);
        vec4 b=projectionMatrix*modelViewMatrix*vec4(arcEnd,1.);
        vec2 delta=(b.xy/max(b.w,.001)-a.xy/max(a.w,.001))*resolution;
        vec2 normal=vec2(-delta.y,delta.x)/max(length(delta),.001);
        gl_Position=mix(a,b,position.y);
        gl_Position.xy+=normal*position.x*width*arcStyle.y/resolution*gl_Position.w;
        across=position.x; intensity=arcStyle.x;
      }`,
    fragmentShader: `uniform float power; uniform vec3 coreColor,coronaColor; varying float across; varying float intensity; void main(){
        float core=exp(-across*across*70.);
        float corona=exp(-across*across*5.)*(1.-smoothstep(.65,1.,abs(across)));
        vec3 radiance=(coreColor*core+coronaColor*corona)*power*intensity;
        gl_FragColor=vec4(radiance,1.);
      }`,
  });
  material.userData.noToon = true;
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.name = 'Violet lightning / branching HDR strokes';
  const viewport = new THREE.Vector4();
  mesh.onBeforeRender = renderer => {
    renderer.getCurrentViewport(viewport);
    material.uniforms.resolution.value.set(viewport.z, viewport.w);
    material.uniforms.width.value = 5.5 * renderer.getPixelRatio();
  };
  mesh.userData.positionBuffer = buffer;
  mesh.userData.styleBuffer = styleBuffer;
  return mesh;
}

// ---------------------------------------------------------------------------
// 抄自成品 tail-discharge.js：尾巴上的独立放电通道。
// 每一道闪电的形状 / 分叉 / 粗细 / 复燃时间都是每帧新算的，不是整体旋转的光环。
// ---------------------------------------------------------------------------
export class TailDischarge {
  constructor(positions, styles) {
    this.positions = positions; this.styles = styles;
    this.bolts = Array.from({ length: 9 }, () => ({
      age: 100, life: 0, count: 0, segments: new Float32Array(34 * 6),
      widths: new Float32Array(34), weights: new Float32Array(34),
      axial: new Float32Array(17), angles: new Float32Array(17), radius: new Float32Array(17),
      path: new Float32Array(17 * 3),
    }));
    this.reset();
  }
  reset() {
    for (const bolt of this.bolts) bolt.age = 100;
    this.active = false; this.next = 0; this.burstLeft = 0; this.count = 0; this.flash = 0;
  }
  spawn() {
    const b = this.bolts.find(b => b.age >= b.life);
    if (!b) return;
    b.age = 0; b.life = rand(.09, .23); b.brightness = rand(.7, 1.45); b.width = rand(.62, 1.25);
    b.restrike = rand(.36, .65); b.notch = rand(.08, .19); b.count = 0;
    const start = rand(0, TAU), turn = rand(.5, 1.8) * (Math.random() < .5 ? -1 : 1);
    b.axial[0] = rand(-.18, .12); b.axial[16] = b.axial[0] + rand(-.16, .18);
    b.angles[0] = start; b.angles[16] = start + turn;
    b.radius[0] = rand(.14, .17); b.radius[16] = rand(.14, .18);
    // 中点位移制造大角度折断 + 细碎拐角，而不是正弦上撒噪声
    for (let stride = 16; stride >= 2; stride /= 2) {
      for (let left = 0; left < 16; left += stride) {
        const right = left + stride, mid = (left + right) / 2, scale = (stride / 16) ** .72;
        b.axial[mid] = (b.axial[left] + b.axial[right]) / 2 + rand(-.065, .065) * scale;
        b.angles[mid] = (b.angles[left] + b.angles[right]) / 2 + rand(-.58, .58) * scale;
        b.radius[mid] = Math.max(.14, (b.radius[left] + b.radius[right]) / 2 + rand(-.008, .038) * scale);
      }
    }
    for (let j = 0; j <= 16; j++) {
      b.path[j * 3] = b.axial[j];
      b.path[j * 3 + 1] = Math.cos(b.angles[j]) * b.radius[j];
      b.path[j * 3 + 2] = Math.sin(b.angles[j]) * b.radius[j];
    }
    const segment = (ax, ay, az, bx, by, bz, width, weight) => {
      const k = b.count * 6; b.segments[k] = ax; b.segments[k + 1] = ay; b.segments[k + 2] = az;
      b.segments[k + 3] = bx; b.segments[k + 4] = by; b.segments[k + 5] = bz;
      b.widths[b.count] = width; b.weights[b.count] = weight; b.count++;
    };
    for (let j = 1; j <= 16; j++) {
      const a = (j - 1) * 3, c = j * 3;
      segment(b.path[a], b.path[a + 1], b.path[a + 2], b.path[c], b.path[c + 1], b.path[c + 2], rand(.82, 1.12), rand(.78, 1));
    }
    const forks = Math.floor(rand(0, 4));
    for (let fork = 0; fork < forks; fork++) {
      const at = Math.floor(rand(3, 14)), idx = at * 3;
      const x = b.path[idx], y = b.path[idx + 1], z = b.path[idx + 2];
      const theta = b.angles[at] + rand(-.65, .65), length = rand(.065, .22), lean = rand(-.12, .12);
      let px = x, py = y, pz = z;
      for (let j = 1; j <= 6; j++) {
        const u = j / 6;
        const nx = x + lean * u + rand(-.018, .018) * u;
        const ny = y + Math.cos(theta) * length * u + rand(-.018, .018) * u;
        const nz = z + Math.sin(theta) * length * u + rand(-.018, .018) * u;
        segment(px, py, pz, nx, ny, nz, .66 * (1 - u * .7), .75 * (1 - u * .6));
        px = nx; py = ny; pz = nz;
      }
    }
  }
  update(dt, energy, origin, axis, right, up, size) {
    if (!this.active) {
      this.active = true; this.burstLeft = rand(.35, .9); this.next = rand(.025, .09);
      for (let i = 0; i < 3; i++) this.spawn();
    }
    this.burstLeft -= dt; this.next -= dt;
    if (this.next <= 0) {
      if (this.burstLeft <= 0) {
        // 两簇之间是不均匀的短停顿，不是节拍器
        this.next = rand(.08, .24); this.burstLeft = rand(.35, .95) + this.next;
      } else {
        this.spawn(); if (Math.random() < .35 * energy) this.spawn();
        this.next = rand(.026, .105) / (Math.max(.4, energy));
      }
    }
    let n = 0, peak = 0;
    for (const b of this.bolts) {
      b.age += dt; if (b.age >= b.life) continue;
      const u = b.age / b.life;
      const attack = Math.min(1, u / .06), fade = (1 - u) ** .5;
      const dropout = u > b.restrike && u < b.restrike + b.notch;
      const pulse = dropout ? .025 : attack * fade * (u > b.restrike ? 1.2 : 1);
      const power = pulse * b.brightness * energy; peak = Math.max(peak, power);
      for (let j = 0; j < b.count; j++) {
        const base = j * 6, dst = n * 6;
        for (let endpoint = 0; endpoint < 2; endpoint++) {
          const k = base + endpoint * 3, d = dst + endpoint * 3;
          const x = b.segments[k] * size, y = b.segments[k + 1] * size, z = b.segments[k + 2] * size;
          this.positions[d] = origin.x + axis.x * x + right.x * y + up.x * z;
          this.positions[d + 1] = origin.y + axis.y * x + right.y * y + up.y * z;
          this.positions[d + 2] = origin.z + axis.z * x + right.z * y + up.z * z;
        }
        this.styles[n * 2] = power * b.weights[j]; this.styles[n * 2 + 1] = b.width * b.widths[j]; n++;
      }
    }
    this.count = n; this.flash = Math.min(1, peak);
  }
}

// ---------------------------------------------------------------------------
// 抄自成品 legendary-energy.js：神兽身上的能量特效。
//   electric = false → 雷希拉姆：涡轮尾口的火焰 + 喷焰（粒子）
//   electric = true  → 捷克罗姆：尾巴上的分叉放电（闪电着色器）
// 和成品的差别只有两处：
//   1) 火焰落点的 y 用我们场景的地面高度（-0.11），成品是 -0.64；
//   2) 每帧不再 new THREE.Vector3()，几何体全部预分配，只改 buffer。
// ---------------------------------------------------------------------------
export class LegendaryEnergy {
  constructor(actor, { group, noDepth = null, electric = false, groundY = -0.11 } = {}) {
    this.actor = actor; this.electric = electric; this.groundY = groundY; this.time = 0;
    this.root = new THREE.Group();
    this.root.name = electric ? '捷克罗姆 / 尾部紫色放电' : '雷希拉姆 / 涡轮与地面喷焰';
    this.root.userData.legendaryFX = true;
    // 成品：开放式涡轮的出口是 a_04，a_07/a_08 是实心尾尖；捷克罗姆只有一个 tail 骨
    this.tail = actor.rig.getObjectByName(electric ? 'tail' : 'tail_a_03');
    this.tailEnd = actor.rig.getObjectByName(electric ? 'tail' : 'tail_a_04');
    this.tailMaterials = [];
    actor.rig.traverse(mesh => {
      if (!mesh.isMesh || !/tail_mesh|dynamo_mesh/.test(mesh.name)) return;
      const clone = source => {
        const material = source.clone();
        if (material.emissive) {
          this.tailMaterials.push({ material, color: material.emissive.clone(), intensity: material.emissiveIntensity });
        }
        return material;
      };
      mesh.material = Array.isArray(mesh.material) ? mesh.material.map(clone) : clone(mesh.material);
    });
    this.tailOffset = new THREE.Vector3();
    this.tailDirection = new THREE.Vector3(0, 0, -1);
    if (electric && this.tail) {
      actor.root.updateMatrixWorld(true);
      const box = new THREE.Box3();
      actor.rig.traverse(mesh => {
        if (!mesh.isMesh || !/dynamo_mesh/.test(mesh.name)) return;
        mesh.skeleton?.update(); mesh.computeBoundingBox?.();
        const bounds = mesh.boundingBox || mesh.geometry.boundingBox;
        if (bounds) box.union(bounds.clone().applyMatrix4(mesh.matrixWorld));
      });
      if (!box.isEmpty()) this.tailOffset.copy(this.tail.worldToLocal(box.getCenter(new THREE.Vector3())));
      this.tailDirection.applyQuaternion(actor.root.getWorldQuaternion(new THREE.Quaternion()))
        .applyQuaternion(this.tail.getWorldQuaternion(new THREE.Quaternion()).invert());
    }
    this.tailQuaternion = new THREE.Quaternion();
    this.energyColor = new THREE.Color(electric ? '#773aff' : '#ff2410');
    this.head = actor.rig.getObjectByName('head');
    this.jaw = actor.rig.getObjectByName('jaw');
    this.origin = v(); this.end = v(); this.mouth = v(); this.forward = v();
    this.axis = v(); this.right = v(); this.up = v(); this.point = v(); this.target = v();
    this.arcPrevious = v(); this.arcFork = v(); this.arcPoint = v();
    this.upAxis = new THREE.Vector3(0, 1, 0);          // 预分配：每帧不再 new
    this.count = 360;
    this.positions = new Float32Array(this.count * 3);
    this.colors = new Float32Array(this.count * 3);
    this.sizes = new Float32Array(this.count);
    this.alphas = new Float32Array(this.count);
    const geometry = new THREE.BufferGeometry();
    for (const [name, array, size] of [['position', this.positions, 3], ['color', this.colors, 3], ['size', this.sizes, 1], ['alpha', this.alphas, 1]])
      geometry.setAttribute(name, new THREE.BufferAttribute(array, size).setUsage(THREE.DynamicDrawUsage));
    const material = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, vertexColors: true,
      uniforms: { pixelScale: { value: 500 }, clock: { value: 0 } },
      vertexShader: `attribute float size,alpha; varying vec3 tint; varying float opacity,seed;
        uniform float pixelScale; void main(){tint=color;opacity=alpha;seed=position.x*3.1+position.z;
        vec4 mv=modelViewMatrix*vec4(position,1.); gl_Position=projectionMatrix*mv;
        gl_PointSize=clamp(size*pixelScale/max(1.,-mv.z),1.,120.);}`,
      fragmentShader: `uniform float clock; varying vec3 tint; varying float opacity,seed;
        void main(){vec2 p=gl_PointCoord*2.-1.; float r=length(p);
        float wisps=.83+.17*sin(p.x*9.+clock*9.+seed)*sin(p.y*7.-clock*6.);
        float soft=pow(max(0.,1.-r),2.2)*wisps;
        gl_FragColor=vec4(tint,soft*opacity);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        }`,
    });
    material.userData.noToon = true;
    this.particles = new THREE.Points(geometry, material);
    this.particles.frustumCulled = false;
    this.particles.onBeforeRender = (renderer, scene, camera) => {
      const viewport = renderer.getCurrentViewport(new THREE.Vector4());
      material.uniforms.pixelScale.value = viewport.w * .5 * camera.projectionMatrix.elements[5];
    };
    this.root.add(this.particles);
    this.arcPositions = new Float32Array(512 * 6);
    this.arcStyles = new Float32Array(512 * 2).fill(1);
    this.discharge = electric ? new TailDischarge(this.arcPositions, this.arcStyles) : null;
    this.arcs = createLightningStrokes(this.arcPositions, this.arcStyles);
    this.root.add(this.arcs);
    this.particles.visible = !electric;
    this.root.visible = false;
    this.attributes = Object.values(geometry.attributes);   // 缓存：每帧只置 needsUpdate
    if (group) group.add(this.root);
    // 加色 / 发光的东西不能进景深的深度通道，否则整台机器会被判成离焦
    if (noDepth) { noDepth.add(this.particles); noDepth.add(this.arcs); }
  }

  update(dt, stage, elapsed) {
    this.time += dt;
    const skill = stage.key.startsWith('skill-');
    const skillStrength = stage.key === 'skill-charge' ? smooth(0, stage.duration, elapsed) * .65
      : stage.key === 'skill-end' ? 1 - smooth(0, stage.duration, elapsed)
        : skill ? .8 + .2 * Math.sin(elapsed * 5) : 0;
    // 起飞时涡轮短暂点火，其余时间是很长的安静间隔
    const launch = stage.key === 'take-off' ? smooth(0, stage.duration, elapsed)
      : stage.key === 'climb' ? (1 - smooth(2.5, stage.duration, elapsed)) * .8 : 0;
    const energy = Math.max(skillStrength, launch);
    for (const state of this.tailMaterials) {
      state.material.emissive.copy(state.color).lerp(this.energyColor, energy);
      state.material.emissiveIntensity = state.intensity + energy * (this.electric ? 12 : 9);
    }
    this.root.visible = energy > .005;
    if (!this.root.visible) { this.discharge?.reset(); this.arcs.visible = false; return; }
    const a = this.actor, s = a.size;
    a.root.updateMatrixWorld(true);
    this.forward.set(0, 0, 1).applyQuaternion(a.root.quaternion);
    this.tail?.getWorldPosition(this.origin);
    this.tailEnd?.getWorldPosition(this.end);
    if (this.electric) {
      this.origin.copy(this.tailOffset); this.tail.localToWorld(this.origin);
      this.axis.copy(this.tailDirection).applyQuaternion(this.tail.getWorldQuaternion(this.tailQuaternion));
      this.end.copy(this.origin).addScaledVector(this.axis, s * .2);
    }
    this.axis.subVectors(this.end, this.origin);
    if (this.axis.lengthSq() < .001) this.axis.copy(this.forward).negate(); else this.axis.normalize();
    this.right.crossVectors(this.axis, this.upAxis).normalize();
    this.up.crossVectors(this.right, this.axis).normalize();
    (this.jaw || this.head)?.getWorldPosition(this.mouth);
    this.mouth.addScaledVector(this.forward, s * .06);
    // 火焰落点：我们场景的地面 y = -0.11（成品是 -0.64）
    this.target.copy(this.mouth).addScaledVector(this.forward, s * .75); this.target.y = this.groundY;
    let n = 0;
    const add = (p, size, color, alpha) => {
      if (n >= this.count) return;
      this.positions.set([p.x, p.y, p.z], n * 3); this.colors.set(color, n * 3); this.sizes[n] = size; this.alphas[n++] = alpha;
    };
    const t = this.time;
    if (!this.electric) {
      // 尾口一圈环形热流：热量在空心管里，火焰顺着 a_03 → a_04 离开管口
      for (let i = 0; i < 20; i++) {
        const angle = i * TAU / 20;
        this.point.copy(this.end).addScaledVector(this.axis, -s * .012)
          .addScaledVector(this.right, Math.cos(angle) * s * .103)
          .addScaledVector(this.up, Math.sin(angle) * s * .103);
        add(this.point, s * .18, [16, .32, .035], energy * .95);
      }
      for (let i = 0; i < 125; i++) {
        const life = (i / 125 + t * (.85 + (i % 5) * .06)) % 1;
        const angle = i * 2.39996 + t * 9 - life * 7;
        const radius = s * (.105 + .07 * life);
        this.point.copy(this.end).addScaledVector(this.axis, s * life * .4)
          .addScaledVector(this.right, Math.cos(angle) * radius).addScaledVector(this.up, Math.sin(angle) * radius);
        this.point.y += s * life * life * .08;
        const ember = i % 5 === 0;
        add(this.point, s * (ember ? .026 : .14 + .16 * life), [12, .5 + 2.4 * Math.sin(Math.PI * life), .08 * (1 - life)], energy * (1 - life) * (ember ? 1.2 : .85));
      }
      // 喷焰：朝远处的空地打，绝不朝机器
      const fire = stage.key === 'skill-release' ? smooth(0, .35, elapsed) * (1 - smooth(stage.duration - .5, stage.duration, elapsed)) : 0;
      if (fire > 0) {
        add(this.mouth, s * .22, [3, 2, .4], fire);
        for (let i = 0; i < 150; i++) {
          const life = (i / 150 + t * 1.6) % 1, angle = i * 2.399 + t * 3, spread = s * (.012 + .13 * life);
          this.point.lerpVectors(this.mouth, this.target, life).addScaledVector(this.right, Math.sin(angle) * spread);
          this.point.y += Math.cos(angle) * spread * .6;
          add(this.point, s * (.065 + .2 * life), [3, .9 - life * .8, .035], fire * (1 - life * .55) * .55);
        }
        add(this.target, s * .65, [2.5, .65, .04], fire * .9);
        for (let i = 0; i < 55; i++) {
          const life = (i / 55 + t * .9) % 1, angle = i * 2.399;
          this.point.copy(this.target); this.point.x += Math.cos(angle) * life * s * .32; this.point.z += Math.sin(angle) * life * s * .32; this.point.y += Math.sin(life * Math.PI) * s * .13;
          add(this.point, s * .022, [3, .75, .07], fire * (1 - life));
        }
      }
      this.arcs.visible = false;
    } else {
      // 独立的锯齿电弧贴着发电器，再向外分叉闪动
      this.discharge.update(dt, energy, this.origin, this.axis, this.right, this.up, s);
      this.arcs.geometry.instanceCount = this.discharge.count;
      this.arcs.visible = this.discharge.count > 0;
      this.arcs.material.uniforms.power.value = 1;
      this.arcs.userData.positionBuffer.needsUpdate = true;
      this.arcs.userData.styleBuffer.needsUpdate = true;
      for (const state of this.tailMaterials)
        state.material.emissiveIntensity = state.intensity + energy * (7 + 7 * this.discharge.flash);
    }
    this.particles.geometry.setDrawRange(0, n);
    for (const attr of this.attributes) attr.needsUpdate = true;
    this.particles.material.uniforms.clock.value = t;
  }
}
