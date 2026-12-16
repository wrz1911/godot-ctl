import fs from 'node:fs'
import crypto from 'node:crypto'
import { spawn } from 'node:child_process'
import { CtlError } from './errors.mjs'
import { loadState, saveState, ensureStateDirs, projectLogPath, tailFile, STATE_FILE } from './state.mjs'
import { probe, request, waitForGame, sleep } from './protocol.mjs'
import { ensureAutoload, sameProjectPath } from './project.mjs'
import { resolveGodot, buildEnv } from './godot.mjs'

function randomToken() {
  return crypto.randomBytes(16).toString('hex')
}

function killTree(pid, signal) {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(-pid, signal)
    return true
  } catch {
    try {
      process.kill(pid, signal)
      return true
    } catch {
      return false
    }
  }
}

function alive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
  } catch {
    return false
  }
  // A zombie is not usefully "alive": it has already closed its bridge port.
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8')
    const close = stat.lastIndexOf(')')
    if (close >= 0) {
      const state = stat.slice(close + 2).split(/\s+/)[0]
      if (state === 'Z' || state === 'X') return false
    }
  } catch {
    /* /proc unavailable; trust kill(0) */
  }
  return true
}

function procHasEnv(pid, key, value) {
  try {
    const raw = fs.readFileSync(`/proc/${pid}/environ`, 'utf8')
    return raw.split('\0').includes(`${key}=${value}`)
  } catch {
    return false
  }
}

function adoptEntry(prev, info, projectAbs, managed) {
  const entry = {
    project: projectAbs,
    port: info.port,
    pid: info.pid,
    token: info.token,
    managed,
    external: !managed,
    engine: info.engine,
    scene: managed ? prev?.scene ?? null : null,
    debug: managed ? !!prev?.debug : false,
    headless: managed ? !!prev?.headless : null,
    godotPath: managed ? prev?.godotPath ?? null : null,
    logPath: managed ? prev?.logPath ?? null : null,
    startedAt: managed ? prev?.startedAt ?? new Date().toISOString() : new Date().toISOString(),
  }
  return entry
}

function adoptResult(projectAbs, entry, extra = {}) {
  return {
    ok: true,
    project: projectAbs,
    port: entry.port,
    pid: entry.pid,
    engine: entry.engine,
    managed: !!entry.managed,
    external: !!entry.external,
    reused: true,
    adopted: !!entry.external,
    ...(entry.headless === true || entry.headless === false ? { headless: entry.headless } : {}),
    ...(entry.scene ? { scene: entry.scene } : {}),
    ...(entry.logPath ? { logPath: entry.logPath } : {}),
    ...extra,
  }
}

function publicEntry(entry) {
  if (!entry) return entry
  const { token, ...rest } = entry
  return rest
}

/**
 * Ensure a game instance for the project: adopt an existing one on the port
 * (this or another project's instance if it is the same project), or spawn a
 * managed Godot process on a free port. Requires "all Blender/Godot" untouched
 * except the autoload file in the target project.
 */
export async function runProject({ project, godot: godotOpt, port: portOpt, timeoutMs = 30000, scene = null, debug = false, headless = false, noDisplayDetect = false }) {
  const projectAbs = project
  const godot = resolveGodot(godotOpt)
  const autoload = ensureAutoload(projectAbs)
  const state = loadState()

  const prev = state.instances[projectAbs]
  if (prev) {
    const pr = await probe(prev.port, 1500)
    if (pr.state === 'identified' && sameProjectPath(pr.info.projectAbs, projectAbs)) {
      const isManaged = !!(prev.managed && prev.token && pr.info.token && prev.token === pr.info.token && Number(prev.pid) === Number(pr.info.pid))
      const entry = adoptEntry(prev, pr.info, projectAbs, isManaged)
      state.instances[projectAbs] = entry
      saveState(state)
      return adoptResult(projectAbs, entry, {
        autoload,
        note: isManaged ? 'reusing the instance gdctl started' : 'adopted an existing Godot instance of this project (not started by gdctl)',
      })
    }
    if (pr.state === 'none') {
      delete state.instances[projectAbs]
      saveState(state)
    }
    // unknown or different project on the recorded port: leave it alone and search for another port.
  }

  const wantPort = portOpt === undefined || portOpt === null || portOpt === '' ? 9090 : parsePortNumber(portOpt)
  let port = null
  for (let p = wantPort; p <= Math.min(65535, wantPort + 10); p++) {
    const pr = await probe(p, 1200)
    if (pr.state === 'identified' && sameProjectPath(pr.info.projectAbs, projectAbs)) {
      const isManaged = !!(prev && prev.managed && prev.token && pr.info.token && prev.token === pr.info.token && Number(prev.pid) === Number(pr.info.pid))
      const entry = adoptEntry(prev, pr.info, projectAbs, isManaged)
      state.instances[projectAbs] = entry
      saveState(state)
      return adoptResult(projectAbs, entry, {
        autoload,
        note: isManaged ? 'reusing the instance gdctl started' : 'adopted an existing Godot instance of this project (not started by gdctl)',
      })
    }
    if (pr.state === 'none') {
      port = p
      break
    }
  }
  if (port === null) {
    throw new CtlError(
      'NO_FREE_PORT',
      `No free bridge port found in ${wantPort}..${Math.min(65535, wantPort + 10)}`,
      'Stop some instances or pass an explicit --port.',
    )
  }

  const token = randomToken()
  const logPath = projectLogPath(projectAbs, port)
  ensureStateDirs()
  fs.appendFileSync(
    logPath,
    `\n=== gdctl run ${new Date().toISOString()} | godot=${godot} project=${projectAbs} port=${port}${scene ? ` scene=${scene}` : ''}${debug ? ' debug' : ''}${headless ? ' headless' : ''} ===\n`,
  )
  const env = buildEnv(
    {
      GODOT_BRIDGE_PORT: String(port),
      GODOT_BRIDGE_TOKEN: token,
      GODOT_BRIDGE_DEBUGGER: debug ? '1' : '0',
    },
    { detectDisplay: !noDisplayDetect },
  )
  const args = []
  if (headless) args.push('--headless')
  if (debug) args.push('-d')
  args.push('--path', projectAbs)
  if (scene) args.push(scene)
  const fd = fs.openSync(logPath, 'a')
  let child
  try {
    child = spawn(godot, args, {
      cwd: projectAbs,
      env,
      detached: true,
      stdio: ['ignore', fd, fd],
    })
  } finally {
    try {
      fs.closeSync(fd)
    } catch {
      /* ignore */
    }
  }

  let exited = false
  let exitCode = null
  let exitSignal = null
  let spawnError = null
  child.on('exit', (code, signal) => {
    exited = true
    exitCode = code
    exitSignal = signal
  })
  child.on('error', (err) => {
    spawnError = err
  })

  const ready = await waitForGame(port, timeoutMs, () => !exited && !spawnError)
  let verified = null
  if (ready) {
    const ident = await probe(port, 2000)
    if (ident.state === 'identified' && ident.info.token === token && sameProjectPath(ident.info.projectAbs, projectAbs)) {
      verified = ident.info
    }
  }
  if (!verified) {
    if (!exited) killTree(child.pid, 'SIGTERM')
    for (let i = 0; i < 20 && !exited; i++) await sleep(100)
    if (!exited) {
      killTree(child.pid, 'SIGKILL')
      await sleep(200)
    }
    try {
      child.removeAllListeners()
      child.unref()
    } catch {
      /* ignore */
    }
    delete state.instances[projectAbs]
    saveState(state)
    throw new CtlError(
      'GODOT_START_FAILED',
      `Godot did not expose the bridge on port ${port} within ${timeoutMs} ms`,
      'Check the log tail below. Ensure a display is available (Wayland/X11) or use `gdctl run --headless --project <dir>` for a windowless bridge. `gdctl headless --project <dir> -- --quit-after 2` can test the project without a bridge.',
      {
        project: projectAbs,
        port,
        logPath,
        logTail: tailFile(logPath, 80).text,
        exitCode,
        exitSignal,
        ...(spawnError ? { spawnError: String(spawnError.message || spawnError) } : {}),
      },
    )
  }

  try {
    child.removeAllListeners()
    child.unref()
  } catch {
    /* ignore */
  }
  const entry = {
    project: projectAbs,
    port: verified.port || port,
    pid: verified.pid || child.pid,
    token,
    managed: true,
    external: false,
    engine: verified.engine,
    scene: scene || null,
    debug: !!debug,
    headless: !!headless,
    godotPath: godot,
    logPath,
    startedAt: new Date().toISOString(),
  }
  state.instances[projectAbs] = entry
  saveState(state)
  return {
    ok: true,
    project: projectAbs,
    port: entry.port,
    pid: entry.pid,
    engine: entry.engine,
    managed: true,
    external: false,
    reused: false,
    adopted: false,
    headless: !!headless,
    ...(scene ? { scene } : {}),
    logPath,
    godotPath: godot,
    autoload,
    ...(port !== wantPort ? { note: `port ${wantPort} was occupied; using ${port}` } : {}),
  }
}

export function parsePortNumber(value) {
  const n = Number(value)
  if (!Number.isInteger(n) || n < 1 || n > 65535) {
    throw new CtlError('BAD_PORT', `Invalid port: ${value}`, 'Use an integer between 1 and 65535.')
  }
  return n
}

export async function statusProject(projectAbs, { port: portOpt } = {}) {
  const state = loadState()
  const entry = state.instances[projectAbs] || null
  const port = portOpt ? parsePortNumber(portOpt) : entry?.port || 9090
  const pr = await probe(port, 1500)
  const live =
    pr.state === 'identified'
      ? {
          state: 'identified',
          port: pr.info.port,
          pid: pr.info.pid,
          engine: pr.info.engine,
          project: pr.info.projectAbs,
          sameProject: sameProjectPath(pr.info.projectAbs, projectAbs),
          tokenMatches: entry ? pr.info.token === entry.token && Number(pr.info.pid) === Number(entry.pid) : null,
        }
      : { state: pr.state, port }
  return {
    ok: true,
    project: projectAbs,
    managed: entry ? !!entry.managed : null,
    instance: publicEntry(entry),
    live,
  }
}

export async function stopProject(projectAbs, { timeoutMs = 4000 } = {}) {
  const state = loadState()
  const entry = state.instances[projectAbs]
  if (!entry) {
    return { ok: true, project: projectAbs, stopped: false, note: 'no tracked instance for this project' }
  }
  if (!entry.managed || entry.external) {
    throw new CtlError(
      'EXTERNAL_INSTANCE',
      `The instance on port ${entry.port} was not started by gdctl`,
      'Stop it from the Godot editor (F8) or in-game; gdctl will not kill instances it does not own.',
      { project: projectAbs, port: entry.port, pid: entry.pid },
    )
  }
  const pr = await probe(entry.port, 1500)
  let bridgeUp = false
  if (pr.state === 'identified') {
    if (pr.info.token !== entry.token || Number(pr.info.pid) !== Number(entry.pid)) {
      throw new CtlError(
        'OWNERSHIP_MISMATCH',
        `The instance on port ${entry.port} is not the one gdctl started`,
        'Refusing to kill it. Run `gdctl status --project <dir>`; if the state is stale, start a new instance with `gdctl run`.',
        { project: projectAbs, port: entry.port, expected_pid: entry.pid, found: pr.info },
      )
    }
    bridgeUp = true
  } else if (!alive(entry.pid)) {
    delete state.instances[projectAbs]
    saveState(state)
    return { ok: true, project: projectAbs, stopped: false, stale: true, note: 'instance was already gone; removed stale state' }
  } else if (!procHasEnv(entry.pid, 'GODOT_BRIDGE_TOKEN', entry.token)) {
    throw new CtlError(
      'OWNERSHIP_UNVERIFIED',
      `Bridge on port ${entry.port} is not answering and pid ${entry.pid} does not carry this instance's token`,
      'Refusing to kill it. Verify with `gdctl status` or inspect the process manually.',
      { project: projectAbs, port: entry.port, pid: entry.pid, probe: pr },
    )
  }

  // Graceful quit first.
  if (bridgeUp) {
    try {
      await request(entry.port, 'eval', { code: 'get_tree().quit()' }, 3000)
    } catch {
      /* the server may close without replying */
    }
  }
  const deadline = Date.now() + timeoutMs
  let gone = false
  while (Date.now() < deadline) {
    if (!alive(entry.pid)) {
      gone = true
      break
    }
    await sleep(150)
  }
  if (!gone) {
    killTree(entry.pid, 'SIGTERM')
    for (let i = 0; i < 15 && !gone; i++) {
      await sleep(100)
      if (!alive(entry.pid)) gone = true
    }
  }
  if (!gone) {
    killTree(entry.pid, 'SIGKILL')
    await sleep(300)
    gone = !alive(entry.pid)
  }
  if (!gone) {
    throw new CtlError('STOP_FAILED', `Could not stop Godot pid ${entry.pid}`, 'Kill it manually if needed.', {
      project: projectAbs,
      port: entry.port,
      pid: entry.pid,
    })
  }
  delete state.instances[projectAbs]
  saveState(state)
  return { ok: true, project: projectAbs, stopped: true, port: entry.port, pid: entry.pid }
}

export function logsProject(projectAbs, { tail = 100 } = {}) {
  const state = loadState()
  const entry = state.instances[projectAbs]
  if (!entry) throw new CtlError('NO_INSTANCE', 'No tracked instance for this project.', 'Run `gdctl run --project <dir>` first.')
  if (!entry.logPath) {
    throw new CtlError(
      'NO_LOG',
      'This instance was not started by gdctl, so there is no log file to show.',
      'Run `gdctl status` for its pid/port.',
    )
  }
  const n = Math.max(1, Math.min(5000, Number(tail) || 100))
  const result = tailFile(entry.logPath, n)
  return { ok: true, project: projectAbs, path: entry.logPath, tail: result.text, truncated: !!result.truncated }
}

export function listInstances() {
  const state = loadState()
  return {
    ok: true,
    stateFile: STATE_FILE,
    defaultProject: state.defaultProject,
    instances: Object.values(state.instances).map(publicEntry),
  }
}
