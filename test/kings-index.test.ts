import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG, addPiece, createWorld, findSpawn, hasLegalMove, kingOf, kingsByOwner, legalMoves, warlordStack, type Player } from '../src/index.js';

const player = (id: string): Player => ({
  id, name: id, color: '#fff', kind: 'human', owner: null, alive: true, readyAt: 0, spawnedAt: 0, movesThisLife: 0, quietSince: null, checkedSince: null, checkedBy: null, checkDeadline: null, matedAt: null, matedBy: null, leaveUntil: 0, hibernateUntil: 0, pendingPlace: null, earnedExit: false, touched: false, captures: 0, mates: 0, deaths: 0,
});

describe('kingsByOwner', () => {
  it('returns the same King as kingOf for every army, in one pass', () => {
    const s = createWorld(DEFAULT_CONFIG);
    let id = 1;
    for (let i = 0; i < 12; i++) {
      const spot = findSpawn(s);
      s.players.set(`p${i}`, player(`p${i}`));
      for (const p of warlordStack(spot.x, spot.y)) addPiece(s, { ...p, id: id++, owner: `p${i}`, fresh: true });
    }
    const kings = kingsByOwner(s);
    expect(kings.size).toBe(12);
    for (const pl of s.players.values()) {
      expect(kings.get(pl.id)).toBe(kingOf(s, pl.id));
      // Same answer as asking every piece for its legal moves (the slow definition).
      const slow = [...s.pieces.values()].some((p) => p.owner === pl.id && legalMoves(s, p.id).length > 0);
      expect(hasLegalMove(s, pl.id)).toBe(slow);
    }
  });
});
