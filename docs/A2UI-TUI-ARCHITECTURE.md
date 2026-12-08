# pi-a2ui-tui 架构

本扩展是 **A2UI v1.0 协议终端客户端**。它只用 [pi-tui](https://www.npmjs.com/package/@earendil-works/pi-tui) 内置组件渲染 surface；没有浏览器、Chromium、Web Component，也没有代理自定义组件。

## 分层

1. **Pi 工具与传输**：`present_a2ui` 创建 surface 并接受 `createSurface`、`updateComponents`、`updateDataModel`；`update_a2ui` 发送有序更新、函数消息或 `deleteSurface`；`call_a2ui_renderer` 处理无 surface 的渲染函数调用；`list_a2ui_catalogs` 返回 `urn:pi:a2ui:tui:v1` 目录。
2. **A2UI 处理器**：`@a2ui/web_core` 的 `MessageProcessor`、`SurfaceModel` 与 `NodeResolver` 负责消息校验、组件树、`@path` 绑定、`@checks` 求值、action 解析。这条路径不接触 DOM。
3. **终端渲染器**：`src/renderer.ts` 把已解析的组件节点映射为 pi-tui 组件。每个节点保留一个 widget 实例（缓存键为 `instanceId`），因此光标位置、选中项和动画在重绘间保持；props 每次重绘重新读取。
4. **卡片宿主**：`src/card.ts` 在聊天记录内渲染标题、正文、分页和折叠状态；`src/session.ts` 管理 surface 的运行时资源、焦点和持久化，不设数量上限。业务生命周期由 Agent 的创建、更新和删除消息决定。

## 组件目录

目录由 zod + `Catalog` 单一定义生成，同时产出：`list_a2ui_catalogs` 的 JSON Schema、处理器校验使用的 schema、渲染器的实现注册表。目录成员只包含 pi-tui 真实存在的能力：`Text`、`Markdown`、`Box`、`VStack`、`HStack`、`Spacer`、`Input`、`SelectList`、`SettingsList`、`Loader`、`Image`。

被刻意排除的组件（`Button`、`Card`、`Tabs`、`Modal`、`CheckBox`、`Slider`、`DateTimeInput`、`ChoicePicker`、`Icon`、`Video`、`AudioPlayer`、`Divider`）没有终端等价物。未知组件渲染为 `⚠ unsupported component: X` 提示行，并出现在工具结果的 `warnings` 中，不会中断 surface。

`createSurface.catalogId` 缺省时注入本扩展目录；指向其它目录（包括 A2UI Basic Catalog）时返回 `UNSUPPORTED_CATALOG` 错误，并提示调用 `list_a2ui_catalogs`。

## 用户决策技能

随包导出的 `skills/a2ui/SKILL.md` 是与渲染方式无关的用户决策流程：当 Agent 需要用户输入、选择、澄清或审批时主动使用 A2UI，而不是只在用户明确要求 UI 时才使用。它通过实时目录选择组件，不硬编码终端控件、快捷键或宿主 metadata；本扩展的可运行示例单独存放于 `examples/ask-user.json`。

该流程可替代 `ask_user` 式提问，但不注册名为 `ask_user` 的工具。`present_a2ui` 返回后必须等待真实的提交 action，渲染成功、默认选项和局部编辑都不等于同意。关键等待规则也保留在工具指引中，不依赖技能加载。普通解释与状态报告不应因此变成表单。

复杂参数优先在可用的 codemode 中解析匹配目录的 JSON 示例，或分块构造绑定、共享 action、组件及消息，不把巨大字面量简单搬进脚本。简单调用仍可直接执行。两个工具的参数 schema 将 `messages` 元素声明为 object，提前拒绝字符串化消息；完整的消息种类、字段和协议语义仍由 SDK 校验，不在扩展中重复实现。

## 焦点与输入

- 卡片不会自动抢占焦点；`Ctrl+Alt+A`（macOS 为 `Ctrl+Option+A`）展开并聚焦最新 surface。全屏模式下点击卡片正文也能聚焦。
- `Tab`/`Shift+Tab` 在交互行之间移动（`Input`、`SelectList`、`SettingsList` 以及带 `action` 的组件）。
- `Enter` 激活 action 行或触发 Input 的显式 `submit`；未声明 `submit` 的 Input 不隐式提交整个 surface。`Esc` 把键盘归还编辑器；`Ctrl+Q` 折叠卡片并归还焦点；`PgUp`/`PgDn` 翻页（正文最多 40 行/页）。
- 光标由 pi-tui 的 `CURSOR_MARKER` 机制定位：卡片是焦点组件，其渲染输出中的标记由 TUI 解析。
- 值编辑直接写入 `DataModel`；`@checks` 重新求值，首条失败信息显示在字段下方。
- 卡片底部自动渲染低对比度的操作提示：未聚焦时显示平台对应的聚焦快捷键，全屏模式下同时提示点击正文；聚焦后根据当前控件显示编辑、提交、列表选择或设置切换按键。只有绑定了 `Input.submit` 才提示 Enter 提交。提示自动换行，位于正文分页之外；提示、页码和诊断区域的点击不激活正文 action。

## 挂载与 codemode

直接工具调用沿用 `present_a2ui.renderResult()`，在工具结果行挂载卡片。codemode 等工具发起的嵌套调用只有执行结果，没有对应的顶层工具结果渲染器，因此 `tool_result` 钩子识别成功且带 `parentToolCallId` 的 `present_a2ui` 结果，追加一条 `a2ui-surface-card` 自定义 session entry，只记录 `surfaceId`、`cardId` 和 `title`。`registerEntryRenderer` 用它取得同一张 `InlineSurfaceCard`。

该 entry 通过 Pi 的 `entry_appended` 事件即时进入聊天记录，持久化但不进入 LLM 上下文，也不启动额外回合。直接调用不追加这类 entry，失败调用不挂载卡片，更新与快照不重复挂载。恢复时从 `a2ui-surface` 快照重建 Surface，再通过卡片 entry 恢复展示。

## 状态与重绘

渲染是按需的：工具调用、按键、写入、更新到达时触发 `tui.requestRender()`。不存在浏览器帧管线和 ack/RPC 通道；`sendDataModel` 快照直接读取进程内状态。

## 持久化

每个 surface 以一条紧凑 `createSurface` 快照持久化（`pi.appendEntry("a2ui-surface", …)`）：已解析组件 + 当前数据模型，每个回合边界都会包含本地编辑。`sendDataModel: true` 额外把模型同步给 Agent 的回合上下文和出站 action metadata。`deleteSurface` 写入 `a2ui-surface-deleted` 墓碑，恢复后仍保持删除状态。切换、fork、树导航和退出会话只释放运行时资源，不写业务删除墓碑；恢复时重建所选分支中全部未删除 surface，不恢复任何 JavaScript 状态。

## Surface 生命周期所有权

Surface 的业务生命周期只由 Agent 管理：通过 `present_a2ui` 创建、`update_a2ui` 复用，在任务完成、取消或被替代时发送 `deleteSurface`。用户负责交互、焦点、折叠和展开；这些操作不会删除 surface。没有 surface 数量上限，也没有自动淘汰。

每次 `before_agent_start` 通过隐藏的 Pi 内部 `a2ui-context` 消息提供 `liveSurfaces: [{ surfaceId, title }]`，包含全部存活 surface（包括 `sendDataModel: false` 的 surface）。该字段不是标准 A2UI 协议信封；它帮助 Agent 在上下文压缩后继续复用和清理 UI。

## 限制与安全

- 每次调用 1–128 条协议消息，单次 ≤ 64 KiB。
- action 走 5 token / 500 ms 补充的令牌桶，避免按键重复触发无限回合。
- `Image` 只接受 `data:` URI 或绝对本地路径，从不抓取远程 URL；`openUrl` 不打开任何东西，只显示 URL。
- 所有文本在渲染前去除 ANSI 与双向控制字符。
- surface 是纯 JSON，不执行任何脚本，因此“生成 UI 代码”这一类沙箱问题在此不存在。

## 协议一致性

协议机制全部来自 `@a2ui/web_core`，本扩展不重复实现：

- **信封**：六种 agent→renderer 消息全部交给 `MessageProcessor` 的 v1.0 适配器校验；`error` 码与 JSON Pointer 由 SDK 的 `mapErrorToRendererMessage` 产出。
- **渲染器→agent**：`action`、`callAgentFunction`、`rendererFunctionResponse`、`error` 由处理器生成，`src/surface.ts` 原样投递为 follow-up 消息。
- **能力与数据模型**：`src/snapshot.ts#rendererCapabilities` 调用 `getRendererCapabilities`（只广播 catalog id，完整 schema 由 `list_a2ui_catalogs` 提供，避免每回合数 KB 的上下文开销）；`sendDataModel` 的 metadata 由 `getRendererDataModel` 序列化。
- **元数据**：surface 的 `metadata`/`extensions` 直接透传 `SurfaceModel`，`@metadata` 随组件快照保留；`updateComponents` 整条替换由 SDK 处理。
- **无障碍**：`@accessibility` 由 binder 解析成 `props.accessibility`；`src/renderer.ts` 只做终端映射（隐藏、标签/描述、live 播报、默认语义）。
- **求值失败**：订阅 `SurfaceModel.onError`（在解析器首次运行前订阅），把 `EXPRESSION_ERROR`/`EXECUTION_ERROR` 收进工具结果的 `errors` 与卡片；带 `functionCallId` 的 agent 函数失败额外以 `error` 信封回报给 agent。

## 不声称的内容

本扩展不声称 A2UI Basic Catalog 兼容性，也不声称跨客户端一致性认证。它是 A2UI v1.0 协议 + Pi 终端目录的一种实现。
