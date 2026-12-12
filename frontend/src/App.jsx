import { useEffect, useRef, useState } from 'react'
import { previewTests, streamReview } from './api'
import { LiveWorkspace } from './components/LiveWorkspace'
import { ReportPanel } from './components/ReportPanel'
import { SubmissionStepper } from './components/SubmissionStepper'

const initial = {
  title: '',
  statement: '',
  review_mode: 'quick',
  intended_algorithm: '',
  language: 'python',
  style: 'standard_io',
  source: '',
  entrypoint: '',
  parametersText: '',
  return_type: '',
  input_format: '',
  output_format: '',
  test_case_mode: 'raw',
  time_limit_ms: '',
  memory_limit_mb: '',
  expected_time_complexity: '',
  expected_space_complexity: '',
  target_platform: '',
  target_difficulty: '',
  editorial: '',
  sample_explanations: '',
  comparison_policy: 'tokens',
  consent_external_processing: false,
}

function buildSubmission(form) {
  const constraints = form.constraintsText
    ? form.constraintsText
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
            relations: [expression],
          }
        })
    : []

  const parameters = (form.parametersText || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)
    .map((item) => {
      const [name, type = 'string'] = item.split(':')
      return { name: name.trim(), type: type.trim() }
    })

  return {
    title: form.title,
    statement: form.statement,
    input_format: form.input_format,
    output_format: form.output_format,
    review_mode: form.review_mode,
    test_case_mode: form.test_case_mode,
    intended_algorithm: form.intended_algorithm || null,
    reference_solution: form.source.trim()
      ? {
          language: form.language,
          style: form.style,
          source: form.source,
          entrypoint: form.style === 'function' ? form.entrypoint : null,
          parameters: form.style === 'function' ? parameters : [],
          return_type: form.style === 'function' ? (form.return_type || null) : null,
        }
      : null,
    constraints,
    time_limit_ms: Number(form.time_limit_ms) || null,
    memory_limit_mb: Number(form.memory_limit_mb) || null,
    expected_time_complexity: form.expected_time_complexity || null,
    expected_space_complexity: form.expected_space_complexity || null,
    target_platform: form.target_platform || null,
    target_difficulty: form.target_difficulty || null,
    editorial: form.editorial || null,
    sample_explanations: form.sample_explanations || null,
    comparison_policy: form.comparison_policy,
    consent_external_processing: form.consent_external_processing,
  }
}

function App() {
  const [form, setForm] = useState(initial)
  const [step, setStep] = useState(1)
  const [file, setFile] = useState(null)
  const [preview, setPreview] = useState(null)
  const [previewError, setPreviewError] = useState('')
  const [isPreviewing, setIsPreviewing] = useState(false)
  const [events, setEvents] = useState([])
  const [report, setReport] = useState(null)
  const [status, setStatus] = useState('editing')
  const [activeTab, setActiveTab] = useState('overview')
  const [error, setError] = useState('')
  const controller = useRef(null)
  const previewController = useRef(null)
  const previewToken = useRef(0)
  const reportRef = useRef(null)

  useEffect(() => () => {
    controller.current?.abort()
    previewController.current?.abort()
  }, [])

  const set = (key, value) => setForm((current) => ({ ...current, [key]: value }))

  async function handlePreview(nextFile, mode = form.test_case_mode) {
    const token = ++previewToken.current
    previewController.current?.abort()
    setFile(nextFile)
    setPreview(null)
    setPreviewError('')
    if (!nextFile) {
      setIsPreviewing(false)
      return
    }
    setIsPreviewing(true)
    previewController.current = new AbortController()
    try {
      const nextPreview = await previewTests(nextFile, mode, previewController.current.signal)
      if (token === previewToken.current) {
        setPreview(nextPreview)
        setIsPreviewing(false)
      }
    } catch (e) {
      if (e.name !== 'AbortError' && token === previewToken.current) {
        setPreviewError(e.message)
        setIsPreviewing(false)
      }
    }
  }

  function removeFile() {
    previewToken.current += 1
    previewController.current?.abort()
    setFile(null)
    setPreview(null)
    setPreviewError('')
    setIsPreviewing(false)
  }

  async function handleSubmit(event) {
    event.preventDefault()
    setError('')
    if (!file) return setError('Upload a CSV or XLSX test file before starting the review.')
    if (!form.title.trim() || form.statement.trim().length < 20) {
      return setError('Add a title and a statement of at least 20 characters.')
    }
    if (form.review_mode === 'complete') {
      if (
        !form.input_format.trim()
        || !form.output_format.trim()
        || !form.source.trim()
        || !form.constraintsText?.trim()
        || !form.time_limit_ms
        || !form.memory_limit_mb
        || !form.editorial.trim()
      ) {
        return setError('Complete review requires input/output formats, reference code, constraints, limits and an editorial.')
      }
    }
    if (!preview || preview.errors.length || preview.accepted_rows !== preview.total_rows) {
      return setError('Preview the current file and fix every test-row error before starting.')
    }
    if (!form.consent_external_processing) {
      return setError('Confirm external provider processing before starting.')
    }

    controller.current?.abort()
    controller.current = new AbortController()
    setReport(null)
    setEvents([])
    setStatus('submitting')
    setActiveTab('overview')

    try {
      const submittedFile = file
      const submittedReview = buildSubmission(form)
      await streamReview(
        submittedReview,
        submittedFile,
        (eventName, data) => {
          setEvents((current) => [...current, { event: eventName, data }])
          if (eventName === 'report') {
            setReport(data.report)
            setStatus(data.report?.completeness === 'complete' ? 'completed' : 'partial')
          } else if (eventName === 'error') {
            setError(data.message)
            setStatus('failed')
          } else if (eventName !== 'done') {
            setStatus('running')
          }
        },
        controller.current.signal,
      )
    } catch (e) {
      if (e.name !== 'AbortError') {
        setError(e.message)
        setStatus('failed')
      }
    }
  }

  useEffect(() => {
    if (report && reportRef.current) {
      reportRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
  }, [report])

  function cancel() {
    setStatus('cancelling')
    controller.current?.abort()
    setStatus('cancelled')
  }

  function handlePrint() {
    window.print()
  }

  const workflowStage = report
    ? 'report'
    : ['running', 'submitting'].includes(status)
      ? 'audit'
      : 'submit'

  return (
    <div className="app-shell">
      <header className="topbar no-print">
        <div className="brand">
          <img
            src="/pulsecheck-mark.png"
            alt="Pulsecheck logo"
            className="brand-logo"
            width="36"
            height="36"
          />
          <div className="brand-text">
            <strong>pulsecheck</strong>
            <span>Competitive Programming Problem Auditor</span>
          </div>
        </div>
        <div className="top-actions">
          <span className="privacy-pill">
            <i aria-hidden="true" />
            Ephemeral by default
          </span>
          <a href="https://onlinecompiler.io/docs" target="_blank" rel="noreferrer">
            Provider docs ↗
          </a>
        </div>
      </header>

      <main className="workspace">
        <section className="hero no-print">
          <div className="hero-content">
            <p className="eyebrow">PRE-PUBLISH QUALITY CONTROL</p>
            <h1>
              Find the cracks{' '}
              <span>before contestants do.</span>
            </h1>
            <p className="hero-copy">
              Submit your problem brief, reference solution, and test matrix to audit statement clarity, constraint alignment, sandbox execution, and editorial soundness in one unified workspace.
            </p>
          </div>

          <div className="hero-pipeline" aria-label="Audit workflow overview">
            <div className={`pipeline-step ${workflowStage === 'submit' ? 'active' : 'done'}`}>
              <span className="pipe-num">01</span>
              <div>
                <strong>Submit</strong>
                <small>Brief, code &amp; matrix</small>
              </div>
            </div>
            <span className="pipe-arrow" aria-hidden="true">→</span>
            <div className={`pipeline-step ${workflowStage === 'audit' ? 'active' : workflowStage === 'report' ? 'done' : ''}`}>
              <span className="pipe-num">02</span>
              <div>
                <strong>Audit</strong>
                <small>Live SSE verification</small>
              </div>
            </div>
            <span className="pipe-arrow" aria-hidden="true">→</span>
            <div className={`pipeline-step ${workflowStage === 'report' ? 'active' : ''}`}>
              <span className="pipe-num">03</span>
              <div>
                <strong>Report</strong>
                <small>Evidence dashboard</small>
              </div>
            </div>
          </div>
        </section>

        <div className="layout-grid no-print">
          <SubmissionStepper
            form={form}
            set={set}
            file={file}
            preview={preview}
            previewError={previewError}
            isPreviewing={isPreviewing}
            handlePreview={handlePreview}
            removeFile={removeFile}
            status={status}
            error={error}
            onSubmit={handleSubmit}
            step={step}
            setStep={setStep}
          />

          <LiveWorkspace
            status={status}
            events={events}
            report={report}
            error={error}
            form={form}
            file={file}
            preview={preview}
            onCancel={cancel}
            onPrint={handlePrint}
            onJumpToStep={setStep}
          />
        </div>

        {(report || status === 'failed' || status === 'cancelled') && (
          <div ref={reportRef} className="report-anchor">
            <ReportPanel
              report={report}
              activeTab={activeTab}
              setActiveTab={setActiveTab}
              status={status}
              error={error}
              problemTitle={form.title}
              onPrint={handlePrint}
              onRetry={() => setStep(5)}
            />
          </div>
        )}
      </main>

      <footer className="site-footer no-print">
        <div className="footer-brand">
          <img src="/pulsecheck-mark.png" alt="" width="18" height="18" aria-hidden="true" />
          <span>Pulsecheck · Problem Auditor</span>
        </div>
        <span>Built for competitive programming problem setters</span>
        <span>Ephemeral session · Browser state only</span>
      </footer>
    </div>
  )
}

export default App
