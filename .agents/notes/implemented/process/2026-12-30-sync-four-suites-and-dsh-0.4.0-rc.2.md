# Agent Note: 同步四套上游并把宿主线移到 DSH 0.4.0-rc.2

Status: implemented

## Problem

1. DSH 的 npm `latest` 与 `next` 都到了 `0.4.0-rc.2`，本仓库声明的 `0.3.0-rc.4`、`0.3.0-rc.5`、`0.4.0-alpha.1` 三条线都已被取代。已发布的 0.2.1 在 `0.4.0-rc.2` 上能装能用，但 README 仍让新用户装旧宿主。
2. 四套上游都有新版：Oh Story 0.14.1、Drama Skills 0.14.4、NovelToGame 0.10.1、video-recap-skills 1.2.0。
3. 上游创作台刚修的几类问题，本插件自己的工作台也有：Windows 换行被改写、BOM 丢失、名字互相包含的人物配错图。同步不带上游的创作台，只能在这里各自修。

## Decision

- 宿主收口为一条线 `0.4.0-rc.2`，范围 `>=0.4.0-rc.2 <0.4.1-0`，`legacyPlugin` 为 `0.2.1`；新增 `legacySince`，写明它最早支持到 `0.3.0-rc.4`，避免让更旧的宿主固定一个装不上的版本。删除 `compat/hosts/`。
- 四套上游都从正式 tag 的提交同步。审阅哈希没有触发；`scripts/demo-fixtures/sources.json` 的短剧提交随之更新，样例文件逐字节不变。
- 换行在编辑器里还原：输入框只认 `\n`，写回缓冲时按原文件的换行转换，撤回到原文时直接用磁盘上的内容。
- BOM 在写入时补回：读取仍去掉它，Markdown 与 JSON 解析因此不受影响。
- 保存接口返回写入的文本，不用 DSH 的 `outcome.after`：后者已把换行统一成 LF，编辑器据此会在下一次保存时丢掉 CRLF。
- 图片提示词按名字开头配对时，同类里更长的名字优先（林夏宁不归林夏）。一条提示词同时覆盖造型和人物时，依次按标题、编号、最长的名字决定显示谁的设定；人物仍不单独占一张卡。
- 同步脚本把上游地址统一记成 GitHub 的 https 地址，来源不是 GitHub 就报错。这次从本机克隆同步时，清单里一度写进了本机路径，一致性检查发现不了，每日上游检查会因此失败。

## Alternatives considered

- 保留 `0.3.0-rc.5` 或 `0.4.0-rc.1` 作第二条线。两者在几天前还是 npm `latest`，用户可能更多；代价是多一条打包测试与一个类型检查工程，而且 `0.3.0` 没有 `getRegistration`，Agent Mode 修复要多留一条分支。固定 0.2.1 已够用。
- 同时支持 `0.4.1-alpha.1`。试改约 30 行后 16 个场景过 15 个，余下的是 Agent Mode 下的实时显示，需要先定产品做法；预发布接口也还会变。DSH 会拒绝安装，不会装上后再坏。
- 读取时保留 BOM。改动最小，但首行标题、JSON 与分镜解析都要各自跳过它。

## Consequences

- 停在 `0.3.0-rc.4` 至 `0.4.0-rc.1` 的用户要升级 DSH 或固定 0.2.1；更早的只能升级。
- 每日 canary 会继续在 `0.4.1-alpha.1` 上失败，直到单独适配。
- 混用两种换行的文件，改动后统一成较多的那一种；没有改动或全部撤回时原样保留。

## Verification

`pnpm verify`、`pnpm test:dsh`（`0.4.0-rc.2`，含 `agent-mode-tools`）。没有运行调用真实模型的 `pnpm test:dsh:real`。

来源：zenstory-ai/oh-story@31cd89101807a036b8be303f51dc300ccdab4cbc、zenstory-ai/drama-skills@11e51cd71b306b5c8243bdaa4247caee9d63fbd1、zenstory-ai/novel-to-game@d87cec34e1a08bcb91de9325a6a93139d8718f43、zenstory-ai/video-recap-skills@9f0a3c6591493e9bb409e5e0053f37002b7bec32
