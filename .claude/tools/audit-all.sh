#!/bin/bash
# Полный аудит в восемь потоков: bash .claude/tools/audit-all.sh [ширины, по умолчанию 320,1440]
# Те же проверки и страницы, что у audit.mjs, отчеты частей печатаются подряд.
cd "$(dirname "$0")/../.." || exit 1
W="${1:-320,1440}"; T="$(mktemp -d)"
for i in 1 2 3 4 5 6 7 8; do node .claude/tools/audit.mjs --widths "$W" --part "$i/8" > "$T/$i.txt" 2>&1 & done
wait; cat "$T"/*.txt
