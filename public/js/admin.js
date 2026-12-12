const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const NAME = { claude: 'Claude', codex: 'Codex', qwen: 'Qwen' };
const api = async (path, body) => {
  const r = await fetch(path, body ? { method: 'POST', body: JSON.stringify(body) } : undefined);
  const j = await r.json(); if (!r.ok) throw new Error(j.error); return j;
};
const rows = {};
let saved, setup;

const read = () => ({ seats: Object.fromEntries(Object.entries(rows).map(([id, r]) => [id, r.read()])), giftEvery: Number($('giftEvery').value) });
function say(text, bad) { $('msg').textContent = text; $('msg').classList.toggle('bad', !!bad); }
function changed() {
  const now = read(), d = JSON.stringify(now) !== JSON.stringify(saved), playing = Object.keys(NAME).filter((id) => now.seats[id].on);
  $('save').disabled = !d || playing.length < 2;
  say(playing.length < 2 ? 'Switch on at least two tributes' : d ? `Not saved yet. ${playing.length === 2 ? `One on one: ${playing.map((i) => NAME[i]).join(' vs ')}` : 'All three play'}` : '', playing.length < 2);
}

function field(label, input) { const l = el('label', '', label); l.append(input); return l; }
function select(options) { const s = el('select'); for (const [v, t] of options) { const o = el('option', '', t); o.value = v; s.append(o); } return s; }

function buildRow(id) {
  const chk = setup.check[id], list = setup.models[id];
  const row = el('section', 'srow ' + id), img = el('img'), box = el('div', 'in'), top = el('div', 'top'), fields = el('div', 'fields');
  img.src = `assets/img/${id}.jpg`; img.alt = '';
  const name = el('div', 'name', NAME[id]); top.append(name, el('span', 'stat' + (chk.ok ? '' : ' bad'), chk.why));
  const model = select([...list.map((m) => [m, m]), ['other', 'Other model'], ['bot', 'Scripted bot (not AI)']]);
  const other = el('input'); other.placeholder = 'Exact model name'; const otherL = field('Model name', other); otherL.className = 'other';
  const effort = select([['low', 'Low (fastest)'], ['medium', 'Medium'], ['high', 'High (slowest)']]);
  const timeout = el('input'); timeout.type = 'number'; timeout.min = 10; timeout.max = 600;
  const effortL = field('Thinking effort', effort), timeoutL = field('Time limit (seconds)', timeout);
  fields.append(field('Model', model), effortL, timeoutL, otherL);
  const tryRow = el('div', 'try'), btn = el('button', '', 'Test this model'), out = el('div'); btn.type = 'button'; out.setAttribute('role', 'status'); tryRow.append(btn, out);
  const sw = el('label', 'switch', ''), on = el('input'), word = el('span'); on.type = 'checkbox'; sw.append(on, word); top.append(sw);
  box.append(top, fields, tryRow); row.append(img, box); $('rows').append(row);

  const show = () => {
    const bot = model.value === 'bot';
    row.classList.toggle('off', !on.checked); word.textContent = on.checked ? 'Playing' : 'Sitting out';
    otherL.hidden = model.value !== 'other'; timeoutL.hidden = tryRow.hidden = bot; effortL.hidden = bot || id === 'qwen'; // the local seat always answers directly
  };
  const r = rows[id] = {
    read: () => ({ on: on.checked, model: model.value === 'other' ? other.value.trim() : model.value, effort: effort.value, timeout: Number(timeout.value) }),
    write: (s) => { on.checked = s.on; const known = s.model === 'bot' || list.includes(s.model); model.value = known ? s.model : 'other'; other.value = known ? '' : s.model; effort.value = s.effort; timeout.value = s.timeout; show(); },
  };
  row.addEventListener('input', () => { show(); out.replaceChildren(); out.className = ''; changed(); });
  btn.onclick = async () => {
    btn.disabled = true; out.className = ''; const t0 = Date.now();
    const tick = setInterval(() => { out.textContent = `Waiting for a move, ${Math.round((Date.now() - t0) / 1000)}s`; }, 250);
    try {
      const p = await api('/api/test', { id, seat: r.read() }); clearInterval(tick);
      if (p.failed) { out.className = 'bad'; out.textContent = `No usable answer: ${p.failed}`; } else out.replaceChildren(el('b', '', `Works, ${(p.ms / 1000).toFixed(1)}s. `), `${p.thought} (${p.actions.join(', ')})`);
    } catch (e) { clearInterval(tick); out.className = 'bad'; out.textContent = e.message; }
    btn.disabled = false;
  };
}

function write(s) { for (const id of Object.keys(NAME)) rows[id].write(s.seats[id]); $('giftEvery').value = s.giftEvery; }
$('giftEvery').addEventListener('input', changed);
$('reset').onclick = () => { write(setup.defaults); changed(); };
$('form').onsubmit = async (e) => {
  e.preventDefault(); $('save').disabled = true;
  try { saved = await api('/api/settings', read()); write(saved); say(setup.running ? 'Saved. The running match keeps its models; the next one uses these.' : 'Saved. The next match uses these models.'); } catch (err) { say(err.message, true); $('save').disabled = false; }
};
addEventListener('beforeunload', (e) => { if (saved && !$('save').disabled) e.preventDefault(); });

try {
  setup = await api('/api/setup');
  $('state').textContent = setup.running ? 'A match is running now. Changes apply to the next match.' : 'Choose who plays. Changes apply to the next match.';
  for (const id of Object.keys(NAME)) buildRow(id);
  saved = setup.settings; write(saved);
} catch (e) { $('state').textContent = `Could not load settings: ${e.message}`; }
