#!/usr/bin/env node
// Copyright 2026 Andrius Jaškauskas
// SPDX-License-Identifier: Apache-2.0
import { createWriteStream } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { FIXTURES } from './fixtures.js';
import { bench, isReference } from './bench.js';
import { REFERENCES, type ReferenceName } from './references.js';
import { processBot } from './protocol.js';
import type { Bot } from './sim.js';

const USAGE = `chessar-bench: run your bot against the reference opponents on a local board.

Usage:
  chessar-bench <bot.js>             a module whose default export is a bot function (view) => action | null
  chessar-bench --cmd "<command>"    a bot in any language that speaks the line protocol (docs/line-protocol.md)

Options:
  --vs smart,brawler   references to play against, one army each (default: smart,brawler)
                       known: ${REFERENCES.join(', ')}
  --games N            games to play (default 10); game i uses seed + i
  --seed N             first seed (default 1)
  --turns N            cycle cap per game (default 300)
  --fixture NAME       a fixed starting position with one spot per army: ${FIXTURES.map((f) => f.name).join(', ')}
  --record FILE        write every game as JSONL
  --timeout MS         per-turn answer time of a --cmd bot (default 5000)
`;

function flags(argv: string[]): { pos: string[]; opt: Map<string, string> } {
  const pos: string[] = [];
  const opt = new Map<string, string>();
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a.startsWith('--')) {
      const v = argv[++i];
      if (v === undefined) throw new Error(`${a} needs a value`);
      opt.set(a.slice(2), v);
    } else pos.push(a);
  }
  return { pos, opt };
}

const int = (opt: Map<string, string>, key: string, dflt: number): number => {
  const v = opt.get(key);
  if (v === undefined) return dflt;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1) throw new Error(`--${key} must be a positive integer`);
  return n;
};

async function main(): Promise<number> {
  const argv = process.argv.slice(2);
  if (!argv.length || argv.includes('--help') || argv.includes('-h')) {
    console.log(USAGE);
    return argv.length ? 0 : 1;
  }
  const { pos, opt } = flags(argv);
  const vs = (opt.get('vs') ?? 'smart,brawler').split(',').filter(Boolean);
  const bad = vs.find((v) => !isReference(v));
  if (bad) throw new Error(`unknown reference "${bad}"; known: ${REFERENCES.join(', ')}`);

  let bot: Bot;
  let close = () => {};
  const cmd = opt.get('cmd');
  if (cmd) {
    const [command, ...args] = cmd.split(/\s+/).filter(Boolean);
    if (!command) throw new Error('--cmd is empty');
    const p = processBot(command, args, int(opt, 'timeout', 5000));
    bot = p;
    close = () => p.close();
  } else if (pos[0]) {
    const mod = await import(pathToFileURL(resolve(pos[0])).href);
    if (typeof mod.default !== 'function') throw new Error(`${pos[0]} has no default export function`);
    bot = mod.default;
  } else throw new Error('give a bot module or --cmd');

  const out = opt.has('record') ? createWriteStream(opt.get('record')!) : null;
  try {
    const report = await bench(bot, {
      opponents: vs as ReferenceName[],
      games: int(opt, 'games', 10),
      seed: int(opt, 'seed', 1),
      maxTurns: int(opt, 'turns', 300),
      fixture: opt.get('fixture'),
      record: out ? (line) => out.write(`${JSON.stringify(line)}\n`) : undefined,
    });
    const { games, wins, survived, lost, captures, mates, rejected } = report;
    console.log(`bot vs ${vs.join(', ')} · ${games} games`);
    console.log(`  won ${wins}  survived ${survived}  lost ${lost}`);
    console.log(`  captures ${captures}  mates ${mates}  refused actions ${rejected}`);
    return 0;
  } finally {
    close();
    if (out) await new Promise<void>((done) => out.end(done));
  }
}

main().then(
  (code) => process.exit(code),
  (e: Error) => {
    console.error(`chessar-bench: ${e.message}`);
    process.exit(2);
  },
);
