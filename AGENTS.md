# AGENTS.md — gdctl project memory

## 项目定位（用户明确要求）

- 公开仓库：<https://github.com/wrz1911/godot-ctl>。
- **正式需求见 [REQUIREMENTS.md](REQUIREMENTS.md)。** 主要使用者、设计者和维护者都是 Agent 本身；不把人类 CLI 易用性作为优化目标。功能由 Agent 在真实使用中自行发现、设计、实现、验证和迭代。
- `gdctl` 的目的只是让 agent 在 **当前 Linux 环境** 下更方便地操控 Godot 引擎，不是改 Godot、不是把引擎/游戏变成平台限定。
- **不修改 Godot 引擎源码、不加引擎补丁**；写进目标项目的只有标准的 `autoload/mcp_interaction_server.gd` 和 `project.godot` 的 `[autoload]` 一行，项目仍可在其他平台正常打开。
- CLI 自身按本机环境优化：Linux / KDE Wayland、`~/.local/bin`、POSIX 进程组、Node 26、`/usr/bin/godot` 4.8。不要重新加入 Windows 兼容层、DSH 插件、任务中心、Web UI、系统提示词注入、版本更新提示。
- 保留原作者版权：`LICENSE` 不动，改动记在 `NOTICE.md`。上游 = Smalldy/godot-bridge（MIT，commit `5d8971136e8d`），Godot 脚本再源于 tugcantopaloglu/godot-mcp（MIT）。

## 已验证事实（2026-12-16，本机 Arch/KDE Wayland）

- Node v26.15.0；`/usr/bin/godot` = Godot 4.8.stable.arch_linux.6b1d9928d。
- `node tests/smoke.mjs`：8/8 steps 通过（含一次 GUI 启动 + 一次无窗口托管实例）。
- 在缺少 `WAYLAND_DISPLAY`/`DISPLAY`/`XDG_RUNTIME_DIR` 的 shell 中（本机 agent 后端），`/run/user/<uid>` 下有 `wayland-*` 和 `bus`；`src/godot.mjs:buildEnv()` 自动补齐后 GUI 正常启动。
- 上游 TCP 协议：一行 JSON `{"command":..., "params":..., "id":1}` → 一行 JSON 响应。源码事实，已实测。
- `get_instance_info` 返回 `{success,pid,port,token,project_abs,engine}`；`project_abs` 带尾斜杠，比较用 realpath。
- `_token` 在上游 GDScript 中只用于实例归属识别，不是逐命令鉴权；服务只绑 127.0.0.1。
- `eval` 参数名是 `{"code": "..."}`，代码包进函数，需要 `return`。
- `screenshot` 返回 `{success,data(base64),width,height}`。
- `godot_operations.gd` 的 `read_scene` 参数是 `{"scene_path":"res://main.tscn"}`（不是 `path`）。JSON 输出有 `*_JSON_START/END` 块，例如 `SCENE_JSON_START`。
- 协议速查在 `docs/BRIDGE-PROTOCOL.md`：`mcp_interaction_server.gd` 的 dispatch 实际注册了 **108 个命令**（之前只扫到前 80 个是不完整的）；常用命令与已验证参数见该文档。
- 上游 `validate_script.gd` 专门避免 `--check-only` 的 autoload 误报；Godot 4.8 对错误脚本仍返回 exit 0，必须解析 stderr 的 `SCRIPT ERROR:` + 位置。
- 无头一次性 Godot 也会加载 autoload 并尝试监听端口；现在 CLI 用临时空闲端口 + `GODOT_BRIDGE_TOKEN=gdctl-headless`，避免抢 9090 和噪声。
- HiDPI：480 逻辑视口测到 720×720 的截图；这是 Godot/窗口缩放，不是 bug。
- GUI 启动成功 ≈ 1.3 s（fixture 很小）；`stop` 用 `eval get_tree().quit()` 优雅退出 + POSIX 进程组兜底。
- 并行项目：9090 被占时自动用 9091；外部实例（手动 `godot --path` 模拟编辑器 F5）会被接管为 `managed:false/external:true`，`stop` 拒绝杀它。
- `run --headless`（v0.2.0 新增）：托管无窗口实例，`DisplayServer.get_name()` 返回 `headless`，`cmd`/`eval` 正常；`screenshot` 由 CLI 预检返回 `HEADLESS_NO_SCREENSHOT`。已有同项目实例会被接管，`--headless` 只是启动期望；非 headless 接管时 run 输出带 note。截图在 headless 下无法出图，这不是 bug。
- stop 可靠性（2026-12-16 修复）：曾出现“端口已关但 GUI 进程仍存活，stop 误判已退出”的 bug（smoke 测试中发现残留进程）。现在 stop 以 `/proc/<pid>/stat` 非 Z 判断存活、等待 PID 消失；桥不可达时用 `/proc/<pid>/environ` 的 GODOT_BRIDGE_TOKEN 校验归属，成功才允许终止。smoke 在 stop 后直接断言进程已消失。

## 代码结构

- `bin/gdctl.mjs`：入口；`src/cli.mjs`：参数解析、命令分发、JSON 输出。
- `src/args.mjs`：`--flag value|--flag=value|--bool`，`--` 之后原样透传。
- `src/state.mjs`：`$XDG_STATE_HOME/gdctl`（默认 `~/.local/state/gdctl`）的 state/logs/shots。
- `src/project.mjs`：项目定位、realpath、project.godot section 编辑、autoload 安装。
- `src/protocol.mjs`：TCP JSON 请求、probe、等待就绪。
- `src/godot.mjs`：Godot 定位、Linux 显示环境自动补齐、headless capture、临时端口。
- `src/instance.mjs`：run 的接管/端口选择/spawn/状态、status、stop、logs、instances。
- `src/headless.mjs`：`op` 输出标记解析、`check` 错误解析。
- `godot/`：上游三个 GDScript（尽量保持原样；若不改，不触碰）。

## 改动时的硬约束

- 不要修改 `godot/` 下 GDScript 的协议名/环境变量名，除非同步改 CLI 与测试；否则不兼容上游 autoload 的存量实例。
- 任何 `run` 逻辑必须保留：同项目接管、外部实例不杀、token+pid 校验、端口自动回退、状态持久化。
- `run --headless` 也必须走同一套接管/所有权逻辑；`screenshot` 对托管 headless 实例必须返回 `HEADLESS_NO_SCREENSHOT`，不要试图让 headless 实例截图。
- stop 必须等待 PID 真正消失（端口关闭不算退出）；桥不响应时靠 `/proc` 环境变量 token 校验，不得盲杀不匹配的 PID。
- 不要在 stdout 混入日志；结构化输出给 stdout，错误 JSON 带 code/message/hint。
- token 不进入 `status`/`instances` 的用户可见输出（状态文件内部保留）。
- 测试必须使用临时项目副本 + 独立 `XDG_STATE_HOME`，不得改真实 fixture 或真实状态；结束后必须停止托管实例。
- `op` 等显式写操作允许改项目，但 `run` 只能触碰 autoload + project.godot 的 autoload 行。

## 尚未做 / 可做

- 上游能力取舍记录在 `docs/UPSTREAM-COMPARISON.md`：暂缓项（project setting、autoload/input map/export preset 管理、create script/project、export 快捷命令、debugger guard）等真实重复需求出现再移植；原件是 MIT，保留署名。
- 还没有把鲸鱼娘 Godot 项目接进来（VRM/GLB 导入是另一件事）。
- 还没有 `export` 专门子命令（目前用 `gdctl headless -- --export-release ...`）。
- 还没有 Godot 编辑器自动化的编辑器插件；当前桥只连**运行中的游戏**（编辑器里的实时场景树/选中节点不在范围内）。
- 如以后要在 DSH 里提供一等公民工具，可基于 CLI 包一层薄适配；但用户当前只要求本机 CLI。

## 演化原则（用户 2026-12-16 明确）

- 这个项目会随开发进展“自动化进化”：**把已经确定的、反复出现的复杂/繁琐操作，沉淀为一次调用接口**。
- 遇到新需求或发现更好的方法时，由维护者（agent）自行设计、实现和验证，不必每个小需求都先问用户。
- 方便 = 对确定性流程的复用；**不预先堆功能、不做投机性抽象**。一个流程只有在被重复需要且已跑通后，才值得固化为命令/参数/默认行为。
- 每次新增或修改命令时同步：`src/cli.mjs` 的命令目录、README 相应说明、至少一条 smoke 测试；确保新接口本身是经过实测的。
- 继续遵守总边界：只增强 Linux 控制层，不改 Godot 引擎，不改变 Godot 项目的可移植性。
