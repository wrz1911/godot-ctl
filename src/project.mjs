import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { CtlError } from './errors.mjs'

export function canonicalPath(p) {
  try {
    return fs.realpathSync(p)
  } catch {
    return path.resolve(p)
  }
}

export function sameProjectPath(a, b) {
  if (!a || !b) return false
  const na = canonicalPath(String(a).replace(/\/+$/, '') || '/')
  const nb = canonicalPath(String(b).replace(/\/+$/, '') || '/')
  return na === nb
}

export function projectDirFromArg(arg) {
  let p = path.resolve(arg)
  try {
    const st = fs.statSync(p)
    if (st.isFile()) {
      if (path.basename(p) === 'project.godot') p = path.dirname(p)
      else {
        throw new CtlError('NOT_A_PROJECT', `Not a Godot project: ${arg}`, 'Pass a directory containing project.godot.')
      }
    }
  } catch (err) {
    if (err instanceof CtlError) throw err
    throw new CtlError('PROJECT_NOT_FOUND', `Project path does not exist: ${arg}`)
  }
  if (!fs.existsSync(path.join(p, 'project.godot'))) {
    throw new CtlError('NOT_A_PROJECT', `No project.godot in ${p}`, 'Pass a directory containing project.godot.')
  }
  return canonicalPath(p)
}

export function findProjectFromCwd() {
  let d = process.cwd()
  while (true) {
    if (fs.existsSync(path.join(d, 'project.godot'))) return canonicalPath(d)
    const parent = path.dirname(d)
    if (parent === d) return null
    d = parent
  }
}

/**
 * Resolution order: --project > $GDCTL_PROJECT > walking up from cwd > `gdctl use` default.
 */
export function resolveProject(flags, state) {
  if (flags.project === true) {
    throw new CtlError('USAGE', 'Missing value for --project', 'Usage: gdctl <command> --project <dir>')
  }
  if (typeof flags.project === 'string') return projectDirFromArg(flags.project)
  if (process.env.GDCTL_PROJECT) return projectDirFromArg(process.env.GDCTL_PROJECT)
  const cwdProject = findProjectFromCwd()
  if (cwdProject) return cwdProject
  if (state && state.defaultProject) {
    try {
      return projectDirFromArg(state.defaultProject)
    } catch {
      /* stale default; fall through */
    }
  }
  throw new CtlError(
    'NO_PROJECT',
    'No Godot project selected.',
    'Pass --project <dir>, set GDCTL_PROJECT, cd into the project, or run `gdctl use <dir>`.',
  )
}

// project.godot is an INI-like text file. These two helpers are adapted from
// godot-bridge (MIT) and only add/replace one key in one section.
function getSection(content, section) {
  const re = new RegExp('\\[' + section.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\]([\\s\\S]*?)(?=\\n\\[|$)')
  const m = content.match(re)
  return m ? m[1] : null
}

function setSectionKey(content, section, key, value) {
  const header = '[' + section + ']'
  const keyLine = key + '=' + value
  const idx = content.indexOf(header)
  if (idx === -1) return content.replace(/\s*$/, '') + '\n\n' + header + '\n\n' + keyLine + '\n'
  const sectionEndRel = content.indexOf('\n[', idx + header.length)
  const sectionEnd = sectionEndRel === -1 ? content.length : sectionEndRel
  const block = content.slice(idx, sectionEnd)
  const keyRe = new RegExp('^' + key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*=.*$', 'm')
  let newBlock
  if (keyRe.test(block)) newBlock = block.replace(keyRe, keyLine)
  else newBlock = block.replace(/\s*$/, '') + '\n' + keyLine
  return content.slice(0, idx) + newBlock + content.slice(sectionEnd)
}

/**
 * Copy the vendored autoload next to the project (autoload/mcp_interaction_server.gd)
 * and make sure project.godot registers it. This is the only write gdctl makes
 * to a project, and it is the same behavior as upstream godot-bridge.
 */
export function ensureAutoload(projectAbs) {
  const source = fileURLToPath(new URL('../godot/mcp_interaction_server.gd', import.meta.url))
  let text
  try {
    text = fs.readFileSync(source, 'utf8')
  } catch (err) {
    throw new CtlError('AUTOLOAD_SOURCE_MISSING', `Bundled autoload missing: ${source}`, undefined, {
      cause: String((err && err.message) || err),
    })
  }
  const autoloadDir = path.join(projectAbs, 'autoload')
  const autoloadFile = path.join(autoloadDir, 'mcp_interaction_server.gd')
  fs.mkdirSync(autoloadDir, { recursive: true })

  let existing = null
  try {
    existing = fs.readFileSync(autoloadFile, 'utf8')
  } catch {
    existing = null
  }
  let status = 'ok'
  if (existing === null) status = 'fixed'
  else if (existing !== text) status = 'upgraded'
  if (existing === null || existing !== text) fs.writeFileSync(autoloadFile, text)

  const projectFile = path.join(projectAbs, 'project.godot')
  let content
  try {
    content = fs.readFileSync(projectFile, 'utf8')
  } catch (err) {
    throw new CtlError('PROJECT_FILE_UNREADABLE', `Cannot read ${projectFile}`, undefined, {
      cause: String((err && err.message) || err),
    })
  }
  const block = getSection(content, 'autoload')
  if (!(block && /(^|\n)\s*McpInteractionServer\s*=/.test(block))) {
    const next = setSectionKey(content, 'autoload', 'McpInteractionServer', '"*res://autoload/mcp_interaction_server.gd"')
    fs.writeFileSync(projectFile, next)
  }

  return {
    status,
    path: 'res://autoload/mcp_interaction_server.gd',
    registered: true,
  }
}

/** Convert a script argument to a res:// path inside the project. */
export function toResPath(projectAbs, scriptArg) {
  const raw = String(scriptArg || '')
  if (!raw) throw new CtlError('SCRIPT_REQUIRED', 'A GDScript path is required.', 'Example: gdctl check main.gd')
  if (raw.startsWith('res://')) return raw
  const abs = path.isAbsolute(raw) ? path.resolve(raw) : path.resolve(projectAbs, raw)
  const rel = path.relative(projectAbs, abs)
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new CtlError('SCRIPT_OUTSIDE_PROJECT', `Script is outside the project: ${raw}`)
  }
  return 'res://' + rel.split(path.sep).join('/')
}
