// Choices made on the admin page, kept in settings.json next to package.json.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const FILE = process.env.SETTINGS_FILE || join(dirname(fileURLToPath(import.meta.url)), '..', 'settings.json');
export const IDS = ['claude', 'codex', 'qwen'];
export const PROVIDER = { claude: 'claude', codex: 'codex', qwen: 'ollama' };
export const EFFORTS = ['low', 'medium', 'high'];
export const DEFAULTS = {
  seats: {
    claude: { on: true, model: 'claude-opus-5-5', effort: 'low', timeout: 75 },
    codex: { on: true, model: 'gpt-6.2-astra', effort: 'low', timeout: 75 },
    qwen: { on: true, model: 'qwen3.8:27b-q4_K_M', effort: 'low', timeout: 120 },
  },
  giftEvery: 3,
};

/** Returns clean settings or throws a message fit for the page. */
export function validate(input) {
  const whole = (v, lo, hi, what) => { const n = Number(v); if (!Number.isInteger(n) || n < lo || n > hi) throw new Error(`${what} must be a whole number from ${lo} to ${hi}`); return n; };
  const seats = {};
  for (const id of IDS) {
    const s = { ...DEFAULTS.seats[id], ...input?.seats?.[id] };
    // Model names become command-line arguments, so they may not start with a dash or hold odd characters.
    if (typeof s.model !== 'string' || !/^[A-Za-z0-9][\w.:/-]{0,79}$/.test(s.model)) throw new Error(`That model name for ${id} is not valid`);
    if (!EFFORTS.includes(s.effort)) throw new Error(`Unknown effort for ${id}`);
    seats[id] = { on: s.on !== false, model: s.model, effort: s.effort, timeout: whole(s.timeout, 10, 600, 'Time limit') };
  }
  if (IDS.filter((id) => seats[id].on).length < 2) throw new Error('At least two tributes must play');
  return { seats, giftEvery: whole(input?.giftEvery ?? DEFAULTS.giftEvery, 1, 20, 'Rounds between gifts') };
}

export function load() {
  if (!existsSync(FILE)) return structuredClone(DEFAULTS);
  try { return validate(JSON.parse(readFileSync(FILE, 'utf8'))); } catch (e) { console.error('settings.json ignored:', e.message); return structuredClone(DEFAULTS); }
}
export function save(input) { const s = validate(input); writeFileSync(FILE, JSON.stringify(s, null, 2)); return s; }

export const toSeat = (id, s) => (s.model === 'bot' ? { type: 'bot', model: 'Scripted bot' } : { type: PROVIDER[id], ...s });

/** Codex keeps its own up-to-date model list; fall back to known names without it. */
export function codexModels() {
  try {
    const j = JSON.parse(readFileSync(join(process.env.CODEX_HOME || join(homedir(), '.codex'), 'models_cache.json'), 'utf8'));
    const l = j.models.filter((m) => m.visibility === 'list').map((m) => m.slug);
    if (l.length) return l;
  } catch { /* no cache yet */ }
  return ['gpt-6.2-astra', 'gpt-6.2-sol', 'gpt-6-luna'];
}
export const CLAUDE_MODELS = ['claude-opus-5-5', 'claude-fable-5-2', 'claude-sonnet-5-5', 'claude-haiku-5-5'];
