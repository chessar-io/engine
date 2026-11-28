import { describe, expect, it } from "vitest";
import {
  FOOTPRINT_H,
  FOOTPRINT_W,
  FRESH_ARMY_MATERIAL,
  addPiece,
  createWorld,
  findSpawn,
  makeConfig,
  materialScores,
  warlordStack,
  type Player,
  type WorldState,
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

describe("spawn by similar army material", () => {
  it("prefers a peer-sized neighbour over a distant leader", () => {
    const cfg = makeConfig();
    const stepX = FOOTPRINT_W + cfg.spawnSpacing - 1;
    const stepY = FOOTPRINT_H + cfg.spawnSpacing - 1;
    const s = createWorld(cfg, 50);

    const placeStack = (
      owner: string,
      cx: number,
      cy: number,
      startId: number,
      extraPawns: number,
    ) => {
      s.players.set(owner, player(owner));
      let n = startId;
      for (const c of warlordStack(cx, cy)) {
        addPiece(s, {
          id: n++,
          owner,
          type: c.type,
          x: c.x,
          y: c.y,
          fresh: c.type === "P",
        });
      }
      let x = 90 + startId;
      for (let i = 0; i < extraPawns; i++) {
        addPiece(s, {
          id: n++,
          owner,
          type: "P",
          x: x++,
          y: 90,
          fresh: false,
        });
      }
      return n;
    };

    // Fat leader far west (70); peer-sized army at east lattice (39).
    // Fresh spawn (39) should sit next to the peer, not the fat leader.
    let id = placeStack("fat", -2 * stepX, 0, 1, 31);
    id = placeStack("peer", stepX, 0, id, 0);
    expect(materialScores(s).get("fat")).toBe(70);
    expect(materialScores(s).get("peer")).toBe(FRESH_ARMY_MATERIAL);

    const spot = findSpawn(s, undefined, FRESH_ARMY_MATERIAL);
    const dFat = Math.max(Math.abs(spot.x - -2 * stepX), Math.abs(spot.y - 0));
    const dPeer = Math.max(Math.abs(spot.x - stepX), Math.abs(spot.y - 0));
    expect(dPeer).toBeLessThan(dFat);
    expect(spot.x === -2 * stepX && spot.y === 0).toBe(false);
    expect(spot.x === stepX && spot.y === 0).toBe(false);
    void stepY;
    void id;
  });
});
