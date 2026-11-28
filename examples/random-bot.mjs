// The smallest bot: a random legal move. Run it with:
//   npx chessar-bench examples/random-bot.mjs
export default function bot({ moves, rng }) {
  if (!moves.length) return null;
  const m = moves[Math.floor(rng() * moves.length)];
  return { kind: 'move', pieceId: m.pieceId, to: m.to, capture: m.capture };
}
