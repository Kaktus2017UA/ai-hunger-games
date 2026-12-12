// Local web server: serves the arena, runs the match, streams it live.
import http from 'node:http';
import { createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Game, ITEMS, STEPS, rulesFor } from './engine.js';
import { botPlan } from './bot.js';
import { check, decide, warm } from './agents.js';
import { CLAUDE_MODELS, DEFAULTS, codexModels, load, save, toSeat, validate } from './settings.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT || 4600);
const MATCHES = join(ROOT, 'matches');
mkdirSync(MATCHES, { recursive: true });
const NAMES = { claude: 'Claude', codex: 'Codex', qwen: 'Qwen' };
const clients = new Set();
let match = null;

const send = (res, e) => res.write(`data: ${JSON.stringify(e)}\n\n`);
function emit(e) {
  if (match) match.log.push(e);
  for (const c of clients) send(c, e);
}
const sleep = (ms, signal) => new Promise((r) => {
  const t = setTimeout(r, ms);
  signal?.addEventListener('abort', () => { clearTimeout(t); r(); }, { once: true });
});

function intro(m, resume) {
  return { k: 'match', id: m.id, seed: m.game.seed, grid: m.game.grid.map((r) => r.join('')), seats: m.seats, state: m.game.snapshot(), resume, nextGift: m.nextGift };
}

async function runMatch(m) {
  const { game, seats, abort: { signal } } = m;
  emit(intro(m, false));
  const rules = rulesFor(Object.keys(seats));
  const q = seats.qwen;
  if (q?.type === 'ollama') {
    emit({ k: 'status', text: `Loading ${q.model} into memory` });
    await warm(q.model, rules, AbortSignal.any([signal, AbortSignal.timeout(240000)])).catch((e) => { if (!signal.aborted) emit({ k: 'status', text: `Qwen warm-up failed: ${e.message}` }); });
  }
  while (!game.over && !signal.aborted) {
    while (!clients.size && !signal.aborted) await sleep(500, signal); // nobody watching: spend no tokens
    const alive = game.tributes.filter((t) => t.alive);
    emit({ k: 'thinking', round: game.round + 1, who: alive.map((t) => t.id) });
    const started = Date.now();
    const plans = {};
    await Promise.all(alive.map(async (t) => {
      const seat = seats[t.id];
      let p;
      if (seat.type === 'bot') { await sleep(600 + Math.random() * 1200, signal); p = { ...botPlan(game, t.id), ms: Date.now() - started }; }
      else p = await decide(seat, game.observe(t.id), { rules, timeout: seat.timeout * 1000, signal });
      plans[t.id] = p;
      if (!signal.aborted) emit({ k: 'decided', who: t.id, ms: p.ms, failed: p.failed });
    }));
    if (signal.aborted) break;
    // Do not outrun the animation of the previous round.
    await sleep(Math.max(0, (m.busyUntil || 0) - Date.now()), signal);
    if (signal.aborted) break;
    const gifts = m.gifts.splice(0);
    const steps = game.playRound(plans, gifts);
    emit({ k: 'round', round: game.round, plans, steps, nextGift: m.nextGift });
    m.busyUntil = Date.now() + steps.length * 2300 + 1500;
  }
  if (signal.aborted) emit({ k: 'stopped' });
  else {
    emit({ k: 'over', winner: game.winner, placements: game.placements });
    const file = join(MATCHES, m.id + '.json');
    writeFileSync(file, JSON.stringify({ id: m.id, winner: game.winner, rounds: game.round, seats, events: m.log.filter((e) => ['match', 'round', 'over'].includes(e.k)) }));
  }
  m.running = false;
}

function start(body) {
  if (match?.running) throw new Error('A match is already running');
  const settings = load();
  const seats = Object.fromEntries(Object.keys(NAMES).filter((id) => settings.seats[id].on).map((id) => [id, toSeat(id, settings.seats[id])]));
  const seed = Number.isInteger(body.seed) ? body.seed : Math.floor(Math.random() * 1e6);
  match = {
    id: new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19), seats, running: true, log: [], gifts: [], nextGift: 1, giftEvery: settings.giftEvery,
    game: new Game({ seed, players: Object.keys(seats).map((id) => ({ id, name: NAMES[id] })) }), abort: new AbortController(),
  };
  runMatch(match).catch((e) => { console.error(e); emit({ k: 'status', text: 'Match crashed: ' + e.message }); match.running = false; });
  return { id: match.id };
}

/** One real opening move from a sample arena, so the admin page can prove a model works. */
async function tryModel({ id, seat }) {
  if (!Object.hasOwn(NAMES, id)) throw new Error('Unknown seat');
  if (match?.running) throw new Error('Wait for the match to end before testing');
  const s = toSeat(id, validate({ seats: { [id]: seat } }).seats[id]);
  if (s.type === 'bot') throw new Error('The bot needs no test');
  const game = new Game({ seed: 3, players: Object.entries(NAMES).map(([pid, name]) => ({ id: pid, name })) });
  return decide(s, game.observe(id), { rules: rulesFor(Object.keys(NAMES)), timeout: s.timeout * 1000, signal: new AbortController().signal });
}

function gift({ to, item }) {
  if (!match?.running) throw new Error('No match is running');
  const t = match.game.tributes.find((o) => o.id === to);
  if (!t?.alive) throw new Error('That tribute is not alive');
  if (!Object.hasOwn(ITEMS, item)) throw new Error('Unknown gift');
  const round = match.game.round + 1;
  if (round < match.nextGift) throw new Error(`Next gift opens in round ${match.nextGift}`);
  match.nextGift = round + match.giftEvery;
  match.gifts.push({ to, item });
  emit({ k: 'gift', to, item, nextGift: match.nextGift });
  return { ok: true };
}

const replays = () => readdirSync(MATCHES).filter((f) => f.endsWith('.json')).sort().reverse().slice(0, 20).flatMap((f) => {
  try {
    const { id, winner, rounds, seats } = JSON.parse(readFileSync(join(MATCHES, f), 'utf8'));
    return [{ id, winner, rounds, seats }];
  } catch { return []; }
});

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.glb': 'model/gltf-binary', '.jpg': 'image/jpeg', '.json': 'application/json', '.svg': 'image/svg+xml' };
const json = (res, code, v) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(v)); };
const readBody = async (req) => { let s = ''; for await (const c of req) { s += c; if (s.length > 10000) throw new Error('Too large'); } return s ? JSON.parse(s) : {}; };

http.createServer(async (req, res) => {
  try {
    // Local only: refuse other hostnames and cross-site posts, since starting a match spends your usage.
    const host = (req.headers.host || '').split(':')[0];
    if (!['localhost', '127.0.0.1'].includes(host)) return json(res, 403, { error: 'local only' });
    if (req.method === 'POST' && req.headers.origin && req.headers.origin !== `http://${req.headers.host}`) return json(res, 403, { error: 'cross-site' });
    const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);

    if (path === '/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
      clients.add(res);
      req.on('close', () => clients.delete(res));
      send(res, match?.running ? intro(match, true) : { k: 'idle' });
      return;
    }
    if (req.method === 'POST') {
      const body = await readBody(req);
      if (path === '/api/start') return json(res, 200, start(body));
      if (path === '/api/stop') { match?.abort.abort(); return json(res, 200, { ok: true }); }
      if (path === '/api/settings') return json(res, 200, save(body));
      if (path === '/api/test') return json(res, 200, await tryModel(body));
      if (path === '/api/gift') return json(res, 200, gift(body));
      return json(res, 404, { error: 'not found' });
    }
    if (path === '/api/setup') {
      const c = await check();
      return json(res, 200, { models: { claude: CLAUDE_MODELS, codex: codexModels(), qwen: c.qwen.models }, check: c, settings: load(), defaults: DEFAULTS, running: !!match?.running });
    }
    if (path === '/api/replays') return json(res, 200, replays());
    if (path.startsWith('/api/replay/')) {
      const f = join(MATCHES, path.slice(12).replace(/[^\w-]/g, '') + '.json');
      return existsSync(f) ? json(res, 200, JSON.parse(readFileSync(f, 'utf8'))) : json(res, 404, { error: 'not found' });
    }
    const [base, rel] = path.startsWith('/three/') ? [join(ROOT, 'node_modules', 'three'), path.slice(7)] : [join(ROOT, 'public'), path === '/' ? 'index.html' : path === '/admin' ? 'admin.html' : path.slice(1)];
    const file = normalize(join(base, rel));
    if (!file.startsWith(base + sep) || !existsSync(file) || !statSync(file).isFile()) return json(res, 404, { error: 'not found' });
    res.writeHead(200, { 'content-type': MIME[extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' });
    createReadStream(file).pipe(res);
  } catch (e) {
    if (!res.headersSent) json(res, 400, { error: e.message }); else res.end();
  }
}).listen(PORT, '127.0.0.1', () => console.log(`AI Hunger Games: http://localhost:${PORT}  (${STEPS} actions per round)`));
