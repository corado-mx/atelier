#!/usr/bin/env bash
set -euo pipefail

# Pre-fetches and verifies the pinned Quint Rust evaluator binary before
# running `quint run`, so Quint never downloads an unverified binary at runtime.
QUINT_EVALUATOR_VERSION="v0.8.0"
QUINT_EVALUATOR_TRIPLE="x86_64-unknown-linux-gnu"
QUINT_EVALUATOR_ARCHIVE="quint_evaluator-${QUINT_EVALUATOR_TRIPLE}.tar.gz"
QUINT_EVALUATOR_URL="https://github.com/quint-co/quint/releases/download/evaluator/${QUINT_EVALUATOR_VERSION}/${QUINT_EVALUATOR_ARCHIVE}"
QUINT_EVALUATOR_TAR_SHA256="774020b648a887f511d040fd564a8223c62a996b80f8dc50ea24d8630235be51"
QUINT_EVALUATOR_BIN_SHA256="e9ddf0b63e9275b8684fb5b3a12f1f3e960851610260853ece9ffdea6c0857c0"

DEST_DIR="${HOME}/.quint/rust-evaluator-${QUINT_EVALUATOR_VERSION}"
DEST_BIN="${DEST_DIR}/quint_evaluator"

if [ -x "${DEST_BIN}" ]; then
  if echo "${QUINT_EVALUATOR_BIN_SHA256}  ${DEST_BIN}" | sha256sum -c - >/dev/null 2>&1; then
    exit 0
  fi
  echo "Existing ${DEST_BIN} failed SHA-256 verification; re-fetching." >&2
fi

mkdir -p "${DEST_DIR}"
ARCHIVE_PATH="${DEST_DIR}/${QUINT_EVALUATOR_ARCHIVE}"
trap 'rm -f "${ARCHIVE_PATH}"' EXIT

curl -fsSL "${QUINT_EVALUATOR_URL}" -o "${ARCHIVE_PATH}"
echo "${QUINT_EVALUATOR_TAR_SHA256}  ${ARCHIVE_PATH}" | sha256sum -c -
tar -xzf "${ARCHIVE_PATH}" -C "${DEST_DIR}"
chmod +x "${DEST_BIN}"
echo "${QUINT_EVALUATOR_BIN_SHA256}  ${DEST_BIN}" | sha256sum -c -
