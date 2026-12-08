# Chat / Discuss mode — 功能与使用

## 这个插件做什么

为每个对话维护一个「工作模式」（`chat` 或 `discuss`），并按模式把对应的提示词段落拼接到公共底座之后，作为**系统提示词 section** 注入当前会话。

注入内容 = `prompts/base.md` + （`prompts/chat.md` | `prompts/discuss.md`）。

- 底座：角色设定、全局安全与操作护栏（所有模式共用）。
- 聊天模式：联网检索、资料核验、来源标注、事实/推测分离、启发式提问。
- 讨论模式：方案对比、技术路线、Mermaid 架构图、MVP 边界、风险评估、里程碑。

## 使用方式

1. **新建对话**：New Session 行右侧的「模式 ▾」控件；如果这个会话还没有选过模式，菜单会自动弹出一次。选择后立即生效。
2. **随时切换**：输入框左侧 chip 显示当前模式，点击切换。
3. **快捷指令**：`/mode chat`、`/mode discuss`；`/mode` 单独执行会回报当前模式。
4. 切换成功后，下一条消息的请求装配即带上新模式段落；无需重开会话。

## 状态从哪来

模式不写入插件私有的 Session 事件类型，而是通过 `/mode` 命令产生的 `command/run` / `command/done` 事件折叠得到（`chat-discuss-mode` 投影）。因此：

- 续聊、分叉、重启后模式保持；
- 从未执行过 `/mode` 的会话不留下任何痕迹，取 `defaultMode`；
- UI 显示的是 Host 已提交的折叠结果，不做客户端乐观更新。

## 配置项

| key | 默认值 | 说明 |
| --- | --- | --- |
| `defaultMode` | `chat` | 未选择过的会话使用的模式，只能是 `chat` 或 `discuss` |
| `promptDir` | 包内 `prompts/` | 自行指定存放 `base.md` / `chat.md` / `discuss.md` 的目录（相对路径按 DSH 进程工作目录解析） |

激活时校验：任一 prompt 文件缺失或为空、`defaultMode` 非法，都会让该插件行激活失败并给出确切文件路径。

## 已知限制

- 提示词文件在激活时读一次，改完需重新启用插件（或重启 DSH）。
- 系统提示词 section 面向所有 Agent 装配，子代理也会带上同样的底座与模式段落。
- 菜单依赖会话界面提供 `conversation.hero.options`（New Session 行）与 `conversation.input.left`（输入框工具行）两个插槽；缺一个时另一个仍可用。
- 插件没有任何 Agent 工具：模式只能由用户切换。
