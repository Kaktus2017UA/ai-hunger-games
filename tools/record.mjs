// Turns a saved match into an MP4: node tools/record.mjs [match id] [--tiktok] [--seconds N] [--out file.mp4]
// The arena server must be running. The page's clock is replaced, so every frame is rendered exactly on time.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const URL_ = process.env.ARENA_URL || 'http://localhost:4600/';
const args = process.argv.slice(2), tiktok = args.includes('--tiktok');
if (tiktok) args.splice(args.indexOf('--tiktok'), 1);
const FPS = 30, [W, H] = tiktok ? [1080, 1920] : [1920, 1080];
const opt = (n) => { const i = args.indexOf(n); return i < 0 ? null : args.splice(i, 2)[1]; };
const limit = Number(opt('--seconds')) || 900, outArg = opt('--out');
const id = args[0] || readdirSync(join(ROOT, 'matches')).filter((f) => f.endsWith('.json')).sort().pop()?.slice(0, -5);
if (!id) throw new Error('No saved match to record');
mkdirSync(join(ROOT, 'videos'), { recursive: true });
const out = outArg || join(ROOT, 'videos', id + (tiktok ? '-tiktok' : '') + '.mp4');
const chrome = [process.env.CHROME_EXE, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find((p) => p && existsSync(p));
if (!chrome) throw new Error('Chrome or Edge is needed to render');

// Runs inside the page before anything else.
function shim(audioSeconds) {
  const real = { now: performance.now.bind(performance), st: window.setTimeout.bind(window), ct: window.clearTimeout.bind(window), raf: window.requestAnimationFrame.bind(window) };
  let virtual = false, vt = 0, t0 = 0, seq = 1e9, timers = [], rafs = [];
  performance.now = () => (virtual ? vt : real.now());
  window.setTimeout = (f, ms = 0, ...a) => { if (!virtual) return real.st(f, ms, ...a); timers.push({ id: ++seq, at: vt + Number(ms || 0), f: () => f(...a) }); return seq; };
  window.clearTimeout = (i) => { if (i >= 1e9) timers = timers.filter((t) => t.id !== i); else real.ct(i); };
  window.requestAnimationFrame = (f) => { if (!virtual) return real.raf(f); rafs.push(f); return 0; };
  const flush = () => new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); r(); }; c.port2.postMessage(0); });
  let off;
  window.AudioContext = function () {
    off = new OfflineAudioContext(2, 44100 * audioSeconds, 44100);
    return new Proxy(off, { get: (o, k) => { if (k === 'currentTime') return (vt - t0) / 1000; if (k === 'resume') return async () => {}; const v = o[k]; return typeof v === 'function' ? v.bind(o) : v; } });
  };
  const seen = new WeakMap();
  window.__rec = {
    begin() { vt = t0 = real.now(); virtual = true; },
    async step(ms) {
      const end = vt + ms;
      for (;;) {
        timers.sort((a, b) => a.at - b.at || a.id - b.id);
        if (!timers.length || timers[0].at > end) break;
        const t = timers.shift(); vt = Math.max(vt, t.at); t.f(); await flush();
      }
      vt = end;
      const q = rafs; rafs = []; for (const f of q) f(vt);
      for (const a of document.getAnimations()) { // CSS motion follows the same clock
        if (!seen.has(a)) { seen.set(a, vt); a.pause(); }
        const t = vt - seen.get(a), dur = a.effect.getComputedTiming().endTime;
        if (t >= dur) a.finish(); else a.currentTime = t;
      }
      return !document.getElementById('end').hidden;
    },
    async audio(seconds) {
      if (!off) return 0;
      const b = await off.startRendering(), n = Math.min(b.length, Math.ceil(seconds * 44100)), L = b.getChannelData(0), R = b.getChannelData(1), pcm = new Int16Array(n * 2);
      for (let i = 0; i < n; i++) { pcm[i * 2] = Math.tanh(L[i]) * 32000; pcm[i * 2 + 1] = Math.tanh(R[i]) * 32000; }
      this.pcm = new Uint8Array(pcm.buffer); return this.pcm.length;
    },
    chunk(from, size) { let s = ''; const c = this.pcm.subarray(from, from + size); for (let i = 0; i < c.length; i += 8192) s += String.fromCharCode(...c.subarray(i, i + 8192)); return btoa(s); },
  };
}

const profile = mkdtempSync(join(tmpdir(), 'arena-rec-'));
const browser = spawn(chrome, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, `--window-size=${W},${H}`, '--hide-scrollbars', '--no-first-run', '--use-angle=d3d11', '--force-device-scale-factor=1', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
const wsUrl = await new Promise((res, rej) => { let s = ''; browser.stderr.on('data', (d) => { s += d; const m = s.match(/ws:\/\/\S+/); if (m) res(m[0]); }); browser.on('exit', () => rej(new Error('Browser closed early'))); });
const ws = new WebSocket(wsUrl);
await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
let n = 0, session; const pend = new Map();
ws.onmessage = (m) => { const d = JSON.parse(m.data); const p = pend.get(d.id); if (p) { pend.delete(d.id); d.error ? p.rej(new Error(d.error.message)) : p.res(d.result); } else if (d.method === 'Runtime.exceptionThrown') console.log('page error:', d.params.exceptionDetails.exception?.description); };
const cdp = (method, params = {}) => new Promise((res, rej) => { pend.set(++n, { res, rej }); ws.send(JSON.stringify({ id: n, method, params, sessionId: session })); });
const js = async (expression) => { const r = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };

const silent = join(profile, 'video.mp4'), wav = join(profile, 'audio.pcm');
let ok = false;
try {
  const { targetId } = await cdp('Target.createTarget', { url: 'about:blank' });
  session = (await cdp('Target.attachToTarget', { targetId, flatten: true })).sessionId;
  await cdp('Page.enable'); await cdp('Runtime.enable');
  await cdp('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: `(${shim})(600)` });
  await cdp('Page.navigate', { url: URL_ + (tiktok ? '?view=tiktok' : '') });
  for (let i = 0; ; i++) { if (await js('!!window.arena && document.querySelectorAll(".seat").length === 3 && !document.getElementById("start").textContent.startsWith("Check")')) break; if (i > 120) throw new Error('The arena did not load'); await new Promise((r) => setTimeout(r, 500)); }
  // Controls mean nothing in a video.
  await js(`document.head.insertAdjacentHTML('beforeend', '<style>#tools,#title .row,#title .switch,#title .stat,#past,#note,#again,.seat.off{display:none!important}${tiktok ? '#title .sheet{padding-bottom:200px}' : '#cards,#feed,#top,#end>div{zoom:1.3}.tag{width:360px;margin-left:-180px}.tag b{font-size:22px}.tag .mini{width:84px;height:7px}.tag .say{font-size:20px;max-width:350px}.float{font-size:36px}#title .sheet{padding-bottom:70px}'}</style>'); document.fonts.ready.then(() => 1)`);
  // The title card names the models that fought this match, not today's choices.
  await js(`fetch('/api/replay/' + ${JSON.stringify(id)}).then((r) => r.json()).then((r) => { for (const i of ['claude', 'codex', 'qwen']) { const c = document.querySelector('.seat.' + i), s = r.seats[i]; c.classList.toggle('off', !s); if (s) c.querySelector('.pick').textContent = s.type === 'bot' ? 'Scripted bot (not AI)' : s.model; } })`);
  console.log('GPU:', await js(`(() => { const g = arena.renderer.getContext(), x = g.getExtension('WEBGL_debug_renderer_info'); return x ? g.getParameter(x.UNMASKED_RENDERER_WEBGL) : 'unknown'; })()`));

  const ff = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'mjpeg', '-i', '-', '-c:v', 'libx264', '-preset', 'medium', '-crf', '23', '-maxrate', '7M', '-bufsize', '14M', '-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', silent], { stdio: ['pipe', 'inherit', 'inherit'] });
  const ffDone = new Promise((r, j) => ff.on('close', (c) => (c ? j(new Error('ffmpeg failed')) : r())));
  await js('__rec.begin()');
  const started = Date.now(); let frames = 0, tail = Infinity;
  for (; frames < limit * FPS && frames < tail; frames++) {
    if (frames === Math.round(2.5 * FPS)) { await js(`arena.playReplay(${JSON.stringify(id)})`); }
    const ended = await js(`__rec.step(${1000 / FPS})`);
    if (ended && tail === Infinity) tail = frames + 6 * FPS;
    const { data } = await cdp('Page.captureScreenshot', { format: 'jpeg', quality: 93, optimizeForSpeed: true });
    if (!ff.stdin.write(Buffer.from(data, 'base64'))) await new Promise((r) => ff.stdin.once('drain', r));
    if (frames % 300 === 299) console.log(`${((frames + 1) / FPS).toFixed(0)}s of video after ${((Date.now() - started) / 1000).toFixed(0)}s, ${await js('document.getElementById("round").textContent')}`);
  }
  ff.stdin.end(); await ffDone;
  const seconds = frames / FPS, bytes = await js(`__rec.audio(${seconds})`), parts = [];
  for (let i = 0; i < bytes; i += 3e6) parts.push(Buffer.from(await js(`__rec.chunk(${i}, 3e6)`), 'base64'));
  writeFileSync(wav, Buffer.concat(parts));
  const mux = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-i', silent, '-f', 's16le', '-ar', '44100', '-ac', '2', '-i', wav, '-c:v', 'copy', '-af', `loudnorm=I=-17:TP=-1.5:LRA=14,afade=t=out:st=${Math.max(0, seconds - 1.5)}:d=1.5`, '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', out], { stdio: 'inherit' });
  await new Promise((r, j) => mux.on('close', (c) => (c ? j(new Error('ffmpeg failed')) : r())));
  ok = true; console.log(`Saved ${out} (${seconds.toFixed(1)}s)`);
} finally {
  ws.close(); browser.kill();
  await new Promise((r) => setTimeout(r, 1500));
  try { rmSync(profile, { recursive: true, force: true }); } catch { /* browser may still hold a file */ }
  process.exit(ok ? 0 : 1);
}
