import { describe, expect, it } from "vitest";
import {
  addPiece,
  cellKey,
  checkMove,
  createWorld,
  legalMoves,
  makeConfig,
  type PieceType,
  type Player,
  type WorldState,
} from "../src/index.js";

const player = (id: string): Player => ({
  id, name: id, color: "#fff", kind: "human", owner: null, alive: true, readyAt: 0, spawnedAt: 0,
  movesThisLife: 0, quietSince: null, checkedSince: null, checkedBy: null, checkDeadline: null, matedAt: null, matedBy: null,
  leaveUntil: 0,
  hibernateUntil: 0, pendingPlace: null, earnedExit: false, touched: false, captures: 0, mates: 0, deaths: 0,
});

/** Rows top→bottom, bottom-left = (0,0). Uppercase = A, lowercase = b. */
function board(ascii: string): WorldState {
  const s = createWorld(makeConfig());
  const rows = ascii.trim().split("\n").map((r) => r.replace(/\s+/g, ""));
  let id = 1;
  rows.forEach((row, r) =>
    [...row].forEach((ch, x) => {
      if (ch === ".") return;
      const owner = ch === ch.toUpperCase() ? "A" : "b";
      if (!s.players.has(owner)) s.players.set(owner, player(owner));
      addPiece(s, { id: id++, owner, type: ch.toUpperCase() as PieceType, x, y: rows.length - 1 - r, fresh: false });
    }),
  );
  return s;
}
const idAt = (s: WorldState, x: number, y: number) => s.board.get(cellKey(x, y))!;
const why = (s: WorldState, x: number, y: number, tx: number, ty: number) =>
  checkMove(s, "A", idAt(s, x, y), { x: tx, y: ty }, s.board.get(cellKey(tx, ty)) ?? null, 0);
const can = (s: WorldState, x: number, y: number, tx: number, ty: number) => why(s, x, y, tx, ty) === null;

describe("answering a check: any piece may capture the checker or block, not only the King", () => {
  // b Rook at (2,4) checks the King at (2,1) down the open file (distance 3, within range).
  it("a Knight captures the checking Rook", () => {
    const s = board(`
      ..r...
      N.....
      ......
      ..K...
      ......
    `);
    // N at (0,3): knight jump (+2,+1) lands on (2,4).
    expect(can(s, 0, 3, 2, 4)).toBe(true);
  });

  it("a Bishop captures the checking Rook", () => {
    const s = board(`
      ..r...
      ......
      B.....
      ..K...
      ......
    `);
    // B at (0,2): diagonal (1,3),(2,4).
    expect(can(s, 0, 2, 2, 4)).toBe(true);
  });

  it("a Rook captures the checking Rook along the rank", () => {
    const s = board(`
      ..r..R
      ......
      ......
      ..K...
      ......
    `);
    expect(can(s, 5, 4, 2, 4)).toBe(true);
  });

  it("a Bishop blocks the check", () => {
    const s = board(`
      ..r...
      ......
      ......
      ..K...
      B.....
    `);
    // B at (0,0): diagonal (1,1)? no - blocks need (2,2)/(2,3); (0,0)->(2,2) is diagonal.
    expect(can(s, 0, 0, 2, 2)).toBe(true);
  });

  it("a move that ignores the check is rejected", () => {
    const s = board(`
      ..r...
      ......
      ......
      ..K...
      B.....
    `);
    expect(can(s, 0, 0, 1, 1)).toBe(false);
  });

  it("the King may step out of the line too", () => {
    const s = board(`
      ..r...
      ......
      ......
      ..K...
      ......
    `);
    expect(can(s, 2, 1, 3, 1)).toBe(true);
  });
});
