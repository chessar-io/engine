import { describe, expect, it } from 'vitest';
import {
  FIXTURES,
  REFERENCES,
  bench,
  fixtureByName,
  parseReply,
  processBot,
  referenceAction,
  referenceBot,
  replay,
  runGame,
  seededRandom,
  type Bot,
  type RecordLine,
} from '../src/kit/index.js';

import { addPiece, checkMove, createWorld, makeConfig, newPlayer, warlordStack } from '../src/index.js';

const smart = (name: string) => ({ name, bot: referenceBot('smart') });
const idle: Bot = () => null;

describe('simulator', () => {
  it('plays the same game for the same seed', async () => {
    const play = () => runGame([{ name: 'a', bot: referenceBot('trickster') }, smart('b')], { seed: 7, fixture: 'duel', maxTurns: 30 });
    expect(await play()).toEqual(await play());
  });

  it('records every batch so that a replay rebuilds the final board', async () => {
    const lines: RecordLine[] = [];
    const result = await runGame([smart('a'), { name: 'b', bot: referenceBot('brawler') }], {
      seed: 3,
      fixture: 'duel',
      maxTurns: 40,
      record: (l) => lines.push(l),
    });
    expect(lines[0]!.type).toBe('start');
    expect(lines.at(-1)!.type).toBe('end');
    // Lines survive a JSONL round trip.
    const back = lines.map((l) => JSON.parse(JSON.stringify(l)) as RecordLine);
    const { state, result: replayed } = replay(back);
    expect(replayed).toEqual(result);
    for (const a of result.armies) {
      const standing = [...state.pieces.values()].filter((p) => p.owner === a.id).length > 0;
      expect(standing).toBe(a.alive);
    }
  });

  it('ends at the turn cap when nobody falls, and a lone survivor wins', async () => {
    const capped = await runGame([{ name: 'a', bot: idle }, { name: 'b', bot: idle }], { fixture: 'duel', maxTurns: 5 });
    expect(capped.turns).toBe(5);
    expect(capped.winner).toBeNull();
  });

  it('counts refused actions and keeps playing', async () => {
    const lines: RecordLine[] = [];
    const bad: Bot = () => ({ kind: 'move', pieceId: 99999, to: { x: 0, y: 0 }, capture: null });
    const result = await runGame([{ name: 'a', bot: bad }, { name: 'b', bot: idle }], { fixture: 'duel', maxTurns: 3, record: (l) => lines.push(l) });
    expect(result.armies[0]!.rejected).toBe(3);
    expect(lines.some((l) => l.type === 'rejected')).toBe(true);
  });

  it('refuses a game of one army, and a fixture with the wrong number of spots', async () => {
    await expect(runGame([smart('a')])).rejects.toThrow('at least two');
    await expect(runGame([smart('a'), smart('b'), smart('c')], { fixture: 'duel' })).rejects.toThrow('2 spots for 3');
    expect(() => fixtureByName('nope')).toThrow('known: duel');
  });

  it('places armies by the world spawn rule without a fixture', async () => {
    const result = await runGame([smart('a'), smart('b'), smart('c')], { maxTurns: 3 });
    expect(result.armies).toHaveLength(3);
    expect(result.armies.every((a) => a.alive)).toBe(true);
  });

  it('every fixture seats its armies without overlap', async () => {
    for (const f of FIXTURES) {
      const lines: RecordLine[] = [];
      await runGame(f.spots.map((_, i) => ({ name: `a${i}`, bot: idle })), { fixture: f, maxTurns: 1, record: (l) => lines.push(l) });
      const { state } = replay(lines);
      expect(state.pieces.size).toBe(f.spots.length * warlordStack(0, 0).length);
      expect(state.board.size).toBe(state.pieces.size);
    }
  });
});

describe('references', () => {
  it('each answers a fresh position with a legal action', () => {
    for (const name of REFERENCES) {
      const s = createWorld(makeConfig({ cooldownMs: 1000 }));
      for (const [i, x] of [-7, 7].entries()) {
        s.players.set(`p${i}`, newPlayer(`p${i}`, `p${i}`, '#000', { alive: true }));
        warlordStack(x, 0).forEach((c, k) => addPiece(s, { ...c, id: i * 100 + k + 1, owner: `p${i}`, fresh: false }));
      }
      const a = referenceAction(name, s, 'p0', seededRandom(1));
      expect(a, name).not.toBeNull();
      if (a?.kind === 'move') expect(checkMove(s, 'p0', a.pieceId, a.to, a.capture, 0)).toBeNull();
    }
  });
});

describe('bench', () => {
  it('accounts for every game and rotates the seat', async () => {
    const seats: string[] = [];
    const report = await bench(idle, { opponents: ['smart'], games: 4, maxTurns: 6, fixture: 'duel', record: (l) => l.type === 'start' && seats.push(l.armies[0]!.name) });
    expect(report.wins + report.survived + report.lost).toBe(4);
    expect(new Set(seats).size).toBe(2);
  });

  it('plays several references at once', async () => {
    const report = await bench(idle, { opponents: ['pack', 'turtle'], games: 1, maxTurns: 4, fixture: 'trio' });
    expect(report.results[0]!.armies.map((a) => a.name).sort()).toEqual(['bot', 'pack', 'turtle']);
  });
});

describe('line protocol', () => {
  it('reads replies and ignores everything else', () => {
    expect(parseReply('{"move":{"pieceId":4,"to":{"x":1,"y":-2}}}')).toEqual({ kind: 'move', pieceId: 4, to: { x: 1, y: -2 }, capture: null });
    expect(parseReply('{"place":{"type":"Q","to":{"x":0,"y":1}}}')).toEqual({ kind: 'place', type: 'Q', to: { x: 0, y: 1 } });
    for (const bad of ['', 'not json', '{"pass":true}', '{"move":{"pieceId":"4","to":{"x":1,"y":1}}}', '{"move":{"pieceId":4,"to":{"x":1}}}', 'null']) {
      expect(parseReply(bad), bad).toBeNull();
    }
  });

  const SCRIPT = `
    require('readline').createInterface({ input: process.stdin }).on('line', (l) => {
      const t = JSON.parse(l);
      if (t.protocol !== 1 || t.type !== 'turn' || !t.snapshot.pieces.length) process.exit(3);
      const m = t.moves[Math.floor(Math.random() * t.moves.length)];
      console.log('thinking...');
      console.log(JSON.stringify(m ? { move: { pieceId: m.pieceId, to: m.to } } : { pass: true }));
    });`;

  it('plays a game against a process', async () => {
    const bot = processBot(process.execPath, ['-e', SCRIPT]);
    try {
      const result = await runGame([{ name: 'proc', bot }, smart('ref')], { fixture: 'duel', maxTurns: 8 });
      expect(result.armies[0]!.rejected).toBe(0);
      expect(result.armies.reduce((n, a) => n + a.captures, 0)).toBeGreaterThanOrEqual(0);
    } finally {
      bot.close();
    }
  });

  it('passes the turn when the process is silent or gone', async () => {
    const silent = processBot(process.execPath, ['-e', 'setInterval(()=>{},1000)'], 50);
    const gone = processBot('definitely-not-a-command-chessar', [], 50);
    try {
      const result = await runGame([{ name: 'silent', bot: silent }, { name: 'gone', bot: gone }], { fixture: 'duel', maxTurns: 3 });
      expect(result.armies.every((a) => a.alive && a.rejected === 0)).toBe(true);
    } finally {
      silent.close();
      gone.close();
    }
  });
});
