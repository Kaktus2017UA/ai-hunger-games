import test from 'node:test';
import assert from 'node:assert/strict';
import { Game, parseAction, rulesFor, N } from '../server/engine.js';
import { botPlan } from '../server/bot.js';

const players = ['claude', 'codex', 'qwen'].map((id) => ({ id, name: id }));
const quiet = { actions: ['defend', 'defend', 'defend'] };

test('900 seeded matches always finish with legal state', () => {
  const wins = {}; let rounds = 0, kills = 0;
  for (let seed = 1; seed <= 900; seed++) {
    const g = new Game({ seed, players });
    while (!g.over) {
      assert.ok(g.round < 45, 'match ran too long, seed ' + seed);
      g.playRound(Object.fromEntries(g.tributes.filter((t) => t.alive).map((t) => [t.id, botPlan(g, t.id)])));
      const live = g.tributes.filter((t) => t.alive);
      for (const t of live) {
        assert.ok(t.hp > 0 && t.hp <= 100 && t.inv.length <= 6);
        assert.ok(g.walk(t.x, t.y), 'standing on a blocked tile');
      }
      assert.equal(new Set(live.map((t) => t.x + ',' + t.y)).size, live.length, 'two tributes share a tile');
    }
    assert.equal(g.placements.length, 3);
    wins[g.winner] = (wins[g.winner] || 0) + 1; rounds += g.round; kills += g.tributes.reduce((a, t) => a + t.kills, 0);
  }
  console.log('wins', wins, 'avg rounds', rounds / 900, 'avg kills', kills / 900);
  for (const p of players) assert.ok(Math.abs(wins[p.id] - 300) < 60, 'seat bias: ' + JSON.stringify(wins));
});

test('idle players still end', () => {
  const g = new Game({ seed: 5, players });
  while (!g.over) { g.playRound({ claude: quiet, codex: quiet, qwen: quiet }); assert.ok(g.round < 45); }
});

test('observation never leaks an unseen enemy', () => {
  for (let seed = 1; seed < 60; seed++) {
    const g = new Game({ seed, players });
    for (const t of g.tributes) for (const o of g.tributes) {
      if (o !== t && !t.lastSeen[o.id]) assert.match(g.observe(t.id), new RegExp(`- ${o.id}: not visible\\n`));
    }
  }
});

test('same seed gives the same map', () => {
  assert.deepEqual(new Game({ seed: 9, players }).grid, new Game({ seed: 9, players }).grid);
  assert.equal(new Game({ seed: 9, players }).grid.length, N);
});

test('actions parse loosely, junk becomes defend', () => {
  const ids = ['claude', 'codex', 'qwen'];
  assert.deepEqual(parseAction('Move (3, 14)', ids), { type: 'move', x: 3, y: 14 });
  assert.deepEqual(parseAction('attack Codex', ids), { type: 'attack', target: 'codex' });
  assert.equal(parseAction('sing', ids).type, 'defend');
});

test('one-on-one matches finish, stay fair and never mention the absent model', () => {
  const duo = players.slice(0, 2), wins = { claude: 0, codex: 0 };
  assert.doesNotMatch(rulesFor(['claude', 'codex']), /qwen/);
  for (let seed = 1; seed <= 400; seed++) {
    const g = new Game({ seed, players: duo });
    assert.doesNotMatch(g.observe('claude'), /qwen/);
    while (!g.over) {
      assert.ok(g.round < 45);
      g.playRound(Object.fromEntries(g.tributes.filter((t) => t.alive).map((t) => [t.id, botPlan(g, t.id)])));
    }
    assert.equal(g.placements.length, 2); wins[g.winner]++;
  }
  console.log('duel wins', wins);
  assert.ok(Math.abs(wins.claude - 200) < 45, JSON.stringify(wins));
});
