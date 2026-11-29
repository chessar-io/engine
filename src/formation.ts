// Copyright 2026 Andrius Jaškauskas
// SPDX-License-Identifier: Apache-2.0
import { addPiece, materialScores, pieceAt, removePiece } from "./board.js";
import { attackers, pseudoMoves } from "./moves.js";
import {
  FOOTPRINT_H,
  FOOTPRINT_W,
  PIECE_VALUE,
  type Cell,
  type Piece,
  type PieceType,
  type WorldState,
} from "./types.js";

/**
 * The Warlord Stack, north row first. The King's cell is the army center.
 * Knights on the open core flanks (can jump out); rooks tucked in the pawn shell.
 */
export const WARLORD_STACK = [".PP.", "PRBP", "NQKN", "PBRP", ".PP."];

export type LayoutCell = { type: PieceType; x: number; y: number };

export function warlordStack(cx: number, cy: number): LayoutCell[] {
  return WARLORD_STACK.flatMap((row, r) =>
    [...row].flatMap((ch, c) =>
      ch === "."
        ? []
        : [{ type: ch as PieceType, x: cx + c - 2, y: cy + 2 - r }],
    ),
  );
}

/** Fresh Warlord Stack material — derived from `warlordStack`, not a magic 39. */
export const FRESH_ARMY_MATERIAL = warlordStack(0, 0).reduce(
  (n, c) => n + PIECE_VALUE[c.type],
  0,
);

/**
 * Warlord Stack slots with holes for missing pieces; leftover pieces of any type
 * go on rings around the stack (order Q, R, B, N, P), clockwise from east of King.
 */
export function returnLayout(
  cx: number,
  cy: number,
  army: { type: PieceType }[],
): LayoutCell[] {
  const slots = warlordStack(cx, cy);
  const pool = new Map<PieceType, number>();
  for (const p of army) pool.set(p.type, (pool.get(p.type) ?? 0) + 1);

  const out: LayoutCell[] = [];
  const reserved = new Set(slots.map((s) => `${s.x},${s.y}`));

  for (const slot of slots) {
    const n = pool.get(slot.type) ?? 0;
    if (n <= 0) continue;
    pool.set(slot.type, n - 1);
    out.push({ type: slot.type, x: slot.x, y: slot.y });
  }

  // Deterministic extras: Q → R → B → N → P (preserves recruits/rewards on return).
  const EXTRA_ORDER: PieceType[] = ["Q", "R", "B", "N", "P"];
  const extras: PieceType[] = [];
  for (const t of EXTRA_ORDER) {
    let n = pool.get(t) ?? 0;
    while (n-- > 0) extras.push(t);
  }
  let ei = 0;
  for (let ring = 1; ei < extras.length; ring++) {
    for (const [dx, dy] of chebyshevRingClockwiseFromEast(ring)) {
      if (ei >= extras.length) break;
      const x = cx + dx;
      const y = cy + dy;
      if (reserved.has(`${x},${y}`)) continue;
      out.push({ type: extras[ei++]!, x, y });
      reserved.add(`${x},${y}`);
    }
  }
  return out;
}

const chebyshev = (a: Cell, b: Cell) =>
  Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));

/** Temp owner for virtual placement — must not collide with real player ids. */
const SPAWN_OWNER = "\0spawn";

/**
 * Exact no-first-capture check either way, plus new King not attacked.
 * Places `cells` virtually (pawns `fresh`), tests, restores the board exactly.
 * Only inspects pieces within `maxRange + 2` of the footprint (perf).
 */
export function safeFirstMove(s: WorldState, cells: LayoutCell[]): boolean {
  if (!cells.length) return true;
  const margin = s.config.maxRange + 2;
  const added: Piece[] = [];
  let nextId = -1;
  for (const c of cells) {
    const p: Piece = {
      id: nextId--,
      owner: SPAWN_OWNER,
      type: c.type,
      x: c.x,
      y: c.y,
      fresh: c.type === "P",
    };
    addPiece(s, p);
    added.push(p);
  }
  try {
    const newIds = new Set(added.map((p) => p.id));

    for (const p of added) {
      for (const to of pseudoMoves(s, p)) {
        const hit = pieceAt(s, to.x, to.y);
        if (hit && !newIds.has(hit.id)) return false;
      }
    }

    for (const p of piecesNear(s, cells, margin)) {
      if (newIds.has(p.id)) continue;
      for (const to of pseudoMoves(s, p)) {
        const hit = pieceAt(s, to.x, to.y);
        if (hit && newIds.has(hit.id)) return false;
      }
    }

    const nk = added.find((p) => p.type === "K");
    if (nk && attackers(s, nk, SPAWN_OWNER).length > 0) return false;
    return true;
  } finally {
    for (const p of added) removePiece(s, p.id);
  }
}

function cellsInZone(cells: Cell[], radius: number): boolean {
  return cells.every((c) => Math.abs(c.x) <= radius && Math.abs(c.y) <= radius);
}

function clearForCells(s: WorldState, cells: Cell[]): boolean {
  for (const c of cells) if (pieceAt(s, c.x, c.y)) return false;
  const gap = s.config.spawnSpacing;
  for (const p of piecesNear(s, cells, gap - 1)) {
    for (const c of cells) {
      if (chebyshev(p, c) < gap) return false;
    }
  }
  return true;
}

/** Pieces within Chebyshev `margin` of the cells' bounding box — board-index lookups, not a full scan. */
function piecesNear(s: WorldState, cells: Cell[], margin: number): Piece[] {
  let x0 = Infinity,
    x1 = -Infinity,
    y0 = Infinity,
    y1 = -Infinity;
  for (const c of cells) {
    x0 = Math.min(x0, c.x);
    x1 = Math.max(x1, c.x);
    y0 = Math.min(y0, c.y);
    y1 = Math.max(y1, c.y);
  }
  const out: Piece[] = [];
  for (let x = x0 - margin; x <= x1 + margin; x++) {
    for (let y = y0 - margin; y <= y1 + margin; y++) {
      const p = pieceAt(s, x, y);
      if (p) out.push(p);
    }
  }
  return out;
}

/** Slot "belongs" to a King that still sits near its lattice centre (half-pitch). */
function slotOccupied(
  kings: Cell[],
  cx: number,
  cy: number,
  stepX: number,
  stepY: number,
): boolean {
  const reach = Math.floor(Math.min(stepX, stepY) / 2);
  return kings.some((k) => chebyshev(k, { x: cx, y: cy }) <= reach);
}

function neighborOccupancy(
  kings: Cell[],
  i: number,
  j: number,
  stepX: number,
  stepY: number,
): number {
  let n = 0;
  for (let di = -1; di <= 1; di++) {
    for (let dj = -1; dj <= 1; dj++) {
      if (di === 0 && dj === 0) continue;
      if (slotOccupied(kings, (i + di) * stepX, (j + dj) * stepY, stepX, stepY))
        n++;
    }
  }
  return n;
}

type AliveKing = Cell & { owner: string };

/** Alive Kings in one pass over the pieces (kingOf per player would be O(players × pieces)). */
function aliveKings(s: WorldState): AliveKing[] {
  const out: AliveKing[] = [];
  for (const p of s.pieces.values()) {
    if (p.type === "K" && s.players.get(p.owner)?.alive)
      out.push({ x: p.x, y: p.y, owner: p.owner });
  }
  return out;
}

function centroid(kings: Cell[]): Cell {
  if (!kings.length) return { x: 0, y: 0 };
  let sx = 0;
  let sy = 0;
  for (const k of kings) {
    sx += k.x;
    sy += k.y;
  }
  return { x: sx / kings.length, y: sy / kings.length };
}

/**
 * Material of the nearest alive army to a slot (Chebyshev King→slot).
 * Distance ties → smaller |material − myMaterial| (slot ranking then uses occupancy/centre).
 */
function nearestArmyMaterial(
  kings: AliveKing[],
  scores: Map<string, number>,
  slot: Cell,
  myMaterial: number,
): number {
  let bestDist = Infinity;
  let bestMat = 0;
  let bestPeer = Infinity;
  for (const k of kings) {
    const d = chebyshev(k, slot);
    const mat = scores.get(k.owner) ?? 0;
    const peer = Math.abs(mat - myMaterial);
    if (d < bestDist || (d === bestDist && peer < bestPeer)) {
      bestDist = d;
      bestMat = mat;
      bestPeer = peer;
    }
  }
  return bestMat;
}

/**
 * Picks an army center on the spawn lattice. Prefer a neighbour of similar army
 * material, then most occupied neighbours, then nearest to the alive-King centroid.
 * Grows the zone by one lattice step when full.
 * Used for spawn, respawn and hibernate return (`cellsAt` = Return Layout when returning).
 */
export function findSpawn(
  s: WorldState,
  cellsAt: (cx: number, cy: number) => LayoutCell[] = (cx, cy) =>
    warlordStack(cx, cy),
  myMaterial: number = FRESH_ARMY_MATERIAL,
): { x: number; y: number; radius: number } {
  const stepX = FOOTPRINT_W + s.config.spawnSpacing - 1;
  const stepY = FOOTPRINT_H + s.config.spawnSpacing - 1;
  const grow = Math.max(stepX, stepY);

  const kings = aliveKings(s);
  const centre = centroid(kings);
  const scores = materialScores(s);
  for (let radius = s.radius; ; radius += grow) {
    let best: {
      x: number;
      y: number;
      peer: number;
      score: number;
      dist: number;
    } | null = null;

    // Outward rings of lattice indices; first ring with a valid slot still competes by score
    // across the whole zone so "next to armies" wins over a lone origin slot when both fit.
    const iMax = Math.ceil(radius / stepX) + 1;
    const jMax = Math.ceil(radius / stepY) + 1;
    for (let i = -iMax; i <= iMax; i++) {
      for (let j = -jMax; j <= jMax; j++) {
        const x = i * stepX;
        const y = j * stepY;
        const cells = cellsAt(x, y);
        if (!cellsInZone(cells, radius)) continue;
        if (!clearForCells(s, cells)) continue;
        if (!safeFirstMove(s, cells)) continue;
        const peer = kings.length
          ? Math.abs(
              nearestArmyMaterial(kings, scores, { x, y }, myMaterial) -
                myMaterial,
            )
          : 0;
        const score = neighborOccupancy(kings, i, j, stepX, stepY);
        const dist = Math.max(Math.abs(x - centre.x), Math.abs(y - centre.y));
        if (
          !best ||
          peer < best.peer ||
          (peer === best.peer && score > best.score) ||
          (peer === best.peer && score === best.score && dist < best.dist) ||
          (peer === best.peer &&
            score === best.score &&
            dist === best.dist &&
            (x < best.x || (x === best.x && y < best.y)))
        ) {
          best = { x, y, peer, score, dist };
        }
      }
    }
    if (best) return { x: best.x, y: best.y, radius };
  }
}

/** Chebyshev ring r, starting east (r,0), clockwise (south → west → north → east). */
function chebyshevRingClockwiseFromEast(r: number): [number, number][] {
  const out: [number, number][] = [[r, 0]];
  for (let y = -1; y >= -r; y--) out.push([r, y]);
  for (let x = r - 1; x >= -r; x--) out.push([x, -r]);
  for (let y = -r + 1; y <= r; y++) out.push([-r, y]);
  for (let x = -r + 1; x <= r; x++) out.push([x, r]);
  for (let y = r - 1; y >= 1; y--) out.push([r, y]);
  return out;
}
