import { useMemo, useState } from 'react'

export function MetricCard({ label, value, hint, accent = 'default', icon }) {
  return (
    <div className={`kpi-card kpi-${accent}`}>
      <div className="kpi-top">
        <span className="kpi-label">{label}</span>
        {icon && <span className="kpi-icon" aria-hidden="true">{icon}</span>}
      </div>
      <strong className="kpi-value">{value}</strong>
      {hint && <p className="kpi-hint">{hint}</p>}
    </div>
  )
}

const SEVERITY_META = [
  { key: 'critical', label: 'Critical', color: '#f87171' },
  { key: 'high', label: 'High', color: '#fb923c' },
  { key: 'medium', label: 'Medium', color: '#ffc300' },
  { key: 'low', label: 'Low', color: '#60a5fa' },
  { key: 'informational', label: 'Informational', color: '#788ca8' },
]

export function SeverityChart({ findings = [] }) {
  const [hovered, setHovered] = useState(null)

  const breakdown = useMemo(() => {
    const counts = new Map(SEVERITY_META.map((item) => [item.key, 0]))
    findings.forEach((finding) => {
      const sev = String(finding.severity || 'informational').toLowerCase()
      counts.set(sev, (counts.get(sev) || 0) + 1)
    })
    return SEVERITY_META.map((item) => ({
      ...item,
      count: counts.get(item.key) || 0,
    }))
  }, [findings])

  const total = findings.length
  const radius = 54
  const circumference = 2 * Math.PI * radius

  let accumulated = 0
  const segments = breakdown
    .filter((item) => item.count > 0)
    .map((item) => {
      const fraction = total > 0 ? item.count / total : 0
      const length = fraction * circumference
      const offset = circumference - accumulated
      accumulated += length
      return {
        ...item,
        fraction,
        length,
        offset,
      }
    })

  const activeItem = hovered ? breakdown.find((item) => item.key === hovered) : null

  return (
    <section className="chart-card" aria-label="Finding severity distribution">
      <div className="chart-head">
        <div>
          <span className="chart-eyebrow">FINDINGS DISTRIBUTION</span>
          <h3>Severity breakdown</h3>
        </div>
        <span className="chart-total-pill">{total} total</span>
      </div>

      {total === 0 ? (
        <div className="chart-empty">
          <strong>0 findings reported</strong>
          <p>No severity issues were raised in this audit report.</p>
        </div>
      ) : (
        <div className="donut-layout">
          <div className="donut-wrap">
            <svg viewBox="0 0 144 144" className="donut-svg" role="img" aria-label={`Donut chart of ${total} findings by severity`}>
              <circle
                cx="72"
                cy="72"
                r={radius}
                fill="none"
                stroke="rgba(255, 255, 255, 0.06)"
                strokeWidth="18"
              />
              <g transform="rotate(-90 72 72)">
                {segments.map((seg) => (
                  <circle
                    key={seg.key}
                    cx="72"
                    cy="72"
                    r={radius}
                    fill="none"
                    stroke={seg.color}
                    strokeWidth={hovered === seg.key ? '21' : '18'}
                    strokeDasharray={`${seg.length} ${circumference - seg.length}`}
                    strokeDashoffset={seg.offset}
                    className="donut-segment"
                    onMouseEnter={() => setHovered(seg.key)}
                    onMouseLeave={() => setHovered(null)}
                  />
                ))}
              </g>
            </svg>
            <div className="donut-center">
              <strong>{activeItem ? activeItem.count : total}</strong>
              <span>{activeItem ? activeItem.label : 'Findings'}</span>
            </div>
          </div>

          <ul className="chart-legend">
            {breakdown.map((item) => {
              const pct = total > 0 ? Math.round((item.count / total) * 100) : 0
              return (
                <li
                  key={item.key}
                  className={`legend-row ${hovered === item.key ? 'active' : ''}`}
                  onMouseEnter={() => setHovered(item.key)}
                  onMouseLeave={() => setHovered(null)}
                >
                  <span className="legend-dot" style={{ backgroundColor: item.color }} />
                  <span className="legend-name">{item.label}</span>
                  <strong className="legend-count">{item.count}</strong>
                  <span className="legend-pct">{pct}%</span>
                </li>
              )
            })}
          </ul>
        </div>
      )}
    </section>
  )
}

function classifyExecutionStatus(statusRaw) {
  const s = String(statusRaw || 'unknown').toLowerCase()
  if (s === 'passed' || s === 'accepted' || s === 'ok') return 'passed'
  if (s === 'skipped' || s === 'unavailable' || s === 'inconclusive' || s === 'not_run') return 'inconclusive'
  return 'failed'
}

const EXECUTION_COLORS = {
  passed: '#34d399',
  wrong_answer: '#f87171',
  time_limit_exceeded: '#ffc300',
  memory_limit_exceeded: '#fb923c',
  runtime_error: '#ef4444',
  compile_error: '#fca5a5',
  skipped: '#788ca8',
  unavailable: '#788ca8',
  inconclusive: '#a9b8cd',
}

export function ExecutionChart({ executions = [] }) {
  const [hovered, setHovered] = useState(null)

  const summary = useMemo(() => {
    const byStatus = new Map()
    let passed = 0
    let nonPassing = 0
    let inconclusive = 0

    executions.forEach((exec) => {
      const key = String(exec.status || 'unknown').toLowerCase()
      byStatus.set(key, (byStatus.get(key) || 0) + 1)
      const bucket = classifyExecutionStatus(key)
      if (bucket === 'passed') passed += 1
      else if (bucket === 'inconclusive') inconclusive += 1
      else nonPassing += 1
    })

    const rows = Array.from(byStatus.entries()).map(([status, count]) => ({
      status,
      label: status.replaceAll('_', ' '),
      count,
      color: EXECUTION_COLORS[status] || '#60a5fa',
      pct: executions.length > 0 ? Math.round((count / executions.length) * 100) : 0,
    }))

    return { rows, passed, nonPassing, inconclusive, total: executions.length }
  }, [executions])

  return (
    <section className="chart-card" aria-label="Reference execution outcomes">
      <div className="chart-head">
        <div>
          <span className="chart-eyebrow">SANDBOX EXECUTION</span>
          <h3>Execution outcomes</h3>
        </div>
        <span className="chart-total-pill">{summary.total} cases</span>
      </div>

      {summary.total === 0 ? (
        <div className="chart-empty">
          <strong>No execution data returned</strong>
          <p>Reference execution was either not requested (e.g. no reference code) or unavailable for this run.</p>
        </div>
      ) : (
        <div className="exec-chart-body">
          <div className="exec-summary-strip">
            <div className="exec-stat">
              <strong className="tone-good">{summary.passed}</strong>
              <span>Passed</span>
            </div>
            <div className="exec-stat">
              <strong className="tone-bad">{summary.nonPassing}</strong>
              <span>Non-passing</span>
            </div>
            <div className="exec-stat">
              <strong className="tone-muted">{summary.inconclusive}</strong>
              <span>Inconclusive / skipped</span>
            </div>
          </div>

          <div className="stacked-bar" role="img" aria-label="Stacked bar of execution outcomes">
            {summary.rows.map((row) => (
              <div
                key={row.status}
                className={`stacked-segment ${hovered === row.status ? 'active' : ''}`}
                style={{
                  width: `${(row.count / summary.total) * 100}%`,
                  backgroundColor: row.color,
                }}
                title={`${row.label}: ${row.count} (${row.pct}%)`}
                onMouseEnter={() => setHovered(row.status)}
                onMouseLeave={() => setHovered(null)}
              />
            ))}
          </div>

          <ul className="chart-legend compact">
            {summary.rows.map((row) => (
              <li
                key={row.status}
                className={`legend-row ${hovered === row.status ? 'active' : ''}`}
                onMouseEnter={() => setHovered(row.status)}
                onMouseLeave={() => setHovered(null)}
              >
                <span className="legend-dot" style={{ backgroundColor: row.color }} />
                <span className="legend-name">{row.label}</span>
                <strong className="legend-count">{row.count}</strong>
                <span className="legend-pct">{row.pct}%</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}

export function ModuleStatusChart({ moduleStatuses = [] }) {
  const stats = useMemo(() => {
    const total = moduleStatuses.length
    const completed = moduleStatuses.filter((m) => m.status === 'completed').length
    const failed = moduleStatuses.filter((m) => ['failed', 'error', 'timeout'].includes(m.status)).length
    const skipped = moduleStatuses.filter((m) => m.status === 'skipped').length
    return { total, completed, failed, skipped }
  }, [moduleStatuses])

  return (
    <section className="chart-card" aria-label="Audit module statuses">
      <div className="chart-head">
        <div>
          <span className="chart-eyebrow">AUDIT PIPELINE</span>
          <h3>Module coverage & health</h3>
        </div>
        <span className="chart-total-pill">
          {stats.completed} / {stats.total} completed
        </span>
      </div>

      {stats.total === 0 ? (
        <div className="chart-empty">
          <strong>No module status data</strong>
          <p>The report did not return individual module status entries.</p>
        </div>
      ) : (
        <>
          <div className="module-progress-track" aria-hidden="true">
            {stats.completed > 0 && (
              <div
                className="module-seg completed"
                style={{ width: `${(stats.completed / stats.total) * 100}%` }}
              />
            )}
            {stats.failed > 0 && (
              <div
                className="module-seg failed"
                style={{ width: `${(stats.failed / stats.total) * 100}%` }}
              />
            )}
            {stats.skipped > 0 && (
              <div
                className="module-seg skipped"
                style={{ width: `${(stats.skipped / stats.total) * 100}%` }}
              />
            )}
          </div>

          <div className="module-grid">
            {moduleStatuses.map((mod) => {
              const findingsCount = mod.findings_count ?? mod.finding_count
              return (
                <div key={mod.module_id || mod.label} className={`module-tile status-${mod.status || 'unknown'}`}>
                  <div className="module-tile-top">
                    <strong className="module-title">{mod.label || mod.module_id}</strong>
                    <span className={`module-badge ${mod.status || 'unknown'}`}>
                      {String(mod.status || 'unknown').replaceAll('_', ' ')}
                    </span>
                  </div>
                  <div className="module-tile-meta">
                    {findingsCount != null && (
                      <span className="module-findings-count">
                        {findingsCount} {findingsCount === 1 ? 'finding' : 'findings'}
                      </span>
                    )}
                    {mod.reason && <p className="module-reason">{mod.reason}</p>}
                  </div>
                </div>
              )
            })}
          </div>
        </>
      )}
    </section>
  )
}

export function RuntimeChart({ executions = [] }) {
  const [sortDesc, setSortDesc] = useState(true)

  const runtimeRows = useMemo(() => {
    const valid = executions.filter((e) => typeof e.runtime_ms === 'number' && !Number.isNaN(e.runtime_ms))
    const sorted = [...valid].sort((a, b) => (sortDesc ? b.runtime_ms - a.runtime_ms : a.runtime_ms - b.runtime_ms))
    return sorted
  }, [executions, sortDesc])

  const memoryInfo = useMemo(() => {
    const mbRows = executions.filter((e) => typeof e.memory_mb === 'number' && !Number.isNaN(e.memory_mb))
    if (mbRows.length > 0) return { unit: 'MB', field: 'memory_mb', rows: mbRows }
    const kbRows = executions.filter((e) => typeof e.memory_kb === 'number' && !Number.isNaN(e.memory_kb))
    if (kbRows.length > 0) return { unit: 'KB', field: 'memory_kb', rows: kbRows }
    return null
  }, [executions])

  const maxRuntime = useMemo(() => {
    if (runtimeRows.length === 0) return 1
    return Math.max(...runtimeRows.map((r) => r.runtime_ms), 0.1)
  }, [runtimeRows])

  const maxMemory = useMemo(() => {
    if (!memoryInfo || memoryInfo.rows.length === 0) return 1
    return Math.max(...memoryInfo.rows.map((r) => r[memoryInfo.field]), 1)
  }, [memoryInfo])

  return (
    <section className="chart-card" aria-label="Runtime and resource analysis">
      <div className="chart-head">
        <div>
          <span className="chart-eyebrow">RESOURCE TELEMETRY</span>
          <h3>Runtime per test case</h3>
        </div>
        {runtimeRows.length > 1 && (
          <button
            type="button"
            className="chart-sort-btn"
            onClick={() => setSortDesc((v) => !v)}
          >
            {sortDesc ? 'Slowest first ↓' : 'Fastest first ↑'}
          </button>
        )}
      </div>

      {runtimeRows.length === 0 ? (
        <div className="chart-empty">
          <strong>No runtime measurements available</strong>
          <p>Execution timings are plotted only when numeric runtime metrics are returned.</p>
        </div>
      ) : (
        <div className="hbar-list">
          {runtimeRows.slice(0, 12).map((row) => {
            const widthPct = Math.max(4, Math.round((row.runtime_ms / maxRuntime) * 100))
            const isPass = classifyExecutionStatus(row.status) === 'passed'
            return (
              <div className="hbar-row" key={row.test_id}>
                <code className="hbar-id" title={row.test_id}>{row.test_id}</code>
                <div className="hbar-track">
                  <div
                    className={`hbar-fill ${isPass ? 'pass' : 'warn'}`}
                    style={{ width: `${widthPct}%` }}
                  />
                </div>
                <span className="hbar-val">{row.runtime_ms.toFixed(1)} ms</span>
              </div>
            )
          })}
          {runtimeRows.length > 12 && (
            <p className="chart-footnote">
              Showing top 12 of {runtimeRows.length} timed executions. View all in Test Results.
            </p>
          )}
        </div>
      )}

      {memoryInfo && (
        <div className="memory-subchart">
          <div className="subchart-title">
            <span>Memory usage ({memoryInfo.unit})</span>
            <small>{memoryInfo.rows.length} measured</small>
          </div>
          <div className="hbar-list">
            {memoryInfo.rows.slice(0, 8).map((row) => {
              const val = row[memoryInfo.field]
              const widthPct = Math.max(4, Math.round((val / maxMemory) * 100))
              return (
                <div className="hbar-row" key={`mem-${row.test_id}`}>
                  <code className="hbar-id">{row.test_id}</code>
                  <div className="hbar-track">
                    <div className="hbar-fill memory" style={{ width: `${widthPct}%` }} />
                  </div>
                  <span className="hbar-val">{val.toFixed(1)} {memoryInfo.unit}</span>
                </div>
              )
            })}
          </div>
        </div>
      )}
    </section>
  )
}
