# 生产代码规模与维护难点

2026-12-19 在 macOS arm64 上复核 `master` 的 `168990b`。问题是排除测试后还要维护多少源码，哪些改动最容易牵连其他行为。环境为 Node 24.24.0、pnpm 10.34.10、scc 4.1.0、项目自带的 Oxlint 1.97.0。

## 统计范围

| Git 跟踪的生产源码 | 文件数 | 总行数 | 扣除空行和纯注释行 |
| --- | ---: | ---: | ---: |
| 客户端 TS、TSX | 114 | 16,887 | 15,978 |
| 服务端 TS | 45 | 6,736 | 6,392 |
| 共享 TS | 3 | 1,097 | 1,014 |
| 客户端 CSS | 7 | 3,667 | 3,606 |
| 合计 | 169 | 28,387 | 26,990 |

三个包的 `src` 中只计 TS、TSX 和 CSS，含声明文件。另计入口 HTML、Vite 配置、构建、开发、仓库检查和部署脚本，共 29,015 行。两种口径都排除测试、E2E、基准、测试配置、文档原型、媒体、依赖、构建产物和工作流 YAML。

在仓库根目录复测。用 `wc -l` 复核总行数，用 scc 的 Code 列统计扣除空行与纯注释后的行数。

```sh
git ls-files packages | grep -E '/src/.*\.(tsx?|css)$' |
  grep -vE '(__tests__|\.test\.|\.spec\.)' | xargs scc
git ls-files packages scripts deploy.sh | grep -E '\.(tsx?|m?js|sh|html|css)$' |
  grep -vE '(__tests__|\.test\.|\.spec\.|vitest\.config)' | xargs wc -l
```

## 哪些函数需要一起理解多条规则

对上面第一组中的 162 个 TS 和 TSX 文件单独运行 Oxlint。临时配置为 `{"categories":{"correctness":"off"},"rules":{"complexity":["warn",{"max":0}]}}`，用 `-c` 指定配置并传入 `--format=json`。排除 133 个 class field initializer，保留函数、方法、构造器、getter 和回调。1,787 项中，中位数为 2，第 95 百分位为 16，58 项超过 20，其中 10 项超过 40。20 和 40 只用于筛选阅读对象。条件渲染、短路判断、可选链也会计分，分数不能直接换算成故障概率。

| 位置 | 圈复杂度 | 改动时需要核对 |
| --- | ---: | --- |
| [ShareCard](../../../packages/client/src/features/transfer/ShareCard.tsx#L92) | 82 | 房间记录和本机文件状态可能不同。保存后掉线仍应允许打开文件，不能让失败通知覆盖本机结果。 |
| [YouTubePlayback.sample](../../../packages/client/src/features/player/youtube/YouTubePlayback.ts#L343) | 72 | 同一次播放器变化在房主端可能要广播，在成员端可能要追赶或保留个人暂停。 |
| [SourcePicker](../../../packages/client/src/features/player/SourcePicker.tsx#L68) | 70 | 聊天、待播和手动选片共用预览，确认前要复核候选、分集和当前媒体版本。 |
| [PlaybackQuality.player](../../../packages/server/src/sessions/playbackQuality.ts#L201) | 64 | 同时校验样本、判断恢复、记录异常起止。改采样条件时需核对已有诊断结论。 |

建议优先在下次修改分享卡时单独测试“房间结果和本机状态如何决定显示与操作”，沿用[现有保存后断线场景](../../../packages/client/src/features/transfer/__tests__/ShareCard.test.tsx#L121)。播放器已有独立的[时间与跟随规则](../../../packages/client/src/features/player/playback/syncPolicy.ts)，可分别验证房主发布与成员追赶，保留共用的时间计算。无需为降低单个数字统一拆分文件。

## 验证范围

`pnpm lint`、`pnpm test:unit` 和 `pnpm test:coverage` 均通过。客户端 523 项，行覆盖率 87.33%，分支覆盖率 76.07%。服务端 276 项，分别为 93.86%、88.12%。两次运行的是同一组单测。单测中 ShareCard、YouTubePlayback、SourcePicker 的文件分支覆盖率分别为 91.28%、95.78%、79.40%。AdminPage 和 SeriesBanner 均为零，需结合浏览器场景判断。共享包未单独统计覆盖率。

同机 Chromium 单 worker 复测命令如下。使用测试房间与平台夹具，没有跑完整 `pnpm verify`、真实跨网或真机平台验收。

```sh
pnpm test --grep '@quick|手机分 P 连播从选中项开始|YouTube 聊天分享只取单片|P1-07 目标文件已提交后断线' --workers=1
P2P_ALL_INTERFACES=1 pnpm test --grep 'P1-07 目标文件已提交后断线' --workers=1
```

默认策略通过 6/7，覆盖管理关房、重连恢复席位、双端跟播、小文件直传、连播失败后保留原片和 YouTube 推荐与跟随。[129 MiB 保存后断线](../../../e2e/specs/p2p.spec.ts#L1115)在 120 秒时仍显示“正在接收”，最后观察到的上报为 45,618,384 字节，尚未到模拟断线步骤。仅对该项启用[测试接口选项](../../../e2e/fixtures/rtc-browser.ts)单独复测，12.5 秒通过，覆盖提交、断线、恢复和文件校验。两种条件各一次，无法据此确定默认环境慢的原因。后续复测应分开记录传输完成时间和保存后的恢复结果。
