import test from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../server/engine.js';

test('dusk and dawn briefings use the sight range of the turn being planned', () => {
  const players = ['claude', 'codex', 'qwen'].map(id => ({ id, name: id }));
  const game = new Game({ seed: 1, players });
  game.grid[12].fill('.');
  Object.assign(game.tributes[0], { x: 4, y: 12 });
  Object.assign(game.tributes[1], { x: 12, y: 12 });

  game.round = 4;
  assert.match(game.observe('claude'), /codex: not visible/);
  game.round = 8;
  assert.match(game.observe('claude'), /codex: VISIBLE at \(12,12\)/);
});
