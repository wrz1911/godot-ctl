import fs from 'node:fs'
import path from 'node:path'
import { parseArgv } from './args.mjs'
import { CtlError, errorPayload } from './errors.mjs'
import { loadState, saveState, shotPath } from './state.mjs'
import { resolveProject, projectDirFromArg, ensureAutoload } from './project.mjs'
import { resolveGodot, runGodotCapture } from './godot.mjs'
import { runProject, statusProject, stopProject, logsProject, listInstances, parsePortNumber } from './instance.mjs'
import { request } from './protocol.mjs'
import { runOperation, validateScript } from './headless.mjs'

const VERSION = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version
let PRETTY = false

const COMMANDS = [
  { name: 'run', summary: 'Start/adopt a Godot project instance with the bridge autoload; --headless keeps cmd/eval alive without a window.', usage: 'gdctl run --project <dir> [--headless] [--port 9090] [--scene <res://...>] [--timeout 30000] [--debug] [--godot <path>]' },
  { name: 'status', summary: 'Show tracked state + live probe for the project instance.', usage: 'gdctl status --project <dir> [--port <n>]' },
  { name: 'stop', summary: 'Stop the gdctl-managed instance (refuses external instances).', usage: 'gdctl stop --project <dir> [--timeout 4000]' },
  { name: 'cmd', summary: 'Send one raw bridge command and print the raw JSON response.', usage: 'gdctl cmd <command> [--params <json> | --params-file <path|->] [--project <dir> | --port <n>] [--timeout 20000]' },
  { name: 'eval', summary: 'Run GDScript inside the running game (wrapped in a function; use return).', usage: 'gdctl eval (--code <code> | --file <path|-> | <code>) [--project <dir> | --port <n>] [--timeout 20000]' },
  { name: 'screenshot', summary: 'Capture the running game viewport as a PNG file.', usage: 'gdctl screenshot [--out <file.png>] [--project <dir> | --port <n>] [--timeout 30000]' },
  { name: 'op', summary: 'Run a headless static Godot operation (read_scene, modify_node, ...).', usage: 'gdctl op <operation> [--params <json> | --params-file <path|->] [--project <dir>] [--timeout 60000]' },
  { name: 'check', summary: 'Compile-check one GDScript file headlessly.', usage: 'gdctl check <res://path.gd | relative.gd> [--project <dir>] [--timeout 60000]' },
  { name: 'headless', summary: 'One-shot headless batch run (stdout/stderr then exits); -- args go straight to Godot.', usage: 'gdctl headless [--project <dir>] [--quit-after <frames>] [--script <script>] [--timeout 60000] [-- <godot args...>]' },
  { name: 'install', summary: 'Only install/update the bridge autoload and register it in project.godot.', usage: 'gdctl install [--project <dir>]' },
  { name: 'use', summary: 'Set the default project for subsequent commands.', usage: 'gdctl use <dir>' },
  { name: 'logs', summary: 'Show the tail of the managed instance log.', usage: 'gdctl logs [--project <dir>] [--tail 100]' },
  { name: 'instances', summary: 'List tracked instances + default project + state file path.', usage: 'gdctl instances' },
  { name: 'commands', summary: 'Print this command catalog as JSON.', usage: 'gdctl commands' },
  { name: 'version', summary: 'Print the gdctl version.', usage: 'gdctl version [--json]' },
  { name: 'help', summary: 'Show help text (or help for one command).', usage: 'gdctl help [command]' },
]

function emit(obj, exitCode = 0) {
  process.stdout.write(JSON.stringify(obj, null, PRETTY ? 2 : 0) + '\n')
  if (exitCode) process.exitCode = exitCode
}

function emitText(text) {
  process.stdout.write(text.endsWith('\n') ? text : text + '\n')
}

function optValue(flags, key) {
  const v = flags[key]
  if (v === undefined) return undefined
  if (v === true) {
    throw new CtlError('USAGE', `Missing value for --${key.replaceAll('_', '-')}`, `Run \`gdctl help\` for usage.`)
  }
  return String(v)
}

function getTimeout(flags, fallback) {
  const raw = optValue(flags, 'timeout')
  if (raw === undefined) return fallback
  const n = Number(raw)
  if (!Number.isFinite(n) || n <= 0 || !Number.isInteger(n)) {
    throw new CtlError('BAD_TIMEOUT', `Invalid --timeout: ${raw}`, 'Use a positive integer in milliseconds.')
  }
  return n
}

function readInput(value) {
  try {
    if (value === '-') return fs.readFileSync(0, 'utf8')
    return fs.readFileSync(path.resolve(String(value)), 'utf8')
  } catch (err) {
    throw new CtlError('FILE_READ_FAILED', `Cannot read input: ${value}`, String((err && err.message) || err))
  }
}

function loadParams(flags) {
  const inline = optValue(flags, 'params')
  const file = optValue(flags, 'params_file')
  if (inline !== undefined && file !== undefined) {
    throw new CtlError('USAGE', 'Use either --params or --params-file, not both.')
  }
  let raw = '{}'
  if (inline !== undefined) raw = inline
  else if (file !== undefined) raw = readInput(file)
  let parsed
  try {
    parsed = JSON.parse(raw)
  } catch (err) {
    throw new CtlError('BAD_JSON', `Invalid JSON for params: ${String((err && err.message) || err)}`, 'Example: --params \'{"path":"res://main.tscn"}\'')
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new CtlError('BAD_JSON', 'params must be a JSON object')
  }
  return parsed
}

function targetPortForCommand(flags) {
  if (flags.port !== undefined) return parsePortNumber(optValue(flags, 'port'))
  const state = loadState()
  const project = resolveProject(flags, state)
  const entry = state.instances[project]
  if (!entry) {
    throw new CtlError(
      'NO_INSTANCE',
      `No running instance recorded for ${project}`,
      `Start it with: gdctl run --project ${project}`,
      { project },
    )
  }
  return entry.port
}

function trackedInstanceByPort(port) {
  const state = loadState()
  return Object.values(state.instances).find((entry) => entry.port === port) || null
}

function showHelp(target) {
  const cmd = target && COMMANDS.find((c) => c.name === target)
  if (cmd) {
    emitText(`gdctl ${cmd.name} — ${cmd.summary}\n\nUsage:\n  ${cmd.usage}\n\nGlobal flags: --pretty  --json (accepted; output is JSON by default)`)
    return
  }
  const lines = [
    'gdctl — agent-friendly Linux CLI for driving a running Godot 4 game',
    '',
    'Usage:',
    '  gdctl <command> [options]',
    '',
    'Commands:',
    ...COMMANDS.map((c) => `  ${c.name.padEnd(11)} ${c.summary}`),
    '',
    'Global flags:',
    '  --pretty            pretty-print JSON',
    '  --json              accepted (all structured output is JSON by default)',
    '  --help, -h          help',
    '  --version, -v       version',
    '',
    'Project selection: --project <dir> > $GDCTL_PROJECT > project.godot in cwd/up > `gdctl use` default.',
    'Godot path: --godot <path> > $GDCTL_GODOT > $GODOT_BIN > `godot` on PATH.',
    'State: ~/.local/state/gdctl/ (or $XDG_STATE_HOME/gdctl).',
    'For machine discovery: `gdctl commands`.',
  ]
  emitText(lines.join('\n'))
}

export async function runCli(argv) {
  const { flags, positionals, rest } = parseArgv(argv)
  PRETTY = !!flags.pretty
  try {
    if (flags.version || positionals[0] === 'version') {
      emit({ ok: true, name: 'gdctl', version: VERSION })
      return
    }
    if (!positionals.length) {
      showHelp()
      return
    }
    if (flags.help || positionals[0] === 'help') {
      showHelp(positionals[0] === 'help' ? positionals[1] : positionals[0])
      return
    }
    const cmd = positionals[0]
    switch (cmd) {
      case 'commands':
        emit(COMMANDS)
        return

      case 'use': {
        const arg = positionals[1]
        if (!arg) throw new CtlError('USAGE', 'Missing project path', 'Usage: gdctl use <dir>')
        const project = projectDirFromArg(arg)
        const state = loadState()
        state.defaultProject = project
        saveState(state)
        emit({ ok: true, defaultProject: project })
        return
      }

      case 'install': {
        const project = resolveProject(flags, loadState())
        const autoload = ensureAutoload(project)
        emit({ ok: true, project, autoload })
        return
      }

      case 'run': {
        const state = loadState()
        const project = resolveProject(flags, state)
        const port = optValue(flags, 'port') === undefined ? undefined : parsePortNumber(optValue(flags, 'port'))
        const result = await runProject({
          project,
          godot: optValue(flags, 'godot'),
          port,
          timeoutMs: getTimeout(flags, 30000),
          scene: optValue(flags, 'scene') || null,
          debug: !!flags.debug,
          headless: !!flags.headless,
          noDisplayDetect: !!flags.no_display_detect,
        })
        if (flags.headless && result && result.ok && result.headless !== true) {
          const note = 'existing instance was adopted but is not known to be headless; stop it and run with --headless again to launch a headless instance'
          result.note = result.note ? `${result.note}; ${note}` : note
        }
        emit(result)
        return
      }

      case 'status': {
        const project = resolveProject(flags, loadState())
        const port = optValue(flags, 'port') === undefined ? undefined : parsePortNumber(optValue(flags, 'port'))
        const result = await statusProject(project, { port })
        emit(result)
        return
      }

      case 'stop': {
        const project = resolveProject(flags, loadState())
        const result = await stopProject(project, { timeoutMs: getTimeout(flags, 4000) })
        emit(result)
        return
      }

      case 'instances':
        emit(listInstances())
        return

      case 'logs': {
        const project = resolveProject(flags, loadState())
        const result = logsProject(project, { tail: optValue(flags, 'tail') || 100 })
        emit(result)
        return
      }

      case 'cmd': {
        const command = positionals[1]
        if (!command) throw new CtlError('USAGE', 'Missing bridge command', 'Usage: gdctl cmd <command> [--params <json>]')
        const params = loadParams(flags)
        const port = targetPortForCommand(flags)
        const resp = await request(port, command, params, getTimeout(flags, 20000))
        emit(resp, resp && resp.error ? 1 : 0)
        return
      }

      case 'eval': {
        let code
        if (flags.code !== undefined) code = optValue(flags, 'code')
        else if (flags.file !== undefined) code = readInput(optValue(flags, 'file'))
        else if (positionals[1] !== undefined) code = positionals[1]
        if (code === undefined || code === '') {
          throw new CtlError('MISSING_CODE', 'No code provided', 'Use --code, --file <path|->, or pass code as the positional argument.')
        }
        const port = targetPortForCommand(flags)
        const resp = await request(port, 'eval', { code }, getTimeout(flags, 20000))
        if (!resp || resp.error || resp.success === false) {
          throw new CtlError('EVAL_FAILED', (resp && (resp.error || resp.next)) || 'eval failed', undefined, { response: resp })
        }
        emit({ ok: true, result: resp.result === undefined ? null : resp.result })
        return
      }

      case 'screenshot': {
        const port = targetPortForCommand(flags)
        const tracked = trackedInstanceByPort(port)
        if (tracked && tracked.headless === true) {
          throw new CtlError(
            'HEADLESS_NO_SCREENSHOT',
            'This managed instance runs headless, so it has no rendered viewport to capture.',
            'Stop it and start again without --headless to capture screenshots; headless instances support cmd/eval/op.',
            { project: tracked.project, port, pid: tracked.pid },
          )
        }
        const resp = await request(port, 'screenshot', {}, getTimeout(flags, 30000))
        if (!resp || resp.error || !resp.success || !resp.data) {
          throw new CtlError(
            'SCREENSHOT_FAILED',
            (resp && resp.error) || 'screenshot returned no data',
            'Screenshots need a rendered window; a headless instance (`gdctl run --headless`) cannot produce one. Restart with `gdctl run` for a visible viewport.',
            { response: resp },
          )
        }
        const out = optValue(flags, 'out') || shotPath()
        const outAbs = path.resolve(out)
        fs.mkdirSync(path.dirname(outAbs), { recursive: true })
        const buf = Buffer.from(resp.data, 'base64')
        fs.writeFileSync(outAbs, buf)
        emit({ ok: true, path: outAbs, width: resp.width, height: resp.height, bytes: buf.length })
        return
      }

      case 'op': {
        const project = resolveProject(flags, loadState())
        const godot = resolveGodot(optValue(flags, 'godot'))
        const operation = positionals[1] || optValue(flags, 'operation')
        if (!operation) throw new CtlError('USAGE', 'Missing operation', 'Usage: gdctl op <operation> [--params <json>]')
        const params = loadParams(flags)
        const result = await runOperation({
          godot,
          project,
          operation,
          params,
          timeoutMs: getTimeout(flags, 60000),
          detectDisplay: !flags.no_display_detect,
          raw: !!flags.raw,
        })
        emit(result, result.ok ? 0 : 1)
        return
      }

      case 'check': {
        const project = resolveProject(flags, loadState())
        const godot = resolveGodot(optValue(flags, 'godot'))
        const script = positionals[1] || optValue(flags, 'script')
        if (!script) throw new CtlError('USAGE', 'Missing script path', 'Usage: gdctl check <res://path.gd | relative.gd>')
        const result = await validateScript({
          godot,
          project,
          scriptArg: script,
          timeoutMs: getTimeout(flags, 60000),
          detectDisplay: !flags.no_display_detect,
        })
        emit(result, result.ok ? 0 : 1)
        return
      }

      case 'headless': {
        const project = resolveProject(flags, loadState())
        const godot = resolveGodot(optValue(flags, 'godot'))
        const script = optValue(flags, 'script')
        const scene = optValue(flags, 'scene')
        const quitAfter = optValue(flags, 'quit_after')
        const args = ['--headless', '--path', project]
        if (script) args.push('--script', script)
        if (scene) {
          if (script) throw new CtlError('USAGE', 'Use either --script or --scene for gdctl headless, not both.')
          args.push(scene)
        }
        if (quitAfter !== undefined) {
          const n = Number(quitAfter)
          if (!Number.isInteger(n) || n < 0) throw new CtlError('BAD_ARGS', `Invalid --quit-after: ${quitAfter}`)
          args.push('--quit-after', String(n))
        } else if (!script && rest.length === 0) {
          args.push('--quit-after', '2')
        }
        if (rest.length) args.push(...rest)
        const cap = await runGodotCapture({
          godot,
          project,
          args,
          timeoutMs: getTimeout(flags, 60000),
          detectDisplay: !flags.no_display_detect,
        })
        const ok = cap.exitCode === 0 && !cap.timedOut && !cap.spawnError
        emit(
          {
            ok,
            exitCode: cap.exitCode,
            elapsedMs: cap.elapsedMs,
            ...(cap.timedOut ? { timedOut: true } : {}),
            ...(cap.spawnError ? { spawnError: cap.spawnError } : {}),
            stdout: cap.stdout,
            stderr: cap.stderr,
          },
          ok ? 0 : 1,
        )
        return
      }

      case 'version':
        emit({ ok: true, name: 'gdctl', version: VERSION })
        return

      default:
        throw new CtlError('UNKNOWN_COMMAND', `Unknown command: ${cmd}`, 'Run `gdctl help` or `gdctl commands`.')
    }
  } catch (err) {
    emit(errorPayload(err), 1)
  }
}
