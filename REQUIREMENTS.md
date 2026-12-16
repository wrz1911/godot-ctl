# gdctl 项目需求

状态：生效中（2026-12-16）  
适用于：`/home/wrz/dsh/godot-ctl`（命令 `gdctl`）

## 1. 核心目标

把 Agent 操控 Godot 4 项目时**已经确定、反复出现**的复杂/繁琐操作，固化成**一次调用即可完成、结果可被机器判定**的接口。优化目标是 Agent 的执行效率、确定性和可验证性，不是人类 CLI 体验。

## 2. 使用者与维护者

- **主要使用者、设计者、维护者：Agent 本身**（通过 bash / DSH 等非交互工具调用和迭代）。人类只看结果与边界，不参与日常操作。
- **不关心人类易用性**：交互式提示、漂亮 TUI、向导、人类可读配置面板、跨平台 shell 体验、DSH 插件/任务中心/Web UI 都不在需求内。
- **功能由 Agent 自主迭代**：在真实使用中发现需求或更好的方法，由 Agent 自行设计、实现、验证；不需要人类逐项确认。仅当涉及范围变化、权限/外部依赖变化、或需要人类判断的取舍时才确认。
- 人类文档（README 等）只需足够让下一轮 Agent 快速恢复上下文，不作为产品体验来打磨。

## 3. 功能需求（必须维持）

- **非交互**：每个操作一次进程调用完成，不依赖 TTY；不向 stdin 等待人类输入。
- **机器可读**：数据命令输出 JSON；错误为固定结构，退出码可靠；大块数据（截图等）落盘并返回路径。
- **复杂输入走文件/stdin**：长 GDScript、参数 JSON 可用 `--file -` / `--params-file -` 传入，避免 shell 引号问题。
- **一次性封装**：恢复项目、启动或接管实例、等待桥就绪、端口回退、状态记录、进程清理合并为单个命令；调用方不手工轮询。
- **状态与路由**：记录项目 → 端口/PID/归属/日志；后续命令按项目自动路由；默认项目可用 `gdctl use` 设置。
- **完整控制面**：原始桥命令透传、`eval`、`op`（无头静态操作）、`check`（GDScript 编译检查）、`headless` 运行、`screenshot`、`logs`、`stop`。
- **安全不变量**：
  - 只停止自己启动且 token/PID 匹配的实例；外部启动的实例明确拒绝停止。
  - `stop` 不能把“桥端口关闭”当作进程已退出：必须等待 PID 真正消失；桥不响应时用 `/proc/<pid>/environ` 的 token 验证归属。
  - 只绑定 `127.0.0.1`；不把 token 打印到常规输出。
  - `run` 只写目标项目的 `autoload/mcp_interaction_server.gd` 和 `project.godot` 的 `[autoload]` 行。显式 `op` 写操作按操作本身修改项目。
- **无头优先**：不需要画面的操作不依赖显示器；一次性 headless 运行不抢占 GUI 实例的端口。
- **无窗口托管实例**：`run --headless` 提供可长驻、可通过 `cmd`/`eval` 控制的无窗口实例；截图不可用，必须返回明确错误（`HEADLESS_NO_SCREENSHOT`）而不是含糊失败。
- **错误可恢复**：失败时返回日志路径/尾部、stdout/stderr、端口和 PID 等足够继续排查的信息。

## 4. 演化与验收

- 只有**已经重复出现且流程已确定**的操作，才固化为命令/参数/默认行为；不做投机性抽象，不预先堆功能。
- 每新增或修改一个命令，必须同步：
  1. `src/cli.mjs` 的 commands 目录；
  2. README/需求相关说明；
  3. 至少一条 smoke 测试；
  4. 实际运行通过。
- 测试必须使用临时项目副本 + 独立 `XDG_STATE_HOME`，结束后停止托管实例并清理。
- 以本机环境（Arch Linux / KDE Wayland、当前 Godot/Node 工具链）为准；不为未验证的平台增加兼容分支。
- 功能取舍、迭代方案由 Agent 自主决定并直接执行，出问题由 Agent 自己修。
- 上游能力的合并/舍弃/替代决定记录在 `docs/UPSTREAM-COMPARISON.md`；暂缓项只有在真实重复需求出现时才移植，不预先实现。

## 5. 明确非目标

- 修改 Godot 引擎/源码、加引擎补丁、让 Godot 项目失去可移植性。
- Windows/macOS 兼容层、DSH 插件、任务中心、Web UI、系统提示词注入、版本更新提示。
- 人类友好的交互式 CLI/TUI、向导、营销或社区发行。
- 重新实现 MCP 协议（当前需要的是更直接的 CLI 通道）。
- 无必要地保留上游所有工具；只保留实际用到或明确需要的。

## 6. 当前落点

- CLI 源码：`src/*.mjs`，入口 `bin/gdctl.mjs`。
- Godot 侧（上游 MIT 文件）：`godot/mcp_interaction_server.gd`、`godot/godot_operations.gd`、`godot/validate_script.gd`。
- 状态/日志/截图：`$XDG_STATE_HOME/gdctl/`（默认 `~/.local/state/gdctl/`）。
- 上游能力取舍记录：`docs/UPSTREAM-COMPARISON.md`。
- 上游来源与许可：[NOTICE.md](NOTICE.md)、[LICENSE](LICENSE)；使用说明：[README.md](README.md)；项目记忆：[AGENTS.md](AGENTS.md)。
