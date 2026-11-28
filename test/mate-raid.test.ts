import { describe, expect, it } from "vitest";
import {
  addPiece,
  applyEvent,
  attackers,
  checkPlace,
  createWorld,
  evaluateMates,
  fromSnapshot,
  kingOf,
  legalPlaceCells,
  makeConfig,
  placeSource,
  placeTypes,
  raidOf,
  raidsToClose,
  removePiece,
  toSnapshot,
  type PieceType,
  type Player,
  type Raid,
  type WorldState,
} from "../src/index.js";

const CFG = makeConfig();
const CYCLE = CFG.cooldownMs;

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

let id = 1;
function put(s: WorldState, owner: string, type: PieceType, x: number, y: number) {
  addPiece(s, { id: id++, owner, type, x, y, fresh: false });
}

/**
 * Victim "v" King at (10,10). Each attacker has its King far away and one rook on its own line to the victim's
 * King ("A" at (10,13), "B" at (13,10), "C" at (7,10)); the victim has `pool` pieces far away.
 */
function world(attackerIds: string[], pool: PieceType[]): WorldState {
  id = 1;
  const s = createWorld(CFG, 80);
  for (const p of [...attackerIds, "v"]) s.players.set(p, player(p));
  put(s, "v", "K", 10, 10);
  const spots: [number, number][] = [[10, 13], [13, 10], [7, 10], [10, 7]];
  attackerIds.forEach((a, i) => {
    put(s, a, "K", 60 + i * 4, 60 + i * 10);
    put(s, a, "R", spots[i]![0], spots[i]![1]);
  });
  pool.forEach((t, i) => put(s, "v", t, -40 + i * 3, -40));
  return s;
}

const atk = (s: WorldState) => attackers(s, kingOf(s, "v")!, "v");
const open = (s: WorldState, at = 1_000): Raid => {
  const raid = raidOf(s, "v", atk(s), at)!;
  applyEvent(s, { type: "raidOpened", raid });
  return s.raids[0]!;
};

describe("mate raid: opening", () => {
  it("the pool is the fallen army's non-King pieces as counts; every alive attacker is a raider", () => {
    const s = world(["A", "B"], ["Q", "R", "P", "P", "N"]);
    const raid = raidOf(s, "v", atk(s), 1_000)!;
    expect(raid.pool).toEqual({ Q: 1, R: 1, B: 0, N: 1, P: 2 });
    expect(raid.raiders.sort()).toEqual(["A", "B"]);
    expect(raid.id).toBe("v@1000");
    expect(raid).not.toHaveProperty("expiresAt");
  });

  it("nobody attacking (or only dead armies) opens nothing", () => {
    const s = world(["A"], ["Q"]);
    expect(raidOf(s, "v", [], 1_000)).toBeNull();
    s.players.get("A")!.alive = false;
    expect(raidOf(s, "v", atk(s), 1_000)).toBeNull();
  });

  it("an empty pool counts the mate for every raider but opens nothing", () => {
    const s = world(["A", "B"], []);
    applyEvent(s, { type: "raidOpened", raid: raidOf(s, "v", atk(s), 1_000)! });
    expect(s.raids).toEqual([]);
    expect(s.players.get("A")!.mates).toBe(1);
    expect(s.players.get("B")!.mates).toBe(1);
  });

  it("a held mate emits mated then raidOpened; only attackers still there at the end are raiders", () => {
    id = 1;
    const s = createWorld(CFG);
    for (const p of ["A", "b", "c"]) s.players.set(p, player(p));
    put(s, "b", "K", 2, 2);
    put(s, "A", "K", 0, 0);
    put(s, "A", "R", 2, 0);
    const cRook = id;
    put(s, "c", "R", 2, 4);
    put(s, "A", "Q", 1, 1);
    put(s, "A", "R", 1, 3);
    put(s, "A", "R", 3, 1);
    put(s, "A", "R", 3, 3);
    expect(evaluateMates(s, 1, "A").some((e) => e.type === "mateStarted")).toBe(true);
    removePiece(s, cRook); // c's rook is lost during the window; the mate still holds on A alone
    const ev = evaluateMates(s, 1 + CYCLE);
    expect(ev.map((e) => e.type)).toEqual(["mated", "raidOpened"]);
    expect(s.players.get("c")!.mates).toBe(0);
    expect(s.players.get("A")!.mates).toBe(1);
  });
});

describe("mate raid: taking", () => {
  it("a raider may place any type still in the pool next to the own King; the pool shrinks", () => {
    const s = world(["A"], ["Q", "R", "P"]);
    open(s);
    expect(placeTypes(s, "A")).toEqual(["Q", "R", "P"]);
    expect(checkPlace(s, "A", "Q", { x: 61, y: 60 }, 1_000)).toBeNull();
    applyEvent(s, {
      type: "placed",
      playerId: "A",
      kind: "raid",
      raidId: "v@1000",
      at: 1_000,
      piece: { id: 900, owner: "A", type: "Q", x: 61, y: 60, fresh: false },
    });
    expect(s.raids[0]!.pool).toEqual({ Q: 0, R: 1, B: 0, N: 0, P: 1 });
    expect(s.players.get("A")!.earnedExit).toBe(true);
    expect(placeTypes(s, "A")).toEqual(["R", "P"]);
  });

  it("two raiders race for the last Queen: the second is refused with pool_empty and may pick another type", () => {
    const s = world(["A", "B"], ["Q", "R"]);
    open(s);
    expect(checkPlace(s, "B", "Q", { x: 65, y: 70 }, 1_000)).toBeNull();
    applyEvent(s, {
      type: "placed",
      playerId: "A",
      kind: "raid",
      raidId: "v@1000",
      at: 1_000,
      piece: { id: 900, owner: "A", type: "Q", x: 61, y: 60, fresh: false },
    });
    expect(checkPlace(s, "B", "Q", { x: 65, y: 70 }, 1_000)).toBe("pool_empty");
    expect(checkPlace(s, "B", "R", { x: 65, y: 70 }, 1_000)).toBeNull();
  });

  it("a take costs the cooldown like a move", () => {
    const s = world(["A"], ["Q", "R"]);
    open(s);
    s.players.get("A")!.readyAt = 5_000;
    expect(checkPlace(s, "A", "Q", { x: 61, y: 60 }, 4_999)).toBe("cooldown");
    expect(checkPlace(s, "A", "Q", { x: 61, y: 60 }, 5_000)).toBeNull();
  });

  it("not adjacent, occupied and out of the pool are refused; an army outside the raid has no pending place", () => {
    const s = world(["A"], ["Q"]);
    s.players.set("x", player("x"));
    put(s, "x", "K", -60, -60);
    open(s);
    expect(checkPlace(s, "A", "Q", { x: 70, y: 60 }, 1_000)).toBe("not_adjacent");
    put(s, "A", "P", 61, 60);
    expect(checkPlace(s, "A", "Q", { x: 61, y: 60 }, 1_000)).toBe("occupied");
    expect(checkPlace(s, "A", "R", { x: 61, y: 61 }, 1_000)).toBe("pool_empty");
    expect(checkPlace(s, "x", "Q", { x: -59, y: -60 }, 1_000)).toBe("no_pending_place");
  });

  it("a dead raider cannot take", () => {
    const s = world(["A"], ["Q"]);
    open(s);
    s.players.get("A")!.alive = false;
    expect(checkPlace(s, "A", "Q", { x: 61, y: 60 }, 1_000)).toBe("dead");
  });

  it("not gated by material: the weakest raider takes the Queen", () => {
    const s = world(["A"], ["Q"]);
    put(s, "A", "P", 70, 70);
    open(s);
    expect(checkPlace(s, "A", "Q", { x: 61, y: 60 }, 1_000)).toBeNull();
  });

  it("a pending capture-recruit of the same type is used first and keeps the pool intact", () => {
    const s = world(["A"], ["Q"]);
    open(s);
    s.players.get("A")!.pendingPlace = { kind: "recruit", type: "Q" };
    expect(placeSource(s, "A", "Q")).toEqual({ kind: "recruit" });
    expect(placeSource(s, "A", "R")).toBeNull();
  });

  it("several mates at once make several raids: types are taken from the oldest raid that still has them", () => {
    const s = world(["A"], ["P"]);
    open(s, 1_000);
    s.players.set("w", player("w"));
    s.raids.push({ id: "w@1000", victim: "w", pool: { Q: 1, R: 0, B: 0, N: 0, P: 0 }, raiders: ["A"], at: 1_000 });
    expect(placeSource(s, "A", "P")).toEqual({ kind: "raid", raidId: "v@1000" });
    expect(placeSource(s, "A", "Q")).toEqual({ kind: "raid", raidId: "w@1000" });
    expect(placeTypes(s, "A")).toEqual(["Q", "P"]);
  });
});

describe("mate raid: closing", () => {
  it("closes when the pool is empty or when no raider is alive; time alone never closes it", () => {
    const s = world(["A"], ["Q"]);
    const raid = open(s);
    expect(raidsToClose(s)).toEqual([]);
    s.players.get("A")!.alive = false;
    expect(raidsToClose(s)).toEqual([{ raidId: raid.id, reason: "nobody" }]);
    s.players.get("A")!.alive = true;
    raid.pool.Q = 0;
    expect(raidsToClose(s)).toEqual([{ raidId: raid.id, reason: "empty" }]);
  });

  it("closes when no raider has a free cell next to the King", () => {
    const s = world(["A"], ["Q"]);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) if (dx || dy) put(s, "A", "P", 60 + dx, 60 + dy);
    const raid = open(s);
    expect(legalPlaceCells(s, "A")).toEqual([]);
    expect(raidsToClose(s)).toEqual([{ raidId: raid.id, reason: "nobody" }]);
  });

  it("raidClosed removes the raid", () => {
    const s = world(["A"], ["Q"]);
    const raid = open(s);
    applyEvent(s, { type: "raidClosed", raidId: raid.id, at: 2_000, reason: "nobody" });
    expect(s.raids).toEqual([]);
  });
});

describe("mate raid: rights end", () => {
  const move = (s: WorldState, playerId: string, pieceId: number) =>
    applyEvent(s, { type: "moved", playerId, pieceId, from: { x: 0, y: 0 }, to: { x: 0, y: 0 }, captured: null, at: 2_000 });

  it("taking from the raid keeps the right; moving another piece ends it", () => {
    const s = world(["A", "B"], ["Q", "R"]);
    const raid = open(s);
    const king = kingOf(s, "A")!;
    applyEvent(s, { type: "placed", playerId: "A", piece: { id: 99, owner: "A", type: "Q", x: king.x + 1, y: king.y, fresh: true }, kind: "raid", raidId: raid.id, at: 2_000 });
    expect(raid.raiders.sort()).toEqual(["A", "B"]);
    const rook = [...s.pieces.values()].find((p) => p.owner === "A" && p.type === "R")!;
    move(s, "A", rook.id);
    expect(raid.raiders).toEqual(["B"]);
  });

  it("a capture-recruit placement is another move and ends the right", () => {
    const s = world(["A"], ["Q"]);
    const raid = open(s);
    const king = kingOf(s, "A")!;
    applyEvent(s, { type: "placed", playerId: "A", piece: { id: 99, owner: "A", type: "N", x: king.x + 1, y: king.y, fresh: true }, kind: "recruit", at: 2_000 });
    expect(raid.raiders).toEqual([]);
    expect(raidsToClose(s)).toEqual([{ raidId: raid.id, reason: "nobody" }]);
  });

  it("being put in check ends the right of that raider only", () => {
    const s = world(["A", "B"], ["Q"]);
    const raid = open(s);
    applyEvent(s, { type: "checkStarted", playerId: "A", at: 2_000, by: "B" });
    expect(raid.raiders).toEqual(["B"]);
  });

  it("dying or hibernating ends the right, so a later respawn does not bring it back", () => {
    const s = world(["A", "B", "C"], ["Q"]);
    const raid = open(s);
    applyEvent(s, { type: "hibernated", playerId: "A", at: 2_000, until: 9_000, reason: "quiet" });
    applyEvent(s, { type: "despawned", playerId: "B", at: 2_000, reason: "idle" });
    expect(raid.raiders).toEqual(["C"]);
  });

  it("the raid closes once the last raider loses the right, even with pieces left", () => {
    const s = world(["A"], ["Q", "R"]);
    const raid = open(s);
    applyEvent(s, { type: "checkStarted", playerId: "A", at: 2_000, by: null });
    expect(raidsToClose(s)).toEqual([{ raidId: raid.id, reason: "nobody" }]);
  });
});

describe("mate raid: snapshots", () => {
  it("a snapshot written with the old expiresAt loads and the field is dropped", () => {
    const s = world(["A"], ["Q"]);
    open(s);
    const snap = JSON.parse(JSON.stringify(toSnapshot(s)));
    snap.raids[0].expiresAt = 5;
    const back = fromSnapshot(snap);
    expect(back.raids[0]).not.toHaveProperty("expiresAt");
    expect(raidsToClose(back)).toEqual([]);
  });

  it("an open raid survives toSnapshot, JSON and fromSnapshot (restart or resync mid-raid)", () => {
    const s = world(["A"], ["Q", "P"]);
    const raid = open(s);
    const back = fromSnapshot(JSON.parse(JSON.stringify(toSnapshot(s))));
    expect(back.raids).toEqual([raid]);
    expect(checkPlace(back, "A", "Q", { x: 61, y: 60 }, 1_000)).toBeNull();
    back.raids[0]!.pool.Q = 0;
    expect(s.raids[0]!.pool.Q).toBe(1); // restored raids are copies, not shared state
  });

  it("a snapshot from before the raid loads as no raid and drops the old reward fields", () => {
    const s = world(["A"], []);
    const snap = JSON.parse(JSON.stringify(toSnapshot(s)));
    delete snap.raids;
    snap.players[0].placeQueue = ["P", "P"];
    snap.players[0].attackSince = { x: 1 };
    snap.players[0].pendingPlace = { kind: "reward", type: "Q" };
    const back = fromSnapshot(snap);
    expect(back.raids).toEqual([]);
    const p = back.players.get(snap.players[0].id) as unknown as Record<string, unknown>;
    expect(p.placeQueue).toBeUndefined();
    expect(p.attackSince).toBeUndefined();
    expect(p.pendingPlace).toBeNull();
  });
});
