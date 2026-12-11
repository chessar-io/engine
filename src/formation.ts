// Copyright 2026 Andrius Jaškauskas
// SPDX-License-Identifier: Apache-2.0
import { kingOf, materialOf, pieceAt, withGhosts } from "./board.js";
import { KingGrid, type AliveKing } from "./king-grid.js";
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

/** The stack's cells as offsets from the King's cell, read from the rows once. */
const STACK_OFFSETS: { type: PieceType; dx: number; dy: number }[] =
  WARLORD_STACK.flatMap((row, r) =>
    [...row].flatMap((ch, c) =>
      ch === "." ? [] : [{ type: ch as PieceType, dx: c - 2, dy: 2 - r }],
    ),
  );

export function warlordStack(cx: number, cy: number): LayoutCell[] {
  return STACK_OFFSETS.map((o) => ({ type: o.type, x: cx + o.dx, y: cy + o.dy }));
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
  let nextId = -1;
  const added: Piece[] = cells.map((c) => ({
    id: nextId--,
    owner: SPAWN_OWNER,
    type: c.type,
    x: c.x,
    y: c.y,
    fresh: c.type === "P",
  }));
  return withGhosts(s, added, () => {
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
  });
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


/** The King of every alive army, through the index of pieces per army: a pass over the players, not the pieces. */
function aliveKings(s: WorldState): AliveKing[] {
  const out: AliveKing[] = [];
  for (const pl of s.players.values()) {
    if (!pl.alive) continue;
    const k = kingOf(s, pl.id);
    if (k) out.push({ x: k.x, y: k.y, owner: pl.id });
  }
  return out;
}

/** A layout as offsets from its centre, with the box around them: tested at a slot without building its cells. */
type Shape = {
  cells: { dx: number; dy: number }[];
  x0: number;
  x1: number;
  y0: number;
  y1: number;
};

/**
 * The shape `cellsAt` places, or null when it does not place one shape wherever it is asked (then every slot
 * asks `cellsAt`, as before). Both layouts of the game, the Warlord Stack and the Return Layout, are one shape.
 */
function shapeOf(
  cellsAt: (cx: number, cy: number) => LayoutCell[],
  stepX: number,
  stepY: number,
): Shape | null {
  const base = cellsAt(0, 0);
  const moved = cellsAt(3 * stepX, -2 * stepY);
  if (!base.length || moved.length !== base.length) return null;
  const shape: Shape = { cells: [], x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity };
  for (let n = 0; n < base.length; n++) {
    const a = base[n]!;
    const b = moved[n]!;
    if (a.type !== b.type || b.x - a.x !== 3 * stepX || b.y - a.y !== -2 * stepY) return null;
    shape.cells.push({ dx: a.x, dy: a.y });
    shape.x0 = Math.min(shape.x0, a.x);
    shape.x1 = Math.max(shape.x1, a.x);
    shape.y0 = Math.min(shape.y0, a.y);
    shape.y1 = Math.max(shape.y1, a.y);
  }
  return shape;
}

/** `cellsInZone` for the shape at (x, y). */
function shapeInZone(shape: Shape, x: number, y: number, radius: number): boolean {
  return x + shape.x0 >= -radius && x + shape.x1 <= radius && y + shape.y0 >= -radius && y + shape.y1 <= radius;
}

/** `clearForCells` for the shape at (x, y): no cell taken, and no piece closer than the spawn spacing to any cell. */
function shapeClear(s: WorldState, shape: Shape, x: number, y: number): boolean {
  for (const c of shape.cells) if (pieceAt(s, x + c.dx, y + c.dy)) return false;
  const gap = s.config.spawnSpacing;
  const m = gap - 1;
  for (let px = x + shape.x0 - m; px <= x + shape.x1 + m; px++) {
    for (let py = y + shape.y0 - m; py <= y + shape.y1 + m; py++) {
      if (!pieceAt(s, px, py)) continue;
      for (const c of shape.cells) {
        if (Math.max(Math.abs(px - x - c.dx), Math.abs(py - y - c.dy)) < gap) return false;
      }
    }
  }
  return true;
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
 * Picks an army center on the spawn lattice. Prefer a neighbour of similar army
 * material, then most occupied neighbours, then nearest to the alive-King centroid.
 * Grows the zone by one lattice step when full.
 * Used for spawn, respawn and hibernate return (`cellsAt` = Return Layout when returning).
 *
 * `cellsAt` is asked for the layout at a centre. When it places one shape wherever it is asked (both layouts of the
 * game do), a slot is tested on the board alone and its cells are built only for a slot that would win; any other
 * `cellsAt` is asked for every slot. The pick is the same either way.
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
  const grid = new KingGrid(kings, grow);
  // A slot "belongs" to a King that still sits near its lattice centre (half a pitch).
  const reach = Math.floor(Math.min(stepX, stepY) / 2);
  // An army's material is counted when a free slot asks for it, once.
  const materials = new Map<string, number>();
  const material = (owner: string) => {
    let m = materials.get(owner);
    if (m === undefined) materials.set(owner, (m = materialOf(s, owner)));
    return m;
  };
  const shape = shapeOf(cellsAt, stepX, stepY);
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
        // Most slots are taken: a taken one is turned down on the board alone, its cells never built.
        let cells: LayoutCell[] | null = null;
        if (shape) {
          if (!shapeInZone(shape, x, y, radius)) continue;
          if (!shapeClear(s, shape, x, y)) continue;
        } else {
          cells = cellsAt(x, y);
          if (!cellsInZone(cells, radius)) continue;
          if (!clearForCells(s, cells)) continue;
        }
        const peer = kings.length
          ? grid.nearestPeer(material, { x, y }, myMaterial)
          : 0;
        // How many of the eight neighbour slots hold an army.
        let score = 0;
        for (let di = -1; di <= 1; di++) {
          for (let dj = -1; dj <= 1; dj++) {
            if ((di || dj) && grid.near((i + di) * stepX, (j + dj) * stepY, reach)) score++;
          }
        }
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
          // The costly test last, and only for a cell that would win: a cell that cannot win need not be safe.
          if (!safeFirstMove(s, cells ?? cellsAt(x, y))) continue;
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
