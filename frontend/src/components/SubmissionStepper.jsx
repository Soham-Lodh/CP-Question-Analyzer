import { useMemo, useRef, useState } from 'react'
import Editor from '@monaco-editor/react'
import { API_BASE } from '../api'

const STEPS = [
  { id: 1, key: 'brief', label: 'Problem Brief', short: 'Brief' },
  { id: 2, key: 'constraints', label: 'Algorithm & Limits', short: 'Limits' },
  { id: 3, key: 'reference', label: 'Reference Solution', short: 'Code' },
  { id: 4, key: 'matrix', label: 'Test Matrix', short: 'Tests' },
  { id: 5, key: 'confirm', label: 'Editorial & Confirm', short: 'Review' },
]

const LANGUAGE_LABELS = {
  python: 'Python 3',
  cpp: 'C++',
  c: 'C',
  java: 'Java',
}

function parseConstraintsPreview(constraintsText) {
  if (!constraintsText) return []
  return constraintsText
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const match = line.match(/^\s*([\w,-]+)\s*:\s*(.*)$/)
      const name = match?.[1] || line.slice(0, 50)
      const expression = match?.[2] || 'unspecified'
      const numbers = expression.match(/-?\d+(?:\.\d+)?/g)?.map(Number) || []
      const type = /string|text/i.test(expression)
        ? 'string'
        : /array|list|sequence/i.test(expression)
          ? 'array'
          : /float|real|decimal/i.test(expression)
            ? 'number'
            : /integer|int|<=|>=|\bto\b/i.test(expression)
              ? 'integer'
              : 'unspecified'
      const range = numbers.length >= 2 && /<=|between|to|range/i.test(expression)
      return {
        name,
        type,
        ...(range ? { min: Math.min(...numbers), max: Math.max(...numbers) } : {}),
      }
    })
}

function definePulsecheckMonacoTheme(monaco) {
  monaco.editor.defineTheme('pulsecheck-navy', {
    base: 'vs-dark',
    inherit: true,
    rules: [
      { token: 'comment', foreground: '697f9e', fontStyle: 'italic' },
      { token: 'keyword', foreground: 'ffc300', fontStyle: 'bold' },
      { token: 'string', foreground: '8ee4af' },
      { token: 'number', foreground: 'ffd60a' },
      { token: 'type', foreground: '93c5fd' },
    ],
    colors: {
      'editor.background': '#000814',
      'editor.foreground': '#f4f7fc',
      'editor.lineHighlightBackground': '#001d3d',
      'editor.selectionBackground': '#003566',
      'editorCursor.foreground': '#ffd60a',
      'editorLineNumber.foreground': '#4f6482',
      'editorLineNumber.activeForeground': '#ffc300',
      'editorIndentGuide.background': '#0a2547',
      'editorGutter.background': '#000814',
    },
  })
}

export function SubmissionStepper({
  form,
  set,
  file,
  preview,
  previewError,
  isPreviewing,
  handlePreview,
  removeFile,
  status,
  error,
  onSubmit,
  step,
  setStep,
}) {
  const [stepNotice, setStepNotice] = useState('')
  const [dragActive, setDragActive] = useState(false)
  const [expandedCells, setExpandedCells] = useState({})
  const fileInputRef = useRef(null)

  const isCompleteMode = form.review_mode === 'complete'
  const isSubmitting = ['submitting', 'running', 'cancelling'].includes(status)

  const parsedConstraints = useMemo(
    () => parseConstraintsPreview(form.constraintsText),
    [form.constraintsText],
  )

  const stepCompletion = useMemo(() => {
    const briefValid = Boolean(form.title.trim()) && form.statement.trim().length >= 20
      && (!isCompleteMode || (Boolean(form.input_format.trim()) && Boolean(form.output_format.trim())))
    const limitsValid = isCompleteMode
      ? Boolean(form.time_limit_ms && form.memory_limit_mb && form.constraintsText?.trim())
      : Boolean(form.intended_algorithm.trim() || form.constraintsText?.trim() || form.time_limit_ms || form.memory_limit_mb)
    const codeValid = isCompleteMode ? Boolean(form.source.trim()) : Boolean(form.source.trim())
    const testsValid = Boolean(
      file && preview && !previewError && preview.errors.length === 0 && preview.accepted_rows === preview.total_rows,
    )
    const confirmValid = Boolean(form.consent_external_processing)
      && (!isCompleteMode || Boolean(form.editorial.trim()))
    return {
      1: briefValid,
      2: limitsValid,
      3: codeValid,
      4: testsValid,
      5: confirmValid,
    }
  }, [form, file, preview, previewError, isCompleteMode])

  function validateStepBeforeContinue(currentStep) {
    if (currentStep === 1) {
      if (!form.title.trim()) {
        return 'Enter a problem title before continuing.'
      }
      if (form.statement.trim().length < 20) {
        return `Problem statement must be at least 20 characters (currently ${form.statement.trim().length}).`
      }
      if (isCompleteMode && (!form.input_format.trim() || !form.output_format.trim())) {
        return 'Complete review mode requires both Input format and Output format.'
      }
    }
    if (currentStep === 2 && isCompleteMode) {
      if (!form.time_limit_ms || !form.memory_limit_mb || !form.constraintsText?.trim()) {
        return 'Complete review mode requires Time limit, Memory limit, and Expected constraints.'
      }
    }
    if (currentStep === 3 && isCompleteMode && !form.source.trim()) {
      return 'Complete review mode requires a reference solution.'
    }
    if (currentStep === 4) {
      if (!file) return 'Upload a CSV or XLSX test matrix file before continuing.'
      if (isPreviewing) return 'Wait for the test matrix preview to finish parsing.'
      if (previewError) return previewError
      if (!preview || preview.errors.length > 0 || preview.accepted_rows !== preview.total_rows) {
        return 'Resolve all test matrix parsing errors before continuing.'
      }
    }
    return ''
  }

  function goToStep(target) {
    setStepNotice('')
    setStep(target)
  }

  function handleNext() {
    const issue = validateStepBeforeContinue(step)
    if (issue) {
      setStepNotice(issue)
      return
    }
    setStepNotice('')
    setStep((s) => Math.min(5, s + 1))
  }

  function handleBack() {
    setStepNotice('')
    setStep((s) => Math.max(1, s - 1))
  }

  function handleDrop(e) {
    e.preventDefault()
    e.stopPropagation()
    setDragActive(false)
    const dropped = e.dataTransfer?.files?.[0]
    if (dropped) handlePreview(dropped)
  }

  function toggleCellExpand(key) {
    setExpandedCells((prev) => ({ ...prev, [key]: !prev[key] }))
  }

  const hasCategories = Boolean(preview?.cases?.some((c) => c.category))
  const hasExplanations = Boolean(preview?.cases?.some((c) => c.explanation))
  const rejectedRows = preview ? Math.max(0, (preview.total_rows ?? 0) - (preview.accepted_rows ?? 0)) : 0
  const sourceLineCount = form.source ? form.source.split('\n').length : 0

  function handleFormSubmit(e) {
    if (step !== 5) {
      e.preventDefault()
      handleNext()
      return
    }
    onSubmit(e)
  }

  return (
    <form className="submission-card" onSubmit={handleFormSubmit} noValidate>
      <div className="stepper-header">
        <div>
          <p className="eyebrow">GUIDED AUDIT WORKFLOW</p>
          <h2>Submission workspace</h2>
        </div>
        <div className="mode-switch" role="group" aria-label="Review mode">
          <button
            type="button"
            className={form.review_mode === 'quick' ? 'selected' : ''}
            onClick={() => set('review_mode', 'quick')}
          >
            Quick
          </button>
          <button
            type="button"
            className={form.review_mode === 'complete' ? 'selected' : ''}
            onClick={() => set('review_mode', 'complete')}
          >
            Complete
          </button>
        </div>
      </div>

      <nav className="stepper-nav" aria-label="Submission steps">
        {STEPS.map((item) => {
          const isCurrent = step === item.id
          const isDone = stepCompletion[item.id]
          return (
            <button
              key={item.id}
              type="button"
              className={`step-tab ${isCurrent ? 'current' : ''} ${isDone ? 'done' : ''}`}
              onClick={() => goToStep(item.id)}
              aria-current={isCurrent ? 'step' : undefined}
            >
              <span className="step-num">{isDone && !isCurrent ? '✓' : `0${item.id}`}</span>
              <span className="step-text">
                <span className="step-full">{item.label}</span>
                <span className="step-short">{item.short}</span>
              </span>
            </button>
          )
        })}
      </nav>

      <div className="step-body">
        {step === 1 && (
          <section className="step-section" aria-label="Step 1: Problem Brief">
            <div className="step-intro">
              <h3>Problem Brief</h3>
              <p>Define the problem statement and I/O specification contestants will see.</p>
            </div>

            <div className="field-group">
              <label htmlFor="field-title">
                <span className="label-row">
                  <span>Problem title <em className="req-badge">Required</em></span>
                </span>
                <input
                  id="field-title"
                  value={form.title}
                  onChange={(e) => set('title', e.target.value)}
                  placeholder="e.g. The Two-Number Checksum"
                />
              </label>
            </div>

            <div className="field-group">
              <label htmlFor="field-statement">
                <span className="label-row">
                  <span>Complete problem statement <em className="req-badge">Required · min 20 chars</em></span>
                  <span className={`char-meter ${form.statement.trim().length >= 20 ? 'ok' : ''}`}>
                    {form.statement.trim().length} chars
                  </span>
                </span>
                <textarea
                  id="field-statement"
                  className="statement-input"
                  value={form.statement}
                  onChange={(e) => set('statement', e.target.value)}
                  placeholder="Write the full problem statement, definitions, edge-case rules, and sample narrative. Clear formal definitions improve statement ambiguity checks."
                />
              </label>
            </div>

            <div className="two-col">
              <label htmlFor="field-input-format">
                <span className="label-row">
                  <span>
                    Input format{' '}
                    {isCompleteMode
                      ? <em className="req-badge">Required</em>
                      : <span className="optional">optional</span>}
                  </span>
                </span>
                <textarea
                  id="field-input-format"
                  value={form.input_format}
                  onChange={(e) => set('input_format', e.target.value)}
                  placeholder="e.g. First line contains integer n (1 ≤ n ≤ 10^5). Second line contains n space-separated integers."
                />
              </label>

              <label htmlFor="field-output-format">
                <span className="label-row">
                  <span>
                    Output format{' '}
                    {isCompleteMode
                      ? <em className="req-badge">Required</em>
                      : <span className="optional">optional</span>}
                  </span>
                </span>
                <textarea
                  id="field-output-format"
                  value={form.output_format}
                  onChange={(e) => set('output_format', e.target.value)}
                  placeholder="e.g. Print a single integer: the minimum number of operations, or -1 if impossible."
                />
              </label>
            </div>

            <div className="two-col">
              <label htmlFor="field-platform">
                <span className="label-row">
                  <span>Target platform <span className="optional">optional</span></span>
                </span>
                <input
                  id="field-platform"
                  list="platform-presets"
                  value={form.target_platform}
                  onChange={(e) => set('target_platform', e.target.value)}
                  placeholder="e.g. Codeforces, AtCoder, LeetCode"
                />
                <datalist id="platform-presets">
                  <option value="Codeforces" />
                  <option value="AtCoder" />
                  <option value="LeetCode" />
                  <option value="CodeChef" />
                  <option value="ICPC" />
                  <option value="USACO" />
                  <option value="HackerRank" />
                </datalist>
              </label>

              <label htmlFor="field-difficulty">
                <span className="label-row">
                  <span>Target difficulty <span className="optional">optional</span></span>
                </span>
                <input
                  id="field-difficulty"
                  list="difficulty-presets"
                  value={form.target_difficulty}
                  onChange={(e) => set('target_difficulty', e.target.value)}
                  placeholder="e.g. Div. 2 C, 1600, Medium"
                />
                <datalist id="difficulty-presets">
                  <option value="Easy / 800-1100" />
                  <option value="Div. 2 B / 1200-1400" />
                  <option value="Medium / 1400-1700" />
                  <option value="Div. 2 C-D / 1700-2000" />
                  <option value="Hard / 2100+" />
                </datalist>
              </label>
            </div>
          </section>
        )}

        {step === 2 && (
          <section className="step-section" aria-label="Step 2: Algorithm and Constraints">
            <div className="step-intro">
              <h3>Algorithm & Constraints</h3>
              <p>Specify expected complexity, execution limits, and formal variable bounds.</p>
            </div>

            <label htmlFor="field-algorithm">
              <span className="label-row">
                <span>Intended algorithm <span className="optional">optional</span></span>
              </span>
              <textarea
                id="field-algorithm"
                value={form.intended_algorithm}
                onChange={(e) => set('intended_algorithm', e.target.value)}
                placeholder="Describe the intended approach (e.g. sort intervals by endpoint, greedy sweep with priority queue, binary search on answer)."
              />
            </label>

            <div className="two-col">
              <label htmlFor="field-time-complexity">
                <span className="label-row">
                  <span>Expected time complexity <span className="optional">optional</span></span>
                </span>
                <input
                  id="field-time-complexity"
                  value={form.expected_time_complexity}
                  onChange={(e) => set('expected_time_complexity', e.target.value)}
                  placeholder="e.g. O(n log n)"
                />
              </label>

              <label htmlFor="field-space-complexity">
                <span className="label-row">
                  <span>Expected space complexity <span className="optional">optional</span></span>
                </span>
                <input
                  id="field-space-complexity"
                  value={form.expected_space_complexity}
                  onChange={(e) => set('expected_space_complexity', e.target.value)}
                  placeholder="e.g. O(n)"
                />
              </label>
            </div>

            <div className="two-col">
              <label htmlFor="field-time-limit">
                <span className="label-row">
                  <span>
                    Time limit (ms){' '}
                    {isCompleteMode
                      ? <em className="req-badge">Required</em>
                      : <span className="optional">optional</span>}
                  </span>
                </span>
                <input
                  id="field-time-limit"
                  type="number"
                  min="1"
                  value={form.time_limit_ms}
                  onChange={(e) => set('time_limit_ms', e.target.value)}
                  placeholder="e.g. 2000"
                />
              </label>

              <label htmlFor="field-memory-limit">
                <span className="label-row">
                  <span>
                    Memory limit (MB){' '}
                    {isCompleteMode
                      ? <em className="req-badge">Required</em>
                      : <span className="optional">optional</span>}
                  </span>
                </span>
                <input
                  id="field-memory-limit"
                  type="number"
                  min="1"
                  value={form.memory_limit_mb}
                  onChange={(e) => set('memory_limit_mb', e.target.value)}
                  placeholder="e.g. 256"
                />
              </label>
            </div>

            <label htmlFor="field-constraints">
              <span className="label-row">
                <span>
                  Expected constraints{' '}
                  {isCompleteMode
                    ? <em className="req-badge">Required · one per line</em>
                    : <span className="optional">optional · one per line</span>}
                </span>
              </span>
              <textarea
                id="field-constraints"
                className="mono-textarea"
                value={form.constraintsText || ''}
                onChange={(e) => set('constraintsText', e.target.value)}
                placeholder={'n: 1 <= n <= 100000\na_i: -1000000000 <= a_i <= 1000000000\ns: string of lowercase English letters'}
              />
              <span className="field-help">
                Format: <code>name: expression</code> (e.g. <code>n: 1 &lt;= n &lt;= 100000</code>). Numeric bounds are extracted automatically.
              </span>
            </label>

            {parsedConstraints.length > 0 && (
              <div className="parsed-constraints-preview">
                <span className="preview-mini-label">Parsed constraint payload ({parsedConstraints.length})</span>
                <div className="constraint-chip-row">
                  {parsedConstraints.map((c, idx) => (
                    <span className="constraint-chip" key={`${c.name}-${idx}`}>
                      <strong>{c.name}</strong>
                      <span>{c.type}</span>
                      {c.min != null && c.max != null && (
                        <code>[{c.min} .. {c.max}]</code>
                      )}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </section>
        )}

        {step === 3 && (
          <section className="step-section" aria-label="Step 3: Reference Solution">
            <div className="step-intro">
              <h3>Reference Solution</h3>
              <p>
                {isCompleteMode
                  ? 'Provide the reference implementation to run against your test matrix and verify complexity.'
                  : 'Optionally supply a reference implementation to execute against your test cases in the sandbox.'}
              </p>
            </div>

            <div className="editor-toolbar">
              <div className="editor-toolbar-left">
                <label className="inline-select" htmlFor="field-language">
                  <span>Language</span>
                  <select
                    id="field-language"
                    value={form.language}
                    onChange={(e) => set('language', e.target.value)}
                  >
                    <option value="python">Python</option>
                    <option value="cpp">C++</option>
                    <option value="c">C</option>
                    <option value="java">Java</option>
                  </select>
                </label>

                <label className="inline-select" htmlFor="field-style">
                  <span>Code style</span>
                  <select
                    id="field-style"
                    value={form.style}
                    onChange={(e) => set('style', e.target.value)}
                  >
                    <option value="standard_io">Standard I/O</option>
                    <option value="function">Function signature</option>
                  </select>
                </label>
              </div>

              <div className="editor-meta-pills">
                <span className="meta-pill accent">{LANGUAGE_LABELS[form.language] || form.language}</span>
                <span className="meta-pill">{form.style === 'function' ? 'Function' : 'Std I/O'}</span>
                <span className="meta-pill">{sourceLineCount} lines</span>
              </div>
            </div>

            {form.style === 'function' && (
              <div className="three-col function-fields">
                <label htmlFor="field-entrypoint">
                  Entry point
                  <input
                    id="field-entrypoint"
                    value={form.entrypoint}
                    onChange={(e) => set('entrypoint', e.target.value)}
                    placeholder="two_sum"
                  />
                </label>
                <label htmlFor="field-parameters">
                  Ordered parameters
                  <input
                    id="field-parameters"
                    value={form.parametersText}
                    onChange={(e) => set('parametersText', e.target.value)}
                    placeholder="nums:integer[], target:integer"
                  />
                </label>
                <label htmlFor="field-return-type">
                  Return type <span className="optional">optional</span>
                  <input
                    id="field-return-type"
                    value={form.return_type}
                    onChange={(e) => set('return_type', e.target.value)}
                    placeholder="integer[]"
                  />
                </label>
              </div>
            )}

            <div className="editor-container">
              <div className="editor-topbar">
                <span>
                  Reference code editor{' '}
                  {isCompleteMode
                    ? <em className="req-badge">Required</em>
                    : <span className="optional">optional in Quick mode</span>}
                </span>
                {form.source.trim() ? (
                  <button
                    type="button"
                    className="text-action-btn"
                    onClick={() => set('source', '')}
                  >
                    Clear code
                  </button>
                ) : (
                  <span className="editor-empty-hint">No code entered — sandbox execution will be skipped unless provided</span>
                )}
              </div>
              <div className="editor-wrap">
                <Editor
                  height="330px"
                  language={form.language === 'cpp' ? 'cpp' : form.language}
                  theme="pulsecheck-navy"
                  beforeMount={definePulsecheckMonacoTheme}
                  value={form.source}
                  onChange={(value) => set('source', value || '')}
                  options={{
                    minimap: { enabled: false },
                    fontSize: 13,
                    fontFamily: "'DM Mono', monospace",
                    padding: { top: 14, bottom: 14 },
                    scrollBeyondLastLine: false,
                    automaticLayout: true,
                    lineNumbersMinChars: 3,
                  }}
                />
              </div>
            </div>
          </section>
        )}

        {step === 4 && (
          <section className="step-section" aria-label="Step 4: Test Matrix">
            <div className="step-intro-row">
              <div>
                <h3>Test Matrix</h3>
                <p>Upload your test suite in CSV or XLSX format. Cases are parsed via the server preview endpoint.</p>
              </div>
              <div className="download-links">
                <a href={`${API_BASE}/api/templates/csv`} className="template-link">
                  ↓ CSV template
                </a>
                <a href={`${API_BASE}/api/templates/xlsx`} className="template-link">
                  ↓ XLSX template
                </a>
              </div>
            </div>

            <div className="matrix-controls-row">
              <label htmlFor="field-test-mode">
                Test cell encoding
                <select
                  id="field-test-mode"
                  value={form.test_case_mode}
                  onChange={(e) => {
                    const nextMode = e.target.value
                    set('test_case_mode', nextMode)
                    if (file) handlePreview(file, nextMode)
                  }}
                >
                  <option value="raw">Raw stdin/stdout text</option>
                  <option value="json">Strict typed JSON</option>
                </select>
              </label>
            </div>

            <div
              className={`upload-drop ${dragActive ? 'drag-active' : ''} ${file ? 'has-file' : ''}`}
              onDragOver={(e) => { e.preventDefault(); setDragActive(true) }}
              onDragLeave={() => setDragActive(false)}
              onDrop={handleDrop}
            >
              <input
                ref={fileInputRef}
                id="test-file"
                type="file"
                accept=".csv,.xlsx"
                onChange={(e) => {
                  const next = e.target.files?.[0]
                  if (next) handlePreview(next)
                }}
              />
              <label htmlFor="test-file" className="upload-label">
                <span className="upload-icon" aria-hidden="true">↑</span>
                <div className="upload-copy">
                  <b>{file ? file.name : 'Drop CSV or XLSX test matrix here, or click to browse'}</b>
                  <small>
                    {isPreviewing
                      ? 'Parsing and validating test matrix…'
                      : file
                        ? `${(file.size / 1024).toFixed(1)} KB · Click or drop to replace`
                        : 'Supported formats: .csv, .xlsx · input + expected output columns · max 100 cases'}
                  </small>
                </div>
              </label>
              {file && (
                <div className="upload-file-actions">
                  <button
                    type="button"
                    className="secondary-mini-btn"
                    onClick={() => fileInputRef.current?.click()}
                  >
                    Replace file
                  </button>
                  <button
                    type="button"
                    className="secondary-mini-btn danger"
                    onClick={() => {
                      if (fileInputRef.current) fileInputRef.current.value = ''
                      removeFile()
                    }}
                  >
                    Remove
                  </button>
                </div>
              )}
            </div>

            {isPreviewing && (
              <div className="preview-loading" role="status">
                <span className="spinner" aria-hidden="true" />
                <span>Validating rows against selected encoding ({form.test_case_mode})…</span>
              </div>
            )}

            {previewError && (
              <div className="alert error-banner" role="alert">
                <strong>Preview failed:</strong> {previewError}
              </div>
            )}

            {preview && !isPreviewing && (
              <div className={`preview-panel ${preview.errors.length > 0 ? 'has-errors' : 'valid'}`}>
                <div className="preview-stats-grid">
                  <div className="preview-stat">
                    <span>Accepted rows</span>
                    <strong className="tone-good">{preview.accepted_rows}</strong>
                  </div>
                  <div className="preview-stat">
                    <span>Total rows</span>
                    <strong>{preview.total_rows}</strong>
                  </div>
                  <div className="preview-stat">
                    <span>Rejected rows</span>
                    <strong className={rejectedRows > 0 ? 'tone-bad' : ''}>{rejectedRows}</strong>
                  </div>
                  <div className="preview-stat">
                    <span>File format</span>
                    <strong className="tone-accent">{String(preview.format || '').toUpperCase()}</strong>
                  </div>
                </div>

                {preview.errors.length > 0 && (
                  <div className="preview-errors" role="alert">
                    <strong>Parsing errors ({preview.errors.length})</strong>
                    <ul>
                      {preview.errors.map((err, idx) => (
                        <li key={idx}>{err}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {preview.cases?.length > 0 && (
                  <div className="preview-table-wrap">
                    <table className="preview-table">
                      <thead>
                        <tr>
                          <th>Case ID</th>
                          <th>Input</th>
                          <th>Expected output</th>
                          {hasCategories && <th>Category</th>}
                          {hasExplanations && <th>Explanation</th>}
                        </tr>
                      </thead>
                      <tbody>
                        {preview.cases.slice(0, 8).map((test) => {
                          const inputStr = String(test.input ?? '')
                          const expectedStr = String(test.expected ?? '')
                          const inLong = inputStr.length > 64 || inputStr.includes('\n')
                          const outLong = expectedStr.length > 64 || expectedStr.includes('\n')
                          const inOpen = Boolean(expandedCells[`in-${test.id}`])
                          const outOpen = Boolean(expandedCells[`out-${test.id}`])
                          return (
                            <tr key={test.id}>
                              <td><code>{test.id}</code></td>
                              <td>
                                <div className={`cell-content ${inOpen ? 'expanded' : ''}`}>
                                  <pre>{inOpen || !inLong ? inputStr : `${inputStr.slice(0, 64)}…`}</pre>
                                  {inLong && (
                                    <button
                                      type="button"
                                      className="expand-cell-btn"
                                      onClick={() => toggleCellExpand(`in-${test.id}`)}
                                    >
                                      {inOpen ? 'Collapse' : 'Expand'}
                                    </button>
                                  )}
                                </div>
                              </td>
                              <td>
                                <div className={`cell-content ${outOpen ? 'expanded' : ''}`}>
                                  <pre>{outOpen || !outLong ? expectedStr : `${expectedStr.slice(0, 64)}…`}</pre>
                                  {outLong && (
                                    <button
                                      type="button"
                                      className="expand-cell-btn"
                                      onClick={() => toggleCellExpand(`out-${test.id}`)}
                                    >
                                      {outOpen ? 'Collapse' : 'Expand'}
                                    </button>
                                  )}
                                </div>
                              </td>
                              {hasCategories && <td>{test.category || '—'}</td>}
                              {hasExplanations && <td>{test.explanation || '—'}</td>}
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                    {preview.cases.length > 8 && (
                      <p className="table-footnote">
                        Showing first 8 of {preview.cases.length} previewed cases.
                      </p>
                    )}
                  </div>
                )}
              </div>
            )}
          </section>
        )}

        {step === 5 && (
          <section className="step-section" aria-label="Step 5: Editorial, Settings and Confirmation">
            <div className="step-intro">
              <h3>Editorial, Review Settings & Confirmation</h3>
              <p>Provide editorial notes, select comparison policy, and confirm submission readiness.</p>
            </div>

            <div className="two-col">
              <label htmlFor="field-review-mode">
                Review mode
                <select
                  id="field-review-mode"
                  value={form.review_mode}
                  onChange={(e) => set('review_mode', e.target.value)}
                >
                  <option value="quick">Quick audit (statement + optional code/editorial)</option>
                  <option value="complete">Complete audit (requires formats, code, limits, constraints & editorial)</option>
                </select>
              </label>

              <label htmlFor="field-comparison-policy">
                Comparison policy
                <select
                  id="field-comparison-policy"
                  value={form.comparison_policy}
                  onChange={(e) => set('comparison_policy', e.target.value)}
                >
                  <option value="tokens">Whitespace tokens (tokens)</option>
                  <option value="exact">Exact text (exact)</option>
                  <option value="numeric">Numeric tolerance (numeric)</option>
                  <option value="json">Typed JSON (json)</option>
                </select>
              </label>
            </div>

            <div className="two-col">
              <label htmlFor="field-editorial">
                <span className="label-row">
                  <span>
                    Editorial{' '}
                    {isCompleteMode
                      ? <em className="req-badge">Required</em>
                      : <span className="optional">optional</span>}
                  </span>
                </span>
                <textarea
                  id="field-editorial"
                  value={form.editorial}
                  onChange={(e) => set('editorial', e.target.value)}
                  placeholder="Proof of correctness, intuition, edge cases, and complexity analysis."
                />
              </label>

              <label htmlFor="field-samples">
                <span className="label-row">
                  <span>Sample explanations <span className="optional">optional</span></span>
                </span>
                <textarea
                  id="field-samples"
                  value={form.sample_explanations}
                  onChange={(e) => set('sample_explanations', e.target.value)}
                  placeholder="Step-by-step walkthrough of sample test cases."
                />
              </label>
            </div>

            <div className="review-summary-card">
              <div className="summary-card-head">
                <h4>Pre-flight review summary</h4>
                <span className="mode-pill">{form.review_mode.toUpperCase()} MODE</span>
              </div>

              <div className="summary-rows">
                <div className="summary-row">
                  <div>
                    <strong>Problem brief</strong>
                    <span>
                      {form.title.trim() ? form.title : 'Untitled'} · {form.statement.trim().length} statement chars
                      {form.target_platform ? ` · ${form.target_platform}` : ''}
                    </span>
                  </div>
                  <div className="summary-row-right">
                    <span className={`check-pill ${stepCompletion[1] ? 'ok' : 'warn'}`}>
                      {stepCompletion[1] ? 'Ready' : 'Incomplete'}
                    </span>
                    <button type="button" className="edit-jump-btn" onClick={() => goToStep(1)}>Edit</button>
                  </div>
                </div>

                <div className="summary-row">
                  <div>
                    <strong>Algorithm & constraints</strong>
                    <span>
                      {parsedConstraints.length} constraint(s)
                      {form.time_limit_ms ? ` · ${form.time_limit_ms} ms` : ''}
                      {form.memory_limit_mb ? ` · ${form.memory_limit_mb} MB` : ''}
                    </span>
                  </div>
                  <div className="summary-row-right">
                    <span className={`check-pill ${stepCompletion[2] ? 'ok' : 'muted'}`}>
                      {stepCompletion[2] ? 'Configured' : isCompleteMode ? 'Missing required' : 'Optional'}
                    </span>
                    <button type="button" className="edit-jump-btn" onClick={() => goToStep(2)}>Edit</button>
                  </div>
                </div>

                <div className="summary-row">
                  <div>
                    <strong>Reference solution</strong>
                    <span>
                      {form.source.trim()
                        ? `${LANGUAGE_LABELS[form.language] || form.language} · ${form.style} · ${sourceLineCount} lines`
                        : 'No reference code supplied'}
                    </span>
                  </div>
                  <div className="summary-row-right">
                    <span className={`check-pill ${form.source.trim() ? 'ok' : isCompleteMode ? 'warn' : 'muted'}`}>
                      {form.source.trim() ? 'Provided' : isCompleteMode ? 'Required' : 'Skipped'}
                    </span>
                    <button type="button" className="edit-jump-btn" onClick={() => goToStep(3)}>Edit</button>
                  </div>
                </div>

                <div className="summary-row">
                  <div>
                    <strong>Test matrix</strong>
                    <span>
                      {file
                        ? preview
                          ? `${file.name} · ${preview.accepted_rows}/${preview.total_rows} accepted`
                          : file.name
                        : 'No file selected'}
                    </span>
                  </div>
                  <div className="summary-row-right">
                    <span className={`check-pill ${stepCompletion[4] ? 'ok' : 'warn'}`}>
                      {stepCompletion[4] ? 'Verified' : 'Action needed'}
                    </span>
                    <button type="button" className="edit-jump-btn" onClick={() => goToStep(4)}>Edit</button>
                  </div>
                </div>

                <div className="summary-row">
                  <div>
                    <strong>Editorial & settings</strong>
                    <span>
                      {form.editorial.trim() ? 'Editorial provided' : 'No editorial'} · Policy: <code>{form.comparison_policy}</code> · Encoding: <code>{form.test_case_mode}</code>
                    </span>
                  </div>
                  <div className="summary-row-right">
                    <span className={`check-pill ${form.consent_external_processing ? 'ok' : 'warn'}`}>
                      {form.consent_external_processing ? 'Consent given' : 'Consent needed'}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            <label className="consent-box" htmlFor="field-consent">
              <input
                id="field-consent"
                type="checkbox"
                checked={form.consent_external_processing}
                onChange={(e) => set('consent_external_processing', e.target.checked)}
              />
              <span>
                <strong>External processing confirmation:</strong> I understand the app is ephemeral, but provider retention policies may differ. Send only normalized review evidence to configured providers.
              </span>
            </label>
          </section>
        )}
      </div>

      {(stepNotice || error) && (
        <div className="alert error-banner" role="alert">
          {error || stepNotice}
        </div>
      )}

      <div className="form-footer">
        <div className="footer-left">
          <span className="no-storage">◌ No database · no history · no local code execution</span>
        </div>
        <div className="footer-actions">
          {step > 1 && (
            <button type="button" className="secondary-button" onClick={handleBack}>
              ← Back
            </button>
          )}
          {step < 5 ? (
            <button type="button" className="primary-button" onClick={handleNext}>
              Continue <span>→</span>
            </button>
          ) : (
            <button
              className="primary-button"
              type="submit"
              disabled={isSubmitting}
            >
              {status === 'running' || status === 'submitting'
                ? 'Reviewing…'
                : status === 'completed' || status === 'partial'
                  ? 'Run again'
                  : 'Start review'}{' '}
              <span>↗</span>
            </button>
          )}
        </div>
      </div>
    </form>
  )
}
