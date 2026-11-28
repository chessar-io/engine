# Contributing

Thank you for helping. Bug fixes, performance work, tests and documentation are welcome and get a normal review.

## Run the tests

```
npm ci
npm test
```

`npm test` runs the type check and every test. Run it before you open a pull request. `npm run build` compiles to `dist/`.

## What a pull request needs

- **A test with every behaviour change**, one that fails without the change.
- **Zero runtime dependencies.** `package.json` has no `dependencies` or `peerDependencies`; a test enforces it. Dev dependencies only.
- **Small and focused.** One concern per pull request.
- **Sign off every commit** with `git commit -s` (the [Developer Certificate of Origin](https://developercertificate.org/)): a `Signed-off-by: Your Name <you@example.com>` line states that you wrote the change or may submit it under Apache-2.0.

## Rules of the game

The rules are the game itself. **Any change to a game rule needs the maintainers' approval first.** Open an issue that describes the change and why, and label the pull request `rules`. Until the maintainers approve, such a pull request is not reviewed or merged. The rules are written in [docs/rules.md](docs/rules.md), and the code has to match that file.

## Scope

This repository is the engine and the bot test kit. The live service (server, ladder, accounts) is not part of it and is not accepted here.
