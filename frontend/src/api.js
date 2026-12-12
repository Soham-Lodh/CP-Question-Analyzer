import { parseSseChunk } from './sse'

const API_BASE = import.meta.env.VITE_API_BASE || 'http://localhost:8000'

export async function previewTests(file, cellMode = 'raw', signal) {
  const body = new FormData()
  body.append('file', file)
  body.append('cell_mode', cellMode)
  const response = await fetch(`${API_BASE}/api/tests/preview`, { method: 'POST', body, signal })
  const data = await response.json()
  if (!response.ok) throw new Error(data.detail || 'Could not preview test cases')
  return data
}

export { parseSseChunk }

export async function streamReview(submission, file, onEvent, signal) {
  const body = new FormData()
  body.append('metadata', JSON.stringify(submission))
  body.append('file', file)
  const response = await fetch(`${API_BASE}/api/reviews/stream`, { method: 'POST', body, signal })
  if (!response.ok) {
    let message = `Review request failed (${response.status})`
    try { const data = await response.json(); message = data.detail?.message || data.detail || message } catch {}
    throw new Error(message)
  }
  if (!response.body) throw new Error('The browser did not expose a streaming response')
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let terminal = false
  const receive = (event, data) => {
    if (event === 'report' || event === 'error') terminal = true
    onEvent(event, data)
  }
  while (true) {
    const { value, done } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    buffer = parseSseChunk(buffer, receive)
  }
  buffer += decoder.decode()
  if (buffer.trim()) parseSseChunk(`${buffer}\n\n`, receive)
  if (!terminal && !signal?.aborted) throw new Error('Review stream closed before a report or error event')
}

export function downloadReport(report) {
  const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = `${report.review_id || 'review'}-report.json`
  anchor.click()
  URL.revokeObjectURL(url)
}

export { API_BASE }
