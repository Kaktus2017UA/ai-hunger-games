import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULTS, toSeat, validate } from '../server/settings.js';

const withClaude = (o) => ({ ...DEFAULTS, seats: { ...DEFAULTS.seats, claude: { ...DEFAULTS.seats.claude, ...o } } });

test('defaults are valid and partial input is filled in', () => {
  assert.deepEqual(validate(DEFAULTS), DEFAULTS);
  assert.deepEqual(validate({}), DEFAULTS);
});
test('bad settings are refused', () => {
  for (const model of ['--dangerous-flag', '', 'a b', 'x"; rm', 5]) assert.throws(() => validate(withClaude({ model })));
  assert.throws(() => validate(withClaude({ effort: 'ultra' })));
  assert.throws(() => validate(withClaude({ timeout: 2 })));
  assert.throws(() => validate({ ...DEFAULTS, giftEvery: 0 }));
  const off = { on: false };
  assert.equal(validate({ seats: { qwen: off } }).seats.qwen.on, false);
  assert.throws(() => validate({ seats: { qwen: off, codex: off } }), /two tributes/);
});
test('unknown keys are dropped and bots are labelled', () => {
  assert.equal(validate({ ...withClaude({ evil: 1 }), evil: 1 }).evil, undefined);
  assert.equal(toSeat('qwen', { model: 'bot' }).type, 'bot');
  assert.equal(toSeat('qwen', DEFAULTS.seats.qwen).type, 'ollama');
});
