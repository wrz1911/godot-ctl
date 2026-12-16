import net from 'node:net'
import { CtlError } from './errors.mjs'

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * One-shot request to the in-game MCP Interaction Server:
 *   {"command": "...", "params": {...}, "id": 1}\n  ->  one JSON line back
 * Mirrors upstream godot-bridge's BRIDGE helper, but as a real net socket
 * instead of spawning a `node -e` helper.
 */
export function request(port, command, params = {}, timeoutMs = 20000) {
  return new Promise((resolve, reject) => {
    let settled = false
    let buffer = ''
    const sock = net.connect({ host: '127.0.0.1', port })
    const finish = (fn, value) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      try {
        sock.destroy()
      } catch {
        /* ignore */
      }
      fn(value)
    }
    const timer = setTimeout(() => {
      finish(
        reject,
        new CtlError(
          'BRIDGE_TIMEOUT',
          `No response from Godot bridge at 127.0.0.1:${port} within ${timeoutMs} ms`,
          'Increase --timeout, or check the game window / logs (`gdctl logs`).',
          { port, timeout_ms: timeoutMs },
        ),
      )
    }, timeoutMs)
    sock.on('connect', () => {
      sock.write(JSON.stringify({ command, params: params || {}, id: 1 }) + '\n')
    })
    sock.on('data', (chunk) => {
      buffer += chunk.toString('utf8')
      for (;;) {
        const i = buffer.indexOf('\n')
        if (i < 0) break
        const line = buffer.slice(0, i).trim()
        buffer = buffer.slice(i + 1)
        if (!line) continue
        try {
          finish(resolve, JSON.parse(line))
          return
        } catch {
          // ignore non-JSON line and keep waiting
        }
      }
    })
    sock.on('error', (err) => {
      const unreachable = err && (err.code === 'ECONNREFUSED' || err.code === 'EHOSTUNREACH' || err.code === 'ENETUNREACH')
      finish(
        reject,
        unreachable
          ? new CtlError(
              'BRIDGE_UNREACHABLE',
              `No Godot bridge is listening on 127.0.0.1:${port}`,
              'Start the game with `gdctl run --project <dir>` first, or check the port.',
              { port, errno: err.code },
            )
          : new CtlError('BRIDGE_ERROR', `Bridge socket error on port ${port}: ${err.message}`, undefined, { port }),
      )
    })
    sock.on('close', () => {
      finish(
        reject,
        new CtlError(
          'BRIDGE_CLOSED',
          `Bridge closed the connection on port ${port} before answering`,
          'The game may have quit or crashed. Check `gdctl status` / `gdctl logs`.',
          { port },
        ),
      )
    })
  })
}

/**
 * Identify what (if anything) is on a port.
 * - { state: 'none' }
 * - { state: 'identified', info: { pid, port, token, projectAbs, engine } }
 * - { state: 'unknown', port }  (something answered but not our identity protocol)
 */
export async function probe(port, timeoutMs = 1500) {
  try {
    const r = await request(port, 'get_instance_info', {}, timeoutMs)
    if (r && r.success) {
      return {
        state: 'identified',
        info: {
          pid: r.pid,
          port: Number(r.port) || port,
          token: String(r.token || ''),
          projectAbs: String(r.project_abs || ''),
          engine: String(r.engine || ''),
        },
      }
    }
  } catch (err) {
    if (err && err.code === 'BRIDGE_UNREACHABLE') return { state: 'none' }
    if (err && (err.code === 'BRIDGE_TIMEOUT' || err.code === 'BRIDGE_CLOSED')) return { state: 'unknown', port }
    return { state: 'unknown', port }
  }
  try {
    const perf = await request(port, 'get_performance', {}, timeoutMs)
    if (perf && !perf.error) return { state: 'unknown', port }
  } catch (err) {
    if (err && err.code === 'BRIDGE_UNREACHABLE') return { state: 'none' }
  }
  return { state: 'unknown', port }
}

/**
 * Poll until the in-game server answers get_performance.
 * isAlive: optional callback returning false when the spawned process died.
 */
export async function waitForGame(port, timeoutMs = 30000, isAlive = null) {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    if (isAlive && !isAlive()) return false
    try {
      const r = await request(port, 'get_performance', {}, 2000)
      if (r && !r.error) return true
    } catch {
      /* not ready yet */
    }
    await sleep(250)
  }
  return false
}
