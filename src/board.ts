// Copyright 2026 Andrius Jaškauskas
// SPDX-License-Identifier: Apache-2.0
import {
  FOOTPRINT_W,
  PIECE_VALUE,
  normalizePlayer,
  spawnPitch,
  type BoardIndex,
  type Piece,
  type Snapshot,
  type WorldConfig,
  type WorldState,
} from './types.js';

// Unique for |x|, |y| <= 32767.
export const cellKey = (x: number, y: number) => (x + 32768) * 65536 + (y + 32768);

export function createWorld(config: WorldConfig, radius = config.zoneMinRadius): WorldState {
  return { config, radius, players: new Map(), pieces: new Map(), board: new Map(), raids: [] };
}

export function pieceAt(s: WorldState, x: number, y: number): Piece | undefined {
  const id = s.board.get(cellKey(x, y));
  return id === undefined ? undefined : s.pieces.get(id);
}

/**
 * The index of `s.pieces`: trusted while it describes this very map and counts as many pieces as the map holds,
 * rebuilt otherwise (a state built or changed by hand, a copy with a new map).
 */
export function boardIndex(s: WorldState): BoardIndex {
  const ix = s.index;
  if (ix !== undefined && ix.of === s.pieces && ix.size === s.pieces.size) return ix;
  const owners = new Map<string, Map<number, Piece>>();
  for (const p of s.pieces.values()) {
    let own = owners.get(p.owner);
    if (!own) owners.set(p.owner, (own = new Map()));
    own.set(p.id, p);
  }
  return (s.index = { of: s.pieces, size: s.pieces.size, owners, changed: null });
}

/** `track` false: a piece put on the board only to look at the result and taken off again (no cell counts as changed). */
function put(s: WorldState, p: Piece, track: boolean): void {
  const ix = boardIndex(s);
  const prev = s.pieces.get(p.id);
  if (prev === undefined) ix.size++;
  else if (prev.owner !== p.owner) drop(ix, prev);
  let own = ix.owners.get(p.owner);
  if (!own) ix.owners.set(p.owner, (own = new Map()));
  own.set(p.id, p);
  const key = cellKey(p.x, p.y);
  s.pieces.set(p.id, p);
  s.board.set(key, p.id);
  if (track) ix.changed?.add(key);
}

function take(s: WorldState, id: number, track: boolean): void {
  const p = s.pieces.get(id);
  if (!p) return;
  const ix = boardIndex(s);
  drop(ix, p);
  ix.size--;
  const key = cellKey(p.x, p.y);
  s.pieces.delete(id);
  s.board.delete(key);
  if (track) ix.changed?.add(key);
}

function drop(ix: BoardIndex, p: Piece): void {
  const own = ix.owners.get(p.owner);
  if (!own) return;
  own.delete(p.id);
  if (!own.size) ix.owners.delete(p.owner);
}

export function addPiece(s: WorldState, p: Piece): void {
  put(s, p, true);
}

export function removePiece(s: WorldState, id: number): void {
  take(s, id, true);
}

/** Runs `fn` with `ghost` standing on the board, then takes it off: the board is as it was. */
export function withGhost<T>(s: WorldState, ghost: Piece, fn: () => T): T {
  put(s, ghost, false);
  try {
    return fn();
  } finally {
    take(s, ghost.id, false);
  }
}

/** `withGhost` for several pieces at once (an army laid out to test a spawn cell). */
export function withGhosts<T>(s: WorldState, ghosts: readonly Piece[], fn: () => T): T {
  for (const g of ghosts) put(s, g, false);
  try {
    return fn();
  } finally {
    for (const g of ghosts) take(s, g.id, false);
  }
}

/** A piece moved from one cell to another outside `addPiece` / `removePiece` (`applyEvent` does that): both cells changed. */
export function markChanged(s: WorldState, ...keys: number[]): void {
  const changed = s.index?.changed;
  if (changed) for (const k of keys) changed.add(k);
}

export const inZone = (s: WorldState, x: number, y: number) => Math.abs(x) <= s.radius && Math.abs(y) <= s.radius;

/** The army's pieces, in the order they stand in `pieces`. */
export function piecesOf(s: WorldState, owner: string): Piece[] {
  const own = boardIndex(s).owners.get(owner);
  return own ? [...own.values()] : [];
}

/** The same pieces without a copy, for a loop that does not add or remove pieces. */
export function ownPieces(s: WorldState, owner: string): Iterable<Piece> {
  return boardIndex(s).owners.get(owner)?.values() ?? [];
}

export function kingOf(s: WorldState, owner: string): Piece | undefined {
  const own = boardIndex(s).owners.get(owner);
  if (own) for (const p of own.values()) if (p.type === 'K') return p;
  return undefined;
}

/** Material of one army (Q 9, R 5, B 3, N 3, P 1): the same number `materialScores` gives it, without reading the other armies. */
export function materialOf(s: WorldState, owner: string): number {
  let sum = 0;
  for (const p of ownPieces(s, owner)) sum += PIECE_VALUE[p.type];
  return sum;
}

/** Every owner's King in one pass over the pieces. Use it instead of `kingOf` inside a loop over players (O(pieces), not O(players x pieces)). */
export function kingsByOwner(s: WorldState): Map<string, Piece> {
  const out = new Map<string, Piece>();
  for (const p of s.pieces.values()) if (p.type === 'K') out.set(p.owner, p);
  return out;
}

/** Material score per owner (Q 9, R 5, B 3, N 3, P 1) in one pass — the player-list ranking. */
export function materialScores(s: WorldState): Map<string, number> {
  const out = new Map<string, number>();
  for (const p of s.pieces.values()) out.set(p.owner, (out.get(p.owner) ?? 0) + PIECE_VALUE[p.type]);
  return out;
}

/** Capture-recruit gate (docs/rules.md): capturing a non-King recruits only if the victim's material is at least the capturer's. */
export function recruitsOnCapture(capturerMaterial: number, victimMaterial: number): boolean {
  return victimMaterial >= capturerMaterial;
}

export type MaterialRelation = 'higher' | 'equal' | 'lower';

/** `theirs` against `mine`: higher and equal both recruit on capture (see `recruitsOnCapture`), lower does not. */
export function materialRelation(mine: number, theirs: number): MaterialRelation {
  return theirs > mine ? 'higher' : theirs === mine ? 'equal' : 'lower';
}

/** Active-zone radius from alive-player count — density stays roughly constant as N grows. */
export function radiusFor(activePlayers: number, c: WorldConfig): number {
  const n = Math.max(1, activePlayers);
  return Math.max(c.zoneMinRadius, Math.ceil(c.zoneDensity * Math.sqrt(n)));
}

/** Grow the zone by one lattice step when no valid spawn slot fits. */
export function nextRadius(r: number, c: WorldConfig): number {
  const stepX = FOOTPRINT_W + c.spawnSpacing - 1;
  const stepY = spawnPitch(c);
  return r + Math.max(stepX, stepY);
}

export function toSnapshot(s: WorldState): Snapshot {
  return { config: s.config, radius: s.radius, players: [...s.players.values()], pieces: [...s.pieces.values()], raids: s.raids };
}

export function fromSnapshot(snap: Snapshot): WorldState {
  const s = createWorld(snap.config, snap.radius);
  for (const p of snap.players) {
    const legacy = p as typeof p & { kind?: typeof p.kind; owner?: string | null };
    s.players.set(
      p.id,
      normalizePlayer({ ...p, kind: legacy.kind ?? 'human', owner: legacy.owner ?? null }),
    );
  }
  for (const piece of snap.pieces) addPiece(s, { ...piece });
  // A snapshot from before the raid has no field: no raid is open.
  s.raids = (snap.raids ?? []).map((r) => ({ id: r.id, victim: r.victim, pool: { ...r.pool }, raiders: [...r.raiders], at: r.at }));
  return s;
}
