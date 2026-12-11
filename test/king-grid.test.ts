import { describe, expect, it } from 'vitest';
import { KingGrid, nearestPeer, type AliveKing } from '../src/king-grid.js';

/** A seeded generator: the same boards on every run. */
function seeded(seed: number) {
  let s = seed >>> 0;
  return (n: number) => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return (s >>> 8) % n;
  };
}

const of = (scores: Map<string, number>) => (owner: string) => scores.get(owner) ?? 0;

function board(rnd: (n: number) => number, count: number, span: number) {
  const kings: AliveKing[] = [];
  const scores = new Map<string, number>();
  for (let i = 0; i < count; i++) {
    kings.push({ owner: `p${i}`, x: rnd(2 * span + 1) - span, y: rnd(2 * span + 1) - span });
    // Few distinct materials, on both sides of a fresh army's 39: ties in distance and in closeness happen.
    scores.set(`p${i}`, 30 + 3 * rnd(7));
  }
  return { kings, scores };
}

describe('KingGrid', () => {
  it('names the same closeness in material as one pass over every King, for every slot of crowded and empty boards', () => {
    const rnd = seeded(20261211);
    let asked = 0;
    for (const [count, span, side] of [[400, 60, 7], [40, 200, 7], [3, 300, 9], [1, 5, 7], [900, 40, 5]] as const) {
      const { kings, scores } = board(rnd, count, span);
      const grid = new KingGrid(kings, side);
      for (let x = -span - 20; x <= span + 20; x += 7) {
        for (let y = -span - 20; y <= span + 20; y += 5) {
          expect(grid.nearestPeer(of(scores), { x, y }, 39), `${count} kings at ${x},${y}`).toBe(nearestPeer(kings, of(scores), { x, y }, 39));
          asked++;
        }
      }
    }
    expect(asked).toBeGreaterThan(5_000);
  });

  it('among equally near armies the one closest in material counts, whichever bucket it stands in', () => {
    const kings: AliveKing[] = [
      { owner: 'far', x: 100, y: 100 },
      { owner: 'west', x: -6, y: 0 },
      { owner: 'east', x: 6, y: 0 },
    ];
    const scores = new Map([['far', 39], ['west', 20], ['east', 36]]);
    // Both neighbours are 6 away, in different buckets: the east one is 3 from a fresh army, the west one 19.
    expect(new KingGrid(kings, 7).nearestPeer(of(scores), { x: 0, y: 0 }, 39)).toBe(3);
    expect(nearestPeer(kings, of(scores), { x: 0, y: 0 }, 39)).toBe(3);
  });

  it('answers "is a King near" like a pass over every King, across bucket edges and below zero', () => {
    const rnd = seeded(7);
    const { kings } = board(rnd, 300, 80);
    const grid = new KingGrid(kings, 7);
    let near = 0;
    for (let x = -90; x <= 90; x += 3) {
      for (let y = -90; y <= 90; y += 4) {
        const truth = kings.some((k) => Math.max(Math.abs(k.x - x), Math.abs(k.y - y)) <= 3);
        expect(grid.near(x, y, 3), `${x},${y}`).toBe(truth);
        if (truth) near++;
      }
    }
    expect(near).toBeGreaterThan(100);
  });

  it('no King: nothing is near, and no army to be close to', () => {
    const grid = new KingGrid([], 7);
    expect(grid.near(0, 0, 3)).toBe(false);
    expect(grid.nearestPeer(() => 0, { x: 0, y: 0 }, 39)).toBe(Infinity);
  });
});
