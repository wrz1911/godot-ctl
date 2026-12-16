# gdctl

`gdctl` 是一个**给 agent / 脚本用的 Linux 命令行工具**，用来启动、探测并实时操控一个运行中的 Godot 4 项目：发命令、执行 GDScript、截图、做 headless 场景/脚本操作、看日志、安全地停止进程。

**仓库：** <https://github.com/wrz1911/godot-ctl>  
**状态：** v0.2.0；功能随实际开发进展持续更新。  
**当前实测平台：** Arch Linux + KDE Wayland（Godot 4.8、Node 26）。其他平台未测试；本 CLI 不支持 Windows/macOS。

> 需求定义见 [REQUIREMENTS.md](REQUIREMENTS.md)：这个工具的主要使用者、设计者和维护者都是 Agent 本身；不追求人类 CLI 易用性，功能按实际需要由 Agent 自行发现、实现和迭代。
>
> 上游能力的合并/舍弃/替代记录见 [docs/UPSTREAM-COMPARISON.md](docs/UPSTREAM-COMPARISON.md)。
>
> 原始桥协议（请求格式、已验证调用、108 个命令名）见 [docs/BRIDGE-PROTOCOL.md](docs/BRIDGE-PROTOCOL.md)。

它是 [Smalldy/godot-bridge](https://github.com/Smalldy/godot-bridge) 的 fork（MIT），但去掉了 DSH 插件、浏览器界面、系统提示注入、任务中心和 Windows 适配，重新写成了非交互、JSON 输出、可被 shell 单次调用的独立 CLI。Godot 侧的游戏内 TCP 服务器仍使用上游/`godot-mcp` 的 GDScript（见 [NOTICE.md](NOTICE.md)）。

## Agent 快速上手

没有构建步骤、没有 npm 依赖，也不需要安装 DSH 插件；拿到源码就能用。需要本机有 Node.js ≥ 20 和 Godot 4（当前只在 Arch Linux 实测）。

1. 拉取并进入仓库：
   ```bash
   git clone https://github.com/wrz1911/godot-ctl.git
   cd godot-ctl
   ```
2. 确认环境：`node --version`、`godot --version`。若 `godot` 不在 PATH，后续命令加 `--godot <path>` 或设置 `GDCTL_GODOT`。
3. 自发现：`node bin/gdctl.mjs --help`、`node bin/gdctl.mjs commands`。想直接敲 `gdctl` 就加软链接：
   ```bash
   ln -sfn "$(pwd)/bin/gdctl.mjs" ~/.local/bin/gdctl
   ```
4. 控制任意 Godot 项目（`run` 会自动给目标项目安装/更新桥接 autoload，并登记到 `project.godot`）：
   ```bash
   gdctl run --project /path/to/game --pretty
   gdctl cmd get_scene_tree --project /path/to/game
   gdctl eval --project /path/to/game --code 'return get_tree().current_scene.name'
   gdctl screenshot --project /path/to/game --out /tmp/shot.png
   gdctl stop --project /path/to/game
   ```
   纯无头/无窗口：`gdctl run --headless --project /path/to/game`。没有软链接时把 `gdctl` 换成 `node bin/gdctl.mjs`。
5. 要改代码或新增命令，先读 [AGENTS.md](AGENTS.md)、[REQUIREMENTS.md](REQUIREMENTS.md)、[docs/UPSTREAM-COMPARISON.md](docs/UPSTREAM-COMPARISON.md)；改完跑 `node tests/smoke.mjs`。

## 目标

- 让 Agent 在 Linux 上把 Godot 4 的重复、繁琐控制流程变成**一次调用接口**：启动/接管、命令、eval、截图、headless、脚本检查、停止。
- 只做控制层：不改 Godot 引擎，不破坏 Godot 项目原有的跨平台/可移植性。
- 功能随实际开发进展持续更新；只有反复出现且已经跑通的流程才会沉淀为命令、参数或默认行为。
- 不追求人类 CLI/UI 体验、不追求 Windows/macOS 兼容；当前只面向 Arch Linux 上的 Agent 使用场景。

## 上游协议与使用了什么

- **保留上游协议**：Godot 侧继续使用上游的三个 GDScript（`mcp_interaction_server.gd`、`godot_operations.gd`、`validate_script.gd`），autoload 名仍为 `McpInteractionServer`，环境变量仍为 `GODOT_BRIDGE_PORT` / `GODOT_BRIDGE_TOKEN` / `GODOT_BRIDGE_DEBUGGER`；TCP 请求/响应格式、默认端口 9090、原始命令名都没有改。
- **用了什么**：Godot 引擎（本机 4.8）、Node.js 内置模块（CLI 无第三方依赖）、上游 GDScript（MIT；上游注明其来源于 [godot-mcp](https://github.com/tugcantopaloglu/godot-mcp)），以及从上游借鉴/改写的少量逻辑（`project.godot` section 编辑等，见 [NOTICE.md](NOTICE.md)）。
- **新写的部分**：`bin/gdctl.mjs` 与 `src/*.mjs` 的独立 CLI、状态与所有权管理、Linux 显示环境补齐、无窗口托管实例、进程清理、隔离测试。
- **许可**：上游 `LICENSE` 原样保留；本 fork 新增代码/文档为 MIT；第三方脚本的完整许可文本在 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)（见 [NOTICE.md](NOTICE.md)）。

## 边界

- **只做控制层，不改引擎**：不修改 Godot 源码、不加引擎补丁、不改 Godot 自己的跨平台性。
- **游戏项目仍然是普通、可移植的 Godot 项目**：往项目里写的只有 `autoload/mcp_interaction_server.gd` 和 `project.godot` 的 `[autoload]` 一行；其余全是标准 Godot 文件。
- **Linux 专属的只有本 CLI**：自动补 Wayland/X11/D-Bus 环境变量、POSIX 进程组管理、`~/.local/bin`、PATH 里的 `godot`。不做 Windows/macOS 兼容层。
- 没有 DSH 依赖：不需要安装/重启 DSH，不会给会话注入系统提示词；从任何 shell 直接调用 `gdctl` 即可。若调用环境带有限制文件写入的沙箱，Godot 写 `user://` 可能被拦（上游踩过的坑），需要给 Godot/该 CLI 足够权限。

## 环境与验证

实测环境：**Arch Linux + KDE Wayland**（Godot 4.8、Node 26.15.0）。目前只在 Arch Linux 实测，其他发行版/平台未测试。

- Node `v26.15.0`（package 要求 `>=20`）
- Godot `/usr/bin/godot` `4.8.stable.arch_linux.6b1d9928d`
- `node tests/smoke.mjs` → **8/8 steps passed**：
  help/commands/version、autoload 安装、GDScript 检查（有效 + 语法错误）、`op read_scene`、headless 运行、GUI 启动 + `status` + `cmd get_scene_tree` + `eval` + stdin eval + `screenshot` + 归属校验 + 默认项目、`stop` 清理、**无窗口托管实例（`run --headless`）+ eval/cmd + 截图拒绝**。
- 额外手工验证：并行两个项目（9090 被占时自动 9091）；手动启动的“编辑器式”外部实例会被接管（`managed:false`），`gdctl stop` 拒绝杀它；`eval` 能修改场景节点并用 `get_tree().quit()` 优雅退出外部实例；`run --headless` 下 `DisplayServer.get_name()` 返回 `headless`，`cmd`/`eval` 正常，`screenshot` 明确报错。

安装到 PATH（在仓库根目录执行）：

```bash
ln -sfn "$(pwd)/bin/gdctl.mjs" ~/.local/bin/gdctl
```

也可以直接 `node ./bin/gdctl.mjs ...`。

## 使用

最简单的流程：

```bash
gdctl run --project /path/to/your-godot-project --pretty
gdctl status --project /path/to/your-godot-project --pretty
gdctl cmd get_scene_tree --project /path/to/your-godot-project
gdctl eval --project /path/to/your-godot-project \
  --code 'return get_tree().current_scene.name' --pretty
gdctl screenshot --project /path/to/your-godot-project --out /tmp/shot.png
gdctl logs --project /path/to/your-godot-project --tail 40
gdctl stop --project /path/to/your-godot-project --pretty
```

`--project` 可以省：优先 `$GDCTL_PROJECT`；其次从当前目录向上找 `project.godot`；再其次用 `gdctl use <dir>` 保存的默认项目（在脚本/agent 里很方便）。

复杂代码和参数走文件或 stdin，避免 shell 引号地狱：

```bash
gdctl eval --project . --file - <<'GD'
var label = get_tree().current_scene.get_node("Label")
label.text = "changed by gdctl"
return label.text
GD

printf '{"scene_path":"res://main.tscn"}\n' | \
  gdctl op read_scene --project . --params-file - --pretty
```

其他常用：

```bash
gdctl check main.gd --project . --pretty
gdctl headless --project . --quit-after 2 --pretty
gdctl headless --project . -- --export-release "Linux" /tmp/game.x86_64
gdctl use /path/to/project
gdctl commands          # 机器可读的命令目录
gdctl help run
```

### 无窗口托管模式

`run --headless` 启动的实例不创建窗口，但桥接、`cmd`、`eval` 都可用（静态 `op` 本来就不依赖它），适合纯逻辑/数据驱动的控制循环：

```bash
gdctl run --headless --project . --pretty
gdctl eval --project . --code 'return DisplayServer.get_name()'   # "headless"
gdctl cmd get_scene_tree --project .
gdctl stop --project .
```

- 和 `gdctl headless` 的区别：后者是一次性批量运行，返回 stdout/stderr 后就结束；`run --headless` 是**长驻托管实例**，可以持续接命令。
- 没有渲染视口，`screenshot` 会返回 `HEADLESS_NO_SCREENSHOT`；外部启动、状态无法判定模式的实例会返回 `SCREENSHOT_FAILED` 并带解释。
- 如果项目已有同项目实例在跑，`run` 仍会接管它；`--headless` 只是启动期望。接管到的实例不是 headless（或模式未知）时，输出会带 note 提醒。

### 命令速查

| 命令 | 作用 |
|---|---|
| `run` | 启动项目；若已有同项目实例则接管/reuse，否则启动托管进程并等待桥接端口；`--headless` 无窗口运行 |
| `status` | 显示状态文件里的实例 + 实时 `get_instance_info` 探测；不输出 token |
| `stop` | 优雅 `eval get_tree().quit()` 后等待 PID 真正消失，必要时 POSIX 进程组 SIGTERM/SIGKILL；桥不响应时用 `/proc/<pid>/environ` 的 token 校验归属；拒绝外部实例 |
| `cmd <command>` | 直连 TCP，发送原始桥命令并输出原始 JSON 响应 |
| `eval` | 在运行中游戏里执行 GDScript（代码被包装成函数，需用 `return`） |
| `screenshot` | 截取运行中游戏的视口，写成 PNG 文件（默认在 state 目录的 `shots/`） |
| `op <operation>` | 无头静态操作：`read_scene`、`modify_node`、`create_scene` 等（上游 `godot_operations.gd`） |
| `check <script.gd>` | 无头编译检查 GDScript，返回 file:line 错误 |
| `headless` | 一次性无头运行项目/脚本，返回 stdout/stderr 后退出；`--` 后的参数直通 Godot |
| `install` | 只安装/更新项目里的桥接 autoload，不启动 |
| `logs` | 查看托管实例日志尾部 |
| `instances` | 列出状态文件中的所有实例、默认项目、状态文件位置 |
| `use` | 设置默认项目 |
| `commands` | 输出命令目录 JSON |
| `version` / `help` | 版本与帮助 |

### 输出与参数约定

- 除 `help` 外，命令输出都是 JSON（加 `--pretty` 格式化）；`--json` 被接受，默认就是 JSON。
- 错误结构：`{"ok":false,"error":{"code":"...","message":"...","hint":"..."}}`，退出码 1。
- `cmd` 原样输出 Godot 桥的响应；如果响应带 `error`，退出码为 1。
- `eval` 成功输出 `{"ok":true,"result":...}`。
- 抓图等大块数据不会打印到 stdout；`screenshot` 只返回文件路径、宽高、字节数。
- 代码/参数来源：`--code`、`--file <path|->`、`--params '<json>'`、`--params-file <path|->`；`-` 表示 stdin。
- 通用：`--project <dir>`、`--port <n>`、`--timeout <ms>`、`--godot <path>`、`--pretty`、`--no-display-detect`。
  - Godot 路径优先级：`--godot` > `$GDCTL_GODOT` > `$GODOT_BIN` > PATH 中的 `godot`。

### 端口、实例与所有权

- 目标游戏内 `McpInteractionServer` 默认监听 `127.0.0.1:9090`（GDScript 由 `GODOT_BRIDGE_PORT` 决定，只绑回环）。
- `run` 先在状态里查记录端口：**同一项目的实例**（即使不是 gdctl 启动的，比如编辑器 F5）会被接管，不重复启动；如果端口被其他项目占用，自动尝试 9091..9100。
- gdctl 启动的实例在环境里注入随机 token；`status`/`stop` 用它和 pid 判断所有权。`stop` 只杀自己管理且 token/pid 匹配的进程；外部实例拒绝并提示。
- 上游的 `GODOT_BRIDGE_*` 环境变量和 autoload 名称保持不变，以便直接复用其 GDScript；这是唯一保留的“兼容性”。
- 无头一次性命令（`op`、`check`、`headless`）也会加载 autoload，但 CLI 会给它们一个临时空闲端口，避免和正在跑的游戏抢 9090。
- 已知边界（来自上游代码）：`get_instance_info` 的 token 用于区分实例归属，不是每条命令的鉴权；TCP 只绑定 `127.0.0.1`，同一机器上的其他本地进程理论上能连上。

### 会写入什么

- 目标项目的 `autoload/mcp_interaction_server.gd`：不存在则复制，内容落后会覆盖（上游的 vendored 文件，大小 192 KB）。
- 目标项目的 `project.godot`：仅在 `[autoload]` 缺少 `McpInteractionServer` 时添加一行。
- `gdctl op` 里的写操作（例如 `modify_node`、`save_scene`）会按操作本身修改目标项目——这属于你显式调用的操作。
- gdctl 自身状态：`~/.local/state/gdctl/state.json`（或 `$XDG_STATE_HOME/gdctl`），日志 `logs/`，截图默认 `shots/`。

### 状态与日志

```json
{
  "version": 1,
  "defaultProject": "/path/to/project",
  "instances": {
    "/path/to/project": {
      "project": "/path/to/project",
      "port": 9090,
      "pid": 12345,
      "managed": true,
      "external": false,
      "engine": "4.8-stable (arch_linux)",
      "scene": null,
      "debug": false,
      "godotPath": "/usr/bin/godot",
      "logPath": ".../logs/project-xxxx-9090.log",
      "startedAt": "..."
    }
  }
}
```

状态文件里会保存 token 用于所有权判断，但 `status`/`instances` 的输出会把 token 隐藏。

## 已知事实与本机注意事项

- Godot 4.8 在 GDScript 编译失败时**进程退出码仍是 0**。`gdctl check` 不靠退出码，而是解析 `SCRIPT ERROR:` 行和 `(res://file:line)` 位置；无效脚本能正确得到 `{"valid":false,"errorCount":1,"errors":[{"file":"res://bad.gd","line":2,...}]}`。
- 运行中的 GUI 实例会占住 9090；`gdctl` 的 GUI 启动会自动补 `XDG_RUNTIME_DIR`、`WAYLAND_DISPLAY`（从 `/run/user/<uid>/wayland-*` 发现）、`DBUS_SESSION_BUS_ADDRESS`、必要时 `DISPLAY=:0`。在缺少这些显示环境变量的 shell 中，窗口也能正常启动（已在 Arch/KDE Wayland 实测）。
- 截图尺寸跟随窗口物理像素/缩放（480 逻辑视口在 HiDPI 下得到 720×720）。改 `project.godot` 的 stretch 设置可让画面铺满窗口。
- 需要窗口的只有默认的 `run`（GUI 模式）；`run --headless` 提供无窗口托管实例，`cmd`/`eval` 可用但 `screenshot` 返回 `HEADLESS_NO_SCREENSHOT`；`check`/`op`/`headless` 不需要显示。`DisplayServer.get_name()` 在托管 headless 实例中返回 `headless`（已实测）。
- `eval` 的代码被包进临时 GDScript 的函数里，所以顶层要用 `return`；`--debug` 启动时（`-d`）桥会禁用 eval，这是上游的 debugger 保护。
- 项目路径比较前会做 realpath 规范化；Godot 上报的 `project_abs` 带尾斜杠，已兼容。
- 在受限的文件沙箱里由 shell 直接起 Godot 可能因 `user://` 写入被拒而崩溃（上游 issue）；本 CLI 自己用 Node spawn 起 Godot，请确保它有权限写 `user://`。

## 开发与测试

```bash
cd /path/to/godot-ctl
node --check src/*.mjs
node tests/smoke.mjs       # 需要本机有 Godot；会开一次 GUI 窗口后自动关闭
```

- 测试用 `tests/fixture_project/`，复制到临时目录并隔离 `XDG_STATE_HOME`，不会污染真实状态或 fixture。
- 手工测试示例与结果见 git 历史和 README 的“环境与验证”。

## 许可与来源

- 上游：[Smalldy/godot-bridge](https://github.com/Smalldy/godot-bridge)（MIT，commit `5d89711`，v0.3.0）。
- Godot 侧三个 GDScript（`godot/mcp_interaction_server.gd`、`godot_operations.gd`、`validate_script.gd`）原样取自上游，而上游注明它们取自 [tugcantopaloglu/godot-mcp](https://github.com/tugcantopaloglu/godot-mcp)（MIT）。
- 上游 `LICENSE` 原样保留；新的 CLI、测试、文档为 MIT。详见 [NOTICE.md](NOTICE.md) 与 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
- 本项目与上游作者、Godot 项目无关联，未获其背书。
