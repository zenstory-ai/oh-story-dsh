# Agent Note: 文稿头部、目录和快捷键接到 DSH 的可选服务

Status: implemented

## Problem

- 冲突提示显示文件路径和「磁盘版本」，四个工作台各写一份，选错版本后找不回草稿。
- 小说和短剧的文稿没有「讨论」；游戏和视频的「讨论」在输入框已有草稿时放不进去，只能手动复制。
- 几百章的目录只能滚动查找，也没有 DSH 的文件右键菜单。
- ⌘S 由插件自己监听，DSH 的「快捷键」列表里看不到，用户可能把它分配给别的命令。

## Decision

- `conflict-notice.tsx` 是唯一的版本选择提示。选择后，原草稿连同它的基准版本留在 `buffer.settled`，直到该文件下一次编辑或保存；「撤销」按原样放回草稿并重新询问。因为能撤销，「用新版本」不再二次确认。AI 再写同一文件时保留 `settled`。
- 「讨论」用 `conversation.input.addReferences` 放入当前文件，内容与 DSH 菜单「添加到对话」一致，同一文件只放一次。输入框不接受引用时，退回原来的填写与保留提示。
- 目录搜索只查已载入的文件列表：索引每份列表建一次，最多渲染 200 行，搜索时原来的目录保持挂载。
- 文件菜单和快捷键都来自可选服务（`useContextMenu`、`shortcuts`）。`registerFixed` 只登记，不派发，所以保存由 `observeFixedInput` 触发；它连上时，插件自己的 `keydown` 监听让位，一次按键只保存一次。
- 控件的无障碍名称就是屏幕上的标题，状态用隐藏文字补在后面。查找控件用 `data-document` 与 `data-file-path`，不靠名称。

## Alternatives considered

- **沿用「确认覆盖」两次点击**：每次都多一步，而且点完仍然找不回草稿。
- **搜索时重建整棵树**：三万个文件时每次输入都要重新分组和渲染。
- **把保存登记为可改的命令**：DSH 允许改掉或清空它，而编辑器里 ⌘S 必须始终是保存。

## Consequences

- 有 DSH 的快捷键服务时，按键按物理位置的 S 判断，⌘⇧S 不再保存。
- DSH 停用文件引用插件时，「讨论」放入的引用没有对应的解析方。

## Verification

- `tests/document-editing.test.tsx`、`tests/workbench-file-tree.test.tsx`、`tests/workbench-shortcuts.test.ts`、`tests/chat-context.test.ts`、`tests/client-apply.test.ts`。
- 打包烟测的 `story`、`game`、`video` 场景：右键菜单、搜索、一次按键一次保存、撤销和文件引用。
