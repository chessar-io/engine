// Copyright 2026 Andrius Jaškauskas
// SPDX-License-Identifier: Apache-2.0
import { inZone, pieceAt } from './board.js';
import type { Cell, Piece, WorldState } from './types.js';

type Dir = readonly [number, number];

export const ORTHO: readonly Dir[] = [[1, 0], [-1, 0], [0, 1], [0, -1]];
export const DIAG: readonly Dir[] = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
export const ALL_DIRS: readonly Dir[] = [...ORTHO, ...DIAG];
export const KNIGHT: readonly Dir[] = [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]];

/**
 * The enemy pawn `p` would capture by moving diagonally onto the empty cell `to` en passant, if any:
 * an army's pawn that just double-stepped (see `Player.enPassant`) standing beside `p`, with `to` the cell it skipped.
 */
export function enPassantVictim(s: WorldState, p: Piece, to: Cell): Piece | null {
  if (p.type !== 'P' || pieceAt(s, to.x, to.y)) return null;
  if (Math.abs(to.x - p.x) !== 1 || Math.abs(to.y - p.y) !== 1) return null;
  for (const [dx, dy] of ORTHO) {
    const v = pieceAt(s, p.x + dx, p.y + dy);
    if (!v || v.type !== 'P' || v.owner === p.owner) continue;
    const ep = s.players.get(v.owner)?.enPassant;
    if (!ep || ep.pieceId !== v.id || ep.cell.x !== to.x || ep.cell.y !== to.y) continue;
    // The skipped cell must be adjacent to the landing cell (the pawn really stepped through it).
    if (Math.abs(v.x - to.x) + Math.abs(v.y - to.y) === 1) return v;
  }
  return null;
}

/** Id of the piece a move of `p` onto `to` captures (the piece on `to`, or the en passant pawn); null if none. */
export function captureIdAt(s: WorldState, p: Piece, to: Cell): number | null {
  return pieceAt(s, to.x, to.y)?.id ?? enPassantVictim(s, p, to)?.id ?? null;
}

/** Moves ignoring self-check. Kings are never captured, so a King's cell is never a target. */
export function pseudoMoves(s: WorldState, p: Piece): Cell[] {
  const out: Cell[] = [];
  const look = (x: number, y: number): 'empty' | 'enemy' | null => {
    if (!inZone(s, x, y)) return null;
    const q = pieceAt(s, x, y);
    if (!q) return 'empty';
    return q.owner !== p.owner && q.type !== 'K' ? 'enemy' : null;
  };
  const push = (x: number, y: number) => out.push({ x, y });

  switch (p.type) {
    case 'K':
    case 'N':
      for (const [dx, dy] of p.type === 'K' ? ALL_DIRS : KNIGHT) if (look(p.x + dx, p.y + dy)) push(p.x + dx, p.y + dy);
      break;
    case 'P':
      for (const [dx, dy] of ORTHO) {
        if (look(p.x + dx, p.y + dy) !== 'empty') continue;
        push(p.x + dx, p.y + dy);
        if (p.fresh && look(p.x + 2 * dx, p.y + 2 * dy) === 'empty') push(p.x + 2 * dx, p.y + 2 * dy);
      }
      for (const [dx, dy] of DIAG) {
        const t = look(p.x + dx, p.y + dy);
        if (t === 'enemy' || (t === 'empty' && enPassantVictim(s, p, { x: p.x + dx, y: p.y + dy }))) push(p.x + dx, p.y + dy);
      }
      break;
    default:
      for (const [dx, dy] of p.type === 'Q' ? ALL_DIRS : p.type === 'R' ? ORTHO : DIAG) {
        for (let i = 1; i <= s.config.maxRange; i++) {
          const t = look(p.x + dx * i, p.y + dy * i);
          if (t) push(p.x + dx * i, p.y + dy * i);
          if (t !== 'empty') break;
        }
      }
  }
  return out;
}

/**
 * Pieces not owned by `defender` that attack `c` within `maxRange`.
 * Kings are attackable here (unlike pseudoMoves).
 */
export function attackers(s: WorldState, c: Cell, defender: string): Piece[] {
  const out: Piece[] = [];
  const range = s.config.maxRange;
  for (const [dx, dy] of KNIGHT) {
    const q = pieceAt(s, c.x + dx, c.y + dy);
    if (q && q.owner !== defender && q.type === 'N') out.push(q);
  }
  for (const [dx, dy] of ALL_DIRS) {
    const diag = dx !== 0 && dy !== 0;
    for (let i = 1; i <= range; i++) {
      const q = pieceAt(s, c.x + dx * i, c.y + dy * i);
      if (!q) continue;
      const hits =
        q.type === 'Q' || q.type === (diag ? 'B' : 'R') || (i === 1 && (q.type === 'K' || (diag && q.type === 'P')));
      if (hits && q.owner !== defender) out.push(q);
      break;
    }
  }
  return out;
}
