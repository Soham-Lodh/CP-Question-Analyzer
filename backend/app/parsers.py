from __future__ import annotations

import csv
import io
import json
import math
import zipfile
from typing import Any

from openpyxl import load_workbook

from .schemas import TestCase


class ParseError(ValueError):
    pass


def _reject_duplicate_keys(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
    output: dict[str, Any] = {}
    for key, value in pairs:
        if key in output:
            raise ParseError(f"duplicate JSON object key: {key}")
        output[key] = value
    return output


def strict_json(value: Any, *, field: str, max_chars: int = 200_000) -> Any:
    if not isinstance(value, str):
        return value
    if len(value) > max_chars:
        raise ParseError(f"{field} exceeds {max_chars} characters")
    try:
        parsed = json.loads(value, object_pairs_hook=_reject_duplicate_keys, parse_constant=lambda x: (_ for _ in ()).throw(ParseError(f"non-finite JSON value {x}")))
    except (json.JSONDecodeError, TypeError):
        # Standard-I/O cells are allowed to be raw text such as `2 3\n`.
        # Structured cells still take the strict JSON path above.
        return value.replace("\\r\\n", "\r\n").replace("\\n", "\n").replace("\\t", "\t").replace("\\r", "\r")
    _validate_json(parsed, field=field)
    return parsed


def _validate_json(value: Any, *, field: str, depth: int = 0) -> None:
    if depth > 20:
        raise ParseError(f"{field} is nested too deeply")
    if isinstance(value, float) and not math.isfinite(value):
        raise ParseError(f"{field} contains a non-finite number")
    if isinstance(value, dict):
        for key, child in value.items():
            _validate_json(child, field=f"{field}.{key}", depth=depth + 1)
    elif isinstance(value, list):
        if len(value) > 100_000:
            raise ParseError(f"{field} contains too many items")
        for child in value:
            _validate_json(child, field=field, depth=depth + 1)


def _cell(value: Any) -> Any:
    if value is None:
        return ""
    if isinstance(value, str):
        return value
    return value


def _make_case(row_number: int, row: dict[str, Any], ordinal: int) -> TestCase:
    if "input" not in row or "output" not in row:
        raise ParseError("required columns are input and output")
    input_value = strict_json(_cell(row["input"]), field=f"row {row_number} input")
    expected_value = strict_json(_cell(row["output"]), field=f"row {row_number} output")
    case_id = str(row.get("id") or f"case-{ordinal}")
    return TestCase(
        id=case_id,
        row=row_number,
        input=input_value,
        expected=expected_value,
        category=str(row["category"]) if row.get("category") not in (None, "") else None,
        explanation=str(row["explanation"]) if row.get("explanation") not in (None, "") else None,
    )


def parse_csv(data: bytes, max_cases: int) -> tuple[list[TestCase], list[str], int]:
    try:
        text = data.decode("utf-8-sig")
    except UnicodeDecodeError as exc:
        raise ParseError("CSV must be UTF-8 or UTF-8 with BOM") from exc
    reader = csv.DictReader(io.StringIO(text, newline=""))
    headers = [h.strip().lower() if h else "" for h in (reader.fieldnames or [])]
    if "input" not in headers or "output" not in headers:
        raise ParseError("CSV must contain input and output columns")
    cases: list[TestCase] = []
    errors: list[str] = []
    total = 0
    for row_number, row in enumerate(reader, start=2):
        total += 1
        if total > max_cases:
            errors.append(f"row {row_number}: maximum of {max_cases} test cases exceeded")
            break
        normalised = {str(k).strip().lower(): v for k, v in row.items() if k is not None}
        try:
            cases.append(_make_case(row_number, normalised, len(cases) + 1))
        except ParseError as exc:
            errors.append(f"row {row_number}: {exc}")
    return cases, errors, total


def parse_xlsx(data: bytes, max_cases: int) -> tuple[list[TestCase], list[str], int]:
    if not zipfile.is_zipfile(io.BytesIO(data)):
        raise ParseError("XLSX is not a valid ZIP workbook")
    try:
        workbook = load_workbook(io.BytesIO(data), read_only=True, data_only=False)
    except Exception as exc:
        raise ParseError(f"could not read XLSX: {exc}") from exc
    if workbook.sheetnames == []:
        raise ParseError("XLSX has no worksheets")
    sheet = workbook[workbook.sheetnames[0]]
    rows = sheet.iter_rows(values_only=False)
    try:
        header_cells = next(rows)
    except StopIteration as exc:
        raise ParseError("XLSX is empty") from exc
    headers = [str(cell.value or "").strip().lower() for cell in header_cells]
    if "input" not in headers or "output" not in headers:
        raise ParseError("XLSX must contain input and output columns")
    cases: list[TestCase] = []
    errors: list[str] = []
    total = 0
    for row_number, cells in enumerate(rows, start=2):
        total += 1
        if total > max_cases:
            errors.append(f"row {row_number}: maximum of {max_cases} test cases exceeded")
            break
        row: dict[str, Any] = {}
        for index, cell in enumerate(cells):
            if index < len(headers):
                if cell.data_type == "f":
                    errors.append(f"row {row_number}: formulas are not allowed")
                    row = {}
                    break
                row[headers[index]] = _cell(cell.value)
        if not row:
            continue
        try:
            cases.append(_make_case(row_number, row, len(cases) + 1))
        except ParseError as exc:
            errors.append(f"row {row_number}: {exc}")
    workbook.close()
    return cases, errors, total


def parse_test_file(filename: str, data: bytes, max_cases: int) -> tuple[list[TestCase], list[str], int, str]:
    lower = filename.lower()
    if lower.endswith(".csv"):
        cases, errors, total = parse_csv(data, max_cases)
        return cases, errors, total, "csv"
    if lower.endswith(".xlsx"):
        cases, errors, total = parse_xlsx(data, max_cases)
        return cases, errors, total, "xlsx"
    raise ParseError("only .csv and .xlsx files are supported")
