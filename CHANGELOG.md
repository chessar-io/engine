# Changelog

All notable changes to `@chessar/engine`. The project follows [semantic versioning](https://semver.org/): a change to the rules of the game is a major or minor release, never a patch.

## 0.1.3

No change to the rules: the same games, event for event. The engine no longer reads the whole board to answer a question about one army, so its cost follows the size of a change and not the size of the world.

- An index of pieces per army (`boardIndex`), kept by `addPiece`, `removePiece` and `applyEvent`. `piecesOf`, `kingOf`, `hasLegalMove` and `captureRecruits` read one army.
- `settleEvents` looks at the Kings a change can reach, plus every King in check or with a mate pending. `syncChecks` and `evaluateMates` still read every King when a host calls them.
- `findSpawn` runs its costly first-move test last, and only for a cell that would win.
- New helpers: `ownPieces`, `materialOf`, `withGhost`, `withGhosts`.
- A state built or changed by hand keeps working: the index is built on first use and rebuilt when `pieces` holds a different number of pieces than it counted. One thing to know: a piece must not change its owner or its id while it is on the board (take it off and put it back instead).

Measured in a host world of 2,000 armies (32,000 pieces): one move with its settle went from 16 ms to 0.09 ms, one housekeeping pass from 2 s to 13 ms.

## 0.1.2

The rules text (`@chessar/engine/rules.md`) describes only the open worlds, Sandbox and Rated. No change to the engine or the kit.

## 0.1.1

No change to the engine or the kit. Releases are now published from GitHub Actions through npm trusted publishing, with provenance.

## 0.1.0

First public release.

- The rules engine: board, moves, check and mate, mate raids, capture recruits, spawn layout, events (`applyEvent`).
- World housekeeping as pure steps: stalls, check timeouts, zone shrink, raid closes, `settleEvents`.
- Bot test kit (`@chessar/engine/kit`): a seeded local simulator, fixed starting positions, the reference opponents `smart`, `brawler`, `turtle`, `trickster` and `pack`, JSONL game recordings, the `chessar-bench` command and a JSON line protocol for bots in any language.
- The rules text ships in the package (`@chessar/engine/rules.md`).
