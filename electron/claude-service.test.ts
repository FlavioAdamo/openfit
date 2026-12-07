import { EventEmitter } from 'node:events'
import { createRequire } from 'node:module'
import { PassThrough } from 'node:stream'
import { describe, expect, it, vi } from 'vitest'

const require = createRequire(import.meta.url)
const { createClaudeService, resolveClaudeBinary, __test } = require('./claude-service.cjs') as {
  createClaudeService: (options?: Record<string, unknown>) => any
  resolveClaudeBinary: (options?: Record<string, unknown>) => string | null
  __test: { buildPrompt: (v: any) => string; parseStreamLine: (l: string) => any; trimHistory: (h: any[]) => void }
}

function fakeChild(lines: string[], { exitAfter = true } = {}) {
  const child: any = new EventEmitter()
  child.stdout = new PassThrough()
  child.stderr = new PassThrough()
  child.stdin = new PassThrough()
  child.kill = vi.fn(() => { setImmediate(() => child.emit('close', null)) })
  child.stdinText = ''
  child.stdin.on('data', (chunk: Buffer) => { child.stdinText += chunk.toString() })
  child.stdin.on('finish', () => {
    setImmediate(() => {
      for (const line of lines) child.stdout.write(line + '\n')
      if (exitAfter) setImmediate(() => child.emit('close', 0))
    })
  })
  return child
}

const delta = (text: string) => JSON.stringify({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } } })
const result = (text: string, isError = false) => JSON.stringify({ type: 'result', is_error: isError, result: text })

describe('parseStreamLine', () => {
  it('reads text deltas and results and ignores everything else', () => {
    expect(__test.parseStreamLine(delta('Hi'))).toEqual({ kind: 'delta', text: 'Hi' })
    expect(__test.parseStreamLine(result('Done'))).toEqual({ kind: 'result', isError: false, text: 'Done' })
    expect(__test.parseStreamLine('{"type":"system","subtype":"init"}')).toBeNull()
    expect(__test.parseStreamLine('not json')).toBeNull()
  })
})

describe('buildPrompt', () => {
  it('wraps the context as data and replays earlier turns', () => {
    const prompt = __test.buildPrompt({ context: '{"a":1}', history: [{ user: 'q1', assistant: 'a1' }], text: 'q2' })
    expect(prompt).toContain('<OPENFIT_HEALTH_CONTEXT>\n{"a":1}\n</OPENFIT_HEALTH_CONTEXT>')
    expect(prompt).toContain('User: q1\nAssistant: a1')
    expect(prompt.endsWith('Current user message:\nq2')).toBe(true)
  })

  it('drops the oldest turns when history grows too large', () => {
    const history = [{ user: 'x'.repeat(70_000), assistant: 'y' }, { user: 'u2', assistant: 'a2' }, { user: 'u3', assistant: 'a3' }]
    __test.trimHistory(history)
    expect(history.map((turn) => turn.user)).toEqual(['u2', 'u3'])
  })
})

describe('resolveClaudeBinary', () => {
  it('finds claude in a Finder-style install location when PATH is short', () => {
    const files = new Set(['/home/me/.local/bin/claude'])
    const fsImpl = {
      constants: { X_OK: 1 },
      statSync: (p: string) => { if (!files.has(p)) throw new Error('ENOENT'); return { isFile: () => true } },
      accessSync: () => undefined,
      readdirSync: () => { throw new Error('ENOENT') },
    }
    expect(resolveClaudeBinary({ env: { PATH: '/usr/bin' }, fs: fsImpl, homedir: '/home/me' })).toBe('/home/me/.local/bin/claude')
    expect(resolveClaudeBinary({ env: { PATH: '' }, fs: { ...fsImpl, statSync: () => { throw new Error('x') } }, homedir: '/home/me' })).toBeNull()
  })
})

describe('ClaudeService', () => {
  const base = { resolveBinary: () => '/bin/claude', cwd: '/tmp' }

  it('streams deltas, runs with tools and MCP disabled, and keeps history in memory', async () => {
    const spawn = vi.fn((_bin: string, _args: string[], _opts: unknown) => fakeChild([delta('Hel'), delta('lo'), result('Hello')]))
    const service = createClaudeService({ ...base, spawn })
    const seen: string[] = []
    const out = await service.startTurn({ text: 'hi', healthContext: '{}', onDelta: (d: string) => seen.push(d) })
    expect(out.text).toBe('Hello')
    expect(seen).toEqual(['Hel', 'lo'])
    const args = spawn.mock.calls[0][1]
    expect(args).toEqual(expect.arrayContaining(['-p', '--strict-mcp-config', '--no-session-persistence']))
    expect(args[args.indexOf('--tools') + 1]).toBe('')

    const second = vi.fn(() => fakeChild([result('Again')]))
    const next = createClaudeService({ ...base, spawn: second })
    await next.startTurn({ text: 'one', healthContext: '{}' })
    const child = fakeChild([result('Two')])
    second.mockReturnValueOnce(child)
    await next.startTurn({ text: 'two', healthContext: '{}' })
    expect(child.stdinText).toContain('User: one\nAssistant: Again')
  })

  it('reports Claude errors and a missing binary', async () => {
    const failing = createClaudeService({ ...base, spawn: () => fakeChild([result('Invalid API key · Please run /login', true)]) })
    await expect(failing.startTurn({ text: 'hi', healthContext: '{}' })).rejects.toThrow(/run \/login/)
    const missing = createClaudeService({ resolveBinary: () => null })
    await expect(missing.startTurn({ text: 'hi', healthContext: '{}' })).rejects.toMatchObject({ code: 'CLAUDE_NOT_FOUND' })
    expect(missing.getStatus().available).toBe(false)
  })

  it('cancels a running turn with an AbortError', async () => {
    const service = createClaudeService({ ...base, spawn: () => fakeChild([], { exitAfter: false }) })
    const turn = service.startTurn({ text: 'hi', healthContext: '{}' })
    await new Promise((r) => setImmediate(r))
    await service.cancelTurn()
    await expect(turn).rejects.toMatchObject({ name: 'AbortError', code: 'CLAUDE_TURN_CANCELLED' })
  })

  it('rejects empty messages and oversized context', async () => {
    const service = createClaudeService({ ...base, maxHealthContextChars: 10, spawn: () => fakeChild([result('x')]) })
    await expect(service.startTurn({ text: ' ', healthContext: '{}' })).rejects.toMatchObject({ code: 'CLAUDE_INVALID_TURN' })
    await expect(service.startTurn({ text: 'hi', healthContext: 'x'.repeat(11) })).rejects.toMatchObject({ code: 'CLAUDE_HEALTH_CONTEXT_TOO_LARGE' })
  })
})
