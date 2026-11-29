// Copyright 2026 Andrius Jaškauskas
// SPDX-License-Identifier: Apache-2.0
import { FOOTPRINT_H, FOOTPRINT_W, type WorldConfig } from '../index.js';

/** A fixed starting position: where each army's formation is centred, in seat order. */
export type Fixture = { name: string; description: string; spots: { x: number; y: number }[] };

// Spots sit on the spawn lattice (pitch 7 × 8 with the default spacing), so a fixture is a position the world itself
// could produce. Every pair of neighbours is within the 16-cell horizon the references look at.
const at = (i: number, j: number) => ({ x: i * 7, y: j * 8 });

export const FIXTURES: Fixture[] = [
  { name: 'duel', description: 'Two armies side by side, 14 cells apart.', spots: [at(-1, 0), at(1, 0)] },
  { name: 'trio', description: 'Three armies in a triangle.', spots: [at(-1, -1), at(1, -1), at(0, 1)] },
  { name: 'quad', description: 'Four armies on the corners of a square.', spots: [at(-1, -1), at(1, -1), at(-1, 1), at(1, 1)] },
  {
    name: 'crowd',
    description: 'Nine armies on a 3 × 3 grid: a crowded world from move one.',
    spots: [-1, 0, 1].flatMap((j) => [-1, 0, 1].map((i) => at(i, j))),
  },
];

export function fixtureByName(name: string): Fixture {
  const f = FIXTURES.find((x) => x.name === name);
  if (!f) throw new Error(`unknown fixture "${name}"; known: ${FIXTURES.map((x) => x.name).join(', ')}`);
  return f;
}

/** The zone radius that holds every formation of a fixture (the world's minimum applies when it is larger). */
export function fixtureRadius(f: Fixture, config: Pick<WorldConfig, 'zoneMinRadius'>): number {
  const reach = Math.max(...f.spots.flatMap((p) => [Math.abs(p.x) + FOOTPRINT_W, Math.abs(p.y) + FOOTPRINT_H]));
  return Math.max(config.zoneMinRadius, reach);
}
