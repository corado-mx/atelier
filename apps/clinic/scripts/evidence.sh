#!/usr/bin/env bash
# Record a red or green moment as a structured-fields-only JSON summary (never commit raw logs).
# Usage: [WS=<ws>] [TARGET=<target>] [REPORT_FILE=<path>] scripts/evidence.sh <stage> <id> <red|green> -- <command...>
#   stage: spec | design | contract | build | integrate | release | operate
#   id:    a requirement (CLN-2.1), feature (CLN-2), or SCAFFOLD id
# Exits 0 when the result matches the expectation, 1 otherwise.
set -uo pipefail
[[ $# -ge 5 ]] || { echo "usage: WS=<ws> $0 <stage> <id> <red|green> -- <command...>" >&2; exit 2; }
stage=$1 id=$2 expect=$3; shift 3; [[ ${1:-} == -- ]] && shift

script_dir=$(cd "$(dirname "$0")" && pwd)
base=${EVIDENCE_BASE:-$(cd "$script_dir/.." && pwd)}
at=$(date -u +%FT%TZ)
commit=$(git -C "$base" rev-parse --short HEAD 2>/dev/null || echo "unknown")

tmp_log=$(mktemp)
trap 'rm -f "$tmp_log"' EXIT

"$@" >"$tmp_log" 2>&1
code=$?

python3 -B -I "$script_dir/evidence-summary.py" \
  --base="$base" \
  --stage="$stage" \
  --id="$id" \
  --expect="$expect" \
  --exit-code="$code" \
  --at="$at" \
  --ws="${WS:-main}" \
  --target="${TARGET:-local}" \
  --commit="$commit" \
  --command="$*" \
  --raw-log="$tmp_log" \
  --report="${REPORT_FILE:-}" \
  --tool="${TOOL:-}" \
  --requirement-ids="${REQUIREMENT_IDS:-}"
