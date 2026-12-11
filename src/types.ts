// Copyright 2026 Andrius Jaškauskas
// SPDX-License-Identifier: Apache-2.0
export type PieceType = 'K' | 'Q' | 'R' | 'B' | 'N' | 'P';

export interface Cell {
  x: number;
  y: number;
}

export interface Piece extends Cell {
  id: number;
  owner: string;
  type: PieceType;
  /** Pawn may still make its 2-cell first move (restored on every deployment). */
  fresh: boolean;
}

export type PlayerKind = 'human' | 'agent';

/** Placement waiting for the next move: the type of the piece just captured (capture-recruit). */
export type PendingPlace = { kind: 'recruit'; type: PieceType };

/** Pieces left in a raid pool, by type (the King is never in it). */
export type RaidPool = Record<'Q' | 'R' | 'B' | 'N' | 'P', number>;

/**
 * Mate raid: the non-King pieces of a fallen army as a shared pool. Every raider (an alive army that was
 * attacking the King at that moment) may take pieces first come, first served, one per move, until the pool is
 * empty or no raider keeps the right (it ends when the raider moves another piece, is put in check, dies or hibernates, or has no free cell). No timer.
 */
export interface Raid {
  /** `<fallen player id>@<epoch ms>`. */
  id: string;
  victim: string;
  pool: RaidPool;
  raiders: string[];
  at: number;
}

export interface Player {
  id: string;
  name: string;
  color: string;
  /** Human browser player vs API agent. */
  kind: PlayerKind;
  /** Owner username for agents; null for humans. */
  owner: string | null;
  /** A built-in army of the service (an NPC), never a person: its owner is the service. Set at join from the internal-account rule. */
  npc?: boolean;
  alive: boolean;
  /** Server epoch ms when the personal cooldown ends; 0 = ready. */
  readyAt: number;
  spawnedAt: number;
  /** Successful moves and placements this life (0 = never moved → idle safety cap applies). */
  movesThisLife: number;
  /** Epoch ms when the quiet-exit window started; null until the army moves or is touched. */
  quietSince: number | null;
  /** Epoch ms when the current check began; null when not in check. */
  checkedSince: number | null;
  /** Player whose command started the current check (mate credit fallback); null if it came from a removal. */
  checkedBy: string | null;
  /**
   * Epoch ms when unanswered check kills the army (`max(checkStart, readyAt) + checkGraceCycles * cooldown`).
   * Null when not in check. Cleared when the check ends.
   */
  checkDeadline: number | null;
  /** Epoch ms when this King became checkmated (rescue window open); null otherwise. */
  matedAt: number | null;
  /** Player credited for the pending mate (last hit); null if nobody qualifies. */
  matedBy: string | null;
  /** Epoch ms when a leave/surrender delay ends; 0 if not leaving. Under check → mate-credit path. */
  leaveUntil: number;
  /** Epoch ms until a hibernated army may return; 0 if not hibernating. */
  hibernateUntil: number;
  /**
   * Right to capture this army's pawn en passant: the pawn that just double-stepped and the empty cell it
   * skipped. Cleared by the army's next move/placement or by `enPassantEnded` when its cooldown ends.
   */
  enPassant?: { pieceId: number; cell: Cell } | null;
  /** Capture-recruit waiting for the next move. */
  pendingPlace: PendingPlace | null;
  /** True right after taking a piece from a mate raid, until the following move (earned exit). */
  earnedExit: boolean;
  /** True once this life was touched (piece lost or check): the idle safety cap no longer applies. */
  touched: boolean;
  captures: number;
  mates: number;
  deaths: number;
}

export interface WorldConfig {
  /** One cycle: personal cooldown after every move, and the checkmate rescue window. */
  cooldownMs: number;
  maxRange: number;
  spawnSpacing: number;
  /** Idle + no lost piece cycles before auto-hibernate (Quiet Exit). Under check → mate path instead. */
  quietExitCycles: number;
  /** Cycles after ready-under-check to answer or die (check clock). */
  checkGraceCycles: number;
  /** Cycles before a hibernated army may return. */
  returnLockoutCycles: number;
  /** Never-moved, never-touched army despawns after this many cycles from spawn. */
  idleSafetyCapCycles: number;
  /** Floor for active-zone radius (cells from origin). */
  zoneMinRadius: number;
  /** Active radius ≈ zoneDensity × √(alive players). */
  zoneDensity: number;
  /** Chebyshev king distance for nearby chat delivery (not game rules). */
  chatRange: number;
}

/**
 * What the engine remembers about `pieces` so that a question about one army does not read the whole board.
 * `addPiece`, `removePiece` and `applyEvent` keep it; it is rebuilt when `pieces` was replaced or changed by hand.
 */
export interface BoardIndex {
  /** The `pieces` map this index describes. */
  of: Map<number, Piece>;
  /** How many pieces it counts. A different `pieces.size` means the map was changed by hand: the index is rebuilt. */
  size: number;
  /** Pieces per owner, each owner's in the order they stand in `pieces`. */
  owners: Map<string, Map<number, Piece>>;
  /** Cells whose content changed since checks were last settled (`settleEvents`); null: unknown, look at every King. */
  changed: Set<number> | null;
}

export interface WorldState {
  config: WorldConfig;
  radius: number;
  players: Map<string, Player>;
  pieces: Map<number, Piece>;
  /** Spatial index: cellKey(x, y) -> piece id. */
  board: Map<number, number>;
  /** Open mate raids, oldest first. */
  raids: Raid[];
  /** Built on first use. A piece never changes its owner or its id while it is on the board. */
  index?: BoardIndex;
}

export interface Snapshot {
  config: WorldConfig;
  radius: number;
  players: Player[];
  pieces: Piece[];
  /** Open mate raids; absent in snapshots from before the raid (= none). */
  raids?: Raid[];
}

/** Longest slider reach. Lattice pitch = footprint + spawnSpacing − 1; exact first-move safety is checked at placement. */
export const DEFAULT_MAX_RANGE = 4;

/** Warlord Stack AABB height — used for spawn lattice pitch. */
export const FOOTPRINT_H = 5;
/** Warlord Stack AABB width — used for spawn lattice pitch. */
export const FOOTPRINT_W = 4;

/** Vertical lattice step (also the zone grow step when both pitches differ). */
export const spawnPitch = (c: WorldConfig) => FOOTPRINT_H + c.spawnSpacing - 1;

/**
 * Build a world config. `spawnSpacing` defaults to `maxRange` unless explicitly overridden
 * (lattice pitch stays footprint + spacing − 1; safeFirstMove covers scattered pieces).
 */
export function makeConfig(overrides: Partial<WorldConfig> = {}): WorldConfig {
  const merged: WorldConfig = {
    cooldownMs: 10_000,
    maxRange: DEFAULT_MAX_RANGE,
    spawnSpacing: DEFAULT_MAX_RANGE,
    quietExitCycles: 15,
    checkGraceCycles: 3,
    returnLockoutCycles: 15,
    idleSafetyCapCycles: 90,
    zoneMinRadius: 10,
    zoneDensity: 4,
    chatRange: 16,
    ...overrides,
  };
  merged.spawnSpacing = overrides.spawnSpacing ?? merged.maxRange;
  return merged;
}

export const DEFAULT_CONFIG: WorldConfig = makeConfig();

/** One cycle = one personal cooldown duration. */
export const cycleMs = (c: WorldConfig) => c.cooldownMs;

/** Classic material values (chess.com style) — the player list ranks by the sum. King counts 0. */
export const PIECE_VALUE: Record<PieceType, number> = { K: 0, Q: 9, R: 5, B: 3, N: 3, P: 1 };

/** Non-King types placeable by recruit or taken from a raid. */
export const PLACEABLE_TYPES: PieceType[] = ['Q', 'R', 'B', 'N', 'P'];

/** A player row at join: not yet on the board (`alive: false`), every clock and counter at rest. */
export function newPlayer(id: string, name: string, color: string, extra: Partial<Player> = {}): Player {
  return {
    id,
    name,
    color,
    kind: 'human',
    owner: null,
    npc: false,
    alive: false,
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
    enPassant: null,
    touched: false,
    captures: 0,
    mates: 0,
    deaths: 0,
    ...extra,
  };
}

/** Fill fields missing from snapshots written before the growth rules (one-time snapshot migration). */
export function normalizePlayer(p: Player): Player {
  const old = p as Partial<Player> & Player;
  const pending = old.pendingPlace;
  // `placeQueue` and `attackSince` belonged to the shared mate reward and are gone with the raid.
  const { placeQueue: _queue, attackSince: _since, ...rest } = p as Player & { placeQueue?: unknown; attackSince?: unknown };
  return {
    ...rest,
    npc: old.npc ?? false,
    checkedBy: old.checkedBy ?? null,
    checkDeadline: old.checkDeadline ?? null,
    matedAt: old.matedAt ?? null,
    matedBy: old.matedBy ?? null,
    leaveUntil: old.leaveUntil ?? 0,
    // Snapshots from before en passant have no field: nothing is pending.
    enPassant: old.enPassant ?? null,
    // Only capture-recruit is pending now: a pending mate reward from an older snapshot is dropped.
    pendingPlace: pending && pending.kind === 'recruit' && (pending as Partial<PendingPlace>).type ? { kind: 'recruit', type: pending.type } : null,
    earnedExit: old.earnedExit ?? false,
    touched: old.touched ?? false,
  };
}
