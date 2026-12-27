#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../.." && pwd)"
cd "$repo_root"

ui_contract="${CLINIC_UI_CONTRACT:-$repo_root/apps/clinic/docs/contracts/ui.md}"
people_fixture="${CLINIC_PEOPLE:-$repo_root/apps/clinic/spec/fixtures/people.json}"

if [ ! -f "$ui_contract" ]; then
  echo "Missing UI contract file: $ui_contract (set CLINIC_UI_CONTRACT if outside apps/clinic)" >&2
  exit 1
fi

if [ ! -f "$people_fixture" ]; then
  echo "Missing people fixture file: $people_fixture (set CLINIC_PEOPLE if outside apps/clinic)" >&2
  exit 1
fi

export CLINIC_UI_CONTRACT="$ui_contract"
export CLINIC_PEOPLE="$people_fixture"

tsc_bin="$repo_root/node_modules/.bin/tsc"
if [ ! -x "$tsc_bin" ]; then
  tsc_bin="$(command -v tsc)"
fi

"$tsc_bin" --noEmit -p apps/clinic/design/scripts/tsconfig.json
node --test apps/clinic/design/scripts/design.test.ts
node apps/clinic/design/scripts/export-tokens.ts --local --check
