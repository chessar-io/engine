// The five-minute tour: a world, its legal moves, a short game against a reference bot.
// Run it with: node examples/five-minutes.mjs
import { createWorld, makeConfig, kingOf } from '@chessar/engine';
import { runGame, referenceBot } from '@chessar/engine/kit';

// 1. Load a world: the same rules the live server runs.
const world = createWorld(makeConfig());
console.log(`world: radius ${world.radius}, empty until armies spawn`);

// 2. A bot is a function: it sees the board and its legal moves, and answers with an action.
let shown = false;
const mine = (view) => {
  if (!shown) {
    shown = true;
    const king = kingOf(view.state, view.me);
    console.log(`turn ${view.turn}: king at ${king.x},${king.y}, ${view.moves.length} legal moves, first: ${JSON.stringify(view.moves[0])}`);
  }
  const m = view.moves[Math.floor(view.rng() * view.moves.length)];
  return m ? { kind: 'move', pieceId: m.pieceId, to: m.to, capture: m.capture } : null;
};

// 3. A short, seeded game against the reference bot "smart". The same seed replays the same game.
const result = await runGame(
  [{ name: 'me', bot: mine }, { name: 'smart', bot: referenceBot('smart') }],
  { seed: 7, fixture: 'duel', maxTurns: 60 },
);
for (const a of result.armies) console.log(`${a.name}: alive ${a.alive}, captures ${a.captures}, material ${a.material}`);
console.log(`winner: ${result.winner ?? 'none (turn cap)'} after ${result.turns} turns`);
