// Copyright 2026 Andrius Jaškauskas
// SPDX-License-Identifier: Apache-2.0
import {
  FOOTPRINT_W,
  PIECE_VALUE,
  normalizePlayer,
  spawnPitch,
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

export function addPiece(s: WorldState, p: Piece): void {
  s.pieces.set(p.id, p);
  s.board.set(cellKey(p.x, p.y), p.id);
}

export function removePiece(s: WorldState, id: number): void {
  const p = s.pieces.get(id);
  if (!p) return;
  s.pieces.delete(id);
  s.board.delete(cellKey(p.x, p.y));
}

export const inZone = (s: WorldState, x: number, y: number) => Math.abs(x) <= s.radius && Math.abs(y) <= s.radius;

// ponytail: linear scans over all pieces; fine for a few hundred pieces, index pieces by owner if worlds get big.
export function piecesOf(s: WorldState, owner: string): Piece[] {
  return [...s.pieces.values()].filter((p) => p.owner === owner);
}

export function kingOf(s: WorldState, owner: string): Piece | undefined {
  for (const p of s.pieces.values()) if (p.owner === owner && p.type === 'K') return p;
  return undefined;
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
