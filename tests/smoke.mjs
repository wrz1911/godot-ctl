#!/usr/bin/env node
// End-to-end smoke test for gdctl. Linux + Godot 4.x required.
// Copies tests/fixture_project into a temp dir and uses an isolated state home,
// so it never touches the real ~/.local/state/gdctl state.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const bin = path.join(root, 'bin', 'gdctl.mjs')
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'gdctl-smoke-'))
const project = path.join(tmpRoot, 'fixture')
const stateHome = path.join(tmpRoot, 'state')
fs.cpSync(path.join(root, 'tests', 'fixture_project'), project, { recursive: true })
const env = { ...process.env, XDG_STATE_HOME: stateHome }
let started = false
let passed = 0
let guiPid = null
let headlessPid = null

function processAlive(pid) {
  if (!pid) return false
  try {
    process.kill(pid, 0)
  } catch {
    return false
  }
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8')
    const state = stat.slice(stat.lastIndexOf(')') + 2).split(/\s+/)[0]
    return state !== 'Z' && state !== 'X'
  } catch {
    return true
  }
}

function invoke(args, opts = {}) {
  const proc = spawnSync(process.execPath, [bin, ...args], {
    encoding: 'utf8',
    env,
    input: opts.input,
    timeout: opts.timeout ?? 120000,
    maxBuffer: 32 * 1024 * 1024,
  })
  if (proc.error) throw proc.error
  let json = null
  try {
    json = JSON.parse(proc.stdout)
  } catch {
    /* text command */
  }
  if (opts.allowFailure) {
    if (proc.status === 0) throw new Error(`expected failure: gdctl ${args.join(' ')}\n${proc.stdout}`)
  } else if (proc.status !== 0) {
    throw new Error(`gdctl ${args.join(' ')} failed (exit ${proc.status})\nSTDOUT:\n${proc.stdout}\nSTDERR:\n${proc.stderr}`)
  }
  return { proc, json, text: proc.stdout }
}

async function step(name, fn) {
  const startedAt = Date.now()
  await fn()
  passed++
  console.log(`ok ${passed} - ${name} (${Date.now() - startedAt} ms)`)
}

try {
  await step('help / commands / version', async () => {
    const help = invoke(['--help'])
    assert.match(help.text, /gdctl/)
    const commands = invoke(['commands']).json
    assert.ok(Array.isArray(commands))
    for (const name of ['run', 'cmd', 'eval', 'op', 'check', 'headless', 'stop']) {
      assert.ok(commands.some((c) => c.name === name), `missing command ${name}`)
    }
    const version = invoke(['version']).json
    assert.equal(version.ok, true)
    assert.match(version.version, /^\d+\.\d+\.\d+$/)
  })

  await step('install autoload + register in project.godot', async () => {
    const r = invoke(['install', '--project', project]).json
    assert.equal(r.ok, true)
    assert.equal(r.autoload.status, 'fixed')
    assert.ok(fs.existsSync(path.join(project, 'autoload', 'mcp_interaction_server.gd')))
    const projectFile = fs.readFileSync(path.join(project, 'project.godot'), 'utf8')
    assert.match(projectFile, /McpInteractionServer="\*res:\/\/autoload\/mcp_interaction_server\.gd"/)
  })

  await step('check valid + invalid GDScript', async () => {
    const good = invoke(['check', 'main.gd', '--project', project]).json
    assert.equal(good.ok, true)
    assert.equal(good.valid, true)
    const badFile = path.join(project, 'bad.gd')
    fs.writeFileSync(badFile, 'extends Node\nfunc broken(:\n\tpass\n')
    const bad = invoke(['check', 'bad.gd', '--project', project], { allowFailure: true })
    assert.equal(bad.json.ok, false)
    assert.equal(bad.json.valid, false)
    assert.equal(bad.json.errorCount, 1)
    assert.match(bad.json.errors[0].file, /bad\.gd$/)
    assert.ok(bad.json.errors[0].line >= 1)
  })

  await step('headless static op read_scene', async () => {
    const r = invoke(['op', 'read_scene', '--params', '{"scene_path":"res://main.tscn"}', '--project', project]).json
    assert.equal(r.ok, true)
    assert.ok(r.result && typeof r.result === 'object')
    assert.equal(r.exitCode, 0)
  })

  await step('headless project run', async () => {
    const r = invoke(['headless', '--project', project, '--quit-after', '2']).json
    assert.equal(r.ok, true)
    assert.equal(r.exitCode, 0)
    assert.match(r.stdout, /FIXTURE_READY/)
    assert.doesNotMatch(r.stderr, /Failed to listen/)
  })

  await step('run (GUI) + status + cmd + eval + screenshot', async () => {
    const run = invoke(['run', '--project', project]).json
    assert.equal(run.ok, true)
    assert.equal(run.managed, true)
    assert.equal(run.external, false)
    assert.ok(Number.isInteger(run.port))
    started = true
    guiPid = run.pid

    const status = invoke(['status', '--project', project]).json
    assert.equal(status.live.state, 'identified')
    assert.equal(status.live.tokenMatches, true)
    assert.equal(status.instance.token, undefined, 'token should be redacted in output')

    const evalResult = invoke(['eval', '--project', project, '--code', 'return get_tree().current_scene.call("hello", "gdctl")']).json
    assert.equal(evalResult.ok, true)
    assert.equal(evalResult.result, 'hello gdctl')

    const stdinEval = invoke(['eval', '--project', project, '--file', '-'], { input: 'return 6 * 7\n' }).json
    assert.equal(stdinEval.result, 42)

    const tree = invoke(['cmd', 'get_scene_tree', '--project', project]).json
    assert.equal(tree.success, true)
    assert.equal(tree.tree.name, 'root')

    const shot = path.join(tmpRoot, 'shot.png')
    const screenshot = invoke(['screenshot', '--project', project, '--out', shot]).json
    assert.equal(screenshot.ok, true)
    const png = fs.readFileSync(shot)
    assert.ok(png.length > 100)
    assert.deepEqual([...png.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47])

    const again = invoke(['run', '--project', project]).json
    assert.equal(again.reused, true)
    assert.equal(again.pid, run.pid)

    const headlessAttempt = invoke(['run', '--headless', '--project', project]).json
    assert.equal(headlessAttempt.headless, false)
    assert.match(headlessAttempt.note || '', /not known to be headless/)

    invoke(['use', project]).json
    const defaulted = invoke(['eval', '--code', 'return "default-project"']).json
    assert.equal(defaulted.result, 'default-project')
  })

  await step('stop managed instance + clean state', async () => {
    const stopped = invoke(['stop', '--project', project]).json
    assert.equal(stopped.ok, true)
    assert.equal(stopped.stopped, true)
    started = false
    assert.equal(processAlive(guiPid), false, 'managed GUI process must be gone after stop')
    const instances = invoke(['instances']).json
    assert.ok(!instances.instances.some((i) => i.project === project))
  })

  await step('managed headless instance: cmd/eval work, screenshot has a clear error', async () => {
    const run = invoke(['run', '--headless', '--project', project]).json
    assert.equal(run.ok, true)
    assert.equal(run.managed, true)
    assert.equal(run.headless, true)
    started = true
    headlessPid = run.pid

    const status = invoke(['status', '--project', project]).json
    assert.equal(status.instance.headless, true)
    assert.equal(status.live.state, 'identified')

    const display = invoke(['eval', '--project', project, '--code', 'return DisplayServer.get_name()']).json
    assert.equal(display.ok, true)
    assert.equal(display.result, 'headless')

    const tree = invoke(['cmd', 'get_scene_tree', '--project', project]).json
    assert.equal(tree.success, true)

    const reused = invoke(['run', '--headless', '--project', project]).json
    assert.equal(reused.reused, true)
    assert.equal(reused.headless, true)

    const shot = invoke(['screenshot', '--project', project, '--out', path.join(tmpRoot, 'hl.png')], { allowFailure: true })
    assert.equal(shot.json.ok, false)
    assert.equal(shot.json.error.code, 'HEADLESS_NO_SCREENSHOT')

    const stopped = invoke(['stop', '--project', project]).json
    assert.equal(stopped.ok, true)
    assert.equal(stopped.stopped, true)
    started = false
    assert.equal(processAlive(headlessPid), false, 'managed headless process must be gone after stop')
  })

  console.log(`\n${passed} smoke steps passed`)
} finally {
  if (started) {
    try {
      spawnSync(process.execPath, [bin, 'stop', '--project', project], { env, encoding: 'utf8', timeout: 30000 })
    } catch {
      /* best effort */
    }
  }
  fs.rmSync(tmpRoot, { recursive: true, force: true })
}
