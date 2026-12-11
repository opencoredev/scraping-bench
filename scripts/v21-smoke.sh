#!/usr/bin/env bash
# v2.1 expansion smoke run: sample inputs -> offline verify -> optional live drift check ->
# local mock burst at the shared-host bound. No provider calls, no paid APIs.
# Usage: scripts/v21-smoke.sh [--live]
set -euo pipefail
cd "$(dirname "$0")/.."
out="$(mktemp -d)"
cli=(node --experimental-strip-types src/expansion/cli.ts)
"${cli[@]}" roadmap
"${cli[@]}" sample --dir "$out"
timeout 60 "${cli[@]}" verify --tasks "$out/manifest.json" --outcomes "$out/outcomes.jsonl" --out "$out/report.json"
if [[ "${1:-}" == "--live" ]]; then
  timeout 60 "${cli[@]}" verify --tasks "$out/manifest.json" --outcomes "$out/outcomes.jsonl" --out "$out/report-live.json" --live
fi
timeout 60 "${cli[@]}" burst --concurrency 4 --calls 40 --delay-ms 25 --rate-limit-every 10
echo "reports in $out"
