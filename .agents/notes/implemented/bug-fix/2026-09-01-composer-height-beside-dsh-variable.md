# Agent Note: Composer 座位高度使用插件自有 CSS 变量

Status: implemented

## Problem

Composer 的 Todo 展开后，座位高度会超过 DSH 的输入框高度。工作台把座位叠在 Chat 上，留白不足会挡住消息尾部。修改宿主自己的高度变量还曾让双方的滚动处理在尺寸回调中互相触发。

## Decision

[工作台布局模块](../../../../packages/dsh-plugin/src/client/workbench-layout.ts) 测量整个 Composer 座位，把非零高度写到滚动容器的 `--oh-story-composer-height`，离开布局时清理。[样式表](../../../../packages/dsh-plugin/src/client/plugin.css) 的 `scroll-padding-bottom` 取插件实测与 DSH 高度之较大值，Chat 底部留白和座位定位优先用实测高度，以 `--dsh-composer-height` 回退。

桥接观察座位与 Chat 正文尺寸。读者已经停在末尾时，布局重排继续把末尾保持在可视范围内，用户主动滚离时则保留其阅读位置。

## Alternatives considered

`b9427d8` 的合并记录说明覆盖 `--dsh-composer-height` 曾使原生集成测试退化。`708d79f` 则记录了在 ResizeObserver 中临时判断是否贴底的失败原因，回调执行时正文已经重排。

## Consequences

DSH 控件仍由宿主管理，插件维护工作台布局需要的尺寸。相关 DOM 接点集中在 [客户端 DOM 契约](../architecture/2026-12-13-client-dsh-dom-contract.md)。

来源：`b9427d8`（自有变量）、`708d79f`（保护用户阅读位置）、`b0ac5a4`（留白与定位优先读取实测值）。
