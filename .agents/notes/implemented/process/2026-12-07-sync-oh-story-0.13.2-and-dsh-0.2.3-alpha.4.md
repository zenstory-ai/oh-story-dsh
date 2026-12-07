# Agent Note: 同步 Oh Story 0.13.2 并适配 DSH 0.2.3-alpha.4（v0.1.31）

Status: implemented

## Problem

1. 上游 Oh Story 发布 `v0.13.2`（`e0b7f2d7ec55802f31f2c1a7597eac22cece936c`）：重新校准 36 份题材包，新增 `recall_long_benchmark.js` 与 `long_write_utils.js`（`build_writer_prompt.js` / `build_architect_brief.js` 直接 `require`），并把 Codex / OpenCode 的部署产物改成部署时由 `story-setup/scripts/` 下三支 `.mjs` 生成。
2. DeepSeek Harness npm `alpha` 移到 `0.2.3-alpha.4`。兼容范围 `>=0.2.3-alpha.3 <0.2.4-0` 已经接纳它，但打包 Chrome 冒烟在 alpha.4 上连续暴露两处断裂：
   - Host 模型目录从 `session/modelCatalog` 移到新的 settings-controller `models/catalog`，冒烟与真实接口脚本第一步就 404。
   - `--dsh-composer-height` 改为注册属性，并在 `[data-composer-seat]` 与 Chat transcript 根部重置为初值 152px。工作台右栏的 sticky 输入框与 `[data-chat-flow]` 底部留白读的就是这个变量，于是输入框比实际高度少算 22px，最后一条回复被它盖住（「Chat anchor contract failed in wide layout」）。
3. alpha.4 新增执行环境：未声明 `environment` 的工具只能本机运行，会话选了远程环境时会被 `ENVIRONMENT_UNSUPPORTED` 拒绝；`write` / `edit` / `apply_patch` 绑定到远程环境时，写作门禁仍按本机文件做判断。
4. NovelToGame、video-recap-skills 只有未发版的 main 提交，Drama Skills 无新版本。

## Decision

- 用 `v0.13.2` tag 的干净 worktree 运行 `pnpm assets:sync:story`；把三支部署生成脚本按精确文件路径（不用目录前缀，避免误吞后续新增的合法文件）加入 `ohStoryPlatformGlue` 与 `check-upstream-parity.ts` 的禁止清单。`skill-provider.test.ts` 新增两支强依赖脚本的随包校验，并接受上游把「完成即停」缩写成「完即停」。
- 冒烟与真实接口脚本经 `modelCatalog(origin, dshVersion)` 选端点：`0.2.2*` 与 `0.2.3-alpha.3` 走旧端点，其余走 `models/catalog`。按版本选而不是先试再退，因为 `rpc` 会把 404 当作 Host 尚未就绪重试 15 秒。
- 在输入框与 transcript 内部求值的两条规则改读插件自己测量、未注册因而仍可继承的 `--oh-story-composer-height`（缺失时回落到 `--dsh-composer-height`）；滚动容器本身的 `scroll-padding-bottom` 不受重置影响，保留取较大值。
- 新模块 `tool-environment.ts`：`independentTool()` 在 `defineTool` 之后补上 `environment: "independent"`（0.2.2-rc.5 的类型不认识该字段，旧宿主会忽略它），覆盖 `oh_story_role`、`oh_story_bundled_reference` 与短剧生产工具；`boundToEnvironment()` 让写作门禁对绑定远程环境的写入放行给 DSH、跳过写后提醒，拆文助手的写入围栏保持关闭。
- 真实模型浏览器实测暴露两个早已存在的问题，一并修复：一是「每个工作区只选一次初始工作台」在空白工作区就被提前消费，从「编短剧」「做互动游戏」起步时工作台一直停在「小说」，要刷新才切换。现在只在工作区已有作品时（含被隐藏工作台里的作品）才定下选择，任何显式切换（点页签、跟随打开文件、生产意图）也算已选择，所以后续写入不会把用户拉走。二是试玩预览 CSP 的 `frame-ancestors` 列了浏览器不支持的 `[::1]` 来源，每次试玩都报控制台错误，现已移除。
- 插件只在测到大于 0 的输入框高度时才发布 `--oh-story-composer-height`：合法的 `0px` 会盖掉整条 CSS 回落链。
- 长时间流式回合里的 React #185（`[session-controller] subscriber failed`）在不加载插件、CPU 降速时同样复现，根因在 DSH 的 `Menu` 无依赖 effect 与 `Notifier.flush` 连续刷新，插件不做处理。
- `test:dsh:alpha` 与 CI 矩阵改测 `0.2.3-alpha.4`；默认线与开发依赖仍是 `0.2.2-rc.5`，兼容范围不变。NovelToGame、video-recap-skills 等发版后再同步。

## Alternatives considered

- **兼容范围下限抬到 alpha.4**：alpha.3 仍是合法宿主，修复对它无副作用，收窄只会无故拒绝已安装的用户。
- **开发依赖同步切到 0.2.3 线**：alpha 仍非 npm `latest`，而且 `native-hooks.test.ts` 依赖的 `SessionStore` 默认导出在 0.2.3 线已拆包；留到 0.2.3 成为默认线时一起迁移。
- **给工具直接在 `defineTool` 选项里写 `environment`**：rc.5 类型会报多余属性，等开发依赖升级后再收回到选项里。

## Consequences

- DSH 0.2.3-alpha.4 上工作台右栏输入框重新贴底；用户选择远程执行环境后插件工具不再被拒绝，写作门禁不再用本机文件误判。
- 拆文助手在远程执行环境中的写入一律拒绝，长篇拆书暂时只能在本机环境进行。
- 以后 DSH 再给 `--dsh-*` 变量加 `@property` 注册或重置，工作台读这些变量的位置都要按求值元素重新核对；冒烟的锚点契约能抓到输入框位移。

## Verification

- `pnpm verify`：lint、typecheck、4/4 资产 parity、DSH 边界、41 个测试文件 369 个单元/契约测试、构建全部通过。
- `pnpm test:dsh`（`0.2.2-rc.5`）与 `pnpm test:dsh:alpha`（`0.2.3-alpha.4`）打包真实 Chrome 冒烟均 `"ok": true`。
- `pnpm test:dsh:real` 用真实 DeepSeek Key 在 `0.2.3-alpha.4` 与 `0.2.2-rc.5` 上均 `"ok": true`（`oh_story_role` 4 次调用、2 个必需 Role 成功、项目文件未被改动）。
- 在 DSH `0.2.3-alpha.4` 打包安装上用浏览器与真实模型逐个走通小说、短剧、游戏、视频四个工作台（见 `docs/VALIDATION.md` 0.1.31）。

来源：zenstory-ai/oh-story-claudecode@e0b7f2d7ec55802f31f2c1a7597eac22cece936c、deepseek-harness `dsh-v0.2.3-alpha.4`
