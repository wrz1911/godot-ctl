import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import crypto from 'node:crypto'

const stateHome = process.env.XDG_STATE_HOME || path.join(os.homedir(), '.local', 'state')
export const STATE_DIR = path.join(stateHome, 'gdctl')
export const STATE_FILE = path.join(STATE_DIR, 'state.json')
export const LOGS_DIR = path.join(STATE_DIR, 'logs')
export const SHOTS_DIR = path.join(STATE_DIR, 'shots')

export function ensureStateDirs() {
  for (const dir of [STATE_DIR, LOGS_DIR, SHOTS_DIR]) {
    fs.mkdirSync(dir, { recursive: true })
  }
}

function emptyState() {
  return { version: 1, defaultProject: null, instances: {} }
}

export function loadState() {
  try {
    const raw = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'))
    return {
      version: 1,
      defaultProject: raw.defaultProject || null,
      instances: raw.instances || {},
    }
  } catch {
    return emptyState()
  }
}

export function saveState(state) {
  ensureStateDirs()
  const tmp = STATE_FILE + '.tmp'
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2))
  fs.renameSync(tmp, STATE_FILE)
}

export function projectLogPath(projectAbs, port) {
  ensureStateDirs()
  const base = path.basename(projectAbs).replace(/[^A-Za-z0-9._-]+/g, '-') || 'project'
  const hash = crypto.createHash('sha1').update(projectAbs).digest('hex').slice(0, 8)
  return path.join(LOGS_DIR, `${base}-${hash}-${port}.log`)
}

export function tailFile(file, maxLines = 100, maxBytes = 64 * 1024) {
  try {
    const buf = fs.readFileSync(file)
    const truncatedBytes = buf.length > maxBytes
    const text = (truncatedBytes ? buf.subarray(buf.length - maxBytes) : buf).toString('utf8')
    const lines = text.split(/\r?\n/)
    const truncatedLines = lines.length > maxLines
    return {
      text: lines.slice(-maxLines).join('\n'),
      truncated: truncatedBytes || truncatedLines,
    }
  } catch (err) {
    return { text: '', error: String((err && err.message) || err) }
  }
}

export function shotPath() {
  ensureStateDirs()
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  return path.join(SHOTS_DIR, `shot-${stamp}.png`)
}
