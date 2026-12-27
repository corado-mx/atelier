#!/usr/bin/env python3
"""Build a structured-fields-only JSON evidence summary (zero free text).

Raw logs, command lines, stdout/stderr, and assertion messages are never written
into committed evidence summaries. This helper:
1. Validates every structured input field against strict patterns/enums.
2. Extracts counts, validated failing test names, and failure kinds
   (`assertion`, `compile`, `crash`, `timeout`) from a structured report
   (JUnit XML or Playwright JSON via `--report`) or runner status lines.
3. Drops any test name that fails the conservative identifier/title pattern.
4. Runs the pinned `gitleaks` binary over the rendered JSON before writing;
   any hit refuses to write both the summary and timeline files.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET
from pathlib import Path
from typing import Any

SAFE_IDENT_RE = re.compile(r"^[A-Za-z0-9._-]{1,64}$")
REQ_ID_RE = re.compile(r"^CLN-\d+(?:\.\d+)?$")
ISO_UTC_RE = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$")
COMMIT_RE = re.compile(r"^(?:[0-9a-f]{7,40}|unknown)$")
CI_RUN_URL_RE = re.compile(
    r"^https://github\.com/[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+/actions/runs/\d+(?:/attempts/\d+)?$"
)

MAX_TEST_NAME_LEN = 120
RUST_TEST_NAME_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*(?:::[A-Za-z0-9_]+)*$")
TITLE_TOKEN_RE = re.compile(r"^(?:@CLN-\d+(?:\.\d+)?|[A-Za-z0-9][A-Za-z0-9._:-]*)$")
CURP_RE = re.compile(r"\b[A-Z]{4}\d{6}[HM][A-Z]{5}[A-Z0-9]\d\b")
LONG_DIGIT_RUN_RE = re.compile(r"\d{6,}")

ALLOWED_STAGES = frozenset(
    {"spec", "design", "contract", "build", "integrate", "release", "operate"}
)
ALLOWED_TARGETS = frozenset({"local", "fake", "stack", "candidate"})
ALLOWED_TOOLS = frozenset(
    {
        "cargo-nextest",
        "cargo-test",
        "playwright",
        "vitest",
        "vite-plus",
        "kani",
        "quint",
        "k6",
        "command",
    }
)
ALLOWED_FAILURE_KINDS = frozenset({"assertion", "compile", "crash", "timeout"})

CRASH_HINT_RE = re.compile(
    r"(?i)\b(?:SIGSEGV|SIGABRT|SIGBUS|SIGKILL|SIGILL|SIGFPE|segmentation fault|aborted|core dumped|interrupted)\b"
)
TIMEOUT_HINT_RE = re.compile(r"(?i)\b(?:timed?\s*out|timeout)\b")
COMPILE_HINT_RE = re.compile(
    r"(?:could not compile|error\[E\d{4}\]|error TS\d{4}:|failed to compile)"
)


class _SafeArgumentParser(argparse.ArgumentParser):
    """ArgumentParser that never echoes raw input values in stderr error messages."""

    def error(self, message: str) -> None:  # noqa: ARG002
        print("error: invalid or missing command-line arguments", file=sys.stderr)
        self.exit(2)


def validate_ident(name: str, value: str) -> str:
    """Validate path-component identifiers (`^[A-Za-z0-9._-]{1,64}$`, no `..`)."""
    if not value or value in {".", ".."} or ".." in value or not SAFE_IDENT_RE.fullmatch(value):
        raise ValueError(
            f"invalid --{name} (must match ^[A-Za-z0-9._-]{{1,64}}$ without '..')"
        )
    return value


def validate_timestamp(value: str) -> str:
    if not ISO_UTC_RE.fullmatch(value):
        raise ValueError("invalid --at (expected YYYY-MM-DDTHH:MM:SSZ)")
    return value


def validate_commit(value: str) -> str:
    if not COMMIT_RE.fullmatch(value):
        raise ValueError("invalid --commit (expected hex SHA or 'unknown')")
    return value


def validate_test_name(raw_name: str) -> str | None:
    """Return a clean test name if it matches our conservative pattern, else None (drop)."""
    if not raw_name or "\n" in raw_name or "\r" in raw_name or "\t" in raw_name:
        return None
    name = raw_name.strip()
    if not name or len(name) > MAX_TEST_NAME_LEN:
        return None
    if CURP_RE.search(name) or LONG_DIGIT_RUN_RE.search(name):
        return None
    if sum(ch.isdigit() for ch in name) >= 8:
        return None
    if RUST_TEST_NAME_RE.fullmatch(name):
        return name
    tokens = name.split(" ")
    if any(not tok or not TITLE_TOKEN_RE.fullmatch(tok) for tok in tokens):
        return None
    if not any(tok.startswith("@CLN-") or tok[0].isalpha() for tok in tokens):
        return None
    return name


def infer_tool(command: str, override: str | None) -> str:
    """Resolve and validate the tool enum value (the command string itself is never stored)."""
    if override:
        if override not in ALLOWED_TOOLS:
            raise ValueError(
                f"invalid --tool (allowed: {', '.join(sorted(ALLOWED_TOOLS))})"
            )
        return override
    if "nextest" in command:
        return "cargo-nextest"
    if "cargo test" in command:
        return "cargo-test"
    if "playwright" in command:
        return "playwright"
    if "vitest" in command:
        return "vitest"
    if "vp check" in command or "vp build" in command:
        return "vite-plus"
    if "kani" in command:
        return "kani"
    if "quint" in command:
        return "quint"
    if "k6" in command:
        return "k6"
    return "command"


def classify_failure_kind(tag: str, failure_type: str, text_hint: str) -> str:
    """Classify a failure strictly into assertion | compile | crash | timeout."""
    combined = f"{failure_type} {text_hint}"
    if TIMEOUT_HINT_RE.search(combined):
        return "timeout"
    if tag == "error" or CRASH_HINT_RE.search(combined):
        return "crash"
    if COMPILE_HINT_RE.search(combined):
        return "compile"
    return "assertion"


def parse_junit_report(xml_text: str) -> tuple[dict[str, int], list[dict[str, str]]]:
    """Parse counts, validated test names, and failure kinds from JUnit XML (no messages kept)."""
    root = ET.fromstring(xml_text)
    passed = 0
    failed = 0
    failures: list[dict[str, str]] = []
    seen: set[str] = set()

    for case in root.iter("testcase"):
        if case.find("skipped") is not None:
            continue
        failure_el = case.find("failure")
        error_el = case.find("error")
        if failure_el is None and error_el is None:
            passed += 1
            continue
        failed += 1
        elem = failure_el if failure_el is not None else error_el
        assert elem is not None
        kind = classify_failure_kind(
            elem.tag,
            elem.attrib.get("type", ""),
            f"{elem.attrib.get('message', '')} {elem.text or ''}",
        )
        raw_name = case.attrib.get("name", "")
        valid_name = validate_test_name(raw_name)
        if valid_name is not None and valid_name not in seen:
            seen.add(valid_name)
            failures.append({"test": valid_name, "kind": kind})

    return {"run": passed + failed, "passed": passed, "failed": failed}, failures


def parse_playwright_report(json_text: str) -> tuple[dict[str, int], list[dict[str, str]]]:
    """Parse counts, validated test names, and failure kinds from Playwright JSON (no messages kept)."""
    doc = json.loads(json_text)
    passed = 0
    failed = 0
    failures: list[dict[str, str]] = []
    seen: set[str] = set()

    def walk_suite(suite: dict[str, Any]) -> None:
        nonlocal passed, failed
        for spec in suite.get("specs", []):
            title = str(spec.get("title", ""))
            for test_obj in spec.get("tests", []):
                results = test_obj.get("results", [])
                if not results:
                    continue
                status = str(results[-1].get("status", ""))
                if status == "passed":
                    passed += 1
                elif status in {"failed", "timedOut", "interrupted"}:
                    failed += 1
                    kind = (
                        "timeout"
                        if status == "timedOut"
                        else "crash"
                        if status == "interrupted"
                        else "assertion"
                    )
                    valid_name = validate_test_name(title)
                    if valid_name is not None and valid_name not in seen:
                        seen.add(valid_name)
                        failures.append({"test": valid_name, "kind": kind})
        for child in suite.get("suites", []):
            if isinstance(child, dict):
                walk_suite(child)

    for top_suite in doc.get("suites", []):
        if isinstance(top_suite, dict):
            walk_suite(top_suite)

    return {"run": passed + failed, "passed": passed, "failed": failed}, failures


def parse_runner_output(raw: str, exit_code: int) -> tuple[dict[str, int], list[dict[str, str]]]:
    """Extract counts, validated failing test names, and failure kinds without retaining any text."""
    passed = 0
    failed = 0

    nextest_summaries = re.findall(
        r"Summary\s+\[[^\]]+\]\s+\d+\s+tests?\s+run:\s+(\d+)\s+passed(?:,\s+(\d+)\s+failed)?",
        raw,
    )
    for p_str, f_str in nextest_summaries:
        passed += int(p_str)
        failed += int(f_str or "0")

    if not nextest_summaries:
        cargo_summaries = re.findall(
            r"test result:\s+\w+\.\s+(\d+)\s+passed;\s+(\d+)\s+failed;", raw
        )
        for p_str, f_str in cargo_summaries:
            passed += int(p_str)
            failed += int(f_str)

    if passed == 0 and failed == 0:
        node_pass = re.search(r"ℹ\s+pass\s+(\d+)", raw)
        node_fail = re.search(r"ℹ\s+fail\s+(\d+)", raw)
        if node_pass or node_fail:
            passed += int(node_pass.group(1)) if node_pass else 0
            failed += int(node_fail.group(1)) if node_fail else 0

    # Inspect stdout blocks strictly in memory to classify failure kind; never keep body text.
    kind_by_test: dict[str, str] = {}
    block_re = re.compile(
        r"^----\s+(\S+)\s+stdout\s+----\n([\s\S]*?)(?=^----\s+\S+\s+stdout\s+----|^failures:|\Z)",
        re.MULTILINE,
    )
    for match in block_re.finditer(raw):
        name = match.group(1).strip()
        kind_by_test[name] = classify_failure_kind("failure", "", match.group(2))

    failures: list[dict[str, str]] = []
    seen: set[str] = set()

    # cargo nextest lines: `FAIL [ 0.10s] clinic::api test_name`, `TIMEOUT [...] ...`, `ABORT [...] ...`
    for match in re.finditer(
        r"^\s*(FAIL|TIMEOUT|ABORT)\s+\[[^\]]+\]\s+(?:\(\d+/\d+\)\s+)?(?:\S+\s+)?(\S+)\s*$",
        raw,
        re.MULTILINE,
    ):
        status_tok = match.group(1)
        raw_name = match.group(2).strip()
        kind = (
            "timeout"
            if status_tok == "TIMEOUT"
            else "crash"
            if status_tok == "ABORT"
            else kind_by_test.get(raw_name, "assertion")
        )
        valid_name = validate_test_name(raw_name)
        if valid_name is not None and valid_name not in seen:
            seen.add(valid_name)
            failures.append({"test": valid_name, "kind": kind})

    # cargo test lines: `test foo::bar ... FAILED`
    for match in re.finditer(r"^test\s+(\S+)\s+\.\.\.\s+FAILED\s*$", raw, re.MULTILINE):
        raw_name = match.group(1).strip()
        kind = kind_by_test.get(raw_name, "assertion")
        valid_name = validate_test_name(raw_name)
        if valid_name is not None and valid_name not in seen:
            seen.add(valid_name)
            failures.append({"test": valid_name, "kind": kind})

    if exit_code != 0 and not failures and passed == 0 and failed == 0:
        if COMPILE_HINT_RE.search(raw):
            failures.append({"test": "build", "kind": "compile"})
        elif TIMEOUT_HINT_RE.search(raw):
            failures.append({"test": "suite", "kind": "timeout"})
        elif CRASH_HINT_RE.search(raw):
            failures.append({"test": "suite", "kind": "crash"})

    return {"run": passed + failed, "passed": passed, "failed": failed}, failures


def parse_requirement_ids(item_id: str, env_ids: str | None) -> list[str]:
    """Return validated requirement IDs (`CLN-n` or `CLN-n.m`)."""
    if env_ids:
        ids: list[str] = []
        for part in env_ids.split(","):
            val = part.strip()
            if not val:
                continue
            if not REQ_ID_RE.fullmatch(val):
                raise ValueError("invalid --requirement-ids (expected CLN-n or CLN-n.m)")
            ids.append(val)
        return ids
    if REQ_ID_RE.fullmatch(item_id):
        return [item_id]
    return []


def resolve_ci_run() -> str | None:
    """Return a strictly validated GitHub Actions run URL when present."""
    explicit = os.environ.get("CI_RUN_URL", "").strip()
    if explicit:
        if not CI_RUN_URL_RE.fullmatch(explicit):
            raise ValueError(
                f"invalid CI_RUN_URL: expected https://github.com/<owner>/<repo>/actions/runs/<id>"
            )
        return explicit
    server = os.environ.get("GITHUB_SERVER_URL", "").strip()
    repo = os.environ.get("GITHUB_REPOSITORY", "").strip()
    run_id = os.environ.get("GITHUB_RUN_ID", "").strip()
    if server and repo and run_id:
        candidate = f"{server}/{repo}/actions/runs/{run_id}"
        if not CI_RUN_URL_RE.fullmatch(candidate):
            raise ValueError("invalid GitHub Actions run URL from environment")
        return candidate
    return None


def verify_with_gitleaks(summary_json: str) -> None:
    """Scan rendered summary JSON with pinned gitleaks; raise on any hit or missing binary."""
    gitleaks_bin = os.environ.get("GITLEAKS_BIN", "").strip() or shutil.which("gitleaks")
    if not gitleaks_bin:
        raise RuntimeError(
            "gitleaks binary not found; run inside consultorio-dev or set GITLEAKS_BIN"
        )
    with tempfile.TemporaryDirectory(prefix="clinic-gitleaks-scan-") as scan_dir:
        candidate = Path(scan_dir) / "summary.json"
        candidate.write_text(summary_json, encoding="utf-8")
        proc = subprocess.run(
            [
                gitleaks_bin,
                "dir",
                "--no-banner",
                "--redact",
                "--exit-code",
                "1",
                str(scan_dir),
            ],
            capture_output=True,
            text=True,
            check=False,
        )
        if proc.returncode != 0:
            raise RuntimeError(
                f"gitleaks refused evidence summary (exit {proc.returncode})"
            )


def main(argv: list[str]) -> int:
    parser = _SafeArgumentParser(
        description="Write a structured-fields-only JSON evidence summary."
    )
    parser.add_argument("--base", required=True, help="App base folder (e.g. apps/clinic)")
    parser.add_argument("--stage", required=True)
    parser.add_argument("--id", required=True, dest="item_id")
    parser.add_argument("--expect", required=True)
    parser.add_argument("--exit-code", required=True)
    parser.add_argument("--at", required=True)
    parser.add_argument("--ws", required=True)
    parser.add_argument("--target", required=True)
    parser.add_argument("--commit", required=True)
    parser.add_argument(
        "--command",
        default="",
        help="Used only to infer --tool when --tool is omitted; never written to the summary",
    )
    parser.add_argument("--raw-log", required=True)
    parser.add_argument("--report", default="", help="Optional JUnit XML or Playwright JSON report")
    parser.add_argument("--tool", default="")
    parser.add_argument("--requirement-ids", default="")
    args = parser.parse_args(argv)

    try:
        if args.stage not in ALLOWED_STAGES:
            raise ValueError(
                f"invalid --stage (allowed: {', '.join(sorted(ALLOWED_STAGES))})"
            )
        item_id = validate_ident("id", args.item_id)
        if args.expect not in {"red", "green"}:
            raise ValueError("invalid --expect (allowed: green, red)")
        try:
            exit_code = int(args.exit_code)
        except ValueError:
            raise ValueError("invalid --exit-code (expected integer)") from None
        ws = validate_ident("ws", args.ws)
        at = validate_timestamp(args.at)
        commit = validate_commit(args.commit)
        if args.target not in ALLOWED_TARGETS:
            raise ValueError(
                f"invalid --target (allowed: {', '.join(sorted(ALLOWED_TARGETS))})"
            )
        tool = infer_tool(args.command, args.tool or None)
        req_ids = parse_requirement_ids(item_id, args.requirement_ids or None)
        ci_run = resolve_ci_run()
    except ValueError as err:
        print(f"error: {err}", file=sys.stderr)
        return 2

    base = Path(args.base)
    evidence_dir = base / "evidence" / item_id

    existing = sorted(evidence_dir.glob("*.json")) if evidence_dir.exists() else []
    seq = len(existing) + 1
    rel_summary = f"evidence/{item_id}/{seq:02d}-{args.stage}-{args.expect}.json"
    summary_path = base / rel_summary

    result = "green" if exit_code == 0 else "red"
    if args.report:
        try:
            report_text = Path(args.report).read_text(encoding="utf-8", errors="replace").lstrip()
            if report_text.startswith("<"):
                counts, failures = parse_junit_report(report_text)
            elif report_text.startswith("{"):
                counts, failures = parse_playwright_report(report_text)
            else:
                print(
                    "error: unsupported --report format (expected JUnit XML or Playwright JSON)",
                    file=sys.stderr,
                )
                return 2
        except (ET.ParseError, json.JSONDecodeError, OSError):
            print("error: failed to read or parse --report", file=sys.stderr)
            return 2
    else:
        try:
            raw_text = Path(args.raw_log).read_text(encoding="utf-8", errors="replace")
        except OSError:
            print("error: failed to read --raw-log", file=sys.stderr)
            return 2
        counts, failures = parse_runner_output(raw_text, exit_code)

    if result == "green":
        failures = []

    # Final guard: enforce allowed failure kinds only.
    validated_failures = [
        {"test": f["test"], "kind": f["kind"]}
        for f in failures
        if f["kind"] in ALLOWED_FAILURE_KINDS
    ]

    record = {
        "at": at,
        "ws": ws,
        "stage": args.stage,
        "id": item_id,
        "requirement_ids": req_ids,
        "target": args.target,
        "commit": commit,
        "tool": tool,
        "expected": args.expect,
        "result": result,
        "exit": exit_code,
        "counts": counts,
        "failures": validated_failures,
        "ci_run": ci_run,
        "summary": rel_summary,
    }

    summary_json = json.dumps(record, indent=2) + "\n"
    try:
        verify_with_gitleaks(summary_json)
    except RuntimeError as err:
        print(f"error: {err}", file=sys.stderr)
        return 1

    evidence_dir.mkdir(parents=True, exist_ok=True)
    summary_path.write_text(summary_json, encoding="utf-8")

    timeline_path = base / "evidence" / f"timeline-{ws}.jsonl"
    with timeline_path.open("a", encoding="utf-8") as fh:
        fh.write(json.dumps(record, separators=(",", ":")) + "\n")

    print(
        f"{args.stage} {item_id}: {result} (exit {exit_code}), expected {args.expect} → {rel_summary}"
    )
    return 0 if result == args.expect else 1


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
