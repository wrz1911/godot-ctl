# Godot 桥协议速查

权威来源：[`godot/mcp_interaction_server.gd`](../godot/mcp_interaction_server.gd)（上游 MIT，原样并入）。接口以源码为准；这里是给 agent 快速定位用的摘要。

## 传输

- TCP `127.0.0.1:<port>`，默认 `9090`，由环境变量 `GODOT_BRIDGE_PORT` 决定。
- 一行 JSON 请求，一行 JSON 响应（`\n` 分隔）。
- 请求：`{"command": "<name>", "params": { ... }, "id": 1}`；`id` 会尽量回显。
- 响应：`{"success": true, ...}` 或 `{"error": "..."}`；注意也有一些命令直接返回别的字段，先看 `_cmd_*` 实现。
- 单连接、同一时间只处理一条命令；忙时返回 `{"error": "Server busy processing another command. Try again.", "id": ...}`。
- 归属身份来自 `get_instance_info` → `{success,pid,port,token,project_abs,engine}`，其中 `token` 是启动时注入的 `GODOT_BRIDGE_TOKEN`（仅用于 gdctl 判断所有权，不是每条命令的鉴权）。
- 启动时环境变量：`GODOT_BRIDGE_PORT`、`GODOT_BRIDGE_TOKEN`、`GODOT_BRIDGE_DEBUGGER`（debug 模式下为 `1`，此时 `eval` 会被服务器拒绝）。

## 已实测/已读源码的常用调用

| 命令 | params | 结果/备注 |
|---|---|---|
| `get_instance_info` | `{}` | pid/port/token/project_abs/engine；`probe` 用它判断端口上是谁 |
| `get_performance` | `{}` | 就绪探测用；等待实例时轮询 |
| `get_scene_tree` | `{}` | 场景树 JSON（含根 Window 与 autoload 节点） |
| `eval` | `{"code": "return 1+1"}` | 代码被包装进函数，顶层要 `return`；结果在 `result` |
| `screenshot` | `{}` | 返回 `{success,data(base64 PNG),width,height}`；headless 无渲染时返回 error |
| `wait` | `{"frames": 1, "frame_type": "render"}` | 等 N 帧；`frame_type` 可为 `render`/`physics`（源码事实，未单独实测） |
| `get_property` | `{"node_path": "/root/Main/Label", "property": "text"}` | 读取节点属性（源码事实） |
| `set_property` | `{"node_path": "...", "property": "...", "value": ...}` | 设置节点属性（源码事实） |
| `get_node_info` | `{"node_path": "..."}` | 节点信息、方法列表等；已用其查询过 Label（实测） |
| `click` | `{"x": 10, "y": 10, "button": 1}` | 发送鼠标点击；坐标是游戏内坐标系（源码事实） |
| `key_press` | `{"action": "...", "key": "...", "pressed": true}` | 可走 InputMap action 或键名字符串（源码事实） |

## 服务器 dispatch 里注册的全部命令名

下面 108 个名字来自 [`mcp_interaction_server.gd` 的 `match command`](../godot/mcp_interaction_server.gd)。很多名字对应一组子操作（例如 `ui_*`、`audio_*`、`physics_3d` 等），具体参数请直接看对应 `_cmd_*` 实现；大多数事情用 `eval` 也能直接完成。

```text
screenshot click key_press eval wait mouse_move get_ui_elements get_scene_tree
get_property set_property call_method get_node_info instantiate_scene remove_node
change_scene pause get_performance get_instance_info connect_signal disconnect_signal
emit_signal play_animation tween_property get_nodes_in_group find_nodes_by_class
reparent_node key_hold key_release scroll mouse_drag gamepad get_camera set_camera
raycast get_audio spawn_node set_shader_param audio_play audio_bus navigate_path
tilemap add_collision environment manage_group create_timer set_particles
create_animation serialize_state physics_body create_joint bone_pose ui_theme viewport
debug_draw http_request websocket multiplayer rpc touch input_state input_action
list_signals await_signal script window os_info time_scale process_mode world_settings
csg multimesh procedural_mesh light_3d mesh_instance gridmap 3d_effects gi path_3d sky
camera_attributes navigation_3d physics_3d canvas canvas_draw light_2d parallax
shape_2d path_2d physics_2d animation_tree animation_control skeleton_ik audio_effect
audio_bus_layout audio_spatial locale ui_control ui_text ui_popup ui_tree ui_item_list
ui_tabs ui_menu ui_range render_settings resource video terrain
```

## 通过 gdctl 使用

```bash
# 任意命令 + 任意参数
gdctl cmd get_instance_info --project . --pretty
gdctl cmd get_scene_tree --project .
gdctl cmd get_property --project . --params '{"node_path":"/root/Main/Label","property":"text"}'
printf '{"node_path":"/root/Main/Label","property":"text","value":"hello"}\n' | \
  gdctl cmd set_property --project . --params-file - --pretty

# 最常用的是 eval；直接写 GDScript，不必依赖每个专用命令
gdctl eval --project . --code 'return get_tree().current_scene.name'
```

`gdctl screenshot`、`gdctl eval` 是上面的封装；`gdctl cmd` 保留全部透传能力。headless 托管实例（`gdctl run --headless`）支持非渲染命令，`screenshot` 会被 CLI 直接拒绝。
