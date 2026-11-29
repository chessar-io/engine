import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CONFIG,
  FOOTPRINT_H,
  FOOTPRINT_W,
  addPiece,
  applyEvent,
  checkMove,
  createWorld,
  evaluateMates,
  findSpawn,
  hasLegalMove,
  isInCheck,
  legalMoves,
  makeConfig,
  pieceAt,
  radiusFor,
  warlordStack,
  type PieceType,
  type Player,
  type WorldConfig,
  type WorldState,
} from '../src/index.js';

const player = (id: string): Player => ({
  id, name: id, color: '#fff', kind: 'human', owner: null, alive: true, readyAt: 0, spawnedAt: 0, movesThisLife: 0, quietSince: null, checkedSince: null, checkedBy: null, checkDeadline: null, matedAt: null, matedBy: null, leaveUntil: 0, hibernateUntil: 0, pendingPlace: null, earnedExit: false, touched: false, captures: 0, mates: 0, deaths: 0,
});

/** Rows top to bottom, bottom-left cell is (0,0). Uppercase = player "A", lowercase = player "b". */
function board(
  ascii: string,
  opts: { fresh?: boolean } | WorldConfig = {},
): WorldState {
  const cfg = 'cooldownMs' in opts ? opts : DEFAULT_CONFIG;
  const fresh = 'fresh' in opts ? !!opts.fresh : false;
  const s = createWorld(cfg);
  const rows = ascii.trim().split('\n').map((r) => r.replace(/\s+/g, ''));
  let id = 1;
  rows.forEach((row, r) =>
    [...row].forEach((ch, x) => {
      if (ch === '.') return;
      const owner = ch === ch.toUpperCase() ? 'A' : 'b';
      if (!s.players.has(owner)) s.players.set(owner, player(owner));
      addPiece(s, { id: id++, owner, type: ch.toUpperCase() as PieceType, x, y: rows.length - 1 - r, fresh });
    }),
  );
  return s;
}

const at = (s: WorldState, x: number, y: number) => pieceAt(s, x, y)!;
const moves = (s: WorldState, x: number, y: number) =>
  legalMoves(s, at(s, x, y).id).map((c) => `${c.x},${c.y}`).sort();

describe('Warlord Stack', () => {
  it('spawns 16 pieces in a 5x4 footprint with empty corners', () => {
    const army = warlordStack(0, 0);
    const count = (t: PieceType) => army.filter((p) => p.type === t).length;
    expect(army).toHaveLength(16);
    expect([count('K'), count('Q'), count('R'), count('B'), count('N'), count('P')]).toEqual([1, 1, 2, 2, 2, 8]);
    expect(army.find((p) => p.type === 'K')).toMatchObject({ x: 0, y: 0 });
    const cells = new Set(army.map((p) => `${p.x},${p.y}`));
    for (const corner of ['-2,2', '1,2', '-2,-2', '1,-2']) expect(cells.has(corner)).toBe(false);
    expect(army.every((p) => p.x >= -2 && p.x <= 1 && p.y >= -2 && p.y <= 2)).toBe(true);
    const [b1, b2] = army.filter((p) => p.type === 'B');
    expect((b1.x + b1.y + 100) % 2).not.toBe((b2.x + b2.y + 100) % 2);
  });

  it('places on the 7×8 lattice next to existing armies and grows when full', () => {
    const s = createWorld(DEFAULT_CONFIG);
    const r0 = s.config.zoneMinRadius;
    const stepX = FOOTPRINT_W + s.config.spawnSpacing - 1;
    const stepY = FOOTPRINT_H + s.config.spawnSpacing - 1;
    expect([stepX, stepY]).toEqual([7, 8]);
    let id = 1;
    const spots: { x: number; y: number; radius: number }[] = [];
    for (let i = 0; i < 5; i++) {
      const spot = findSpawn(s);
      spots.push(spot);
      s.players.set(`p${i}`, player(`p${i}`));
      for (const p of warlordStack(spot.x, spot.y)) addPiece(s, { ...p, id: id++, owner: `p${i}`, fresh: true });
    }
    expect(spots[0]).toEqual({ x: 0, y: 0, radius: r0 });
    // Later armies sit on lattice neighbours of occupied slots (not random far corners).
    for (const spot of spots.slice(1)) {
      expect(spot.x % stepX === 0).toBe(true);
      expect(spot.y % stepY === 0).toBe(true);
      expect(spot.radius).toBe(r0);
    }
    const gap = DEFAULT_CONFIG.spawnSpacing;
    const pieces = [...s.pieces.values()];
    for (const a of pieces)
      for (const b of pieces)
        if (a.owner !== b.owner) expect(Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y))).toBeGreaterThanOrEqual(gap);

    let grew = false;
    for (let i = 5; i < 80; i++) {
      const spot = findSpawn(s);
      if (spot.radius > r0) {
        grew = true;
        break;
      }
      s.players.set(`p${i}`, player(`p${i}`));
      for (const p of warlordStack(spot.x, spot.y)) addPiece(s, { ...p, id: id++, owner: `p${i}`, fresh: true });
    }
    expect(grew).toBe(true);
  });

  it('adjacent-lattice armies cannot capture on the first move', () => {
    const s = createWorld(DEFAULT_CONFIG);
    const stepX = FOOTPRINT_W + s.config.spawnSpacing - 1;
    let id = 1;
    for (const [cx, cy, owner] of [
      [0, 0, 'a'],
      [stepX, 0, 'b'],
    ] as const) {
      for (const p of warlordStack(cx, cy)) addPiece(s, { ...p, id: id++, owner, fresh: true });
      s.players.set(owner, player(owner));
    }
    const bCells = new Set(
      [...s.pieces.values()].filter((p) => p.owner === 'b').map((p) => `${p.x},${p.y}`),
    );
    for (const p of s.pieces.values()) {
      if (p.owner !== 'a') continue;
      for (const to of legalMoves(s, p.id)) expect(bCells.has(`${to.x},${to.y}`)).toBe(false);
    }
  });
});

describe('zone radius', () => {
  it('follows max(zoneMinRadius, ceil(zoneDensity × √n))', () => {
    const c = DEFAULT_CONFIG;
    expect(radiusFor(1, c)).toBe(10);
    expect(radiusFor(4, c)).toBe(10);
    expect(radiusFor(12, c)).toBe(14);
    expect(radiusFor(32, c)).toBe(23);
    expect(radiusFor(200, c)).toBe(57);
  });
});

describe('Pawn (directionless)', () => {
  it('moves 1 orthogonally to empty cells, captures 1 diagonally, never captures straight', () => {
    const s = board(`
      . . . . .
      . . b . .
      . b P . .
      . . . b .
      . . . . .
    `);
    expect(moves(s, 2, 2)).toEqual(['2,1', '3,1', '3,2']);
  });

  it('may double step in any straight direction on its first move only, through empty cells', () => {
    const s = board(
      `
      . . P . .
      . . . . .
      . . P . .
      . . . . .
      . . . . .
    `,
      { fresh: true },
    );
    expect(moves(s, 2, 2)).toEqual(['0,2', '1,2', '2,0', '2,1', '2,3', '3,2', '4,2']);
    const pawn = at(s, 2, 2);
    applyEvent(s, { type: 'moved', playerId: 'A', pieceId: pawn.id, from: { x: 2, y: 2 }, to: { x: 2, y: 1 }, captured: null, at: 0 });
    expect(pawn.fresh).toBe(false);
    expect(moves(s, 2, 1)).toEqual(['1,1', '2,0', '2,2', '3,1']);
  });
});

describe('Sliding pieces', () => {
  it('reach at most maxRange cells', () => {
    const r = DEFAULT_CONFIG.maxRange;
    for (const [type, count] of [
      ['R', r * 4],
      ['B', r * 4],
      ['Q', r * 8],
    ] as const) {
      const s = board(type);
      const m = moves(s, 0, 0);
      expect(m).toHaveLength(count);
      const far = type === 'R' ? [`${r},0`, `${r + 1},0`] : [`${r},${r}`, `${r + 1},${r + 1}`];
      expect(m).toContain(far[0]);
      expect(m).not.toContain(far[1]);
    }
  });

  it('stop at the active zone edge', () => {
    const s = createWorld(DEFAULT_CONFIG);
    s.players.set('A', player('A'));
    const edge = s.radius - DEFAULT_CONFIG.maxRange + 1;
    addPiece(s, { id: 1, owner: 'A', type: 'R', x: edge, y: 0, fresh: false });
    expect(legalMoves(s, 1).filter((c) => c.y === 0 && c.x > edge)).toHaveLength(DEFAULT_CONFIG.maxRange - 1);
  });

  it('are blocked by friends, capture the first enemy, and never capture a King', () => {
    expect(moves(board('R . P . b'), 0, 0).filter((m) => m.endsWith(',0') && !m.startsWith('-'))).toEqual(['1,0']);
    expect(moves(board('R . b . b'), 0, 0).filter((m) => m.endsWith(',0') && !m.startsWith('-'))).toEqual(['1,0', '2,0']);
    const s = board('R . k');
    expect(moves(s, 0, 0)).not.toContain('2,0');
    expect(isInCheck(s, 'b')).toBe(true);
  });
});

describe('Knight and King', () => {
  it('knight jumps over pieces', () => {
    const s = board(`
      . . . . .
      . P P P .
      . P N P .
      . P P P .
      . . . . .
    `);
    expect(moves(s, 2, 2)).toHaveLength(8);
  });

  it('king cannot step into check and pinned pieces cannot move', () => {
    const s = board(`
      k . . . .
      . . . . .
      . R . . .
    `);
    expect(moves(s, 0, 2)).toEqual(['-1,1', '-1,2', '-1,3', '0,1', '0,3']);
    // Pin distance must fit inside maxRange (rook — knight — king).
    expect(moves(board('R . n . k'), 2, 0)).toEqual([]);
  });

  it('distant slider beyond maxRange does not pin', () => {
    // K . N . . . . r  — rook is 7 from king; maxRange 4 cannot check or pin.
    const s = board('K . N . . . . r');
    expect(isInCheck(s, 'A')).toBe(false);
    expect(moves(s, 2, 0).length).toBeGreaterThan(0);
    expect(checkMove(s, 'A', at(s, 2, 0).id, { x: 3, y: 2 }, null, 0)).toBeNull();
  });

  it('may capture the checker even when standing on a beyond-maxRange ray', () => {
    // File check from enemy rook; Q also sits on a rank with a far rook (7 away — not a pin).
    const s = board(`
      r . . . . . . .
      . . . . . . . .
      . . . . . . . .
      K . . Q . . . r
    `);
    expect(isInCheck(s, 'A')).toBe(true);
    expect(moves(s, 3, 0)).toContain('0,3');
    expect(checkMove(s, 'A', at(s, 3, 0).id, { x: 0, y: 3 }, at(s, 0, 3).id, 0)).toBeNull();
  });

  it('no phantom stalemate from a beyond-maxRange ray', () => {
    // King boxed by own pawns (not in check). Knight on the rank with a distant rook — must still move.
    const s = board(`
      P P P .
      P K N . . . . r
      P P P .
    `);
    expect(isInCheck(s, 'A')).toBe(false);
    expect(moves(s, 1, 1)).toEqual([]); // king boxed
    expect(hasLegalMove(s, 'A')).toBe(true);
    expect(moves(s, 2, 1).length).toBeGreaterThan(0);
  });

  it('real pin within maxRange blocks capturing a different checker', () => {
    // Enemy rook pins Q on the rank; knight checks the king. Capturing the knight opens the pin.
    const s = board(`
      . . n .
      K Q . r
    `);
    expect(isInCheck(s, 'A')).toBe(true);
    const q = at(s, 1, 0).id;
    const n = at(s, 2, 1).id;
    expect(checkMove(s, 'A', q, { x: 2, y: 1 }, n, 0)).toBe('in_check');
  });
});

describe('Check, checkmate, stalemate', () => {
  // Compact mate that still works with maxRange 4.
  const MATE = `
    R R R
    . . .
    . k .
    . Q .
    . . K
  `;
  // Same geometry with the left top rook removed — king can step to an uncovered cell.
  const CHECK = `
    . R R
    . . k
    . Q .
    . . K
  `;

  it('detects checkmate; the army falls when the mate holds for one cycle', () => {
    const s = board(MATE);
    expect(isInCheck(s, 'b')).toBe(true);
    expect(hasLegalMove(s, 'b')).toBe(false);
    expect(evaluateMates(s, 1, 'A')).toEqual([{ type: 'mateStarted', playerId: 'b', by: 'A', at: 1 }]);
    expect(s.players.get('b')!.alive).toBe(true);
    const end = 1 + DEFAULT_CONFIG.cooldownMs;
    expect(evaluateMates(s, end)).toEqual([
      { type: 'mated', playerId: 'b', by: 'A', assists: [], at: end },
      { type: 'raidOpened', raid: { id: `b@${end}`, victim: 'b', pool: { Q: 0, R: 0, B: 0, N: 0, P: 0 }, raiders: ['A'], at: end } },
    ]);
    expect([...s.pieces.values()].some((p) => p.owner === 'b')).toBe(false);
    expect(s.players.get('b')!.alive).toBe(false);
    expect(s.players.get('A')!.mates).toBe(1);
  });

  it('is only check when the King has an escape', () => {
    const s = board(CHECK);
    expect(isInCheck(s, 'b')).toBe(true);
    expect(evaluateMates(s, 1)).toEqual([]);
  });

  it('a King left in check with escapes is never removed by time — only checkmate kills', () => {
    const s = board(CHECK);
    expect(hasLegalMove(s, 'b')).toBe(true);
    s.players.get('b')!.checkedSince = 1_000;
    expect(evaluateMates(s, 1e12)).toEqual([]);
    expect(s.players.get('b')!.alive).toBe(true);
  });

  it('stalemate: no legal move but not in check is not a mate', () => {
    // King boxed with no check; every adjacent cell covered or off the short board.
    const s = board(`
      R . R
      . k .
      R . R
    `);
    expect(isInCheck(s, 'b')).toBe(false);
    expect(hasLegalMove(s, 'b')).toBe(false);
    expect(evaluateMates(s, 1)).toEqual([]);
  });
});

describe('checkMove', () => {
  it('enforces cooldown, ownership, collision and check rules', () => {
    const s = board(`
      . k . .
      . . p .
      . R . .
    `);
    const rook = at(s, 1, 0).id;
    const pawn = at(s, 2, 1).id;
    expect(checkMove(s, 'A', rook, { x: 1, y: 1 }, null, 0)).toBeNull();
    expect(checkMove(s, 'A', rook, { x: 1, y: 2 }, null, 0)).toBe('collision');
    expect(checkMove(s, 'A', rook, { x: 2, y: 0 }, pawn, 0)).toBe('collision');
    expect(checkMove(s, 'b', rook, { x: 2, y: 0 }, null, 0)).toBe('not_your_piece');
    expect(checkMove(s, 'b', pawn, { x: 3, y: 1 }, null, 0)).toBe('in_check');
    expect(checkMove(s, 'b', pawn, { x: 1, y: 1 }, null, 0)).toBeNull();
    expect(checkMove(s, 'b', pawn, { x: 1, y: 0 }, rook, 0)).toBeNull();
    s.players.get('A')!.readyAt = 30_000;
    expect(checkMove(s, 'A', rook, { x: 1, y: 1 }, null, 29_999)).toBe('cooldown');
    expect(checkMove(s, 'A', rook, { x: 1, y: 1 }, null, 30_000)).toBeNull();
  });

  it('does not grant an extra move when checked during cooldown', () => {
    const s = board(`
      . k . .
      . . p .
      . R . .
    `);
    const pawn = at(s, 2, 1).id;
    s.players.get('b')!.readyAt = 30_000;
    // Resolving moves still wait for the personal cycle — no free escape after just moving.
    expect(checkMove(s, 'b', pawn, { x: 1, y: 1 }, null, 0)).toBe('cooldown');
    expect(checkMove(s, 'b', pawn, { x: 1, y: 0 }, at(s, 1, 0).id, 0)).toBe('cooldown');
    expect(checkMove(s, 'b', pawn, { x: 1, y: 1 }, null, 30_000)).toBeNull();
    expect(checkMove(s, 'b', pawn, { x: 3, y: 1 }, null, 30_000)).toBe('in_check');
  });
});
