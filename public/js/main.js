import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { World, loadModels, shared, wx } from './world.js';
import { Tribute } from './tribute.js';
import { Fx, Sound } from './fx.js';

const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const IDS = ['claude', 'codex', 'qwen'];
const NAME = { claude: 'Claude', codex: 'Codex', qwen: 'Qwen' };
const COLOR = { claude: 0xff8a5c, codex: 0x2ff0cc, qwen: 0xb08cff };
const GIFTS = { medkit: 'Medkit', bread: 'Bread', sword: 'Sword', axe: 'Axe', bow: 'Bow', spear: 'Spear', armor: 'Armor', firebomb: 'Firebomb', trap: 'Trap' };
const speed = Number(new URLSearchParams(location.search).get('speed')) || 1;
const wait = (s) => new Promise((r) => setTimeout(r, (s * 1000) / speed));
const api = async (path, body) => {
  const r = await fetch(path, body ? { method: 'POST', body: JSON.stringify(body) } : undefined);
  const j = await r.json(); if (!r.ok) throw new Error(j.error); return j;
};

// ---------- scene ----------
const renderer = new THREE.WebGLRenderer({ canvas: $('view'), antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.0;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(42, 1, 0.3, 400);
camera.position.set(20, 18, 34);
const controls = new OrbitControls(camera, renderer.domElement);
Object.assign(controls, { enableDamping: true, maxPolarAngle: 1.42, minDistance: 5, maxDistance: 75, enablePan: true });
const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 }));
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.42, 0.5, 0.9);
composer.addPass(bloom); composer.addPass(new OutputPass());
// TikTok view is a fixed 540x960 stage scaled to fit, so it looks the same in any window and in recordings.
let tall = (new URLSearchParams(location.search).get('view') ?? localStorage.getItem('view')) === 'tiktok';
const view = { w: 1, h: 1, scale: 1 };
function resize() {
  const s = $('stage').style; document.body.classList.toggle('tiktok', tall);
  if (tall) {
    Object.assign(view, { w: 540, h: 960, scale: Math.min(innerWidth / 540, innerHeight / 960) });
    const side = (innerWidth - 540 * view.scale) / 2;
    s.transform = `translate(${side}px, ${(innerHeight - 960 * view.scale) / 2}px) scale(${view.scale})`;
    document.body.classList.toggle('tight', side < 150);
  } else { Object.assign(view, { w: innerWidth, h: innerHeight, scale: 1 }); s.transform = ''; }
  for (const b of document.querySelectorAll('.viewmode')) b.textContent = tall ? 'Wide view' : 'TikTok view';
  renderer.setPixelRatio(tall ? Math.min(devicePixelRatio * view.scale, 2) : Math.min(devicePixelRatio, 1.5));
  renderer.setSize(view.w, view.h, false); composer.setPixelRatio(renderer.getPixelRatio()); composer.setSize(view.w, view.h);
  camera.aspect = view.w / view.h; camera.fov = tall ? 55 : 42;
  // Cards cover the left side, so centre the action in what is left.
  if (!tall && innerWidth > 900) camera.setViewOffset(innerWidth, innerHeight, -120, 0, innerWidth, innerHeight);
  // Cards and speech sit on top in the tall view, so fighters stand a little lower.
  else if (tall) camera.setViewOffset(view.w, view.h, 0, -80, view.w, view.h); else camera.clearViewOffset();
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize); resize();
for (const b of document.querySelectorAll('.viewmode')) b.onclick = () => { tall = !tall; localStorage.setItem('view', tall ? 'tiktok' : 'wide'); resize(); };

const models = await loadModels();
const world = new World(scene, models);
const fx = new Fx(scene, models, world);
const sound = new Sound();
const heroes = Object.fromEntries(IDS.map((id) => [id, new Tribute(id, models, world, COLOR[id])]));
for (const h of Object.values(heroes)) { scene.add(h.root); h.root.visible = false; }

// ---------- camera ----------
const CAMS = ['Director', 'Overview', 'Claude', 'Codex', 'Qwen', 'Free'];
const cam = { mode: 'Director', look: new THREE.Vector3(), dist: 34, az: 0.6, el: 0.62, want: { look: new THREE.Vector3(), dist: 34, el: 0.62 }, spin: 0.05 };
function setCam(m) { cam.mode = m; $('cam').textContent = 'Camera: ' + m; }
$('cam').onclick = () => { const l = CAMS.filter((m) => !IDS.includes(m.toLowerCase()) || cards[m.toLowerCase()]); setCam(l[(l.indexOf(cam.mode) + 1) % l.length]); };
controls.addEventListener('start', () => setCam('Free'));
/** A tall frame is narrow: stack far-apart fighters in depth, then back off until everyone fits across. */
function frameTall(who, w, dt) {
  // Anyone standing right next to the action belongs in the shot too.
  const near = IDS.filter((i) => who.includes(i) || (who.length > 1 && heroes[i].alive && heroes[i].root.visible && heroes[i].root.position.distanceTo(w.look) < 6));
  const pts = near.map((i) => heroes[i].root.position), talking = IDS.some((i) => tags[i].off.live); let far = 4, axis = null;
  for (const a of pts) for (const b of pts) { const d = Math.hypot(a.x - b.x, a.z - b.z); if (d > far) { far = d; axis = Math.atan2(a.x - b.x, a.z - b.z); } }
  if (axis !== null) {
    // Nearest azimuth about 30 degrees off the line between them, from either end.
    let off = Infinity;
    for (const t of [0.55, -0.55, Math.PI + 0.55, Math.PI - 0.55]) { const d = Math.atan2(Math.sin(axis + t - cam.az), Math.cos(axis + t - cam.az)); if (Math.abs(d) < Math.abs(off)) off = d; }
    cam.az += Math.max(-0.6, Math.min(0.6, off)) * dt;
  }
  let half = 0, deep = 0;
  for (const p of pts) { const x = p.x - w.look.x, z = p.z - w.look.z; half = Math.max(half, Math.abs(x * Math.cos(cam.az) - z * Math.sin(cam.az))); deep = Math.max(deep, x * Math.sin(cam.az) + z * Math.cos(cam.az)); }
  w.dist = Math.min(62, Math.max(11, (half + 2.7) / 0.29 + deep) * (talking ? 1.25 : 1)); w.el = 0.42 + Math.min(0.3, deep * 0.03);
}
let focus = null; // ids the director is watching
function updateCamera(dt) {
  if (cam.mode === 'Free') { controls.update(); return; }
  const living = IDS.filter((i) => heroes[i].alive && heroes[i].root.visible);
  const one = cam.mode.toLowerCase();
  let who = IDS.includes(one) ? [one] : cam.mode === 'Overview' ? [] : focus?.length ? focus : living;
  const w = cam.want;
  if (who.length) {
    const b = new THREE.Box3(); for (const i of who) b.expandByPoint(heroes[i].root.position);
    b.getCenter(w.look); const spread = b.getSize(new THREE.Vector3()).length();
    w.look.y += 1.3; w.dist = Math.min(46, (focus?.length || IDS.includes(one) ? 10 : 14) + spread * 1.0); w.el = 0.4 + Math.min(0.32, spread * 0.012);
    if (tall) frameTall(who, w, dt);
  } else { w.look.set(0, 0, 0); w.dist = tall ? 78 : 60; w.el = 0.85; }
  const champ = IDS.map((i) => heroes[i]).find((h) => h.mood === 'win');
  if (champ) { w.look.y -= tall ? 2.4 : 1.3; w.dist = tall ? 18 : 15; w.el = 0.3; champ.yawTo = Math.atan2(camera.position.x - champ.root.position.x, camera.position.z - champ.root.position.z); }
  const k = 1 - Math.exp(-dt * 1.9);
  cam.look.lerp(w.look, k); cam.dist += (w.dist - cam.dist) * k; cam.el += (w.el - cam.el) * k; cam.az += dt * cam.spin;
  // Swing around the cornucopia when it stands between the camera and the action.
  const hx = -cam.look.x, hz = -4 - cam.look.z, hd = Math.hypot(hx, hz), reach = cam.dist * Math.cos(cam.el);
  if (who.length && hd < reach) {
    const off = Math.atan2(Math.sin(cam.az - Math.atan2(hx, hz)), Math.cos(cam.az - Math.atan2(hx, hz))), clear = Math.min(1.9, 0.5 + 4.5 / Math.max(1, hd));
    if (Math.abs(off) < clear) cam.az += (off < 0 ? -1 : 1) * dt * 1.3 * Math.min(1, (clear - Math.abs(off)) * 2.5);
  }
  camera.position.set(cam.look.x + Math.sin(cam.az) * Math.cos(cam.el) * cam.dist, cam.look.y + Math.sin(cam.el) * cam.dist, cam.look.z + Math.cos(cam.az) * Math.cos(cam.el) * cam.dist);
  camera.position.y = Math.max(camera.position.y, world.height(camera.position.x, camera.position.z) + 1.2);
  if (shake > 0) { shake = Math.max(0, shake - dt * 1.6); camera.position.add(new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(shake * 0.7)); }
  camera.lookAt(cam.look); controls.target.copy(cam.look);
}
let shake = 0;

// ---------- overlay ----------
const tags = {};
for (const id of IDS) {
  const t = el('div', 'tag'); t.style.setProperty('--c', `var(--${id})`);
  const say = el('div', 'say'), mini = el('div', 'mini'), bar = el('i');
  say.dataset.name = NAME[id]; mini.append(bar); t.append(say, el('b', '', NAME[id]), mini); $('labels').append(t); t.hidden = true;
  tags[id] = { t, say, bar, off: { x: 0, y: 0, live: false } };
}
const floats = [];
function float(id, text, cls) {
  const d = el('div', 'float ' + cls); d.append(el('span', '', text)); $('labels').append(d);
  floats.push({ d, at: heroes[id].top.add(new THREE.Vector3(Math.random() * 0.8 - 0.4, -0.6, 0)) });
  setTimeout(() => { d.remove(); floats.splice(floats.findIndex((f) => f.d === d), 1); }, 1250);
}
const v = new THREE.Vector3();
function project(node, p) {
  v.copy(p).project(camera);
  node.style.visibility = v.z > 1 ? 'hidden' : 'visible';
  node.style.transform = `translate(${((v.x + 1) / 2) * view.w}px, ${((1 - v.y) / 2) * view.h}px)`;
}
/** Keeps speech bubbles readable: side by side (stacked in the tall view) when fighters stand close, never under the header or cards. */
function spreadSpeech() {
  const left = !tall && innerWidth > 900 ? $('cards').getBoundingClientRect().right + 12 : 8, top = tall ? $('cards').offsetTop + $('cards').offsetHeight + 10 : $('top').getBoundingClientRect().bottom + 8;
  const talk = [];
  for (const id of IDS) {
    const { t, say } = tags[id]; if (t.hidden || !say.classList.contains('on')) continue;
    v.copy(heroes[id].top).project(camera);
    const w = say.offsetWidth, h = say.offsetHeight, x = ((v.x + 1) / 2) * view.w, y = ((1 - v.y) / 2) * view.h - (t.offsetHeight - say.offsetTop);
    talk.push({ id, w, h, x, y, nx: x, ny: Math.max(top, y) });
  }
  if (tall) {
    talk.sort((a, b) => b.y - a.y);
    let floor = Infinity;
    for (const a of talk) { a.nx = Math.min(view.w - a.w / 2 - 12, Math.max(a.w / 2 + 12, a.x)); a.ny = floor = Math.min(a.ny, floor - a.h - 8); }
    let roof = top; for (const a of talk.toReversed()) { a.ny = Math.max(a.ny, roof); roof = a.ny + a.h + 8; }
  }
  $('labels').classList.toggle('talking', talk.length > 0);
  talk.sort((a, b) => a.x - b.x);
  for (let pass = 0; pass < 60 && !tall; pass++) {
    for (let i = 0; i < talk.length; i++) for (let j = i + 1; j < talk.length; j++) {
      const a = talk[i], b = talk[j], gap = (a.w + b.w) / 2 + 10 - (b.nx - a.nx);
      if (gap > 0 && a.ny < b.ny + b.h + 40 && b.ny < a.ny + a.h + 40) { a.nx -= gap / 2; b.nx += gap / 2; }
    }
    for (const a of talk) a.nx = Math.min(view.w - a.w / 2 - 8, Math.max(left + a.w / 2, a.nx));
  }
  for (const a of talk) {
    const o = tags[a.id].off, first = !o.live; o.live = true;
    o.x += (a.nx - a.x - o.x) * (first ? 1 : 0.4); o.y += (a.ny - a.y - o.y) * (first ? 1 : 0.4);
    tags[a.id].say.style.translate = `${o.x}px ${o.y}px`;
  }
  for (const id of IDS) if (!talk.some((a) => a.id === id)) tags[id].off.live = false;
}
let bannerTimer;
function banner(text, sub = '', s = 2.4) {
  const b = $('banner'); b.replaceChildren(text, el('small', '', sub)); b.classList.add('on');
  clearTimeout(bannerTimer); bannerTimer = setTimeout(() => b.classList.remove('on'), s * 1000);
}
function feed(text, big) {
  const f = $('feed'); f.append(el('li', big ? 'big' : '', text)); while (f.children.length > 7) f.firstChild.remove();
}

const cards = {};
function buildCards(seats, live) {
  $('cards').replaceChildren();
  for (const id of IDS) delete cards[id];
  for (const id of IDS.filter((i) => seats[i])) {
    const c = el('article', 'card ' + id), head = el('button', 'head'), img = el('img'); img.src = `assets/img/${id}.jpg`; img.alt = '';
    const mid = el('div'); mid.append(el('div', 'name', NAME[id]), el('div', 'model', seats[id].model)); mid.lastChild.title = seats[id].model;
    const right = el('div'), hp = el('div', 'hp', '100'), think = el('div', 'think'); right.append(hp, think);
    head.append(img, mid, right); head.title = `Follow ${NAME[id]}`; head.onclick = () => setCam(cam.mode === NAME[id] ? 'Director' : NAME[id]);
    const bars = el('div', 'bars'), b1 = el('div', 'bar'), b2 = el('div', 'bar food'), hpb = el('i'), fb = el('i'); b1.append(hpb); b2.append(fb); b2.title = 'Food'; bars.append(b1, b2);
    const inv = el('div', 'inv'), thought = el('div', 'thought'); thought.title = 'Secret thought: the other tributes cannot see this';
    c.append(head, bars, inv, thought);
    cards[id] = { c, hp, think, hpb, fb, inv, thought };
    if (live) {
      const g = el('div', 'gift'), sel = el('select'), go = el('button', '', 'Send gift'); sel.setAttribute('aria-label', `Sponsor gift for ${NAME[id]}`);
      for (const [k, n] of Object.entries(GIFTS)) { const o = el('option', '', n); o.value = k; sel.append(o); }
      go.onclick = () => api('/api/gift', { to: id, item: sel.value }).catch((e) => feed(e.message));
      g.append(sel, go); c.append(g); cards[id].go = go;
    }
    $('cards').append(c);
  }
}
let nextGift = 1, round = 0, thinking = {};
function gifts() { for (const id of IDS) { const g = cards[id]?.go; if (!g) continue; const open = round + 1 >= nextGift; g.disabled = !open || !heroes[id].alive; g.textContent = open ? 'Send gift' : `Round ${nextGift}`; } }

function stats(state) {
  for (const t of state.tributes) {
    const c = cards[t.id]; if (!c) continue;
    c.hp.textContent = t.hp; c.hpb.style.width = t.hp + '%'; c.fb.style.width = t.food + '%'; tags[t.id].bar.style.width = t.hp + '%';
    const parts = t.inv.map((i) => (i === 'bow' ? `bow (${t.arrows})` : i)); if (t.armor > 0) parts.push(`armor ${t.armor}`);
    c.inv.textContent = t.alive ? parts.join(', ') || 'Empty-handed' : `Fell in round ${t.diedRound}`;
    c.c.classList.toggle('dead', !t.alive);
  }
}

/** Puts everything exactly where the simulation says it is. */
function snap(state, hard) {
  round = state.round;
  for (const t of state.tributes) {
    const h = heroes[t.id];
    if (hard || (h.tx !== t.x || h.ty !== t.y)) h.place(t.x, t.y);
    if (t.alive && !h.alive) h.reset();
    if (!t.alive && h.alive) h.die();
    h.root.visible = true; tags[t.id].t.hidden = !t.alive; h.hold(t.inv, t.arrows);
  }
  fx.sync(state.items, state.traps); stats(state);
  world.setRing(state.ring, hard); world.setNight(state.night, hard); gifts();
}

// ---------- playback ----------
let photo = false;
const cause = { ring: 'the fire', hunger: 'hunger' };
function damage(id, dmg, crit) { float(id, `-${dmg}`, crit ? 'crit' : 'dmg'); heroes[id].hurt(); const c = cards[id]; const hp = Math.max(0, Number(c.hp.textContent) - dmg); c.hp.textContent = hp; c.hpb.style.width = hp + '%'; tags[id].bar.style.width = hp + '%'; }

async function playEvent(e) {
  if (e.t === 'photo') { photo = true; banner('Photo finish', 'Everyone left fell at once. Most damage dealt wins.', 3); feed('Photo finish: most damage dealt wins', true); await wait(2.2); return; }
  const h = heroes[e.who];
  if (e.t === 'attack') {
    const f = heroes[e.target]; focus = [e.who, e.target];
    h.wield(e.weapon); h.face(e.to.x, e.to.y); if (f.alive) f.face(e.from.x, e.from.y);
    const a = h.root.position.clone(), b = f.root.position.clone(); a.y += 2.2; b.y += 2.1;
    const land = () => {
      if (e.hit) { damage(e.target, e.dmg, e.crit); shake = e.crit ? 0.6 : 0.25; fx.burst(b, e.blocked ? 0xffe6a0 : 0xff4a30, e.crit ? 50 : 26, { speed: 5 }); (e.blocked ? sound.clang() : sound.hit()); } else float(e.target, 'Miss', '');
      feed(e.hit ? `${NAME[e.who]} ${e.crit ? 'crushes' : 'hits'} ${NAME[e.target]} with ${e.weapon === 'fists' ? 'bare fists' : 'the ' + e.weapon}, ${e.dmg} damage` : `${NAME[e.who]} misses ${NAME[e.target]}`);
    };
    if (e.weapon === 'bow') {
      h.play('shoot', 0.9); await wait(0.45); sound.bow();
      if (!e.hit) b.add(new THREE.Vector3(1.1, 0.5, 0.7));
      await new Promise((r) => fx.flyOrSkip(() => fx.fly('arrow', a, b, 0.28, 0.35, r, 1.3), r)); land(); await wait(0.6);
    } else {
      h.play(e.weapon === 'spear' ? 'thrust' : e.weapon === 'fists' ? 'punch' : 'slash', 0.75); await wait(0.28); sound.swing(); await wait(0.1); land(); await wait(0.65);
    }
  } else if (e.t === 'bomb') {
    focus = [e.who, ...e.hits.map((x) => x.who)]; h.face(e.to.x, e.to.y); h.play('throw', 0.8); await wait(0.4); sound.swing();
    const a = h.root.position.clone(); a.y += 3;
    const b = fx.ground(e.to.x, e.to.y, 0.6);
    await new Promise((r) => fx.flyOrSkip(() => fx.fly('firebomb', a, b, 0.6, 2.4, r, 1.2), r));
    fx.explode(b); sound.boom(); shake = 1; for (const x of e.hits) damage(x.who, x.dmg);
    feed(`${NAME[e.who]} throws a firebomb at ${e.hits.map((x) => NAME[x.who]).join(' and ') || 'nobody'}`); await wait(1.1);
  } else if (e.t === 'trap') {
    focus = [e.who]; sound.snap(); damage(e.who, e.dmg); fx.burst(fx.ground(e.x, e.y, 0.4), 0xdfe8ff, 30); feed(`${NAME[e.who]} steps in ${NAME[e.by]}'s trap`); await wait(0.9);
  } else if (e.t === 'loot') {
    h.play('pick', 0.5); sound.pick(); float(e.who, '+ ' + e.item, 'good'); const o = fx.items.get(e.id); if (o) { scene.remove(o); fx.items.delete(e.id); } feed(`${NAME[e.who]} takes ${e.item}`); await wait(0.4);
  } else if (e.t === 'use') {
    h.play('use', 0.8); sound.heal(); float(e.who, `+${e.hp}`, 'good'); fx.burst(h.root.position.clone().setY(h.root.position.y + 1.4), 0x7dff8a, 24, { speed: 2, gravity: -2 }); feed(`${NAME[e.who]} uses ${e.item}`); await wait(0.7);
  } else if (e.t === 'place') {
    h.play('pick', 0.7); sound.tick(); feed(`${NAME[e.who]} hides a trap`); await wait(0.6);
  } else if (e.t === 'burn' || e.t === 'hunger') {
    damage(e.who, e.dmg); if (e.t === 'burn') fx.burst(h.root.position.clone().setY(h.root.position.y + 1), 0xff6a18, 40, { speed: 2.5, gravity: -3, size: 0.35 }); feed(`${NAME[e.who]} ${e.t === 'burn' ? 'burns' : 'starves'}, ${e.dmg} damage`); await wait(0.5);
  } else if (e.t === 'drop') {
    if (!e.sponsor) banner('Supply drop', e.items.map((i) => i.type).join(' and '), 2);
    sound.drop(); feed(e.sponsor ? `A sponsor sends ${NAME[e.sponsor]} ${e.items[0].type}` : 'Supplies fall from the sky', true);
    fx.supply(e.x, e.y, e.sponsor ? COLOR[e.sponsor] : 0x8adfff); await wait(1.6);
  } else if (e.t === 'death') {
    focus = [e.who]; await wait(0.2); h.die(); sound.cannon(); shake = 0.9; tags[e.who].t.hidden = true;
    fx.soul(h.root.position.clone(), COLOR[e.who]); banner(`${NAME[e.who]} has fallen`, NAME[e.by] ? `Killed by ${NAME[e.by]}` : `Claimed by ${cause[e.by] ?? 'the arena'}`, 3);
    feed(`Cannon: ${NAME[e.who]} is dead`, true); await wait(2.6);
  }
}
// Arrow flights depend on rendered frames; a hidden tab has none, so skip them there.
fx.flyOrSkip = (fly, done) => { if (document.hidden) done(); else { let ok = false; const r = () => { if (!ok) { ok = true; done(); } }; fly(); setTimeout(r, 900); } };

async function playRound(e) {
  round = e.round; nextGift = e.nextGift ?? nextGift; thinking = {};
  $('round').textContent = `Round ${e.round}`;
  const first = e.steps[0].state; world.setNight(first.night); phase(first);
  for (const id of IDS) {
    const p = e.plans[id], c = cards[id]; if (!c) continue; if (!p) { c.think.textContent = ''; continue; }
    c.thought.textContent = p.failed ? `No answer: ${p.failed}` : p.thought; c.think.textContent = `${(p.ms / 1000).toFixed(1)}s`; c.think.classList.toggle('late', !!p.failed);
    if (p.failed) feed(`${NAME[id]} freezes: ${p.failed}`);
    if (p.say) { const s = tags[id].say; s.textContent = p.say; s.classList.add('on'); setTimeout(() => s.classList.remove('on'), 5200 / speed); }
  }
  focus = null; await wait(1.6);
  for (const s of e.steps) {
    for (const id of IDS) if (heroes[id].act?.kind === 'defend' || heroes[id].act?.kind === 'stunned') heroes[id].act = null;
    const ev = s.events; let t = 0;
    for (const m of ev) {
      if (m.t === 'defend') heroes[m.who].play('defend', 1);
      if (m.t === 'stunned') { heroes[m.who].play('stunned', 1); float(m.who, 'Stunned', ''); }
      if (m.t === 'move') t = Math.max(t, heroes[m.who].walk(m.path, 0.3 / speed));
      if (m.t === 'lost') float(m.who, 'Lost sight', '');
      if (m.t === 'fail') float(m.who, 'Fumbles', '');
    }
    const fight = ev.filter((m) => m.t === 'attack' || m.t === 'bomb');
    focus = fight.length ? [...new Set(fight.flatMap((m) => [m.who, m.target ?? m.who]))] : null;
    await wait(t * speed + 0.15);
    for (const m of ev) if (!['defend', 'stunned', 'move', 'lost', 'fail', 'victory'].includes(m.t)) await playEvent(m);
    snap(s.state); await wait(0.25);
  }
  focus = null;
}
function phase(s) { $('phase').textContent = `${s.night ? 'Night' : 'Day'}. ${s.ring < 17.5 ? `Fire ring at ${s.ring.toFixed(0)} tiles` : 'Fire ring holds until round 4'}`; }

// ---------- event queue ----------
let queue = [], pumping = false, epoch = 0, last = null;
function push(e) { queue.push(e); pump(); }
async function pump() {
  if (pumping) return; pumping = true;
  while (queue.length) {
    const mine = epoch, e = queue.shift();
    try {
      // If a live tab slept through several rounds, jump to the present.
      if (!replaying && e.k === 'round' && queue.filter((q) => q.k === 'round').length > 1) { last = e.steps.at(-1).state; snap(last); } else await handle(e);
    } catch (err) { console.error(err); }
    if (mine !== epoch) continue;
  }
  pumping = false;
}
async function handle(e) {
  if (e.k === 'match') await openMatch(e);
  else if (e.k === 'round') { await playRound(e); last = e.steps.at(-1).state; }
  else if (e.k === 'over') finish(e);
}
async function openMatch(e) {
  setTimeout(() => sound.wake(), 0);
  $('title').hidden = $('end').hidden = true; for (const i of ['top', 'tools', 'cards', 'feed']) $(i).hidden = false;
  photo = false; $('feed').replaceChildren(); fx.clear(); buildCards(e.seats, !e.replay); nextGift = e.nextGift ?? 1;
  $('stop').textContent = e.replay ? 'Exit replay' : 'End match';
  for (const id of IDS) { heroes[id].reset(); heroes[id].root.visible = false; tags[id].t.hidden = true; }
  world.build(e.grid, e.state.tributes); snap(e.state, true); last = e.state; phase(e.state); setCam('Director');
  $('round').textContent = e.state.round ? `Round ${e.state.round}` : 'The tributes rise';
  for (const { id } of e.state.tributes) { heroes[id].face(12, 12); heroes[id].yaw = heroes[id].yawTo; }
  const a = e.state.tributes[0]; cam.az = Math.atan2(wx(a.x), wx(a.y)) + 0.5; cam.dist = tall ? 78 : 58; cam.look.set(0, 0, 0);
  if (e.resume) return;
  await wait(1);
  for (const n of ['3', '2', '1']) { banner(n, '', 0.7); sound.tick(); await wait(1); }
  const duel = e.state.tributes.map((t) => NAME[t.id]); banner(duel.length === 2 ? duel.join(' vs ') : 'Let the games begin', '', 1.8); sound.tick(true); await wait(0.6);
}
function finish(e) {
  const h = heroes[e.winner]; h.mood = 'win'; focus = [e.winner]; if (cam.mode !== 'Free') setCam('Director');
  sound.win(); $('phase').textContent = 'The games are over'; $('endPic').src = `assets/img/${e.winner}.jpg`;
  $('endName').textContent = `${NAME[e.winner]} wins`; $('endLine').textContent = photo ? `They fell in the same instant in round ${last.round}. ${NAME[e.winner]} wins for dealing the most damage.` : `Last one standing after ${last.round} rounds.`;
  const tb = $('endTable'); tb.replaceChildren(); const tr = (c, x) => { const r = el('tr'); for (const i of x) r.append(el(c, '', i)); tb.append(r); };
  tr('th', ['Tribute', 'Health', 'Kills', 'Damage']); for (const id of e.placements) { const t = last.tributes.find((o) => o.id === id); tr('td', [NAME[id], t.hp, t.kills, t.damage]); }
  for (let i = 0; i < 6; i++) setTimeout(() => fx.burst(h.root.position.clone().add(new THREE.Vector3(Math.random() * 6 - 3, 4 + Math.random() * 3, Math.random() * 6 - 3)), [0xffc860, COLOR[e.winner]][i % 2], 70, { speed: 6, life: 1.5, gravity: 4 }), i * 450);
  setTimeout(() => { if ($('title').hidden) $('end').hidden = false; }, 1800);
}
function toTitle() {
  epoch++; queue = []; $('title').hidden = false; $('end').hidden = true; for (const i of ['top', 'tools', 'cards', 'feed']) $(i).hidden = true;
  for (const id of IDS) { heroes[id].root.visible = false; tags[id].t.hidden = true; } setup(); loadPast();
}

// ---------- live connection ----------
let replaying = false;
const es = new EventSource('/events');
es.onmessage = (m) => {
  const e = JSON.parse(m.data); if (replaying) return;
  if (e.k === 'match') { queue = []; push(e); }
  else if (e.k === 'thinking') { if (e.round === 1) $('phase').textContent = 'The tributes are planning their first moves'; thinking = Object.fromEntries(e.who.map((w) => [w, performance.now()])); for (const w of e.who) cards[w]?.think.classList.remove('late'); }
  else if (e.k === 'decided') { delete thinking[e.who]; if (cards[e.who]) cards[e.who].think.textContent = e.failed ? 'No answer' : 'Ready'; }
  else if (e.k === 'status') { $('phase').textContent = e.text; feed(e.text); }
  else if (e.k === 'gift') { nextGift = e.nextGift; gifts(); feed(`Gift on its way to ${NAME[e.to]}`, true); }
  else if (e.k === 'stopped') toTitle();
  else if (e.k !== 'idle') push(e);
};
es.onerror = () => { if (!replaying) $('phase').textContent = 'Connection lost, retrying'; };

// ---------- title screen ----------
async function setup() {
  const s = await api('/api/setup'), b = $('start'), n = $('note');
  $('seats').replaceChildren(); n.replaceChildren();
  for (const id of IDS) {
    const { on } = s.settings.seats[id], c = el('div', 'seat ' + id + (on ? '' : ' off')), img = el('img'), box = el('div'), chk = s.check[id], { model } = s.settings.seats[id], bot = model === 'bot';
    img.src = `assets/img/${id}.jpg`; img.alt = '';
    const name = el('div', 'name', NAME[id]); name.style.color = 'var(--c)';
    box.append(name, el('div', 'pick', bot ? 'Scripted bot (not AI)' : model), el('div', 'stat' + (chk.ok || bot ? '' : ' bad'), bot ? 'always ready' : chk.why));
    const sw = el('label', 'switch'), box2 = el('input'); box2.type = 'checkbox'; box2.checked = on; sw.append(box2, on ? 'Playing' : 'Sitting out');
    box2.onchange = async () => {
      const next = structuredClone(s.settings); next.seats[id].on = box2.checked;
      try { await api('/api/settings', next); await setup(); } catch (err) { box2.checked = on; n.textContent = err.message; }
    };
    box.append(sw); c.append(img, box); $('seats').append(c);
  }
  const bad = IDS.find((id) => s.settings.seats[id].on && !s.check[id].ok && s.settings.seats[id].model !== 'bot');
  b.disabled = !!bad; b.textContent = bad ? `${NAME[bad]} is not ready` : IDS.filter((id) => s.settings.seats[id].on).length === 2 ? 'Start the duel' : 'Start the games';
  if (bad) {
    const { login, why } = s.check[bad];
    n.append(login ? 'Sign in once by running this in PowerShell, then check again. Or give this seat a bot under Choose models.' : `${why}. Fix it and check again, or give this seat a bot under Choose models.`);
    if (login) n.append(el('code', '', login));
    const again = el('button', '', 'Check again'); again.style.marginTop = '8px'; again.onclick = setup; n.append(again);
  }
}
async function loadPast() {
  const list = await api('/api/replays'); $('past').replaceChildren();
  for (const r of list.slice(0, 6)) { const b = el('button', '', `Replay: ${NAME[r.winner]} beat ${Object.keys(r.seats).filter((i) => i !== r.winner).map((i) => NAME[i]).join(' and ')} in ${r.rounds} rounds${Object.values(r.seats).some((s) => s.type === 'bot') ? ' (with bots)' : ''}`); b.onclick = () => playReplay(r.id); $('past').append(b); }
}
async function playReplay(id) { replaying = true; const r = await api('/api/replay/' + id); queue = []; for (const e of r.events) push({ ...e, replay: true, resume: false }); }
$('start').onclick = async () => {
  sound.wake(); $('start').disabled = true; $('start').textContent = 'Starting';
  const seed = $('seed').value.trim(); replaying = false;
  await api('/api/start', { seed: /^\d+$/.test(seed) ? Number(seed) : undefined }).catch((e) => { $('note').textContent = e.message; $('start').disabled = false; setup(); });
};
$('stop').onclick = () => { if (replaying) location.reload(); else api('/api/stop', {}); };
$('again').onclick = () => { if (replaying) location.reload(); else toTitle(); };
$('mute').onclick = () => { $('mute').textContent = sound.toggle() ? 'Sound on' : 'Sound off'; };

// ---------- loop ----------
const clock = new THREE.Clock();
function frame() {
  const dt = Math.min(0.05, clock.getDelta());
  if ($('title').hidden) {
    world.update(dt); IDS.forEach((id, i) => { heroes[id].update(dt); shared.heroes.value[i].copy(heroes[id].alive && heroes[id].root.visible ? heroes[id].root.position : v.set(0, -99, 0)); });
    fx.update(dt, shared.time.value, shared.ring.value); updateCamera(dt); camera.updateMatrixWorld();
    for (const id of IDS) if (!tags[id].t.hidden) project(tags[id].t, heroes[id].top);
    spreadSpeech();
    for (const f of floats) project(f.d, f.at);
    for (const [id, t0] of Object.entries(thinking)) if (cards[id]) cards[id].think.textContent = `Thinking ${Math.floor((performance.now() - t0) / 1000)}s`;
    composer.render(dt);
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
window.arena = { playReplay, cam, setCam, heroes, world, scene, camera, renderer, queue: () => queue.length, frame };
setup(); loadPast();
