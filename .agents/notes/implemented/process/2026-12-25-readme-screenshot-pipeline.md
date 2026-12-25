# Agent Note: README 截图用公版题材样例一键重拍

Status: implemented

## Problem

0.2.0 重做了四个工作台，README 仍是 11 月的旧图：游戏和视频还各有一张已移除的「创作画布」。旧图是手工在临时环境里截的，没有脚本可以重拍，所以界面改了图没跟上。`pnpm demo` 只录动图，且正式录制要真实模型 Key。

## Decision

- `pnpm demo:screenshots [name…]` 用打包后的插件启动真实 DSH Web，拍六张 2880×1800 的 WebP：小说、短剧概况、短剧分镜、短剧画布、游戏、视频。
- 短剧与视频样例放在 `scripts/demo-fixtures/showcase`，只有文字，题材取自《西游记》三借芭蕉扇；图片来自相邻的 novel-to-game checkout，运行时读取，视频由 `ffmpeg` 现场合成。
- 右侧对话是固定脚本，由冒烟测试的本地模型服务返回，不调用真实模型。图只用来展示界面，不当作模型效果的证据。
- 图片换新文件名。旧的四张仍留在 `docs/images`：已发布到 npm 的旧版 README 用 `main` 分支地址引用它们，删掉会在 npm 页面留下破图。

## Alternatives considered

- **沿用旧文件名覆盖**：旧版 npm README 会自动显示新图，但那些版本的文字描述的是旧界面，图文对不上。
- **用真实项目截图**：最有说服力，但可用的本地项目素材含来源不明的小说正文，不能放进公开仓库。
- **继续用 GIF**：能看出联动，但体积约是静态图的三倍，界面文字发糊。

## Consequences

界面改动后重拍约一分半钟。拍摄依赖 Chrome、`ffmpeg` 和 novel-to-game checkout，缺哪个会直接报错；不进 CI，图是否过期仍靠发布前人工查看。

## Verification

`pnpm demo:screenshots` 生成全部六张图，逐张查看无加载态、提示条和测试文案。
