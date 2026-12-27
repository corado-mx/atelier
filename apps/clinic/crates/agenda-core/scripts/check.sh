#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CRATE_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
SKIP_KANI="${SKIP_KANI:-0}"

for arg in "$@"; do
  case "${arg}" in
    --skip-kani)
      SKIP_KANI=1
      ;;
    -h|--help)
      echo "Usage: $(basename "$0") [--skip-kani]"
      echo "Runs cargo fmt --check, clippy (-D warnings), test, and kani in agenda-core."
      exit 0
      ;;
    *)
      echo "Unknown option: ${arg}" >&2
      echo "Usage: $(basename "$0") [--skip-kani]" >&2
      exit 2
      ;;
  esac
done

cd "${CRATE_DIR}"

echo "== cargo fmt --check =="
cargo fmt --check

echo "== cargo clippy --all-targets -- -D warnings =="
cargo clippy --all-targets -- -D warnings

echo "== cargo test =="
cargo test

if [ "${SKIP_KANI}" = "1" ]; then
  echo "== cargo kani (skipped) =="
else
  echo "== cargo kani =="
  cargo kani
fi
