// Copyright 2026 Andrius Jaškauskas
// SPDX-License-Identifier: Apache-2.0
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { toSnapshot, type PieceType, type Snapshot } from '../index.js';
import type { Action } from './helpers.js';
import type { Bot, TurnView } from './sim.js';

/**
 * The line protocol: a bot in any language is a process. Every turn the kit writes ONE line of JSON to its stdin
 * and reads ONE line of JSON from its stdout. Everything else on stdout is ignored; stderr is passed through.
 * The full description is docs/line-protocol.md.
 */
export const PROTOCOL_VERSION = 1;

/** The line the kit writes: the board and every legal action of the army. */
export interface TurnMessage {
  protocol: typeof PROTOCOL_VERSION;
  type: 'turn';
  turn: number;
  you: string;
  moves: { pieceId: number; to: { x: number; y: number }; capture: number | null }[];
  places: { type: PieceType; to: { x: number; y: number } }[];
  snapshot: Snapshot;
}

/** The line the bot answers with. Anything else, or no line in time, passes the turn. */
export type ReplyMessage =
  | { move: { pieceId: number; to: { x: number; y: number } } }
  | { place: { type: PieceType; to: { x: number; y: number } } }
  | { pass: true };

export const turnMessage = (v: TurnView): TurnMessage => ({
  protocol: PROTOCOL_VERSION,
  type: 'turn',
  turn: v.turn,
  you: v.me,
  moves: v.moves,
  places: v.places,
  snapshot: toSnapshot(v.state),
});

const isCell = (c: unknown): c is { x: number; y: number } =>
  !!c && typeof (c as { x: unknown }).x === 'number' && typeof (c as { y: unknown }).y === 'number';

/** One reply line as an action; null (a pass) for a pass, an empty line, bad JSON or an unknown shape. */
export function parseReply(line: string): Action | null {
  let msg: unknown;
  try {
    msg = JSON.parse(line);
  } catch {
    return null;
  }
  const m = msg as Partial<{ move: { pieceId: unknown; to: unknown }; place: { type: unknown; to: unknown } }> | null;
  if (m?.move && typeof m.move.pieceId === 'number' && isCell(m.move.to)) {
    return { kind: 'move', pieceId: m.move.pieceId, to: { x: m.move.to.x, y: m.move.to.y }, capture: null };
  }
  if (m?.place && typeof m.place.type === 'string' && isCell(m.place.to)) {
    return { kind: 'place', type: m.place.type as PieceType, to: { x: m.place.to.x, y: m.place.to.y } };
  }
  return null;
}

/** A bot that is a child process speaking the line protocol. `close()` ends it. */
export function processBot(command: string, args: string[] = [], timeoutMs = 5000): Bot & { close(): void } {
  const child = spawn(command, args, { stdio: ['pipe', 'pipe', 'inherit'] });
  const lines = createInterface({ input: child.stdout! });
  const queue: string[] = [];
  let waiting: ((line: string | null) => void) | null = null;
  let closed = false;
  lines.on('line', (l) => (waiting ? waiting(l) : queue.push(l)));
  const finish = () => {
    closed = true;
    waiting?.(null);
  };
  child.on('close', finish);
  child.on('error', finish);
  child.stdin!.on('error', () => {});

  const next = (): Promise<string | null> =>
    queue.length
      ? Promise.resolve(queue.shift()!)
      : closed
        ? Promise.resolve(null)
        : new Promise((resolve) => {
            const timer = setTimeout(() => {
              waiting = null;
              resolve(null);
            }, timeoutMs);
            waiting = (l) => {
              clearTimeout(timer);
              waiting = null;
              resolve(l);
            };
          });

  const bot: Bot & { close(): void } = async (view) => {
    if (closed) return null;
    // A late reply to an earlier turn must not answer this one.
    queue.length = 0;
    child.stdin!.write(`${JSON.stringify(turnMessage(view))}\n`);
    const line = await next();
    return line === null ? null : parseReply(line);
  };
  bot.close = () => {
    closed = true;
    lines.close();
    child.stdin!.end();
    child.kill();
  };
  return bot;
}
