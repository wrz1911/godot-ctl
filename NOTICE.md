# Attribution / fork notice

`godot-ctl` is a fork / derivative of **[godot-bridge](https://github.com/Smalldy/godot-bridge)**
by Smalldy, used under the MIT License.

- Upstream version: 0.3.0, main branch at commit `5d8971136e8d` (2026-11-29)
- Upstream license: MIT, `Copyright (c) 2026 godot-bridge contributors`
- The upstream `LICENSE` is kept verbatim in this repository as `LICENSE`.

## Vendored Godot-side files

These files are copied unmodified from upstream `plugin/` and retain upstream authorship:

- `godot/mcp_interaction_server.gd`
- `godot/godot_operations.gd`
- `godot/validate_script.gd`

Per the upstream README, those three files originate from
[godot-mcp](https://github.com/tugcantopaloglu/godot-mcp) (MIT) and are vendored by godot-bridge.
The full godot-mcp license text is reproduced in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## What changed in this fork

- New standalone, non-interactive CLI (`bin/gdctl.mjs` + `src/`) tuned for Linux / KDE Wayland
  and for agent use via shell: JSON output, file/stdin inputs, state file, PID/port routing,
  POSIX process-group cleanup.
- A few small helpers were adapted from upstream (MIT), notably the `project.godot`
  section/key editing used to register the autoload.
- No DSH dependency: no DSH tool registration, system-prompt injection, browser client,
  update notice, or task center.
- Autoload installation still writes `autoload/mcp_interaction_server.gd` and the
  `[autoload]` entry in `project.godot`; the upstream wire protocol and environment variables
  (`GODOT_BRIDGE_PORT`, `GODOT_BRIDGE_TOKEN`, `GODOT_BRIDGE_DEBUGGER`) are kept for
  compatibility with the vendored GDScript.
- New code, tests, and docs in this fork: Copyright (c) 2026 godot-ctl contributors, MIT.

This fork is not affiliated with or endorsed by the upstream author.
