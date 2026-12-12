import test from 'node:test'
import assert from 'node:assert/strict'
import { parseSseChunk } from '../src/sse.js'

test('SSE parser handles CRLF, split frames, and multiline data', () => {
  const seen = []
  let rest = parseSseChunk('event: progress\r\ndata: {"a":1}\r\n\r\nevent: report\r\ndata: {"b":', (event, data) => seen.push([event, data]))
  assert.equal(seen.length, 1)
  rest = parseSseChunk(rest + '2}\r\n\r\n', (event, data) => seen.push([event, data]))
  assert.deepEqual(seen, [['progress', { a: 1 }], ['report', { b: 2 }]])
})

test('SSE parser reports malformed JSON without throwing', () => {
  const seen = []
  parseSseChunk('event: progress\ndata: {bad}\n\n', (event, data) => seen.push([event, data]))
  assert.equal(seen[0][0], 'error')
})
