# Agent Note: 发布后公开验证的等待窗口与失败重跑

Status: implemented

## Problem

`v0.2.0` 的 Release 工作流在 `Verify public channels` 失败，`main` 最新提交因此挂上红叉，但两个渠道都已发布成功：

- npm 在 10:47:06 接受发布，`0.2.0` 到 10:54:14 才公开可查（registry 的 `time` 字段）。`verify-public` 只等 36 × 10 秒，10:53:25 放弃，差 49 秒。`v0.1.36` 用了约 6 分钟，已经贴着上限通过。
- `docs/RELEASING.md` 让人重跑失败的工作流，但「Re-run failed jobs」走不通：重跑时 `GITHUB_RUN_ATTEMPT` 变成 2，产物里的 `PROMOTION-PROOF.json` 仍写着构建它的第 1 次，`verify-manifest` 必然报 `promotion proof run attempt mismatch`。
- `v0.2.1` 首次带着新等待窗口发布，等到了 npm 在 19:51:20 公开版本，4 秒后的隔离安装却报 `ETARGET`：安装读的是另一份单独缓存（5 分钟）的包索引，这一步没有重试。

## Decision

- npm 等待改为 120 × 10 秒（20 分钟），`verify-public` Job 超时改为 40 分钟，留出下载与隔离安装的时间。
- 隔离安装单独重试 36 × 10 秒，并加 `--prefer-online`，避免重试时从 npm 本地缓存读回旧索引。
- `verify` Job 把自己的 `run-attempt` 与 `artifact-name` 作为输出，下游三处 `verify-manifest` 用这两个输出核对。只重跑失败 Job 时，GitHub 保留成功 Job 的输出，因此核对的始终是真正构建产物的那一次；重跑全部时输出随之更新。
- 发布里的冒烟失败时上传 trace 与截图，与 CI 一致。`v0.2.1` 第 1 次运行在 `0.4.0-alpha.1` 的游戏场景偶发超时，因为没有留下现场而无法定位。
- `scripts/release.test.mjs` 断言下游不再读取 `GITHUB_RUN_ATTEMPT`，并断言 Job 超时至少比两段 npm 等待之和多 5 分钟。

## Alternatives considered

- **去掉 attempt 核对**：产物摘要已由 Job 输出单独传递，去掉也能防替换，但会丢掉「证明属于哪次运行」的记录。
- **npm 未公开时只警告、不失败**：发布工作流的绿色就不再代表用户装得到。
- **移动 `v0.2.0` Tag 补跑**：违反只追加的发布规则。`v0.2.0` 改为在本地用公开地址核对：GitHub tarball 的 SHA-256 与 npm `dist.integrity` 都和 `RELEASE-MANIFEST.json` 一致。

## Consequences

npm 处理慢时发布最多多等 20 分钟。`v0.2.0` 的 Tag 指向旧工作流，那次运行会一直显示失败。

## Verification

- `pnpm test:release` 通过，含新增的重跑与等待窗口断言。
- `v0.2.1` 的 Release 运行第 2 次构建并发布，第 3 次只重跑 `Verify public channels` 即通过，证明失败 Job 可以单独重跑。
- 新的 `verify-public`（含安装重试）已在本地对已发布的 `v0.2.1` 跑通；重试分支本身要等下次发布遇到旧索引才会触发。
