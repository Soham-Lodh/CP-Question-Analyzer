import io

import pytest
from openpyxl import Workbook

from app.parsers import ParseError, parse_csv, parse_xlsx


def test_csv_preserves_quoted_newlines_and_row_ids():
    cases, errors, total = parse_csv(b'id,input,output\nalpha,"2 3\\n","5\\n"\n', 10, cell_mode="raw")
    assert total == 1
    assert not errors
    assert cases[0].id == 'alpha'
    assert cases[0].input == '2 3\n'


def test_csv_rejects_duplicate_json_keys():
    cases, errors, _ = parse_csv(b'input,output\n"{""n"":1,""n"":2}","3"\n', 10)
    assert not cases
    assert 'duplicate JSON object key' in errors[0]


def test_xlsx_rejects_formula_cells():
    workbook = Workbook()
    sheet = workbook.active
    sheet.append(['input', 'output'])
    sheet.append(['2', '=1+1'])
    buffer = io.BytesIO()
    workbook.save(buffer)
    cases, errors, _ = parse_xlsx(buffer.getvalue(), 10)
    assert not cases
    assert any('formulas are not allowed' in error for error in errors)


def test_csv_requires_input_output_columns():
    with pytest.raises(ParseError, match='input and output'):
        parse_csv(b'foo,bar\n1,2\n', 10)
