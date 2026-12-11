// Copyright 2026 Andrius Jaškauskas
// SPDX-License-Identifier: Apache-2.0
import { cellKey, inZone, kingOf, kingsByOwner, ownPieces, pieceAt, piecesOf, withGhost } from './board.js';
import { applyEvent, type GameEvent } from './events.js';
import { attackers, captureIdAt, enPassantVictim, pseudoMoves } from './moves.js';
import {
  PIECE_VALUE,
  PLACEABLE_TYPES,
  type Cell,
  type Piece,
  type PieceType,
  type Raid,
  type WorldState,
} from './types.js';

export type MoveRejection =
  | 'not_joined'
  | 'dead'
  | 'cooldown'
  | 'not_your_piece'
  | 'collision'
  | 'illegal_move'
  | 'in_check'
  | 'self_check'
  | 'hibernating'
  | 'hibernate_locked'
  | 'not_ready'
  | 'no_pending_place'
  | 'pool_empty'
  | 'bad_type'
  | 'not_adjacent'
  | 'occupied'
  | 'out_of_zone'
  | 'no_earned_exit'
  | 'mate_pending';

export function isInCheck(s: WorldState, owner: string): boolean {
  const k = kingOf(s, owner);
  return !!k && attackers(s, k, owner).length > 0;
}

export type CheckLine = { attacker: Piece; cells: Cell[] };

/**
 * Every piece giving check, plus the empty ray cells strictly between it and the King
 * (sliders only — knight / adjacent pawn or King → `cells: []`).
 */
export function checkLines(s: WorldState, playerId: string): CheckLine[] {
  const k = kingOf(s, playerId);
  if (!k) return [];
  return attackers(s, k, playerId).map((attacker) => ({
    attacker,
    cells: cellsBetween(k, attacker),
  }));
}

/** Empty cells on a rook/bishop/queen ray from `from` to `to` (exclusive). */
function cellsBetween(from: Cell, to: Cell): Cell[] {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const adx = Math.abs(dx);
  const ady = Math.abs(dy);
  // Non-line (incl. knight): nothing between.
  if (adx && ady && adx !== ady) return [];
  const steps = Math.max(adx, ady);
  if (steps <= 1) return [];
  const sx = Math.sign(dx);
  const sy = Math.sign(dy);
  const out: Cell[] = [];
  for (let i = 1; i < steps; i++) out.push({ x: from.x + sx * i, y: from.y + sy * i });
  return out;
}

/** Plays the move on the board, tests the mover's King, then restores the board exactly. */
function leavesKingAttacked(s: WorldState, p: Piece, to: Cell, king: Piece | undefined = kingOf(s, p.owner)): boolean {
  const from = cellKey(p.x, p.y);
  const dest = cellKey(to.x, to.y);
  const captured = s.board.get(dest);
  const ep = enPassantVictim(s, p, to);
  const epKey = ep ? cellKey(ep.x, ep.y) : null;
  const [ox, oy] = [p.x, p.y];
  if (epKey) s.board.delete(epKey);
  s.board.delete(from);
  s.board.set(dest, p.id);
  p.x = to.x;
  p.y = to.y;
  const k = king;
  // Only real attacks within maxRange — no phantom pins from distant sliders.
  const hit = !!k && attackers(s, k, p.owner).length > 0;
  p.x = ox;
  p.y = oy;
  s.board.set(from, p.id);
  if (captured === undefined) s.board.delete(dest);
  else s.board.set(dest, captured);
  if (epKey) s.board.set(epKey, ep!.id);
  return hit;
}

/** True if placing a friendly piece of `type` on `to` would leave the own King attacked. */
function placeLeavesKingAttacked(s: WorldState, owner: string, type: PieceType, to: Cell): boolean {
  // Temporary piece id that cannot collide with real ids (they start at 1).
  const ghost: Piece = { id: -1, owner, type, x: to.x, y: to.y, fresh: false };
  return withGhost(s, ghost, () => isInCheck(s, owner));
}

export function legalMoves(s: WorldState, pieceId: number): Cell[] {
  const p = s.pieces.get(pieceId);
  return p ? pseudoMoves(s, p).filter((to) => !leavesKingAttacked(s, p, to)) : [];
}

/**
 * Empty cells Chebyshev-adjacent to the own King, inside the zone.
 * Does not filter self-check — callers use `checkPlace` / `placeLeavesKingAttacked`.
 */
export function placementCells(s: WorldState, playerId: string): Cell[] {
  const k = kingOf(s, playerId);
  if (!k) return [];
  const out: Cell[] = [];
  for (let dx = -1; dx <= 1; dx++) {
    for (let dy = -1; dy <= 1; dy++) {
      if (!dx && !dy) continue;
      const x = k.x + dx;
      const y = k.y + dy;
      if (!inZone(s, x, y)) continue;
      if (pieceAt(s, x, y)) continue;
      out.push({ x, y });
    }
  }
  return out;
}

/** The piece types a player may place now: the capture-recruit type first, then the open raid pools, strongest first. */
export function placeTypes(s: WorldState, playerId: string): PieceType[] {
  const out: PieceType[] = [];
  const pending = s.players.get(playerId)?.pendingPlace;
  if (pending) out.push(pending.type);
  for (const t of PLACEABLE_TYPES) {
    if (!out.includes(t) && s.raids.some((r) => r.raiders.includes(playerId) && r.pool[t as keyof Raid['pool']] > 0)) out.push(t);
  }
  return out;
}

/** Where a placement of `type` comes from: the capture-recruit (preferred, it keeps the pool intact) or the oldest raid with that type left. */
export function placeSource(s: WorldState, playerId: string, type: PieceType): { kind: 'recruit' } | { kind: 'raid'; raidId: string } | null {
  if (s.players.get(playerId)?.pendingPlace?.type === type) return { kind: 'recruit' };
  const raid = s.raids.find((r) => r.raiders.includes(playerId) && r.pool[type as keyof Raid['pool']] > 0);
  return raid ? { kind: 'raid', raidId: raid.id } : null;
}

/**
 * Validates a placement intent. Cooldown is checked last (same order family as checkMove).
 * The type must be the pending capture-recruit, or a type still in the pool of a raid the player is in.
 */
export function checkPlace(
  s: WorldState,
  playerId: string,
  type: PieceType,
  to: Cell,
  now: number,
): MoveRejection | null {
  const player = s.players.get(playerId);
  if (!player) return 'not_joined';
  if (!player.alive) return 'dead';
  const raider = s.raids.some((r) => r.raiders.includes(playerId));
  if (!player.pendingPlace && !raider) return 'no_pending_place';
  if (type === 'K' || !PLACEABLE_TYPES.includes(type)) return 'bad_type';
  if (!placeSource(s, playerId, type)) return raider ? 'pool_empty' : 'bad_type';
  if (!inZone(s, to.x, to.y)) return 'out_of_zone';
  if (pieceAt(s, to.x, to.y)) return 'occupied';
  const k = kingOf(s, playerId);
  if (!k) return 'illegal_move';
  if (Math.max(Math.abs(to.x - k.x), Math.abs(to.y - k.y)) !== 1) return 'not_adjacent';
  const inCheck = isInCheck(s, playerId);
  if (placeLeavesKingAttacked(s, playerId, type, to)) return inCheck ? 'in_check' : 'self_check';
  if (now < player.readyAt) return 'cooldown';
  return null;
}

export type LegalPlace = { type: PieceType; to: Cell };

/**
 * Legal placements right now: one entry per (type, cell) that `checkPlace` accepts (cooldown ignored, like
 * `legalMoves`), for every type the player may place. This is the one list a UI may highlight or accept, so what
 * it offers is exactly what the server will take.
 */
export function legalPlacements(s: WorldState, playerId: string): LegalPlace[] {
  const pl = s.players.get(playerId);
  if (!pl?.alive) return [];
  const types = placeTypes(s, playerId);
  // Bypass cooldown the same way listLegalMoves ignores it.
  const now = Math.max(pl.readyAt, 0);
  const out: LegalPlace[] = [];
  for (const to of placementCells(s, playerId)) {
    for (const type of types) {
      if (checkPlace(s, playerId, type, to, now) === null) out.push({ type, to });
    }
  }
  return out;
}

/** The cells where some placement is legal (see `legalPlacements`), each once. */
export function legalPlaceCells(s: WorldState, playerId: string): Cell[] {
  const seen = new Set<number>();
  const out: Cell[] = [];
  for (const { to } of legalPlacements(s, playerId)) {
    const key = cellKey(to.x, to.y);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(to);
  }
  return out;
}

export function hasLegalMove(s: WorldState, owner: string): boolean {
  // One King lookup for the whole scan: leavesKingAttacked would otherwise rescan every piece per candidate move.
  const king = kingOf(s, owner);
  for (const p of ownPieces(s, owner)) {
    if (pseudoMoves(s, p).some((to) => !leavesKingAttacked(s, p, to, king))) return true;
  }
  // A pending recruit or an open raid counts too: otherwise a player with only a legal place would be "stalemated".
  const types = placeTypes(s, owner);
  if (!types.length) return false;
  for (const cell of placementCells(s, owner)) {
    for (const type of types) {
      if (!placeLeavesKingAttacked(s, owner, type, cell)) return true;
    }
  }
  return false;
}

/**
 * Validates a move intent against the current state. `capture` is the piece the client expected on the
 * target cell (null = empty); a mismatch means someone else got there first.
 */
export function checkMove(
  s: WorldState,
  playerId: string,
  pieceId: number,
  to: Cell,
  capture: number | null,
  now: number,
): MoveRejection | null {
  const player = s.players.get(playerId);
  if (!player) return 'not_joined';
  if (!player.alive) return 'dead';
  const p = s.pieces.get(pieceId);
  if (!p) return 'illegal_move';
  if (p.owner !== playerId) return 'not_your_piece';
  if (captureIdAt(s, p, to) !== capture) return 'collision';
  if (!pseudoMoves(s, p).some((c) => c.x === to.x && c.y === to.y)) return 'illegal_move';
  const inCheck = isInCheck(s, playerId);
  if (leavesKingAttacked(s, p, to)) return inCheck ? 'in_check' : 'self_check';
  // One move per cycle — check does not grant an extra move. In check only answers are legal, with
  // no deadline: answering late just gives the attackers free moves.
  if (now < player.readyAt) return 'cooldown';
  return null;
}

/** Checkmate right now: in check and no legal move or placement. */
export function isCheckmated(s: WorldState, playerId: string): boolean {
  const king = kingOf(s, playerId);
  return !!king && attackers(s, king, playerId).length > 0 && !hasLegalMove(s, playerId);
}

/** Epoch ms when a pending mate resolves (army removed) unless it breaks first; null if none pending. */
export function mateResolvesAt(s: WorldState, playerId: string): number | null {
  const pl = s.players.get(playerId);
  return pl?.alive && pl.matedAt !== null ? pl.matedAt + s.config.cooldownMs : null;
}

/**
 * Last-hit credit: `preferred` (the command's actor when the mate starts, the pending `matedBy` when it
 * resolves) if they still attack the King; else the check starter if they still attack; else nobody.
 */
function credit(s: WorldState, victimId: string, atk: Piece[], preferred: string | null): string | null {
  const attacks = (id: string | null | undefined): id is string => !!id && atk.some((a) => a.owner === id);
  if (attacks(preferred)) return preferred;
  const checkedBy = s.players.get(victimId)?.checkedBy;
  return attacks(checkedBy) ? checkedBy : null;
}

/**
 * The raid a fallen army leaves behind: the army's non-King pieces as counts per type, open to every alive
 * army with a piece attacking its King at that moment. Null only when nobody alive attacks; an empty pool still
 * counts the mate for its raiders but opens nothing (see `raidOpened`).
 */
export function raidOf(s: WorldState, victimId: string, atk: Piece[], at: number): Raid | null {
  const raiders = [...new Set(atk.map((a) => a.owner))].filter((id) => id !== victimId && s.players.get(id)?.alive);
  const pool = { Q: 0, R: 0, B: 0, N: 0, P: 0 };
  for (const p of piecesOf(s, victimId)) if (p.type !== 'K') pool[p.type as keyof typeof pool]++;
  if (!raiders.length) return null;
  return { id: `${victimId}@${at}`, victim: victimId, pool, raiders, at };
}

/**
 * Raids that end now: pool empty, or no raider keeps the right (rights end in `applyEvent` when a raider moves another
 * piece, is put in check, dies or hibernates) or has a legal cell for a type left. There is no timer.
 */
export function raidsToClose(s: WorldState): { raidId: string; reason: 'empty' | 'nobody' }[] {
  const out: { raidId: string; reason: 'empty' | 'nobody' }[] = [];
  for (const r of s.raids) {
    if (!Object.values(r.pool).some((n) => n > 0)) out.push({ raidId: r.id, reason: 'empty' });
    else if (!r.raiders.some((id) => s.players.get(id)?.alive && legalPlacements(s, id).some((l) => placeSource(s, id, l.type)?.kind === 'raid' && r.pool[l.type as keyof Raid['pool']] > 0))) {
      out.push({ raidId: r.id, reason: 'nobody' });
    }
  }
  return out;
}

/**
 * Shared check-death event: same credit path as a held mate window.
 * Callers: check clock timeout, idle/quiet under check, leave-under-attack.
 */
export function mateRemovalEvents(
  s: WorldState,
  playerId: string,
  at: number,
  preferredBy: string | null = null,
): GameEvent[] {
  const king = kingOf(s, playerId);
  const atk = king ? attackers(s, king, playerId) : [];
  const by = credit(s, playerId, atk, preferredBy);
  const assists = [...new Set(atk.map((a) => a.owner))].filter((id) => id !== by);
  const raid = raidOf(s, playerId, atk, at);
  return [{ type: 'mated', playerId, by, assists, at }, ...(raid ? [{ type: 'raidOpened' as const, raid }] : [])];
}

/**
 * Checkmate with a rescue window. After every change:
 * - a newly mated King → `mateStarted` (window opens for one cycle, credit fixed to the actor if they attack);
 * - a pending mate that no longer holds → `rescued`;
 * - a pending mate still holding when the window ends → `mated` (army removed).
 * Repeats until stable, because a removal can open lines onto other Kings.
 */
export function evaluateMates(s: WorldState, at: number, actorId: string | null = null): GameEvent[] {
  return evaluateMatesAmong(s, at, actorId, { near: null });
}

/** The armies a settle looks at: `near` null means every alive army (see `evaluateMatesAmong`). */
export interface SettleScope {
  near: Set<string> | null;
}

/**
 * `evaluateMates` over the armies that can have changed. `scope.near` null: every alive army. Otherwise an army is
 * looked at when its King is in check or its mate is pending (both are on its row), or when it is in `near`: the
 * armies whose King a change on the board could reach. `afterBatch` runs after each applied batch and may widen the
 * scope (a removal opens lines onto other Kings). Used by `settleEvents`; a host calls `evaluateMates`.
 */
export function evaluateMatesAmong(
  s: WorldState,
  at: number,
  actorId: string | null,
  scope: SettleScope,
  afterBatch?: () => void,
): GameEvent[] {
  const out: GameEvent[] = [];
  for (;;) {
    const batch: GameEvent[] = [];
    const near = scope.near;
    const kings = near ? null : kingsByOwner(s);
    for (const pl of s.players.values()) {
      if (!pl.alive) continue;
      if (near && pl.matedAt === null && pl.checkedSince === null && !near.has(pl.id)) continue;
      const king = kings ? kings.get(pl.id) : lastKingOf(s, pl.id);
      if (!king) continue;
      const atk = attackers(s, king, pl.id);
      const mate = atk.length > 0 && !hasLegalMove(s, pl.id);
      if (pl.matedAt === null) {
        if (mate) batch.push({ type: 'mateStarted', playerId: pl.id, by: credit(s, pl.id, atk, actorId), at });
      } else if (!mate) {
        batch.push({ type: 'rescued', playerId: pl.id, at });
      } else if (at >= pl.matedAt + s.config.cooldownMs) {
        const by = credit(s, pl.id, atk, pl.matedBy);
        const assists = [...new Set(atk.map((a) => a.owner))].filter((id) => id !== by);
        batch.push({ type: 'mated', playerId: pl.id, by, assists, at });
        const raid = raidOf(s, pl.id, atk, at);
        if (raid) batch.push({ type: 'raidOpened', raid });
      }
    }
    if (!batch.length) return out;
    for (const e of batch) applyEvent(s, e);
    out.push(...batch);
    afterBatch?.();
  }
}

/** The King `kingsByOwner` gives this army (the last one in board order; an army has one). */
export function lastKingOf(s: WorldState, owner: string): Piece | undefined {
  let king: Piece | undefined;
  for (const p of ownPieces(s, owner)) if (p.type === 'K') king = p;
  return king;
}
