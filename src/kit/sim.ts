// Copyright 2026 Andrius Jaškauskas
// SPDX-License-Identifier: Apache-2.0
import {
  applyEvent,
  captureIdAt,
  captureRecruits,
  checkMove,
  checkPlace,
  collectCheckTimeouts,
  collectRaidCloses,
  collectStalls,
  collectZoneShrink,
  createWorld,
  findSpawn,
  legalPlacements,
  makeConfig,
  materialScores,
  newPlayer,
  placeSource,
  settleEvents,
  warlordStack,
  type GameEvent,
  type Piece,
  type PieceType,
  type Snapshot,
  type WorldConfig,
  type WorldState,
  toSnapshot,
  endReasonOf,
} from '../index.js';
import { allMoves, type Action, type MovePick } from './helpers.js';
import { fixtureByName, fixtureRadius, type Fixture } from './fixtures.js';

/** What a bot is shown on its turn. */
export interface TurnView {
  /** The whole board. A bot may look at it freely and must not change it. */
  state: WorldState;
  /** The bot's own army id. */
  me: string;
  /** Turn counter of the game: one per cycle. */
  turn: number;
  /** Every legal move of the army. */
  moves: MovePick[];
  /** Every legal placement of the army (a capture-recruit or a take from a mate raid). */
  places: { type: PieceType; to: { x: number; y: number } }[];
  /** A seeded random source: the same seed gives the same game. */
  rng: () => number;
}

/** A bot: look at the turn, answer with an action, or null to pass. */
export type Bot = (view: TurnView) => Action | null | Promise<Action | null>;

export interface Participant {
  name: string;
  bot: Bot;
}

/** One line of a JSONL recording. */
export type RecordLine =
  | { type: 'start'; seed: number; fixture: string | null; config: WorldConfig; armies: { id: string; name: string }[] }
  | { type: 'batch'; turn: number; actor: string | null; events: GameEvent[] }
  | { type: 'rejected'; turn: number; actor: string; reason: string }
  | { type: 'end'; result: GameResult };

export interface ArmyResult {
  id: string;
  name: string;
  alive: boolean;
  captures: number;
  mates: number;
  material: number;
  /** Turn on which the army left the board; null while it stands. */
  endedAt: number | null;
  /** Why it left (`mate`, `surrender`, ...), null while it stands. */
  endReason: string | null;
  /** Actions the rules refused. */
  rejected: number;
}

export interface GameResult {
  seed: number;
  fixture: string | null;
  turns: number;
  /** The last army standing, or null when the turn cap ended the game. */
  winner: string | null;
  armies: ArmyResult[];
}

export interface GameOptions {
  seed?: number;
  /** A fixed starting position (a fixture or its name); needs exactly one spot per participant. Absent: the world's own spawn rule. */
  fixture?: Fixture | string;
  /** The game ends after this many cycles. Default 300. */
  maxTurns?: number;
  config?: Partial<WorldConfig>;
  /** Called with every record line as it happens (a JSONL recorder writes each as one line). */
  record?: (line: RecordLine) => void;
}

/** A small seeded random source (mulberry32). */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const START = 1_000_000;

/**
 * Plays one game to the end: every army spawns, then each cycle the clock advances, the world's housekeeping runs and
 * every army that is ready is asked for its action. Deterministic for a given seed, fixture and set of bots.
 */
export async function runGame(participants: Participant[], opts: GameOptions = {}): Promise<GameResult> {
  if (participants.length < 2) throw new Error('a game needs at least two armies');
  const seed = opts.seed ?? 1;
  const maxTurns = opts.maxTurns ?? 300;
  const fixture = typeof opts.fixture === 'string' ? fixtureByName(opts.fixture) : opts.fixture;
  if (fixture && fixture.spots.length !== participants.length) {
    throw new Error(`fixture "${fixture.name}" has ${fixture.spots.length} spots for ${participants.length} armies`);
  }
  const config = makeConfig(opts.config);
  const s = createWorld(config);
  const emit = opts.record ?? (() => {});
  let now = START;
  let turn = 0;
  let nextPieceId = 1;
  const ids = participants.map((_, i) => `a${i}`);
  const rngs = participants.map((_, i) => seededRandom(seed * 1009 + i));
  const rejected = new Map<string, number>(ids.map((id) => [id, 0]));
  const ends = new Map<string, { turn: number; reason: string }>();

  const commit = (events: GameEvent[], actor: string | null) => {
    settleEvents(s, now, events, actor);
    for (const e of events) {
      const reason = endReasonOf(e);
      if (reason && 'playerId' in e) ends.set(e.playerId, { turn, reason });
    }
    if (events.length) emit({ type: 'batch', turn, actor, events });
  };

  emit({ type: 'start', seed, fixture: fixture?.name ?? null, config, armies: participants.map((p, i) => ({ id: ids[i]!, name: p.name })) });

  if (fixture) {
    // The zone must hold every formation before the first one is placed.
    const radius = fixtureRadius(fixture, config);
    if (radius !== s.radius) commit([{ type: 'zone', radius }], null);
  }
  participants.forEach((p, i) => {
    const player = newPlayer(ids[i]!, p.name, '#888888', { kind: 'agent' });
    const events: GameEvent[] = [];
    const spot = fixture ? { ...fixture.spots[i]!, radius: s.radius } : findSpawn(s);
    if (spot.radius !== s.radius) events.push({ type: 'zone', radius: spot.radius });
    const pieces: Piece[] = warlordStack(spot.x, spot.y).map((c) => ({
      ...c,
      id: nextPieceId++,
      owner: player.id,
      fresh: c.type === 'P',
    }));
    events.push({ type: 'spawned', resumed: false, player: { ...player, alive: true, spawnedAt: now }, pieces });
    commit(events, null);
  });

  const alive = () => [...s.players.values()].filter((p) => p.alive);
  while (turn < maxTurns && alive().length > 1) {
    turn++;
    now += config.cooldownMs;
    const housekeeping: GameEvent[] = [];
    collectStalls(s, now, housekeeping);
    collectCheckTimeouts(s, now, housekeeping);
    collectZoneShrink(s, housekeeping);
    collectRaidCloses(s, now, housekeeping);
    commit(housekeeping, null);

    for (const [i, p] of participants.entries()) {
      const id = ids[i]!;
      const pl = s.players.get(id)!;
      if (!pl.alive || now < pl.readyAt) continue;
      const view: TurnView = {
        state: s,
        me: id,
        turn,
        moves: allMoves(s, id),
        places: legalPlacements(s, id),
        rng: rngs[i]!,
      };
      const action = await p.bot(view);
      if (!action) continue;
      const events = applyAction(s, id, action, now, () => nextPieceId++);
      if (typeof events === 'string') {
        rejected.set(id, rejected.get(id)! + 1);
        emit({ type: 'rejected', turn, actor: id, reason: events });
        continue;
      }
      commit(events, id);
    }
  }

  const scores = materialScores(s);
  const standing = alive();
  const result: GameResult = {
    seed,
    fixture: fixture?.name ?? null,
    turns: turn,
    winner: standing.length === 1 ? standing[0]!.id : null,
    armies: participants.map((p, i) => {
      const id = ids[i]!;
      const pl = s.players.get(id)!;
      return {
        id,
        name: p.name,
        alive: pl.alive,
        captures: pl.captures,
        mates: pl.mates,
        material: scores.get(id) ?? 0,
        endedAt: ends.get(id)?.turn ?? null,
        endReason: ends.get(id)?.reason ?? null,
        rejected: rejected.get(id)!,
      };
    }),
  };
  emit({ type: 'end', result });
  return result;
}

/** The events of one action, or the rule that refuses it. */
function applyAction(s: WorldState, id: string, action: Action, now: number, newId: () => number): GameEvent[] | string {
  if (action.kind === 'move') {
    const p = s.pieces.get(action.pieceId);
    if (!p) return 'illegal_move';
    const capture = captureIdAt(s, p, action.to);
    const reason = checkMove(s, id, action.pieceId, action.to, capture, now);
    if (reason) return reason;
    const victim = capture !== null ? s.pieces.get(capture) : undefined;
    return [
      {
        type: 'moved',
        playerId: id,
        pieceId: p.id,
        from: { x: p.x, y: p.y },
        to: action.to,
        captured: capture,
        capturedOwner: victim?.owner,
        capturedType: victim?.type,
        recruit: victim ? captureRecruits(s, id, victim) : undefined,
        at: now,
      },
    ];
  }
  const reason = checkPlace(s, id, action.type, action.to, now);
  if (reason) return reason;
  const source = placeSource(s, id, action.type);
  if (!source) return 'no_pending_place';
  // A recruited or raided pawn is a fresh pawn: it keeps its 2-cell first step.
  const piece: Piece = { id: newId(), owner: id, type: action.type, x: action.to.x, y: action.to.y, fresh: action.type === 'P' };
  const events: GameEvent[] = [
    source.kind === 'raid'
      ? { type: 'placed', playerId: id, piece, kind: 'raid', raidId: source.raidId, at: now }
      : { type: 'placed', playerId: id, piece, kind: 'recruit', at: now },
  ];
  if (source.kind === 'raid') {
    // The take that empties the pool closes the raid in the same batch.
    const raid = s.raids.find((r) => r.id === source.raidId)!;
    const left = Object.values(raid.pool).reduce((n, c) => n + c, 0) - 1;
    if (left === 0) events.push({ type: 'raidClosed', raidId: raid.id, at: now, reason: 'empty' });
  }
  return events;
}

/** Rebuilds the final state of a recorded game from its JSONL lines. */
export function replay(lines: RecordLine[]): { state: WorldState; snapshot: Snapshot; result: GameResult | null } {
  const start = lines.find((l): l is Extract<RecordLine, { type: 'start' }> => l.type === 'start');
  if (!start) throw new Error('recording has no start line');
  const state = createWorld(start.config);
  let result: GameResult | null = null;
  for (const l of lines) {
    if (l.type === 'batch') for (const e of l.events) applyEvent(state, e);
    else if (l.type === 'end') result = l.result;
  }
  return { state, snapshot: toSnapshot(state), result };
}
