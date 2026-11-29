import { describe, expect, it } from "vitest";
import {
  FRESH_ARMY_MATERIAL,
  PIECE_VALUE,
  addPiece,
  applyEvent,
  createWorld,
  fromSnapshot,
  makeConfig,
  materialScores,
  pieceAt,
  removePiece,
  toSnapshot,
  type PieceType,
  type Player,
  type WorldState,
  checkPlace,
} from "../src/index.js";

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

/** Exact material via far pawns/queens. Keeps existing combat pieces. */
function setMaterial(s: WorldState, owner: string, want: number) {
  if (!s.players.has(owner)) s.players.set(owner, player(owner));
  for (const p of [...s.pieces.values()]) {
    if (p.owner === owner && p.y >= 40) removePiece(s, p.id);
  }
  let nextId = Math.max(0, ...s.pieces.keys(), 0) + 1;
  let x = 40;
  const cur = () => materialScores(s).get(owner) ?? 0;
  while (cur() + 9 <= want) {
    addPiece(s, {
      id: nextId++,
      owner,
      type: "Q",
      x: x++,
      y: 40,
      fresh: false,
    });
  }
  while (cur() < want) {
    addPiece(s, {
      id: nextId++,
      owner,
      type: "P",
      x: x++,
      y: 41,
      fresh: false,
    });
  }
  expect(cur()).toBe(want);
}

/** A's rook on (1,0) takes victim's piece on (1,2). Capturer=A, victim=V. */
function captureSetup(
  victimId: string,
  victimPiece: PieceType,
): WorldState {
  const s = createWorld(CFG);
  s.players.set("A", player("A"));
  s.players.set(victimId, player(victimId));
  addPiece(s, { id: 1, owner: "A", type: "K", x: 0, y: 0, fresh: false });
  addPiece(s, { id: 2, owner: "A", type: "R", x: 1, y: 0, fresh: false });
  addPiece(s, {
    id: 3,
    owner: victimId,
    type: "K",
    x: 10,
    y: 10,
    fresh: false,
  });
  addPiece(s, {
    id: 4,
    owner: victimId,
    type: victimPiece,
    x: 1,
    y: 2,
    fresh: false,
  });
  return s;
}

function doCapture(s: WorldState, capturer: string) {
  const p = pieceAt(s, 1, 0)!;
  const cap = pieceAt(s, 1, 2)!;
  expect(p.owner).toBe(capturer);
  applyEvent(s, {
    type: "moved",
    playerId: capturer,
    pieceId: p.id,
    from: { x: 1, y: 0 },
    to: { x: 1, y: 2 },
    captured: cap.id,
    capturedOwner: cap.owner,
    capturedType: cap.type,
    at: 1_000,
  });
}

describe("capture-recruit parity (docs/rules.md)", () => {
  it("fresh Warlord Stack material is 39", () => {
    expect(FRESH_ARMY_MATERIAL).toBe(39);
    const sum = (
      ["Q", "R", "R", "B", "B", "N", "N", "P", "P", "P", "P", "P", "P", "P", "P"] as PieceType[]
    ).reduce((a, t) => a + PIECE_VALUE[t], 0);
    expect(sum).toBe(39);
  });

  it("A=39 captures from B=39 → A recruits", () => {
    const s = captureSetup("B", "N");
    setMaterial(s, "A", 39);
    setMaterial(s, "B", 39);
    doCapture(s, "A");
    expect(s.players.get("A")!.pendingPlace).toEqual({
      kind: "recruit",
      type: "N",
    });
  });

  it("A=42 vs B=36: A captures → no recruit; B captures → B recruits", () => {
    const aHits = captureSetup("B", "N");
    setMaterial(aHits, "A", 42);
    setMaterial(aHits, "B", 36);
    doCapture(aHits, "A");
    expect(aHits.players.get("A")!.pendingPlace).toBeNull();

    // B's rook takes A's knight (same geometry, owners swapped).
    const s = createWorld(CFG);
    s.players.set("A", player("A"));
    s.players.set("B", player("B"));
    addPiece(s, { id: 1, owner: "B", type: "K", x: 0, y: 0, fresh: false });
    addPiece(s, { id: 2, owner: "B", type: "R", x: 1, y: 0, fresh: false });
    addPiece(s, { id: 3, owner: "A", type: "K", x: 10, y: 10, fresh: false });
    addPiece(s, { id: 4, owner: "A", type: "N", x: 1, y: 2, fresh: false });
    setMaterial(s, "A", 42);
    setMaterial(s, "B", 36);
    doCapture(s, "B");
    expect(s.players.get("B")!.pendingPlace).toEqual({
      kind: "recruit",
      type: "N",
    });
  });

  it("A=20 captures Queen from C=70 → A recruits Queen", () => {
    const s = captureSetup("C", "Q");
    setMaterial(s, "A", 20);
    setMaterial(s, "C", 70);
    doCapture(s, "A");
    expect(s.players.get("A")!.pendingPlace).toEqual({
      kind: "recruit",
      type: "Q",
    });
  });

  it("a mate raid is open to a weaker army too (no material gate)", () => {
    const s = createWorld(CFG);
    s.players.set("A", player("A"));
    s.players.set("b", player("b"));
    addPiece(s, { id: 1, owner: "A", type: "K", x: 0, y: 0, fresh: false });
    addPiece(s, { id: 2, owner: "b", type: "K", x: 5, y: 5, fresh: false });
    setMaterial(s, "A", 1);
    applyEvent(s, {
      type: "raidOpened",
      raid: { id: "b@1", victim: "b", pool: { Q: 1, R: 0, B: 0, N: 0, P: 0 }, raiders: ["A"], at: 1_000 },
    });
    expect(s.raids).toHaveLength(1);
    expect(checkPlace(s, "A", "Q", { x: 1, y: 0 }, 1_000)).toBeNull();
  });

  it("client replay of a capture batch matches server pendingPlace (parity gate)", () => {
    const server = captureSetup("B", "N");
    setMaterial(server, "A", 39);
    setMaterial(server, "B", 39);
    const before = toSnapshot(server);
    const cap = pieceAt(server, 1, 2)!;
    const rook = pieceAt(server, 1, 0)!;
    const batch = [
      {
        type: "moved" as const,
        playerId: "A",
        pieceId: rook.id,
        from: { x: 1, y: 0 },
        to: { x: 1, y: 2 },
        captured: cap.id,
        capturedOwner: cap.owner,
        capturedType: cap.type,
        at: 1_000,
      },
    ];
    for (const e of batch) applyEvent(server, e);

    const client = fromSnapshot(before);
    for (const e of batch) applyEvent(client, e);
    expect(client.players.get("A")!.pendingPlace).toEqual(
      server.players.get("A")!.pendingPlace,
    );
    expect(client.players.get("A")!.pendingPlace).toEqual({
      kind: "recruit",
      type: "N",
    });

    // Same batch when victim is lighter → both stay null (gate is in applyEvent).
    const noRecruitServer = captureSetup("B", "N");
    setMaterial(noRecruitServer, "A", 42);
    setMaterial(noRecruitServer, "B", 36);
    const before2 = toSnapshot(noRecruitServer);
    const cap2 = pieceAt(noRecruitServer, 1, 2)!;
    const rook2 = pieceAt(noRecruitServer, 1, 0)!;
    const batch2 = [
      {
        type: "moved" as const,
        playerId: "A",
        pieceId: rook2.id,
        from: { x: 1, y: 0 },
        to: { x: 1, y: 2 },
        captured: cap2.id,
        capturedOwner: cap2.owner,
        capturedType: cap2.type,
        at: 1_000,
      },
    ];
    for (const e of batch2) applyEvent(noRecruitServer, e);
    const noRecruitClient = fromSnapshot(before2);
    for (const e of batch2) applyEvent(noRecruitClient, e);
    expect(noRecruitClient.players.get("A")!.pendingPlace).toBeNull();
    expect(noRecruitServer.players.get("A")!.pendingPlace).toBeNull();
  });
});
