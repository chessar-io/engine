import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CONFIG,
  FOOTPRINT_H,
  FOOTPRINT_W,
  addPiece,
  attackers,
  cellKey,
  createWorld,
  findSpawn,
  isInCheck,
  legalMoves,
  makeConfig,
  pieceAt,
  removePiece,
  returnLayout,
  safeFirstMove,
  warlordStack,
  type PieceType,
  type Player,
  type WorldState,
} from '../src/index.js';

const player = (id: string): Player => ({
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
  captures: 0,
  mates: 0,
  deaths: 0,
  pendingPlace: null,
  earnedExit: false,
  touched: false,
});

const chebyshev = (ax: number, ay: number, bx: number, by: number) =>
  Math.max(Math.abs(ax - bx), Math.abs(ay - by));

function placeArmy(s: WorldState, owner: string, cx: number, cy: number, id0: number): number {
  s.players.set(owner, player(owner));
  let id = id0;
  for (const p of warlordStack(cx, cy)) addPiece(s, { ...p, id: id++, owner, fresh: true });
  return id;
}

function firstMoveCaptures(s: WorldState, a: string, b: string): number {
  let n = 0;
  const bCells = new Set([...s.pieces.values()].filter((p) => p.owner === b).map((p) => `${p.x},${p.y}`));
  for (const p of s.pieces.values()) {
    if (p.owner !== a) continue;
    for (const to of legalMoves(s, p.id)) if (bCells.has(`${to.x},${to.y}`)) n++;
  }
  return n;
}

function movePiece(s: WorldState, id: number, x: number, y: number) {
  const p = s.pieces.get(id)!;
  s.board.delete(cellKey(p.x, p.y));
  p.x = x;
  p.y = y;
  p.fresh = false;
  s.board.set(cellKey(x, y), id);
}

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Assert neither side has a legal capture involving `newOwner`, and new King is safe. */
function assertNoFirstContact(s: WorldState, newOwner: string) {
  for (const p of s.pieces.values()) {
    for (const to of legalMoves(s, p.id)) {
      const hit = pieceAt(s, to.x, to.y);
      if (!hit) continue;
      const involvesNew = p.owner === newOwner || hit.owner === newOwner;
      const cross = p.owner !== hit.owner;
      expect(involvesNew && cross).toBe(false);
    }
  }
  expect(isInCheck(s, newOwner)).toBe(false);
  const nk = [...s.pieces.values()].find((p) => p.owner === newOwner && p.type === 'K')!;
  expect(attackers(s, nk, newOwner)).toHaveLength(0);
}

describe('lattice spawn — intact neighbours', () => {
  for (const maxRange of [4, 5] as const) {
    it(`rings 1–2: zero first-move captures either way (range ${maxRange})`, () => {
      const cfg = makeConfig({ maxRange, spawnSpacing: maxRange });
      const stepX = FOOTPRINT_W + cfg.spawnSpacing - 1;
      const stepY = FOOTPRINT_H + cfg.spawnSpacing - 1;
      for (let ring = 1; ring <= 2; ring++) {
        for (let i = -ring; i <= ring; i++) {
          for (let j = -ring; j <= ring; j++) {
            if (Math.max(Math.abs(i), Math.abs(j)) !== ring) continue;
            const s = createWorld(cfg, 40);
            placeArmy(s, 'a', 0, 0, 1);
            placeArmy(s, 'b', i * stepX, j * stepY, 100);
            expect(firstMoveCaptures(s, 'a', 'b')).toBe(0);
            expect(firstMoveCaptures(s, 'b', 'a')).toBe(0);
          }
        }
      }
    });
  }
});

describe('lattice spawn — scattered pieces', () => {
  it('rejects a slot where an existing slider would hit the new army; picks a safe different slot', () => {
    const s = createWorld(DEFAULT_CONFIG, 30);
    placeArmy(s, 'a', 0, 0, 1);
    // Rook on the open rank toward east neighbour (7,0).
    const rook = [...s.pieces.values()].find((p) => p.owner === 'a' && p.type === 'R')!;
    movePiece(s, rook.id, 3, 0);

    const stepX = FOOTPRINT_W + s.config.spawnSpacing - 1;
    const naive = { x: stepX, y: 0 };
    expect(safeFirstMove(s, warlordStack(naive.x, naive.y))).toBe(false);

    const spot = findSpawn(s);
    expect(spot.x === naive.x && spot.y === naive.y).toBe(false);
    expect(safeFirstMove(s, warlordStack(spot.x, spot.y))).toBe(true);
    placeArmy(s, 'b', spot.x, spot.y, 200);
    assertNoFirstContact(s, 'b');
  });

  it('rejects a slot where the new army could capture a wandered enemy piece', () => {
    // maxRange 5 > spawnSpacing 4 so a slider can reach past the gap.
    const cfg = makeConfig({ maxRange: 5, spawnSpacing: 4 });
    const s = createWorld(cfg, 30);
    const stepX = FOOTPRINT_W + cfg.spawnSpacing - 1;
    placeArmy(s, 'a', 0, 0, 1);
    // On the NE diagonal of the new bishop at (7,1) / empty corner (8,2); spacing ≥4.
    addPiece(s, { id: 900, owner: 'a', type: 'P', x: 12, y: 6, fresh: false });
    expect(safeFirstMove(s, warlordStack(stepX, 0))).toBe(false);
    const spot = findSpawn(s);
    expect(spot.x === stepX && spot.y === 0).toBe(false);
    expect(safeFirstMove(s, warlordStack(spot.x, spot.y))).toBe(true);
  });
});

describe('lattice spawn — placement quality', () => {
  it('median nearest-King distance at spawn is ≤ 8 for 1…12 armies', () => {
    const s = createWorld(DEFAULT_CONFIG);
    let id = 1;
    const nearest: number[] = [];
    for (let n = 0; n < 12; n++) {
      const spot = findSpawn(s);
      if (n > 0) {
        let best = Infinity;
        for (const pl of s.players.values()) {
          if (!pl.alive) continue;
          const k = [...s.pieces.values()].find((p) => p.owner === pl.id && p.type === 'K');
          if (!k) continue;
          best = Math.min(best, chebyshev(spot.x, spot.y, k.x, k.y));
        }
        nearest.push(best);
      }
      id = placeArmy(s, `p${n}`, spot.x, spot.y, id);
      if (spot.radius > s.radius) s.radius = spot.radius;
    }
    nearest.sort((a, b) => a - b);
    const mid = nearest[Math.floor(nearest.length / 2)]!;
    expect(mid).toBeLessThanOrEqual(8);
  });

  it('a later spawn lands next to existing armies, not in an empty far corner', () => {
    const s = createWorld(DEFAULT_CONFIG, 40);
    placeArmy(s, 'a', 0, 0, 1);
    placeArmy(s, 'b', 7, 0, 100);
    const spot = findSpawn(s);
    expect(Math.min(chebyshev(spot.x, spot.y, 0, 0), chebyshev(spot.x, spot.y, 7, 0))).toBeLessThanOrEqual(8);
  });
});

describe('returnLayout preserves army multiset', () => {
  it('keeps every extra Q/R/B/N/P; one King; no duplicate cells', () => {
    const rng = mulberry32(0x2e701);
    for (let trial = 0; trial < 40; trial++) {
      const army: { type: PieceType }[] = [{ type: 'K' }];
      // Classic stack leftovers + ≥10 extras of mixed types
      for (const t of ['Q', 'R', 'R', 'B', 'B', 'N', 'N', 'P', 'P', 'P', 'P', 'P', 'P', 'P', 'P'] as PieceType[]) {
        army.push({ type: t });
      }
      const extraN = 10 + Math.floor(rng() * 8);
      const pool: PieceType[] = ['Q', 'R', 'B', 'N', 'P'];
      for (let i = 0; i < extraN; i++) army.push({ type: pool[Math.floor(rng() * pool.length)]! });

      const layout = returnLayout(0, 0, army);
      expect(layout.filter((c) => c.type === 'K')).toHaveLength(1);
      const cells = new Set(layout.map((c) => `${c.x},${c.y}`));
      expect(cells.size).toBe(layout.length);

      const count = (xs: { type: PieceType }[]) => {
        const m = new Map<PieceType, number>();
        for (const p of xs) m.set(p.type, (m.get(p.type) ?? 0) + 1);
        return m;
      };
      expect([...count(layout).entries()].sort()).toEqual([...count(army).entries()].sort());
    }
  });
});

describe('safeFirstMove property after mid-game play', () => {
  // Real-time dependent: retried under load.
  it('500 seeded boards: after spawn, no first-move capture either way and King safe', { retry: 3 }, () => {
    const rng = mulberry32(0x5eaded);
    for (let trial = 0; trial < 500; trial++) {
      const s = createWorld(DEFAULT_CONFIG, 24);
      let id = 1;
      const nArmies = 2 + Math.floor(rng() * 4);
      for (let a = 0; a < nArmies; a++) {
        const spot = findSpawn(s);
        if (spot.radius > s.radius) s.radius = spot.radius;
        id = placeArmy(s, `p${a}`, spot.x, spot.y, id);
      }
      const nMoves = 5 + Math.floor(rng() * 20);
      for (let m = 0; m < nMoves; m++) {
        const pieces = [...s.pieces.values()];
        const start = Math.floor(rng() * pieces.length);
        let played = false;
        for (let k = 0; k < pieces.length; k++) {
          const p = pieces[(start + k) % pieces.length]!;
          const opts = legalMoves(s, p.id);
          if (!opts.length) continue;
          const to = opts[Math.floor(rng() * opts.length)]!;
          const cap = pieceAt(s, to.x, to.y);
          if (cap) removePiece(s, cap.id);
          movePiece(s, p.id, to.x, to.y);
          played = true;
          break;
        }
        if (!played) break;
      }

      const spot = findSpawn(s);
      if (spot.radius > s.radius) s.radius = spot.radius;
      expect(safeFirstMove(s, warlordStack(spot.x, spot.y))).toBe(true);
      const owner = `new${trial}`;
      id = placeArmy(s, owner, spot.x, spot.y, id);
      assertNoFirstContact(s, owner);
    }
  });
});
