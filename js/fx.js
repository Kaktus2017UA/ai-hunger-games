// Particles, projectiles, pickups and synthesised sound.
import * as THREE from 'three';
import { wx } from './world.js';

const MAX = 900;
export class Fx {
  constructor(scene, models, world) {
    this.scene = scene; this.props = models.props; this.world = world;
    this.items = new Map(); this.traps = []; this.live = [];
    this.p = []; this.geo = new THREE.BufferGeometry();
    this.pos = new Float32Array(MAX * 3); this.col = new Float32Array(MAX * 3); this.size = new Float32Array(MAX);
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    this.geo.setAttribute('color', new THREE.BufferAttribute(this.col, 3));
    this.geo.setAttribute('size', new THREE.BufferAttribute(this.size, 1));
    const pts = new THREE.Points(this.geo, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: 'attribute float size; attribute vec3 color; varying vec3 vC; void main(){ vC = color; vec4 m = modelViewMatrix * vec4(position,1.); gl_PointSize = size * 520. / -m.z; gl_Position = projectionMatrix * m; }',
      fragmentShader: 'varying vec3 vC; void main(){ float d = length(gl_PointCoord - .5); float a = smoothstep(.5, .05, d); gl_FragColor = vec4(vC * a, a); }',
    }));
    pts.frustumCulled = false; pts.renderOrder = 6;
    scene.add(pts);
    this.beam = new THREE.CylinderGeometry(0.5, 0.5, 30, 20, 1, true).translate(0, 15, 0);
    this.embers = 0;
  }

  burst(at, color, n = 24, { speed = 4, size = 0.2, life = 0.7, gravity = 7, up = 2 } = {}) {
    const c = new THREE.Color(color);
    for (let i = 0; i < n && this.p.length < MAX; i++) {
      const v = new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.4, Math.random() - 0.5).normalize().multiplyScalar(speed * (0.3 + Math.random()));
      v.y += up * Math.random();
      this.p.push({ x: at.clone(), v, c, size: size * (0.5 + Math.random()), life: life * (0.6 + Math.random() * 0.6), t: 0, g: gravity });
    }
  }

  ground(x, y, lift = 0) { const X = wx(x), Z = wx(y); return new THREE.Vector3(X, this.world.height(X, Z) + lift, Z); }

  /** Makes the visible pickups match the simulation. */
  sync(items, traps) {
    const ids = new Set(items.map((i) => i.id));
    for (const [id, o] of this.items) if (!ids.has(id)) { this.scene.remove(o); this.items.delete(id); }
    const stack = {};
    for (const it of items) {
      const k = it.x + ',' + it.y, n = (stack[k] = (stack[k] ?? -1) + 1);
      if (this.items.has(it.id)) continue;
      const g = new THREE.Group(), m = this.props.getObjectByName(it.type).clone();
      m.position.set(0, 0, 0);
      if (['sword', 'knife', 'axe', 'spear'].includes(it.type)) { m.rotation.set(Math.PI, 0, 0.22); m.position.y = it.type === 'knife' ? 0.65 : 1.15; } // planted in the ground
      if (it.type === 'bow') m.position.y = 0.8;
      m.scale.setScalar(it.type === 'spear' ? 0.95 : 1.25);
      const halo = new THREE.Mesh(new THREE.RingGeometry(0.46, 0.54, 28).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffd27a, transparent: true, opacity: 0.6, depthWrite: false }));
      halo.position.y = 0.06;
      g.add(m, halo);
      g.position.copy(this.ground(it.x, it.y)); g.position.x += n * 0.55 - (n ? 0.25 : 0); g.position.z += (n % 2) * 0.4;
      g.userData.spin = m;
      this.items.set(it.id, g); this.scene.add(g);
    }
    for (const t of this.traps) this.scene.remove(t);
    this.traps = traps.map((t) => { const m = this.props.getObjectByName('trap').clone(); m.position.copy(this.ground(t.x, t.y, 0.02)); this.scene.add(m); return m; });
  }

  fly(name, from, to, dur, arc, done, scale = 1) {
    const m = this.props.getObjectByName(name).clone();
    m.scale.setScalar(scale); this.scene.add(m);
    this.live.push({ t: 0, dur, tick: (k) => {
      const at = (q) => from.clone().lerp(to, q).add(new THREE.Vector3(0, Math.sin(q * Math.PI) * arc, 0));
      m.position.copy(at(k));
      m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), at(Math.min(1, k + 0.02)).sub(at(k - 0.02)).normalize());
      if (name === 'firebomb') this.burst(m.position, 0xff7a20, 2, { speed: 0.5, size: 0.25, life: 0.4, gravity: -1 });
    }, end: () => { this.scene.remove(m); done?.(); } });
  }

  explode(at) {
    this.burst(at, 0xff6a18, 110, { speed: 8, size: 0.55, life: 0.9, gravity: 3, up: 5 });
    this.burst(at, 0xffd080, 50, { speed: 4, size: 0.7, life: 0.5, gravity: 0 });
    const l = new THREE.PointLight(0xff8030, 300, 22, 1.8); l.position.copy(at).y += 1.5; this.scene.add(l);
    this.live.push({ t: 0, dur: 0.8, tick: (k) => { l.intensity = 300 * (1 - k) ** 2; }, end: () => this.scene.remove(l) });
  }

  supply(x, y, color, done) {
    const g = new THREE.Group(); g.add(this.props.getObjectByName('pod').clone(), this.props.getObjectByName('chute').clone());
    for (const c of g.children) c.position.set(0, 0, 0);
    const b = new THREE.Mesh(this.beam, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.16, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending }));
    const end = this.ground(x, y); b.position.copy(end);
    this.scene.add(g, b);
    this.live.push({ t: 0, dur: 2.4, tick: (k) => {
      g.position.copy(end); g.position.y += 17 * (1 - k); g.rotation.z = Math.sin(k * 9) * 0.12 * (1 - k); g.rotation.y = k * 1.4;
    }, end: () => {
      this.burst(end.clone().setY(end.y + 0.3), color, 40, { speed: 4 });
      done?.();
      this.live.push({ t: 0, dur: 2.5, tick: (k) => { b.material.opacity = 0.16 * (1 - k); g.scale.setScalar(Math.max(0.001, 1 - Math.max(0, k - 0.5) * 2)); }, end: () => this.scene.remove(g, b) });
    } });
  }

  /** Death beacon: light rises from where a tribute fell. */
  soul(at, color) {
    const b = new THREE.Mesh(this.beam, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.5, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending }));
    b.position.copy(at); this.scene.add(b);
    this.burst(at.clone().setY(at.y + 1), color, 90, { speed: 3, size: 0.28, life: 2, gravity: -2 });
    this.live.push({ t: 0, dur: 4, tick: (k) => { b.material.opacity = 0.5 * (1 - k); b.scale.set(1 - k * 0.7, 1, 1 - k * 0.7); }, end: () => this.scene.remove(b) });
  }

  clear() { for (const l of this.live.splice(0)) l.end(); for (const l of this.live.splice(0)) l.end(); this.p = []; }

  update(dt, time, ring) {
    for (const l of [...this.live]) {
      l.t += dt; const k = Math.min(1, l.t / l.dur); l.tick(k);
      if (k >= 1) { this.live.splice(this.live.indexOf(l), 1); l.end(); }
    }
    for (const g of this.items.values()) g.userData.spin.rotation.y = time * 0.8;
    this.embers += dt * 40;
    while (this.embers > 1) {
      this.embers--;
      if (this.p.length > MAX - 250) continue;
      const a = Math.random() * 6.283, r = ring + Math.random() * 1.5;
      this.p.push({ x: new THREE.Vector3(Math.cos(a) * r, Math.random() * 2, Math.sin(a) * r), v: new THREE.Vector3(-Math.cos(a) * 0.5, 1.4 + Math.random() * 2, -Math.sin(a) * 0.5), c: new THREE.Color(1, 0.4, 0.08), size: 0.1 + Math.random() * 0.1, life: 2.5, t: 0, g: 0 });
    }
    this.p = this.p.filter((p) => (p.t += dt) < p.life);
    this.p.forEach((p, i) => {
      p.v.y -= p.g * dt; p.x.addScaledVector(p.v, dt);
      const f = 1 - p.t / p.life;
      this.pos.set([p.x.x, p.x.y, p.x.z], i * 3); this.col.set([p.c.r * f, p.c.g * f, p.c.b * f], i * 3); this.size[i] = p.size * (0.4 + 0.6 * f);
    });
    this.geo.setDrawRange(0, this.p.length);
    for (const a of ['position', 'color', 'size']) this.geo.attributes[a].needsUpdate = true;
  }
}

export class Sound {
  constructor() { this.on = true; }
  wake() {
    if (this.ac) { this.ac.resume(); return; }
    const ac = (this.ac = new AudioContext());
    this.out = ac.createGain(); this.out.gain.value = this.on ? 0.5 : 0; this.out.connect(ac.destination);
    this.nb = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate);
    const d = this.nb.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    // Wind bed
    const s = ac.createBufferSource(); s.buffer = this.nb; s.loop = true;
    const f = ac.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 320;
    const g = ac.createGain(); g.gain.value = 0.07; const l = ac.createOscillator(); l.frequency.value = 0.12; const lg = ac.createGain(); lg.gain.value = 0.035;
    l.connect(lg).connect(g.gain); l.start(); s.connect(f).connect(g).connect(this.out); s.start();
  }
  toggle() { this.on = !this.on; if (this.out) this.out.gain.value = this.on ? 0.5 : 0; return this.on; }
  noise(dur, freq, vol, type = 'lowpass', to = freq) {
    if (!this.ac) return; const { ac } = this, t = ac.currentTime;
    const s = ac.createBufferSource(); s.buffer = this.nb; const f = ac.createBiquadFilter(); f.type = type; f.frequency.setValueAtTime(freq, t); f.frequency.exponentialRampToValueAtTime(to, t + dur);
    const g = ac.createGain(); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur); s.connect(f).connect(g).connect(this.out); s.start(t, Math.random()); s.stop(t + dur);
  }
  tone(freq, dur, vol, type = 'sine', to = freq, delay = 0) {
    if (!this.ac) return; const { ac } = this, t = ac.currentTime + delay;
    const o = ac.createOscillator(); o.type = type; o.frequency.setValueAtTime(freq, t); o.frequency.exponentialRampToValueAtTime(to, t + dur);
    const g = ac.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(vol, t + 0.015); g.gain.exponentialRampToValueAtTime(0.001, t + dur); o.connect(g).connect(this.out); o.start(t); o.stop(t + dur);
  }
  swing() { this.noise(0.22, 900, 0.35, 'bandpass', 2600); }
  hit() { this.noise(0.16, 1400, 0.7, 'lowpass', 200); this.tone(150, 0.18, 0.5, 'triangle', 60); }
  clang() { this.tone(1900, 0.35, 0.12, 'square', 1500); this.tone(2750, 0.25, 0.08, 'square'); this.hit(); }
  bow() { this.tone(320, 0.12, 0.25, 'triangle', 110); this.noise(0.3, 3000, 0.15, 'highpass', 5000); }
  boom() { this.noise(1.3, 900, 1.2, 'lowpass', 60); this.tone(90, 0.9, 0.9, 'sine', 30); }
  cannon() { this.noise(2.4, 500, 1.5, 'lowpass', 40); this.tone(70, 1.8, 1.2, 'sine', 24); }
  pick() { this.tone(620, 0.1, 0.15, 'triangle'); this.tone(930, 0.16, 0.15, 'triangle', 930, 0.08); }
  heal() { [523, 659, 784].forEach((f, i) => this.tone(f, 0.35, 0.13, 'sine', f, i * 0.09)); }
  snap() { this.noise(0.09, 4000, 0.9, 'highpass', 1500); this.tone(1200, 0.15, 0.25, 'square', 300); }
  drop() { [988, 1318, 1568].forEach((f, i) => this.tone(f, 1.1, 0.1, 'sine', f, i * 0.2)); }
  tick(last) { this.tone(last ? 880 : 440, last ? 0.8 : 0.18, 0.25, 'triangle'); }
  win() { [392, 523, 659, 784, 1046].forEach((f, i) => { this.tone(f, 1.4, 0.16, 'triangle', f, i * 0.17); this.tone(f / 2, 1.4, 0.12, 'sine', f / 2, i * 0.17); }); }
}
