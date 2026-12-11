// Copyright 2026 Andrius Jaškauskas
// SPDX-License-Identifier: Apache-2.0
import type { Cell } from "./types.js";

/** An alive army's King: where it stands and whose it is. */
export type AliveKing = Cell & { owner: string };

const chebyshev = (a: Cell, b: Cell) =>
  Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));

/**
 * How far the nearest alive army's material is from `myMaterial` (Chebyshev King→slot; among equally near
 * armies the one closest in material counts). One pass over the Kings: the reference for `KingGrid.nearestPeer`.
 */
export function nearestPeer(
  kings: readonly AliveKing[],
  material: (owner: string) => number,
  slot: Cell,
  myMaterial: number,
): number {
  let bestDist = Infinity;
  let bestPeer = Infinity;
  for (const k of kings) {
    const d = chebyshev(k, slot);
    if (d > bestDist) continue;
    const peer = Math.abs(material(k.owner) - myMaterial);
    if (d < bestDist || peer < bestPeer) {
      bestDist = d;
      bestPeer = peer;
    }
  }
  return bestPeer;
}

/**
 * The alive Kings on a square grid of buckets, for the two questions `findSpawn` asks of every free slot: is a
 * King near this point, and how close in material is the nearest army. A pass over every King per slot made a
 * spawn cost slots × armies; with the grid a slot looks at the few buckets around it.
 */
export class KingGrid {
  private readonly buckets = new Map<number, AliveKing[]>();
  private i0 = Infinity;
  private i1 = -Infinity;
  private j0 = Infinity;
  private j1 = -Infinity;

  constructor(
    private readonly kings: readonly AliveKing[],
    /** Side of a bucket in cells. */
    private readonly side: number,
  ) {
    for (const k of kings) {
      const i = Math.floor(k.x / side);
      const j = Math.floor(k.y / side);
      const key = KingGrid.key(i, j);
      const bucket = this.buckets.get(key);
      if (bucket) bucket.push(k);
      else this.buckets.set(key, [k]);
      this.i0 = Math.min(this.i0, i);
      this.i1 = Math.max(this.i1, i);
      this.j0 = Math.min(this.j0, j);
      this.j1 = Math.max(this.j1, j);
    }
  }

  private static key(i: number, j: number): number {
    return (i + 32768) * 65536 + (j + 32768);
  }

  /** True when a King stands within Chebyshev `reach` of (x, y). */
  near(x: number, y: number, reach: number): boolean {
    const at = { x, y };
    const i1 = Math.floor((x + reach) / this.side);
    const j1 = Math.floor((y + reach) / this.side);
    for (let i = Math.floor((x - reach) / this.side); i <= i1; i++) {
      for (let j = Math.floor((y - reach) / this.side); j <= j1; j++) {
        const bucket = this.buckets.get(KingGrid.key(i, j));
        if (bucket?.some((k) => chebyshev(k, at) <= reach)) return true;
      }
    }
    return false;
  }

  /** The same answer as `nearestPeer` over all Kings (Infinity with none). */
  nearestPeer(material: (owner: string) => number, slot: Cell, myMaterial: number): number {
    if (!this.kings.length) return Infinity;
    const qi = Math.floor(slot.x / this.side);
    const qj = Math.floor(slot.y / this.side);
    // No ring beyond this one holds a bucket.
    const last = Math.max(qi - this.i0, this.i1 - qi, qj - this.j0, this.j1 - qj, 0);
    let bestDist = Infinity;
    let bestPeer = Infinity;
    let looked = 0;
    const look = (i: number, j: number) => {
      looked++;
      const bucket = this.buckets.get(KingGrid.key(i, j));
      if (!bucket) return;
      for (const k of bucket) {
        const d = chebyshev(k, slot);
        // The material of an army is asked only when it can count: of the nearest ones.
        if (d > bestDist) continue;
        const peer = Math.abs(material(k.owner) - myMaterial);
        if (d < bestDist || peer < bestPeer) {
          bestDist = d;
          bestPeer = peer;
        }
      }
    };
    for (let r = 0; r <= last; r++) {
      if (r === 0) look(qi, qj);
      else {
        for (let i = qi - r; i <= qi + r; i++) {
          look(i, qj - r);
          look(i, qj + r);
        }
        for (let j = qj - r + 1; j <= qj + r - 1; j++) {
          look(qi - r, j);
          look(qi + r, j);
        }
      }
      // A King in a ring not looked at yet is more than r buckets away: farther than the best, it cannot even tie.
      if (bestDist <= r * this.side) return bestPeer;
      // Few Kings on a wide board: rings of empty buckets cost more than the Kings themselves.
      if (looked > this.kings.length) return nearestPeer(this.kings, material, slot, myMaterial);
    }
    return bestPeer;
  }
}
