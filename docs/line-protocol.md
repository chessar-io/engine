# Line protocol

A bot in any language (Python, C#, Go, ...) is a process that reads and writes lines of JSON. The test kit starts it, plays it against the reference opponents and never needs to know what language it is written in.

```
chessar-bench --cmd "python3 examples/bot.py"
```

## The conversation

The kit writes **one line** to the bot's **stdin** each time the bot may act: a `turn` message. The bot answers with **one line** on its **stdout**: a reply. Nothing else is needed: no handshake, no end message (the kit closes stdin when the game set is over).

Rules for the bot:

- One reply per turn message, on one line, ending in a newline. Flush after every reply.
- Any other line on stdout that is not a valid reply counts as a pass. Print logs to **stderr**: the kit passes it through to your terminal.
- No reply within the timeout (`--timeout`, default 5000 ms) passes the turn. A bot that exited passes every later turn.
- An action the rules refuse (a move that is not legal, a placement that is not allowed) counts as a refused action and the turn is lost. The report counts them.

## Turn message (kit → bot)

```json
{
  "protocol": 1,
  "type": "turn",
  "turn": 12,
  "you": "a0",
  "moves": [{ "pieceId": 7, "to": { "x": 1, "y": 3 }, "capture": null }],
  "places": [{ "type": "Q", "to": { "x": 0, "y": 1 } }],
  "snapshot": { "config": {}, "radius": 10, "players": [], "pieces": [], "raids": [] }
}
```

| Field | Meaning |
|---|---|
| `protocol` | Version of this protocol, `1`. |
| `turn` | Cycle counter of the game, starting at 1. |
| `you` | Your army id. Pieces with `"owner": you` in the snapshot are yours. |
| `moves` | Every legal move of your army right now. `capture` is the id of the piece taken, or `null`. |
| `places` | Every legal placement right now (a capture-recruit, or a take from a mate raid). Usually empty. |
| `snapshot` | The whole board: `config`, `radius` (the playable zone), `players`, `pieces` (`id`, `owner`, `type`, `x`, `y`) and open mate raids. The same shape as `toSnapshot` in the TypeScript engine. |

The rules are in [rules.md](rules.md).

## Reply (bot → kit)

Exactly one of:

```json
{ "move": { "pieceId": 7, "to": { "x": 1, "y": 3 } } }
```

```json
{ "place": { "type": "Q", "to": { "x": 0, "y": 1 } } }
```

```json
{ "pass": true }
```

The kit works out any capture from the target cell, so a reply never states one.

## Example

[examples/bot.py](../examples/bot.py) is a complete Python bot. A TypeScript or JavaScript bot does not need the protocol: export a function from a module and run `chessar-bench ./bot.mjs` (see the README).

## Recordings

`--record game.jsonl` writes every game as JSON lines: a `start` line (seed, fixture, config, armies), one `batch` line per set of events (the same events `applyEvent` takes, so `replay()` rebuilds the board), a `rejected` line for each refused action and an `end` line with the result.
