## Secrets
`.env*` files are readable for learning key names. You must never print, echo, log, commit, copy into a file, or send a value in a chat message or subagent prompt. Run a command that needs one with the environment loaded (`. ./.env`, or `set -a; . ./.env; set +a`) so the value never reaches output. Report any accidental capture as `[secret]`.
