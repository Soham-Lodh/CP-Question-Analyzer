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
    """Parse a structured cell without silently changing malformed JSON into text."""
    if not isinstance(value, str):
        _validate_json(value, field=field)
        return value
    if len(value) > max_chars:
        raise ParseError(f"{field} exceeds {max_chars} characters")
    try:
        parsed = json.loads(value, object_pairs_hook=_reject_duplicate_keys, parse_constant=lambda x: (_ for _ in ()).throw(ParseError(f"non-finite JSON value {x}")))
    except ParseError:
        raise
    except (json.JSONDecodeError, TypeError) as exc:
        raise ParseError(f"{field} must contain valid JSON") from exc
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


def _cell(value: Any, *, field: str, mode: str) -> Any:
    if value is None:
        raise ParseError(f"{field} is missing; use an explicit empty string if empty is intended")
    if mode == "raw":
        if isinstance(value, str):
            # The normal contract stores stdin/stdout as JSON strings. Decode
            # that one layer when present, while retaining an explicit legacy
            # raw-text escape hatch for cells such as `2 3\\n`.
            candidate = value.strip()
            if candidate.startswith('"') and candidate.endswith('"'):
                try:
                    decoded = strict_json(value, field=field)
                    if isinstance(decoded, str):
                        value = decoded
                except ParseError:
                    value = value.replace("\\r\\n", "\r\n").replace("\\n", "\n").replace("\\t", "\t").replace("\\r", "\r")
            else:
                value = value.replace("\\r\\n", "\r\n").replace("\\n", "\n").replace("\\t", "\t").replace("\\r", "\r")
        else:
            value = str(value)
        if len(value) > 200_000:
            raise ParseError(f"{field} exceeds 200000 characters")
        return value
    return strict_json(value, field=field)


def _make_case(row_number: int, row: dict[str, Any], ordinal: int, *, cell_mode: str) -> TestCase:
    if "input" not in row or "output" not in row:
        raise ParseError("required columns are input and output")
    input_value = _cell(row["input"], field=f"row {row_number} input", mode=cell_mode)
    expected_value = _cell(row["output"], field=f"row {row_number} output", mode=cell_mode)
    case_id = str(row.get("id") or f"case-{ordinal}")
    return TestCase(
        id=case_id,
        row=row_number,
        input=input_value,
        expected=expected_value,
        category=str(row["category"]) if row.get("category") not in (None, "") else None,
        explanation=str(row["explanation"]) if row.get("explanation") not in (None, "") else None,
    )


def parse_csv(data: bytes, max_cases: int, cell_mode: str = "json") -> tuple[list[TestCase], list[str], int]:
    if cell_mode not in {"raw", "json"}:
        raise ParseError("cell_mode must be raw or json")
    try:
        text = data.decode("utf-8-sig")
    except UnicodeDecodeError as exc:
        raise ParseError("CSV must be UTF-8 or UTF-8 with BOM") from exc
    try:
        csv.field_size_limit(1_000_000)
        reader = csv.DictReader(io.StringIO(text, newline=""))
        raw_headers = reader.fieldnames or []
    except csv.Error as exc:
        raise ParseError(f"malformed CSV header: {exc}") from exc
    headers = [h.strip().lower() if h else "" for h in raw_headers]
    if not headers or any(not h for h in headers):
        raise ParseError("CSV contains an empty column name")
    if len(headers) != len(set(headers)):
        raise ParseError("CSV contains duplicate column names")
    if "input" not in headers or "output" not in headers:
        raise ParseError("CSV must contain input and output columns")
    cases: list[TestCase] = []
    errors: list[str] = []
    total = 0
    try:
        for row_number, row in enumerate(reader, start=2):
            total += 1
            if total > max_cases:
                if not any("maximum" in error for error in errors):
                    errors.append(f"row {row_number}: maximum of {max_cases} test cases exceeded")
                continue
            if None in row:
                errors.append(f"row {row_number}: extra CSV columns are not allowed")
                continue
            normalised = {str(k).strip().lower(): v for k, v in row.items() if k is not None}
            try:
                cases.append(_make_case(row_number, normalised, len(cases) + 1, cell_mode=cell_mode))
            except ParseError as exc:
                errors.append(f"row {row_number}: {exc}")
            except Exception:
                errors.append(f"row {row_number}: test case fields failed validation")
    except csv.Error as exc:
        raise ParseError(f"malformed CSV: {exc}") from exc
    ids = [case.id for case in cases]
    if len(ids) != len(set(ids)):
        errors.append("duplicate test case id")
        cases = []
    return cases, errors, total


def parse_xlsx(data: bytes, max_cases: int, cell_mode: str = "json") -> tuple[list[TestCase], list[str], int]:
    if cell_mode not in {"raw", "json"}:
        raise ParseError("cell_mode must be raw or json")
    if not zipfile.is_zipfile(io.BytesIO(data)):
        raise ParseError("XLSX is not a valid ZIP workbook")
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            if any(name.lower().endswith((".xlsm", ".xlam")) for name in archive.namelist()):
                raise ParseError("macro-enabled workbooks are not supported")
            if sum(info.file_size for info in archive.infolist()) > 8 * 1024 * 1024:
                raise ParseError("XLSX expanded content exceeds the safety limit")
        workbook = load_workbook(io.BytesIO(data), read_only=True, data_only=False)
        try:
            if workbook.sheetnames == []:
                raise ParseError("XLSX has no worksheets")
            if len(workbook.sheetnames) > 1:
                raise ParseError("XLSX must contain exactly one worksheet")
            sheet = workbook[workbook.sheetnames[0]]
            rows = sheet.iter_rows(values_only=False)
            try:
                header_cells = next(rows)
            except StopIteration as exc:
                raise ParseError("XLSX is empty") from exc
            headers = [str(cell.value or "").strip().lower() for cell in header_cells]
            if not headers or any(not h for h in headers):
                raise ParseError("XLSX contains an empty column name")
            if len(headers) != len(set(headers)):
                raise ParseError("XLSX contains duplicate column names")
            if "input" not in headers or "output" not in headers:
                raise ParseError("XLSX must contain input and output columns")
            cases: list[TestCase] = []
            errors: list[str] = []
            total = 0
            for row_number, cells in enumerate(rows, start=2):
                total += 1
                if total > max_cases:
                    if not any("maximum" in error for error in errors):
                        errors.append(f"row {row_number}: maximum of {max_cases} test cases exceeded")
                    continue
                row: dict[str, Any] = {}
                for index, cell in enumerate(cells):
                    if index < len(headers):
                        if cell.data_type == "f":
                            errors.append(f"row {row_number}: formulas are not allowed")
                            row = {}
                            break
                        if cell.value is not None and not isinstance(cell.value, (str, int, float, bool)):
                            errors.append(f"row {row_number}: unsupported XLSX cell type")
                            row = {}
                            break
                        row[headers[index]] = cell.value
                if not row:
                    continue
                try:
                    cases.append(_make_case(row_number, row, len(cases) + 1, cell_mode=cell_mode))
                except ParseError as exc:
                    errors.append(f"row {row_number}: {exc}")
                except Exception:
                    errors.append(f"row {row_number}: test case fields failed validation")
            ids = [case.id for case in cases]
            if len(ids) != len(set(ids)):
                errors.append("duplicate test case id")
                cases = []
            return cases, errors, total
        finally:
            workbook.close()
    except ParseError:
        raise
    except Exception as exc:
        raise ParseError(f"could not read XLSX: {exc}") from exc


def parse_test_file(filename: str, data: bytes, max_cases: int, cell_mode: str = "json") -> tuple[list[TestCase], list[str], int, str]:
    lower = filename.lower()
    if lower.endswith(".csv"):
        cases, errors, total = parse_csv(data, max_cases, cell_mode)
        return cases, errors, total, "csv"
    if lower.endswith(".xlsx"):
        cases, errors, total = parse_xlsx(data, max_cases, cell_mode)
        return cases, errors, total, "xlsx"
    raise ParseError("only .csv and .xlsx files are supported")
