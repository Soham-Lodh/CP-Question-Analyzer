import { Fragment, useMemo, useState } from 'react'
import { downloadReport } from '../api'
import {
  ExecutionChart,
  MetricCard,
  ModuleStatusChart,
  RuntimeChart,
  SeverityChart,
} from './Charts'

const VERDICT_META = {
  CRITICAL_FAILURE: { tone: 'critical', summary: 'Critical issues detected that compromise problem validity or judging.' },
  REVISION_REQUIRED: { tone: 'revision', summary: 'Material flaws found; resolve findings before contest release.' },
  NEEDS_IMPROVEMENT: { tone: 'improve', summary: 'Core checks hold, but clarity or test-suite improvements are recommended.' },
  CHECKS_PASSED: { tone: 'passed', summary: 'All evaluated evidence aligns with the submitted problem specification.' },
  INSUFFICIENT_EVIDENCE: { tone: 'insufficient', summary: 'Not enough execution or specification evidence was supplied for a full verdict.' },
  REVIEW_INCOMPLETE: { tone: 'incomplete', summary: 'One or more audit modules did not finish; treat results as partial.' },
}

export function ReportPanel({
  report,
  activeTab,
  setActiveTab,
  status,
  error,
  problemTitle,
  onPrint,
  onRetry,
}) {
  if (!report) {
    return (
      <section className="report-panel empty-report" aria-label="Audit report status">
        <div className="empty-report-inner">
          <p className="eyebrow">04 · REPORT</p>
          <h2>{status === 'cancelled' ? 'Review cancelled' : 'Review failed to complete'}</h2>
          <p className="empty-report-copy">
            {status === 'cancelled'
              ? 'The live audit stream was cancelled before a final report was assembled. All entered problem data remains in browser memory.'
              : error || 'No report was produced due to an error during processing. Your inputs remain intact in browser memory.'}
          </p>
          {onRetry && (
            <button type="button" className="secondary-button" onClick={onRetry}>
              Return to submission review
            </button>
          )}
        </div>
      </section>
    )
  }

  const findings = report.findings || []
  const executions = report.executions || []
  const moduleStatuses = report.module_statuses || []
  const constraints = report.constraints || []
  const improvements = report.improvements || []
  const limitations = report.limitations || []
  const coverage = report.coverage || { supplied_cases: 0, duplicate_inputs: 0 }

  const verdictKey = String(report.verdict || 'REVIEW_INCOMPLETE').toUpperCase()
  const verdictMeta = VERDICT_META[verdictKey] || { tone: 'incomplete', summary: '' }
  const isPartial = report.completeness !== 'complete'

  const generatedAt = report.generated_at || report.created_at || null
  const confirmedFindingsCount = findings.filter((f) => f.evidence_status === 'confirmed').length
  const completedModulesCount = moduleStatuses.filter((m) => m.status === 'completed').length

  const tabs = [
    { id: 'overview', label: 'Overview' },
    { id: 'findings', label: `Findings (${findings.length})` },
    { id: 'tests', label: `Test Results (${executions.length})` },
    { id: 'constraints', label: `Constraints (${constraints.length})` },
    { id: 'improvements', label: 'Improvements & Limitations' },
  ]

  return (
    <section className="report-panel" aria-label="Audit report dashboard">
      <header className="report-header">
        <div className="report-title-block">
          <div className="report-meta-row">
            <span className="eyebrow">04 · ANALYTICAL AUDIT REPORT</span>
            {report.review_id && (
              <code className="review-id-pill">ID: {report.review_id}</code>
            )}
            {generatedAt && (
              <span className="generated-date">{String(generatedAt)}</span>
            )}
          </div>
          <h2>{problemTitle?.trim() || report.title || 'Untitled Problem Audit'}</h2>
          <div className="report-badges-row">
            <span className={`verdict-badge tone-${verdictMeta.tone}`}>
              {verdictKey.replaceAll('_', ' ')}
            </span>
            <span className={`completeness-badge ${isPartial ? 'partial' : 'complete'}`}>
              {isPartial ? `Partial (${report.completeness || 'incomplete'})` : 'Complete audit'}
            </span>
          </div>
        </div>

        <div className="report-actions no-print">
          <button
            type="button"
            className="secondary-button"
            onClick={() => downloadReport(report)}
          >
            Download JSON <span>↓</span>
          </button>
          <button
            type="button"
            className="primary-button"
            onClick={onPrint}
          >
            Print / Save PDF <span>⎙</span>
          </button>
        </div>
      </header>

      {isPartial && (
        <div className="partial-banner" role="status">
          <strong>Partial report notice:</strong> This review finished with completeness status{' '}
          <code>{report.completeness || 'incomplete'}</code>. Unfinished or skipped checks appear in
          Module Coverage and Limitations below rather than being treated as passed.
        </div>
      )}

      <nav className="report-tabs no-print" aria-label="Report sections">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            className={activeTab === tab.id ? 'active' : ''}
            onClick={() => setActiveTab(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </nav>

      <div className="report-screen-content no-print">
        {activeTab === 'overview' && (
          <OverviewSection
            report={report}
            verdictKey={verdictKey}
            verdictMeta={verdictMeta}
            findings={findings}
            executions={executions}
            moduleStatuses={moduleStatuses}
            coverage={coverage}
            limitations={limitations}
            confirmedFindingsCount={confirmedFindingsCount}
            completedModulesCount={completedModulesCount}
            onNavigateTab={setActiveTab}
          />
        )}

        {activeTab === 'findings' && <FindingsSection findings={findings} />}

        {activeTab === 'tests' && <TestsSection executions={executions} />}

        {activeTab === 'constraints' && <ConstraintsSection constraints={constraints} />}

        {activeTab === 'improvements' && (
          <ImprovementsSection improvements={improvements} limitations={limitations} />
        )}
      </div>

      {/* Complete print-only layout so browser Print / Save PDF exports every section regardless of active tab */}
      <div className="print-only-report" aria-hidden="true">
        <OverviewSection
          report={report}
          verdictKey={verdictKey}
          verdictMeta={verdictMeta}
          findings={findings}
          executions={executions}
          moduleStatuses={moduleStatuses}
          coverage={coverage}
          limitations={limitations}
          confirmedFindingsCount={confirmedFindingsCount}
          completedModulesCount={completedModulesCount}
        />

        <div className="print-section-block">
          <h3 className="print-section-heading">Findings ({findings.length})</h3>
          <FindingsSection findings={findings} printMode />
        </div>

        <div className="print-section-block">
          <h3 className="print-section-heading">Test Execution Results ({executions.length})</h3>
          <TestsSection executions={executions} printMode />
        </div>

        <div className="print-section-block">
          <h3 className="print-section-heading">Constraints ({constraints.length})</h3>
          <ConstraintsSection constraints={constraints} />
        </div>

        <div className="print-section-block">
          <h3 className="print-section-heading">Improvements & Limitations</h3>
          <ImprovementsSection improvements={improvements} limitations={limitations} />
        </div>
      </div>
    </section>
  )
}

function OverviewSection({
  report,
  verdictKey,
  verdictMeta,
  findings,
  executions,
  moduleStatuses,
  coverage,
  limitations,
  confirmedFindingsCount,
  completedModulesCount,
  onNavigateTab,
}) {
  const topFindings = findings
    .filter((f) => ['critical', 'high'].includes(String(f.severity || '').toLowerCase()))
    .slice(0, 3)

  return (
    <div className="overview-stack">
      <section className="exec-summary-card" aria-label="Executive summary">
        <div className="exec-summary-main">
          <span className="chart-eyebrow">EXECUTIVE SUMMARY</span>
          <p className="exec-summary-lead">
            {report.summary || verdictMeta.summary}
          </p>
          <div className="exec-summary-facts">
            <span>
              <strong>Verdict:</strong> {verdictKey.replaceAll('_', ' ')}
            </span>
            <span>
              <strong>Completeness:</strong> {report.completeness || 'unknown'}
            </span>
            <span>
              <strong>Supplied cases:</strong> {coverage.supplied_cases ?? 0}
            </span>
            <span>
              <strong>Total findings:</strong> {findings.length}
            </span>
            <span>
              <strong>Limitations noted:</strong> {limitations.length}
            </span>
          </div>
        </div>

        {(topFindings.length > 0 || limitations.length > 0) && (
          <div className="exec-observations">
            {topFindings.length > 0 && (
              <div className="obs-block">
                <span className="obs-label">Priority observations</span>
                <ul>
                  {topFindings.map((f) => (
                    <li key={f.id}>
                      <span className={`mini-sev ${f.severity}`}>{f.severity}</span>
                      <span>{f.title}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {limitations.length > 0 && (
              <div className="obs-block warn">
                <span className="obs-label">Key limitation</span>
                <p>{limitations[0]}</p>
              </div>
            )}
          </div>
        )}
      </section>

      <div className="kpi-grid" aria-label="Key audit metrics">
        <MetricCard
          label="Test cases supplied"
          value={coverage.supplied_cases ?? 0}
          hint="Rows accepted in matrix"
          accent="gold"
          icon="▤"
        />
        <MetricCard
          label="Total findings"
          value={findings.length}
          hint={confirmedFindingsCount > 0 ? `${confirmedFindingsCount} confirmed` : 'Across all components'}
          accent={findings.length > 0 ? 'warn' : 'good'}
          icon="⚑"
        />
        <MetricCard
          label="Confirmed findings"
          value={confirmedFindingsCount}
          hint="Backed by direct evidence"
          accent={confirmedFindingsCount > 0 ? 'danger' : 'default'}
          icon="◈"
        />
        <MetricCard
          label="Completed modules"
          value={`${completedModulesCount}/${moduleStatuses.length}`}
          hint="Successfully executed auditors"
          accent="blue"
          icon="⚙"
        />
        <MetricCard
          label="Execution results"
          value={executions.length}
          hint={executions.length ? 'Sandbox cases evaluated' : 'No executions run'}
          accent="default"
          icon="▶"
        />
        <MetricCard
          label="Duplicate inputs"
          value={coverage.duplicate_inputs ?? 0}
          hint={coverage.duplicate_inputs ? 'Duplicate stdin detected' : 'All inputs unique'}
          accent={coverage.duplicate_inputs ? 'warn' : 'good'}
          icon="⧉"
        />
      </div>

      <div className="charts-grid-2">
        <SeverityChart findings={findings} />
        <ExecutionChart executions={executions} />
      </div>

      <div className="charts-grid-2">
        <ModuleStatusChart moduleStatuses={moduleStatuses} />
        <RuntimeChart executions={executions} />
      </div>

      <div className="charts-grid-2">
        <section className="chart-card difficulty-card" aria-label="Difficulty analysis">
          <div className="chart-head">
            <div>
              <span className="chart-eyebrow">DIFFICULTY ANALYSIS</span>
              <h3>Estimated problem tier</h3>
            </div>
            <span className="heuristic-pill">Heuristic estimate</span>
          </div>

          <div className="difficulty-body">
            <strong className="difficulty-range">
              {report.difficulty?.range || 'Unavailable'}
            </strong>
            <p className="heuristic-disclaimer">
              Heuristic estimate derived from statement, algorithm, and constraint signals — not a calibrated contest rating.
            </p>
            {report.difficulty?.justification && (
              <p className="difficulty-justification">{report.difficulty.justification}</p>
            )}
            {(report.difficulty?.concept_tags || []).length > 0 && (
              <div className="tag-row">
                {report.difficulty.concept_tags.map((tag) => (
                  <span key={tag} className="concept-chip">{tag}</span>
                ))}
              </div>
            )}
          </div>
        </section>

        <section className="chart-card coverage-card" aria-label="Test coverage analysis">
          <div className="chart-head">
            <div>
              <span className="chart-eyebrow">TEST COVERAGE</span>
              <h3>Matrix composition</h3>
            </div>
            {onNavigateTab && executions.length > 0 && (
              <button
                type="button"
                className="chart-sort-btn"
                onClick={() => onNavigateTab('tests')}
              >
                Inspect cases →
              </button>
            )}
          </div>

          <div className="coverage-metrics">
            <div className="cov-box">
              <strong>{coverage.supplied_cases ?? 0}</strong>
              <span>Supplied cases</span>
            </div>
            <div className="cov-box">
              <strong className={coverage.duplicate_inputs ? 'tone-warn' : 'tone-good'}>
                {coverage.duplicate_inputs ?? 0}
              </strong>
              <span>Duplicate inputs</span>
            </div>
            <div className="cov-box">
              <strong>{coverage.categories?.length ?? 0}</strong>
              <span>Tagged categories</span>
            </div>
          </div>

          {coverage.categories?.length > 0 ? (
            <div className="coverage-categories">
              <span className="obs-label">Available categories</span>
              <div className="tag-row">
                {coverage.categories.map((cat) => (
                  <span key={cat} className="concept-chip">{cat}</span>
                ))}
              </div>
            </div>
          ) : (
            <p className="coverage-note">
              No category tags were supplied in the test matrix.
            </p>
          )}
        </section>
      </div>

      {report.related_problems?.length > 0 && (
        <section className="chart-card" aria-label="Similar problems">
          <div className="chart-head">
            <div>
              <span className="chart-eyebrow">CORPUS SIMILARITY</span>
              <h3>Related problems</h3>
            </div>
            <span className="chart-total-pill">{report.related_problems.length} matches</span>
          </div>
          <div className="related-list">
            {report.related_problems.map((item) => (
              <div key={item.id || item.url || item.title} className="related-item">
                <strong>{item.title || item.id || 'Matched problem'}</strong>
                {item.url && (
                  <a href={item.url} target="_blank" rel="noreferrer">{item.url} ↗</a>
                )}
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  )
}

function FindingsSection({ findings = [], printMode = false }) {
  const [query, setQuery] = useState('')
  const [severityFilter, setSeverityFilter] = useState('all')
  const [evidenceFilter, setEvidenceFilter] = useState('all')
  const [componentFilter, setComponentFilter] = useState('all')
  const [collapsed, setCollapsed] = useState({})

  const components = useMemo(
    () => Array.from(new Set(findings.map((f) => f.component).filter(Boolean))),
    [findings],
  )

  const filtered = useMemo(() => {
    if (printMode) return findings
    const q = query.trim().toLowerCase()
    return findings.filter((f) => {
      if (severityFilter !== 'all' && String(f.severity || '').toLowerCase() !== severityFilter) {
        return false
      }
      if (evidenceFilter !== 'all' && String(f.evidence_status || '').toLowerCase() !== evidenceFilter) {
        return false
      }
      if (componentFilter !== 'all' && f.component !== componentFilter) {
        return false
      }
      if (q) {
        const hay = `${f.title || ''} ${f.explanation || ''} ${f.recommendation || ''} ${f.component || ''}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [findings, query, severityFilter, evidenceFilter, componentFilter, printMode])

  if (findings.length === 0) {
    return (
      <div className="empty-state-box">
        <strong>No findings returned</strong>
        <p>Keep the improvements and limitations in mind during your final problem review pass.</p>
      </div>
    )
  }

  return (
    <div className="findings-workspace">
      {!printMode && (
        <div className="filter-toolbar" role="search" aria-label="Filter findings">
          <input
            type="search"
            className="filter-search"
            placeholder="Search findings by title, component, or explanation…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <select value={severityFilter} onChange={(e) => setSeverityFilter(e.target.value)} aria-label="Filter by severity">
            <option value="all">All severities</option>
            <option value="critical">Critical</option>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
            <option value="informational">Informational</option>
          </select>
          <select value={evidenceFilter} onChange={(e) => setEvidenceFilter(e.target.value)} aria-label="Filter by evidence status">
            <option value="all">All evidence statuses</option>
            <option value="confirmed">Confirmed</option>
            <option value="inferred">Inferred</option>
            <option value="disputed">Disputed</option>
            <option value="unverified">Unverified</option>
          </select>
          {components.length > 1 && (
            <select value={componentFilter} onChange={(e) => setComponentFilter(e.target.value)} aria-label="Filter by component">
              <option value="all">All components</option>
              {components.map((comp) => (
                <option key={comp} value={comp}>{comp}</option>
              ))}
            </select>
          )}
        </div>
      )}

      {filtered.length === 0 ? (
        <div className="empty-state-box">
          <strong>No matching findings</strong>
          <p>Adjust your search query or filters to view findings.</p>
        </div>
      ) : (
        <div className="finding-list">
          {filtered.map((finding) => {
            const sev = String(finding.severity || 'informational').toLowerCase()
            const evStatus = String(finding.evidence_status || 'unverified').toLowerCase()
            const isCollapsed = !printMode && Boolean(collapsed[finding.id])
            const refs = finding.evidence_refs || finding.evidence || []

            return (
              <article key={finding.id} className={`finding-card sev-${sev}`}>
                <div className="finding-card-head">
                  <div className="finding-badges">
                    <span className={`severity-pill ${sev}`}>{sev}</span>
                    <span className="component-pill">{finding.component || 'general'}</span>
                    <span className={`evidence-pill ${evStatus}`}>{evStatus}</span>
                  </div>
                  {!printMode && (
                    <button
                      type="button"
                      className="collapse-btn"
                      onClick={() => setCollapsed((c) => ({ ...c, [finding.id]: !c[finding.id] }))}
                    >
                      {isCollapsed ? 'Expand' : 'Collapse'}
                    </button>
                  )}
                </div>

                <h3>{finding.title}</h3>

                {!isCollapsed && (
                  <div className="finding-body">
                    <p className="finding-explanation">{finding.explanation}</p>

                    {Array.isArray(refs) && refs.length > 0 && (
                      <div className="evidence-refs">
                        <span>Evidence references</span>
                        <div className="ref-chips">
                          {refs.map((ref, idx) => (
                            <code key={idx}>
                              {typeof ref === 'string' ? ref : JSON.stringify(ref)}
                            </code>
                          ))}
                        </div>
                      </div>
                    )}

                    {finding.recommendation && (
                      <div className="recommendation-box">
                        <b>Recommended action</b>
                        <p>{finding.recommendation}</p>
                      </div>
                    )}
                  </div>
                )}
              </article>
            )
          })}
        </div>
      )}
    </div>
  )
}

function TestsSection({ executions = [], printMode = false }) {
  const [query, setQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')
  const [sortBy, setSortBy] = useState('order')
  const [expandedRow, setExpandedRow] = useState(null)

  const statuses = useMemo(
    () => Array.from(new Set(executions.map((e) => String(e.status || 'unknown').toLowerCase()))),
    [executions],
  )

  const rows = useMemo(() => {
    if (printMode) return executions
    const q = query.trim().toLowerCase()
    const filtered = executions.filter((e) => {
      const st = String(e.status || 'unknown').toLowerCase()
      if (statusFilter !== 'all' && st !== statusFilter) return false
      if (q) {
        const hay = `${e.test_id || ''} ${e.expected || ''} ${e.actual || ''} ${e.error || ''}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })

    if (sortBy === 'runtime_desc') {
      return [...filtered].sort((a, b) => (b.runtime_ms ?? -1) - (a.runtime_ms ?? -1))
    }
    if (sortBy === 'runtime_asc') {
      return [...filtered].sort((a, b) => (a.runtime_ms ?? Number.MAX_SAFE_INTEGER) - (b.runtime_ms ?? Number.MAX_SAFE_INTEGER))
    }
    if (sortBy === 'status') {
      return [...filtered].sort((a, b) => String(a.status).localeCompare(String(b.status)))
    }
    return filtered
  }, [executions, query, statusFilter, sortBy, printMode])

  if (executions.length === 0) {
    return (
      <div className="empty-state-box">
        <strong>No execution results</strong>
        <p>Reference execution was not requested or no execution results were returned.</p>
      </div>
    )
  }

  return (
    <div className="tests-workspace">
      {!printMode && (
        <div className="filter-toolbar" role="search" aria-label="Filter test results">
          <input
            type="search"
            className="filter-search"
            placeholder="Search by test ID, output, or error…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} aria-label="Filter by test status">
            <option value="all">All statuses ({executions.length})</option>
            {statuses.map((st) => (
              <option key={st} value={st}>{st.replaceAll('_', ' ')}</option>
            ))}
          </select>
          <select value={sortBy} onChange={(e) => setSortBy(e.target.value)} aria-label="Sort test results">
            <option value="order">Original order</option>
            <option value="runtime_desc">Runtime: slowest first</option>
            <option value="runtime_asc">Runtime: fastest first</option>
            <option value="status">Status (A–Z)</option>
          </select>
        </div>
      )}

      <div className="exec-table-wrap">
        <table className="exec-table">
          <thead>
            <tr>
              <th>Case ID</th>
              <th>Status</th>
              <th>Expected</th>
              <th>Actual / Error</th>
              <th>Runtime</th>
              {!printMode && <th aria-label="Details" />}
            </tr>
          </thead>
          <tbody>
            {rows.map((execution) => {
              const st = String(execution.status || 'unknown').toLowerCase()
              const isExpanded = printMode || expandedRow === execution.test_id
              const expectedStr = execution.expected != null && execution.expected !== '' ? String(execution.expected) : '—'
              const actualOrErr = execution.error
                ? `${execution.actual ? `${execution.actual}\n` : ''}${execution.error}`
                : execution.actual != null && execution.actual !== ''
                  ? String(execution.actual)
                  : '—'
              return (
                <Fragment key={execution.test_id}>
                  <tr
                    className={`exec-row ${isExpanded ? 'expanded' : ''}`}
                  >
                    <td><code>{execution.test_id}</code></td>
                    <td>
                      <span className={`exec-status-pill ${st}`}>
                        {st.replaceAll('_', ' ')}
                      </span>
                    </td>
                    <td className="mono-cell">
                      <span className="truncate-cell">{expectedStr}</span>
                    </td>
                    <td className="mono-cell">
                      <span className={`truncate-cell ${execution.error ? 'tone-bad' : ''}`}>
                        {actualOrErr}
                      </span>
                    </td>
                    <td className="runtime-cell">
                      {typeof execution.runtime_ms === 'number' ? `${execution.runtime_ms.toFixed(1)} ms` : '—'}
                    </td>
                    {!printMode && (
                      <td className="detail-action-cell">
                        <button
                          type="button"
                          className="expand-cell-btn"
                          onClick={() => setExpandedRow(isExpanded ? null : execution.test_id)}
                        >
                          {isExpanded ? 'Hide' : 'Inspect'}
                        </button>
                      </td>
                    )}
                  </tr>
                  {isExpanded && !printMode && (
                    <tr className="exec-detail-row">
                      <td colSpan={6}>
                        <div className="exec-detail-grid">
                          <div>
                            <span>Expected output</span>
                            <pre>{expectedStr}</pre>
                          </div>
                          <div>
                            <span>Actual output</span>
                            <pre>{execution.actual != null && execution.actual !== '' ? String(execution.actual) : '—'}</pre>
                          </div>
                          {execution.error && (
                            <div className="error-detail-col">
                              <span>Error / stderr</span>
                              <pre>{String(execution.error)}</pre>
                            </div>
                          )}
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function ConstraintsSection({ constraints = [] }) {
  if (constraints.length === 0) {
    return (
      <div className="empty-state-box">
        <strong>No explicit constraints supplied</strong>
        <p>Add variable bounds in Step 2 to enable constraint reconciliation.</p>
      </div>
    )
  }

  return (
    <div className="constraints-table-wrap">
      <table className="constraints-table">
        <thead>
          <tr>
            <th>Variable / Name</th>
            <th>Type</th>
            <th>Minimum</th>
            <th>Maximum</th>
            <th>Length</th>
            <th>Relations</th>
          </tr>
        </thead>
        <tbody>
          {constraints.map((c, idx) => (
            <tr key={`${c.name}-${idx}`}>
              <td><strong>{c.name}</strong></td>
              <td><span className="type-pill">{c.type || 'unspecified'}</span></td>
              <td className="mono-cell">{c.min ?? '—'}</td>
              <td className="mono-cell">{c.max ?? '—'}</td>
              <td className="mono-cell">{c.length != null ? c.length : '—'}</td>
              <td className="mono-cell">{c.relations?.length ? c.relations.join('; ') : '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function ImprovementsSection({ improvements = [], limitations = [] }) {
  return (
    <div className="improvements-split">
      <section className="imp-col" aria-label="Recommended improvements">
        <div className="imp-col-head">
          <span className="chart-eyebrow">ACTIONABLE REFINEMENTS</span>
          <h3>Improvements ({improvements.length})</h3>
        </div>
        {improvements.length === 0 ? (
          <div className="empty-state-box">
            <strong>No additional improvements listed</strong>
            <p>Review any findings in the Findings tab for targeted remediation.</p>
          </div>
        ) : (
          <div className="imp-list">
            {improvements.map((item, idx) => (
              <div className="imp-card" key={`${item}-${idx}`}>
                <span className="imp-marker" aria-hidden="true">✦</span>
                <p>{item}</p>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="imp-col" aria-label="Audit limitations">
        <div className="imp-col-head">
          <span className="chart-eyebrow">EVIDENCE BOUNDARIES</span>
          <h3>Limitations ({limitations.length})</h3>
        </div>
        {limitations.length === 0 ? (
          <div className="empty-state-box">
            <strong>No limitations reported</strong>
            <p>All configured audit stages completed without missing evidence flags.</p>
          </div>
        ) : (
          <div className="imp-list">
            {limitations.map((item, idx) => (
              <div className="imp-card limitation" key={`${item}-${idx}`}>
                <span className="imp-marker" aria-hidden="true">!</span>
                <p>{item}</p>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}
