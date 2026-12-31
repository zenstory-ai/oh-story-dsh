# Agent Note: 界面文字跟随 DSH 的语言

Status: implemented

## Problem

工作台的文字全部写死在代码里，只有中文。DSH 把界面切到英文后，工作台、工具卡片和路由报错仍是中文。文字散在五十多个文件里，没有检查能发现新写死的文字。

## Decision

- 浏览器端的文字放在 `client/locales/`，中文决定有哪些键和占位符，英文必须与它一致。每个文件只放以自己文件名开头的键；`shared.ts` 放多个工作台共用的文字。
- `apply` 把字典注册到 DSH locale 服务的 `ohStory` 命名空间。服务是可选的，没有它就显示中文。它晚到或切换语言时，界面原地重渲染，不重新注册槽位，未保存的草稿和游戏 iframe 都留着。
- 组件用 `useI18n()`；渲染时调用的纯函数把 `i18n` 作为第一个参数。每次切换语言得到一个新的 `I18n` 对象，依赖它的 hook 会重新计算。
- 不在渲染时产生的文字存成 `Message`（键加参数）或 `UiText`，显示时再取当前语言。给人看的错误抛 `UiError`，它的 `message` 是中文，供日志使用。
- Host 端给人看的文字写成 `{ en, zh }`（`HostText`），由浏览器选语言。错误的 `code` 不变，程序只读 `code`。
- 发给模型的文字、解析 Markdown 用的词、项目里的文件名和目录名不翻译。媒体服务目录 `media-service-catalog.ts` 只存键，`skill-provider.ts` 从 `client/locales/media.ts` 取名称写进 Skill，不经过会引入 React 的 `i18n.ts`。
- 模型不知道创作者用哪种语言，所以 Skill 里提到的按钮和服务名同时给出中文和英文。工作台发给模型的消息仍是中文。
- DSH 在 React 之外调用的文字（快捷键的 `label`）写成函数，每次从 `I18nStore` 取当前语言；快捷键的搜索词 DSH 只读一次，所以两种语言都列上。
- `pnpm i18n:check` 拦截写死的文字、按文字选元素的样式、没人用的键，以及缺少一种语言或占位符对不上的键。浏览器端的英文按位置（JSX、`label` 等属性、`setNotice` 等调用）和写法（首字母大写的词，或两个以上连着的单词）识别；`new Error` 里的英文算给开发者看的，不拦。确实不是界面文字的，在前面写 `/* not-ui: 原因 */`。

## Alternatives considered

- **注册槽位时声明 `locale:`**：DSH 没有 locale 服务时，这样注册的槽位渲染会报错，做不到缺省显示中文。
- **浏览器按 `code` 翻译 Host 报错**：一个 `code` 对应多句话，有的还带变量名，按 `code` 翻译会丢掉具体说明。
- **用 DSH 的公共词表**：没有 locale 服务时取不到。

## Consequences

- 样式和逻辑不能再依赖界面文字。刷新按钮的动画改用 `data-oh-refresh` 选择。
- DSH 的日语等其他语言没有对应字典，按 DSH 的规则显示英文。
- 浏览器脚本增加到 544 KB，体积上限从 400 KB 调到 600 KB。为了不超过安装包上限，source map 不再带源码，只保留文件名和行号。
- smoke 的浏览器固定为中文，因为场景按中文标签找控件。只有 `english-ui` 场景会改 DSH 的语言设置，结束时恢复。

## Verification

`tests/locale.contract.test.ts` 用已安装的 DSH 浏览器包里的真实 locale 服务，在两条 DSH 线上检查注册、切换语言、其他语言回退到英文和卸载。`tests/i18n.test.tsx` 检查切换语言时输入框不重建。打包 smoke 的 `english-ui` 场景检查四个工作台的英文控件、有没有残留中文，以及不刷新就切回中文；它还没有运行过。
