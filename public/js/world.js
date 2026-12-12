// The arena: terrain, forest, water, sky, cornucopia and the fire ring.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

export const T = 2; // world units per tile
export const N = 25;
export const wx = (x) => (x - 12) * T;

const hash = (x, y) => { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); };
function noise(x, y) {
  const i = Math.floor(x), j = Math.floor(y), f = x - i, g = y - j;
  const u = f * f * (3 - 2 * f), v = g * g * (3 - 2 * g);
  return (hash(i, j) * (1 - u) + hash(i + 1, j) * u) * (1 - v) + (hash(i, j + 1) * (1 - u) + hash(i + 1, j + 1) * u) * v;
}
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
function random(seed) { let s = seed; return () => { s = (s * 16807 + 11) % 2147483647; return s / 2147483647; }; }

export const shared = {
  time: { value: 0 },
  ring: { value: 35 },
  night: { value: 0 },
  heroes: { value: [new THREE.Vector3(0, -99, 0), new THREE.Vector3(0, -99, 0), new THREE.Vector3(0, -99, 0)] },
};

export async function loadModels() {
  const l = new GLTFLoader();
  const names = ['claude', 'codex', 'qwen', 'props', 'nature'];
  const g = await Promise.all(names.map((n) => l.loadAsync(`assets/${n}.glb`)));
  const out = Object.fromEntries(names.map((n, i) => [n, g[i].scene]));
  for (const n of names) out[n].traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  return out;
}

export class World {
  constructor(scene, models) {
    this.scene = scene; this.models = models;
    this.group = new THREE.Group();
    scene.add(this.group);
    const tl = new THREE.TextureLoader();
    const tex = (n) => { const t = tl.load(`assets/img/${n}.jpg`); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t; };
    this.tex = { grass: tex('grass'), dirt: tex('dirt'), rock: tex('rock') };
    this.#sky();
    this.#fire();
    this.grid = Array(N).fill('.'.repeat(N));
    this.nightTarget = 0;
  }

  at(x, y) { return this.grid[y]?.[x] ?? '.'; }

  /** Bilinear share of a tile type around a world position. */
  share(ch, X, Z) {
    const fx = X / T + 12, fy = Z / T + 12, i = Math.floor(fx), j = Math.floor(fy), u = fx - i, v = fy - j;
    const q = (a, b) => (ch.includes(this.at(a, b)) ? 1 : 0);
    return (q(i, j) * (1 - u) + q(i + 1, j) * u) * (1 - v) + (q(i, j + 1) * (1 - u) + q(i + 1, j + 1) * u) * v;
  }

  height(X, Z) {
    const r = Math.hypot(X, Z);
    const far = smooth(29, 72, r);
    return 0.16 * noise(X * 0.25 + 9, Z * 0.25) + far * (3 + 13 * noise(X * 0.045 + 3, Z * 0.045 + 7))
      - 1.5 * smooth(0.25, 0.85, this.share('~', X, Z)) + 0.2 * smooth(0.3, 1, this.share('#', X, Z));
  }

  build(grid, pads) {
    this.grid = grid;
    for (const c of [...this.group.children]) { this.group.remove(c); c.traverse?.((o) => { if (o.userData.own) o.geometry.dispose(); }); c.dispose?.(); }
    this.#ground(pads);
    this.#water();
    this.#plants();
    const horn = this.models.props.getObjectByName('cornucopia').clone();
    horn.position.set(0, this.height(0, -2) - 0.15, wx(11) - 1);
    this.group.add(horn);
    this.hornLight = new THREE.PointLight(0xffc060, 25, 14, 1.8);
    this.hornLight.position.set(0, 2, 0.5);
    this.group.add(this.hornLight);
    for (const p of pads) {
      const m = this.models.props.getObjectByName('pad').clone();
      m.position.set(wx(p.x), this.height(wx(p.x), wx(p.y)) - 0.1, wx(p.y));
      this.group.add(m);
    }
  }

  #ground(pads) {
    const geo = new THREE.PlaneGeometry(190, 190, 270, 270).rotateX(-Math.PI / 2);
    const p = geo.attributes.position, w = new Float32Array(p.count * 2);
    for (let i = 0; i < p.count; i++) {
      const X = p.getX(i), Z = p.getZ(i);
      p.setY(i, this.height(X, Z));
      const n = noise(X * 0.5, Z * 0.5) * 0.5 + noise(X * 1.4, Z * 1.4) * 0.3;
      let dirt = smooth(7.5, 3, Math.hypot(X, Z) + n * 4);
      for (const q of pads) {
        dirt = Math.max(dirt, smooth(2.6, 1, Math.hypot(X - wx(q.x), Z - wx(q.y)) + n));
        // worn track from each pad to the horn
        const L = Math.hypot(wx(q.x), wx(q.y)), t = Math.max(0, Math.min(1, (X * wx(q.x) + Z * wx(q.y)) / (L * L)));
        dirt = Math.max(dirt, 0.8 * smooth(1.5, 0.4, Math.hypot(X - wx(q.x) * t, Z - wx(q.y) * t) + n * 1.1));
      }
      dirt = Math.max(dirt, smooth(0.05, 0.5, this.share('~', X, Z)), 0.45 * this.share('f', X, Z) * n * 1.6);
      w[i * 2] = dirt; w[i * 2 + 1] = smooth(0.15, 0.7, this.share('#', X, Z) + n * 0.2);
    }
    geo.setAttribute('splat', new THREE.BufferAttribute(w, 2));
    geo.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({ map: this.tex.grass, roughness: 0.95 });
    mat.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, { tDirt: { value: this.tex.dirt }, tRock: { value: this.tex.rock }, uRing: shared.ring, uTime: shared.time });
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec2 splat; varying vec2 vS; varying vec3 vW;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvS = splat; vW = (modelMatrix * vec4(position, 1.)).xyz;');
      s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
        varying vec2 vS; varying vec3 vW; uniform sampler2D tDirt, tRock; uniform float uRing, uTime;
        float h2(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
        float n2(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h2(i),h2(i+vec2(1,0)),f.x),mix(h2(i+vec2(0,1)),h2(i+vec2(1,1)),f.x),f.y); }`)
        .replace('#include <map_fragment>', `
        vec2 q = vW.xz * .13;
        vec3 g = texture2D(map, q).rgb * .6 + texture2D(map, q.yx * .37 + .3).rgb * .4;
        g *= vec3(.82,.86,.78) * (.75 + .5 * n2(vW.xz * .12));
        vec3 c = mix(g, texture2D(tDirt, q * 1.2).rgb * .85, clamp(vS.x, 0., 1.));
        c = mix(c, texture2D(tRock, q).rgb, clamp(vS.y, 0., 1.));
        float edge = length(vW.xz) - uRing;
        float burnt = smoothstep(-.3, 2.5, edge + n2(vW.xz) * 1.5 - .7);
        c = mix(c, c * vec3(.16,.12,.11), burnt);
        diffuseColor.rgb *= c;`)
        .replace('#include <emissivemap_fragment>', `
        float cr = pow(1. - abs(n2(vW.xz * 1.3) * 2. - 1.), 9.);
        float near = exp(-max(edge, 0.) * .13) * step(0., edge);
        totalEmissiveRadiance += vec3(1.6,.35,.05) * cr * near * (.6 + .4 * sin(uTime * 2. + vW.x));
        totalEmissiveRadiance += vec3(1.,.3,.05) * .35 * exp(-abs(edge) * .7);`);
    };
    const m = new THREE.Mesh(geo, mat);
    m.receiveShadow = true; m.userData.own = true;
    this.group.add(m);
  }

  #water() {
    const geo = new THREE.PlaneGeometry(54, 54).rotateX(-Math.PI / 2);
    const mat = new THREE.MeshStandardMaterial({ color: 0x1f5d6e, roughness: 0.08, metalness: 0.2, transparent: true, opacity: 0.86 });
    mat.onBeforeCompile = (s) => {
      s.uniforms.uTime = shared.time;
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vW;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvW = (modelMatrix * vec4(position,1.)).xyz;');
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vW; uniform float uTime;')
        .replace('#include <normal_fragment_maps>', `
        vec2 d = vec2(cos(vW.x*2.1+uTime*1.1)+cos(vW.x*4.7-vW.z*3.1+uTime*1.7)*.6, cos(vW.z*2.4+uTime*.9)+cos(vW.z*5.1+vW.x*2.3-uTime*1.4)*.6) * .07;
        normal = normalize((viewMatrix * vec4(normalize(vec3(d.x, 1., d.y)), 0.)).xyz);`);
    };
    const m = new THREE.Mesh(geo, mat);
    m.position.y = -0.45; m.receiveShadow = true; m.userData.own = true;
    this.group.add(m);
  }

  /** Foliage near a tribute dissolves so the fight stays visible. */
  #foliage(src) {
    const m = src.clone();
    m.side = THREE.DoubleSide;
    m.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, { uHeroes: shared.heroes, uTime: shared.time, uRing: shared.ring });
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vW; varying vec3 vO; uniform float uTime;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
        vec4 iw = instanceMatrix * vec4(position, 1.);
        float sway = max(0., position.y - .8) * .022;
        transformed.x += sin(uTime * 1.3 + iw.x * .5 + iw.z) * sway; transformed.z += cos(uTime * 1.1 + iw.z * .6) * sway;
        vW = iw.xyz; vO = (instanceMatrix * vec4(0.,0.,0.,1.)).xyz;`);
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vW; varying vec3 vO; uniform vec3 uHeroes[3]; uniform float uRing, uTime;')
        .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
        float k = 0.;
        for (int i = 0; i < 3; i++) {
          vec3 a = uHeroes[i] + vec3(0., 1.6, 0.), d = cameraPosition - a;
          float t = clamp(dot(vW - a, d) / dot(d, d), 0., 1.);
          if (uHeroes[i].y > -50.) k = max(k, 1. - smoothstep(1.6, 3., length(vW - a - d * t)));
        }
        float bayer = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715))));
        if (vW.y > .5 && k * .88 > bayer) discard;`)
        .replace('#include <color_fragment>', `#include <color_fragment>
        diffuseColor.rgb *= .8 + .4 * fract(sin(dot(vO.xz, vec2(12.98, 78.2))) * 4375.5);
        float b = smoothstep(0., 3., length(vO.xz) - uRing);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.035,.028,.026), b * .9);`);
    };
    return m;
  }

  #instance(name, list) {
    if (!list.length) return;
    const src = this.models.nature.getObjectByName(name);
    const o = new THREE.Object3D();
    const meshes = []; src.traverse((c) => { if (c.isMesh) meshes.push(c); });
    for (const c of meshes) {
      const im = new THREE.InstancedMesh(c.geometry, (c.material.userData.leafy ??= this.#foliage(c.material)), list.length);
      list.forEach((t, i) => {
        o.position.set(t.x, this.height(t.x, t.z) - 0.08, t.z);
        o.rotation.set(0, t.r, 0); o.scale.setScalar(t.s); o.updateMatrix();
        im.setMatrixAt(i, o.matrix);
      });
      im.castShadow = list[0].near; im.receiveShadow = true; im.frustumCulled = false;
      this.group.add(im);
    }
  }

  #plants() {
    const rnd = random(this.grid.join('').split('').reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 2147483647, 7) || 1);
    const near = {}, far = {};
    const put = (b, n, x, z, s, isNear) => (b[n] ??= []).push({ x, z, s, r: rnd() * 6.28, near: isNear });
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const c = this.at(x, y), X = wx(x), Z = wx(y);
      if (c === 'f') {
        const a = Math.floor(rnd() * 4) * Math.PI / 2 + 0.785, d = 1.05 + rnd() * 0.25; // tile corner, so the path stays clear
        const kind = noise(x * 0.3, y * 0.3) > 0.5 ? (rnd() < 0.5 ? 'pine0' : 'pine1') : (rnd() < 0.78 ? 'oak0' : 'oak1');
        put(near, kind, X + Math.cos(a) * d, Z + Math.sin(a) * d, 0.8 + rnd() * 0.45, true);
        if (rnd() < 0.6) put(near, 'bush', X + rnd() * 1.6 - 0.8, Z + rnd() * 1.6 - 0.8, 0.5 + rnd() * 0.5, true);
      } else if (c === '#') put(near, 'rock' + Math.floor(rnd() * 3), X, Z, 0.95 + rnd() * 0.45, true);
      else if (c === '.' && rnd() < 0.03 && Math.hypot(X, Z) > 9) put(near, 'bush', X + 0.8, Z + 0.8, 0.35 + rnd() * 0.3, true);
    }
    for (let i = 0; i < 900; i++) {
      const a = rnd() * 6.283, r = 30 + Math.pow(rnd(), 0.8) * 55, X = Math.cos(a) * r, Z = Math.sin(a) * r;
      if (Math.abs(X) < 27 && Math.abs(Z) < 27) continue;
      const k = rnd();
      put(far, k < 0.4 ? 'pine0' : k < 0.72 ? 'pine1' : k < 0.88 ? 'oak0' : k < 0.94 ? 'oak1' : 'rock0', X, Z, 1 + rnd() * 0.9, false);
    }
    for (const b of [near, far]) for (const [n, l] of Object.entries(b)) this.#instance(n, l);
    this.#grass(rnd);
  }

  #grass(rnd) {
    const blade = new THREE.BufferGeometry();
    const v = [], col = [];
    for (let k = 0; k < 5; k++) {
      const a = k * 1.26 + 0.3, r = 0.1, c = Math.cos(a), s = Math.sin(a), h = 0.26 + 0.13 * ((k * 7) % 3), w = 0.028;
      v.push(c * r - s * w, 0, s * r + c * w, c * r + s * w, 0, s * r - c * w, c * r * 2.1, h, s * r * 2.1);
      col.push(0.62, 0.62, 0.62, 0.62, 0.62, 0.62, 1, 1, 1);
    }
    blade.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
    blade.setAttribute('normal', new THREE.Float32BufferAttribute(v.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
    blade.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    const mat = new THREE.MeshStandardMaterial({ color: 0x98b84a, vertexColors: true, side: THREE.DoubleSide, roughness: 1 });
    mat.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, { uTime: shared.time, uRing: shared.ring, uHeroes: shared.heroes });
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime, uRing; uniform vec3 uHeroes[3]; varying float vB;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
        vec3 ip = (instanceMatrix * vec4(0.,0.,0.,1.)).xyz;
        float g = sin(uTime * 1.6 + ip.x * .35 + ip.z * .22) * .5 + sin(uTime * 3.1 + ip.x) * .2;
        transformed.x += g * position.y * .45;
        for (int i = 0; i < 3; i++) { vec2 d = ip.xz - uHeroes[i].xz; float l = length(d); transformed.y *= mix(.25, 1., smoothstep(.2, .9, l)); }
        vB = smoothstep(-1., 1., length(ip.xz) - uRing);
        transformed *= 1. - vB * .6;`);
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vB;').replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = mix(diffuseColor.rgb, vec3(.05,.035,.03), vB);');
    };
    const spots = [];
    for (let i = 0; i < 60000 && spots.length < 26000; i++) {
      const X = (rnd() - 0.5) * 62, Z = (rnd() - 0.5) * 62;
      if (this.share('~', X, Z) > 0.05 || this.share('#', X, Z) > 0.3 || Math.hypot(X, Z) < 5.5 + noise(X, Z) * 3) continue;
      if (noise(X * 0.4, Z * 0.4) < 0.28) continue;
      spots.push([X, Z]);
    }
    const im = new THREE.InstancedMesh(blade, mat, spots.length), o = new THREE.Object3D(), c = new THREE.Color();
    spots.forEach(([X, Z], i) => {
      o.position.set(X, this.height(X, Z) - 0.02, Z); o.rotation.y = rnd() * 6.28;
      o.scale.setScalar(0.75 + rnd() * 0.9); o.updateMatrix(); im.setMatrixAt(i, o.matrix);
      im.setColorAt(i, c.setHSL(0.21 + noise(X * 0.2, Z * 0.2) * 0.07, 0.5, 0.42 + rnd() * 0.2));
    });
    im.receiveShadow = true; im.frustumCulled = false; im.userData.own = true;
    this.group.add(im);
  }

  #sky() {
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(260, 32, 20), new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false, uniforms: { uNight: shared.night, uTime: shared.time },
      vertexShader: 'varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }',
      fragmentShader: `varying vec3 vP; uniform float uNight, uTime;
        float h(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
        float n(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y); }
        void main(){
          float y = max(vP.y, 0.);
          vec3 day = mix(vec3(.93,.62,.42), vec3(.25,.42,.62), smoothstep(0., .45, y));
          vec3 ngt = mix(vec3(.13,.13,.25), vec3(.015,.02,.06), smoothstep(0., .5, y));
          vec2 q = vP.xz / (y + .18) * 1.6 + uTime * .006;
          float c = smoothstep(.5, .95, n(q) * .6 + n(q * 2.3) * .3 + n(q * 5.) * .15) * smoothstep(.02, .25, y);
          day = mix(day, vec3(1., .78, .62), c * .75); ngt = mix(ngt, vec3(.1,.1,.2), c * .6);
          vec2 sp = vP.xz / (vP.y + .35) * 70.; float st = step(.988, h(floor(sp))) * (1. - smoothstep(.0, .35, length(fract(sp) - .5)));
          ngt += st * step(.05, y) * (1. - c) * 1.4;
          gl_FragColor = vec4(mix(day, ngt, uNight), 1.);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }));
    this.scene.add(this.sky);
    this.scene.fog = new THREE.Fog(0xc99a78, 48, 135);
    this.sun = new THREE.DirectionalLight(0xffd9a8, 3.2);
    this.sun.position.set(-32, 38, 20);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    Object.assign(this.sun.shadow.camera, { left: -34, right: 34, top: 34, bottom: -34, near: 5, far: 110 });
    this.sun.shadow.bias = -0.0006; this.sun.shadow.normalBias = 0.05;
    this.hemi = new THREE.HemisphereLight(0xb9cfe8, 0x5a4a30, 1.5);
    this.scene.add(this.sun, this.hemi);
  }

  #fire() {
    const geo = new THREE.CylinderGeometry(1, 1, 1, 180, 12, true).translate(0, 0.5, 0);
    this.fire = new THREE.Mesh(geo, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
      uniforms: { uTime: shared.time, uRing: shared.ring },
      vertexShader: 'varying vec2 vU; varying vec3 vW; void main(){ vU = uv; vec4 w = modelMatrix * vec4(position,1.); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
      fragmentShader: `varying vec2 vU; varying vec3 vW; uniform float uTime, uRing;
        float h(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
        float n(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y); }
        void main(){
          float a = atan(vW.z, vW.x); float s = floor(uRing * .9);
          vec2 p = vec2(abs(a) * s, vU.y * 3.2 - uTime * 1.9);
          float f = n(p) * .55 + n(p * 2.1 + 3.) * .3 + n(p * 4.3) * .15;
          float v = smoothstep(vU.y * .95 + .08, vU.y * .95 + .34, f + .12 * (1. - vU.y));
          vec3 c = mix(vec3(1., .16, .02), vec3(1., .75, .25), smoothstep(.15, .9, v * (1. - vU.y)));
          float nearCam = smoothstep(2., 12., distance(vW, cameraPosition));
          gl_FragColor = vec4(c * v * 1.25, v * .75 * nearCam);
        }`,
    }));
    this.fire.frustumCulled = false; this.fire.renderOrder = 5;
    this.scene.add(this.fire);
    this.ringTarget = 35;
  }

  setRing(tiles, snap) { this.ringTarget = tiles * T; if (snap) shared.ring.value = this.ringTarget; }
  setNight(on, snap) { this.nightTarget = on ? 1 : 0; if (snap) shared.night.value = this.nightTarget; }

  update(dt) {
    shared.time.value += dt;
    shared.ring.value += (this.ringTarget - shared.ring.value) * Math.min(1, dt * 0.9);
    const n = (shared.night.value += (this.nightTarget - shared.night.value) * Math.min(1, dt * 0.7));
    this.fire.scale.set(shared.ring.value, 4.6, shared.ring.value);
    this.fire.position.y = -0.3;
    this.sun.color.set(0xffd9a8).lerp(new THREE.Color(0x8ea8ff), n);
    this.sun.intensity = 3.2 - 1.4 * n;
    this.hemi.intensity = 1.5 - 0.25 * n;
    this.hemi.color.set(0xb9cfe8).lerp(new THREE.Color(0x7488cc), n);
    this.scene.fog.color.set(0xc99a78).lerp(new THREE.Color(0x14162a), n);
    if (this.hornLight) this.hornLight.intensity = 18 + 50 * n;
  }
}
