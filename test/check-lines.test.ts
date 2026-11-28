import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CONFIG,
  addPiece,
  attackers,
  checkLines,
  checkMove,
  createWorld,
  isInCheck,
  legalMoves,
  type PieceType,
  type Player,
} from '../src/index.js';

const player = (id: string): Player => ({
  id,
  name: id,
  color: '#fff',
  kind: 'human',
  owner: null,
  alive: true,
  readyAt: 0,
  spawnedAt: 0,
  movesThisLife: 0,
  quietSince: null,
  checkedSince: null,
  checkedBy: null,
      checkDeadline: null,
  matedAt: null,
  matedBy: null,
  leaveUntil: 0,
  hibernateUntil: 0,
  pendingPlace: null,
  earnedExit: false,
  touched: false,
  captures: 0,
  mates: 0,
  deaths: 0,
});

describe('checkLines', () => {
  it('bishop at distance 4 → 3 between-cells', () => {
    const s = createWorld(DEFAULT_CONFIG);
    s.players.set('A', player('A'));
    s.players.set('b', player('b'));
    addPiece(s, { id: 1, owner: 'A', type: 'K', x: 4, y: 4, fresh: false });
    addPiece(s, { id: 2, owner: 'b', type: 'B', x: 0, y: 0, fresh: false });
    addPiece(s, { id: 3, owner: 'b', type: 'K', x: -8, y: -8, fresh: false });
    const lines = checkLines(s, 'A');
    expect(lines).toHaveLength(1);
    expect(lines[0]!.attacker.type).toBe('B');
    expect(lines[0]!.cells).toEqual([
      { x: 3, y: 3 },
      { x: 2, y: 2 },
      { x: 1, y: 1 },
    ]);
  });

  it('knight check → 0 between-cells', () => {
    const s = createWorld(DEFAULT_CONFIG);
    s.players.set('A', player('A'));
    s.players.set('b', player('b'));
    addPiece(s, { id: 1, owner: 'A', type: 'K', x: 0, y: 0, fresh: false });
    addPiece(s, { id: 2, owner: 'b', type: 'N', x: 2, y: 1, fresh: false });
    addPiece(s, { id: 3, owner: 'b', type: 'K', x: 8, y: 8, fresh: false });
    const lines = checkLines(s, 'A');
    expect(lines).toHaveLength(1);
    expect(lines[0]!.attacker.type).toBe('N');
    expect(lines[0]!.cells).toEqual([]);
  });

  it('double check → 2 entries', () => {
    const s = createWorld(DEFAULT_CONFIG);
    s.players.set('A', player('A'));
    s.players.set('b', player('b'));
    addPiece(s, { id: 1, owner: 'A', type: 'K', x: 0, y: 0, fresh: false });
    addPiece(s, { id: 2, owner: 'b', type: 'R', x: 0, y: 3, fresh: false });
    addPiece(s, { id: 3, owner: 'b', type: 'B', x: 3, y: 3, fresh: false });
    addPiece(s, { id: 4, owner: 'b', type: 'K', x: 8, y: 8, fresh: false });
    const lines = checkLines(s, 'A');
    expect(lines.map((l) => l.attacker.type).sort()).toEqual(['B', 'R']);
  });

  it('no check → []', () => {
    const s = createWorld(DEFAULT_CONFIG);
    s.players.set('A', player('A'));
    addPiece(s, { id: 1, owner: 'A', type: 'K', x: 0, y: 0, fresh: false });
    expect(checkLines(s, 'A')).toEqual([]);
  });
});

describe('screenshot regression (check visibility playtest)', () => {
  /** Exact playtest board (engine y = −screen row). */
  it('real position: only black bishop checks; pawn/Q/R/K answers work', () => {
    const s = createWorld(DEFAULT_CONFIG);
    for (const id of ['A', 'white', 'blue', 'black'] as const) s.players.set(id, player(id));
    let id = 1;
    const put = (owner: string, type: PieceType, x: number, y: number) =>
      addPiece(s, { id: id++, owner, type, x, y, fresh: false });

    // you (A)
    put('A', 'P', 5, -2);
    put('A', 'P', 4, -3);
    put('A', 'K', 6, -3);
    const kingId = id - 1;
    put('A', 'B', 7, -3);
    put('A', 'P', 8, -3);
    put('A', 'Q', 4, -4);
    const queenId = id - 1;
    put('A', 'N', 8, -4);
    put('A', 'R', 7, -5);
    const rookId = id - 1;
    put('A', 'P', 8, -5);
    put('A', 'P', 4, -6);
    const blockPawnId = id - 1;
    put('A', 'P', 7, -6);
    // white / blue / black (far kings so armies are valid)
    put('white', 'Q', 4, -2);
    put('white', 'K', 20, 20);
    put('blue', 'P', 2, -2);
    put('blue', 'P', 1, -3);
    put('blue', 'P', 2, -3);
    put('blue', 'K', -20, 20);
    put('black', 'B', 2, -7);
    const blackBishopId = id - 1;
    put('black', 'K', -20, -20);

    expect(isInCheck(s, 'A')).toBe(true);
    const king = s.pieces.get(kingId)!;
    const atk = attackers(s, king, 'A');
    expect(atk).toHaveLength(1);
    expect(atk[0]).toMatchObject({ id: blackBishopId, type: 'B', x: 2, y: -7 });
    expect(atk.some((p) => p.type === 'Q')).toBe(false);

    const lines = checkLines(s, 'A');
    expect(lines).toHaveLength(1);
    expect(lines[0]!.attacker.id).toBe(blackBishopId);
    expect(lines[0]!.cells).toEqual([
      { x: 5, y: -4 },
      { x: 4, y: -5 },
      { x: 3, y: -6 },
    ]);

    expect(checkMove(s, 'A', blockPawnId, { x: 4, y: -5 }, null, 0)).toBeNull();
    const qMoves = legalMoves(s, queenId).map((c) => `${c.x},${c.y}`);
    const rMoves = legalMoves(s, rookId).map((c) => `${c.x},${c.y}`);
    const kMoves = legalMoves(s, kingId).map((c) => `${c.x},${c.y}`);
    expect(qMoves).toContain('4,-5');
    expect(rMoves).toContain('4,-5');
    expect(kMoves).toEqual(expect.arrayContaining(['6,-2', '7,-2', '7,-4']));
  });
});
