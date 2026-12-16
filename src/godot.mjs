import fs from 'node:fs'
import path from 'node:path'
import net from 'node:net'
import { spawn } from 'node:child_process'
import { CtlError } from './errors.mjs'

function isExecutable(p) {
  try {
    fs.accessSync(p, fs.constants.X_OK)
    return fs.statSync(p).isFile()
  } catch {
    return false
  }
}

/** Resolve the Godot binary: --godot > $GDCTL_GODOT > $GODOT_BIN > PATH. */
export function resolveGodot(explicit) {
  const candidates = []
  if (explicit) candidates.push(explicit)
  if (process.env.GDCTL_GODOT) candidates.push(process.env.GDCTL_GODOT)
  if (process.env.GODOT_BIN) candidates.push(process.env.GODOT_BIN)
  for (const cand of candidates) {
    const val = String(cand)
    if (val.includes('/')) {
      const p = path.resolve(val)
      if (isExecutable(p)) return p
      throw new CtlError('GODOT_NOT_FOUND', `Godot executable not found or not executable: ${p}`, 'Pass a valid --godot <path>.')
    }
    const found = findOnPath(val)
    if (found) return found
    throw new CtlError('GODOT_NOT_FOUND', `Godot executable not found on PATH: ${val}`)
  }
  const found = findOnPath('godot')
  if (found) return found
  throw new CtlError(
    'GODOT_NOT_FOUND',
    'Could not find a `godot` executable on PATH.',
    'Pass --godot <path>, set GDCTL_GODOT, or add godot to PATH.',
  )
}

function findOnPath(name) {
  const dirs = String(process.env.PATH || '').split(path.delimiter).filter(Boolean)
  for (const dir of dirs) {
    const full = path.join(dir, name)
    if (isExecutable(full)) return full
  }
  return null
}

/**
 * Linux/KDE-Wayland friendly environment. DSH's backend often has no display
 * variables, so when they are unset we discover the user's runtime dir and
 * Wayland/X11 sockets. Existing variables always win.
 * This affects only processes gdctl spawns, not the project or Godot itself.
 */
export function buildEnv(extra = {}, { detectDisplay = true } = {}) {
  const env = { ...process.env, ...extra }
  if (!detectDisplay) return env
  if (typeof process.getuid === 'function') {
    const uid = process.getuid()
    const runtime = env.XDG_RUNTIME_DIR || `/run/user/${uid}`
    if (!env.XDG_RUNTIME_DIR && fs.existsSync(runtime)) env.XDG_RUNTIME_DIR = runtime
    if (env.XDG_RUNTIME_DIR && !env.WAYLAND_DISPLAY) {
      try {
        const sockets = fs
          .readdirSync(env.XDG_RUNTIME_DIR)
          .filter((n) => /^wayland-\d+$/.test(n))
          .sort()
        if (sockets.length) env.WAYLAND_DISPLAY = sockets[0]
      } catch {
        /* no runtime dir */
      }
    }
    if (env.XDG_RUNTIME_DIR && !env.DBUS_SESSION_BUS_ADDRESS && fs.existsSync(path.join(env.XDG_RUNTIME_DIR, 'bus'))) {
      env.DBUS_SESSION_BUS_ADDRESS = 'unix:path=' + path.join(env.XDG_RUNTIME_DIR, 'bus')
    }
  }
  if (!env.XDG_SESSION_TYPE && env.WAYLAND_DISPLAY) env.XDG_SESSION_TYPE = 'wayland'
  if (!env.DISPLAY && fs.existsSync('/tmp/.X11-unix/X0')) env.DISPLAY = ':0'
  return env
}

/**
 * Run a one-shot Godot process and collect stdout/stderr.
 * argvTail is appended after `--path <project>` unless opts.args are full args.
 */
function findFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer()
    srv.unref()
    srv.on('error', reject)
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address()
      srv.close(() => resolve(port))
    })
  })
}

export async function runGodotCapture({
  godot,
  project,
  args,
  timeoutMs = 60000,
  envExtra = {},
  detectDisplay = true,
  cwd = project,
}) {
  // One-shot headless runs also load the bridge autoload. Move its listener off
  // 9090 so it never collides with a running GUI instance and never spams
  // "Failed to listen" into stderr while we are doing static work.
  let envAll = { ...envExtra }
  if (envAll.GODOT_BRIDGE_PORT === undefined) {
    try {
      envAll.GODOT_BRIDGE_PORT = String(await findFreePort())
    } catch {
      /* fall back to the autoload's default */
    }
  }
  if (envAll.GODOT_BRIDGE_TOKEN === undefined) envAll.GODOT_BRIDGE_TOKEN = 'gdctl-headless'
  return new Promise((resolve) => {
    const started = Date.now()
    let stdout = ''
    let stderr = ''
    let timedOut = false
    let spawnErr = null
    let child
    try {
      child = spawn(godot, args, {
        cwd,
        env: buildEnv(envAll, { detectDisplay }),
        stdio: ['ignore', 'pipe', 'pipe'],
      })
    } catch (err) {
      resolve({
        exitCode: -1,
        signal: null,
        stdout: '',
        stderr: '',
        timedOut: false,
        elapsedMs: Date.now() - started,
        spawnError: String((err && err.message) || err),
      })
      return
    }
    const timer = setTimeout(() => {
      timedOut = true
      try {
        child.kill('SIGKILL')
      } catch {
        /* ignore */
      }
    }, timeoutMs)
    child.stdout.on('data', (d) => (stdout += d.toString('utf8')))
    child.stderr.on('data', (d) => (stderr += d.toString('utf8')))
    child.on('error', (err) => {
      spawnErr = String((err && err.message) || err)
    })
    child.on('close', (code, signal) => {
      clearTimeout(timer)
      resolve({
        exitCode: code === null ? -1 : code,
        signal: signal || null,
        stdout,
        stderr,
        timedOut,
        elapsedMs: Date.now() - started,
        ...(spawnErr ? { spawnError: spawnErr } : {}),
      })
    })
  })
}

export function godotVersion(godot) {
  return new Promise((resolve) => {
    const child = spawn(godot, ['--version'], { stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''
    child.stdout.on('data', (d) => (out += d.toString('utf8')))
    child.on('close', () => resolve(out.trim()))
    child.on('error', () => resolve(null))
  })
}
