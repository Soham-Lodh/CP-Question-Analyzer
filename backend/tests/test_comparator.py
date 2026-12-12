from app.comparator import compare_output


def test_token_comparison_ignores_whitespace():
    assert compare_output('1  2', '1\n2\n', 'tokens')[0]


def test_numeric_comparison_uses_tolerance():
    assert compare_output([1.0, 2.0], '1.0000001 2', 'numeric')[0]


def test_json_comparison_is_type_aware():
    assert compare_output(True, 'true', 'json')[0]
    assert not compare_output(True, '1', 'json')[0]
