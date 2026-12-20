# Agent Note: 确定性打包集成作门禁，真实模型用于兼容性观察

Status: implemented

## Problem

挂载 Skill、Role、工作区路由和原生 Chat 的集成故障需要装包后观察。真实 DeepSeek 的延迟、输出和网络依赖会变化，而且调用需要凭据与付费。

## Decision

`pnpm verify` 覆盖静态、类型、资产、边界、脚本、单测与构建检查。`pnpm test:contract` 用真实 Cordis Context 和 Fiber 验证作用域契约，`pnpm test:dsh` 将 tarball 装进隔离的官方 DSH Web，以固定的模型响应驱动 Chrome 和原生 Agent 流程。`pnpm verify:release` 组合 `verify` 和确定性打包集成。

[CI 工作流](../../../../.github/workflows/ci.yml) 定义四个 Job：Quality gate、Portability 矩阵（macOS 和 Windows）、Packaged DSH Web smoke 矩阵、Packaged DSH Web integration 汇总。场景隔离、失败构件和金丝雀见 [冒烟演变笔记](2026-12-13-packaged-smoke-scenarios-tripwire-and-canary.md)，浏览器锚点见 [DOM 契约笔记](../architecture/2026-12-13-client-dsh-dom-contract.md)。

[Real Provider](../../../../.github/workflows/real-provider.yml) 单独手动触发，凭据预检与调用分别执行，只有 `EXECUTED_AND_PASSED` 算通过。它用于发布前观察真实官方接口兼容性。

## Alternatives considered

`ee5bfd6` 的初版真实模型工作流在缺少 Key 时会跳过测试，仍结束为成功。`0f573fb` 增加独立预检和汇总，区分完成、失败和缺少凭据。

## Consequences

常规改动可以用可重复的打包链路定位回归。真实模型的服务端变化依靠单独观察，测试结论只覆盖实际执行的路径。

来源：`ee5bfd6`（分开真实模型与确定性集成）、`0f573fb`（契约测试和真实运行状态）、`332d8c9`（场景与矩阵汇总）、`3a3bcd0`（当前单宿主线）。
