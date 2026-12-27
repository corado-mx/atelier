#!/usr/bin/env python3
"""Tests for `scripts/evidence.sh` and `scripts/evidence-summary.py`.

Every test executes against the real pinned `gitleaks` binary (never a stub):
- Free text from command lines, stdout/stderr, and assertion messages is never written.
- Only validated structured fields are serialized.
- Invalid test names are dropped.
- Failure kinds (`assertion`, `compile`, `crash`, `timeout`) are derived from structured reports.
- Real `gitleaks` refuses to write the summary or timeline on any hit.
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from typing import Any

SCRIPTS_DIR = Path(__file__).resolve().parent
EVIDENCE_SH = SCRIPTS_DIR / "evidence.sh"
EVIDENCE_SUMMARY_PY = SCRIPTS_DIR / "evidence-summary.py"

EXPECTED_KEYS = {
    "at",
    "ws",
    "stage",
    "id",
    "requirement_ids",
    "target",
    "commit",
    "tool",
    "expected",
    "result",
    "exit",
    "counts",
    "failures",
    "ci_run",
    "summary",
}


def _require_real_gitleaks() -> str:
    gitleaks_bin = os.environ.get("GITLEAKS_BIN", "").strip() or shutil.which("gitleaks")
    if not gitleaks_bin:
        raise AssertionError(
            "real pinned gitleaks binary is required on PATH (or GITLEAKS_BIN); "
            "run inside consultorio-dev or install pinned gitleaks"
        )
    proc = subprocess.run(
        [gitleaks_bin, "version"],
        capture_output=True,
        text=True,
        check=False,
    )
    if proc.returncode != 0 or not proc.stdout.strip():
        raise AssertionError(f"gitleaks version check failed: {proc.stderr or proc.stdout}")
    return gitleaks_bin


class EvidenceSummaryTest(unittest.TestCase):
    gitleaks_bin: str = ""

    @classmethod
    def setUpClass(cls) -> None:
        cls.gitleaks_bin = _require_real_gitleaks()

    def _run_summary(
        self,
        *,
        lines: list[str] | None = None,
        report_name: str | None = None,
        report_content: str | None = None,
        command: str = "cargo nextest run",
        extra_env: dict[str, str] | None = None,
        item_id: str = "CLN-1.1",
        ws: str = "test",
        stage: str = "build",
        target: str = "fake",
        commit: str = "abc1234",
        tool: str = "cargo-nextest",
        expect: str = "red",
        exit_code: int = 1,
    ) -> tuple[subprocess.CompletedProcess[str], Path, Path]:
        tmp = tempfile.TemporaryDirectory(prefix="clinic-evidence-test-")
        self.addCleanup(tmp.cleanup)
        base = Path(tmp.name)
        raw_log = base / "raw.log"
        raw_log.write_text("\n".join(lines or []) + "\n", encoding="utf-8")

        argv = [
            sys.executable,
            "-B",
            "-I",
            str(EVIDENCE_SUMMARY_PY),
            "--base",
            str(base),
            "--stage",
            stage,
            "--id",
            item_id,
            "--expect",
            expect,
            "--exit-code",
            str(exit_code),
            "--at",
            "2026-12-27T02:00:00Z",
            "--ws",
            ws,
            "--target",
            target,
            "--commit",
            commit,
            "--command",
            command,
            "--raw-log",
            str(raw_log),
            "--tool",
            tool,
        ]
        if report_name is not None and report_content is not None:
            report_path = base / report_name
            report_path.write_text(report_content, encoding="utf-8")
            argv.extend(["--report", str(report_path)])

        env = {
            **os.environ,
            "GITLEAKS_BIN": self.gitleaks_bin,
            **(extra_env or {}),
        }
        proc = subprocess.run(argv, env=env, capture_output=True, text=True, check=False)
        summary_path = base / "evidence" / item_id / f"01-{stage}-{expect}.json"
        timeline_path = base / "evidence" / f"timeline-{ws}.jsonl"
        return proc, summary_path, timeline_path

    def test_opus_probes_are_never_written_with_real_gitleaks(self) -> None:
        # Tokens built by concatenation so static scanners never false-positive on the test file.
        bare_phone = "5512345678"
        spaced_phone = "55 12 34 56 78"
        curp = "GOCM850101" + "HDFRML09"
        patient_struct = 'Patient { name: "Maria Gomez Cruz", phone: "5512345678" }'
        rust_pw = 'password: Some("' + "VaultPass42" + '")'
        two_word_pw = 'DB_PASSWORD="' + "two words" + '"'
        cli_pw_flag = "--password " + "X"
        telnyx_key = "KEY" + "018F" + ("A1B2C3D4E5F6" * 3)
        resend_key = "re_" + "AbCdEfGh" + "_" + "1234567890abcdefghijklmno"
        whsec_key = "whsec_" + "a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6"
        truncated_pem = "-----BEGIN " + "PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEF"
        digest_hdr = (
            'Authorization: Digest username="admin", realm="clinic", '
            'nonce="abc123", response="deadbeef"'
        )
        home_dir = "/home/" + "jdoe"
        pg_url = "postgres://" + "clinic_user:synthetic_pass@" + "db.invalid:5432/clinic_test"
        sentry_tok = "sntryu_" + ("a" * 32)

        raw_lines = [
            "running 1 test",
            "test patients::cln_1_1_registers_patient ... FAILED",
            "---- patients::cln_1_1_registers_patient stdout ----",
            f"assertion left != right: {bare_phone} {spaced_phone} {curp}",
            f"record: {patient_struct}",
            f"struct_secret: {rust_pw} {two_word_pw} {cli_pw_flag}",
            f"keys: {telnyx_key} {resend_key} {whsec_key}",
            f"pem: {truncated_pem}",
            f"hdr: {digest_hdr}",
            f"path: {home_dir} {home_dir}/clinic/src/main.rs",
            f"legacy: {pg_url} {sentry_tok}",
            "failures:",
            "    patients::cln_1_1_registers_patient",
            "test result: FAILED. 0 passed; 1 failed; 0 ignored; 0 measured; 0 filtered out",
        ]

        proc, summary_path, timeline_path = self._run_summary(
            lines=raw_lines,
            command=(
                f"cargo nextest run {cli_pw_flag} {two_word_pw} "
                f"{telnyx_key} {resend_key} {whsec_key} {home_dir} {pg_url}"
            ),
            extra_env={
                "CI_RUN_URL": "https://github.com/corado-mx/atelier/actions/runs/123456789",
            },
        )
        self.assertEqual(proc.returncode, 0, proc.stdout + proc.stderr)
        self.assertTrue(summary_path.is_file())
        self.assertTrue(timeline_path.is_file())

        summary_text = summary_path.read_text(encoding="utf-8")
        timeline_text = timeline_path.read_text(encoding="utf-8")
        data = json.loads(summary_text)

        self.assertEqual(set(data.keys()), EXPECTED_KEYS)
        self.assertNotIn("command", data)
        self.assertEqual(data["tool"], "cargo-nextest")
        self.assertEqual(data["counts"], {"run": 1, "passed": 0, "failed": 1})
        self.assertEqual(
            data["failures"],
            [{"test": "patients::cln_1_1_registers_patient", "kind": "assertion"}],
        )
        self.assertEqual(
            data["ci_run"],
            "https://github.com/corado-mx/atelier/actions/runs/123456789",
        )

        forbidden = [
            bare_phone,
            spaced_phone,
            curp,
            "Maria Gomez Cruz",
            "Patient {",
            "VaultPass42",
            "two words",
            "DB_PASSWORD",
            "--password",
            telnyx_key,
            resend_key,
            whsec_key,
            "BEGIN PRIVATE KEY",
            "MIIEvQIBADAN",
            "Authorization: Digest",
            "deadbeef",
            home_dir,
            pg_url,
            "synthetic_pass",
            sentry_tok,
        ]
        for probe in forbidden:
            self.assertNotIn(probe, summary_text, f"probe leaked into summary JSON: {probe}")
            self.assertNotIn(probe, timeline_text, f"probe leaked into timeline JSONL: {probe}")

    def test_validates_and_drops_unsafe_test_names_and_derives_kinds(self) -> None:
        junit_xml = """<?xml version="1.0" encoding="UTF-8"?>
<testsuites tests="5" failures="3" errors="2">
  <testsuite name="clinic" tests="5" failures="3" errors="2">
    <testcase name="@CLN-1.1 registers a patient" classname="scenarios">
      <failure type="AssertionError">Maria Gomez Cruz 5512345678</failure>
    </testcase>
    <testcase name="agenda::cln_2_1_books_slot" classname="clinic::agenda">
      <error type="Timeout">timed out waiting for DB_PASSWORD="two words"</error>
    </testcase>
    <testcase name="clinic::worker_crash" classname="clinic">
      <error type="SIGSEGV">signal 11 in /home/jdoe/app</error>
    </testcase>
    <testcase name='Patient { name: "Maria Gomez Cruz" }' classname="bad">
      <failure type="AssertionError">must be dropped</failure>
    </testcase>
    <testcase name="bad_email_patient@gmail.com" classname="bad">
      <failure type="AssertionError">must be dropped</failure>
    </testcase>
  </testsuite>
</testsuites>
"""
        proc, summary_path, _ = self._run_summary(
            report_name="junit.xml",
            report_content=junit_xml,
            tool="cargo-nextest",
            expect="red",
            exit_code=100,
        )
        self.assertEqual(proc.returncode, 0, proc.stdout + proc.stderr)
        data = json.loads(summary_path.read_text(encoding="utf-8"))
        self.assertEqual(data["counts"], {"run": 5, "passed": 0, "failed": 5})
        self.assertEqual(
            data["failures"],
            [
                {"test": "@CLN-1.1 registers a patient", "kind": "assertion"},
                {"test": "agenda::cln_2_1_books_slot", "kind": "timeout"},
                {"test": "clinic::worker_crash", "kind": "crash"},
            ],
        )
        summary_text = summary_path.read_text(encoding="utf-8")
        self.assertNotIn("Maria Gomez Cruz", summary_text)
        self.assertNotIn("5512345678", summary_text)
        self.assertNotIn("two words", summary_text)
        self.assertNotIn("/home/jdoe", summary_text)
        self.assertNotIn("gmail.com", summary_text)

    def test_derives_compile_kind_from_compiler_failure(self) -> None:
        raw_lines = [
            "   Compiling clinic v0.1.0 (/home/jdoe/atelier/apps/clinic)",
            'error[E0425]: cannot find value `DB_PASSWORD` in this scope',
            "error: could not compile `clinic` (lib) due to 1 previous error",
        ]
        proc, summary_path, _ = self._run_summary(
            lines=raw_lines,
            tool="cargo-nextest",
            expect="red",
            exit_code=101,
        )
        self.assertEqual(proc.returncode, 0, proc.stdout + proc.stderr)
        data = json.loads(summary_path.read_text(encoding="utf-8"))
        self.assertEqual(data["counts"], {"run": 0, "passed": 0, "failed": 0})
        self.assertEqual(data["failures"], [{"test": "build", "kind": "compile"}])
        summary_text = summary_path.read_text(encoding="utf-8")
        self.assertNotIn("/home/jdoe", summary_text)
        self.assertNotIn("DB_PASSWORD", summary_text)

    def test_derives_playwright_json_counts_and_kinds(self) -> None:
        pw_json = json.dumps(
            {
                "suites": [
                    {
                        "title": "booking.spec.ts",
                        "specs": [
                            {
                                "title": "@CLN-2.1 books an open slot",
                                "tests": [{"results": [{"status": "passed"}]}],
                            },
                            {
                                "title": "@CLN-2.2 rejects double booking",
                                "tests": [
                                    {
                                        "results": [
                                            {
                                                "status": "failed",
                                                "error": {"message": "5512345678 Maria Gomez Cruz"},
                                            }
                                        ]
                                    }
                                ],
                            },
                            {
                                "title": "@CLN-2.3 expires stale hold",
                                "tests": [{"results": [{"status": "timedOut"}]}],
                            },
                            {
                                "title": "bad /home/jdoe " + ("x" * 130),
                                "tests": [{"results": [{"status": "interrupted"}]}],
                            },
                        ],
                    }
                ]
            }
        )
        proc, summary_path, _ = self._run_summary(
            report_name="playwright.json",
            report_content=pw_json,
            tool="playwright",
            expect="red",
            exit_code=1,
        )
        self.assertEqual(proc.returncode, 0, proc.stdout + proc.stderr)
        data = json.loads(summary_path.read_text(encoding="utf-8"))
        self.assertEqual(data["counts"], {"run": 4, "passed": 1, "failed": 3})
        self.assertEqual(
            data["failures"],
            [
                {"test": "@CLN-2.2 rejects double booking", "kind": "assertion"},
                {"test": "@CLN-2.3 expires stale hold", "kind": "timeout"},
            ],
        )
        summary_text = summary_path.read_text(encoding="utf-8")
        self.assertNotIn("5512345678", summary_text)
        self.assertNotIn("Maria Gomez Cruz", summary_text)
        self.assertNotIn("/home/jdoe", summary_text)

    def test_real_gitleaks_refuses_to_write_on_secret_hit(self) -> None:
        # A Rust-identifier-shaped GitHub PAT passes structural test-name checks;
        # the real pinned gitleaks gate must catch it and refuse to write any file.
        gh_pat_ident = "ghp_" + "XyZqWpLmNkJvHtGrFsDcBa" + "MnOpQrStUvWxYz"
        raw_lines = [
            "running 1 test",
            f"test {gh_pat_ident} ... FAILED",
            "test result: FAILED. 0 passed; 1 failed; 0 ignored; 0 measured; 0 filtered out",
        ]
        proc, summary_path, timeline_path = self._run_summary(
            lines=raw_lines,
            tool="cargo-nextest",
            expect="red",
            exit_code=1,
        )
        self.assertNotEqual(proc.returncode, 0, "real gitleaks must refuse summary containing PAT")
        self.assertIn("gitleaks refused evidence summary", proc.stderr)
        self.assertFalse(summary_path.exists(), "summary must not be written on real gitleaks hit")
        self.assertFalse(timeline_path.exists(), "timeline must not be written on real gitleaks hit")

    def test_rejects_invalid_structured_inputs(self) -> None:
        bad_cases = [
            {"item_id": "../escape"},
            {"item_id": "bad id"},
            {"ws": "../ws"},
            {"ws": "a/b"},
            {"stage": "deploy"},
            {"target": "production"},
            {"tool": "arbitrary-tool"},
            {"commit": "not-a-sha!"},
            {"extra_env": {"CI_RUN_URL": "https://evil.example/runs/1?token=secret"}},
        ]
        for kwargs in bad_cases:
            with self.subTest(kwargs=kwargs):
                proc, summary_path, timeline_path = self._run_summary(
                    lines=["test result: ok. 1 passed; 0 failed;"],
                    expect="green",
                    exit_code=0,
                    **kwargs,
                )
                self.assertNotEqual(proc.returncode, 0, f"should reject {kwargs}")
                self.assertFalse(summary_path.exists())
                self.assertFalse(timeline_path.exists())

    def test_validation_errors_never_echo_secret_inputs(self) -> None:
        secret_marker = "super" + "secret"
        secret_pg_url = f"postgres://clinic_user:{secret_marker}@db.invalid:5432/clinic"

        # 1. Through evidence.sh with secret-bearing TARGET env var
        with tempfile.TemporaryDirectory(prefix="clinic-evidence-secret-target-") as tmp:
            base = Path(tmp)
            proc = subprocess.run(
                [str(EVIDENCE_SH), "build", "CLN-1.1", "green", "--", "true"],
                env={
                    **os.environ,
                    "EVIDENCE_BASE": str(base),
                    "WS": "clinic",
                    "TARGET": secret_pg_url,
                    "GITLEAKS_BIN": self.gitleaks_bin,
                },
                capture_output=True,
                text=True,
                check=False,
            )
            self.assertEqual(proc.returncode, 2)
            self.assertNotIn(secret_marker, proc.stderr)
            self.assertNotIn(secret_marker, proc.stdout)
            self.assertIn("--target", proc.stderr)

        # 2. Directly against evidence-summary.py across every validated input field
        secret_cases: list[tuple[str, dict[str, Any]]] = [
            ("target", {"target": secret_pg_url}),
            ("id", {"item_id": f"../{secret_marker}"}),
            ("ws", {"ws": f"../{secret_marker}"}),
            ("tool", {"tool": f"tool-{secret_marker}"}),
            ("stage", {"stage": f"stage-{secret_marker}"}),
            ("expect", {"expect": f"expect-{secret_marker}"}),
            ("commit", {"commit": f"sha-{secret_marker}!"}),
            ("ci_run", {"extra_env": {"CI_RUN_URL": f"https://evil.invalid/{secret_marker}"}}),
        ]
        for label, kwargs in secret_cases:
            with self.subTest(field=label):
                proc, summary_path, timeline_path = self._run_summary(
                    lines=["test result: ok. 1 passed; 0 failed;"],
                    expect=kwargs.pop("expect", "green"),
                    exit_code=0,
                    **kwargs,
                )
                self.assertEqual(proc.returncode, 2, f"{label} should exit 2")
                self.assertNotIn(secret_marker, proc.stderr, f"{label} echoed secret on stderr")
                self.assertNotIn(secret_marker, proc.stdout, f"{label} echoed secret on stdout")
                self.assertFalse(summary_path.exists())
                self.assertFalse(timeline_path.exists())

    def test_evidence_sh_end_to_end_structured_only_with_real_gitleaks(self) -> None:
        pg_secret = "postgres://" + "u1:p1@" + "db.invalid:5432/clinic"
        resend_key = "re_" + "AbCdEfGh" + "_" + "1234567890abcdefghijklmno"
        with tempfile.TemporaryDirectory(prefix="clinic-evidence-e2e-") as tmp:
            base = Path(tmp)
            fake_runner = base / "fake-check.sh"
            fake_runner.write_text(
                "#!/usr/bin/env bash\n"
                "echo 'Summary [   0.12s] 2 tests run: 2 passed, 0 skipped'\n",
                encoding="utf-8",
            )
            fake_runner.chmod(0o755)
            proc = subprocess.run(
                [
                    str(EVIDENCE_SH),
                    "build",
                    "CLN-1.1",
                    "green",
                    "--",
                    str(fake_runner),
                    "--password",
                    "X",
                    f"DATABASE_URL={pg_secret}",
                    f"RESEND_API_KEY={resend_key}",
                ],
                env={
                    **os.environ,
                    "EVIDENCE_BASE": str(base),
                    "WS": "clinic",
                    "TARGET": "fake",
                    "TOOL": "cargo-nextest",
                    "GITLEAKS_BIN": self.gitleaks_bin,
                },
                capture_output=True,
                text=True,
                check=False,
            )
            self.assertEqual(proc.returncode, 0, proc.stdout + proc.stderr)
            summary = base / "evidence" / "CLN-1.1" / "01-build-green.json"
            self.assertTrue(summary.is_file())
            self.assertEqual(list((base / "evidence").rglob("*.log")), [])
            text = summary.read_text(encoding="utf-8")
            self.assertNotIn("p1@", text)
            self.assertNotIn(resend_key, text)
            self.assertNotIn("--password", text)
            data = json.loads(text)
            self.assertEqual(set(data.keys()), EXPECTED_KEYS)
            self.assertNotIn("command", data)
            self.assertEqual(data["counts"], {"run": 2, "passed": 2, "failed": 0})


if __name__ == "__main__":
    unittest.main()
