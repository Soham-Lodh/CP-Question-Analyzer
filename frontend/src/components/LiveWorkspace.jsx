import { useEffect, useMemo, useState } from 'react'
import { downloadReport } from '../api'

export function LiveWorkspace({
  status,
  events,
  report,
  error,
  form,
  file,
  preview,
  onCancel,
  onPrint,
  onJumpToStep,
}) {
  const [wallSeconds, setWallSeconds] = useState(0)

  const isRunning = status === 'running' || status === 'submitting'

  useEffect(() => {
    if (!isRunning) return
    const startedAt = Date.now()
    setWallSeconds(0)
    const timer = setInterval(() => {
      setWallSeconds(Math.floor((Date.now() - startedAt) / 1000))
    }, 1000)
    return () => clearInterval(timer)
  }, [isRunning])

  const sseElapsedMs = useMemo(() => {
    for (let i = events.length - 1; i >= 0; i -= 1) {
      if (typeof events[i]?.data?.elapsed_ms === 'number') {
        return events[i].data.elapsed_ms
      }
    }
    return null
  }, [events])

  const elapsedSeconds = sseElapsedMs != null
    ? Math.round(sseElapsedMs / 1000)
    : isRunning
      ? wallSeconds
      : 0

  const moduleEvents = useMemo(() => {
    const byId = new Map()
    events
      .filter((e) => e.event === 'module_status' && e.data)
      .forEach((e) => {
        const key = e.data.module_id || e.data.label || `mod-${byId.size}`
        byId.set(key, e.data)
      })
    return Array.from(byId.values())
  }, [events])

  const activeModules = report?.module_statuses?.length ? report.module_statuses : moduleEvents
  const reportedCount = activeModules.length
  const completedCount = activeModules.filter((m) => m.status === 'completed').length

  const hasExplicitReconciliation = useMemo(
    () => events.some((e) => e.data?.stage === 'reconciliation'),
    [events],
  )

  const stages = useMemo(() => {
    const list = [
      { key: 'parsing', label: 'Parsing & validation' },
      { key: 'reference_execution', label: 'Reference execution' },
      { key: 'statement_extraction', label: 'Statement extraction' },
      { key: 'parallel_audits', label: 'Parallel audits' },
      { key: 'difficulty_similarity', label: 'Difficulty & similarity' },
    ]
    if (hasExplicitReconciliation) {
      list.push({ key: 'reconciliation', label: 'Reconciliation' })
      list.push({ key: 'report_assembly', label: 'Report assembly' })
    } else {
      list.push({ key: 'report_assembly', label: 'Reconciliation & report assembly' })
    }
    return list
  }, [hasExplicitReconciliation])

  const liveMessage = useMemo(() => {
    if (status === 'failed' && error) return error
    if (status === 'cancelled') return 'Review was cancelled by user. Submitted inputs remain in browser memory.'
    for (let i = events.length - 1; i >= 0; i -= 1) {
      if (events[i]?.data?.message) return events[i].data.message
    }
    return 'Awaiting submission to begin live audit stream.'
  }, [events, status, error])

  const readinessItems = [
    {
      label: 'Title & statement',
      ok: Boolean(form.title.trim()) && form.statement.trim().length >= 20,
      detail: form.title.trim() ? `${form.statement.trim().length} chars` : 'Missing title',
      step: 1,
    },
    {
      label: 'Test matrix',
      ok: Boolean(file && preview && preview.errors.length === 0 && preview.accepted_rows === preview.total_rows),
      detail: preview ? `${preview.accepted_rows}/${preview.total_rows} rows` : file ? file.name : 'No file',
      step: 4,
    },
    {
      label: 'Reference code',
      ok: Boolean(form.source.trim()),
      optional: form.review_mode !== 'complete',
      detail: form.source.trim() ? form.language : 'Optional in Quick mode',
      step: 3,
    },
    {
      label: 'External consent',
      ok: Boolean(form.consent_external_processing),
      detail: form.consent_external_processing ? 'Confirmed' : 'Pending',
      step: 5,
    },
  ]

  const isIdle = status === 'editing' && events.length === 0

  return (
    <aside className="review-panel" aria-label="Live review workspace">
      <div className="review-header">
        <div>
          <p className="eyebrow">LIVE WORKSPACE</p>
          <h2>{isIdle ? 'Audit readiness' : 'Processing signal'}</h2>
        </div>
        <span className={`status-badge ${status}`}>
          <i aria-hidden="true" />
          {status}
        </span>
      </div>

      {isIdle ? (
        <div className="readiness-panel">
          <p className="readiness-intro">
            Complete the guided workflow to start the live SSE audit stream. Mode:{' '}
            <strong>{form.review_mode}</strong>.
          </p>
          <ul className="readiness-list">
            {readinessItems.map((item) => (
              <li key={item.label} className={item.ok ? 'ready' : item.optional ? 'optional' : 'pending'}>
                <button type="button" onClick={() => onJumpToStep(item.step)}>
                  <span className="readiness-dot" aria-hidden="true">
                    {item.ok ? '✓' : item.optional ? '·' : '!'}
                  </span>
                  <span className="readiness-copy">
                    <strong>{item.label}</strong>
                    <small>{item.detail}</small>
                  </span>
                  <span className="readiness-jump">Step {item.step} →</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <>
          <div className="signal-summary">
            <div className="signal-tile">
              <strong>{elapsedSeconds}s</strong>
              <span>Elapsed</span>
            </div>
            <div className="signal-tile">
              <strong>
                {completedCount}
                <small>/{reportedCount || '—'}</small>
              </strong>
              <span>Completed modules</span>
            </div>
            <div className="signal-tile">
              <strong>{report?.findings?.length ?? '—'}</strong>
              <span>Findings</span>
            </div>
          </div>

          <div className="stage-timeline" aria-live="polite">
            {stages.map((item, idx) => (
              <StageRow
                key={item.key}
                index={idx + 1}
                label={item.label}
                stage={item.key}
                events={events}
                reviewStatus={status}
              />
            ))}
          </div>

          {activeModules.length > 0 && (
            <div className="live-modules">
              <div className="live-modules-head">
                <span>Reported modules</span>
                <small>{reportedCount} reported · {completedCount} completed</small>
              </div>
              <div className="live-module-chips">
                {activeModules.map((mod) => (
                  <span
                    key={mod.module_id || mod.label}
                    className={`live-mod-chip ${mod.status || 'unknown'}`}
                    title={mod.reason || mod.status}
                  >
                    <i aria-hidden="true" />
                    {mod.label || mod.module_id}
                  </span>
                ))}
              </div>
            </div>
          )}

          <div className={`live-note ${status === 'failed' ? 'error' : ''}`}>
            <span className={`pulse-dot ${isRunning ? 'active' : ''}`} aria-hidden="true" />
            <span>{liveMessage}</span>
          </div>

          {isRunning && (
            <button className="cancel-button" type="button" onClick={onCancel}>
              Cancel review
            </button>
          )}
        </>
      )}

      {report && (
        <div className="panel-export-actions">
          <button className="download-report" type="button" onClick={() => downloadReport(report)}>
            Download JSON report <span>↓</span>
          </button>
          <button className="print-report-btn" type="button" onClick={onPrint}>
            Print / Save PDF <span>⎙</span>
          </button>
        </div>
      )}
    </aside>
  )
}

function StageRow({ index, label, stage, events, reviewStatus }) {
  const stageEvents = events.filter((e) => e.data?.stage === stage)
  const started = stageEvents.some((e) => e.event === 'stage_started')
  const finished = stageEvents.some((e) => e.event === 'stage_completed')
  const latestProgress = [...stageEvents].reverse().find((e) => e.event === 'stage_progress' || e.event === 'stage_started')

  const progressUnits = latestProgress?.data?.completed != null && latestProgress?.data?.total != null
    ? `${latestProgress.data.completed}/${latestProgress.data.total}`
    : latestProgress?.data?.current != null && latestProgress?.data?.total != null
      ? `${latestProgress.data.current}/${latestProgress.data.total}`
      : null

  const progressText = latestProgress?.data?.message
  const isError = reviewStatus === 'failed' && started && !finished
  const stateClass = finished ? 'finished' : isError ? 'errored' : started ? 'started' : 'pending'

  return (
    <div className={`stage ${stateClass}`}>
      <span className="stage-marker" aria-hidden="true">
        {finished ? '✓' : isError ? '!' : started ? '●' : index}
      </span>
      <div className="stage-content">
        <div className="stage-title-row">
          <b>{label}</b>
          {progressUnits && <code className="stage-units">{progressUnits}</code>}
        </div>
        <small>
          {finished
            ? 'Complete'
            : isError
              ? 'Interrupted by error'
              : started
                ? progressText || 'In progress…'
                : 'Waiting'}
        </small>
      </div>
    </div>
  )
}
