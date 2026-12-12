const API_BASE = import.meta.env.VITE_API_BASE || 'http://localhost:8000'

export async function previewTests(file) {
  const body = new FormData()
  body.append('file', file)
  const response = await fetch(`${API_BASE}/api/tests/preview`, { method: 'POST', body })
  const data = await response.json()
  if (!response.ok) throw new Error(data.detail || 'Could not preview test cases')
  return data
}

function parseSseChunk(buffer, onEvent) {
  const blocks = buffer.split(/\r?\n\r?\n/)
  const rest = blocks.pop() || ''
  for (const block of blocks) {
    let event = 'message'
    let data = ''
    for (const line of block.split(/\r?\n/)) {
      if (line.startsWith('event:')) event = line.slice(6).trim()
      if (line.startsWith('data:')) data += line.slice(5).trim()
    }
    if (data) {
      try { onEvent(event, JSON.parse(data)) } catch { onEvent('error', { message: 'Received malformed progress data' }) }
    }
  }
  return rest
}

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
  while (true) {
    const { value, done } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    buffer = parseSseChunk(buffer, onEvent)
  }
  buffer += decoder.decode()
  if (buffer.trim()) parseSseChunk(`${buffer}\n\n`, onEvent)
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
