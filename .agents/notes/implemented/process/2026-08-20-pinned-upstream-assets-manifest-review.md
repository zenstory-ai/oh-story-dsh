# Agent Note: 固定上游知识资产并按 manifest 校验

Status: implemented

## Problem

安装包需要携带可离线读取的创作知识和配套脚本。同步会按约定从上游重建固定副本，手工修改难以在下次同步时保留，也会让发布内容偏离记录的上游提交。

## Decision

[固定资产](../../../../packages/knowledge/) 包含 Oh Story、Drama Skills、NovelToGame 与 video-recap-skills，当前依次为 14、12、5、2 个 Skills。每套 `manifest.json` 都记录上游仓库、提交和逐文件 SHA-256。除 Drama Skills 外，其余三套还记录发布版本。通过 `pnpm assets:sync` 或单套同步命令更新，连同 manifest 审查。`pnpm assets:check` 验证文件清单、哈希和各套契约，属于 `pnpm verify`。

平台胶水在同步时按各套规则排除，DSH 的桥接和正文覆盖留在 [Skill provider](../../../../packages/dsh-plugin/src/skill-provider.ts)，固定副本保持上游字节。被替换正文的复审约定见 [Skill 覆盖笔记](../architecture/2026-12-13-skill-scope-and-native-descriptions.md)。当前版本和宿主以 [12 月 20 日同步记录](2026-12-20-sync-oh-story-0.13.4-game-0.10.0-video-1.1.0-dsh-rc.4.md) 为准。

## Alternatives considered

重建前的蓝图 ADR-005 已选用构建期固定版本，以免安装后联网拉取导致版本漂移。最初的同步曾整目录排除 Oh Story 的脚本。`b211cf5` 缩小该规则，让新增的作者记忆脚本随其参考文档一同入包。

## Consequences

发布内容可追溯到具体上游提交。上游修复须经同步、评审和发布才进入用户已安装的版本。同步和破坏性更新的约定见 [贡献指南](../../../../CONTRIBUTING.md)。

来源：`d2ecd033dc0353bbe99074466d26744dbd5f8cfc`（重建前的 ADR-005 见该提交的父版本）、`a79710d`（最初的固定副本）、`ee5bfd6`（准备发布时的目录与检查）、`b211cf5`（同步范围修正）、`e6b76f3`（游戏）、`38b5be5`（视频）、`3a3bcd0`（当前资产版本）。
