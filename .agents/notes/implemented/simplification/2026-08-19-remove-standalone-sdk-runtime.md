# Agent Note: 移除独立 SDK 运行时，保留原生 DSH 插件路径

Status: implemented

## Problem

重建前，原生 Cordis 插件与通过 SDK JSON-RPC 启动 DSH 子进程的兼容运行时并存。两条路径都要随宿主升级验证，独立路径还要自行映射停止与进程关停。

## Decision

产品只以 `@oh-story/dsh` 原生插件运行，由已有的 DSH 进程加载 Host 与 Browser 入口。[边界检查](../../../../scripts/check-dsh-boundary.ts) 扫描 `packages/` 和 `scripts/` 的非插件代码，约束 `@deepseek-ai/*` 导入范围。[构建脚本](../../../../scripts/build-dsh-plugin.ts) 拒绝已知的独立运行时标记。

DSH 管理模型凭据。插件的 `oh_story_media_run` 从 DSH 凭据服务或宿主环境读取允许的媒体脚本所需配置，经 DSH 子进程接口明确传入，并脱敏输出。详见[媒体脚本工具](../feature/2026-12-13-media-keys-through-plugin-tool.md)与[工作台配置](../feature/2026-12-20-media-credentials-in-workbench.md)。

## Alternatives considered

`1740de6` 先删除 SDK 兼容实现，在旧 Host 中保留显式 Fake 模式用于开发。`d2ecd03` 删除独立 Host 与 Fake 运行时，将产品开发验证收进原生插件路径。

## Consequences

真实 provider 检查与确定性冒烟都装入隔离的 DSH Web。升级宿主时集中在 `dsh-hosts.json` 管理声明与验证版本，当前只有 `0.3.0-rc.4` 线。

重建前的两个提交不在当前 `main` 的祖先链上。可用 `git fetch origin d2ecd033dc0353bbe99074466d26744dbd5f8cfc` 取得这段历史，再用 `git show` 核对。

来源：`1740de664935b31d1bbd1eeb0a6bf1514cd49ae8`（移除 SDK 运行时）、`d2ecd033dc0353bbe99074466d26744dbd5f8cfc`（移除独立 Host）、`a79710d`（main 承接原生插件）、`332d8c9`（媒体脚本工具）、`3a3bcd0`（宿主收口）。
