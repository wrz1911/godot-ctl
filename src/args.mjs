// Tiny flag parser for agent-friendly invocations:
//   gdctl <command> [positionals...] [--flag value | --flag=value | --bool] [-- rest...]
// Keys with hyphens become underscores.
const BOOLEAN = new Set([
  'pretty',
  'json',
  'help',
  'version',
  'debug',
  'force',
  'headless',
  'raw',
  'no_display_detect',
])

export function parseArgv(argv) {
  const flags = Object.create(null)
  const positionals = []
  const rest = []
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--') {
      rest.push(...argv.slice(i + 1))
      break
    }
    if (a === '-h') {
      flags.help = true
      continue
    }
    if (a === '-v') {
      flags.version = true
      continue
    }
    if (a.startsWith('--')) {
      let key = a.slice(2)
      let val
      const eq = key.indexOf('=')
      if (eq >= 0) {
        val = key.slice(eq + 1)
        key = key.slice(0, eq)
      }
      key = key.replaceAll('-', '_')
      if (eq >= 0) {
        flags[key] = val
        continue
      }
      if (BOOLEAN.has(key)) {
        flags[key] = true
        continue
      }
      const next = argv[i + 1]
      if (next !== undefined && (next === '-' || !next.startsWith('-'))) {
        flags[key] = next
        i++
      } else {
        flags[key] = true
      }
      continue
    }
    positionals.push(a)
  }
  return { flags, positionals, rest }
}
