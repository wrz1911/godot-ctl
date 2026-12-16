# 上游能力盘点与取舍

记录日期：2026-12-16  
上游：`Smalldy/godot-bridge` v0.3.0，main @ `5d8971136e8d`，MIT（`LICENSE`/`NOTICE.md` 已保留）  
本仓库：`godot-ctl`，命令 `gdctl`，Linux-only 控制层

图例：**已并入**（保留能力，接口按本 CLI 重写）/ **已替代**（用更适合 agent 的方式覆盖）/ **暂缓**（没消失，等真实重复需求再移植）/ **舍弃**（不再需要，通常是因为面向人类或 DSH）

## 1. 上游 17 个 Godot 工具

| 上游工具 | 决策 | gdctl 的做法 / 理由 |
|---|---|---|
| `godot_run_project` | **已并入 + 增强** | `gdctl run`：状态文件记录、同项目接管、外部实例不杀、端口 9090→9100 自动回退；额外支持 `--headless`（无窗口托管实例，上游没有） |
| `godot_stop_project` | **已并入 + 可靠性增强** | `gdctl stop`：先 `eval get_tree().quit()` 优雅退出，等待 PID 真正消失，必要时 POSIX 进程组 `SIGTERM/SIGKILL`；桥不可达时用 `/proc/<pid>/environ` 的 token 校验避免误杀，外部实例拒绝 |
| `godot_command` | **已并入** | `gdctl cmd <command>` 输出原始 JSON；`gdctl eval` 作为最常用的内置便捷命令；原始桥命令仍全部透传 |
| `godot_screenshot` | **已并入 + 增强** | `gdctl screenshot` 直接写入 PNG 并返回路径/宽高/字节数，不把 base64 灌进上下文；headless 托管实例会被预检拒绝并给出明确错误 |
| `godot_run_headless` | **已并入** | `gdctl headless`：一次性批量运行（stdout/stderr/退出码），`--` 后参数直通 Godot；autoload 用临时端口不抢 GUI 的 9090 |
| `godot_headless_op` | **已并入** | `gdctl op`：透传 `godot_operations.gd`，解析 `*_JSON_START/END` 输出；参数由文件/stdin 传入 |
| `godot_validate_script` | **已并入** | `gdctl check`：独立解析 stderr 的 `SCRIPT ERROR:` 与位置（Godot 4.8 错误脚本可能 exit 0，不能靠退出码） |
| `godot_ping` | **已替代** | `gdctl status`（状态 + `get_instance_info` 身份 + token 匹配）；任意端口可用 `gdctl cmd get_instance_info --port N` |
| `godot_get_debug_output` | **已替代** | 托管实例直接写日志文件，`gdctl logs --tail N`；失败结果里带 `logPath` + `logTail`；不提供增量拉取，直接读文件更简单 |
| `godot_set_engine_path` | **已替代** | 不做持久化配置 UI；优先级 `--godot` > `$GDCTL_GODOT` > `$GODOT_BIN` > PATH。本机 PATH 已有 `/usr/bin/godot`，无需保存。以后多引擎环境必要时把默认 Godot 路径加进状态文件 |
| `godot_set_project_setting` | **暂缓** | 需要时再移植其 typed serializer（project.godot 的类型化值容易写错）；当前一般项目设置可直接改文件，不预置抽象 |
| `godot_manage_autoloads` | **暂缓** | 桥接 autoload 已由 `run`/`install` 管理；通用 autoload 增删等到真正需要时再加 |
| `godot_manage_input_map` | **暂缓** | 需要做输入动作时才有价值；上游有 Godot 4 键码处理，届时可移植（MIT） |
| `godot_manage_export_presets` | **暂缓** | 等第一次真正要导出时再加；`export_presets.cfg` 格式较特殊，适合移植 |
| `godot_create_script` | **暂缓** | 写文件本身是一次性简单操作；等脚本模板/方法桩重复出现再加 |
| `godot_create_project` | **暂缓** | 脚手架是一次性动作；本机已有 fixture，以后建鲸鱼娘项目时可复制模板或直接写标准 project.godot |
| `godot_export_project` | **暂缓** | 目前用 `gdctl headless -- --export-release <preset> <out>` 透传即可；如果导出成为常态再加专门命令 |

说明：暂缓项不是忘了，而是遵循“只有重复且确定的流程才固化”的规则。触发条件：一旦某项操作第二次需要手工重复、或者手改格式已经出过错，就移植对应的 MIT 代码并补 smoke 测试。当前最可能先被提升的是 `set_project_setting`/`manage_autoloads`（布置鲸鱼娘 Godot 项目时）和 `export_project`（第一次打包时）。

## 2. 上游的非工具部分

| 上游能力 | 决策 | 理由 |
|---|---|---|
| DSH 插件/工具注册（`defineTool`、`dsh.bundle`、`dsh.client`） | **舍弃** | 我需要的是能被 bash 直接调用的一次性接口，不是 DSH 会话内工具；避免安装/重启/版本耦合 |
| 浏览器半：引擎路径配置表单、任务中心面板 | **舍弃** | 面向人类的 UI，与 agent 控制闭环无关 |
| 常驻 system prompt 段落（引擎路径、启动通道、debug、归属说明） | **舍弃** | 每次会话注入长段提示词，属于上游 issue #21/#22 的负担 |
| 加载时 GitHub 更新检查 + “有更新”系统提示 | **舍弃** | 与 agent 控制无关；需要升级时由我自己检查仓库 |
| 任务中心（任务卡、worktree、文件锁、worker/reviewer/tester、`.agents/` 状态、HTTP 动作 API） | **舍弃** | 依赖 DSH Agent Teams 与浏览器 UI，属于另一层的编排；本 CLI 只提供手脚和感官 |
| DSH 0.2 兼容/fallback 解析、legacy `godotPath` 迁移 | **舍弃** | 只在 DSH 插件加载环境有意义 |
| Windows 分支（`pwsh`/`taskkill`/`cmd.exe`/`process.platform` 兼容） | **舍弃** | 本 CLI 只服务本机 Linux/KDE Wayland；Godot 项目本身仍是标准、可移植的 |
| sandbox-crash 诊断（检测 DSH 文件沙箱导致的 signal 11） | **暂缓** | 当前会话 danger-full-access，不会触发；若以后在受限 shell 下使用，再根据日志补诊断提示 |
| debug-guard（issue #13：`-d` 时 eval 拒绝、debugger trap 检测、栈帧解析） | **部分保留** | GDScript 中“debug 模式禁用 eval”的守卫保留；CLI 支持 `--debug` 透传但还没有上游的自动 trap 检测。当前闭环依赖 `check`+`logs` 定位语法错误，暂不依赖 debug 模式；需要多帧栈时再移植 |
| 上游测试框架、CI、长 changelog、覆盖率脚本 | **不复制** | 现有 8 步 smoke（真实启动 Godot）覆盖本 CLI 的控制面；上游测试绑定 DSH 服务，无法直接用 |
| 上游 `plugin/godot/*.gd` | **并入** | 原样保留三个 GDScript（MIT，来自 godot-mcp）；桥协议和 autoload 名不变 |

## 3. 本 CLI 额外新做的东西（上游没有直接对应）

- 持久化状态文件：项目 → 端口/PID/归属/日志，跨进程复用，而不是 DSH 会话内内存状态。
- 默认项目（`gdctl use`）、`--project`/`$GDCTL_PROJECT`/cwd 向上查找的项目解析。
- 所有数据命令 JSON 输出 + 固定错误结构 + 退出码；`--pretty` 可选。
- 长代码/JSON 参数通过 `--file -`/`--params-file -` 走 stdin。
- **无窗口托管实例 `run --headless`**：`cmd`/`eval` 保持可用；截图明确拒绝（`HEADLESS_NO_SCREENSHOT`）。
- DSH 后端缺失显示环境变量时的 Wayland/X11/D-Bus 自动补齐，GUI 窗口能直接起来。
- 无头一次性运行使用临时空闲端口，避免与 GUI 抢 9090 并减少 stderr 噪声。
- 截图写文件而非 base64 进上下文；`status`/`instances` 不输出 token。
- smoke 测试使用临时项目 + 隔离 `XDG_STATE_HOME`，结束后清理进程和状态。

## 4. 当前结论

- 上游最核心的控制能力没有丢：启动/接管、停止、任意命令、截图、headless 运行、静态场景操作、脚本检查、日志，都已覆盖或替代。
- 丢掉的是面向人类和 DSH 的外围层（插件注册、Web UI、系统提示、更新检查、任务中心、Windows 兼容）。
- 新增的是更贴近 agent 闭环的持久化、结构化 I/O、**无窗口托管实例**。
- 仍需记在账上的缺口：项目编辑（设置/autoload/输入映射/导出预设）、导出快捷命令、debugger guard。均按“真实重复需求”触发，不预先实现。
