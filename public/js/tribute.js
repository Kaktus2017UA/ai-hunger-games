// One fighter: procedural animation on top of the Blender rig parts.
import * as THREE from 'three';
import { wx } from './world.js';

const PARTS = ['hips', 'torso', 'head', 'armL', 'armR', 'foreL', 'foreR', 'legL', 'legR', 'shinL', 'shinR'];
const WEAPON_ORDER = ['sword', 'axe', 'spear', 'bow', 'knife'];
const ease = (t) => t * t * (3 - 2 * t);
const bump = (t) => Math.sin(Math.PI * Math.min(1, Math.max(0, t)));

export class Tribute {
  constructor(id, models, world, color) {
    this.id = id; this.world = world; this.props = models.props;
    this.root = new THREE.Group();
    this.body = models[id].clone();
    this.root.add(this.body);
    this.root.scale.setScalar(1.5);
    this.n = {};
    for (const p of PARTS) this.n[p] = this.body.getObjectByName(p);
    this.hipY = this.n.hips.position.y;
    this.mats = new Set();
    this.body.traverse((o) => { if (o.isMesh) { o.material = o.material.clone(); this.mats.add(o.material); o.material.userData.e = o.material.emissive.clone(); o.material.userData.ei = o.material.emissiveIntensity; } });
    this.handR = new THREE.Group(); this.handR.position.set(0, -0.38, 0); this.n.foreR.add(this.handR);
    this.handL = new THREE.Group(); this.handL.position.set(0, -0.38, 0); this.n.foreL.add(this.handL);
    this.disc = new THREE.Mesh(new THREE.RingGeometry(0.62, 0.74, 40).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.85, depthWrite: false }));
    this.disc.position.y = 0.07; this.root.add(this.disc);
    this.light = new THREE.PointLight(color, 5, 6, 1.8); this.light.position.set(0, 1.6, 0.5); this.root.add(this.light);
    this.t = Math.random() * 10; this.yaw = 0; this.yawTo = 0;
    this.reset();
  }

  reset() { this.alive = true; this.act = null; this.path = null; this.run = 0; this.flash = 0; this.weapon = undefined; this.dead = 0; this.mood = 'idle'; this.root.visible = true; }

  place(x, y) { this.tx = x; this.ty = y; this.root.position.set(wx(x), this.world.height(wx(x), wx(y)), wx(y)); }

  face(x, y) { const dx = wx(x) - this.root.position.x, dz = wx(y) - this.root.position.z; if (Math.abs(dx) + Math.abs(dz) > 0.1) this.yawTo = Math.atan2(dx, dz); }

  hold(inv, arrows) { const w = WEAPON_ORDER.find((i) => inv.includes(i) && (i !== 'bow' || arrows > 0)) ?? null; this.wield(w); }

  wield(w) {
    if (w === this.weapon) return;
    this.weapon = w;
    this.handR.clear(); this.handL.clear();
    if (!w || w === 'fists') return;
    const m = this.props.getObjectByName(w).clone();
    m.position.set(0, 0, 0); m.rotation.x = Math.PI / 2; m.scale.setScalar(1.15);
    (w === 'bow' ? this.handL : this.handR).add(m);
  }

  walk(path, perTile = 0.3) {
    this.path = { pts: path.map((p) => new THREE.Vector3(wx(p.x), 0, wx(p.y))), t: 0, dur: (path.length - 1) * perTile };
    const e = path[path.length - 1]; this.tx = e.x; this.ty = e.y;
    return this.path.dur;
  }

  play(kind, dur) { this.act = { kind, t: 0, dur }; return dur; }
  hurt() { this.flash = 1; if (!this.act || this.act.kind === 'defend') this.play('hurt', 0.45); }
  die() { this.alive = false; this.act = null; this.path = null; this.disc.visible = false; this.light.intensity = 0; }

  get top() { return this.root.position.clone().add(new THREE.Vector3(0, 4.1 * (1 - this.dead * 0.75), 0)); }

  update(dt) {
    this.t += dt;
    const { n } = this;
    if (this.path) {
      const p = this.path; p.t += dt;
      const f = Math.min(1, p.t / p.dur) * (p.pts.length - 1), i = Math.min(p.pts.length - 2, Math.floor(f));
      const a = p.pts[i], b = p.pts[i + 1];
      this.root.position.lerpVectors(a, b, f - i);
      this.yawTo = Math.atan2(b.x - a.x, b.z - a.z);
      if (p.t >= p.dur) this.path = null;
    }
    this.root.position.y = Math.max(-0.5, this.world.height(this.root.position.x, this.root.position.z));
    this.run += ((this.path ? 1 : 0) - this.run) * Math.min(1, dt * 12);
    let d = (this.yawTo - this.yaw) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2;
    this.yaw += d * Math.min(1, dt * 11);
    this.root.rotation.y = this.yaw;

    // Base pose: breathing idle blended into a run cycle.
    const r = this.run, i = 1 - r, c = this.t * 11, s = Math.sin(c), b = Math.sin(this.t * 2);
    const P = {
      hipY: this.hipY - 0.05 * i + Math.abs(Math.cos(c)) * 0.1 * r + b * 0.012 * i, lean: 0.05 * i + 0.28 * r, twist: s * 0.22 * r, side: 0,
      armL: [-0.15 * i + s * 0.95 * r, 0, 0.14 + 0.03 * b], armR: [-0.25 * i - s * 0.75 * r, 0, -0.14 - 0.03 * b], foreL: -0.35 * i - 1.2 * r, foreR: -0.55 * i - 1.1 * r,
      legL: -0.1 * i - s * 0.95 * r, legR: 0.08 * i + s * 0.95 * r, shinL: 0.12 * i + Math.max(0, s + 0.35) * 1.15 * r, shinR: 0.12 * i + Math.max(0, -s + 0.35) * 1.15 * r,
      head: [0.02 * b - 0.15 * r, 0.25 * Math.sin(this.t * 0.7) * i, 0], forward: 0,
    };
    if (this.act) {
      this.act.t += dt;
      const k = Math.min(1, this.act.t / this.act.dur);
      this.#act(P, this.act.kind, k);
      if (k >= 1 && this.act.kind !== 'defend' && this.act.kind !== 'stunned') this.act = null;
    }
    if (this.mood === 'win' && this.alive) {
      P.armL = [-2.9, 0, 0.35 + b * 0.1]; P.armR = [-2.9 + Math.sin(this.t * 6) * 0.15, 0, -0.3]; P.foreL = P.foreR = -0.15;
      P.hipY += Math.abs(Math.sin(this.t * 5)) * 0.14; P.head = [-0.3, 0, 0];
    }
    if (!this.alive) {
      this.dead = Math.min(1, this.dead + dt * 1.5);
      const k = ease(this.dead);
      P.hipY = this.hipY * (1 - k) + 0.24 * k; P.lean = 0; this.body.rotation.x = -1.5 * k;
      P.armL = [-0.3, 0, 1.1 * k]; P.armR = [0.1, 0, -0.9 * k]; P.foreL = P.foreR = -0.3; P.legL = 0.15; P.legR = -0.35 * k; P.shinR = 0.6 * k; P.shinL = 0.1; P.head = [0.1, 0.5 * k, 0];
      this.body.position.y = 0.1 * k;
      this.handR.visible = this.handL.visible = k < 0.5;
    } else { this.body.rotation.x = 0; this.body.position.y = 0; this.handR.visible = this.handL.visible = true; this.disc.visible = true; this.light.intensity = 5; }

    const q = Math.min(1, dt * 20), L = (o, ax, v) => { o.rotation[ax] += (v - o.rotation[ax]) * q; };
    n.hips.position.y += (P.hipY - n.hips.position.y) * q;
    n.hips.position.z += (P.forward - n.hips.position.z) * q;
    L(n.torso, 'x', P.lean); L(n.torso, 'y', P.twist); L(n.torso, 'z', P.side);
    L(n.head, 'x', P.head[0]); L(n.head, 'y', P.head[1]); L(n.head, 'z', P.head[2]);
    for (const a of ['armL', 'armR']) { L(n[a], 'x', P[a][0]); L(n[a], 'y', P[a][1]); L(n[a], 'z', P[a][2]); }
    for (const a of ['foreL', 'foreR', 'legL', 'legR', 'shinL', 'shinR']) L(n[a], 'x', P[a]);

    this.flash = Math.max(0, this.flash - dt * 3.2);
    for (const m of this.mats) {
      m.emissive.copy(m.userData.e).lerp(new THREE.Color(1, 0.12, 0.08), this.flash * 0.8);
      m.emissiveIntensity = this.alive ? m.userData.ei + this.flash * 0.9 : m.userData.ei * (1 - this.dead);
    }
  }

  #act(P, kind, k) {
    const wind = k < 0.4 ? ease(k / 0.4) : 1 - ease(Math.min(1, (k - 0.4) / 0.16)); // pull back, then strike
    const hit = k < 0.4 ? 0 : k < 0.56 ? ease((k - 0.4) / 0.16) : 1 - ease((k - 0.56) / 0.44);
    if (kind === 'slash') {
      P.armR = [-2.7 * wind - 1.0 * hit, 0.5 * hit, -0.5 * wind + 0.35 * hit]; P.foreR = -1.1 * wind - 0.15 * hit;
      P.twist = -0.6 * wind + 0.65 * hit; P.lean = -0.1 * wind + 0.4 * hit; P.forward = 0.5 * hit; P.legR = 0.4 * hit; P.legL = -0.6 * hit; P.shinL = 0.5 * hit;
    } else if (kind === 'thrust') {
      P.armR = [0.6 * wind - 1.45 * hit, 0, -0.2]; P.foreR = -1.7 * wind - 0.1 * hit; P.twist = -0.7 * wind + 0.6 * hit; P.lean = 0.35 * hit; P.forward = 0.6 * hit; P.legL = -0.7 * hit; P.shinL = 0.6 * hit; P.legR = 0.5 * hit;
      if (this.handR.children[0]) this.handR.children[0].rotation.x = Math.PI / 2 + hit * 1.45;
    } else if (kind === 'punch') {
      P.armR = [0.5 * wind - 1.5 * hit, 0, -0.1]; P.foreR = -2 * wind - 0.05; P.armL = [-1.1, 0, 0.1]; P.foreL = -1.6; P.twist = -0.5 * wind + 0.6 * hit; P.forward = 0.45 * hit; P.lean = 0.25;
    } else if (kind === 'shoot') {
      const a = Math.min(1, k * 5) * (k > 0.8 ? (1 - k) * 5 : 1), pull = k < 0.5 ? ease(k / 0.5) : 0;
      P.twist = -1.2 * a; P.head = [0, 1.1 * a, 0]; P.armL = [-1.52 * a, 1.15 * a, 0.05]; P.foreL = 0; P.armR = [-1.4 * a, 0.2 * a, -0.9 * pull]; P.foreR = -0.6 - 1.6 * pull;
    } else if (kind === 'throw') {
      P.armR = [-2.9 * wind - 0.9 * hit, 0, -0.2]; P.foreR = -1.4 * wind; P.twist = -0.6 * wind + 0.6 * hit; P.lean = -0.25 * wind + 0.35 * hit; P.legL = -0.5;
    } else if (kind === 'defend') {
      const a = Math.min(1, k * 6);
      P.armL = [-1.35 * a, -0.6 * a, 0]; P.armR = [-1.3 * a, 0.6 * a, 0]; P.foreL = P.foreR = -1.5 * a; P.hipY -= 0.14 * a; P.legL = -0.5 * a; P.shinL = 0.7 * a; P.legR = 0.15; P.shinR = 0.5 * a; P.lean = 0.18;
    } else if (kind === 'use') {
      const a = bump(k); P.armL = [-1.5 * a, -0.5 * a, 0]; P.foreL = -1.9 * a; P.head = [-0.35 * a, 0, 0];
    } else if (kind === 'pick') {
      const a = bump(k); P.hipY -= 0.42 * a; P.lean = 0.9 * a; P.legL = -1.1 * a; P.shinL = 1.6 * a; P.legR = -0.3 * a; P.shinR = 1.2 * a; P.armL = [-1.2 * a, 0, 0]; P.foreL = -0.2;
    } else if (kind === 'hurt') {
      const a = bump(k); P.lean = -0.5 * a; P.twist = 0.4 * a; P.head = [-0.4 * a, 0, 0.2 * a]; P.forward = -0.3 * a; P.armL = [0.4 * a, 0, 0.6 * a];
    } else if (kind === 'stunned') {
      P.head = [0.4, Math.sin(this.t * 5) * 0.4, Math.cos(this.t * 5) * 0.25]; P.lean = 0.35; P.side = Math.sin(this.t * 3) * 0.1; P.armL = [0.1, 0, 0.1]; P.armR = [0.1, 0, -0.1]; P.foreL = P.foreR = -0.1;
    }
    if (kind !== 'thrust' && this.handR.children[0]) this.handR.children[0].rotation.x = Math.PI / 2;
  }
}
