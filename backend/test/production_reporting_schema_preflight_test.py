import json
import sqlite3
import subprocess
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from scripts.verify_production_reporting_schema import (
    REPORTING_PREFLIGHT_SQL,
    parse_d1_rows,
    query_d1,
    validate_reporting_row,
)


VALID_ROW = {
    "daily_schema": "CREATE TABLE daily_attendance_status (status TEXT CHECK (status IN ('PRESENT','LATE','ABSENT','REST','LEAVE','PERMISSION','ESCAPED','NOT_STARTED','INVALID')))",
    "fact_schema": "CREATE TABLE attendance_reporting_facts (status TEXT CHECK (status IN ('PRESENT','LATE','ABSENT','REST','LEAVE','PERMISSION','ESCAPED','NOT_STARTED','INVALID')))",
    "archive_schema": "CREATE TABLE report_archives (report_id TEXT PRIMARY KEY)",
    "fact_total": 112,
    "daily_total": 37,
    "daily_open": 0,
    "fact_open": 0,
}


class ProductionReportingSchemaPreflightTests(unittest.TestCase):
    def test_parses_wrangler_json_result_sets(self):
        payload = [{"results": [VALID_ROW], "success": True}]
        self.assertEqual(parse_d1_rows(json.dumps(payload)), [VALID_ROW])

    def test_combined_preflight_sql_runs_against_sqlite_schema(self):
        database = sqlite3.connect(":memory:")
        database.executescript(
            """
            CREATE TABLE daily_attendance_status (
                status TEXT CHECK (status IN (
                    'PRESENT','LATE','ABSENT','REST','LEAVE',
                    'PERMISSION','ESCAPED','NOT_STARTED','INVALID'
                ))
            );
            CREATE TABLE attendance_reporting_facts (
                status TEXT CHECK (status IN (
                    'PRESENT','LATE','ABSENT','REST','LEAVE',
                    'PERMISSION','ESCAPED','NOT_STARTED','INVALID'
                ))
            );
            CREATE TABLE report_archives (report_id TEXT PRIMARY KEY);
            INSERT INTO daily_attendance_status(status) VALUES ('PRESENT');
            INSERT INTO attendance_reporting_facts(status) VALUES ('LATE');
            """
        )
        cursor = database.execute(REPORTING_PREFLIGHT_SQL)
        row = dict(zip((column[0] for column in cursor.description), cursor.fetchone()))

        self.assertEqual(
            validate_reporting_row(row),
            {"fact_total": 1, "daily_total": 1, "daily_open": 0, "fact_open": 0},
        )
        database.close()

    def test_validates_current_production_schema_and_counts(self):
        self.assertEqual(
            validate_reporting_row(VALID_ROW),
            {"fact_total": 112, "daily_total": 37, "daily_open": 0, "fact_open": 0},
        )

    def test_rejects_missing_reporting_status(self):
        row = dict(VALID_ROW)
        row["fact_schema"] = "CREATE TABLE attendance_reporting_facts (status TEXT CHECK (status IN ('PRESENT')))"
        with self.assertRaisesRegex(ValueError, "attendance_reporting_facts CHECK/schema is missing"):
            validate_reporting_row(row)

    def test_rejects_missing_archive_table(self):
        row = dict(VALID_ROW)
        row["archive_schema"] = None
        with self.assertRaisesRegex(ValueError, "report_archives does not exist"):
            validate_reporting_row(row)

    def test_rejects_legacy_open_attendance_rows(self):
        row = dict(VALID_ROW)
        row["fact_open"] = 1
        with self.assertRaisesRegex(ValueError, "Legacy OPEN attendance rows remain"):
            validate_reporting_row(row)

    @patch("scripts.verify_production_reporting_schema.time.sleep")
    @patch("scripts.verify_production_reporting_schema.subprocess.run")
    def test_retries_only_transient_cloudflare_failures(self, run_mock, sleep_mock):
        run_mock.side_effect = [
            subprocess.CompletedProcess(args=[], returncode=1, stdout="", stderr="Cloudflare API returned HTTP 503"),
            subprocess.CompletedProcess(
                args=[],
                returncode=0,
                stdout=json.dumps([{"results": [{"ready": 1}]}]),
                stderr="",
            ),
        ]

        self.assertEqual(query_d1("SELECT 1 AS ready"), [{"ready": 1}])
        self.assertEqual(run_mock.call_count, 2)
        sleep_mock.assert_called_once_with(1)

    @patch("scripts.verify_production_reporting_schema.time.sleep")
    @patch("scripts.verify_production_reporting_schema.subprocess.run")
    def test_retries_bounded_query_timeouts(self, run_mock, sleep_mock):
        run_mock.side_effect = [
            subprocess.TimeoutExpired(cmd=["npx", "wrangler"], timeout=60),
            subprocess.CompletedProcess(
                args=[],
                returncode=0,
                stdout=json.dumps([{"results": [{"ready": 1}]}]),
                stderr="",
            ),
        ]

        self.assertEqual(query_d1("SELECT 1 AS ready"), [{"ready": 1}])
        self.assertEqual(run_mock.call_count, 2)
        sleep_mock.assert_called_once_with(1)

    @patch("scripts.verify_production_reporting_schema.time.sleep")
    @patch("scripts.verify_production_reporting_schema.subprocess.run")
    def test_does_not_retry_permanent_sql_errors(self, run_mock, sleep_mock):
        run_mock.return_value = subprocess.CompletedProcess(
            args=[],
            returncode=1,
            stdout="",
            stderr="SQLITE_ERROR: no such table",
        )

        with self.assertRaisesRegex(RuntimeError, "SQLITE_ERROR"):
            query_d1("SELECT * FROM missing_table")

        run_mock.assert_called_once()
        sleep_mock.assert_not_called()


if __name__ == "__main__":
    unittest.main()
