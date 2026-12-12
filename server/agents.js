// Talks to the three real models. Each call is stateless: the engine's briefing carries all memory.
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, readdirSync, statSync, mkdirSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, delimiter } from 'node:path';
import { STEPS } from './engine.js';

const OLLAMA = process.env.OLLAMA_URL || 'http://127.0.0.1:11434';
// The CLIs run in an empty folder with tools off, so a match can never touch your files.
const WORK = join(tmpdir(), 'ai-hunger-games');
mkdirSync(WORK, { recursive: true });
const SCHEMA = {
  type: 'object',
  properties: {
    thought: { type: 'string' },
    say: { type: 'string' },
    actions: { type: 'array', items: { type: 'string' }, minItems: STEPS, maxItems: STEPS },
  },
  required: ['thought', 'say', 'actions'],
  additionalProperties: false,
};
const SCHEMA_FILE = join(WORK, 'schema.json');
writeFileSync(SCHEMA_FILE, JSON.stringify(SCHEMA));

const onPath = (exe) => (process.env.PATH || '').split(delimiter).map((d) => join(d, exe)).find((p) => existsSync(p));
const ls = (d) => { try { return readdirSync(d).map((f) => join(d, f)); } catch { return []; } };

export function findClaude() {
  if (process.env.CLAUDE_EXE) return process.env.CLAUDE_EXE;
  const own = onPath('claude.exe') || [join(homedir(), '.local', 'bin', 'claude.exe')].find(existsSync);
  if (own) return own;
  const hits = ls(join(process.env.LOCALAPPDATA || '', 'Claude-Data')).flatMap((a) => ls(join(a, 'claude-code')))
    .flatMap(ls).map((d) => join(d, 'claude.exe')).filter(existsSync);
  return hits.sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0] || null;
}

let codexPath;
export function findCodex() {
  if (process.env.CODEX_EXE) return process.env.CODEX_EXE;
  if (codexPath && existsSync(codexPath)) return codexPath;
  codexPath = onPath('codex.exe') || null;
  if (!codexPath && process.platform === 'win32') {
    try {
      const dir = execFileSync('powershell.exe', ['-NoProfile', '-Command', '(Get-AppxPackage OpenAI.Codex | Select-Object -Last 1).InstallLocation'], { encoding: 'utf8', windowsHide: true }).trim();
      const p = join(dir, 'app', 'resources', 'codex.exe');
      if (dir && existsSync(p)) codexPath = p;
    } catch { /* not installed */ }
  }
  return codexPath;
}

// If this server is launched from inside a Claude Code session, do not inherit that session's settings:
// the tribute should use the person's own CLI login.
function cleanEnv() {
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (/^(CLAUDE|ANTHROPIC_)/.test(k) && k !== 'CLAUDE_CONFIG_DIR') delete env[k];
  return env;
}

function run(exe, args, input, signal) {
  return new Promise((resolve, reject) => {
    const p = spawn(exe, args, { cwd: WORK, env: cleanEnv(), windowsHide: true, signal });
    let out = '', err = '';
    p.stdout.setEncoding('utf8').on('data', (d) => { out += d; });
    p.stderr.setEncoding('utf8').on('data', (d) => { err += d; });
    p.stdin.on('error', () => {});
    p.on('error', reject);
    p.on('close', (code) => resolve({ code, out, err }));
    p.stdin.end(input ?? '');
  });
}

async function askClaude(prompt, { model, effort, rules, signal }) {
  const exe = findClaude();
  if (!exe) throw new Error('Claude CLI not found');
  const { out, err } = await run(exe, ['-p', '--model', model, '--effort', effort, '--tools', '', '--output-format', 'json',
    '--no-session-persistence', '--setting-sources', '', '--strict-mcp-config', '--disable-slash-commands', '--system-prompt', rules], prompt, signal);
  let r;
  try { r = JSON.parse(out); } catch { throw new Error((err || out || 'no output').slice(0, 160)); }
  if (r.is_error) throw new Error(String(r.result || r.api_error || 'Claude error').slice(0, 160));
  return r.result;
}

async function askCodex(prompt, { model, effort, rules, signal }) {
  const exe = findCodex();
  if (!exe) throw new Error('Codex not found');
  const { out, err } = await run(exe, ['exec', '--ignore-user-config', '--skip-git-repo-check', '--ephemeral', '-s', 'read-only', '-m', model,
    '-c', `model_reasoning_effort="${effort}"`, '-c', 'approval_policy="never"', '-c', 'web_search="disabled"',
    '--disable', 'apps', '--disable', 'plugins', '--disable', 'shell_tool', '--disable', 'multi_agent',
    '--output-schema', SCHEMA_FILE, '--json', '-'], `${rules}\n\n=== CURRENT BRIEFING ===\n${prompt}`, signal);
  let text = null, fail = null;
  for (const line of out.split('\n')) {
    let e; try { e = JSON.parse(line); } catch { continue; }
    if (e.type === 'item.completed' && e.item?.type === 'agent_message') text = e.item.text;
    if (e.type === 'turn.failed' || e.type === 'error') fail = e.error?.message || e.message;
  }
  if (!text) throw new Error(String(fail || err || 'no answer').slice(0, 160));
  return text;
}

async function askOllama(prompt, { model, rules, signal }) {
  const r = await fetch(OLLAMA + '/api/chat', {
    method: 'POST', signal,
    body: JSON.stringify({
      model, stream: false, think: false, keep_alive: '20m', format: SCHEMA,
      options: { num_ctx: 4096, num_predict: 220, temperature: 0.7 },
      messages: [{ role: 'system', content: rules }, { role: 'user', content: prompt }],
    }),
  });
  const j = await r.json();
  if (j.error) throw new Error(String(j.error).slice(0, 160));
  return j.message.content;
}

const ASK = { claude: askClaude, codex: askCodex, ollama: askOllama };

export function parsePlan(text) {
  const s = String(text);
  const j = JSON.parse(s.slice(s.indexOf('{'), s.lastIndexOf('}') + 1));
  if (!Array.isArray(j.actions) || !j.actions.length) throw new Error('answer had no actions');
  // Speech is shown on screen and fed to the other models, so keep it short and single-line.
  const tidy = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
  return { thought: tidy(j.thought, 220), say: tidy(j.say, 120), actions: j.actions.slice(0, STEPS).map((a) => tidy(a, 40)) };
}

/** Never throws. A tribute that fails to answer holds still, and the failure is reported openly. */
export async function decide(seat, prompt, { rules, timeout, signal }) {
  const t0 = Date.now();
  const limit = AbortSignal.any([AbortSignal.timeout(timeout), signal]);
  let error;
  for (let attempt = 0; attempt < 2 && !limit.aborted; attempt++) {
    try {
      const plan = parsePlan(await ASK[seat.type](prompt, { model: seat.model, effort: seat.effort ?? 'low', rules, signal: limit }));
      return { ...plan, ms: Date.now() - t0 };
    } catch (e) {
      error = limit.aborted ? `no answer within ${Math.round(timeout / 1000)}s` : e.message;
      if (/log ?in|limit|credit/i.test(error)) break;
    }
  }
  return { thought: '', say: '', actions: Array(STEPS).fill('defend'), failed: error || 'no answer', ms: Date.now() - t0 };
}

/** Loads a local model into memory so its first turn is not spent on disk reads. */
export async function warm(model, rules, signal) {
  const r = await fetch(OLLAMA + '/api/chat', {
    method: 'POST', signal,
    body: JSON.stringify({ model, stream: false, think: false, keep_alive: '20m', options: { num_ctx: 4096, num_predict: 1 }, messages: [{ role: 'system', content: rules }, { role: 'user', content: 'Ready?' }] }),
  });
  const j = await r.json();
  if (j.error) throw new Error(j.error);
}

export async function check() {
  const limit = () => AbortSignal.timeout(20000);
  const claude = (async () => {
    const exe = findClaude();
    if (!exe) return { ok: false, why: 'Claude CLI not found' };
    const { out } = await run(exe, ['auth', 'status'], '', limit());
    const ok = JSON.parse(out).loggedIn === true;
    return { ok, why: ok ? 'signed in' : 'CLI is not signed in', login: ok ? undefined : `& "${exe}" auth login` };
  })().catch((e) => ({ ok: false, why: e.message }));
  const codex = (async () => {
    const exe = findCodex();
    if (!exe) return { ok: false, why: 'Codex not found' };
    const { code, out, err } = await run(exe, ['login', 'status'], '', limit());
    return { ok: code === 0, why: code === 0 ? 'signed in' : (out + err).trim().slice(0, 120) };
  })().catch((e) => ({ ok: false, why: e.message }));
  const qwen = (async () => {
    const j = await (await fetch(OLLAMA + '/api/tags', { signal: limit() })).json();
    const models = j.models.map((m) => m.name).sort((a, b) => /qwen/i.test(b) - /qwen/i.test(a));
    return { ok: models.length > 0, why: models.length ? 'running locally' : 'no model installed in Ollama', models };
  })().catch(() => ({ ok: false, why: 'Ollama is not running', models: [] }));
  const [a, b, c] = await Promise.all([claude, codex, qwen]);
  return { claude: a, codex: b, qwen: c };
}
