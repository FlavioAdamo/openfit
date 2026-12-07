'use strict'

// Health assistant bridge for the Claude Code CLI (`claude -p`).
// Each turn runs one print-mode process with every tool and MCP server disabled.
// The conversation lives in memory and is replayed on each turn, so health data
// is never written to Claude Code's session history on disk.

const { spawn } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { HEALTH_ASSISTANT_DEVELOPER_INSTRUCTIONS } = require('./codex-service.cjs')

const DEFAULT_TURN_TIMEOUT_MS = 10 * 60_000
const DEFAULT_MAX_HEALTH_CONTEXT_CHARS = 500_000
const MAX_HISTORY_CHARS = 60_000

class ClaudeServiceError extends Error {
  constructor(message, code) {
    super(message)
    this.name = 'ClaudeServiceError'
    this.code = code
  }
}

function abortError(message = 'The Claude turn was cancelled.') {
  const error = new Error(message)
  error.name = 'AbortError'
  error.code = 'CLAUDE_TURN_CANCELLED'
  return error
}

function sanitizeMessage(value, fallback = 'Claude Code returned an error.') {
  const text = String(value ?? '')
    .replace(/\u001b\[[0-9;]*m/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 600)
  return text || fallback
}

function isExecutableFile(candidate, fsImpl = fs) {
  try {
    if (!fsImpl.statSync(candidate).isFile()) return false
    fsImpl.accessSync(candidate, fsImpl.constants.X_OK)
    return true
  } catch {
    return false
  }
}

function resolveClaudeBinary(options = {}) {
  const env = options.env || process.env
  const fsImpl = options.fs || fs
  const home = options.homedir || os.homedir()
  const candidates = []
  const add = (candidate) => { if (candidate && !candidates.includes(candidate)) candidates.push(candidate) }

  const explicit = String(env.CLAUDE_BINARY || '').trim()
  if (explicit) add(path.isAbsolute(explicit) ? explicit : null)

  for (const entry of String(env.PATH || '').split(path.delimiter).filter(Boolean)) add(path.join(entry, 'claude'))

  // Apps launched from Finder get a short PATH, so check the usual install locations too.
  add(path.join(home, '.local', 'bin', 'claude'))
  add(path.join(home, '.claude', 'local', 'claude'))
  add(path.join(home, '.npm-global', 'bin', 'claude'))
  add('/opt/homebrew/bin/claude')
  add('/usr/local/bin/claude')
  const nvmRoot = path.join(home, '.nvm', 'versions', 'node')
  try {
    for (const version of fsImpl.readdirSync(nvmRoot)) add(path.join(nvmRoot, version, 'bin', 'claude'))
  } catch { /* no nvm */ }

  return candidates.find((candidate) => isExecutableFile(candidate, fsImpl)) || null
}

function buildPrompt({ context, history, text }) {
  const parts = [`<OPENFIT_HEALTH_CONTEXT>\n${context}\n</OPENFIT_HEALTH_CONTEXT>`]
  if (history.length) {
    const lines = history.map((turn) => `User: ${turn.user}\nAssistant: ${turn.assistant}`)
    parts.push(`<CONVERSATION_SO_FAR>\n${lines.join('\n\n')}\n</CONVERSATION_SO_FAR>`)
  }
  parts.push(`Current user message:\n${text}`)
  return parts.join('\n\n')
}

function trimHistory(history) {
  let total = history.reduce((sum, turn) => sum + turn.user.length + turn.assistant.length, 0)
  while (history.length > 1 && total > MAX_HISTORY_CHARS) {
    const dropped = history.shift()
    total -= dropped.user.length + dropped.assistant.length
  }
}

// Returns text from one stream-json line, or null.
function parseStreamLine(line) {
  let event
  try { event = JSON.parse(line) } catch { return null }
  if (!event || typeof event !== 'object') return null
  if (event.type === 'stream_event' && event.event?.type === 'content_block_delta' && event.event.delta?.type === 'text_delta') {
    return { kind: 'delta', text: String(event.event.delta.text ?? '') }
  }
  if (event.type === 'result') {
    return { kind: 'result', isError: Boolean(event.is_error), text: String(event.result ?? '') }
  }
  return null
}

class ClaudeService {
  constructor(options = {}) {
    this._cwd = options.cwd || os.tmpdir()
    this._turnTimeoutMs = Number(options.turnTimeoutMs) > 0 ? Number(options.turnTimeoutMs) : DEFAULT_TURN_TIMEOUT_MS
    this._maxContext = Number(options.maxHealthContextChars) > 0 ? Number(options.maxHealthContextChars) : DEFAULT_MAX_HEALTH_CONTEXT_CHARS
    this._instructions = String(options.developerInstructions || HEALTH_ASSISTANT_DEVELOPER_INSTRUCTIONS)
    this._model = String(options.model || process.env.OPENFIT_CLAUDE_MODEL || '').trim()
    this._spawn = options.spawn || spawn
    this._resolve = options.resolveBinary || resolveClaudeBinary
    this._binary = null
    this._resolved = false
    this._history = []
    this._active = null
    this._lastError = null
    this._disposed = false
  }

  getStatus() {
    if (!this._resolved) {
      this._binary = this._resolve()
      this._resolved = true
    }
    return {
      state: this._active ? 'running' : 'idle',
      available: Boolean(this._binary),
      connected: Boolean(this._active),
      busy: Boolean(this._active),
      lastError: this._lastError,
    }
  }

  startTurn(input) {
    if (this._disposed) return Promise.reject(new ClaudeServiceError('The Claude service has been disposed.', 'CLAUDE_DISPOSED'))
    if (this._active) return Promise.reject(new ClaudeServiceError('A Claude turn is already running.', 'CLAUDE_TURN_IN_PROGRESS'))
    const text = String(input?.text || '').trim()
    if (!text) return Promise.reject(new ClaudeServiceError('A non-empty user message is required.', 'CLAUDE_INVALID_TURN'))
    const context = typeof input.healthContext === 'string' ? input.healthContext.trim() : JSON.stringify(input.healthContext ?? {})
    if (context.length > this._maxContext) {
      return Promise.reject(new ClaudeServiceError(`The compact health context exceeds ${this._maxContext} characters.`, 'CLAUDE_HEALTH_CONTEXT_TOO_LARGE'))
    }

    this._resolved = false
    const status = this.getStatus()
    if (!status.available) {
      this._lastError = 'Claude Code was not found. Install it, then sign in by running "claude" once in Terminal.'
      return Promise.reject(new ClaudeServiceError(this._lastError, 'CLAUDE_NOT_FOUND'))
    }

    const onDelta = typeof input.onDelta === 'function' ? input.onDelta : null
    const args = [
      '-p',
      '--output-format', 'stream-json',
      '--verbose',
      '--include-partial-messages',
      '--tools', '',
      '--strict-mcp-config',
      '--setting-sources', '',
      '--disable-slash-commands',
      '--no-session-persistence',
      '--append-system-prompt', this._instructions,
    ]
    if (this._model) args.push('--model', this._model)

    const binDir = path.dirname(this._binary)
    const extraPath = [binDir, '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin']
    const env = { ...process.env, PATH: [...extraPath, process.env.PATH || ''].filter(Boolean).join(path.delimiter) }

    return new Promise((resolve, reject) => {
      let child
      try {
        child = this._spawn(this._binary, args, { cwd: this._cwd, env, stdio: ['pipe', 'pipe', 'pipe'] })
      } catch (error) {
        this._lastError = sanitizeMessage(error?.message, 'Could not start Claude Code.')
        reject(new ClaudeServiceError(this._lastError, 'CLAUDE_SPAWN_FAILED'))
        return
      }

      const active = { child, cancelled: false, streamed: '', result: null, buffer: '', stderr: '', done: false, timer: null }
      this._active = active

      const finish = (error, value) => {
        if (active.done) return
        active.done = true
        clearTimeout(active.timer)
        if (this._active === active) this._active = null
        if (error) {
          this._lastError = error.code === 'CLAUDE_TURN_CANCELLED' ? this._lastError : sanitizeMessage(error.message)
          reject(error)
        } else {
          this._lastError = null
          this._history.push({ user: text, assistant: value })
          trimHistory(this._history)
          resolve({ text: value })
        }
      }

      active.timer = setTimeout(() => {
        active.cancelled = true
        try { child.kill('SIGTERM') } catch { /* already gone */ }
        finish(new ClaudeServiceError('Claude Code took too long to respond.', 'CLAUDE_TIMEOUT'))
      }, this._turnTimeoutMs)

      const handleLine = (line) => {
        const parsed = parseStreamLine(line)
        if (!parsed) return
        if (parsed.kind === 'delta') {
          active.streamed += parsed.text
          if (onDelta && parsed.text) onDelta(parsed.text)
        } else if (parsed.kind === 'result') {
          active.result = parsed
        }
      }

      child.stdout.on('data', (chunk) => {
        active.buffer += chunk.toString('utf8')
        let index
        while ((index = active.buffer.indexOf('\n')) >= 0) {
          const line = active.buffer.slice(0, index).trim()
          active.buffer = active.buffer.slice(index + 1)
          if (line) handleLine(line)
        }
      })
      child.stderr.on('data', (chunk) => {
        if (active.stderr.length < 4000) active.stderr += chunk.toString('utf8')
      })
      child.on('error', (error) => {
        finish(new ClaudeServiceError(sanitizeMessage(error?.message, 'Could not run Claude Code.'), 'CLAUDE_SPAWN_FAILED'))
      })
      child.on('close', () => {
        if (active.buffer.trim()) handleLine(active.buffer.trim())
        if (active.cancelled) return finish(abortError())
        if (active.result?.isError) {
          return finish(new ClaudeServiceError(sanitizeMessage(active.result.text, 'Claude Code could not answer.'), 'CLAUDE_RESULT_ERROR'))
        }
        const answer = (active.result?.text || active.streamed).trim()
        if (!answer) {
          const detail = sanitizeMessage(active.stderr, '')
          return finish(new ClaudeServiceError(detail || 'Claude Code completed the turn without a response.', 'CLAUDE_EMPTY'))
        }
        finish(null, answer)
      })

      child.stdin.on('error', () => { /* process exited early; close handler reports it */ })
      child.stdin.end(buildPrompt({ context, history: this._history, text }))
    })
  }

  async cancelTurn() {
    const active = this._active
    if (!active) return false
    active.cancelled = true
    try { active.child.kill('SIGTERM') } catch { /* already gone */ }
    return true
  }

  async reset() {
    await this.cancelTurn()
    this._history = []
    this._lastError = null
    return this.getStatus()
  }

  async dispose() {
    this._disposed = true
    await this.cancelTurn()
    this._history = []
  }
}

function createClaudeService(options) {
  return new ClaudeService(options)
}

module.exports = {
  ClaudeService,
  ClaudeServiceError,
  createClaudeService,
  resolveClaudeBinary,
  __test: { buildPrompt, parseStreamLine, trimHistory, sanitizeMessage },
}
