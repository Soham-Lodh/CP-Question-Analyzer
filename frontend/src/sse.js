export function parseSseChunk(buffer, onEvent) {
  const blocks = buffer.split(/\r?\n\r?\n/)
  const rest = blocks.pop() || ''
  for (const block of blocks) {
    let event = 'message'
    const dataLines = []
    for (const line of block.split(/\r?\n/)) {
      if (line.startsWith('event:')) event = line.slice(6).trim()
      if (line.startsWith('data:')) dataLines.push(line.slice(5).replace(/^ /, ''))
    }
    const data = dataLines.join('\n')
    if (data) {
      try { onEvent(event, JSON.parse(data)) } catch { onEvent('error', { message: 'Received malformed progress data' }) }
    }
  }
  return rest
}
