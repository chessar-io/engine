# Changelog

All notable changes to `@chessar/engine`. The project follows [semantic versioning](https://semver.org/): a change to the rules of the game is a major or minor release, never a patch.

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
