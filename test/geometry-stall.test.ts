import { describe, expect, it } from 'vitest';
import {
  addPiece,
  createWorld,
  hasLegalMove,
  isCheckmated,
  isInCheck,
  makeConfig,
  type Player,
} from '../src/index.js';

/**
 * Documents a known geometry limit: maxRange=4 can leave a King in check with
 * forever-legal replies while a lone distant checker cannot force mate. Locks the
 * geometry so a future range / checkIdle change can flip the expectation.
 */
const CFG = makeConfig({ cooldownMs: 1000, maxRange: 4 });

function player(id: string, extra: Partial<Player> = {}): Player {
  return {
    id,
    name: id,
    color: '#fff',
    kind: 'human',
    owner: null,
    alive: true,
    readyAt: 0,
    spawnedAt: 0,
    movesThisLife: 0,
    quietSince: null,
    checkedSince: null,
    checkedBy: null,
      checkDeadline: null,
    matedAt: null,
    matedBy: null,
    leaveUntil: 0,
    hibernateUntil: 0,
    pendingPlace: null,
    earnedExit: false,
    touched: false,
    captures: 0,
    mates: 0,
    deaths: 0,
    ...extra,
  };
}

describe('maxRange geometry stall (Known gap)', () => {
  it('lone rook at range cap checks a King that still has legal flight (not mate)', () => {
    const s = createWorld(CFG);
    s.players.set('V', player('V', { checkedSince: 1, checkedBy: 'A' }));
    s.players.set('A', player('A'));

    addPiece(s, { id: 1, owner: 'V', type: 'K', x: 0, y: 0, fresh: false });
    addPiece(s, { id: 2, owner: 'A', type: 'K', x: 20, y: 20, fresh: false });
    // Exactly maxRange away on the file — attacks, does not block its own ray.
    addPiece(s, { id: 3, owner: 'A', type: 'R', x: 0, y: 4, fresh: false });

    expect(isInCheck(s, 'V')).toBe(true);
    expect(hasLegalMove(s, 'V')).toBe(true);
    expect(isCheckmated(s, 'V')).toBe(false);
  });
});
