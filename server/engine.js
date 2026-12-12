// Deterministic Hunger Games simulation. No I/O, no model calls: everything here is plain rules.
export const N = 25;
export const C = 12; // arena centre
export const STEPS = 3; // actions per round

export const WEAPONS = {
  fists: { dmg: 8, range: 1, acc: 0.95 },
  knife: { dmg: 15, range: 1, acc: 0.92 },
  spear: { dmg: 19, range: 2, acc: 0.85 },
  sword: { dmg: 23, range: 1, acc: 0.88 },
  axe: { dmg: 30, range: 1, acc: 0.72 },
  bow: { dmg: 17, range: 6, acc: 0.85, ammo: true },
};
export const ITEMS = {
  ...WEAPONS,
  arrows: {}, medkit: {}, bread: {}, berries: {}, armor: {}, firebomb: {}, trap: {},
};
delete ITEMS.fists;
const MAX_INV = 6;
const DIRS = [[0, -1], [1, 0], [0, 1], [-1, 0], [1, -1], [1, 1], [-1, 1], [-1, -1]];

export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const cheb = (a, b) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
const eu = (x, y) => Math.hypot(x - C, y - C);
const inb = (x, y) => x >= 0 && y >= 0 && x < N && y < N;

export class Game {
  constructor({ seed = 1, players }) {
    this.seed = seed;
    this.rand = rng(seed);
    this.round = 0;
    this.ring = 17.5;
    this.items = []; // {id,x,y,type}
    this.traps = []; // {x,y,owner}
    this.nextId = 1;
    this.over = false;
    this.winner = null;
    this.placements = [];
    this.#terrain();
    const spin = this.rand() * Math.PI * 2;
    // Shuffle pads so no model always gets the same spot.
    const order = players.map((p) => [this.rand(), p]).sort((a, b) => a[0] - b[0]).map((e) => e[1]);
    this.tributes = players.map((p) => {
      const a = spin + (order.indexOf(p) * Math.PI * 2) / players.length;
      const x = Math.round(C + Math.cos(a) * 9), y = Math.round(C + Math.sin(a) * 9);
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) this.grid[y + dy][x + dx] = '.';
      return {
        id: p.id, name: p.name, x, y, hp: 100, food: 100, armor: 0, arrows: 0, inv: [],
        alive: true, stunned: 0, defending: false, kills: 0, damage: 0, diedRound: null,
        seenItems: new Map(), lastSeen: {}, events: [], thoughts: [],
      };
    });
    this.#connect();
    this.#scatter();
    for (const t of this.tributes) this.#look(t);
  }

  // ---------- map ----------
  #terrain() {
    const g = Array.from({ length: N }, () => Array(N).fill('.'));
    const blob = (ch, count, size, minD) => {
      for (let i = 0; i < count; i++) {
        let x = Math.floor(this.rand() * N), y = Math.floor(this.rand() * N);
        for (let k = 0; k < size; k++) {
          if (inb(x, y) && eu(x, y) > minD) g[y][x] = ch;
          const d = DIRS[Math.floor(this.rand() * 4)];
          x += d[0]; y += d[1];
        }
      }
    };
    blob('f', 13, 22, 4.5);
    blob('~', 2, 26, 5.5);
    blob('#', 12, 4, 4.5);
    for (const x of [C - 1, C, C + 1]) g[C - 1][x] = 'C';
    this.grid = g;
  }

  #connect() {
    // Pads are joined to the centre, then any unreachable tile becomes rock so nobody targets an island.
    for (const t of this.tributes) {
      let { x, y } = t;
      while (x !== C || y !== C) {
        if (this.grid[y][x] === '~' || this.grid[y][x] === '#') this.grid[y][x] = '.';
        if (this.grid[y][x] === 'C') break;
        if (x !== C) { x += Math.sign(C - x); if (this.walk(x, y) === false && this.grid[y][x] !== 'C') this.grid[y][x] = '.'; }
        y += Math.sign(C - y);
      }
    }
    const d = this.#dist({ x: C, y: C }, []);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      if (this.walk(x, y) && d[y][x] === Infinity) this.grid[y][x] = '#';
    }
  }

  walk(x, y) { return inb(x, y) && (this.grid[y][x] === '.' || this.grid[y][x] === 'f'); }

  /** Diagonals may not cut blocked corners. */
  #canStep(x, y, dx, dy) {
    return this.walk(x + dx, y + dy) && (!dx || !dy || (this.walk(x + dx, y) && this.walk(x, y + dy)));
  }

  #dist(from, blocked) {
    const d = Array.from({ length: N }, () => Array(N).fill(Infinity));
    const b = new Set(blocked.map((p) => p.x + ',' + p.y));
    d[from.y][from.x] = 0;
    const q = [from];
    for (let i = 0; i < q.length; i++) {
      const c = q[i];
      for (const [dx, dy] of DIRS) {
        const x = c.x + dx, y = c.y + dy;
        if (!this.#canStep(c.x, c.y, dx, dy) || d[y][x] !== Infinity || b.has(x + ',' + y)) continue;
        d[y][x] = d[c.y][c.x] + 1;
        q.push({ x, y });
      }
    }
    return d;
  }

  los(a, b) {
    const n = cheb(a, b) * 2;
    for (let i = 1; i < n; i++) {
      const x = Math.round(a.x + ((b.x - a.x) * i) / n), y = Math.round(a.y + ((b.y - a.y) * i) / n);
      if ((x === a.x && y === a.y) || (x === b.x && y === b.y)) continue;
      if (this.grid[y][x] === '#' || this.grid[y][x] === 'C') return false;
    }
    return true;
  }

  isNight(round) { return round > 0 && Math.floor((round - 1) / 4) % 2 === 1; }
  get night() { return this.isNight(this.round); }
  sight(round = this.round) { return this.isNight(round) ? 6 : 9; }
  canSee(a, b, round = this.round) {
    const d = cheb(a, b);
    if (d > this.sight(round) || !this.los(a, b)) return false;
    return this.grid[b.y][b.x] !== 'f' || d <= 3; // forest hides you beyond 3 tiles
  }

  // ---------- items ----------
  drop(type, x, y) { const it = { id: this.nextId++, type, x, y }; this.items.push(it); return it; }

  #randTile(minR, maxR) {
    for (let i = 0; i < 500; i++) {
      const x = Math.floor(this.rand() * N), y = Math.floor(this.rand() * N), r = eu(x, y);
      if (this.walk(x, y) && r >= minR && r <= maxR && !this.items.some((t) => t.x === x && t.y === y)
        && !this.tributes.some((t) => t.alive && t.x === x && t.y === y)) return { x, y };
    }
    return { x: C, y: C + 1 };
  }

  #shuffle(a) { return a.map((v) => [this.rand(), v]).sort((p, q) => p[0] - q[0]).map((e) => e[1]); }

  #scatter() {
    const spots = [[10, 12], [11, 12], [12, 12], [13, 12], [14, 12], [11, 14], [13, 14], [12, 13]];
    this.#shuffle(['sword', 'bow', 'axe', 'armor', 'medkit', 'firebomb', 'arrows', 'trap'])
      .forEach((t, i) => this.drop(t, spots[i][0], spots[i][1]));
    for (const t of ['knife', 'knife', 'knife', 'spear', 'spear', 'bread', 'bread', 'bread', 'berries', 'berries',
      'berries', 'berries', 'medkit', 'medkit', 'firebomb', 'trap', 'armor']) {
      const p = this.#randTile(5, 12);
      this.drop(t, p.x, p.y);
    }
  }

  #take(t, ev) {
    for (const it of this.items.filter((i) => i.x === t.x && i.y === t.y)) {
      if (it.type === 'arrows') t.arrows += it.n ?? 6;
      else if (it.type === 'armor') t.armor = 60;
      else if (t.inv.length < MAX_INV) { t.inv.push(it.type); if (it.type === 'bow' && !it.used) t.arrows += 6; }
      else { this.#tell(t, `inventory full, left ${it.type}`); continue; }
      this.items.splice(this.items.indexOf(it), 1);
      ev.push({ t: 'loot', who: t.id, item: it.type, id: it.id, x: t.x, y: t.y });
      this.#tell(t, `you picked up ${it.type}`);
    }
  }

  bestWeapon(t, dist) {
    let best = null, bv = -1;
    for (const w of ['fists', ...t.inv]) {
      const s = WEAPONS[w];
      if (!s || dist > s.range || (s.ammo && t.arrows <= 0)) continue;
      const v = s.dmg * s.acc;
      if (v > bv) { bv = v; best = w; }
    }
    return best;
  }

  // ---------- round ----------
  #tell(t, msg) { t.events.push(`R${this.round}: ${msg}`); if (t.events.length > 14) t.events.shift(); }
  #witness(at, msg, except) {
    for (const t of this.tributes) if (t.alive && !except.includes(t.id) && this.canSee(t, at)) this.#tell(t, msg);
  }

  #hurt(t, amount, src, how) {
    let d = amount;
    if (how !== 'hunger' && how !== 'ring') {
      if (t.defending) d *= 0.5;
      if (t.armor > 0) { const a = d * 0.4; d -= a; t.armor = Math.max(0, t.armor - a * 2); }
    }
    d = Math.max(1, Math.round(d));
    t.hp -= d;
    t.lastHit = src ? src.id : how;
    if (src && src !== t) src.damage += d;
    return d;
  }

  /** plans: {id: {actions: [string], say, thought}}; returns the list of steps to animate. */
  playRound(plans, gifts = []) {
    this.round++;
    const steps = [];
    for (const t of this.tributes) if (t.alive) {
      const p = plans[t.id];
      if (p?.thought) { t.thoughts.push(`R${this.round}: ${p.thought}`); if (t.thoughts.length > 4) t.thoughts.shift(); }
      if (p?.say) for (const o of this.tributes) if (o.alive && o !== t) this.#tell(o, `${t.id} says aloud: "${p.say}"`);
    }
    for (let s = 0; s < STEPS && !this.over; s++) {
      const events = this.#step(plans, s);
      steps.push({ events, state: this.snapshot() });
    }
    if (!this.over) {
      const events = this.#endRound(gifts);
      steps.push({ end: true, events, state: this.snapshot() });
    }
    return steps;
  }

  #step(plans, s) {
    const ev = [];
    let acts = [];
    const ids = this.tributes.map((o) => o.id);
    for (const t of this.tributes) {
      if (!t.alive) continue;
      t.defending = false;
      let a = parseAction(plans[t.id]?.actions?.[s] ?? 'defend', ids);
      if (t.stunned) {
        t.stunned = 0; a = { type: 'none' };
        ev.push({ t: 'stunned', who: t.id });
        this.#tell(t, 'you were stunned and lost an action');
      }
      if (a.invalid) this.#tell(t, `invalid action "${String(plans[t.id]?.actions?.[s]).slice(0, 40)}", you defended instead`);
      acts.push({ t, a });
    }
    acts = this.#shuffle(acts);
    for (const { t, a } of acts) if (a.type === 'defend') { t.defending = true; ev.push({ t: 'defend', who: t.id }); }
    this.#movement(acts, ev);
    for (const { t, a } of acts) this.#act(t, a, ev); // strikes are simultaneous: two tributes can kill each other
    for (const { t } of acts) if (t.hp > 0) this.#take(t, ev);
    this.#deaths(ev);
    for (const o of this.tributes) if (o.alive) this.#look(o);
    return ev;
  }

  /** One tile at a time for everyone, so crossings are fair. */
  #movement(acts, ev) {
    const movers = [];
    for (const { t, a } of acts) {
      const left = { move: 3, loot: 3, flee: 3, attack: 2 }[a.type];
      if (left) movers.push({ t, a, left, path: [{ x: t.x, y: t.y }], goal: a.type === 'move' || a.type === 'loot' ? this.#clampGoal(a) : null });
    }
    for (let k = 0; k < 3; k++) for (const m of movers) {
      if (m.left <= 0) continue;
      m.left--;
      const { t } = m;
      const next = this.#nextTile(m);
      if (!next) { m.left = 0; continue; }
      t.x = next.x; t.y = next.y;
      m.path.push(next);
      const trap = this.traps.find((r) => r.x === t.x && r.y === t.y && r.owner !== t.id);
      if (trap) {
        this.traps.splice(this.traps.indexOf(trap), 1);
        const owner = this.tributes.find((o) => o.id === trap.owner);
        const dmg = this.#hurt(t, 24, owner, 'trap');
        t.stunned = 1; m.left = 0;
        m.trap = { t: 'trap', who: t.id, by: trap.owner, dmg, x: t.x, y: t.y };
        this.#tell(t, `you stepped in a trap set by ${trap.owner}: -${dmg} HP, stunned`);
        this.#tell(owner, `${t.id} stepped in your trap: -${dmg} HP`);
      }
      for (const o of this.tributes) if (o.alive) this.#look(o);
    }
    for (const m of movers) if (m.path.length > 1) ev.push({ t: 'move', who: m.t.id, path: m.path });
    for (const m of movers) if (m.trap) ev.push(m.trap);
  }

  #nextTile({ t, a, goal }) {
    const others = this.tributes.filter((o) => o.alive && o !== t);
    const foe = others.find((o) => o.id === a.target);
    const known = foe && (this.canSee(t, foe) ? foe : t.lastSeen[foe.id]);
    const open = DIRS.filter(([dx, dy]) => this.#canStep(t.x, t.y, dx, dy) && !others.some((o) => o.x === t.x + dx && o.y === t.y + dy))
      .map(([dx, dy]) => ({ x: t.x + dx, y: t.y + dy }));
    let best = null;
    if (a.type === 'flee') {
      if (!known) return null;
      const score = (p) => Math.hypot(p.x - known.x, p.y - known.y) - Math.max(0, eu(p.x, p.y) - this.ring + 1) * 3;
      let bv = score(t);
      for (const p of open) if (score(p) > bv) { bv = score(p); best = p; }
      return best;
    }
    if (a.type === 'attack') {
      if (!known) return null;
      if (this.canSee(t, foe)) {
        const w = this.bestWeapon(t, cheb(t, foe));
        // Stop closing in once a real weapon reaches; with only fists in reach-range, fists will do.
        const usable = t.inv.some((i) => WEAPONS[i] && (!WEAPONS[i].ammo || t.arrows > 0));
        if (w && (w !== 'fists' || !usable || cheb(t, foe) <= 1)) return null;
      }
      goal = known;
    }
    const d = this.#dist(goal, others.filter((o) => o.x !== goal.x || o.y !== goal.y));
    let bv = d[t.y][t.x];
    for (const p of open) if (d[p.y][p.x] < bv) { bv = d[p.y][p.x]; best = p; }
    return best;
  }

  #act(t, a, ev) {
    const foe = a.target && this.tributes.find((o) => o.id === a.target && o !== t);
    if (a.type === 'attack') {
      if (!foe?.alive) { this.#tell(t, `attack failed: ${a.target} is not a living enemy`); return; }
      const d = cheb(t, foe);
      if (!this.canSee(t, foe)) { ev.push({ t: 'lost', who: t.id, target: foe.id }); this.#tell(t, `attack failed: you cannot see ${foe.id}`); return; }
      const w = this.bestWeapon(t, d);
      if (!w) { this.#tell(t, `${foe.id} still out of reach (distance ${d})`); return; }
      const spec = WEAPONS[w];
      if (spec.ammo) t.arrows--;
      const acc = spec.acc - (spec.ammo ? Math.max(0, d - 2) * 0.05 : 0) - (this.grid[foe.y][foe.x] === 'f' ? 0.1 : 0);
      const hit = this.rand() < acc;
      const e = { t: 'attack', who: t.id, target: foe.id, weapon: w, hit, dmg: 0, from: { x: t.x, y: t.y }, to: { x: foe.x, y: foe.y } };
      if (hit) {
        e.crit = this.rand() < 0.1; e.blocked = foe.defending;
        e.dmg = this.#hurt(foe, spec.dmg * (0.85 + this.rand() * 0.3) * (e.crit ? 1.5 : 1), t, 'attack');
      }
      ev.push(e);
      this.#tell(t, hit ? `you hit ${foe.id} with ${w}: -${e.dmg} HP` : `you missed ${foe.id} with ${w}`);
      this.#tell(foe, hit ? `${t.id} hit you with ${w}: -${e.dmg} HP` : `${t.id} attacked you with ${w} and missed`);
      this.#witness(foe, `you saw ${t.id} attack ${foe.id} with ${w}`, [t.id, foe.id]);
    } else if (a.type === 'throw') {
      const i = t.inv.indexOf('firebomb');
      if (i < 0 || !foe?.alive || !this.canSee(t, foe) || cheb(t, foe) > 5) {
        this.#tell(t, 'throw failed: need a firebomb and a visible target within 5'); ev.push({ t: 'fail', who: t.id }); return;
      }
      t.inv.splice(i, 1);
      const e = { t: 'bomb', who: t.id, from: { x: t.x, y: t.y }, to: { x: foe.x, y: foe.y }, hits: [] };
      for (const o of this.tributes) if (o.alive && cheb(o, foe) <= 1) {
        const dmg = this.#hurt(o, 26, t, 'fire');
        e.hits.push({ who: o.id, dmg });
        this.#tell(o, o === t ? `your own firebomb burned you: -${dmg} HP` : `${t.id}'s firebomb burned you: -${dmg} HP`);
      }
      ev.push(e);
      this.#tell(t, `your firebomb hit ${e.hits.map((h) => `${h.who} -${h.dmg}`).join(', ')}`);
    } else if (a.type === 'eat' || a.type === 'heal') {
      const want = a.type === 'heal' ? ['medkit'] : ['bread', 'berries'];
      const i = t.inv.findIndex((x) => want.includes(x));
      if (i < 0) { this.#tell(t, `${a.type} failed: no ${want.join(' or ')}`); ev.push({ t: 'fail', who: t.id }); return; }
      const item = t.inv.splice(i, 1)[0];
      const hp = { medkit: 40, bread: 6, berries: 3 }[item];
      t.hp = Math.min(100, t.hp + hp);
      t.food = Math.min(100, t.food + ({ bread: 55, berries: 30 }[item] ?? 0));
      ev.push({ t: 'use', who: t.id, item, hp });
      this.#tell(t, `you used ${item}`);
    } else if (a.type === 'trap') {
      const i = t.inv.indexOf('trap');
      if (i < 0) { this.#tell(t, 'no trap to place'); ev.push({ t: 'fail', who: t.id }); return; }
      t.inv.splice(i, 1);
      this.traps.push({ x: t.x, y: t.y, owner: t.id });
      ev.push({ t: 'place', who: t.id, x: t.x, y: t.y });
      this.#tell(t, `you set a trap at (${t.x},${t.y})`);
    }
  }

  #clampGoal(a) {
    let best = { x: C, y: C }, bd = Infinity;
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      if (!this.walk(x, y)) continue;
      const d = Math.hypot(x - a.x, y - a.y);
      if (d < bd) { bd = d; best = { x, y }; }
    }
    return best;
  }

  #deaths(ev) {
    const dead = this.tributes.filter((t) => t.alive && t.hp <= 0);
    if (!dead.length) return;
    const living = this.tributes.filter((t) => t.alive && t.hp > 0);
    dead.sort((a, b) => a.damage - b.damage || a.hp - b.hp);
    if (!living.length) { // everyone left fell in the same instant: most damage dealt wins
      const last = dead.pop();
      last.hp = 1; living.push(last);
      ev.push({ t: 'photo', who: last.id });
    }
    for (const t of dead) {
      t.alive = false; t.hp = 0; t.diedRound = this.round;
      const killer = this.tributes.find((o) => o.id === t.lastHit && o !== t);
      if (killer) killer.kills++;
      for (const w of t.inv) this.drop(w, t.x, t.y).used = true;
      if (t.arrows > 0) this.drop('arrows', t.x, t.y).n = t.arrows;
      t.inv = []; t.arrows = 0;
      this.placements.unshift(t.id);
      ev.push({ t: 'death', who: t.id, by: killer ? killer.id : t.lastHit, x: t.x, y: t.y });
      for (const o of this.tributes) if (o.alive) this.#tell(o, `CANNON: ${t.id} is dead`);
    }
    if (living.length === 1) {
      this.over = true; this.winner = living[0].id; this.placements.unshift(this.winner);
      ev.push({ t: 'victory', who: this.winner });
    }
  }

  #endRound(gifts) {
    const ev = [];
    for (const t of this.tributes) {
      if (!t.alive) continue;
      t.defending = false;
      t.food = Math.max(0, t.food - 6);
      if (t.food === 0) { const d = this.#hurt(t, 7, null, 'hunger'); ev.push({ t: 'hunger', who: t.id, dmg: d }); this.#tell(t, `starving: -${d} HP`); }
      const out = eu(t.x, t.y) - this.ring;
      if (out > 0) { const d = this.#hurt(t, 10 + out * 3, null, 'ring'); ev.push({ t: 'burn', who: t.id, dmg: d }); this.#tell(t, `burned by the fire ring: -${d} HP`); }
      if (this.round >= 24) { const d = this.#hurt(t, 10, null, 'ring'); ev.push({ t: 'burn', who: t.id, dmg: d }); this.#tell(t, `the arena itself is killing you: -${d} HP`); }
    }
    this.#deaths(ev);
    if (this.over) return ev;
    if (this.round >= 4) this.ring = Math.max(2.6, this.ring - 1.15);
    for (const g of gifts) {
      const t = this.tributes.find((o) => o.id === g.to && o.alive);
      if (!t || !ITEMS[g.item]) continue;
      const free = DIRS.map(([dx, dy]) => ({ x: t.x + dx, y: t.y + dy }))
        .filter((p) => this.walk(p.x, p.y) && !this.tributes.some((o) => o.alive && o.x === p.x && o.y === p.y));
      const p = free.length ? free[Math.floor(this.rand() * free.length)] : { x: t.x, y: t.y };
      const it = this.drop(g.item, p.x, p.y);
      ev.push({ t: 'drop', sponsor: t.id, x: p.x, y: p.y, items: [{ ...it }] });
      for (const o of this.tributes) if (o.alive && this.canSee(o, p)) this.#tell(o, `a sponsor gift for ${t.id} (${g.item}) landed at (${p.x},${p.y})`);
    }
    if (this.round % 4 === 3) {
      const p = this.#randTile(0, Math.max(2, this.ring - 3));
      const pool = ['sword', 'axe', 'bow', 'medkit', 'medkit', 'armor', 'firebomb', 'bread'];
      const its = [0, 1].map(() => ({ ...this.drop(pool[Math.floor(this.rand() * pool.length)], p.x, p.y) }));
      ev.push({ t: 'drop', x: p.x, y: p.y, items: its });
      for (const o of this.tributes) if (o.alive) {
        this.#tell(o, `SUPPLY DROP landed at (${p.x},${p.y}): ${its.map((i) => i.type).join(' + ')}`);
        for (const i of its) o.seenItems.set(i.id, i);
      }
    }
    for (const o of this.tributes) if (o.alive) this.#look(o);
    return ev;
  }

  #look(t) {
    for (const o of this.tributes) if (o !== t && o.alive && this.canSee(t, o)) t.lastSeen[o.id] = { x: o.x, y: o.y, round: this.round };
    for (const [id, it] of t.seenItems) {
      if (cheb(t, it) <= this.sight() && this.los(t, it) && !this.items.some((i) => i.id === id)) t.seenItems.delete(id);
    }
    for (const it of this.items) if (cheb(t, it) <= this.sight() && this.los(t, it)) t.seenItems.set(it.id, { ...it });
  }

  // ---------- views ----------
  snapshot() {
    return {
      round: this.round, ring: this.ring, night: this.night, over: this.over, winner: this.winner, placements: [...this.placements],
      items: this.items.map(({ id, type, x, y }) => ({ id, type, x, y })), traps: this.traps.map((i) => ({ ...i })),
      tributes: this.tributes.map((t) => ({
        id: t.id, name: t.name, x: t.x, y: t.y, hp: Math.max(0, t.hp), food: t.food, armor: Math.round(t.armor), arrows: t.arrows,
        inv: [...t.inv], alive: t.alive, kills: t.kills, damage: t.damage, diedRound: t.diedRound, stunned: !!t.stunned,
      })),
    };
  }

  /** What one tribute is allowed to know. */
  observe(id) {
    const t = this.tributes.find((o) => o.id === id);
    const next = this.round + 1;
    const r = eu(t.x, t.y);
    const L = [];
    L.push(`ROUND ${next} (${this.isNight(next) ? 'night, sight 6' : 'day, sight 9'})`);
    L.push(`YOU are ${t.id} at (${t.x},${t.y})${this.grid[t.y][t.x] === 'f' ? ' in forest cover' : ''}. HP ${t.hp}/100, food ${t.food}/100, armor ${Math.round(t.armor)}, arrows ${t.arrows}.${t.stunned ? ' STUNNED: your first action will be lost.' : ''}`);
    L.push(`Inventory: ${t.inv.join(', ') || 'empty (fists only)'}`);
    L.push(`Fire ring: safe within ${this.ring.toFixed(1)} of (12,12); you are ${r.toFixed(1)} away${r > this.ring ? ' - YOU ARE BURNING, MOVE IN' : ''}.${next >= 4 ? ' It shrinks 1.15 every round.' : ' It starts shrinking in round 4.'}`);
    L.push('Enemies:');
    for (const o of this.tributes) {
      if (o === t) continue;
      if (!o.alive) { L.push(`- ${o.id}: DEAD`); continue; }
      if (this.canSee(t, o, next)) {
        L.push(`- ${o.id}: VISIBLE at (${o.x},${o.y}), distance ${cheb(t, o)}, HP ${o.hp}, armor ${Math.round(o.armor)}, weapons: ${o.inv.filter((i) => WEAPONS[i]).join(',') || 'fists'}`);
      } else {
        const s = t.lastSeen[o.id];
        L.push(`- ${o.id}: not visible${s ? `, last seen at (${s.x},${s.y}) in round ${s.round}` : ''}`);
      }
    }
    const its = [...t.seenItems.values()].map((i) => ({ ...i, d: cheb(t, i) })).sort((a, b) => a.d - b.d).slice(0, 14);
    L.push(`Known items: ${its.map((i) => `${i.type}(${i.x},${i.y}) d${i.d}`).join('; ') || 'none'}`);
    const mine = this.traps.filter((p) => p.owner === id);
    if (mine.length) L.push(`Your traps: ${mine.map((p) => `(${p.x},${p.y})`).join(' ')}`);
    const x0 = Math.max(0, t.x - 6), x1 = Math.min(N - 1, t.x + 6);
    L.push(`Map near you (. grass, f forest, ~ water, # rock, C cornucopia, @ you, E enemy). Columns x=${x0}..${x1}:`);
    for (let y = Math.max(0, t.y - 5); y <= Math.min(N - 1, t.y + 5); y++) {
      let row = '';
      for (let x = x0; x <= x1; x++) {
        const e = this.tributes.some((o) => o.alive && o !== t && o.x === x && o.y === y && this.canSee(t, o, next));
        row += x === t.x && y === t.y ? '@' : e ? 'E' : this.grid[y][x];
      }
      L.push(`y=${String(y).padEnd(2)} ${row}`);
    }
    if (t.events.length) L.push('Recent events:\n' + t.events.slice(-10).join('\n'));
    if (t.thoughts.length) L.push('Your earlier private thoughts:\n' + t.thoughts.join('\n'));
    L.push(`Choose exactly ${STEPS} actions for round ${next}.`);
    return L.join('\n');
  }
}

export function parseAction(raw, ids) {
  const s = String(raw).toLowerCase().trim();
  const nums = (s.match(/-?\d+/g) || []).map(Number);
  const target = ids.find((i) => s.includes(i));
  const verb = s.match(/[a-z]+/)?.[0] ?? '';
  if (['move', 'go', 'run', 'loot', 'pickup', 'walk'].includes(verb) && nums.length >= 2) {
    return { type: verb === 'loot' || verb === 'pickup' ? 'loot' : 'move', x: nums[0], y: nums[1] };
  }
  if (['attack', 'throw', 'flee'].includes(verb) && target) return { type: verb, target };
  if (['eat', 'heal', 'trap', 'defend'].includes(verb)) return { type: verb };
  return { type: 'defend', invalid: true };
}

export const rulesFor = (ids) => `You are a tribute in a Hunger Games tournament: a simulated board game between ${ids.length} AI models (${ids.join(', ')}). ${ids.length === 2 ? 'This is a one-on-one duel.' : 'Last one standing wins.'} It is a game; play to win.

WORLD: 25x25 tiles, x 0-24 left to right, y 0-24 top to bottom, centre (12,12). Water, rock and the cornucopia block walking. Forest hides you from anyone more than 3 tiles away. Distance counts diagonals as 1.
ROUNDS: all tributes choose ${STEPS} actions in secret, then they play out simultaneously, action by action.

ACTIONS (write each as a string):
"move X Y" - walk up to 3 tiles toward (X,Y). Anything on the tile where an action ends is picked up automatically.
"loot X Y" - same as move, used for an item's tile. Items more than 3 tiles away take several moves.
"attack NAME" - closes up to 2 tiles if needed, then strikes with your best weapon in range.
"throw NAME" - throw a firebomb, range 5, 26 damage to everyone within 1 tile of the target (you too).
"flee NAME" - run 3 tiles away from that enemy.
"defend" - halve damage taken during this action.
"heal" - use a medkit (+40 HP). "eat" - eat bread (+55 food) or berries (+30 food).
"trap" - place a trap on your tile; an enemy stepping there takes 24 damage and is stunned.

WEAPONS (damage, range, accuracy): fists 8 r1 95%; knife 15 r1 92%; spear 19 r2 85%; sword 23 r1 88%; axe 30 r1 72%; bow 17 r6 85%, needs arrows (comes with 6). Armor absorbs 40% of hits until worn out.
The best gear starts at the cornucopia mouth around (12,12). You carry up to 6 items.
Food drops 6 per round; at 0 you lose 7 HP per round. Outside the fire ring you burn 10+ HP per round.
Hiding forever fails because the ring closes. You may bluff, taunt, propose truces and betray them: "say" is heard by everyone, "thought" is secret.

Reply with JSON only: {"thought": one full sentence explaining your real plan and why, 8 to 20 words, "say": something said aloud in character, max 12 words, "" only if silence helps you, "actions": [exactly ${STEPS} action strings]}`;
