from __future__ import annotations

import json
import math
import re
from typing import Any


def compare_output(expected: Any, actual: str, policy: str) -> tuple[bool, str]:
    if policy == "json":
        try:
            got = json.loads(actual)
        except json.JSONDecodeError:
            return False, "actual output is not valid JSON"
        matched = _typed_equal(got, expected)
        return matched, "JSON values match" if matched else "JSON values differ"
    expected_text = expected if isinstance(expected, str) else json.dumps(expected, ensure_ascii=False, separators=(",", ":"))
    if policy == "exact":
        return actual == expected_text, "exact output matches" if actual == expected_text else "exact output differs"
    if policy == "numeric":
        try:
            if isinstance(expected, list):
                exp = [float(x) for x in expected]
            else:
                exp = [float(x) for x in re.split(r"\s+", expected_text.strip()) if x]
            got = [float(x) for x in re.split(r"\s+", actual.strip()) if x]
        except ValueError:
            return False, "numeric output contains a non-number"
        if len(exp) != len(got):
            return False, "numeric token counts differ"
        matched = all(math.isclose(a, b, rel_tol=1e-6, abs_tol=1e-9) for a, b in zip(exp, got))
        return matched, "numeric values match within tolerance" if matched else "numeric values differ"
    exp_tokens = expected_text.split()
    got_tokens = actual.split()
    return got_tokens == exp_tokens, "tokens match" if got_tokens == exp_tokens else "tokens differ"


def _typed_equal(left: Any, right: Any) -> bool:
    if isinstance(left, bool) or isinstance(right, bool):
        return type(left) is type(right) and left == right
    if isinstance(left, (int, float)) and isinstance(right, (int, float)):
        return left == right
    if isinstance(left, list) and isinstance(right, list):
        return len(left) == len(right) and all(_typed_equal(a, b) for a, b in zip(left, right))
    if isinstance(left, dict) and isinstance(right, dict):
        return left.keys() == right.keys() and all(_typed_equal(left[key], right[key]) for key in left)
    return type(left) is type(right) and left == right
