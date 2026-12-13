# Agent Note: 宿主线单一来源与打包契约（peer 收缩、client inject、显示元数据）

Status: implemented

## Problem

架构评审（M3 与低优先级表中 manifest / locale / icon / 导出 / banner / tarball / alpha.3 各行）指出插件的打包声明与 DSH 实际行为脱节：

1. `peerDependencies` 列了 25 个包（Cordis、21 个 `@deepseek-ai/dsh-*`、Schemastery、React、React DOM），每个 DSH 包都写同一条三段式范围。每次升级 DSH 要手改二十多处，却没有带来兼容性保护：三条支持线的 `packages/boot/app-boot/README.md:54` 都写明，manifest 声明了 `engines.dsh` 时只看它，peer 范围被忽略。
2. 宿主版本散落在约十处：`engines.dsh`、每个 peer、devDependencies、`pnpm-workspace.yaml` 的 overrides 与 `minimumReleaseAgeExclude`、`test:dsh*` 脚本、CI 冒烟矩阵、冒烟与真实接口脚本的默认版本、三份 README 的兼容说明、`upstream-updates` 读取的 peer 范围。漏改任何一处都不会让构建失败。
3. 兼容范围声明 `>=0.2.3-alpha.3`，但冒烟只跑 alpha.4；两者的模型目录接口不同（`session/modelCatalog` 与 `models/catalog`），alpha.3 从未验证。
4. `dsh.client.inject` 写了 `dsh-client-store`、`ui-conversation`、`ui-layout`、`ui-tool`，与客户端源码实际使用的 DSH 客户端包不一致。
5. 没有 `locale/*.json` 的 `meta.title` / `meta.description`，也没有图标，「插件」页只能显示 npm 包名；`Config` 三个字段都没有说明，`trustedHosts` 没写信任语义，类型靠 `as unknown as z<Config>` 绕过。
6. Host 根入口把 Skill provider、Role 工具、工作区路由、Drama 适配器等内部函数和类型当公开值导出。
7. 浏览器包的注册 banner 是手写字符串，构建不验证它能否被 DSH 的模块系统加载；tarball 带着运行时从不读取的上游 `CHANGELOG.md` 与仓库 README，也没有体积预算。

## Decision

- **单一来源**：根目录 `dsh-hosts.json` 列出三条线（默认 `0.2.2-rc.5`、alpha `0.2.3-alpha.4`、next `0.3.0-rc.1`），每条写精确版本、兼容范围、Node 要求（取自 `npm view @deepseek-ai/dsh@<v> engines`：rc.5 为 `>=24.9.0`，alpha.4 与 rc.1 为 `^24.22.3 || >=26.13.1`）、冒烟脚本与 CI 标签，另记默认线的 Cordis / Schemastery 开发版本与 peer 名单。`scripts/dsh-hosts.ts` 从它生成插件 manifest 的 `engines.dsh`、peer 与 devDependencies、根 `package.json` 的 `test:dsh*` 与 `verify:release`、CI 冒烟矩阵（`# dsh-hosts:begin/end` 标记之间）、`pnpm-workspace.yaml` 的 overrides 与发布冷却豁免，以及三份 README 中 `<!-- dsh-hosts:begin … -->` 标记包住的兼容说明。`pnpm hosts:write` 写入，`pnpm hosts:check` 接入 `pnpm verify`，任一位置漂移即失败；README 与 `docs/RELEASING.md` 手写正文里出现的 DSH 预发布版本必须是已声明的线，README 安装命令必须钉默认线。冒烟与真实接口脚本的默认版本、`upstream-updates` 的已声明版本都改为读取 `dsh-hosts.json`。
- **范围下限必须是冒烟过的版本**：`parseHosts` 要求每条线的 `range` 以 `>=<version> ` 开头，因此 0.2.3 线下限收窄为 `0.2.3-alpha.4`。`native-dsh-helpers.ts` 的 `modelCatalog` 去掉已成死分支的 alpha.3 判断，只剩 0.2.2 线走 `session/modelCatalog`，注释写明随 0.2.2 线一起删除。
- **peer 只放 Host 包运行时导入、必须与 DSH 共享实例的包**：`dsh-fs`、`dsh-llm`、`dsh-scope`、`dsh-session`、`dsh-skill`、`dsh-tools` 与 Schemastery；其余（含 React）只留在 devDependencies，peer 全部在 devDependencies 镜像。逐个核对 `lib/index.js` 的值导入：
  - `dsh-skill` 是值导入（`BUNDLED_SKILL_RANK`），评审清单里有它，确认保留。
  - **Cordis 被反驳**：评审与任务预期把它算作第 8 个 peer，但 `src` 中 6 处 Cordis 导入全是 `import type { Context }`，构建产物里没有任何 Cordis 导入。DSH `docs/cookbook/adding-a-package.md:27` 要求「Cordis 同时放 peer 与 dev」只针对 DSH 仓库内的包（同一条约束还要求 `private: true`、Schemastery 放 `dependencies`）；面向外部插件的 `docs/user/develop/basic/publish.md` 只要求「必须与 host 共享实例的 dsh 包」放 peer。因此 Cordis 不列为 peer，只作开发依赖。
  - 运行时解析在三条线上一致（`app-boot/README.md`「One runtime resolution」与「Linked directories」）：profile 安装的插件按安装优先解析到 DSH 自带的包；链接的开发目录只对「本目录 `package.json` 声明为 peer、且在运行时表中」的名字使用 DSH 的副本。所以被值导入的包必须是 peer，否则链接开发时会加载第二份实例；纯类型导入在构建时擦除，与解析无关。
- **构建期检查**（`scripts/dsh-packaging.ts`，由 `build-dsh-plugin.ts` 调用，`scripts/dsh-packaging.test.ts` 覆盖）：声明了却从未被 `lib/index.js` 值导入的 peer、或被值导入却未声明为 peer 的外部包，都让构建失败。检查放在构建里而不是 `dsh:boundary`，因为 `verify` 中边界检查先于构建运行，干净检出时还没有 `lib/`。
- **client inject 与模块请求**：三条线的 `DshClientManifest.inject` 注释与 `client/modules/src/client/system.ts` 一致——`inject` 只决定「这些客户端行的工厂先到达」以及模块回收时保留它们，宿主端不校验，缺席的行直接跳过；它不是 Cordis 服务依赖（服务等待由客户端插件自己的 `inject` 决定）。DSH 一方包（如 `ui-approval`）的惯例是列出其 `/client` 契约被使用的客户端包。插件客户端源码使用的非基线 DSH 包是 `api-session-controller`、`ui-chat`、`ui-conversation`、`ui-layout`、`ui-renderer`、`ui-session`、`ui-tool`，三条线上都是带 `dsh.client` 的客户端行；`dsh-client-store` 与 `ui-slots` 属于 shell 种入的基线模块表（`client/web/src/platform.ts` 的 `PLATFORM_MODULES`，三条线相同），不是客户端行。`inject` 改为上述七个包。构建后的 `lib/client.js` 只请求 `react`、`react/jsx-runtime`、`react-dom`、`dsh-client-store`，全在基线内，不需要 `dsh.client.external`；构建会校验「请求 ⊆ 基线 ∪ external」以及「inject = 源码使用的非基线 DSH 包」。
- **banner 构建期断言**：构建用 `node:vm` 在桩 `window.__ModuleLoader__` 下执行 `lib/client.js`，要求恰好注册一次、`id` 等于包名、`factory` 是函数；再用记录型 `require`（返回可调用的宽松桩）物化工厂，确认导出 `name: "oh-story"` 与 `apply`，并用记录到的请求做上一条的模块校验。
- **显示元数据**：新增 `locale/en.json`、`locale/zh.json`（`meta.title` / `meta.description`）与 `icon.svg`；manifest 顶层 `"icon": "./icon.svg"`，导出 `./locale/*.json`，`files` 收录两者。字段名与规则（英文 sentence case、描述以标点结尾、图标 ≤256 KiB、相对路径且不出包目录）在三条线的 `docs/cookbook/adding-a-package.md`「Add optional plugin display metadata」与 `app-boot/src/package-meta.ts` 中一致。冒烟检查 tarball 含这三个文件，并断言「插件」页卡片显示 locale 标题。
- **Config**：移到 `src/config.ts`。每个字段 `.description(en)` 后再 `.i18n({ en: { $description }, zh: { $description } })`：三条线的 Schemastery `mergeDesc` 会得到 `{ "": en, en, zh }`，`app-boot` 的 schema 投影优先取 `en`、并把整张多语言表放进 `descriptions`。`trustedHosts` 的说明按实际行为写：它只决定未绑定 Host 的试玩预览链接可从哪些地址加载，工作台接口沿用 DSH 连接层自己的 trustedHosts，回环与监听地址始终受信任，每加一项就让该地址能读取工作区中的试玩构建。类型改为 `z<ConfigInput, Config>`，`welcomeGuide` 是 `Volatile<boolean>`（Cordis 4.1.0 已导出该类型，三条线的 `vendor/cordis/src/index.ts` 相同），去掉 cast；`readWelcomeGuideConfig` 只读 `.get()`。
- **根入口**只导出 `name`、`inject`、`Config`、`apply` 与默认对象；测试改为直接导入各自模块。
- **tarball**：复制上游知识时排除各知识根目录下的 `CHANGELOG*.md`、`HISTORY*.md`、`README*.md`（技能目录内的文档不动，上游脚本不去重）；构建检查这些文件不在 `lib/`，`lib/` 未压缩体积预算 12 MB（现约 9.3 MB）；冒烟对 CI 实际打出的 tarball 检查压缩体积预算 3.5 MB（现约 2.3 MB）。

## Alternatives considered

- **保留 Cordis 为 peer**：DSH 仓库内约束如此，但插件运行时从不导入 Cordis，留着它会让「peer 必须被值导入」这条检查需要例外，且误导后来者以为存在共享实例。
- **给 alpha.3 补一条 CI 冒烟线**：npm `alpha` 已移到 `0.3.0-alpha.1`，alpha.3 没有用户群；多一条六分钟的矩阵换不来价值。
- **删除 `dsh.client.inject`**：它是可选字段，删除也能加载；但一方包的惯例是列出所用 `/client` 契约的客户端行，保留并校验它能让 DSH 在这些行之后再物化插件，回收时也不会提前卸载它们。
- **用 YAML 解析器生成 CI 矩阵**：仓库没有 YAML 依赖，标记块替换足够，并且标记缺失本身就判为漂移。
- **README 兼容说明全文模板化**：只生成兼容说明句，其余正文由 `proseViolations` 校验版本号是否仍是已声明的线，避免把整份 README 变成模板。

## Consequences

- 新增或升级宿主线只改 `dsh-hosts.json` 后运行 `pnpm hosts:write` 与 `pnpm install`；漏改的文档或配置会让 `pnpm verify` 失败。默认线变化时，README 里的安装命令仍需手改，`hosts:check` 会指出过期版本。
- DSH `0.2.3-alpha.3` 用户需升级到 alpha.4，否则 DSH 拒绝加载插件（CHANGELOG `Changed`）。
- 插件开始依赖 `inject` 列出的七个客户端行先到达；其中任一行加载失败时，DSH 会把插件客户端一起标为依赖失败。这些都是 DSH Web 的核心界面包，它们失败时工作台本来也无法使用。
- 若以后 Host 包新增对某个 DSH 包的值导入，构建会要求把它加进 `dsh-hosts.json` 的 `peers.dsh`；反之删除导入也必须同步删除 peer。
- `typecheck` 仍只覆盖默认线的类型；跨线类型矩阵（评审 M1）见 [2026-12-13-dsh-host-type-matrix-and-compat.md](2026-12-13-dsh-host-type-matrix-and-compat.md)，其 compat 项目的 DSH 版本也由本文件生成。

## Verification

- `pnpm verify`：lint、typecheck、资产 parity、DSH 边界、`hosts:check`、`test:release`、`test:upstream-updates`、`test:hosts`（`dsh-hosts` 10 项、`dsh-packaging` 7 项）、单元测试（新增 `tests/plugin-manifest.test.ts`）与构建（含 peer / client / banner / 体积断言）全部通过。
- 变异检查：在 manifest 中临时加回 `@deepseek-ai/dsh-agent` peer，构建以「peer … is never value-imported by lib/index.js」失败。
- 打包冒烟：`pnpm test:dsh`（`0.2.2-rc.5`）与 `pnpm test:dsh:next`（`0.3.0-rc.1`）。

来源：deepseek-harness `dsh-v0.2.2-rc.5`、`dsh-v0.2.3-alpha.4`、`dsh-v0.3.0-rc.1`（`packages/boot/app-boot/README.md`、`packages/util/package-manifest/src/types.ts`、`packages/client/modules/src/client/{manifest,system}.ts`、`packages/client/web/src/platform.ts`、`docs/cookbook/adding-a-package.md`、`docs/user/develop/basic/publish.md`、`vendor/schemastery/src/index.ts`）
