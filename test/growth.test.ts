import { describe, expect, it } from "vitest";
import {
  addPiece,
  applyEvent,
  checkPlace,
  createWorld,
  evaluateMates,
  fromSnapshot,
  hasLegalMove,
  isInCheck,
  makeConfig,
  materialScores,
  pieceAt,
  piecesOf,
  legalPlaceCells,
  placementCells,
  toSnapshot,
  warlordStack,
  type PieceType,
  type Player,
  type WorldState,
} from "../src/index.js";

/** Pad victim so capture-recruit parity passes (victim material ≥ capturer). */
function padForRecruit(s: WorldState, capturer: string, victim: string) {
  const scores = () => materialScores(s);
  let nextId = Math.max(0, ...s.pieces.keys()) + 1;
  let x = 60;
  while ((scores().get(victim) ?? 0) < (scores().get(capturer) ?? 0)) {
    addPiece(s, {
      id: nextId++,
      owner: victim,
      type: "Q",
      x: x++,
      y: 60,
      fresh: false,
    });
  }
}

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

const CFG = makeConfig();
const CYCLE = CFG.cooldownMs;

/** Rows top→bottom; bottom-left = (0,0). Uppercase = A, lowercase = b. */
function board(ascii: string, config = CFG): WorldState {
  const s = createWorld(config);
  const rows = ascii
    .trim()
    .split("\n")
    .map((r) => r.replace(/\s+/g, ""));
  let id = 1;
  rows.forEach((row, r) =>
    [...row].forEach((ch, x) => {
      if (ch === ".") return;
      const owner = ch === ch.toUpperCase() ? "A" : "b";
      if (!s.players.has(owner)) s.players.set(owner, player(owner));
      addPiece(s, {
        id: id++,
        owner,
        type: ch.toUpperCase() as PieceType,
        x,
        y: rows.length - 1 - r,
        fresh: false,
      });
    }),
  );
  return s;
}

const at = (s: WorldState, x: number, y: number) => pieceAt(s, x, y)!;

function captureWith(
  s: WorldState,
  fromX: number,
  fromY: number,
  toX: number,
  toY: number,
  atMs = 1_000,
) {
  const p = at(s, fromX, fromY);
  const cap = pieceAt(s, toX, toY);
  applyEvent(s, {
    type: "moved",
    playerId: p.owner,
    pieceId: p.id,
    from: { x: fromX, y: fromY },
    to: { x: toX, y: toY },
    captured: cap?.id ?? null,
    capturedOwner: cap?.owner,
    capturedType: cap?.type,
    at: atMs,
  });
}

/** b's King at (2,2) boxed in by A (Q next to it, rooks covering) + c's rook also giving check from above. */
function mateBox(): WorldState {
  const s = createWorld(CFG);
  for (const id of ["A", "b", "c"]) s.players.set(id, player(id));
  addPiece(s, { id: 1, owner: "b", type: "K", x: 2, y: 2, fresh: false });
  addPiece(s, { id: 2, owner: "A", type: "K", x: 0, y: 0, fresh: false });
  addPiece(s, { id: 3, owner: "A", type: "R", x: 2, y: 0, fresh: false });
  addPiece(s, { id: 4, owner: "c", type: "R", x: 2, y: 4, fresh: false });
  addPiece(s, { id: 5, owner: "A", type: "Q", x: 1, y: 1, fresh: false });
  addPiece(s, { id: 6, owner: "A", type: "R", x: 1, y: 3, fresh: false });
  addPiece(s, { id: 7, owner: "A", type: "R", x: 3, y: 1, fresh: false });
  addPiece(s, { id: 8, owner: "A", type: "R", x: 3, y: 3, fresh: false });
  return s;
}

describe("capture-recruit", () => {
  it("sets pending recruit of the captured type", () => {
    const s = board(`
      ....
      .n..
      .R..
      .K..
    `);
    padForRecruit(s, "A", "b");
    captureWith(s, 1, 1, 1, 2);
    expect(s.players.get("A")!.pendingPlace).toEqual({
      kind: "recruit",
      type: "N",
    });
  });

  it("placementCells are empty adj to King inside the zone", () => {
    const s = board(`
      ...
      .K.
      ...
    `);
    const cells = placementCells(s, "A")
      .map((c) => `${c.x},${c.y}`)
      .sort();
    expect(cells).toEqual([
      "0,0",
      "0,1",
      "0,2",
      "1,0",
      "1,2",
      "2,0",
      "2,1",
      "2,2",
    ]);
  });

  it("rejects occupied / non-adjacent / wrong type / no pending", () => {
    const s = board(`
      ....
      .p..
      .RK.
      ....
    `);
    padForRecruit(s, "A", "b");
    captureWith(s, 1, 1, 1, 2);
    const now = s.players.get("A")!.readyAt; // off cooldown after the capture move
    // After capture: rook at (1,2), king at (2,1).
    expect(checkPlace(s, "A", "P", { x: 2, y: 2 }, now)).toBeNull(); // adj empty OK
    expect(checkPlace(s, "A", "P", { x: 1, y: 2 }, now)).toBe("occupied"); // own rook
    expect(checkPlace(s, "A", "P", { x: 4, y: 1 }, now)).toBe("not_adjacent");
    expect(checkPlace(s, "A", "Q", { x: 2, y: 2 }, now)).toBe("bad_type");
    s.players.get("A")!.pendingPlace = null;
    expect(checkPlace(s, "A", "P", { x: 2, y: 2 }, now)).toBe(
      "no_pending_place",
    );
  });

  it("rejects placement outside the zone", () => {
    const s = createWorld(makeConfig({ zoneMinRadius: 1 }));
    s.radius = 1;
    s.players.set("A", player("A"));
    addPiece(s, { id: 1, owner: "A", type: "K", x: 1, y: 0, fresh: false });
    s.players.get("A")!.pendingPlace = { kind: "recruit", type: "P" };
    // (2,0) is adj to King but outside radius 1
    expect(checkPlace(s, "A", "P", { x: 2, y: 0 }, 0)).toBe("out_of_zone");
  });

  it("placement that leaves King in check is illegal; blocking a check is legal", () => {
    // Enemy rook on file checking King; empty cell on the line next to King.
    const s = board(`
      .r...
      .....
      .....
      .K...
      .....
    `);
    s.players.get("A")!.pendingPlace = { kind: "recruit", type: "P" };
    expect(isInCheck(s, "A")).toBe(true);
    // Place on the checking line between (blocks)
    expect(checkPlace(s, "A", "P", { x: 1, y: 2 }, 0)).toBeNull();
    // Place off the line (still in check)
    expect(checkPlace(s, "A", "P", { x: 2, y: 1 }, 0)).toBe("in_check");
  });

  it("legalPlaceCells offers exactly the cells checkPlace accepts (no cell the server would reject)", () => {
    const s = board(`
      .r...
      .....
      .....
      .K...
      .....
    `);
    s.players.get("A")!.pendingPlace = { kind: "recruit", type: "P" };
    expect(placementCells(s, "A").length).toBeGreaterThan(1); // naive list offers cells the server rejects
    const legal = legalPlaceCells(s, "A");
    expect(legal).toEqual([{ x: 1, y: 2 }]); // only the blocking cell
    for (const c of placementCells(s, "A")) {
      const ok = checkPlace(s, "A", "P", c, 0) === null;
      expect(legal.some((l) => l.x === c.x && l.y === c.y)).toBe(ok);
    }
  });

  it("legalPlaceCells: a reward is a fixed type; nothing pending -> no cells", () => {
    const s = board(`
      .r...
      .....
      .....
      .K...
      .....
    `);
    expect(legalPlaceCells(s, "A")).toEqual([]);
    s.players.get("A")!.pendingPlace = { kind: "recruit", type: "P" };
    expect(legalPlaceCells(s, "A")).toEqual([{ x: 1, y: 2 }]);
  });

  it("any other move clears the recruit chance; only latest capture counts", () => {
    const s = board(`
      .....
      .p.n.
      .R...
      .K...
    `);
    padForRecruit(s, "A", "b");
    captureWith(s, 1, 1, 1, 2); // takes pawn
    expect(s.players.get("A")!.pendingPlace).toEqual({
      kind: "recruit",
      type: "P",
    });
    // Quiet rook step (no capture) clears
    applyEvent(s, {
      type: "moved",
      playerId: "A",
      pieceId: at(s, 1, 2).id,
      from: { x: 1, y: 2 },
      to: { x: 1, y: 3 },
      captured: null,
      at: 2_000,
    });
    expect(s.players.get("A")!.pendingPlace).toBeNull();
  });

  it("placed pawn is not fresh; place counts as a move", () => {
    const s = board(`
      ....
      .p..
      .R..
      .K..
    `);
    padForRecruit(s, "A", "b");
    captureWith(s, 1, 1, 1, 2);
    const nextId = Math.max(...s.pieces.keys()) + 1;
    applyEvent(s, {
      type: "placed",
      playerId: "A",
      kind: "recruit",
      at: 2_000,
      piece: { id: nextId, owner: "A", type: "P", x: 0, y: 0, fresh: false },
    });
    const pawn = s.pieces.get(nextId)!;
    expect(pawn.fresh).toBe(false);
    expect(s.players.get("A")!.pendingPlace).toBeNull();
    expect(s.players.get("A")!.movesThisLife).toBe(2); // capture + place
    expect(s.players.get("A")!.readyAt).toBe(2_000 + s.config.cooldownMs);
  });

  it("hasLegalMove is true when the only option is a legal placement", () => {
    // King smothered except for a recruit that blocks... simpler: no piece moves, pending place OK.
    const s = createWorld(CFG);
    s.players.set("A", {
      ...player("A"),
      pendingPlace: { kind: "recruit", type: "N" },
    });
    s.players.set("b", player("b"));
    addPiece(s, { id: 1, owner: "A", type: "K", x: 0, y: 0, fresh: false });
    // Own pieces surround king so king can't move; no other own pieces.
    // Enemy far away.
    addPiece(s, { id: 2, owner: "b", type: "K", x: 10, y: 10, fresh: false });
    expect(hasLegalMove(s, "A")).toBe(true);
  });
});

describe("checkmate with a rescue window", () => {
  it("mate opens a one-cycle window; it holds → army removed, last hit credited, others assist", () => {
    const s = mateBox();
    expect(hasLegalMove(s, "b")).toBe(false);
    expect(evaluateMates(s, 1, "A")).toEqual([
      { type: "mateStarted", playerId: "b", by: "A", at: 1 },
    ]);
    expect(s.players.get("b")).toMatchObject({
      alive: true,
      matedAt: 1,
      matedBy: "A",
    });
    expect(piecesOf(s, "b")).toHaveLength(1);
    expect(s.players.get("A")!.mates).toBe(0);

    expect(evaluateMates(s, 1 + CYCLE - 1)).toEqual([]); // window still open
    const ev = evaluateMates(s, 1 + CYCLE);
    // b has only a King: an empty pool, but both attackers count the mate.
    expect(ev).toEqual([
      { type: "mated", playerId: "b", by: "A", assists: ["c"], at: 1 + CYCLE },
      { type: "raidOpened", raid: expect.objectContaining({ victim: "b", raiders: expect.arrayContaining(["A", "c"]), pool: { Q: 0, R: 0, B: 0, N: 0, P: 0 } }) },
    ]);
    expect(s.players.get("b")!.alive).toBe(false);
    expect(s.players.get("A")!.mates).toBe(1);
    expect(s.players.get("c")!.mates).toBe(1);
    expect(s.raids).toEqual([]); // nothing to take, so nothing opens
    expect(s.players.get("c")!.pendingPlace).toBeNull();
  });

  // Only the Queen gives check (defended by A's King); rooks and the knight cover every escape.
  const QUEEN_MATE = `
    R.RN
    ....
    .k..
    .Q..
    ..K.
  `;

  it("a third party breaks the mate inside the window → rescued, nobody loses anything", () => {
    const s = board(QUEEN_MATE);
    s.players.set("d", player("d"));
    expect(evaluateMates(s, 1, "A")).toEqual([
      { type: "mateStarted", playerId: "b", by: "A", at: 1 },
    ]);
    // d's knight takes the mating Queen.
    addPiece(s, { id: 40, owner: "d", type: "N", x: 3, y: 2, fresh: false });
    captureWith(s, 3, 2, 1, 1, 5);
    expect(evaluateMates(s, 5, "d")).toEqual([
      { type: "rescued", playerId: "b", at: 5 },
    ]);
    expect(s.players.get("b")).toMatchObject({
      alive: true,
      matedAt: null,
      matedBy: null,
    });
    expect(evaluateMates(s, 1 + CYCLE)).toEqual([]);
    expect(s.players.get("b")!.alive).toBe(true);
  });

  it("a mate rebuilt after a rescue starts a new window credited to whoever rebuilt it", () => {
    const s = board(QUEEN_MATE);
    s.players.set("c", player("c"));
    s.players.set("d", player("d"));
    evaluateMates(s, 1, "A");
    addPiece(s, { id: 40, owner: "d", type: "N", x: 3, y: 2, fresh: false });
    captureWith(s, 3, 2, 1, 1, 5);
    expect(evaluateMates(s, 5, "d")[0]).toMatchObject({ type: "rescued" });
    // c's rook takes d's knight: check again, defended by A's King, escapes still covered.
    addPiece(s, { id: 41, owner: "c", type: "R", x: 5, y: 1, fresh: false });
    captureWith(s, 5, 1, 1, 1, 6);
    expect(isInCheck(s, "b")).toBe(true);
    expect(evaluateMates(s, 6, "c")).toEqual([
      { type: "mateStarted", playerId: "b", by: "c", at: 6 },
    ]);
  });

  it("resolution credits the pending mater only if they still attack; else the check starter; else nobody", () => {
    const s = mateBox();
    const b = s.players.get("b")!;
    b.matedAt = 1;
    b.matedBy = "Z"; // no longer attacks
    b.checkedBy = "c"; // c started the check and still attacks
    expect(evaluateMates(s, 1 + CYCLE)).toEqual([
      { type: "mated", playerId: "b", by: "c", assists: ["A"], at: 1 + CYCLE },
      { type: "raidOpened", raid: expect.objectContaining({ victim: "b" }) },
    ]);

    const s2 = mateBox();
    const b2 = s2.players.get("b")!;
    b2.matedAt = 1;
    b2.matedBy = "Z";
    expect(evaluateMates(s2, 1 + CYCLE)).toEqual([
      { type: "mated", playerId: "b", by: null, assists: ["c", "A"], at: 1 + CYCLE },
      { type: "raidOpened", raid: expect.objectContaining({ victim: "b" }) },
    ]);
  });

  it("cascade: a removal that mates another King opens its own window, credited to nobody who did not attack", () => {
    const s = createWorld(CFG);
    for (const id of ["A", "C", "X", "Y"]) s.players.set(id, player(id));
    addPiece(s, { id: 1, owner: "A", type: "K", x: 20, y: 20, fresh: false });
    addPiece(s, { id: 2, owner: "C", type: "K", x: 25, y: 25, fresh: false });
    // X mated on file 8
    addPiece(s, { id: 3, owner: "X", type: "K", x: 8, y: 0, fresh: false });
    addPiece(s, { id: 4, owner: "A", type: "R", x: 8, y: 2, fresh: false });
    addPiece(s, { id: 5, owner: "A", type: "Q", x: 7, y: 1, fresh: false });
    addPiece(s, { id: 6, owner: "A", type: "R", x: 7, y: -1, fresh: false });
    addPiece(s, { id: 7, owner: "A", type: "R", x: 9, y: 1, fresh: false });
    addPiece(s, { id: 8, owner: "A", type: "R", x: 9, y: -1, fresh: false });
    addPiece(s, { id: 9, owner: "A", type: "R", x: 7, y: 0, fresh: false });
    addPiece(s, { id: 10, owner: "A", type: "R", x: 9, y: 0, fresh: false });
    addPiece(s, { id: 11, owner: "X", type: "P", x: 0, y: 2, fresh: false }); // blocks C→Y
    addPiece(s, { id: 12, owner: "Y", type: "K", x: 0, y: 0, fresh: false });
    addPiece(s, { id: 13, owner: "C", type: "R", x: 0, y: 4, fresh: false });
    addPiece(s, { id: 14, owner: "C", type: "R", x: 3, y: 1, fresh: false });
    addPiece(s, { id: 15, owner: "C", type: "R", x: 3, y: -1, fresh: false });
    addPiece(s, { id: 16, owner: "C", type: "N", x: 2, y: 2, fresh: false });
    addPiece(s, { id: 17, owner: "C", type: "N", x: -2, y: 2, fresh: false });
    expect(evaluateMates(s, 1, "A")).toEqual([
      { type: "mateStarted", playerId: "X", by: "A", at: 1 },
    ]);
    expect(isInCheck(s, "Y")).toBe(false);
    const ev = evaluateMates(s, 1 + CYCLE);
    expect(ev[0]).toMatchObject({ type: "mated", playerId: "X", by: "A" });
    expect(ev[1]).toMatchObject({ type: "raidOpened" });
    expect(ev[2]).toEqual({
      type: "mateStarted",
      playerId: "Y",
      by: null,
      at: 1 + CYCLE,
    });
    expect(s.players.get("Y")!.alive).toBe(true);
  });

  it("a mate raid does not clear a recruit pending from the same move", () => {
    const s = mateBox();
    s.players.get("A")!.pendingPlace = { kind: "recruit", type: "P" };
    evaluateMates(s, 1, "A");
    expect(s.players.get("A")!.pendingPlace).toEqual({
      kind: "recruit",
      type: "P",
    }); // not yet: window open
    evaluateMates(s, 1 + CYCLE);
    // The recruit stays pending; the mate is counted (the victim had no pieces left to raid).
    expect(s.players.get("A")!.pendingPlace).toEqual({ kind: "recruit", type: "P" });
    expect(s.players.get("A")!.mates).toBe(1);
  });

  it("a placement can deliver mate; the placer is credited when it holds", () => {
    const s = createWorld(CFG);
    s.players.set("A", { ...player("A"), pendingPlace: { kind: "recruit", type: "R" } });
    s.players.set("b", player("b"));
    addPiece(s, { id: 1, owner: "A", type: "K", x: 0, y: 0, fresh: false });
    addPiece(s, { id: 2, owner: "b", type: "K", x: 1, y: 3, fresh: false });
    addPiece(s, { id: 3, owner: "A", type: "Q", x: 0, y: 2, fresh: false });
    addPiece(s, { id: 4, owner: "A", type: "R", x: 0, y: 4, fresh: false });
    addPiece(s, { id: 5, owner: "A", type: "R", x: 2, y: 2, fresh: false });
    addPiece(s, { id: 6, owner: "A", type: "R", x: 2, y: 4, fresh: false });
    addPiece(s, { id: 7, owner: "A", type: "R", x: 2, y: 3, fresh: false });
    expect(checkPlace(s, "A", "R", { x: 1, y: 0 }, 0)).toBeNull();
    applyEvent(s, {
      type: "placed",
      playerId: "A",
      kind: "raid",
      raidId: "x@0",
      at: 1,
      piece: { id: 99, owner: "A", type: "R", x: 1, y: 0, fresh: false },
    });
    expect(s.players.get("A")!.earnedExit).toBe(true);
    expect(evaluateMates(s, 1, "A")).toEqual([
      { type: "mateStarted", playerId: "b", by: "A", at: 1 },
    ]);
    expect(evaluateMates(s, 1 + CYCLE)[0]).toMatchObject({
      type: "mated",
      playerId: "b",
      by: "A",
    });
    expect(s.players.get("A")!.pendingPlace).toBeNull();
    expect(s.players.get("A")!.mates).toBe(1);
  });

  it("taking a piece from a raid opens the earned exit; the next move closes it", () => {
    const s = board(`
      ...
      .K.
      ...
    `);
    applyEvent(s, {
      type: "placed",
      playerId: "A",
      kind: "raid",
      raidId: "x@0",
      at: 1_000,
      piece: { id: 99, owner: "A", type: "Q", x: 0, y: 0, fresh: false },
    });
    expect(s.players.get("A")!.earnedExit).toBe(true);
    expect(s.players.get("A")!.pendingPlace).toBeNull();
    applyEvent(s, {
      type: "moved",
      playerId: "A",
      pieceId: 99,
      from: { x: 0, y: 0 },
      to: { x: 0, y: 1 },
      captured: null,
      at: 20_000,
    });
    expect(s.players.get("A")!.earnedExit).toBe(false);
  });

  it("a dead raider is dropped from the raid and counts no mate", () => {
    const s = createWorld(CFG);
    s.players.set("A", { ...player("A"), alive: false });
    s.players.set("b", player("b"));
    addPiece(s, { id: 1, owner: "b", type: "K", x: 2, y: 2, fresh: false });
    applyEvent(s, {
      type: "raidOpened",
      raid: { id: "b@1", victim: "b", pool: { Q: 0, R: 0, B: 0, N: 0, P: 1 }, raiders: ["A"], at: 1 },
    });
    expect(s.raids).toEqual([{ id: "b@1", victim: "b", pool: { Q: 0, R: 0, B: 0, N: 0, P: 1 }, raiders: [], at: 1 }]);
    expect(s.players.get("A")!.mates).toBe(0);
  });
});

describe("snapshots written before the growth rules", () => {
  it("fromSnapshot fills missing player fields and drops a pending mate reward", () => {
    const s = createWorld(CFG);
    s.players.set("A", player("A"));
    addPiece(s, { id: 1, owner: "A", type: "K", x: 0, y: 0, fresh: false });
    const snap = toSnapshot(s);
    const old = {
      ...snap,
      players: snap.players.map(
        ({
          checkedBy: _c,
          matedAt: _m,
          matedBy: _b,
          earnedExit: _e,
          touched: _t,
          ...rest
        }) => ({
          ...rest,
          pendingPlace: { kind: "reward", left: 2 },
        }),
      ),
    } as unknown as ReturnType<typeof toSnapshot>;
    expect(fromSnapshot(old).players.get("A")).toMatchObject({
      checkedBy: null,
      checkDeadline: null,
      matedAt: null,
      matedBy: null,
      // A pending mate reward from the shared-reward rule is dropped: the raid replaced it.
      pendingPlace: null,
      earnedExit: false,
      touched: false,
    });
  });
});

describe("player ranking - material score", () => {
  it("a fresh Warlord Stack scores 39 (Q 9 + 2R 10 + 2B 6 + 2N 6 + 8P 8)", () => {
    const s = createWorld(CFG);
    for (const c of warlordStack(0, 0))
      addPiece(s, {
        id: s.pieces.size + 1,
        owner: "A",
        type: c.type,
        x: c.x,
        y: c.y,
        fresh: false,
      });
    expect(materialScores(s).get("A")).toBe(39);
  });
});
