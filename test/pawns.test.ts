import { describe, expect, it } from "vitest";
import {
  addPiece,
  applyEvent,
  captureIdAt,
  checkMove,
  createWorld,
  fromSnapshot,
  toSnapshot,
  legalMoves,
  makeConfig,
  pieceAt,
  pseudoMoves,
  removePiece,
  type Piece,
  type PieceType,
  type Player,
  type WorldState,
} from "../src/index.js";

const CFG = makeConfig();

const player = (id: string): Player => ({
  id,
  name: id,
  color: "#fff",
  kind: "human",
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

let nextId = 1;
function put(s: WorldState, owner: string, type: PieceType, x: number, y: number, fresh = false): Piece {
  const p: Piece = { id: nextId++, owner, type, x, y, fresh };
  addPiece(s, p);
  return p;
}

/** A: pawn at (5,5) fresh + King far away; b: King far away. */
function world(): WorldState {
  nextId = 1;
  const s = createWorld(CFG, 40);
  s.players.set("A", player("A"));
  s.players.set("b", player("b"));
  put(s, "A", "K", -30, -30);
  put(s, "b", "K", 30, 30);
  return s;
}

function move(s: WorldState, p: Piece, to: { x: number; y: number }, at = 1_000) {
  const cap = captureIdAt(s, p, to);
  const victim = cap === null ? undefined : s.pieces.get(cap);
  applyEvent(s, {
    type: "moved",
    playerId: p.owner,
    pieceId: p.id,
    from: { x: p.x, y: p.y },
    to,
    captured: cap,
    capturedOwner: victim?.owner,
    capturedType: victim?.type,
    at,
  });
}

const has = (cells: { x: number; y: number }[], x: number, y: number) => cells.some((c) => c.x === x && c.y === y);

describe("pawn double-step", () => {
  it("fresh pawn may step 1 or 2 in every orthogonal direction (path empty)", () => {
    const s = world();
    const p = put(s, "A", "P", 5, 5, true);
    const cells = pseudoMoves(s, p);
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      expect(has(cells, 5 + dx, 5 + dy)).toBe(true);
      expect(has(cells, 5 + 2 * dx, 5 + 2 * dy)).toBe(true);
    }
  });

  it("blocked path: no double step through or onto a piece", () => {
    const s = world();
    const p = put(s, "A", "P", 5, 5, true);
    put(s, "b", "N", 5, 6); // adjacent blocker north
    put(s, "A", "N", 7, 5); // landing blocker east
    const cells = pseudoMoves(s, p);
    expect(has(cells, 5, 6)).toBe(false);
    expect(has(cells, 5, 7)).toBe(false);
    expect(has(cells, 6, 5)).toBe(true);
    expect(has(cells, 7, 5)).toBe(false);
  });

  it("not fresh after its first move", () => {
    const s = world();
    const p = put(s, "A", "P", 5, 5, true);
    move(s, p, { x: 5, y: 6 });
    expect(has(pseudoMoves(s, p), 5, 8)).toBe(false);
    expect(has(pseudoMoves(s, p), 5, 7)).toBe(true);
  });
});

describe("en passant", () => {
  /** A's fresh pawn double-steps (5,5)→(5,7); b pawn stands beside the landing at (4,7). */
  function setup() {
    const s = world();
    const a = put(s, "A", "P", 5, 5, true);
    const b = put(s, "b", "P", 4, 7);
    move(s, a, { x: 5, y: 7 });
    return { s, a, b };
  }

  it("a pawn beside the landing may capture onto the skipped cell", () => {
    const { s, a, b } = setup();
    expect(has(pseudoMoves(s, b), 5, 6)).toBe(true);
    expect(captureIdAt(s, b, { x: 5, y: 6 })).toBe(a.id);
    expect(checkMove(s, "b", b.id, { x: 5, y: 6 }, a.id, 1_000)).toBeNull();
    // The client must name the captured pawn; an empty-cell intent is a collision.
    expect(checkMove(s, "b", b.id, { x: 5, y: 6 }, null, 1_000)).toBe("collision");
  });

  it("applying the capture removes the double-stepper and lands on the skipped cell", () => {
    const { s, a, b } = setup();
    move(s, b, { x: 5, y: 6 }, 2_000);
    expect(s.pieces.has(a.id)).toBe(false);
    expect(pieceAt(s, 5, 7)).toBeUndefined();
    expect(pieceAt(s, 5, 6)?.id).toBe(b.id);
    expect(s.players.get("b")!.captures).toBe(1);
  });

  it("works from the other side of the landing too", () => {
    const s = world();
    const a = put(s, "A", "P", 5, 5, true);
    const b = put(s, "b", "P", 6, 7);
    move(s, a, { x: 5, y: 7 });
    expect(captureIdAt(s, b, { x: 5, y: 6 })).toBe(a.id);
  });

  it("only pawns: a queen may move to the skipped cell but captures nothing there", () => {
    const s = world();
    const a = put(s, "A", "P", 5, 5, true);
    const q = put(s, "b", "Q", 4, 7);
    move(s, a, { x: 5, y: 7 });
    expect(captureIdAt(s, q, { x: 5, y: 6 })).toBeNull();
    expect(checkMove(s, "b", q.id, { x: 5, y: 6 }, a.id, 1_000)).toBe("collision");
    expect(checkMove(s, "b", q.id, { x: 5, y: 6 }, null, 1_000)).toBeNull();
  });

  it("not after a single step", () => {
    const s = world();
    const a = put(s, "A", "P", 5, 5, true);
    const b = put(s, "b", "P", 4, 6);
    move(s, a, { x: 5, y: 6 });
    expect(captureIdAt(s, b, { x: 5, y: 5 })).toBeNull();
    expect(has(pseudoMoves(s, b), 5, 5)).toBe(false);
  });

  it("not for a pawn that is not beside the landing", () => {
    const s = world();
    const a = put(s, "A", "P", 5, 5, true);
    const behind = put(s, "b", "P", 4, 5); // diagonal to the skipped cell but beside the start
    move(s, a, { x: 5, y: 7 });
    expect(captureIdAt(s, behind, { x: 5, y: 6 })).toBeNull();
  });

  it("not for a friendly pawn", () => {
    const s = world();
    const a = put(s, "A", "P", 5, 5, true);
    const mine = put(s, "A", "P", 4, 7);
    move(s, a, { x: 5, y: 7 });
    expect(captureIdAt(s, mine, { x: 5, y: 6 })).toBeNull();
  });

  it("expires when the double-stepping army's window ends", () => {
    const { s, a, b } = setup();
    applyEvent(s, { type: "enPassantEnded", playerId: "A" });
    expect(captureIdAt(s, b, { x: 5, y: 6 })).toBeNull();
    expect(s.pieces.has(a.id)).toBe(true);
  });

  it("expires when the double-stepping army moves again", () => {
    const { s, a, b } = setup();
    move(s, a, { x: 5, y: 8 }, 11_000);
    expect(captureIdAt(s, b, { x: 5, y: 6 })).toBeNull();
    expect(captureIdAt(s, b, { x: 5, y: 7 })).toBeNull();
  });

  it("capturing the checking pawn en passant is a legal answer to check", () => {
    const s = world();
    // b's King at (4,6) is attacked diagonally by A's pawn once it lands on (5,7).
    for (const p of [...s.pieces.values()]) if (p.owner === "b") removePiece(s, p.id);
    put(s, "b", "K", 4, 6);
    const a = put(s, "A", "P", 5, 5, true);
    const b = put(s, "b", "P", 4, 7);
    move(s, a, { x: 5, y: 7 });
    const legal = legalMoves(s, b.id);
    expect(has(legal, 5, 6)).toBe(true);
  });

  it("an en passant capture that exposes the own King is rejected", () => {
    const s = world();
    for (const p of [...s.pieces.values()]) if (p.owner === "b") removePiece(s, p.id);
    put(s, "b", "K", 4, 9);
    put(s, "A", "R", 4, 5); // within range 4 of the King; the pawn at (4,7) shields it
    const a = put(s, "A", "P", 5, 5, true);
    const b = put(s, "b", "P", 4, 7);
    move(s, a, { x: 5, y: 7 });
    expect(checkMove(s, "b", b.id, { x: 5, y: 6 }, a.id, 1_000)).toBe("self_check");
  });

  it("survives a snapshot round trip (JSON, as over the wire or in Postgres) and still expires", () => {
    const { s, a, b } = setup();
    const back = fromSnapshot(JSON.parse(JSON.stringify(toSnapshot(s))));
    expect(back.players.get("A")!.enPassant).toEqual({ pieceId: a.id, cell: { x: 5, y: 6 } });
    expect(captureIdAt(back, pieceAt(back, 4, 7)!, { x: 5, y: 6 })).toBe(a.id);
    expect(checkMove(back, "b", b.id, { x: 5, y: 6 }, a.id, 1_000)).toBeNull();
    applyEvent(back, { type: "enPassantEnded", playerId: "A" });
    expect(captureIdAt(back, pieceAt(back, 4, 7)!, { x: 5, y: 6 })).toBeNull();
  });

  it("a snapshot from before the field existed loads as no en passant pending", () => {
    const { s } = setup();
    const snap = JSON.parse(JSON.stringify(toSnapshot(s)));
    for (const p of snap.players) delete p.enPassant;
    const back = fromSnapshot(snap);
    expect(back.players.get("A")!.enPassant).toBeNull();
    expect(captureIdAt(back, pieceAt(back, 4, 7)!, { x: 5, y: 6 })).toBeNull();
  });
});
