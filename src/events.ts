// Copyright 2026 Andrius Jaškauskas
// SPDX-License-Identifier: Apache-2.0
import { addPiece, cellKey, markChanged, materialOf, piecesOf, recruitsOnCapture, removePiece } from './board.js';
import type { Cell, Piece, PieceType, Player, Raid, WorldState } from './types.js';

export type GameEvent =
  | { type: 'zone'; radius: number }
  | { type: 'spawned'; player: Player; pieces: Piece[]; resumed: boolean }
  | {
      type: 'moved';
      playerId: string;
      pieceId: number;
      from: Cell;
      to: Cell;
      captured: number | null;
      /** Set when `captured` is non-null — survives applyEvent for battle_log / clients. */
      capturedOwner?: string;
      capturedType?: PieceType;
      /**
       * Whether the capture earns a recruit (`captureRecruits`). The server states it so a client that holds
       * only part of the board (area view) never has to derive it from material it does not see.
       */
      recruit?: boolean;
      at: number;
    }
  /** A placement next to the own King: a capture-recruit, or a take from a mate raid (`raidId`). */
  | { type: 'placed'; playerId: string; piece: Piece; kind: 'recruit' | 'raid'; raidId?: string; at: number }
  | { type: 'checkStarted'; playerId: string; at: number; by: string | null }
  | { type: 'checkEnded'; playerId: string }
  /** King is checkmated: the rescue window opens for one cycle. `by` = credited player if it holds. */
  | { type: 'mateStarted'; playerId: string; by: string | null; at: number }
  /** The mate broke inside the window (a piece was captured, a line blocked, a square freed). */
  | { type: 'rescued'; playerId: string; at: number }
  /** The mate held for the whole window: the army is removed. */
  | {
      type: 'mated';
      playerId: string;
      by: string | null;
      assists: string[];
      at: number;
    }
  /** The fallen army's pieces became a shared pool for everyone who was attacking its King. */
  | { type: 'raidOpened'; raid: Raid }
  /** The raid ended: its pool is empty, no raider keeps the right to take. */
  | { type: 'raidClosed'; raidId: string; at: number; reason: 'empty' | 'nobody' }
  /** Surrender/Leave pressed: the army stays for one cycle (until `until`) and can still be attacked. */
  | { type: 'leaving'; playerId: string; at: number; until: number }
  /** `credited`: armies that checked it or took a piece inside the world's escape window (rated only); empty or absent = nobody. */
  | { type: 'surrendered'; playerId: string; at: number; credited?: string[] }
  | { type: 'despawned'; playerId: string; at: number; reason: 'idle' | 'revoked' }
  | { type: 'hibernated'; playerId: string; at: number; until: number; reason: 'quiet' | 'earned' }
  | { type: 'skipped'; playerId: string; at: number }
  /** The en passant right of a double-stepping army ran out (its cooldown ended). */
  | { type: 'enPassantEnded'; playerId: string };

/** Why an army left the board: the one list shown in the game, the history and the API. */
export type EndReason = 'mate' | 'surrender' | 'escape' | 'hibernate' | 'idle' | 'kick';

/** Shown whenever a leave credits nobody; the rule lives in docs/rules.md. */
export const NO_CREDIT_RULE = 'left outside the escape window: no credit, no rating change';

/** The end of an army by one event, or null when the event ends nothing. Pure: the server, the client and the tests share it. */
export function endReasonOf(e: GameEvent): EndReason | null {
  switch (e.type) {
    case 'mated':
      return 'mate';
    case 'surrendered':
      return e.credited?.length ? 'escape' : 'surrender';
    case 'despawned':
      return e.reason === 'idle' ? 'idle' : 'kick';
    case 'hibernated':
      return 'hibernate';
    default:
      return null;
  }
}

/** One plain sentence for an end (`name` turns a player id into a name). Null when the event ends nothing. */
export function endText(e: GameEvent, name: (id: string) => string): string | null {
  const reason = endReasonOf(e);
  if (!reason) return null;
  const list = (ids: string[]) => ids.map(name).join(', ');
  switch (e.type) {
    case 'mated':
      return e.by ? `checkmated by ${name(e.by)}${e.assists.length ? ` (assist: ${list(e.assists)})` : ''}` : 'checkmated: nobody credited';
    case 'surrendered':
      return reason === 'escape' ? `left under pressure: credited to ${list(e.credited!)}` : `surrendered, ${NO_CREDIT_RULE}`;
    case 'despawned':
      return reason === 'idle' ? 'removed for idling too long: no credit, no rating change' : 'removed when its API key was revoked: no credit, no rating change';
    case 'hibernated':
      return e.reason === 'quiet' ? 'quiet exit: hibernating untouched' : 'earned exit: hibernating with its raid reward';
    default:
      return null;
  }
}

/** A raider's right to take ends: it moved another piece, was put in check, died or hibernated. */
function dropRaider(s: WorldState, id: string): void {
  for (const r of s.raids) r.raiders = r.raiders.filter((x) => x !== id);
}

/** Clears everything that belongs to one life of an army. */
function endLife(pl: Player): void {
  pl.movesThisLife = 0;
  pl.quietSince = null;
  pl.checkedSince = null;
  pl.checkedBy = null;
  pl.checkDeadline = null;
  pl.matedAt = null;
  pl.matedBy = null;
  pl.leaveUntil = 0;
  pl.pendingPlace = null;
  pl.enPassant = null;
  pl.earnedExit = false;
  pl.touched = false;
}

/** Losing a piece: the idle cap no longer applies and the quiet window restarts. Check alone does not call this. */
function touch(pl: Player, at: number): void {
  pl.touched = true;
  pl.quietSince = at;
}

/** Parity only for non-King captures: the material of the two armies, nobody else's. */
export function captureRecruits(s: WorldState, moverId: string, victim: Piece): boolean {
  if (victim.type === 'K') return false;
  return recruitsOnCapture(materialOf(s, moverId), materialOf(s, victim.owner));
}

/** The only way world state changes — the server and every client run exactly this. */
export function applyEvent(s: WorldState, e: GameEvent): void {
  switch (e.type) {
    case 'zone':
      s.radius = e.radius;
      return;
    case 'spawned':
      s.players.set(e.player.id, { ...e.player });
      for (const p of e.pieces) addPiece(s, { ...p });
      return;
    case 'moved': {
      const p = s.pieces.get(e.pieceId)!;
      const mover = s.players.get(e.playerId)!;
      mover.pendingPlace = null;
      if (e.captured !== null) {
        const victim = s.pieces.get(e.captured)!;
        const owner = s.players.get(victim.owner);
        if (owner) touch(owner, e.at);
        const recruit = e.recruit ?? captureRecruits(s, e.playerId, victim);
        removePiece(s, e.captured);
        mover.captures++;
        if (recruit) mover.pendingPlace = { kind: 'recruit', type: victim.type };
      }
      const from = cellKey(p.x, p.y);
      s.board.delete(from);
      // A pawn's 2-cell first step leaves an en passant right on the cell it skipped.
      const double = p.type === 'P' && Math.max(Math.abs(e.to.x - p.x), Math.abs(e.to.y - p.y)) === 2;
      mover.enPassant = double ? { pieceId: p.id, cell: { x: (p.x + e.to.x) / 2, y: (p.y + e.to.y) / 2 } } : null;
      p.x = e.to.x;
      p.y = e.to.y;
      p.fresh = false;
      const to = cellKey(p.x, p.y);
      s.board.set(to, p.id);
      markChanged(s, from, to);
      mover.readyAt = e.at + s.config.cooldownMs;
      mover.movesThisLife++;
      mover.quietSince = e.at;
      mover.earnedExit = false;
      dropRaider(s, e.playerId);
      return;
    }
    case 'placed': {
      const mover = s.players.get(e.playerId)!;
      addPiece(s, { ...e.piece });
      mover.readyAt = e.at + s.config.cooldownMs;
      mover.movesThisLife++;
      mover.quietSince = e.at;
      mover.pendingPlace = null;
      mover.enPassant = null;
      mover.earnedExit = e.kind === 'raid';
      if (e.kind !== 'raid') dropRaider(s, e.playerId);
      if (e.kind === 'raid') {
        const raid = s.raids.find((r) => r.id === e.raidId);
        const t = e.piece.type as keyof Raid['pool'];
        if (raid && raid.pool[t] > 0) raid.pool[t]--;
      }
      return;
    }
    case 'checkStarted': {
      const pl = s.players.get(e.playerId)!;
      pl.checkedSince = e.at;
      pl.checkedBy = e.by;
      dropRaider(s, e.playerId);
      // Clock from when the army can move (cooldown does not extend the grace after ready).
      const grace = s.config.checkGraceCycles * s.config.cooldownMs;
      pl.checkDeadline = Math.max(e.at, pl.readyAt) + grace;
      // Idle safety cap no longer applies, but check alone must not restart quiet exit.
      pl.touched = true;
      return;
    }
    case 'checkEnded': {
      const pl = s.players.get(e.playerId)!;
      pl.checkedSince = null;
      pl.checkedBy = null;
      pl.checkDeadline = null;
      return;
    }
    case 'mateStarted': {
      const pl = s.players.get(e.playerId)!;
      pl.matedAt = e.at;
      pl.matedBy = e.by;
      return;
    }
    case 'rescued': {
      const pl = s.players.get(e.playerId)!;
      pl.matedAt = null;
      pl.matedBy = null;
      return;
    }
    case 'mated':
    case 'surrendered':
    case 'despawned': {
      for (const p of piecesOf(s, e.playerId)) removePiece(s, p.id);
      const victim = s.players.get(e.playerId)!;
      dropRaider(s, e.playerId);
      if (victim.alive) {
        victim.alive = false;
        victim.deaths++;
      }
      endLife(victim);
      victim.hibernateUntil = 0;
      // Stamp death time into readyAt (unused while dead; spawn resets it). Needed so
      // server prune grace is measured from death, not a leftover move cooldown.
      victim.readyAt = e.at;
      return;
    }
    case 'raidOpened': {
      // Raiders that are gone by the time the event applies (a mutual mate in one batch) lose their rights.
      const raiders = e.raid.raiders.filter((id) => s.players.get(id)?.alive);
      // Every raider counts the mate; a raid with nothing left to take opens nothing.
      if (Object.values(e.raid.pool).some((n) => n > 0)) s.raids.push({ ...e.raid, pool: { ...e.raid.pool }, raiders });
      for (const id of raiders) s.players.get(id)!.mates++;
      return;
    }
    case 'raidClosed':
      s.raids = s.raids.filter((r) => r.id !== e.raidId);
      return;
    case 'leaving':
      s.players.get(e.playerId)!.leaveUntil = e.until;
      return;
    case 'enPassantEnded':
      s.players.get(e.playerId)!.enPassant = null;
      return;
    case 'hibernated': {
      for (const p of piecesOf(s, e.playerId)) removePiece(s, p.id);
      const pl = s.players.get(e.playerId)!;
      dropRaider(s, e.playerId);
      pl.alive = false;
      endLife(pl);
      pl.hibernateUntil = e.until;
      return;
    }
    case 'skipped':
      s.players.get(e.playerId)!.readyAt = e.at + s.config.cooldownMs;
      return;
  }
}
