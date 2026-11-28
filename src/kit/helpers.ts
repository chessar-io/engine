// Copyright 2026 Andrius Jaškauskas
// SPDX-License-Identifier: Apache-2.0
import {
  PIECE_VALUE,
  addPiece,
  attackers,
  captureIdAt,
  cellKey,
  hasLegalMove,
  isInCheck,
  kingOf,
  legalMoves,
  legalPlacements,
  piecesOf,
  removePiece,
  type Cell,
  type Piece,
  type PieceType,
  type WorldState,
} from '../index.js';

/** Move helpers shared by the reference opponents and by bots written with the kit. */

export type MovePick = { pieceId: number; to: Cell; capture: number | null };

/** What a bot does with its turn. */
export type Action =
  | ({ kind: 'move' } & MovePick)
  | { kind: 'place'; type: PieceType; to: Cell };

export const VALUE: Record<PieceType, number> = PIECE_VALUE;

/** Only consider enemy Kings within this Chebyshev distance of our King. */
export const KING_HORIZON = 16;
/** Sentinel "defender" so `attackers` returns every side (for friendly-defence checks). */
export const ANY = '\0';

export const chebyshev = (a: Cell, b: Cell) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));

/** Every legal move of an army. */
export function allMoves(s: WorldState, playerId: string): MovePick[] {
  const out: MovePick[] = [];
  for (const p of piecesOf(s, playerId)) {
    for (const to of legalMoves(s, p.id)) {
      out.push({ pieceId: p.id, to, capture: captureIdAt(s, p, to) });
    }
  }
  return out;
}

/** Make/unmake a move on the state (no clone) while `fn` looks at the result. */
export function withMove<T>(s: WorldState, m: MovePick, fn: () => T): T {
  const p = s.pieces.get(m.pieceId)!;
  const ox = p.x;
  const oy = p.y;
  const fromKey = cellKey(ox, oy);
  const toKey = cellKey(m.to.x, m.to.y);
  let captured: Piece | undefined;
  if (m.capture !== null) {
    captured = s.pieces.get(m.capture);
    if (captured) removePiece(s, captured.id);
  }
  s.board.delete(fromKey);
  p.x = m.to.x;
  p.y = m.to.y;
  s.board.set(toKey, p.id);
  try {
    return fn();
  } finally {
    s.board.delete(toKey);
    p.x = ox;
    p.y = oy;
    s.board.set(fromKey, p.id);
    if (captured) addPiece(s, captured);
  }
}

export function deliversMateNear(s: WorldState, playerId: string, m: MovePick, kings: Piece[]): boolean {
  return withMove(s, m, () => {
    for (const k of kings) {
      if (isInCheck(s, k.owner) && !hasLegalMove(s, k.owner)) return true;
    }
    return false;
  });
}

export function deliversCheck(s: WorldState, playerId: string, m: MovePick, kings: Piece[]): boolean {
  return withMove(s, m, () => {
    for (const k of kings) {
      if (isInCheck(s, k.owner)) return true;
    }
    return false;
  });
}

/** Enemy Kings within KING_HORIZON of our King (scale bound). */
export function nearbyEnemyKings(s: WorldState, me: string, myK: Piece): Piece[] {
  const out: Piece[] = [];
  for (const pl of s.players.values()) {
    if (pl.id === me || !pl.alive) continue;
    const k = kingOf(s, pl.id);
    if (k && chebyshev(k, myK) <= KING_HORIZON) out.push(k);
  }
  return out;
}

export function nearestKing(from: Cell, kings: Piece[]): Piece | null {
  let best: Piece | null = null;
  let bestD = Infinity;
  for (const k of kings) {
    const d = chebyshev(from, k);
    if (d < bestD) {
      bestD = d;
      best = k;
    }
  }
  return best;
}

/** Expected loss: the worst piece of mine an enemy can win next (undefended, or attacked by a cheaper piece). */
export function exposure(s: WorldState, me: string, mine: Piece[]): number {
  let worst = 0;
  for (const p of mine) {
    if (p.type === 'K') continue;
    // Skip pieces no longer on the board (should not happen for own list).
    if (s.pieces.get(p.id) !== p) continue;
    const atk = attackers(s, p, me);
    if (!atk.length) continue;
    const cheapest = Math.min(...atk.map((a) => (a.type === 'K' ? 100 : VALUE[a.type])));
    const defended = attackers(s, p, ANY).some((q) => q.owner === me && q.id !== p.id);
    const loss = defended ? Math.max(0, VALUE[p.type] - cheapest) : VALUE[p.type];
    worst = Math.max(worst, loss);
  }
  return worst;
}

/** Pressure on a King: attacked cells in its 3×3 (centre ×4). */
export function pressure(s: WorldState, by: string, king: Piece): number {
  let n = 0;
  for (let dx = -1; dx <= 1; dx++) {
    for (let dy = -1; dy <= 1; dy++) {
      const c = { x: king.x + dx, y: king.y + dy };
      if (attackers(s, c, king.owner).some((a) => a.owner === by)) n += dx || dy ? 1 : 4;
    }
  }
  return n;
}

/**
 * Greedy place: the most valuable type it may place now (a capture-recruit, or a piece of an open mate raid, where
 * the Queen goes first because the pool is first come, first served), on the legal cell nearest an enemy King.
 */
export function pickPlaceGreedy(s: WorldState, playerId: string): Action | null {
  const myK = kingOf(s, playerId);
  const kings = myK ? nearbyEnemyKings(s, playerId, myK) : [];
  const target = myK ? nearestKing(myK, kings) : null;
  let best: { type: PieceType; to: Cell; v: number; d: number } | null = null;
  for (const { type, to } of legalPlacements(s, playerId)) {
    const v = VALUE[type];
    const d = target ? chebyshev(to, target) : 0;
    if (!best || v > best.v || (v === best.v && d < best.d)) best = { type, to, v, d };
  }
  return best ? { kind: 'place', type: best.type, to: best.to } : null;
}
