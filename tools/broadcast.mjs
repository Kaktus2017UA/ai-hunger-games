import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { Game, rulesFor } from '../server/engine.js';
import { check, decide, warm } from '../server/agents.js';
import { DEFAULTS, IDS, toSeat } from '../server/settings.js';

const endpoint = 'repos/Kaktus2017UA/ai-hunger-games/contents/current.json';
const author = { name: 'Kaktus2017UA', email: '113508430+Kaktus2017UA@users.noreply.github.com' };
function api(path, body) {
  const args = ['api', path];
  if (body) args.push('-X', 'PUT', '--input', '-');
  return JSON.parse(execFileSync('gh', args, {
    input: body && JSON.stringify(body), encoding: 'utf8', windowsHide: true,
    timeout: 30000, maxBuffer: 4000000, stdio: ['pipe', 'pipe', 'pipe']
  }));
}
const seats = Object.fromEntries(IDS.map(id => [id, toSeat(id, DEFAULTS.seats[id])]));
const ready = await check();
for (const id of IDS) if (!ready[id].ok) throw new Error(id + ' is unavailable');
const rules = rulesFor(IDS);
const game = new Game({seed: Math.floor(Math.random()*1000000), players: IDS.map(id => ({id, name:id[0].toUpperCase()+id.slice(1)}))});
const events = [{
  k:'match', grid:game.grid.map(row => row.join('')), state:game.snapshot(),
  seats:Object.fromEntries(IDS.map(id => [id,{model:seats[id].model}]))
}];
const id = randomUUID();
let sha;
try {
  const previous = api(endpoint+'?ref=broadcast');
  sha = previous.sha;
  const prior = JSON.parse(Buffer.from(previous.content,'base64'));
  if (prior.status === 'live' && Date.now()-prior.updated < 360000) throw new Error('Already live');
} catch (error) {
  if (!String(error.stderr).includes('404')) throw error;
}
async function publish(status) {
  const content = Buffer.from(JSON.stringify({id,updated:Date.now(),status,events})).toString('base64');
  const body = {branch:'broadcast', sha, author, committer:author, content, message:'Arena ' + status + ' · round ' + game.round};
  for (let attempt=0; ; attempt++) {
    try {
      sha = api(endpoint,body).content.sha;
      console.log(status, game.round, game.winner || '');
      return;
    } catch (error) {
      if (attempt >= 2) throw new Error('Broadcast update failed');
      await delay(3000);
      const current = api(endpoint+'?ref=broadcast');
      if (current.content.replace(/\s/g,'') === content) { sha = current.sha; return; }
      if (current.sha !== sha) throw new Error('Broadcast changed elsewhere');
    }
  }
}
await publish('live');
try {
  await warm(seats.qwen.model,rules,AbortSignal.timeout(240000));
  while (!game.over) {
    const active = game.tributes.filter(t => t.alive);
    const plans = {};
    await Promise.all(active.map(async ({id}) => {
      const seat = seats[id];
      const plan = await decide(seat,game.observe(id),{rules,timeout:seat.timeout*1000,signal:new AbortController().signal});
      if (plan.failed) { console.error(id,plan.failed.slice(0,120)); return; }
      plans[id] = plan;
      console.log(id,plan.ms);
    }));
    if (active.some(t => !plans[t.id])) throw new Error('Model unavailable. Match stopped.');
    const steps = game.playRound(plans);
    const publicPlans = Object.fromEntries(active.map(({id}) => [id,{say:plans[id].say,ms:plans[id].ms}]));
    events.push({k:'round', round:game.round, plans:publicPlans, steps});
    if (game.over) events.push({k:'over',winner:game.winner,placements:game.placements});
    await publish(game.over ? 'finished' : 'live');
  }
} catch (error) {
  await publish('stopped');
  throw error;
}
