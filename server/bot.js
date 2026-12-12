// Scripted stand-in. Only used when someone explicitly picks "Scripted bot" for a seat.
import { WEAPONS, cheb } from './engine.js';
const LINES = ['You will not see me coming.', 'The horn is mine.', 'Truce until night?', 'I can do this all day.', 'Run.', '', '', ''];

export function botPlan(game, id) {
  const t = game.tributes.find((o) => o.id === id);
  const foes = game.tributes.filter((o) => o !== t && o.alive && game.canSee(t, o))
    .map((o) => [cheb(t, o) + Math.random() * 0.5, o]).sort((a, b) => a[0] - b[0]).map((e) => e[1]); // random tie-break: list order would favour the last seat
  const armed = t.inv.some((i) => WEAPONS[i]);
  const acts = [];
  let thought = 'Scouting for supplies.';
  if (t.food < 45 && t.inv.some((i) => i === 'bread' || i === 'berries')) acts.push('eat');
  if (t.hp < 60 && t.inv.includes('medkit')) acts.push('heal');
  if (Math.hypot(t.x - 12, t.y - 12) > game.ring - 1.5) { acts.push('move 12 13'); thought = 'The fire is close. Moving in.'; }
  const foe = foes[0];
  const items = [...t.seenItems.values()].filter((i) => i.type !== 'arrows' || t.inv.includes('bow'))
    .filter((i) => Math.hypot(i.x - 12, i.y - 12) < game.ring - 1).sort((a, b) => cheb(t, a) - cheb(t, b));
  while (acts.length < 3) {
    if (foe && ((armed && (t.hp >= 35 || foe.hp < t.hp)) || game.ring < 5)) {
      const bomb = 'throw ' + foe.id;
      const d = cheb(t, foe);
      acts.push(t.inv.includes('firebomb') && !acts.includes(bomb) && d <= 5 && d > 1 ? bomb : 'attack ' + foe.id);
      thought = `Pressing the attack on ${foe.id}.`;
    } else if (foe && t.hp < 35 && cheb(t, foe) < 5) {
      acts.push('flee ' + foe.id); thought = 'Too hurt to fight.';
    } else if (items.length && t.inv.length < 6) {
      const i = items[0];
      acts.push(`loot ${i.x} ${i.y}`);
      if (acts.length * 3 >= cheb(t, i)) items.shift();
      thought = `Going for the ${i.type}.`;
    } else acts.push('move 12 13');
  }
  return { thought, say: LINES[Math.floor(Math.random() * LINES.length)], actions: acts.slice(0, 3) };
}
