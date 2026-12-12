import { useEffect, useMemo, useRef, useState } from 'react'
import Editor from '@monaco-editor/react'
import { API_BASE, downloadReport, previewTests, streamReview } from './api'

const initial = { title: '', statement: '', review_mode: 'quick', intended_algorithm: '', language: 'python', style: 'standard_io', source: '', entrypoint: '', parametersText: '', return_type: '', input_format: '', output_format: '', test_case_mode: 'raw', time_limit_ms: '', memory_limit_mb: '', expected_time_complexity: '', expected_space_complexity: '', target_platform: '', target_difficulty: '', editorial: '', sample_explanations: '', comparison_policy: 'tokens', consent_external_processing: false }

function buildSubmission(form) {
  const constraints = form.constraintsText ? form.constraintsText.split('\n').map((line) => line.trim()).filter(Boolean).map((line) => {
    const match = line.match(/^\s*([\w,-]+)\s*:\s*(.*)$/)
    const name = match?.[1] || line.slice(0, 50)
    const expression = match?.[2] || 'unspecified'
    const numbers = expression.match(/-?\d+(?:\.\d+)?/g)?.map(Number) || []
    const type = /string|text/i.test(expression) ? 'string' : /array|list|sequence/i.test(expression) ? 'array' : /float|real|decimal/i.test(expression) ? 'number' : /integer|int|<=|>=|\bto\b/i.test(expression) ? 'integer' : 'unspecified'
    const range = numbers.length >= 2 && /<=|between|to|range/i.test(expression)
    return { name, type, ...(range ? { min: Math.min(...numbers), max: Math.max(...numbers) } : {}), relations: [expression] }
  }) : []
  const parameters = (form.parametersText || '').split(',').map((item) => item.trim()).filter(Boolean).map((item) => { const [name, type = 'string'] = item.split(':'); return { name: name.trim(), type: type.trim() } })
  return { title: form.title, statement: form.statement, input_format: form.input_format, output_format: form.output_format, review_mode: form.review_mode, test_case_mode: form.test_case_mode, intended_algorithm: form.intended_algorithm || null, reference_solution: form.source.trim() ? { language: form.language, style: form.style, source: form.source, entrypoint: form.style === 'function' ? form.entrypoint : null, parameters: form.style === 'function' ? parameters : [], return_type: form.style === 'function' ? (form.return_type || null) : null } : null, constraints, time_limit_ms: Number(form.time_limit_ms) || null, memory_limit_mb: Number(form.memory_limit_mb) || null, expected_time_complexity: form.expected_time_complexity || null, expected_space_complexity: form.expected_space_complexity || null, target_platform: form.target_platform || null, target_difficulty: form.target_difficulty || null, editorial: form.editorial || null, sample_explanations: form.sample_explanations || null, comparison_policy: form.comparison_policy, consent_external_processing: form.consent_external_processing }
}

function App() {
  const [form, setForm] = useState(initial)
  const [file, setFile] = useState(null)
  const [preview, setPreview] = useState(null)
  const [previewError, setPreviewError] = useState('')
  const [events, setEvents] = useState([])
  const [report, setReport] = useState(null)
  const [status, setStatus] = useState('editing')
  const [activeTab, setActiveTab] = useState('overview')
  const [error, setError] = useState('')
  const controller = useRef(null)
  const previewController = useRef(null)
  const previewToken = useRef(0)

  const completedModules = useMemo(() => events.filter((e) => e.event === 'module_status'), [events])
  const elapsed = events.at(-1)?.data?.elapsed_ms ? Math.round(events.at(-1).data.elapsed_ms / 1000) : 0

  useEffect(() => () => controller.current?.abort(), [])
  const set = (key, value) => setForm((current) => ({ ...current, [key]: value }))

  async function handlePreview(nextFile, mode = form.test_case_mode) {
    const token = ++previewToken.current
    previewController.current?.abort()
    setFile(nextFile)
    setPreview(null)
    setPreviewError('')
    if (!nextFile) return
    previewController.current = new AbortController()
    try {
      const nextPreview = await previewTests(nextFile, mode, previewController.current.signal)
      if (token === previewToken.current) setPreview(nextPreview)
    } catch (e) { if (e.name !== 'AbortError' && token === previewToken.current) setPreviewError(e.message) }
  }

  async function handleSubmit(event) {
    event.preventDefault()
    setError('')
    if (!file) return setError('Upload a CSV or XLSX test file before starting the review.')
    if (!form.title.trim() || form.statement.trim().length < 20) return setError('Add a title and a statement of at least 20 characters.')
    if (form.review_mode === 'complete') {
      if (!form.input_format.trim() || !form.output_format.trim() || !form.source.trim() || !form.constraintsText?.trim() || !form.time_limit_ms || !form.memory_limit_mb || !form.editorial.trim()) return setError('Complete review requires input/output formats, reference code, constraints, limits and an editorial.')
    }
    if (!preview || preview.errors.length || preview.accepted_rows !== preview.total_rows) return setError('Preview the current file and fix every test-row error before starting.')
    if (!form.consent_external_processing) return setError('Confirm external provider processing before starting.')
    controller.current?.abort()
    controller.current = new AbortController()
    setReport(null); setEvents([]); setStatus('submitting'); setActiveTab('overview')
    try {
      const submittedFile = file
      const submittedReview = buildSubmission(form)
      await streamReview(submittedReview, submittedFile, (eventName, data) => {
        setEvents((current) => [...current, { event: eventName, data }])
        if (eventName === 'report') { setReport(data.report); setStatus(data.report?.completeness === 'complete' ? 'completed' : 'partial') }
        else if (eventName === 'error') { setError(data.message); setStatus('failed') }
        else if (eventName !== 'done') setStatus('running')
      }, controller.current.signal)
    } catch (e) {
      if (e.name !== 'AbortError') { setError(e.message); setStatus('failed') }
    }
  }

  function cancel() { setStatus('cancelling'); controller.current?.abort(); setStatus('cancelled') }
  const liveMessage = events.at(-1)?.data?.message || 'Ready to review'

  return <div className="app-shell">
    <header className="topbar"><div className="brand"><span className="brand-mark">✦</span><div><strong>pulsecheck</strong><span>problem auditor</span></div></div><div className="top-actions"><span className="privacy-pill"><i /> ephemeral by default</span><a href="https://onlinecompiler.io/docs" target="_blank" rel="noreferrer">Provider docs ↗</a></div></header>
    <main className="workspace">
      <section className="hero"><div><p className="eyebrow">PRE-PUBLISH QUALITY CONTROL</p><h1>Find the cracks<br /><em>before contestants do.</em></h1><p className="hero-copy">A focused review workspace for problem setters. Parse your cases locally, execute reference code in a remote sandbox, and reconcile statement, algorithm, constraints and editorial evidence.</p></div><div className="hero-orbit"><div className="orbit-card"><span>01</span><b>Parse</b><small>Structured cases</small></div><div className="orbit-card active"><span>02</span><b>Audit</b><small>Parallel evidence</small></div><div className="orbit-card"><span>03</span><b>Ship</b><small>Actionable report</small></div></div></section>
      <div className="layout-grid">
        <form className="submission-card" onSubmit={handleSubmit}>
          <div className="card-heading"><div><p className="eyebrow">01 · SUBMISSION</p><h2>Problem brief</h2></div><div className="mode-switch"><button type="button" className={form.review_mode === 'quick' ? 'selected' : ''} onClick={() => set('review_mode', 'quick')}>Quick</button><button type="button" className={form.review_mode === 'complete' ? 'selected' : ''} onClick={() => set('review_mode', 'complete')}>Complete</button></div></div>
          <label>Problem title<input value={form.title} onChange={(e) => set('title', e.target.value)} placeholder="e.g. The two-number checksum" /></label>
          <label>Statement<textarea className="statement-input" value={form.statement} onChange={(e) => set('statement', e.target.value)} placeholder="Write the full problem statement. Definitions, input and output contracts are useful evidence." /></label>
          <div className="two-col"><label>Input format<textarea value={form.input_format} onChange={(e) => set('input_format', e.target.value)} placeholder="Field order, types and separators" /></label><label>Output format<textarea value={form.output_format} onChange={(e) => set('output_format', e.target.value)} placeholder="Exact output contract" /></label></div>
          <div className="two-col"><label>Test cell encoding<select value={form.test_case_mode} onChange={(e) => { set('test_case_mode', e.target.value); if (file) handlePreview(file, e.target.value) }}><option value="raw">Raw stdin/stdout text</option><option value="json">Strict typed JSON</option></select></label><label>Comparison policy<select value={form.comparison_policy} onChange={(e) => set('comparison_policy', e.target.value)}><option value="tokens">Whitespace tokens</option><option value="exact">Exact text</option><option value="numeric">Numeric tolerance</option><option value="json">Typed JSON</option></select></label></div>
          <label>Intended algorithm <span className="optional">optional</span><textarea value={form.intended_algorithm} onChange={(e) => set('intended_algorithm', e.target.value)} placeholder="Describe the approach and expected complexity." /></label>
          <div className="two-col"><label>Time limit (ms)<input value={form.time_limit_ms} onChange={(e) => set('time_limit_ms', e.target.value)} type="number" /></label><label>Memory limit (MB)<input value={form.memory_limit_mb} onChange={(e) => set('memory_limit_mb', e.target.value)} type="number" /></label></div>
          <label>Expected constraints <span className="optional">optional · one per line</span><textarea value={form.constraintsText || ''} onChange={(e) => set('constraintsText', e.target.value)} placeholder={'n: 1 ≤ n ≤ 100000\nvalues: integers'} /></label>
          <div className="card-heading compact"><div><p className="eyebrow">02 · REFERENCE</p><h2>Code under review</h2></div><div className="language-select"><select value={form.language} onChange={(e) => set('language', e.target.value)}><option value="python">Python</option><option value="cpp">C++</option><option value="c">C</option><option value="java">Java</option></select><select value={form.style} onChange={(e) => set('style', e.target.value)}><option value="standard_io">Standard I/O</option><option value="function">Function signature</option></select></div></div>
          {form.style === 'function' && <div className="two-col"><label>Entry point<input value={form.entrypoint} onChange={(e) => set('entrypoint', e.target.value)} placeholder="two_sum" /></label><label>Ordered parameters<input value={form.parametersText} onChange={(e) => set('parametersText', e.target.value)} placeholder="nums:integer[], target:integer" /></label></div>}
          <div className="editor-wrap"><Editor height="270px" language={form.language === 'cpp' ? 'cpp' : form.language} theme="vs-dark" value={form.source} onChange={(value) => set('source', value || '')} options={{ minimap: { enabled: false }, fontSize: 13, padding: { top: 14 }, scrollBeyondLastLine: false }} /></div>
          <div className="card-heading compact"><div><p className="eyebrow">03 · TEST MATRIX</p><h2>Cases & evidence</h2></div><div className="download-links"><a href={`${API_BASE}/api/templates/csv`}>CSV template</a><a href={`${API_BASE}/api/templates/xlsx`}>XLSX template</a></div></div>
          <div className="upload-drop"><input id="test-file" type="file" accept=".csv,.xlsx" onChange={(e) => handlePreview(e.target.files?.[0])} /><label htmlFor="test-file"><span className="upload-icon">↑</span><b>{file ? file.name : 'Drop your test matrix here'}</b><small>CSV or XLSX · input + output columns · max 100 cases</small></label></div>
          {preview && <div className="preview-box"><div className="preview-top"><b>{preview.accepted_rows} / {preview.total_rows} rows accepted</b><span>{preview.format.toUpperCase()}</span></div>{preview.cases.slice(0, 4).map((test) => <div className="test-row" key={test.id}><code>{test.id}</code><span>{String(test.input).slice(0, 48)}</span><strong>→ {String(test.expected).slice(0, 36)}</strong></div>)}{preview.errors.length > 0 && <p className="error-text">{preview.errors[0]}</p>}</div>}
          {previewError && <p className="error-text">{previewError}</p>}
          <div className="two-col"><label>Editorial<textarea value={form.editorial} onChange={(e) => set('editorial', e.target.value)} placeholder="Proof, intuition and complexity analysis." /></label><label>Sample explanations <span className="optional">optional</span><textarea value={form.sample_explanations} onChange={(e) => set('sample_explanations', e.target.value)} placeholder="Walk through the samples." /></label></div>
          <label className="consent"><input type="checkbox" checked={form.consent_external_processing} onChange={(e) => set('consent_external_processing', e.target.checked)} /><span>I understand the app is ephemeral, but provider retention policies may differ. Send only normalized review evidence to configured providers.</span></label>
          {error && <div className="alert">{error}</div>}
          <div className="form-footer"><span className="no-storage">◌ No database · no history · no local code execution</span><button className="primary-button" type="submit" disabled={['submitting', 'running', 'cancelling'].includes(status)}>{status === 'running' ? 'Reviewing…' : status === 'completed' || status === 'partial' ? 'Run again' : 'Start review'} <span>↗</span></button></div>
        </form>
        <aside className="review-panel"><div className="review-header"><div><p className="eyebrow">LIVE WORKSPACE</p><h2>Review signal</h2></div><span className={`status-badge ${status}`}><i />{status}</span></div><div className="signal-summary"><div><strong>{elapsed}s</strong><span>elapsed</span></div><div><strong>{completedModules.length}<small>/6</small></strong><span>modules</span></div><div><strong>{report?.findings?.length ?? '—'}</strong><span>findings</span></div></div><div className="stage-timeline" aria-live="polite"><Stage label="Validate & parse" stage="parsing" events={events} /><Stage label="Reference execution" stage="reference_execution" events={events} /><Stage label="Statement extraction" stage="statement_extraction" events={events} /><Stage label="Parallel audits" stage="parallel_audits" events={events} /><Stage label="Difficulty & similarity" stage="difficulty_similarity" events={events} /><Stage label="Reconcile & report" stage="report_assembly" events={events} /></div><div className="live-note"><span className="pulse-dot" /> <span>{liveMessage}</span></div>{['running', 'submitting'].includes(status) && <button className="cancel-button" type="button" onClick={cancel}>Cancel review</button>}{report && <button className="download-report" type="button" onClick={() => downloadReport(report)}>Download JSON report <span>↓</span></button>}</aside>
      </div>
      {(report || status === 'failed' || status === 'cancelled') && <ReportPanel report={report} activeTab={activeTab} setActiveTab={setActiveTab} status={status} />}
    </main>
    <footer><span>pulsecheck / v0.1</span><span>Built for careful problem setters</span><span>Local state only</span></footer>
  </div>
}

function Stage({ label, stage, events }) {
  const started = events.some((e) => e.data.stage === stage && e.event === 'stage_started')
  const finished = events.some((e) => e.data.stage === stage && e.event === 'stage_completed')
  return <div className={`stage ${finished ? 'finished' : started ? 'started' : ''}`}><span className="stage-marker">{finished ? '✓' : started ? '·' : '○'}</span><div><b>{label}</b><small>{finished ? 'complete' : started ? 'in progress' : 'waiting'}</small></div></div>
}

function ReportPanel({ report, activeTab, setActiveTab, status }) {
  if (!report) return <section className="report-panel empty-report"><p className="eyebrow">REPORT</p><h2>{status === 'cancelled' ? 'Review cancelled' : 'Review unavailable'}</h2><p>Any submitted content remains in browser memory for an explicit retry. No report was persisted on the server.</p></section>
  const tabs = [['overview', 'Overview'], ['statement', 'Statement'], ['algorithm', 'Algorithm'], ['findings', `Findings (${report.findings.length})`], ['tests', 'Tests'], ['constraints', 'Constraints & Performance'], ['editorial', 'Editorial'], ['difficulty', 'Difficulty'], ['similarity', 'Similar Problems'], ['improvements', 'Improvements']]
  return <section className="report-panel"><div className="report-top"><div><p className="eyebrow">04 · REPORT</p><h2>Evidence, reconciled.</h2></div><span className={`verdict ${report.verdict.toLowerCase()}`}>{report.verdict.replaceAll('_', ' ')}</span></div><nav className="report-tabs">{tabs.map(([id, label]) => <button key={id} className={activeTab === id ? 'active' : ''} onClick={() => setActiveTab(id)}>{label}</button>)}</nav>{activeTab === 'overview' && <Overview report={report} />}{activeTab === 'statement' && <Findings findings={report.findings.filter((item) => item.component === 'statement')} />}{activeTab === 'algorithm' && <Findings findings={report.findings.filter((item) => ['algorithm', 'complexity'].includes(item.component))} />}{activeTab === 'findings' && <Findings findings={report.findings} />}{activeTab === 'tests' && <Tests executions={report.executions} />}{activeTab === 'constraints' && <Constraints report={report} />}{activeTab === 'editorial' && <Findings findings={report.findings.filter((item) => item.component === 'editorial')} />}{activeTab === 'difficulty' && <Overview report={report} />}{activeTab === 'similarity' && <div className="empty-state">{report.related_problems?.length ? report.related_problems.map((item) => <p key={item.id || item.url}>{item.title || item.url}</p>) : 'No verified local corpus matches are available.'}</div>}{activeTab === 'improvements' && <div className="improvements">{report.improvements.map((item) => <div key={item}><span>✦</span><p>{item}</p></div>)}{report.limitations.map((item) => <div className="limitation" key={item}><span>!</span><p>{item}</p></div>)}<button className="cancel-button" type="button" disabled title="Internal diagnostics only; no generation endpoint">Generate more test cases · Coming soon</button></div>}</section>
}

function Overview({ report }) { return <div className="overview-grid"><div className="big-verdict"><span>DETERMINISTIC VERDICT</span><strong>{report.verdict.replaceAll('_', ' ')}</strong><p>{report.completeness === 'complete' ? 'All configured checks returned evidence.' : 'Some checks remain incomplete or provider-backed.'}</p></div><div className="difficulty"><span>DIFFICULTY RANGE</span><strong>{report.difficulty?.range || '—'}</strong><p>{report.difficulty?.justification}</p><div className="tag-row">{(report.difficulty?.concept_tags || []).map((tag) => <span key={tag}>{tag}</span>)}</div></div><div className="module-results"><span>MODULE STATUS</span>{report.module_statuses.map((module) => <div key={module.module_id}><b>{module.label}</b><span className={module.status}>{module.status}</span></div>)}</div><div className="coverage"><span>TEST COVERAGE</span><strong>{report.coverage.supplied_cases} cases</strong><p>{report.coverage.duplicate_inputs ? `${report.coverage.duplicate_inputs} duplicate input(s) detected.` : 'No duplicate inputs detected.'}</p></div></div> }
function Findings({ findings }) { return <div className="finding-list">{findings.length ? findings.map((finding) => <article className="finding" key={finding.id}><div className={`severity ${finding.severity}`}>{finding.severity}</div><div><p className="finding-component">{finding.component} · {finding.evidence_status}</p><h3>{finding.title}</h3><p>{finding.explanation}</p><div className="recommendation"><b>Recommended change</b><span>{finding.recommendation}</span></div></div></article>) : <div className="empty-state">No findings were returned. Keep the positive improvements below in the final review pass.</div>}</div> }
function Tests({ executions }) { return <div className="test-table"><div className="test-head"><span>CASE</span><span>STATUS</span><span>EXPECTED</span><span>ACTUAL</span><span>RUNTIME</span></div>{executions.length ? executions.map((execution) => <div className="test-line" key={execution.test_id}><code>{execution.test_id}</code><strong className={execution.status}>{execution.status.replaceAll('_', ' ')}</strong><span>{execution.expected || '—'}</span><span>{execution.actual || execution.error || '—'}</span><span>{execution.runtime_ms ? `${execution.runtime_ms.toFixed(1)} ms` : '—'}</span></div>) : <div className="empty-state">Reference execution was not requested or no execution results were returned.</div>}</div> }
function Constraints({ report }) { return <div className="constraint-list">{report.constraints.length ? report.constraints.map((constraint) => <div key={constraint.name}><b>{constraint.name}</b><span>{constraint.type}</span><small>{constraint.min ?? '—'} → {constraint.max ?? '—'} {constraint.length != null ? ` · length ${constraint.length}` : ''}</small></div>) : <div className="empty-state">No explicit constraints were supplied.</div>}</div> }

export default App
