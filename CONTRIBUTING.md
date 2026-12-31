# Contributing to oh-story-dsh

## 环境

- Node.js 24+
- pnpm 11.7+
- Python 3（上游 Drama Skills 自测需要；可用 `DRAMA_PYTHON` 指定解释器）
- Chrome（仅原生 DSH Web 集成测试需要）

```bash
pnpm install --frozen-lockfile
```

## 本地验证

测试按开销和外部依赖分为三层：

```bash
pnpm verify          # 静态检查、类型（含各宿主线类型矩阵）、资产完整性、边界、界面文字、单测与构建
pnpm test:contract   # 使用真实 Cordis Context/Fiber 验证跨作用域服务契约
pnpm test:dsh        # 打包并安装到隔离的官方 DSH Web，验证 Session、Skills、Role 与 UI
pnpm verify:release  # 发布门禁：verify + 原生 DSH Web 集成测试
```

打包后的原生 DSH 集成测试采用固定桩响应（含 Role 调用），作为代码正确性的发布门禁。真实模型调用受模型、服务端与网络波动影响，不进入常规 Pull Request CI，仅在发布前用于观察官方接口兼容性，可通过一次性环境变量或只存 Key 的临时文件运行：

```bash
DEEPSEEK_API_KEY_FILE=/path/to/key pnpm test:dsh:real
# 或：DEEPSEEK_API_KEY=... pnpm test:dsh:real
```

测试脚本会使用独立的临时 DSH home 与作品目录，错误和日志均会脱敏；请勿把凭据写入仓库文件。

`pnpm test:dsh*` 按场景运行（`scripts/native-dsh-smoke/scenarios/`：打包内容、首次启动、Skill 目录、Agent 工具、路由、四个工作台、布局、工作台设置、英文界面、散放章节、下一层文件夹里的短剧、改过一版的成片、窄屏新会话、Skill 被本地副本覆盖）。每个浏览器场景使用独立的浏览器上下文与 Playwright trace，浏览器语言固定为中文；只有英文界面场景会切换 DSH 的语言，结束时恢复原样。场景沿用 DSH 自身 e2e 的控制台绊线（`web boot: warning`、断线与补洞提示一出现即失败）。某个场景失败后其余场景照常运行，结束时汇总报告；失败场景的 `error.txt`、`trace.zip`（`pnpm exec playwright show-trace <路径>` 打开）、页面截图与控制台日志写在 `test-results/native-dsh-smoke/<DSH 版本>/<场景>/`（可用 `OH_STORY_SMOKE_ARTIFACTS` 改目录），CI 在失败时把它们作为构件上传。临时 DSH 安装保留 pnpm 默认 24 小时 `minimumReleaseAge`，只对 `@deepseek-ai/*` 豁免；`dsh web` 以 `--port 0` 由宿主自行绑定端口。

## 界面文字

界面跟随 DSH 的语言，有中文和英文；DSH 用其他语言时显示英文。新增或修改一句给用户看的话：

1. 在 `packages/dsh-plugin/src/client/locales/` 里选对应的文件（小说、文件目录与设置用 `shell.ts`，几个工作台共用的用 `shared.ts`），在 `zh` 和 `en` 里各加一条。键以文件名开头，例如 `video.preview.export`；一整句话用一个键，不要拼接，会变的部分写成 `{name}`。英文按数量变化时，再加一条 `<键>.one` 给单数用，中文那条照抄即可。
2. 组件里用 `const { t } = useI18n()` 取文字，按数量变化的用 `plural`；在渲染时调用的纯函数把 `i18n` 作为第一个参数。先存下来、以后才显示的提示用 `message("键")`，给用户看的错误用 `UiError`，这样切换语言时已经显示的文字也会跟着变。
3. Host 返回给界面的文字写成 `{ en, zh }`，由浏览器选语言。
4. 发给模型的话、解析文稿用的词、文件名和目录名不翻译。确实不是界面文字却被检查拦下的，在前面写 `/* not-ui: 原因 */`，原因用英文。
5. Skill 桥接里提到的按钮或服务名，中英文都要写上，Agent 才能用创作者看到的名字回答。

英文首字母大写、其余小写，句子简短，不用中文标点。`pnpm i18n:check`（`pnpm verify` 的一部分）会拦下写死的文字、没人用的键、缺少一种语言的键和对不上的占位符。它靠位置和写法认文字，认不出的要自己留意：在自定义属性（`tooltip`、`label` 这类常见名字以外）里的单个小写英文词、跨文件传递后才显示的文件夹名，以及 Host 端 `label`、`note` 以外字段里的英文。

## DSH 宿主线

插件支持的 DeepSeek Harness 版本线只在根目录 [`dsh-hosts.json`](dsh-hosts.json) 声明：每条线写明经冒烟验证的精确版本、兼容范围（下限就是该版本）、Node 要求与对应的 `test:dsh*` 脚本；第一条是默认线，开发依赖与 `pnpm-workspace.yaml` 的 overrides 都钉在它上面。增删或升级宿主线时只改这个文件，然后：

```bash
pnpm hosts:write     # 生成 engines.dsh、peer 范围、devDependencies、workspace overrides、test:dsh* 脚本、CI 冒烟矩阵与 README 兼容说明
pnpm install         # 更新 lockfile
pnpm hosts:check     # pnpm verify 的一部分：任一生成位置或文档里的版本与 dsh-hosts.json 不一致即失败
pnpm typecheck:hosts --update   # 某条非默认线换了版本后，刷新它的类型检查项目 lockfile
```

`.github/workflows/dsh-canary.yml` 每天（也可手动触发）读取 npm 上 `@deepseek-ai/dsh` 的 dist-tags，挑出尚未在 `dsh-hosts.json` 声明、且比同一补丁版本（如 `0.4.1-*`）已声明线更新的版本，在 CI 检出里用 `tsx scripts/dsh-canary.ts widen <版本>` 临时放宽 `engines.dsh` 与 peer 范围后跑同一套打包冒烟。它不是受保护检查、不改仓库；看到它失败说明上游已有新版本与插件不兼容，正式支持仍要按上面的步骤声明新线。

### 类型矩阵

`pnpm typecheck` 只能用默认线的 DSH 类型编译，因为 workspace overrides 把所有 `@deepseek-ai/dsh-*` 钉在默认线。其余每条线在 `compat/hosts/<line id>/` 有一个独立的类型检查项目：自带 `pnpm-workspace.yaml`（成为独立的 pnpm 根，不读仓库的 overrides）和 lockfile，`devDependencies` 由 `pnpm hosts:write` 按插件的 `@deepseek-ai/dsh-*` 开发依赖与该线版本生成，Cordis、Schemastery 与 React 类型由项目自己钉。`pnpm typecheck:hosts`（`pnpm verify` 的一部分）对每个项目做 frozen 安装，把 `packages/dsh-plugin/src` 复制到临时目录并链接该项目的 `node_modules`，再用插件的编译选项编译；随后在同一份依赖上启动该线真实的 `WebServer`（挂一个全部拒绝的 `webserver/authorize`），确认游戏试玩请求仍由插件的处理器先于 DSH 路由准入应答（默认线由 `tests/preview-interception.test.ts` 覆盖）；可传线 id 只查一条，如 `pnpm typecheck:hosts next`。新增非默认线时，复制一个已有线的目录、改目录名，再运行 `pnpm hosts:write` 与 `pnpm typecheck:hosts --update`；`pnpm hosts:check` 会对缺失的项目和已不在 `dsh-hosts.json` 里的项目报错。

某个 DSH API 在各线上的类型或行为不同时，差异只放进 `packages/dsh-plugin/src/dsh-compat.ts`（浏览器端放 `src/client/dsh-compat.ts`）：每个 shim 写明服务哪条线、何时可以删除。各线一致的 DSH 类型直接导入；只为类型而依赖的 DSH 包（如 `dsh-client-connection`、`dsh-settings`）放在 `devDependencies`，用 `import type {}` 引入，运行时仍通过 `context.inject([...])` 可选注入。`dsh-llm-retry` 也是开发依赖：DSH 发布的 `dsh-client-ui-conversation` 类型引用它却只把它列为自己的开发依赖，不装它 `ConversationNode` 就无法解析。

宿主是否接纳插件只看 `engines.dsh`（声明了它，DSH 就忽略 peer 范围）。`peerDependencies` 只放 Host 包 `lib/index.js` 运行时真正导入、必须与 DSH 共享实例的包；纯类型、浏览器端（由 DSH 模块表提供）与 React 只放 `devDependencies`。构建会核对这两者，peer 未被导入或导入了未声明的包都会失败；构建还会像 DSH 一样以 ES 模块 `import()` 产物 `lib/index.js`，打进来的 CommonJS 依赖（如 `yaml`）在加载时出错就直接失败；浏览器包也会在构建时用桩 `__ModuleLoader__` 执行一遍，确认手写的注册 banner 有效、只请求 DSH 基线模块，且 `dsh.client.inject` 与客户端源码实际使用的 DSH 客户端包一致。

## 上游知识资产

- Oh Story：`packages/knowledge/oh-story`
- Drama Skills：`packages/knowledge/drama`
- NovelToGame：`packages/knowledge/novel-to-game`
- video-recap-skills：`packages/knowledge/video-recap`

从相邻目录同步时，Oh Story 默认读取 `../oh-story`。新目录不存在时仍能使用改名前的 `../oh-story-claudecode`。也可以显式指定上游位置。

```bash
OH_STORY_UPSTREAM_DIR=/path/to/oh-story pnpm assets:sync:story
DRAMA_SKILLS_UPSTREAM_DIR=/path/to/drama-skills pnpm assets:sync:drama
NOVEL_TO_GAME_UPSTREAM_DIR=/path/to/novel-to-game pnpm assets:sync:game
VIDEO_RECAP_UPSTREAM_DIR=/path/to/video-recap-skills pnpm assets:sync:video
pnpm assets:check
```

同步提交必须连同 `manifest.json` 更新一起评审，切勿手动改动固定资产或绕过哈希校验。

插件替换了五个 Oh Story Skill 的正文（`story`、`story-setup`、`browser-cdp`、`story-long-scan`、`story-short-scan`，见 `skill-provider.ts` 的 `DSH_NATIVE_SKILLS`），并在桥接里转述了上游模板 `story-setup/references/templates/CLAUDE.md.tmpl` 的「与作者协作」一节。`tests/support/reviewed-upstream.ts` 记下这些上游文件评审时的 sha256：被替换的 `SKILL.md` 一变，`pnpm test` 就失败；模板不随包发布，一变 `pnpm assets:sync:story` 就在复制前停下。上游改了这些文件，先对照新内容更新 DSH 版正文、描述或桥接，再更新哈希。
若上游包含不兼容变更，PR 还须说明旧项目迁移边界，并同步更新 DSH 桥接说明、演示样例、原生浏览器测试与真实接口回归脚本；不能只核对 Skill 目录数量，也不能因为旧脚本仍在就继续沿用旧流程。

## CI 分层

- `CI / Quality gate`：在 Ubuntu 上运行完整的固定门禁 `pnpm verify`，其中包括对每条宿主线的类型矩阵 `pnpm typecheck:hosts`；该矩阵同时读取每条线实际安装的 `write`、`edit`、`apply_patch`、`str_replace_editor` 与 `skill` 工具参数 schema，插件钩子读取的参数名（`tool-arguments.ts`）在任一条线缺失即失败；插件样式用到的 `--dsw-*`、`--dsh-*` 与 `--ds-*` 变量同样逐条线对照主题包。
- `CI / Portability`：在 macOS 26 Intel 与 Windows 上运行类型检查、资产校验、单测与构建，验证跨平台路径处理。为保持分支保护规则名称不变，macOS 检查项仍叫 `Portability (macos-latest)`，实际 runner 指定为 `macos-26-intel`（并非 GitHub 的 Arm64 `macos-latest` 镜像）。
- `CI / Packaged DSH Web integration`：打出 tarball 装入官方 DSH Web，并用 Chrome 验证能力目录、工作区安全边界与工作台界面。
- `Real Provider`：手动触发的官方接口兼容性检查，凭据预检与实测分属两个独立 Job。配置 `DEEPSEEK_API_KEY` 时实测 Job 执行，未配置时跳过；汇总区分 `EXECUTED_AND_PASSED`、`EXECUTED_AND_FAILED`、`SKIPPED_NO_CREDENTIAL`、`PREFLIGHT_FAILED` 与 `PROVIDER_JOB_NOT_COMPLETED` 五种状态，只有 `EXECUTED_AND_PASSED` 会让工作流通过，其余状态一律判为失败。
- `Release`：手动触发时仅在 `main` 上执行打包演练，不对外发布；推送正式 `vX.Y.Z` Tag 时，该提交必须已合入 `main` 且最新一轮完整 CI 四个 Job 全部通过，工作流才会把单次构建出的同一份 `.tgz` 同步发往 GitHub Release 与 npm。重跑工作流时，字节一致的已有产物会自动跳过，字节不一致则报错终止，绝不覆盖已发布内容。

## 发布检查

1. 更新版本号、安装示例与 `CHANGELOG.md`。
2. 运行 `pnpm verify:release`。
3. 需要验证官方 DeepSeek 接口兼容性时，运行 `pnpm test:dsh:real`，确认实测通过（因缺凭据跳过的不能算通过）、示例项目摘要未变且日志中未泄露凭据；这项观察不替代第 2 步的发布门禁。
4. 界面有变化时，运行 `pnpm demo:screenshots` 重新生成 README 的六张截图并逐张查看（需要 Chrome、`ffmpeg` 和相邻的 `../novel-to-game` checkout；不调用真实模型，对话是固定脚本）。需要重录动图时，运行 `DEEPSEEK_API_KEY=... pnpm demo`（需安装 `ffmpeg`），通过真实 DeepSeek 会话重新生成并核对四张动图。设置 `OH_STORY_DEMO_MOCK=1` 可用本地固定样例出图调试，但不能当作真实模型运行记录。
5. 运行 `pnpm pack:release` 并检查生成的 tarball。
6. 按 [`docs/RELEASING.md`](docs/RELEASING.md) 在已通过 CI 的提交上打与包版本一致的 Tag，由发布工作流完成正式发布。

架构边界见 [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)，验证说明见 [`docs/VALIDATION.md`](docs/VALIDATION.md)。
