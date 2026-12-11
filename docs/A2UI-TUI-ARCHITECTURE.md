# pi-a2ui-tui 架构

本扩展是 **A2UI v1.0 协议终端客户端**。默认使用 [pi-tui](https://www.npmjs.com/package/@earendil-works/pi-tui) 内置组件，也支持用户配置目录与可信插件控件。没有浏览器、Chromium 或 Agent 提供的可执行组件代码；surface 始终是 JSON 数据。[扩展指南](EXTENDING.md)说明公共 API、配置与其它渲染环境的边界。

## 分层

1. **渲染无关工具层**：`src/tools.ts` 的 `registerA2uiTools(pi, backend)` 定义同样四个工具，wire 操作只依赖 `src/backend.ts` 的 `A2uiBackend`，可选的第四个参数注入 `A2uiExpressAdapter`；工具层不加载终端组件、目录或 Session。四个操作均支持同步/异步实现，传递工具调用 ID 与取消信号。`pi-a2ui-tui/tools` 是非终端宿主的入口。
2. **默认 Pi 终端宿主**：`index.ts` 仅导出 `src/tui.ts` 的默认安装器与 `createA2uiExtension`。`src/tui-backend.ts` 将通用 backend 操作连接到终端 Session；`src/tui-presentation.ts` 单独负责工具结果格式、卡片挂载、嵌套调用、焦点快捷键。会话恢复、回合上下文与业务 action 传输由终端宿主安装，不是通用工具层的隐含要求。
3. **目录与配置**：`src/registry.ts` 为默认宿主的一个会话固定目录集合；`src/config.ts` 读取全局与可信项目 JSON 配置。校验、处理、发现、函数、快照和能力使用同一 registry。其它 backend 可使用自己的目录和传输实现，不必提供终端 widget。
4. **渲染无关运行时**：`src/runtime.ts` 与 `src/processing.ts` 通过 SDK 的 `MessageProcessor`、`SurfaceModel`、`NodeResolver` 处理协议、状态、绑定、action 和快照，不导入 Pi/TUI。`pi-a2ui-tui/core` 可供其它 Node 宿主选用；`src/snapshot.ts` 保留带默认终端目录的兼容包装。
5. **终端 surface adapter**：`src/surface.ts` 将运行时连接到 `src/renderer.ts`。widget 随目录组件 API 一起注册，按 SDK 已解析的 catalog 身份选择，不使用全局组件名表。实例以 `instanceId` 保留；更新时清理移除实例，隐藏但仍在树中的实例保留。
6. **卡片宿主**：`src/card.ts` 管理内联卡片、分页、折叠；`src/session.ts` 管理 Pi 持久化与 TUI 焦点。默认宿主在非 TUI 模式只返回文本，并显式声明 `interactive: false`；没有浏览器/RPC 交互桥接。其它 backend 的 `renderer` 标识不局限于 tui/text，且自行管理输入通道和资源生命周期。

## Express 与官方 SDK 复用

`src/inference.ts` 是渲染无关的输入 adapter：官方 `@a2ui/agent` 的 `ExpressParser` 编译原始 Express，`ExpressPromptGenerator` 生成目录签名，`decompileExpress` 通过 SDK 将 wire 示例反编译。终端宿主默认启用；其它宿主通过 `registerA2uiTools(pi, backend, presentations, adapter)` 显式启用，否则保持 JSON-only。

Express 与 `messages` 二选一，编译后均进入原有 wire 校验与运行时。每次只允许一个 surface；创建须给出 `surfaceId`，更新从存活 surface 获取原目录，配置重载按调用重新取 registry。更新中的 `root` 赋值不会变成创建；不允许切换目录或通过布局工具执行无 surface RPC。编译前检查源码字节与语法嵌套预算，编译后仍执行消息数、JSON 字节与深度限制；错误保留 SDK 修正提示及源码位置，不应用部分结果。

目录中的标准类型不再维护 JSON 副本：`src/common-types.ts` 从 Core SDK 的 `V10_STANDARD_DEFS` 收集实际引用的传递闭包，返回独立副本供离线发现。默认的“必填属性在前”索引仍是 JSON 发现信息，Express 位置参数以官方生成签名为准。持久化始终存储 wire 状态；不增加独立 `RendererState` 镜像，不解析自由文本回复或自动开启流式执行。

## 组件目录

每个终端组件 API 包含 schema 和 `widget` 实现定义；同一组 API 构建 SDK `Catalog`，用于发现、校验与 widget 选择。内置目录成员为：`Text`、`Markdown`、`Box`、`VStack`、`HStack`、`Spacer`、`Input`、`SelectList`、`SettingsList`、`Loader`、`Image`。

被刻意排除的组件（`Button`、`Card`、`Tabs`、`Modal`、`CheckBox`、`Slider`、`DateTimeInput`、`ChoicePicker`、`Icon`、`Video`、`AudioPlayer`、`Divider`）没有终端等价物。JSON 中的未知组件渲染为 `⚠ unsupported component: X` 提示行，并出现在工具结果的 `warnings` 中，不会中断 surface；Express 会在编译阶段拒绝所选目录未声明的组件。

`createSurface.catalogId` 缺省时注入 registry 配置的默认目录；也可选择任意已注册目录。未注册目录（默认包括 A2UI Basic Catalog）返回 `UNSUPPORTED_CATALOG`。全局配置位于 `<getAgentDir()>/a2ui/config.json`，可信项目配置位于 `.pi/a2ui/config.json`。JSON 目录通过 SDK `Catalog.fromJson` 加载，只映射已安装 widget，不导入可执行文件。新控件与函数经 Pi 的可信扩展加载器提供。

## 用户决策技能

随包导出的 `skills/a2ui/SKILL.md` 是与渲染方式无关的用户决策流程：当 Agent 需要用户输入、选择、澄清或审批时主动使用 A2UI，而不是只在用户明确要求 UI 时才使用。它通过实时目录选择组件，不硬编码终端控件、快捷键或宿主 metadata；本扩展的可运行示例单独存放于 `examples/ask-user.json`。

该流程可替代 `ask_user` 式提问，但不注册名为 `ask_user` 的工具。`present_a2ui` 返回后必须等待真实的提交 action，渲染成功、默认选项和局部编辑都不等于同意。关键等待规则也保留在工具指引中，不依赖技能加载。普通解释与状态报告不应因此变成表单。

复杂参数优先在可用的 codemode 中解析匹配目录的 JSON 示例，或分块构造绑定、共享 action、组件及消息，不把巨大字面量简单搬进脚本。简单调用仍可直接执行。两个工具的参数 schema 将 `messages` 元素声明为 object，提前拒绝字符串化消息；完整的消息种类、字段和协议语义仍由 SDK 校验，不在扩展中重复实现。

## 焦点与输入

- 卡片不会自动抢占焦点；`Ctrl+Alt+A`（macOS 为 `Ctrl+Option+A`）展开并聚焦最新的、包含可见控件的卡片；若没有这类卡片，则聚焦最新卡片。全屏模式下点击卡片正文也能聚焦该卡片。
- `Tab`/`Shift+Tab` 在交互行之间移动（`Input`、`SelectList`、`SettingsList` 以及带 `action` 的组件）。
- `Enter` 激活 action 行或触发 Input 的显式 `submit`；未声明 `submit` 的 Input 不隐式提交整个 surface。`Esc` 把键盘归还编辑器；`Ctrl+Q` 折叠卡片并归还焦点；`PgUp`/`PgDn` 翻页（正文最多 40 行/页）。
- 焦点是本宿主的策略，A2UI 协议不定义：卡片只在用户要求时取得焦点，离开卡片（`Esc`、`Ctrl+Q`、surface 被删除、会话切换）一律把键盘还给编辑器，既不会交给另一张卡片，也不会留空。`deleteSurface` 会立即取消聚焦，卡片退化为不可交互的墓碑行，后续按键不会被吞掉。
- `@accessibility.hidden` 使子树连同其焦点停靠点一起消失；若被隐藏的正是当前焦点，焦点落在同一序号上的下一个停靠点，而不是回到第一个控件。
- 光标由 pi-tui 的 `CURSOR_MARKER` 机制定位：卡片是焦点组件，其渲染输出中的标记由 TUI 解析。
- 值编辑直接写入 `DataModel`；`@checks` 重新求值，首条失败信息显示在字段下方。
- 卡片底部自动渲染低对比度的操作提示：未聚焦时显示平台对应的聚焦快捷键，全屏模式下同时提示点击正文；聚焦后根据当前控件显示编辑、提交、列表选择或设置切换按键。只有绑定了 `Input.submit` 才提示 Enter 提交。提示自动换行，位于正文分页之外；提示、页码和诊断区域的点击不激活正文 action。
- `/a2ui-guidance`（可带 `on`/`off`）是控制这些提示与折叠提示的唯一斜杠命令；关闭后标题、正文与页码位置仍保留，键位功能不变。

## 挂载与 codemode

直接工具调用沿用 `present_a2ui.renderResult()`，在工具结果行挂载卡片。codemode 等工具发起的嵌套调用只有执行结果，没有对应的顶层工具结果渲染器，因此 `tool_result` 钩子识别成功且带 `parentToolCallId` 的 `present_a2ui` 结果，追加一条 `a2ui-surface-card` 自定义 session entry，只记录 `surfaceId`、`cardId` 和 `title`。`registerEntryRenderer` 用它取得同一张 `InlineSurfaceCard`。

该 entry 通过 Pi 的 `entry_appended` 事件即时进入聊天记录，持久化但不进入 LLM 上下文，也不启动额外回合。直接调用不追加这类 entry，失败调用不挂载卡片，更新与快照不重复挂载。恢复时从 `a2ui-surface` 快照重建 Surface，再通过卡片 entry 恢复展示。

## 状态与重绘

渲染是按需的：工具调用、按键、写入、更新到达时触发 `tui.requestRender()`。不存在浏览器帧管线和 ack/RPC 通道；`sendDataModel` 快照直接读取进程内状态。

## 持久化

每个 surface 以一条紧凑 `createSurface` 快照持久化（`pi.appendEntry("a2ui-surface", …)`）：已解析组件 + 当前数据模型，每个回合边界都会包含本地编辑。`sendDataModel: true` 额外把模型同步给 Agent 的回合上下文和出站 action metadata。`deleteSurface` 写入 `a2ui-surface-deleted` 墓碑，恢复后仍保持删除状态。切换、fork、树导航和退出会话只释放运行时资源，不写业务删除墓碑；恢复时重建所选分支中全部未删除 surface，不恢复任何 JavaScript 状态。快照保留默认及逐组件目录身份；缺失目录显示恢复诊断，不替换成内置同名组件。不兼容变更必须使用新的版本化目录 ID。

## Surface 生命周期所有权

Surface 的业务生命周期只由 Agent 管理：通过 `present_a2ui` 创建、`update_a2ui` 复用，在任务完成、取消或被替代时发送 `deleteSurface`。用户负责交互、焦点、折叠和展开；这些操作不会删除 surface。没有 surface 数量上限，也没有自动淘汰。

每次 `before_agent_start` 通过隐藏的 Pi 内部 `a2ui-context` 消息提供 `liveSurfaces: [{ surfaceId, title }]`，包含全部存活 surface（包括 `sendDataModel: false` 的 surface）。该字段不是标准 A2UI 协议信封；它帮助 Agent 在上下文压缩后继续复用和清理 UI。

## 限制与安全

- 每次调用 1–128 条协议消息，单次 ≤ 64 KiB。
- action 走 5 token / 500 ms 补充的令牌桶，避免按键重复触发无限回合。
- `Image` 只接受 `data:` URI 或绝对本地路径，从不抓取远程 URL；`openUrl` 不打开任何东西，只显示 URL。
- 所有文本在渲染前去除 ANSI 与双向控制字符。
- surface 与配置是纯 JSON，不执行 Agent 代码；可信 provider 与普通 Pi 扩展一样拥有完整进程权限，不是沙箱。项目配置受项目 trust 门禁保护。

## 协议一致性

协议机制全部来自 `@a2ui/web_core`，本扩展不重复实现：

- **信封**：六种 agent→renderer 消息全部交给 `MessageProcessor` 的 v1.0 适配器校验；`error` 码与 JSON Pointer 由 SDK 的 `mapErrorToRendererMessage` 产出。
- **渲染器→agent**：`action`、`callAgentFunction`、`rendererFunctionResponse`、`error` 由处理器生成，`src/surface.ts` 原样投递为 follow-up 消息。
- **能力与数据模型**：`src/processing.ts#rendererCapabilities` 按 registry 缓存并调用 `getRendererCapabilities`（只广播 catalog id，完整 schema 由 `list_a2ui_catalogs` 提供，避免每回合数 KB 的上下文开销）；`sendDataModel` 的 metadata 由 `getRendererDataModel` 序列化。
- **元数据**：surface 的 `metadata`/`extensions` 直接透传 `SurfaceModel`，`@metadata` 随组件快照保留；`updateComponents` 整条替换由 SDK 处理。
- **无障碍**：`@accessibility` 由 binder 解析成 `props.accessibility`；`src/renderer.ts` 只做终端映射（隐藏、标签/描述、live 播报、默认语义）。
- **求值失败**：订阅 `SurfaceModel.onError`（在解析器首次运行前订阅），把 `EXPRESSION_ERROR`/`EXECUTION_ERROR` 收进工具结果的 `errors` 与卡片；带 `functionCallId` 的 agent 函数失败额外以 `error` 信封回报给 agent。

## 不声称的内容

本扩展不声称 A2UI Basic Catalog 兼容性，也不声称跨客户端一致性认证。它是 A2UI v1.0 协议 + Pi 终端目录的一种实现。
