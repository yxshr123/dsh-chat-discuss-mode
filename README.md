# dsh-chat-discuss-mode（聊天 / 讨论模式）

> DeepSeek Harness 插件：给每个对话选一个「工作模式」，并把对应提示词注入该会话的系统提示词。
给每个对话一个「工作模式」，并把对应提示词注入该会话的系统提示词。

## 功能

- **新建对话时选模式**：新会话（New Session 行）右侧出现「模式：聊天 ▾」控件；若该会话还没选过模式，下拉菜单会自动展开一次，供用户选择：
  - 💬 聊天模式 (Chat) - 灵感与搜索
  - 🛠️ 讨论模式 (Discuss) - 方案与落地
- **随时切换**：输入框左侧的 chip 始终显示当前模式（折叠自 Host 已提交状态），点击即可切换。
- **快捷指令**：`/mode chat`、`/mode discuss`；`/mode` 不带参数时回报当前模式。
- **提示词注入**：注入内容是 `prompts/base.md`（公共底座）+ 当前模式段落（`prompts/chat.md` 或 `prompts/discuss.md`），作为一个系统提示词 section 生效；未选择的会话使用 `defaultMode`。

## 素材位置

| 文件 | 作用 |
| --- | --- |
| `prompts/base.md` | 所有模式共用的底座（角色设定 + 全局安全护栏） |
| `prompts/chat.md` | 聊天模式段落 |
| `prompts/discuss.md` | 讨论模式段落 |

修改提示词只需要改这三个文件，无需改代码。文件在插件激活时读取一次，**改完需要在 Plugin Manager 里关闭再启用插件**（或重启 DSH）才生效。

## 配置

`cordis.patch.yml` 里这一行插件的 `config`：

```yaml
- insert:
    - id: chat-discuss-mode
      name: '@local/chat-discuss-mode'
      config:
        defaultMode: chat        # chat | discuss：未选择过的会话默认模式
        # promptDir: C:\my-prompts   # 可选：改用别的目录存放 base.md / chat.md / discuss.md
```

配置在插件激活时校验：`defaultMode` 非法或缺少任一 prompt 文件都会让该行激活失败并报出具体路径。

## 边界与已知限制

- **模式是用户决定**：插件只提供 `/mode` 命令，不向模型暴露任何「自己切换模式」的工具。
- **状态来自已提交会话日志**：模式通过 `command/run` + `command/done` 事件折叠，因此续聊、分叉、重启后仍保持；未选择过的会话不写入任何插件私有事件。
- **不自动修改用户消息**：注入只发生在系统提示词层，会话消息本身不被改写。
- **子代理同样带此注入**：系统提示词 section 对所有 Agent 装配生效（与 plan 模式的策略段落一致）。
- **菜单位置**：新会话行与输入框工具行各一个挂载点；若某个壳层未提供对应插槽，该挂载点的按钮不会出现（另一个仍可用来切换）。
