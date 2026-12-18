import json
import subprocess
import sys
import time


REPORTING_PREFLIGHT_SQL = """
SELECT
  (SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'daily_attendance_status') AS daily_schema,
  (SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'attendance_reporting_facts') AS fact_schema,
  (SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'report_archives') AS archive_schema,
  (SELECT COUNT(*) FROM attendance_reporting_facts) AS fact_total,
  (SELECT COUNT(*) FROM daily_attendance_status) AS daily_total,
  (SELECT COUNT(*) FROM daily_attendance_status WHERE status = 'OPEN') AS daily_open,
  (SELECT COUNT(*) FROM attendance_reporting_facts WHERE status = 'OPEN') AS fact_open
""".strip()

EXPECTED_STATUSES = (
    "PRESENT",
    "LATE",
    "ABSENT",
    "REST",
    "LEAVE",
    "PERMISSION",
    "ESCAPED",
    "NOT_STARTED",
    "INVALID",
)

TRANSIENT_ERROR_MARKERS = (
    "429",
    "500",
    "502",
    "503",
    "504",
    "ECONNRESET",
    "ETIMEDOUT",
    "FETCH FAILED",
    "NETWORK",
    "TEMPORARILY UNAVAILABLE",
    "TIMED OUT",
)


def parse_d1_rows(raw_output):
    payload = json.loads(raw_output)
    if isinstance(payload, list):
        result_sets = payload
    elif isinstance(payload, dict) and isinstance(payload.get("result"), list):
        result_sets = payload["result"]
    else:
        result_sets = [payload]

    rows = []
    for result_set in result_sets:
        if isinstance(result_set, dict):
            results = result_set.get("results")
            if isinstance(results, list):
                rows.extend(row for row in results if isinstance(row, dict))
    return rows


def validate_reporting_row(row):
    if not isinstance(row, dict):
        raise ValueError("D1 reporting preflight returned no result row.")

    required_schemas = (
        ("daily_schema", "daily_attendance_status"),
        ("fact_schema", "attendance_reporting_facts"),
        ("archive_schema", "report_archives"),
    )
    for field, table in required_schemas:
        schema = row.get(field)
        if not isinstance(schema, str) or not schema.strip():
            raise ValueError("Production table " + table + " does not exist.")
        if table != "report_archives":
            missing = [status for status in EXPECTED_STATUSES if status not in schema.upper()]
            if missing:
                raise ValueError(
                    "Production " + table + " CHECK/schema is missing: " + ", ".join(missing)
                )

    counts = {}
    for field in ("fact_total", "daily_total", "daily_open", "fact_open"):
        try:
            value = int(row[field])
        except (KeyError, TypeError, ValueError) as error:
            raise ValueError("Production reporting preflight returned an invalid " + field + ".") from error
        if value < 0:
            raise ValueError("Production reporting preflight returned a negative " + field + ".")
        counts[field] = value

    if counts["daily_open"] or counts["fact_open"]:
        raise ValueError(
            "Legacy OPEN attendance rows remain: daily_open="
            + str(counts["daily_open"])
            + ", fact_open="
            + str(counts["fact_open"])
        )

    return counts


def query_d1(sql):
    command = [
        "npx",
        "wrangler",
        "d1",
        "execute",
        "hadir",
        "--remote",
        "--json",
        "--command",
        sql,
    ]

    for attempt in range(3):
        try:
            completed = subprocess.run(
                command,
                text=True,
                capture_output=True,
                check=False,
                timeout=60,
            )
        except subprocess.TimeoutExpired as error:
            if attempt == 2:
                raise RuntimeError(
                    "Read-only production D1 reporting query timed out after three bounded attempts."
                ) from error
            delay_seconds = 2 ** attempt
            print(
                "Cloudflare D1 query timed out; retrying in "
                + str(delay_seconds)
                + " second(s) (attempt "
                + str(attempt + 2)
                + " of 3).",
                file=sys.stderr,
            )
            time.sleep(delay_seconds)
            continue

        if completed.returncode == 0:
            try:
                return parse_d1_rows(completed.stdout)
            except (json.JSONDecodeError, TypeError) as error:
                raise RuntimeError("Wrangler returned invalid JSON for the read-only D1 preflight.") from error

        details = (completed.stderr or "") + chr(10) + (completed.stdout or "")
        transient = any(marker in details.upper() for marker in TRANSIENT_ERROR_MARKERS)
        if not transient or attempt == 2:
            diagnostic = details.strip()[-6000:]
            raise RuntimeError(
                "Read-only production D1 reporting query failed with exit code "
                + str(completed.returncode)
                + (chr(10) + diagnostic if diagnostic else "; Wrangler returned no diagnostic output.")
            )

        delay_seconds = 2 ** attempt
        print(
            "Transient Cloudflare D1 query failure; retrying in "
            + str(delay_seconds)
            + " second(s) (attempt "
            + str(attempt + 2)
            + " of 3).",
            file=sys.stderr,
        )
        time.sleep(delay_seconds)

    raise RuntimeError("Production D1 reporting preflight exhausted its retry budget.")


def main():
    rows = query_d1(REPORTING_PREFLIGHT_SQL)
    if len(rows) != 1:
        raise ValueError(
            "Production D1 reporting preflight expected exactly one row; received "
            + str(len(rows))
            + "."
        )

    counts = validate_reporting_row(rows[0])
    print("daily_attendance_status: canonical status schema verified.")
    print("attendance_reporting_facts: canonical status schema verified.")
    print("report_archives schema: verified.")
    print("attendance_reporting_facts rows: " + str(counts["fact_total"]))
    print("daily_attendance_status rows: " + str(counts["daily_total"]))
    print("No legacy OPEN attendance rows remain.")


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print("ERROR: " + str(error), file=sys.stderr)
        sys.exit(1)
