import { describe, expect, it } from 'vitest';
import {
  FOOTPRINT_H,
  FOOTPRINT_W,
  addPiece,
  createWorld,
  findSpawn,
  kingOf,
  makeConfig,
  newPlayer,
  pieceAt,
  piecesOf,
  removePiece,
  returnLayout,
  warlordStack,
  type LayoutCell,
  type WorldState,
} from '../src/index.js';

/** A seeded generator: the same history on every run. */
function seeded(seed: number) {
  let s = seed >>> 0;
  return (n: number) => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return (s >>> 8) % n;
  };
}

/**
 * The same layout, with its cells in another order at one centre: `findSpawn` then cannot take it for one shape
 * moved around and asks for the cells of every slot, the way it always did. The pick must not depend on which way it went.
 */
function slotBySlot(cellsAt: (cx: number, cy: number) => LayoutCell[], s: WorldState) {
  const stepX = FOOTPRINT_W + s.config.spawnSpacing - 1;
  const stepY = FOOTPRINT_H + s.config.spawnSpacing - 1;
  return (cx: number, cy: number) => (cx === 3 * stepX && cy === -2 * stepY ? [...cellsAt(cx, cy)].reverse() : cellsAt(cx, cy));
}

describe('findSpawn: a slot is tested on the board alone, and the pick is the one of the slot by slot search', () => {
  it('over a long history of joins, falls and walking Kings, for a fresh army and for returning ones', () => {
    const rnd = seeded(20261211);
    const s = createWorld(makeConfig(), 8);
    let nextPiece = 1;
    let nextPlayer = 1;
    const alive: string[] = [];
    let compared = 0;
    const same = (cellsAt?: (cx: number, cy: number) => LayoutCell[], material?: number) => {
      const fast = findSpawn(s, cellsAt, material);
      expect(fast).toEqual(findSpawn(s, slotBySlot(cellsAt ?? warlordStack, s), material));
      compared++;
      return fast;
    };
    for (let step = 0; step < 420; step++) {
      const what = rnd(100);
      if (what < 60 || alive.length < 3) {
        const spot = same();
        s.radius = spot.radius;
        const id = `p${nextPlayer++}`;
        s.players.set(id, newPlayer(id, id, '#888888'));
        for (const c of warlordStack(spot.x, spot.y)) addPiece(s, { id: nextPiece++, owner: id, type: c.type, x: c.x, y: c.y, fresh: true });
        alive.push(id);
      } else if (what < 74) {
        const id = alive.splice(rnd(alive.length), 1)[0]!;
        for (const p of piecesOf(s, id)) removePiece(s, p.id);
        s.players.get(id)!.alive = false;
      } else if (what < 88) {
        // A King walks off its slot centre and the army loses a piece: slots half taken, materials apart.
        const id = alive[rnd(alive.length)]!;
        const k = kingOf(s, id);
        const dx = rnd(3) - 1;
        const dy = rnd(3) - 1;
        if (k && (dx || dy) && !pieceAt(s, k.x + dx, k.y + dy)) {
          removePiece(s, k.id);
          addPiece(s, { ...k, x: k.x + dx, y: k.y + dy });
        }
        const own = piecesOf(s, id).filter((p) => p.type !== 'K');
        if (own.length && rnd(2)) removePiece(s, own[rnd(own.length)]!.id);
      } else {
        // A returning army: fewer or more pieces than the stack, and its own material.
        const army = [{ type: 'K' as const }, { type: 'Q' as const }, ...Array.from({ length: rnd(22) }, () => ({ type: 'P' as const }))];
        same((cx, cy) => returnLayout(cx, cy, army), 9 + (army.length - 2));
      }
    }
    expect(compared).toBeGreaterThan(250);
    expect(alive.length).toBeGreaterThan(100);
  });

  it('a layout that is not one shape moved around is still searched, slot by slot', () => {
    const s = createWorld(makeConfig(), 30);
    // Wider on the east side of the board only: no single shape.
    const lopsided = (cx: number, cy: number): LayoutCell[] => [...warlordStack(cx, cy), ...(cx > 0 ? [{ type: 'P' as const, x: cx + 2, y: cy }] : [])];
    const spot = findSpawn(s, lopsided);
    expect(Math.abs(spot.x)).toBeLessThanOrEqual(30);
    expect(spot).toEqual(findSpawn(s, slotBySlot(lopsided, s)));
  });
});
