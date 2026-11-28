// Copyright 2026 Andrius Jaškauskas
// SPDX-License-Identifier: Apache-2.0
import { referenceAction, REFERENCES, type ReferenceName } from './references.js';
import { runGame, type Bot, type GameOptions, type GameResult, type RecordLine } from './sim.js';

/** A reference opponent as a bot. */
export const referenceBot = (name: ReferenceName): Bot => (view) => referenceAction(name, view.state, view.me, view.rng);

export const isReference = (name: string): name is ReferenceName => (REFERENCES as readonly string[]).includes(name);

export interface BenchOptions extends Omit<GameOptions, 'seed' | 'record'> {
  /** The references to play against: one army each, so `['smart', 'smart']` is a three-army game. */
  opponents: ReferenceName[];
  /** Games to play; game i uses seed `seed + i`. Default 10. */
  games?: number;
  seed?: number;
  /** Receives every record line of every game. */
  record?: (line: RecordLine) => void;
}

export interface BenchReport {
  games: number;
  /** Games the bot won as the last army standing. */
  wins: number;
  /** Games ended by the turn cap with the bot still standing. */
  survived: number;
  /** Games the bot was removed from. */
  lost: number;
  captures: number;
  mates: number;
  rejected: number;
  results: GameResult[];
}

/**
 * Plays `bot` against the references, rotating its seat so a fixed position favours nobody.
 * The kit scores nothing but what happened: wins, survivals, losses, captures, mates.
 */
export async function bench(bot: Bot, opts: BenchOptions): Promise<BenchReport> {
  const games = opts.games ?? 10;
  const seed = opts.seed ?? 1;
  const n = opts.opponents.length + 1;
  const report: BenchReport = { games, wins: 0, survived: 0, lost: 0, captures: 0, mates: 0, rejected: 0, results: [] };
  for (let g = 0; g < games; g++) {
    const seats = [{ name: 'bot', bot }, ...opts.opponents.map((name) => ({ name, bot: referenceBot(name) }))];
    // Rotate: the bot sits in seat g mod n.
    const shift = g % n;
    const order = seats.map((_, i) => seats[(i - shift + n) % n]!);
    const result = await runGame(order, { ...opts, seed: seed + g, record: opts.record });
    const me = result.armies.find((a) => a.name === 'bot')!;
    if (result.winner === me.id) report.wins++;
    else if (me.alive) report.survived++;
    else report.lost++;
    report.captures += me.captures;
    report.mates += me.mates;
    report.rejected += me.rejected;
    report.results.push(result);
  }
  return report;
}
