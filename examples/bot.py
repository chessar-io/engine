# A bot in Python over the line protocol (docs/line-protocol.md): one JSON line in, one JSON line out.
# Run it with:  npx chessar-bench --cmd "python3 examples/bot.py"
import json
import random
import sys

for line in sys.stdin:
    turn = json.loads(line)
    moves = turn["moves"]
    if moves:
        m = random.choice(moves)
        print(json.dumps({"move": {"pieceId": m["pieceId"], "to": m["to"]}}), flush=True)
    else:
        print(json.dumps({"pass": True}), flush=True)
