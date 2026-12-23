#!/bin/bash
# Обход всех страниц store/ в Playwright на нужных ширинах: bash .claude/tools/pw-sweep.sh 1440 1024 768 375 320
# Отчеты out-<ширина>.txt пишутся во временную папку (печатается в начале).
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
WORK="${TMPDIR:-/tmp}/joim-pw-sweep"; mkdir -p "$WORK"; echo "отчеты: $WORK"
PAGES=$(cd "$ROOT/store" && find . -name index.html ! -path './assets/*' | sed 's|^\.||; s|index.html$||' | sort | python3 -I -c 'import json,sys;print(json.dumps([l.strip() for l in sys.stdin if l.strip()]))')
cd "$WORK"
one() { # своя сессия на ширину, чтобы ширины шли параллельно
  local w=$1 n="joim-sweep-$1"
  playwright-cli --session "$n" open about:blank >/dev/null 2>&1
  sed "s|__W__|$w|; s|__PAGES__|$PAGES|" "$ROOT/.claude/tools/pw-sweep.js" > "run-$w.js"
  playwright-cli --session "$n" run-code --filename="run-$w.js" > "out-$w.txt" 2>&1
  echo "$w: $(sed -n 2p "out-$w.txt" | python3 -I -c 'import json,sys;r=json.loads(json.loads(sys.stdin.read()));print(len(r),"находок");[print(" ",*x) for x in r]' 2>&1 | head -40)"
  playwright-cli --session "$n" close >/dev/null 2>&1
}
i=0
for w in "$@"; do one "$w" & i=$((i+1)); [ $((i % 3)) -eq 0 ] && wait; done
wait
