import { fileURLToPath } from 'node:url'
import { CtlError } from './errors.mjs'
import { runGodotCapture } from './godot.mjs'
import { toResPath } from './project.mjs'

function tailText(text, max = 16000) {
  const s = String(text || '')
  return s.length > max ? s.slice(s.length - max) : s
}

function parseJsonResults(text) {
  const results = []
  const re = /([A-Z][A-Z0-9_]*)_JSON_START\s*\r?\n([\s\S]*?)\r?\n\1_JSON_END/g
  let m
  while ((m = re.exec(text))) {
    try {
      results.push(JSON.parse(m[2]))
    } catch (err) {
      results.push({ _parse_error: String((err && err.message) || err), _raw: m[2].slice(0, 2000) })
    }
  }
  if (!results.length) {
    const trimmed = text.trim()
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try {
        results.push(JSON.parse(trimmed))
      } catch {
        /* leave empty */
      }
    }
  }
  return results
}

export async function runOperation({
  godot,
  project,
  operation,
  params = {},
  timeoutMs = 60000,
  detectDisplay = true,
  raw = false,
}) {
  if (!operation) throw new CtlError('MISSING_OPERATION', 'A headless operation is required.', 'Example: gdctl op read_scene --params \'{"path":"res://main.tscn"}\'')
  const script = fileURLToPath(new URL('../godot/godot_operations.gd', import.meta.url))
  const args = ['--headless', '--path', project, '--script', script, String(operation), JSON.stringify(params || {})]
  const cap = await runGodotCapture({ godot, project, args, timeoutMs, detectDisplay })
  const combined = `${cap.stdout || ''}\n${cap.stderr || ''}`
  const results = parseJsonResults(combined)
  let ok = cap.exitCode === 0 && !cap.timedOut
  if (results.some((r) => r && typeof r === 'object' && r.error)) ok = false
  if (!results.length && /(Failed to|SCRIPT ERROR:|Parse Error:)/.test(combined)) ok = false
  const out = {
    ok,
    operation,
    exitCode: cap.exitCode,
    elapsedMs: cap.elapsedMs,
    ...(cap.timedOut ? { timedOut: true } : {}),
    ...(cap.spawnError ? { spawnError: cap.spawnError } : {}),
  }
  if (results.length) {
    out.result = results[0]
    if (results.length > 1) out.results = results
  }
  if (raw || !results.length || !ok) {
    out.stdout = tailText(cap.stdout)
    out.stderr = tailText(cap.stderr)
  } else if ((cap.stderr || '').trim()) {
    out.stderr = tailText(cap.stderr)
  }
  return out
}

export async function validateScript({
  godot,
  project,
  scriptArg,
  timeoutMs = 60000,
  detectDisplay = true,
}) {
  const resPath = toResPath(project, scriptArg)
  if (!/\.gd$/i.test(resPath)) throw new CtlError('NOT_GDSCRIPT', `Only .gd files can be checked: ${resPath}`)
  const script = fileURLToPath(new URL('../godot/validate_script.gd', import.meta.url))
  const args = ['--headless', '--path', project, '--script', script, resPath]
  const cap = await runGodotCapture({ godot, project, args, timeoutMs, detectDisplay })
  const lines = `${cap.stdout || ''}\n${cap.stderr || ''}`.split(/\r?\n/)
  const errors = []
  const locRe = /\((res:\/\/.+):(\d+)\)/
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/SCRIPT ERROR:\s*(.+?)\s*$/)
    if (!m) continue
    const message = m[1].replace(/^(Parse Error|Compile Error):\s*/, '')
    let file = null
    let line = null
    for (const j of [i, i + 1]) {
      if (j >= lines.length) continue
      const loc = lines[j].match(locRe)
      if (loc) {
        file = loc[1]
        line = Number(loc[2])
        break
      }
    }
    errors.push({ message, file, line })
  }
  const ok = errors.length === 0 && cap.exitCode === 0 && !cap.timedOut && !cap.spawnError
  return {
    ok,
    valid: errors.length === 0,
    script: resPath,
    errorCount: errors.length,
    errors,
    exitCode: cap.exitCode,
    elapsedMs: cap.elapsedMs,
    ...(cap.timedOut ? { timedOut: true } : {}),
    ...(cap.spawnError ? { spawnError: cap.spawnError } : {}),
    ...(!ok ? { stdout: tailText(cap.stdout), stderr: tailText(cap.stderr) } : {}),
  }
}
