// Copyright 2026 Andrius Jaškauskas
// SPDX-License-Identifier: Apache-2.0
import {
  attackers,
  cellKey,
  hasLegalMove,
  isInCheck,
  kingOf,
  legalPlacements,
  piecesOf,
  placeSource,
  type Cell,
  type Piece,
  type PieceType,
  type WorldState,
} from '../index.js';
import {
  ANY,
  VALUE,
  allMoves,
  chebyshev,
  deliversCheck,
  deliversMateNear,
  exposure,
  nearbyEnemyKings,
  nearestKing,
  pickPlaceGreedy,
  pressure,
  withMove,
  type Action,
  type MovePick,
} from './helpers.js';

/** The reference opponents of the test kit: weaker, readable players to measure a bot against. */
export const REFERENCES = ['smart', 'brawler', 'turtle', 'trickster', 'pack'] as const;
export type ReferenceName = (typeof REFERENCES)[number];

/** Where a reference gets its candidate moves from: every legal move unless the host narrows it. */
export type MoveSource = (s: WorldState, playerId: string) => MovePick[];

const EVAL_STYLES = ['smart', 'brawler', 'turtle', 'trickster'] as const;
type EvalStyle = (typeof EVAL_STYLES)[number];
const isEvalStyle = (s: ReferenceName): s is EvalStyle => (EVAL_STYLES as readonly string[]).includes(s);

export type SmartStyle = {
  gain: number;
  exposure: number;
  pressure: number;
  approach: number;
  cohesion: number;
  enemyPressure: number;
  hangMult: number;
  checkBonus: number;
  /** Pick uniformly among the top N distinct scores (trickster spice). */
  topN: number;
};

export const STYLES: Record<EvalStyle, SmartStyle> = {
  // Intelligent baseline — keep the army together, bring the rear up.
  smart: {
    gain: 10,
    exposure: 9,
    pressure: 3,
    approach: 0.55,
    cohesion: 5,
    enemyPressure: 2,
    hangMult: 1,
    checkBonus: 0,
    topN: 1,
  },
  // Strong fights: press, trade, hunt — still no lone scout races.
  brawler: {
    gain: 14,
    exposure: 5,
    pressure: 5.5,
    approach: 1.2,
    cohesion: 3,
    enemyPressure: 1,
    hangMult: 0.55,
    checkBonus: 90,
    topN: 1,
  },
  // Extra defensive: cling, refuse hangs, shield King.
  turtle: {
    gain: 6,
    exposure: 16,
    pressure: 1.2,
    approach: 0.15,
    cohesion: 8,
    enemyPressure: 5.5,
    hangMult: 1.5,
    checkBonus: 0,
    topN: 1,
  },
  // Trickster: checks & chaos among near-best moves.
  trickster: {
    gain: 8,
    exposure: 7,
    pressure: 2.5,
    approach: 0.4,
    cohesion: 3.5,
    enemyPressure: 2,
    hangMult: 0.8,
    checkBonus: 240,
    topN: 3,
  },
};


/** Prefer staying roughly within this Chebyshev distance of the own King (pack cohesion). */
const FORMATION = 6;
/** Don't press inside this distance until the rear has caught up (pack siege). */
const STANDOFF = 5;


function pickTied(tied: MovePick[], rng: () => number): MovePick {
  return tied[Math.floor(rng() * tied.length)]!;
}

/** How far the furthest friendly non-King is from the single target King. */
function armyRearDistTo(s: WorldState, playerId: string, target: Piece): number {
  let max = 0;
  for (const p of piecesOf(s, playerId)) {
    if (p.type === 'K') continue;
    max = Math.max(max, chebyshev(p, target));
  }
  return max;
}


/**
 * Pack / standoff (medium): develop as an army, hold distance until the rear arrives.
 * In check: escape that minimises material loss (no Queen-for-pawn).
 */
export function pickPack(
  s: WorldState,
  playerId: string,
  rng: () => number = Math.random,
  movesOf: MoveSource = allMoves,
): MovePick | null {
  const moves = movesOf(s, playerId);
  if (!moves.length) return null;

  const ownKing = kingOf(s, playerId);
  const kings = ownKing ? nearbyEnemyKings(s, playerId, ownKing) : [];
  const target = ownKing ? nearestKing(ownKing, kings) : null;
  const rear = target ? armyRearDistTo(s, playerId, target) : 0;
  const armyReady = !target || rear <= FORMATION + 2;
  const inCheck = isInCheck(s, playerId);
  const mine = piecesOf(s, playerId);

  let bestScore = -Infinity;
  const tied: MovePick[] = [];

  const consider = (m: MovePick, score: number) => {
    if (score > bestScore) {
      bestScore = score;
      tied.length = 0;
      tied.push(m);
    } else if (score === bestScore) {
      tied.push(m);
    }
  };

  for (const m of moves) {
    const piece = s.pieces.get(m.pieceId)!;
    let score = 0;

    if (deliversMateNear(s, playerId, m, kings)) {
      consider(m, 1_000_000);
      continue;
    }

    if (inCheck) {
      // Minimise loss: material gained minus post-move exposure (Queen×pawn hang loses).
      const gain = m.capture !== null ? VALUE[s.pieces.get(m.capture)!.type] : 0;
      score = withMove(s, m, () => gain * 10 - exposure(s, playerId, mine) * 100);
      // Mild preference to step the King clear rather than fling a piece.
      if (piece.type === 'K') score += 5;
      consider(m, score);
      continue;
    }

    if (m.capture !== null) {
      const victim = s.pieces.get(m.capture)!;
      const val = VALUE[victim.type];
      const hang = withMove(s, m, () => attackers(s, m.to, playerId).length > 0);
      if (!hang) {
        if (armyReady || val >= 5) score += 8_000 + val * 80;
        else if (val >= 3) score += 400 + val * 40;
        else score += 50;
      } else if (val > VALUE[piece.type] && armyReady) {
        score += 1_500 + val * 20;
      } else {
        score -= 800;
      }
    }

    if (deliversCheck(s, playerId, m, kings)) score += armyReady ? 500 : 20;

    if (piece.type !== 'K' && target) {
      const before = chebyshev(piece, target);
      const after = chebyshev(m.to, target);
      const progress = before - after;
      const lead = rear - before;

      if (progress > 0 && before >= rear - 1) score += progress * 70 + 90;
      else if (progress > 0 && lead >= 2) score -= progress * 55;
      else if (progress > 0 && armyReady) score += progress * 20;
      else if (progress > 0) score += progress * 8;
      else if (progress < 0 && lead >= 2) score += 25;

      if (!armyReady && after < STANDOFF && before >= STANDOFF) score -= 120;
      if (!armyReady && after < STANDOFF) score -= (STANDOFF - after) * 25;
    }

    if (piece.type !== 'K' && ownKing) {
      const formDist = chebyshev(m.to, ownKing);
      if (formDist > FORMATION) score -= (formDist - FORMATION) * 45;
      const fromOwn = chebyshev(piece, ownKing);
      if (fromOwn > FORMATION && chebyshev(m.to, ownKing) < fromOwn) score += 30;
    } else if (piece.type === 'K') {
      score -= 100;
      if (ownKing) {
        const army = mine.filter((p) => p.type !== 'K');
        if (army.length) {
          const cx = army.reduce((a, p) => a + p.x, 0) / army.length;
          const cy = army.reduce((a, p) => a + p.y, 0) / army.length;
          const before = Math.max(Math.abs(ownKing.x - cx), Math.abs(ownKing.y - cy));
          const after = Math.max(Math.abs(m.to.x - cx), Math.abs(m.to.y - cy));
          score += (before - after) * 15;
        }
      }
    }

    consider(m, score);
  }

  if (!tied.length) return moves[Math.floor(rng() * moves.length)]!;
  return pickTied(tied, rng);
}

function scoreStyledMove(
  s: WorldState,
  me: string,
  m: MovePick,
  style: SmartStyle,
): number {
  const myK = kingOf(s, me);
  if (!myK) return -Infinity;
  const mine = piecesOf(s, me);
  const kings = nearbyEnemyKings(s, me, myK);
  const target = nearestKing(myK, kings);
  const piece = s.pieces.get(m.pieceId)!;
  const from = { x: piece.x, y: piece.y };
  const gain = m.capture !== null ? VALUE[s.pieces.get(m.capture)!.type] : 0;
  return withMove(s, m, () => {
    for (const k of kings) {
      if (isInCheck(s, k.owner) && !hasLegalMove(s, k.owner)) return 1e6;
    }
    const exp = exposure(s, me, mine);
    let sc = gain * style.gain - exp * style.exposure;
    if (piece.type !== 'K') {
      const atk = attackers(s, m.to, me);
      if (atk.length) {
        const cheapest = Math.min(...atk.map((a) => (a.type === 'K' ? 100 : VALUE[a.type])));
        const defended = attackers(s, m.to, ANY).some((q) => q.owner === me && q.id !== piece.id);
        const loss = defended ? Math.max(0, VALUE[piece.type] - cheapest) : VALUE[piece.type];
        if (loss >= gain && loss > 0) sc -= (1_000 + loss * 80) * style.hangMult;
      }
    }
    if (target) {
      sc += pressure(s, me, target) * style.pressure;
      if (piece.type !== 'K') {
        const before = chebyshev(from, target);
        const after = chebyshev(m.to, target);
        const progress = before - after;
        const rear = armyRearDistTo(s, me, target);
        // Advance the lagging wing; don't let a scout race ahead alone.
        if (progress > 0 && before >= rear - 1) sc += progress * style.approach * 3 + style.cohesion;
        else if (progress > 0 && rear - before >= 3) sc -= progress * style.cohesion;
        else if (progress > 0) sc += progress * style.approach;
        const formDist = chebyshev(m.to, myK);
        if (formDist > 6) sc -= (formDist - 6) * style.cohesion;
        const fromOwn = chebyshev(from, myK);
        if (fromOwn > 6 && chebyshev(m.to, myK) < fromOwn) sc += style.cohesion * 2;
      }
    }
    let enemyPressure = 0;
    for (const k of kings) enemyPressure = Math.max(enemyPressure, pressure(s, k.owner, myK));
    sc -= enemyPressure * style.enemyPressure;
    if (piece.type === 'K') sc -= 1;
    if (style.checkBonus && deliversCheck(s, me, m, kings)) sc += style.checkBonus;
    return sc;
  });
}

function pickTopN(scored: { m: MovePick; score: number }[], topN: number, rng: () => number): MovePick {
  scored.sort((a, b) => b.score - a.score);
  const floor = scored[Math.min(topN, scored.length) - 1]!.score;
  const pool = scored.filter((x) => x.score + 1e-9 >= floor).map((x) => x.m);
  return pickTied(pool, rng);
}

/**
 * Eval strategy: material − exposure + pressure on one target King − pressure on own King + mild approach +
 * cohesion; mate = +∞. Personalities (`brawler` / `turtle` / `trickster`) reuse this search with different weights.
 */
export function pickSmart(s: WorldState, me: string, rng: () => number = Math.random, movesOf: MoveSource = allMoves): MovePick | null {
  return pickEval(s, me, rng, STYLES.smart, movesOf);
}

export function pickEval(
  s: WorldState,
  me: string,
  rng: () => number = Math.random,
  style: SmartStyle = STYLES.smart,
  movesOf: MoveSource = allMoves,
): MovePick | null {
  const myK = kingOf(s, me);
  if (!myK) return null;
  const moves = movesOf(s, me);
  if (!moves.length) return null;
  const scored = moves.map((m) => ({ m, score: scoreStyledMove(s, me, m, style) }));
  return pickTopN(scored, style.topN, rng);
}

/** Score a placement the same way styled eval scores a quiet gain (ghost piece on board). */
function scorePlace(
  s: WorldState,
  me: string,
  type: PieceType,
  to: Cell,
  style: SmartStyle = STYLES.smart,
): number {
  const myK = kingOf(s, me);
  if (!myK) return -Infinity;
  const kings = nearbyEnemyKings(s, me, myK);
  const target = nearestKing(myK, kings);
  const ghost: Piece = { id: -2, owner: me, type, x: to.x, y: to.y, fresh: false };
  s.pieces.set(ghost.id, ghost);
  s.board.set(cellKey(to.x, to.y), ghost.id);
  try {
    for (const k of kings) {
      if (isInCheck(s, k.owner) && !hasLegalMove(s, k.owner)) return 1e6;
    }
    let sc = VALUE[type] * style.gain;
    const atk = attackers(s, to, me);
    if (atk.length) {
      const cheapest = Math.min(...atk.map((a) => (a.type === 'K' ? 100 : VALUE[a.type])));
      const defended = attackers(s, to, ANY).some((q) => q.owner === me && q.id !== ghost.id);
      const loss = defended ? Math.max(0, VALUE[type] - cheapest) : VALUE[type];
      sc -= loss * style.exposure;
    }
    if (target) sc += pressure(s, me, target) * style.pressure;
    let enemyPressure = 0;
    for (const k of kings) enemyPressure = Math.max(enemyPressure, pressure(s, k.owner, myK));
    sc -= enemyPressure * style.enemyPressure;
    return sc;
  } finally {
    s.board.delete(cellKey(to.x, to.y));
    s.pieces.delete(ghost.id);
  }
}

/**
 * The action of a reference opponent for its turn, or null when it has none.
 * A mate raid is free material that disappears when someone else is quicker, so the eval styles take from it first,
 * the best-scored piece (the Queen) first; otherwise they weigh placements against moves.
 */
export function referenceAction(
  name: ReferenceName,
  s: WorldState,
  playerId: string,
  rng: () => number = Math.random,
  movesOf: MoveSource = allMoves,
): Action | null {
  if (isEvalStyle(name)) {
    const style = STYLES[name];
    const raidTakes = legalPlacements(s, playerId).filter((p) => placeSource(s, playerId, p.type)?.kind === 'raid');
    if (raidTakes.length) {
      const best = raidTakes
        .map(({ type, to }) => ({ type, to, score: scorePlace(s, playerId, type, to, style) }))
        .sort((a, b) => b.score - a.score)[0]!;
      return { kind: 'place', type: best.type, to: best.to };
    }
    const scored: { action: Action; score: number }[] = [];
    for (const { type, to } of legalPlacements(s, playerId)) {
      scored.push({ action: { kind: 'place', type, to }, score: scorePlace(s, playerId, type, to, style) });
    }
    for (const m of movesOf(s, playerId)) {
      scored.push({ action: { kind: 'move', ...m }, score: scoreStyledMove(s, playerId, m, style) });
    }
    if (!scored.length) return null;
    scored.sort((a, b) => b.score - a.score);
    const floor = scored[Math.min(style.topN, scored.length) - 1]!.score;
    const pool = scored.filter((x) => x.score + 1e-9 >= floor).map((x) => x.action);
    return pool[Math.floor(rng() * pool.length)]!;
  }
  const place = pickPlaceGreedy(s, playerId);
  if (place) return place;
  const move = pickPack(s, playerId, rng, movesOf);
  return move ? { kind: 'move', ...move } : null;
}
