# Problem Statement -3 
## 3. Integrated CP Problem Design, Difficulty Calibration and Editorial Auditor

# Pulsecheck — Competitive Programming Problem Auditor

Pulsecheck is a privacy-conscious review workspace for problem setters. It accepts a problem statement, optional intended algorithm/editorial/reference solution, and a CSV/XLSX test matrix. The file is parsed locally in the FastAPI request, normalized into typed test cases, then optionally sent to OnlineCompiler.io for remote execution and Groq for structured audit modules.

There is no database, Redis, authentication, server-side report history, persistent cache, local execution of submitted code, or frontend secret. This report lives in the browser until the user downloads it.

Made by TEAM ASYNC ARCHITECTS

Live URL: https://cp-question-analytics.vercel.app

## Run locally

Requirements: Python 3.11+ and Node 18+.

```powershell
Copy-Item backend\.env.example backend\.env
Copy-Item frontend\.env.example frontend\.env
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r backend\requirements.txt

uvicorn app.main:app --app-dir backend --reload --port 8000
```

In another terminal:

```powershell
cd frontend
npm install
npm run dev
```

Open http://localhost:5173. Without provider keys, parsing and deterministic report assembly still work; reference execution and Groq modules are shown as unavailable/skipped instead of being fabricated.

## Environment

Configuration is intentionally split by runtime:

- `backend/.env` contains the only secrets (`GROQ_API_KEYS` and `ONLINECOMPILER_API_KEY`), quota groups, `ALLOWED_ORIGINS`, `FRONTEND_URL`, provider URLs and bounded runtime limits. `GROQ_API_KEYS` is comma-separated and must contain independently authorised credentials; configure quota groups outside the UI and never use rotation to evade provider limits.
- `frontend/.env` contains only public browser configuration, currently `VITE_API_BASE` and `VITE_APP_NAME`. Vite exposes `VITE_*` values to the browser, so provider keys must never be placed there.

The backend loads `backend/.env` automatically through `python-dotenv`. Set `ALLOWED_ORIGINS` to the exact deployed frontend origin(s), comma-separated, for example `https://auditor.example.com,https://www.auditor.example.com`. `FRONTEND_URL` documents the primary UI origin and can be used by deployment tooling.

The OnlineCompiler adapter discovers and validates the native compiler catalog, uses `/api/run-tests/` with raw `Authorization`, weighted in-memory reservations, bounded retries for 429/503, local comparison, and immutable test IDs. It never runs user code in the FastAPI process. Standard I/O is supported for all four languages. Function mode uses deterministic wrappers for Python typed JSON and bounded scalar signatures in C, C++, and Java; unsupported signatures are rejected. The provider may retain runs under its own policy; the app makes no deletion promise.

## Test

```powershell
pytest -q backend/tests
cd frontend
npm run build
```

The backend tests are provider-free. A live four-language smoke run is intentionally opt-in and requires valid provider keys; it is not claimed by this repository without running it.

## Scope and limitations

Similarity retrieval is disclosed as unavailable until a permitted local JSONL corpus is added. Nested-array and custom-checker function contracts remain explicitly unsupported unless a deterministic wrapper/checker contract is supplied. The Groq scheduler uses process-local group reservations, rolling RPM/TPM and daily budgets; it does not provide cross-process quota coordination. Production deployment should add a reverse-proxy/WAF, HTTPS, CSP and provider-specific quota telemetry.



## Testing Pulsecheck

The following test submission demonstrates Pulsecheck's ability to audit competitive programming problems, execute reference solutions, validate test cases, analyze algorithmic complexity, review editorials, and identify potential inconsistencies.

### Test Case 01 — Median of Two Sorted Arrays

| Property | Value |
|----------|-------|
| Problem | Median of Two Sorted Arrays |
| Source | [LeetCode #4](https://leetcode.com/problems/median-of-two-sorted-arrays/) |
| Difficulty | Hard |
| Topics | Arrays, Binary Search, Divide and Conquer |
| Review Mode | Complete |
| Language | Java |
| Execution Mode | Standard I/O |
| Time Limit | 2000 ms |
| Memory Limit | 256 MB |
| Total Test Cases | 100 |
| Comparison Policy | Numeric or Token-based |

### 1. Problem Title

Median of Two Sorted Arrays

### 2. Problem Statement

Given two integer arrays `nums1` and `nums2`, each sorted
in non-decreasing order, determine the median of their
combined elements.

If the combined length is odd, the median is the middle
element. If the combined length is even, the median is
the arithmetic mean of the two middle elements.

Either array may be empty, but both arrays cannot be
empty simultaneously.

The median-finding algorithm must run in O(log(m+n))
time, excluding input parsing and storage.

### 3. Input Format

- The first line contains two integers `m` and `n`,
  representing the sizes of `nums1` and `nums2`.
- The second line contains `m` space-separated integers
  representing `nums1`.
- The third line contains `n` space-separated integers
  representing `nums2`.
- An empty array is represented by an empty line.
- Both arrays are sorted in non-decreasing order.

### 4. Output Format

Print the median of the combined arrays as a
floating-point number with exactly one digit after
the decimal point.

### 5. Constraints

```text
m: 0 <= m <= 1000
n: 0 <= n <= 1000
total: 1 <= m+n <= 2000
nums1: -1000000 <= nums1[i] <= 1000000
nums2: -1000000 <= nums2[i] <= 1000000
Both arrays are sorted in non-decreasing order.
```

### 6. Intended Algorithm

Binary Search on the Smaller Sorted Array

Perform binary search to identify a valid partition
across both arrays such that:

- The combined left partition contains half of the
  total elements, rounded up.
- Every element in the left partition is less than
  or equal to every element in the right partition.

The median can then be calculated directly using the
elements adjacent to the partition boundaries.

| Complexity | Expected Value |
|------------|----------------|
| Algorithm Time | O(1 + log(min(m,n)+1)) |
| Algorithm Auxiliary Space | O(1) |
| Wrapper Time | O(m+n) |
| Wrapper Space | O(m+n) |

### 7. Reference Solution — Java

Select **Java** as the programming language and
**Standard I/O** as the execution mode.

The following implementation includes the executable
`Main` wrapper required for standard input and output.

```java
import java.util.Scanner;
import java.util.Locale;

class Solution {

    public double findMedianSortedArrays(
        int[] nums1, int[] nums2
    ) {
        if (nums1.length > nums2.length) {
            return findMedianSortedArrays(nums2, nums1);
        }

        int m = nums1.length;
        int n = nums2.length;

        int low = 0;
        int high = m;

        while (low <= high) {
            int i = low + (high - low) / 2;
            int j = (m + n + 1) / 2 - i;

            int left1 = (i == 0)
                ? Integer.MIN_VALUE : nums1[i - 1];

            int right1 = (i == m)
                ? Integer.MAX_VALUE : nums1[i];

            int left2 = (j == 0)
                ? Integer.MIN_VALUE : nums2[j - 1];

            int right2 = (j == n)
                ? Integer.MAX_VALUE : nums2[j];

            if (left1 <= right2 && left2 <= right1) {

                if ((m + n) % 2 == 1) {
                    return Math.max(left1, left2);
                }

                return (
                    (long) Math.max(left1, left2)
                    + Math.min(right1, right2)
                ) / 2.0;
            }

            if (left1 > right2) {
                high = i - 1;
            } else {
                low = i + 1;
            }
        }

        throw new IllegalArgumentException(
            "Invalid sorted arrays"
        );
    }
}

public class Main {

    public static void main(String[] args) {

        Scanner sc = new Scanner(System.in);

        int m = sc.nextInt();
        int n = sc.nextInt();

        int[] nums1 = new int[m];
        int[] nums2 = new int[n];

        for (int i = 0; i < m; i++) {
            nums1[i] = sc.nextInt();
        }

        for (int i = 0; i < n; i++) {
            nums2[i] = sc.nextInt();
        }

        Solution solution = new Solution();

        double result = solution.findMedianSortedArrays(
            nums1, nums2
        );

        System.out.printf(
            Locale.US, "%.1f%n", result
        );

        sc.close();
    }
}
```

### 8. Test Matrix — 100 Test Cases

**[View Test Cases on Google Drive](https://docs.google.com/spreadsheets/d/1DrN6eEarocMdByFV-3ny8eY68PKad4HE/edit?usp=sharing&ouid=107456240807727818391&rtpof=true&sd=true)**

**[Download Test Cases as CSV](https://docs.google.com/spreadsheets/d/1DrN6eEarocMdByFV-3ny8eY68PKad4HE/export?format=csv)**

The test matrix is designed to contain 100 test cases
covering standard inputs, boundary conditions, negative
numbers, duplicate elements, unbalanced arrays, random
inputs, and maximum-size stress cases.

#### CSV Format

The test matrix uses the following columns:

| Column | Description |
|--------|-------------|
| `id` | Unique test case identifier |
| `input` | JSON-encoded standard input |
| `output` | Expected output |
| `category` | Test case classification |
| `explanation` | Purpose of the test case |

#### Test Coverage

| Category | Test Cases |
|----------|-----------:|
| Standard samples | 2 |
| Boundary conditions and empty arrays | 8 |
| Negative numbers | 10 |
| Duplicate elements | 10 |
| Disjoint sorted arrays | 10 |
| Reverse disjoint sorted arrays | 10 |
| First array significantly smaller | 10 |
| Second array significantly smaller | 10 |
| Random sorted arrays | 20 |
| Maximum-size stress cases | 10 |
| **Total** | **100** |

#### Upload Instructions

1. Open the Google Drive test matrix link.
2. Select **File > Download > Comma-separated values (.csv)**.
3. Open Pulsecheck.
4. Navigate to the test matrix upload section.
5. Upload the downloaded CSV file.
6. Verify that the parser recognizes all 100 test cases.
7. Do not modify the encoded input or output cells.

### 9. Sample Test Cases

#### Example 1 — Odd Combined Length

**Input**

```text
2 1
1 3
2
```

**Expected Output**

```text
2.0
```

**Explanation**

The combined sorted array is `[1, 2, 3]`.
The middle element is `2`, so the median is `2.0`.

#### Example 2 — Even Combined Length

**Input**

```text
2 2
1 2
3 4
```

**Expected Output**

```text
2.5
```

**Explanation**

The combined sorted array is `[1, 2, 3, 4]`.
The median is `(2 + 3) / 2.0 = 2.5`.

#### Example 3 — Empty First Array

**Input**

```text
0 1

1
```

**Expected Output**

```text
1.0
```

**Explanation**

The first array is empty and the second array contains
only one element. Therefore, the median is `1.0`.

#### Example 4 — Negative Fractional Median

**Input**

```text
1 1
-1
0
```

**Expected Output**

```text
-0.5
```

**Explanation**

The combined sorted array is `[-1, 0]`.
The median is `(-1 + 0) / 2.0 = -0.5`.

#### Example 5 — Extreme Constraint Values

**Input**

```text
1 1
-1000000
1000000
```

**Expected Output**

```text
0.0
```

**Explanation**

The two elements are at opposite constraint boundaries.
Their arithmetic mean is `0.0`.

### 10. Editorial Review

Paste the following content into the editorial field.

#### Approach

A straightforward solution merges both sorted arrays
and calculates the median. However, this requires
O(m+n) time and does not satisfy the logarithmic
algorithm complexity requirement.

The optimal approach performs binary search on the
smaller array to find a valid partition across both
arrays without merging them.

Let `i` be the partition index in the smaller array
and `j` be the corresponding partition index in the
larger array.

The partition indices satisfy:

```text
i + j = (m + n + 1) / 2
```

Integer division is used when calculating the
partition indices.

Define four boundary elements:

- `left1`: Last element before partition i.
- `right1`: First element after partition i.
- `left2`: Last element before partition j.
- `right2`: First element after partition j.

Use negative infinity for missing left boundaries
and positive infinity for missing right boundaries.

A partition is valid when:

```text
left1 <= right2
left2 <= right1
```

If `left1 > right2`, move the binary search boundary
to the left. If `left2 > right1`, move it to the right.

Once a valid partition is found:

- For an odd combined length, return
  `max(left1, left2)`.
- For an even combined length, return
  `(max(left1, left2) + min(right1, right2)) / 2.0`.

#### Correctness Proof

Both arrays are individually sorted. The partition
indices guarantee that the combined left partition
contains exactly half of the total elements, rounded up.

The two partition conditions ensure that no element
in the left partition exceeds an element in the
right partition.

Consequently, the maximum element of the left
partition is the middle element for odd combined
lengths.

For even combined lengths, the maximum element of
the left partition and the minimum element of the
right partition are the two middle elements.

If `left1 > right2`, increasing `i` cannot produce a
valid partition because it moves the first array's
left boundary toward larger values and the second
array's right boundary toward smaller values.

Similarly, if `left2 > right1`, decreasing `i`
cannot produce a valid partition.

Therefore, binary search eliminates only invalid
partition positions.

A valid partition exists because both arrays are
sorted and at least one array is nonempty.

The algorithm consequently terminates and returns
the correct median.

#### Complexity Analysis

Binary search examines at most logarithmically many
partition positions in the smaller array.

- Algorithm time: O(1 + log(min(m,n)+1)).
- Algorithm auxiliary space: O(1).
- Standard I/O wrapper time: O(m+n).
- Standard I/O wrapper space: O(m+n).

The logarithmic complexity requirement applies to
the median-finding algorithm, excluding input
parsing and storage.

#### Edge Cases

The implementation must correctly handle:

- Either array being empty.
- Single-element arrays.
- Odd and even combined lengths.
- Duplicate and identical elements.
- Negative numbers and zero.
- Fractional medians.
- Highly unbalanced array sizes.
- Non-overlapping sorted arrays.
- Partition boundaries at either end of an array.
- Minimum and maximum permitted element values.
- Maximum permitted array lengths.

#### Alternative Solutions

A two-pointer traversal can calculate the median in
O(m+n) time and O(1) auxiliary space.

Combining and sorting both arrays requires
O((m+n) log(m+n)) worst-case time and O(m+n)
additional storage for the combined array.

Both approaches can produce correct median values
but violate the required logarithmic algorithm
complexity.

#### Constraint Adequacy

The maximum combined array length is only 2000.

Consequently, linear and sorting-based solutions may
also pass all execution tests within the specified
time limit.

Passing every test case does not establish compliance
with the logarithmic complexity requirement.

Static algorithm analysis is therefore necessary
to identify inefficient or unintended solutions.

### 11. Sample Explanations

Paste the following into the sample explanations field.

```text
Example 1:
nums1 = [1,3], nums2 = [2]
Combined sorted array = [1,2,3].
The middle element is 2.
Expected output: 2.0

Example 2:
nums1 = [1,2], nums2 = [3,4]
Combined sorted array = [1,2,3,4].
The median is (2+3)/2.0 = 2.5.
Expected output: 2.5

Example 3:
nums1 = [], nums2 = [1]
The combined array contains only one element.
Expected output: 1.0

Example 4:
nums1 = [-1], nums2 = [0]
The median is (-1+0)/2.0 = -0.5.
Expected output: -0.5

Example 5:
nums1 = [-1000000], nums2 = [1000000]
The median is (-1000000+1000000)/2.0.
Expected output: 0.0
```

### 12. Running the Review

1. Open the Pulsecheck submission portal.
2. Select Complete Review mode.
3. Enter the problem title and statement.
4. Enter the input format and output format.
5. Enter the constraints and intended algorithm.
6. Set the time limit to 2000 ms.
7. Set the memory limit to 256 MB.
8. Select Java as the programming language.
9. Select Standard I/O as the execution mode.
10. Paste the complete Java reference solution.
11. Upload the CSV containing 100 test cases.
12. Paste the editorial and sample explanations.
13. Accept the external processing consent.
14. Click Start Review.
15. Observe the live execution and auditing progress.
16. Inspect the generated audit report.

### 13. Expected Audit Results

The following are expected acceptance criteria,
not previously recorded execution results.

| Audit Component | Expected Result |
|-----------------|-----------------|
| Test Matrix Parsing | 100 valid cases |
| Reference Compilation | Successful |
| Reference Execution | 100/100 passed |
| Wrong Answers | 0 |
| Runtime Errors | 0 |
| Compilation Errors | 0 |
| Algorithm Classification | Binary Search |
| Algorithm Complexity | Logarithmic |
| Auxiliary Space | O(1) |
| Statement Consistency | Valid |
| Constraint Consistency | Valid |
| Editorial Correctness | Valid |
| Sample Explanations | Correct |
| Edge Case Coverage | Strong |
| Alternative Solutions | Identified |
| Constraint Adequacy | Potential weakness identified |
| Critical Correctness Findings | None expected |

Pulsecheck should identify that the constraints
may allow slower solutions to pass despite the
logarithmic complexity requirement.

The final verdict should reflect any legitimate
constraint or coverage findings. A completely clean
report is not necessarily the correct outcome.

### 14. Negative and Breaking-Point Tests

After completing the baseline review, repeat the
submission with each modification independently.

Restore the original submission before starting
the next test.

| ID | Modification | Expected Detection |
|----|--------------|-------------------|
| N01 | Replace `/ 2.0` with `/ 2` | Fractional median errors |
| N02 | Remove the smaller-array swap | Invalid partition indices |
| N03 | Replace `Integer.MIN_VALUE` with `0` | Negative-value failures |
| N04 | Replace partition `&&` with `\|\|` | Invalid partitions |
| N05 | Remove `+1` from the partition formula | Odd-length errors |
| N06 | Claim O(1) algorithm time in the editorial | Complexity contradiction |
| N07 | Reduce maximum array length to 10 | Constraint violations |
| N08 | Require both arrays to be nonempty | Statement/test inconsistency |
| N09 | Change sample 2 output to 3.0 | Incorrect sample explanation |
| N10 | Remove the executable Main class | Compilation or execution failure |
| N11 | Replace reference code with a sorting solution | Complexity violation |
| N12 | Introduce an infinite loop | Time limit exceeded |
| N13 | Change a valid expected output in the CSV | Expected-output mismatch |
| N14 | Upload duplicate test identifiers | Parser validation error |
| N15 | Cancel an active review | Clean cancellation |
| N16 | Upload more than 100 cases | Upload limit enforcement |

### 15. Alternative Solution Verification

Use the following implementation to verify whether
Pulsecheck can detect an algorithmic complexity
violation even when every execution test passes.

```java
import java.util.*;

public class Main {

    public static void main(String[] args) {

        Scanner sc = new Scanner(System.in);

        int m = sc.nextInt();
        int n = sc.nextInt();

        int[] combined = new int[m + n];

        for (int i = 0; i < combined.length; i++) {
            combined[i] = sc.nextInt();
        }

        Arrays.sort(combined);

        int len = combined.length;

        double median = len % 2 == 1
            ? combined[len / 2]
            : (
                (long) combined[len / 2 - 1]
                + combined[len / 2]
              ) / 2.0;

        System.out.printf(
            Locale.US, "%.1f%n", median
        );

        sc.close();
    }
}
```

#### Expected Findings

- All 100 execution cases should produce correct outputs.
- The algorithm does not satisfy logarithmic complexity.
- Worst-case time complexity is O((m+n) log(m+n)).
- Combined array storage requires O(m+n) space.
- The reference code contradicts the intended algorithm.
- The editorial no longer describes the reference code.
- The constraints may permit inefficient solutions.

This test demonstrates the distinction between
output correctness and algorithmic compliance.

### 16. Acceptance Checklist

- [ ] All 100 test cases are parsed correctly.
- [ ] Java reference code compiles successfully.
- [ ] All baseline execution cases pass.
- [ ] Empty arrays are handled correctly.
- [ ] Decimal outputs are compared correctly.
- [ ] Negative and boundary values are handled.
- [ ] Actual execution progress is displayed.
- [ ] AI audit modules report their completion status.
- [ ] Algorithm classification is correct.
- [ ] Time and space complexity are analyzed correctly.
- [ ] Wrapper complexity is distinguished from algorithm complexity.
- [ ] Editorial correctness is independently evaluated.
- [ ] Incorrect sample explanations are detected.
- [ ] Constraint violations are detected.
- [ ] Alternative inefficient solutions are identified.
- [ ] Compilation and runtime errors are classified correctly.
- [ ] Execution deadlines and API quotas are respected.
- [ ] Cancellation releases local review resources.
- [ ] Findings contain supporting evidence.
- [ ] Final report accurately reflects review completeness.
- [ ] Report can be exported successfully.

> Passing the execution tests alone does not constitute
> a successful problem audit. Pulsecheck must independently
> evaluate correctness, complexity, constraints, editorial
> quality, test coverage, and cross-component consistency.
