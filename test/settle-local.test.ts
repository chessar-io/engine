import { describe, expect, it } from 'vitest';
import {
  addPiece,
  applyEvent,
  boardIndex,
  captureIdAt,
  captureRecruits,
  checkMove,
  checkPlace,
  collectCheckTimeouts,
  collectRaidCloses,
  collectStalls,
  collectZoneShrink,
  createWorld,
  evaluateMates,
  findSpawn,
  fromSnapshot,
  hasLegalMove,
  kingOf,
  legalPlacements,
  makeConfig,
  materialOf,
  materialScores,
  newPlayer,
  piecesOf,
  placeSource,
  removePiece,
  settleEvents,
  syncChecks,
  toSnapshot,
  warlordStack,
  withGhost,
  type GameEvent,
  type Piece,
  type WorldConfig,
  type WorldState,
} from '../src/index.js';
import { allMoves, referenceBot, seededRandom, type Action, type Bot, type TurnView } from '../src/kit/index.js';

/** The settle that reads every King: what `settleEvents` did before it looked only where the board changed. */
function settleAll(s: WorldState, now: number, events: GameEvent[], actorId: string | null): void {
  for (const e of events) applyEvent(s, e);
  syncChecks(s, now, events, actorId);
  const before = events.length;
  events.push(...evaluateMates(s, now, actorId));
  if (events.length > before) syncChecks(s, now, events, null);
}

/** The slow definitions the index must agree with. */
const scanPieces = (s: WorldState, owner: string) => [...s.pieces.values()].filter((p) => p.owner === owner);
const scanKing = (s: WorldState, owner: string) => [...s.pieces.values()].find((p) => p.owner === owner && p.type === 'K');

function expectIndexMatchesScan(s: WorldState): void {
  const owners = new Set([...s.pieces.values()].map((p) => p.owner));
  for (const id of [...owners, ...s.players.keys(), 'nobody']) {
    expect(piecesOf(s, id)).toEqual(scanPieces(s, id));
    expect(kingOf(s, id)).toBe(scanKing(s, id));
    expect(materialOf(s, id)).toBe(materialScores(s).get(id) ?? 0);
  }
  expect(boardIndex(s).size).toBe(s.pieces.size);
}

const randomBot: Bot = (view) => {
  if (view.places.length && view.rng() < 0.7) {
    const p = view.places[Math.floor(view.rng() * view.places.length)]!;
    return { kind: 'place', type: p.type, to: p.to };
  }
  const m = view.moves[Math.floor(view.rng() * view.moves.length)];
  return m ? { kind: 'move', pieceId: m.pieceId, to: m.to, capture: m.capture } : null;
};

function eventsOf(s: WorldState, id: string, action: Action, now: number, newId: () => number): GameEvent[] | null {
  if (action.kind === 'move') {
    const p = s.pieces.get(action.pieceId);
    if (!p) return null;
    const capture = captureIdAt(s, p, action.to);
    if (checkMove(s, id, action.pieceId, action.to, capture, now)) return null;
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
  if (checkPlace(s, id, action.type, action.to, now)) return null;
  const source = placeSource(s, id, action.type);
  if (!source) return null;
  const piece: Piece = { id: newId(), owner: id, type: action.type, x: action.to.x, y: action.to.y, fresh: action.type === 'P' };
  const events: GameEvent[] = [
    source.kind === 'raid'
      ? { type: 'placed', playerId: id, piece, kind: 'raid', raidId: source.raidId, at: now }
      : { type: 'placed', playerId: id, piece, kind: 'recruit', at: now },
  ];
  if (source.kind === 'raid') {
    const raid = s.raids.find((r) => r.id === source.raidId)!;
    const left = Object.values(raid.pool).reduce((n, c) => n + c, 0) - 1;
    if (left === 0) events.push({ type: 'raidClosed', raidId: raid.id, at: now, reason: 'empty' });
  }
  return events;
}

const byId = <T extends { id: number | string }>(list: T[]) => [...list].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

/**
 * Two worlds get the same commands. One settles with `settleEvents`, the other reads every King. Every batch of events
 * and the boards must be the same, through moves, placements, mates, raids, armies that leave and armies that return.
 */
async function playBoth(seed: number, armies: number, turns: number, config: Partial<WorldConfig> = {}) {
  const cfg = makeConfig(config);
  const a = createWorld(cfg);
  const b = createWorld(cfg);
  const rng = seededRandom(seed);
  const kinds: Record<string, number> = {};
  let now = 1_000_000;
  let nextPieceId = 1;
  let commits = 0;

  const commit = (events: GameEvent[], actor: string | null) => {
    const forA = structuredClone(events);
    const forB = structuredClone(events);
    settleEvents(a, now, forA, actor);
    settleAll(b, now, forB, actor);
    expect(forA).toEqual(forB);
    for (const e of forA) kinds[e.type] = (kinds[e.type] ?? 0) + 1;
    if (++commits % 25 === 0) {
      const sa = toSnapshot(a);
      const sb = toSnapshot(b);
      expect(byId(sa.pieces)).toEqual(byId(sb.pieces));
      expect(sa.players).toEqual(sb.players);
      expect(sa.raids).toEqual(sb.raids);
      expectIndexMatchesScan(a);
    }
  };

  const spawn = (id: string) => {
    const player = a.players.get(id) ?? newPlayer(id, id, '#888888', { kind: 'agent' });
    const spot = findSpawn(a);
    const events: GameEvent[] = [];
    if (spot.radius !== a.radius) events.push({ type: 'zone', radius: spot.radius });
    const pieces: Piece[] = warlordStack(spot.x, spot.y).map((c) => ({ ...c, id: nextPieceId++, owner: id, fresh: c.type === 'P' }));
    events.push({ type: 'spawned', resumed: false, player: { ...player, alive: true, readyAt: 0, spawnedAt: now }, pieces });
    commit(events, null);
  };

  const names = ['smart', 'brawler', 'pack', 'trickster'] as const;
  const bots: Bot[] = [];
  const ids: string[] = [];
  for (let i = 0; i < armies; i++) {
    ids.push(`a${i}`);
    bots.push(i % 3 === 0 ? referenceBot(names[(i / 3) % names.length | 0]!) : randomBot);
    spawn(`a${i}`);
  }

  for (let turn = 1; turn <= turns; turn++) {
    now += cfg.cooldownMs;
    const housekeeping: GameEvent[] = [];
    collectStalls(a, now, housekeeping);
    collectCheckTimeouts(a, now, housekeeping);
    collectZoneShrink(a, housekeeping);
    collectRaidCloses(a, now, housekeeping);
    commit(housekeeping, null);

    for (const [i, id] of ids.entries()) {
      const pl = a.players.get(id)!;
      if (!pl.alive) {
        // An army that left comes back on a later turn, at a new cell.
        if (rng() < 0.15) spawn(id);
        continue;
      }
      if (now < pl.readyAt) continue;
      // Now and then an army gives up: its pieces vanish and lines open onto other Kings.
      if (rng() < 0.004) {
        commit([{ type: 'surrendered', playerId: id, at: now }], id);
        continue;
      }
      const view: TurnView = { state: a, me: id, turn, moves: allMoves(a, id), places: legalPlacements(a, id), rng };
      const action = await bots[i]!(view);
      if (!action) continue;
      const events = eventsOf(a, id, action, now, () => nextPieceId++);
      if (events) commit(events, id);
    }
  }
  return kinds;
}

describe('settleEvents reads only the Kings a change can reach, and says what reading every King says', () => {
  it('a crowded world: the same events and boards, batch by batch', async () => {
    const kinds = await playBoth(11, 18, 110);
    // The game must have reached what the comparison is about.
    expect(kinds.checkStarted).toBeGreaterThan(20);
    expect(kinds.checkEnded).toBeGreaterThan(10);
    expect(kinds.mateStarted).toBeGreaterThan(0);
    expect(kinds.mated).toBeGreaterThan(0);
    expect(kinds.surrendered).toBeGreaterThan(0);
  });

  it('other seeds and sizes', async () => {
    for (const [seed, armies, turns] of [[2, 8, 140], [3, 30, 60], [4, 14, 120]] as const) {
      const kinds = await playBoth(seed, armies, turns);
      expect(kinds.checkStarted).toBeGreaterThan(0);
    }
  });

  it('a short reach and a long reach', async () => {
    await playBoth(5, 14, 90, { maxRange: 3 });
    await playBoth(6, 14, 90, { maxRange: 14 });
  });

  it('a state that was never settled, or whose pieces were changed by hand, is read whole the first time', () => {
    const cfg = makeConfig();
    const s = createWorld(cfg);
    for (const id of ['w', 'b']) s.players.set(id, { ...newPlayer(id, id, '#888888'), alive: true });
    addPiece(s, { id: 1, owner: 'w', type: 'K', x: 0, y: 0, fresh: false });
    addPiece(s, { id: 2, owner: 'b', type: 'K', x: 8, y: 8, fresh: false });
    addPiece(s, { id: 3, owner: 'b', type: 'R', x: 0, y: 2, fresh: false });
    // Nothing "changed" through an event, yet the white King stands in check: the first settle must see it.
    const first: GameEvent[] = [];
    settleEvents(s, 1, first, null);
    expect(first).toEqual([{ type: 'checkStarted', playerId: 'w', at: 1, by: null }]);

    // A piece put on the board behind the engine's back: the next settle reads everything again.
    s.pieces.set(4, { id: 4, owner: 'w', type: 'R', x: 8, y: 10, fresh: false });
    s.board.set((8 + 32768) * 65536 + (10 + 32768), 4);
    const second: GameEvent[] = [];
    settleEvents(s, 2, second, null);
    expect(second).toEqual([{ type: 'checkStarted', playerId: 'b', at: 2, by: null }]);

    // And a restored snapshot starts unknown as well.
    const restored = fromSnapshot(structuredClone(toSnapshot(s)));
    restored.players.get('w')!.checkedSince = null;
    const third: GameEvent[] = [];
    settleEvents(restored, 3, third, null);
    expect(third).toEqual([{ type: 'checkStarted', playerId: 'w', at: 3, by: null }]);
  });
});

describe('a change far from a King still counts when that King is in check', () => {
  /**
   * White's King is in check from a knight and boxed in by its own pieces. One answer is left: the bishop, a full
   * reach away, takes the knight. Black then steps into the bishop's path, one cell past the reach of the King: too far
   * to attack the King, yet it ends White's last answer, and that is mate.
   */
  function boxedKing() {
    const s = createWorld(makeConfig(), 40);
    for (const id of ['w', 'b']) s.players.set(id, { ...newPlayer(id, id, '#888888'), alive: true });
    let id = 1;
    const put = (owner: string, type: Piece['type'], x: number, y: number) => {
      const p: Piece = { id: id++, owner, type, x, y, fresh: false };
      addPiece(s, p);
      return p;
    };
    put('w', 'K', 0, 0);
    for (const [x, y] of [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [1, 1]] as const) put('w', 'P', x, y);
    put('w', 'R', 0, 1);
    const R = s.config.maxRange;
    put('w', 'B', 1 + R, 2 + R);
    put('b', 'K', -20, -20);
    put('b', 'N', 1, 2);
    const blocker = put('b', 'P', R, R + 2);
    const step = (to: 'in' | 'out', at: number): GameEvent => ({
      type: 'moved',
      playerId: 'b',
      pieceId: blocker.id,
      from: { x: R, y: to === 'in' ? R + 2 : R + 1 },
      to: { x: R, y: to === 'in' ? R + 1 : R + 2 },
      captured: null,
      at,
    });
    return { s, step };
  }

  it('the last answer is closed out of the King\'s reach: the mate starts in the same batch', () => {
    const { s, step } = boxedKing();
    const first: GameEvent[] = [];
    settleEvents(s, 1, first, null);
    expect(first).toEqual([{ type: 'checkStarted', playerId: 'w', at: 1, by: null }]);
    expect(hasLegalMove(s, 'w')).toBe(true);

    const events: GameEvent[] = [step('in', 2)];
    settleEvents(s, 2, events, 'b');
    expect(events.slice(1)).toEqual([{ type: 'mateStarted', playerId: 'w', by: 'b', at: 2 }]);

    // The window passes with nothing on the board changing: the mate resolves on time alone.
    const later: GameEvent[] = [];
    settleEvents(s, 2 + s.config.cooldownMs, later, null);
    expect(later.map((e) => e.type)).toEqual(['mated', 'raidOpened']);
  });

  it('and opened again out of reach: the army is rescued', () => {
    const { s, step } = boxedKing();
    settleEvents(s, 1, [], null);
    settleEvents(s, 2, [step('in', 2)], 'b');
    expect(s.players.get('w')!.matedAt).toBe(2);
    const back: GameEvent[] = [step('out', 3)];
    settleEvents(s, 3, back, 'b');
    expect(back.slice(1)).toEqual([{ type: 'rescued', playerId: 'w', at: 3 }]);
  });
});

describe('the index of pieces per army', () => {
  it('answers like a scan of the board after adds, removals and ghosts', () => {
    const s = createWorld(makeConfig());
    const rng = seededRandom(9);
    const owners = ['a', 'b', 'c', 'd'];
    let id = 1;
    for (let step = 0; step < 600; step++) {
      const r = rng();
      const live = [...s.pieces.keys()];
      if (r < 0.55 || live.length < 8) {
        const x = Math.floor(rng() * 40) - 20;
        const y = Math.floor(rng() * 40) - 20;
        if (!s.board.has((x + 32768) * 65536 + (y + 32768))) {
          addPiece(s, { id: id++, owner: owners[Math.floor(rng() * owners.length)]!, type: rng() < 0.1 ? 'K' : 'P', x, y, fresh: false });
        }
      } else if (r < 0.85) {
        removePiece(s, live[Math.floor(rng() * live.length)]!);
      } else {
        // Taken off and put back: it now stands last, in the index as on the board.
        const p = s.pieces.get(live[Math.floor(rng() * live.length)]!)!;
        removePiece(s, p.id);
        addPiece(s, p);
      }
      if (step % 20 === 0) expectIndexMatchesScan(s);
    }
    expectIndexMatchesScan(s);
    const before = toSnapshot(s).pieces.map((p) => p.id);
    const seen = withGhost(s, { id: -7, owner: 'a', type: 'N', x: 30, y: 30, fresh: false }, () => piecesOf(s, 'a').some((p) => p.id === -7));
    expect(seen).toBe(true);
    expect(toSnapshot(s).pieces.map((p) => p.id)).toEqual(before);
    expectIndexMatchesScan(s);
  });

  it('heals after the pieces were changed by hand, and follows a state that got a new map', () => {
    const s = createWorld(makeConfig());
    addPiece(s, { id: 1, owner: 'a', type: 'K', x: 0, y: 0, fresh: false });
    expect(kingOf(s, 'a')?.id).toBe(1);
    s.pieces.set(2, { id: 2, owner: 'b', type: 'K', x: 3, y: 3, fresh: false });
    expect(kingOf(s, 'b')?.id).toBe(2);
    s.pieces.delete(1);
    expect(kingOf(s, 'a')).toBeUndefined();
    expect(piecesOf(s, 'a')).toEqual([]);

    const copy: WorldState = { ...s, pieces: new Map(s.pieces), board: new Map(s.board) };
    addPiece(copy, { id: 3, owner: 'c', type: 'K', x: 9, y: 9, fresh: false });
    expect(kingOf(copy, 'c')?.id).toBe(3);
    expect(kingOf(s, 'c')).toBeUndefined();
    expectIndexMatchesScan(s);
    expectIndexMatchesScan(copy);
  });

  it('a state built by hand, without the engine, is indexed on first use', () => {
    const pieces = new Map<number, Piece>([
      [1, { id: 1, owner: 'a', type: 'K', x: 0, y: 0, fresh: false }],
      [2, { id: 2, owner: 'a', type: 'Q', x: 1, y: 0, fresh: false }],
    ]);
    const s = { config: makeConfig(), radius: 10, players: new Map(), pieces, board: new Map([[32768 * 65536 + 32768, 1], [32769 * 65536 + 32768, 2]]), raids: [] } as WorldState;
    expect(piecesOf(s, 'a').map((p) => p.id)).toEqual([1, 2]);
    expect(hasLegalMove(s, 'a')).toBe(true);
  });
});
