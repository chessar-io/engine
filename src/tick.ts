// Copyright 2026 Andrius Jaškauskas
// SPDX-License-Identifier: Apache-2.0
import { boardIndex, kingOf, kingsByOwner, pieceAt, radiusFor } from './board.js';
import { applyEvent, type GameEvent } from './events.js';
import { evaluateMatesAmong, hasLegalMove, isInCheck, lastKingOf, mateRemovalEvents, raidsToClose, type SettleScope } from './legality.js';
import { ALL_DIRS, KNIGHT, attackers } from './moves.js';
import type { WorldState } from './types.js';

/**
 * The world's housekeeping that follows from the rules alone, as pure steps over a state.
 * A host (a game server, the bot test kit) calls them in its own tick and adds what only it knows
 * (leaving, quiet exit, idle despawn).
 */

/** Armies whose en passant right ran out, and armies with no legal move that skip their turn. */
export function collectStalls(s: WorldState, now: number, out: GameEvent[]): void {
  for (const p of s.players.values()) {
    if (!p.alive) continue;
    if (p.enPassant && now >= p.readyAt) out.push({ type: 'enPassantEnded', playerId: p.id });
    if (now >= p.readyAt && !isInCheck(s, p.id) && !hasLegalMove(s, p.id)) {
      out.push({ type: 'skipped', playerId: p.id, at: now });
    }
  }
}

/** An unanswered check past its deadline removes the army, with the same credit as a held mate. */
export function collectCheckTimeouts(s: WorldState, now: number, out: GameEvent[]): void {
  const already = new Set(out.filter((e) => e.type === 'mated' || e.type === 'surrendered').map((e) => e.playerId));
  const grace = s.config.checkGraceCycles * s.config.cooldownMs;
  for (const p of s.players.values()) {
    if (!p.alive) continue;
    // A check that began before the clock existed (restored from an older dump) gets a deadline now.
    if (p.checkedSince !== null && p.checkDeadline === null) {
      p.checkDeadline = Math.max(now, p.readyAt) + grace;
    }
    if (already.has(p.id) || p.checkDeadline === null || now < p.checkDeadline) continue;
    if (p.matedAt !== null) continue; // the mate rescue window owns this army
    if (!isInCheck(s, p.id)) continue;
    const king = kingOf(s, p.id);
    if (!king || attackers(s, king, p.id).length === 0) continue;
    out.push(...mateRemovalEvents(s, p.id, now, p.matedBy ?? p.checkedBy));
  }
}

/** Shrink the zone one step toward the density target when the outer ring is empty. */
export function collectZoneShrink(s: WorldState, out: GameEvent[]): void {
  const alive = [...s.players.values()].filter((p) => p.alive).length;
  const target = radiusFor(alive, s.config);
  const R = s.radius;
  if (R <= target) return;
  for (const p of s.pieces.values()) {
    if (Math.abs(p.x) === R || Math.abs(p.y) === R) return;
  }
  out.push({ type: 'zone', radius: R - 1 });
}

/** Close the mate raids whose pool is empty or that nobody can take from. */
export function collectRaidCloses(s: WorldState, now: number, out: GameEvent[]): void {
  for (const c of raidsToClose(s)) out.push({ type: 'raidClosed', raidId: c.raidId, at: now, reason: c.reason });
}

/**
 * Emit checkStarted / checkEnded so every viewer shares who is in check and since when.
 * `actorId` = who just moved or placed; credited as the check starter only if they attack the King.
 * Checks that appear from a removal get `by: null`.
 */
export function syncChecks(s: WorldState, now: number, events: GameEvent[], actorId: string | null): void {
  syncChecksAmong(s, now, events, actorId, null);
}

/**
 * `syncChecks` over the armies that can have changed. `near` null: every alive army. Otherwise an army is looked at
 * when its row says it is in check, or when it is in `near` (see `kingsNear`): an army in neither was not in check
 * when checks were last settled and nothing has changed where its King could feel it.
 */
function syncChecksAmong(s: WorldState, now: number, events: GameEvent[], actorId: string | null, near: Set<string> | null): void {
  const emit = (e: GameEvent) => {
    applyEvent(s, e);
    events.push(e);
  };
  const kings = near ? null : kingsByOwner(s);
  for (const p of s.players.values()) {
    if (!p.alive) continue;
    if (near && p.checkedSince === null && !near.has(p.id)) continue;
    const k = kings ? kings.get(p.id) : lastKingOf(s, p.id);
    const hit = k ? attackers(s, k, p.id).length > 0 : false;
    if (hit && p.checkedSince === null) {
      const by = actorId && attackers(s, k!, p.id).some((a) => a.owner === actorId) ? actorId : null;
      emit({ type: 'checkStarted', playerId: p.id, at: now, by });
    } else if (!hit && p.checkedSince !== null) {
      emit({ type: 'checkEnded', playerId: p.id });
    }
  }
}

/**
 * Adds to `into` every army whose King a change on one of `cells` could reach: a King on the cell, a knight's jump
 * from it, or on one of its eight lines within `maxRange`. A King anywhere else is attacked exactly as it was
 * before: an attack starts or ends only where a piece arrives or leaves on such a cell.
 */
function kingsNear(s: WorldState, cells: Iterable<number>, into: Set<string>): void {
  const range = s.config.maxRange;
  const see = (x: number, y: number) => {
    const q = pieceAt(s, x, y);
    if (q && q.type === 'K') into.add(q.owner);
  };
  for (const key of cells) {
    const x = Math.floor(key / 65536) - 32768;
    const y = (key % 65536) - 32768;
    see(x, y);
    for (const [dx, dy] of KNIGHT) see(x + dx, y + dy);
    for (const [dx, dy] of ALL_DIRS) for (let i = 1; i <= range; i++) see(x + dx * i, y + dy * i);
  }
}

/**
 * Widens `scope` by the armies whose King a change since the last call could reach. The scope becomes "all of them"
 * (`near` null) the first time a state is settled and after its pieces were changed by hand, and then stays so.
 * Takes the changed cells, so the next call starts from an empty list.
 */
function widen(s: WorldState, scope: SettleScope): void {
  const ix = boardIndex(s);
  const cells = ix.changed;
  ix.changed = new Set();
  if (cells === null) scope.near = null;
  else if (scope.near) kingsNear(s, cells, scope.near);
}

/**
 * Apply `events`, then add what follows: check starts and ends, mates and their removals.
 * `events` is extended in place. `afterDeaths` sees each group of events once it is applied (a host
 * frees its own bookkeeping for armies that left).
 *
 * Only the Kings a change can reach are looked at (plus every King in check or with a mate pending), so the cost
 * follows the size of the change and not the size of the world. The events are the same as when every King is read.
 */
export function settleEvents(
  s: WorldState,
  now: number,
  events: GameEvent[],
  actorId: string | null = null,
  afterDeaths?: (applied: GameEvent[]) => void,
): void {
  for (const e of events) applyEvent(s, e);
  afterDeaths?.(events);
  const scope: SettleScope = { near: new Set() };
  widen(s, scope);
  syncChecksAmong(s, now, events, actorId, scope.near);
  const beforeMates = events.length;
  events.push(...evaluateMatesAmong(s, now, actorId, scope, () => widen(s, scope)));
  // Mate removals can discover checks on other kings: sync again so a check is not a tick late.
  if (events.length > beforeMates) {
    afterDeaths?.(events.slice(beforeMates));
    syncChecksAmong(s, now, events, null, scope.near);
  }
}
