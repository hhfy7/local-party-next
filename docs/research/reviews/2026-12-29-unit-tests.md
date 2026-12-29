# 哪些真实故障值得用单测拦住

2026-12-29 · `master` 基线 `e447751` · Linux x86_64、Node 24.24.0、pnpm 10.34.10、Vitest 5.1.2

先找用户会损失什么，再选能观察到这个结果的最低成本测试。重复关房、删除另一标签页的进度、覆盖已轮换的回房凭据都可以在本地验证。若目标是确认浏览器真的释放了存储空间，仍要测实际存储。

## 全仓取舍

- **漏测风险。** 测试执行过一个分支，删掉关键判断后仍可能通过。这次先读[协议](../../COMMUNICATION_PROTOCOL.md)和现有断言，再做改错实验核对。优先查需要跨两次操作的规则，例如打开确认框后，另一个页面改变了数据。
- **运行成本。** 基线客户端 57 个文件各自创建 jsdom，环境初始化占 Vitest 统计时间的 62%。本次复用现有文件和夹具，使用模拟时钟、小分块、受控回执。服务端直接验证共享权限和处理器。不增加浏览器场景和 CI 步骤。
- **证据边界。** `pnpm verify --list` 列出 275 条默认浏览器用例。真实网络、解码、跨页存储锁和字节完整性仍由[浏览器与传输专项](../../testing/transfer.md)验证。[既有计时](../../PERFORMANCE.md#流水线分组与耗时)中十条浏览器测试用时 203.3 秒，不能用这组历史样本推算全套时间。

## 运行成本和剩余缺口

`pnpm test:unit` 从 1,236 条增至 1,270 条，客户端 913 条、服务端 357 条均通过。前后各计一轮，分别为 35.1 秒和 34.5 秒。`pnpm test:coverage` 分别为 40.7 秒和 38.2 秒。两组计时都有环境波动，不能据此判断提速。

客户端分支覆盖率从 76.18% 到 77.16%，服务端从 88.52% 到 88.74%。[按服务端用例单独统计共享代码](../../TESTING.md#单测与覆盖率)从 95.23% 到 96.03%。例如 `useResume.ts` 从 47 个分支中命中 13 个增加至 39 个，主要补了分享卡发起查询后，暂存到期、消失或读取失败时的处理。

本次新增 34 条，复用 10 个测试文件。下表按业务后果归类，给下方两条复测命令加 `--reporter=json`，按新增用例的 `duration` 求和。各行独立取整，一轮合计约 200 毫秒，不含进程和环境初始化，不能当作整套命令增加的时间。

| 范围 | 新增 | 合计耗时 | 判断依据 |
| --- | ---: | ---: | --- |
| 回房和移交 | 7 | 11 ms | 拒绝回房后留下哪份凭据，何时可把控制权交给成员 |
| 待播和服务端选集 | 5 | 6 ms | 新旧目录是否仍指向房主选定的集和连播范围 |
| 字幕 | 4 | 21 ms | 跨块中文、压缩后正文、换片取消、上传失败保留原轨 |
| 续传和传输诊断 | 9 | 82 ms | 旧确认能否删除新进度，浏览器回收与暂拒访问的区别，何时算完成 |
| 管理与播放诊断 | 9 | 81 ms | 关房回执、退出与轮询竞争、房主故障和单端等待的区别 |

需要更多证据时，优先复用以下场景。

- 管理页和聊天中仍有大量渲染分支。管理端筛选和跨场次跳转见[管理回归](../../../e2e/specs/admin.spec.ts)，聊天封面与列表位置见[聊天回归](../../../e2e/specs/online-video.chat.spec.ts)。单测中的标签判断不能证明窄屏上操作可见。
- [断点存储](../../../packages/client/src/features/transfer/resumeStore.ts)仍依赖真实 IndexedDB 事务和跨页锁。单测只控制读取和写入的结果。要核对物理删除、事务中止或刷新后复用，请选[断点续传专项](../../testing/transfer.md#断点续传)。
- [服务端存储线程](../../../packages/server/src/storage/worker.ts)未被包内单测覆盖。进程重启、落盘结果和异常退出见[管理与存储回归](../../TESTING.md#管理与存储回归)。

## 改错对照

在仓库副本里每次只改下表一项，先跑基线的对应测试文件，再用本次版本的同一文件重跑，随后还原。十次基线文件均通过，加入新用例后十次都能报错。这些是模拟回归，每次只比较指定文件，其他文件或浏览器测试也可能发现同一问题。

| 故意制造的错误 | 新测试观察的后果 |
| --- | --- |
| 从头接收时不核对上次看到的断点版本 | [续传写入](../../../packages/client/src/features/transfer/__tests__/resume.test.ts)会尝试删除另一页面接手或推进的断点。 |
| 暂存首段读取返回后不检查查询是否已失效 | [分享卡](../../../packages/client/src/features/transfer/__tests__/ShareCard.test.tsx)在暂存已清理后又显示「继续接收」。 |
| 清理回房凭据时只核对场次，忽略凭据轮换 | [入房回执](../../../packages/client/src/features/room/__tests__/roomRequests.test.ts)会清掉新标签刚保存的凭据。 |
| 移交时跳过入房确认检查 | [共享规则](../../../packages/server/src/__tests__/unit/sharedRules.test.ts)允许尚未确认入房的成员接任。 |
| 连播时连起点之前的集数也要求完全相同 | [待播](../../../packages/client/src/features/player/__tests__/UpNext.test.tsx)会因第一集更新，拒绝从未变化的第二集开始连播。 |
| 允许把原视频的 P2 套用到只有 P1 的另一集 | [服务端选集](../../../packages/server/src/__tests__/unit/sourceHandler.test.ts)发出本应拦下的第二次上游请求。 |
| 下载下一块字幕前不检查取消信号 | [字幕下载](../../../packages/client/src/features/subtitle/__tests__/useSubtitle.test.tsx)在换片后继续拉取旧字幕。 |
| 收齐字节时就显示 100% | [传输诊断](../../../packages/server/src/__tests__/unit/admin.test.ts)在写入尚未提交、房间尚未确认时误报完成。 |
| 关房返回 503 后，忽略按原操作号查到的成功记录 | [管理详情](../../../packages/client/src/features/admin/__tests__/Details.test.tsx)无法结束已成功的关房操作。 |
| 退出时把会话已过期的 401 也当作网络故障 | [后台刷新](../../../packages/client/src/features/admin/__tests__/useAdminSnapshot.test.ts)仍保留上次的房间明细，没有返回登录页。 |

## 复测

在根目录按需运行。第一组含少量组件渲染，第二组在 Node 中执行。

```sh
pnpm --filter @local-party/client exec vitest run ShareCard.test.tsx resume.test.ts roomRequests.test.ts UpNext.test.tsx useSubtitle.test.tsx Details.test.tsx useAdminSnapshot.test.ts
pnpm --filter @local-party/server exec vitest run sharedRules.test.ts sourceHandler.test.ts admin.test.ts
```

## 下次怎样选场景

| 按影响排序的方法 | 在这个项目里可以提出的要求 |
| --- | --- |
| 1. [测试金字塔](https://martinfowler.com/articles/practical-test-pyramid.html)把大部分判断放在小而快的测试中。 | 把续传资格留在单测，只用真实传输证明能收到正确文件。 |
| 2. [不变量](https://hypothesis.readthedocs.io/en/latest/stateful.html)是操作前后都必须成立的约束。 | 不论标签页切换几次，旧确认都不能删除更新的断点。 |
| 3. [变异测试](https://stryker-mutator.io/docs/)故意改错实现，观察哪些断言失败。 | 在副本里去掉版本比较，核对失败原因指向误删风险。 |
| 4. [测试规模](https://testing.googleblog.com/2010/12/test-sizes.html)按网络、存储和真实等待等依赖区分成本。 | 先查能否用内存数据验证，避免重复启动服务和浏览器。 |
| 5. [输入输出故障测试](https://www.sqlite.org/testing.html)有意让读写失败，检查系统如何处理。 | 区分文件已被回收和访问暂时受限，只有前者清理失效记录。 |
| 6. [模拟时钟](https://vitest.dev/guide/mocking/timers)让测试推进时间而无需实际等待。 | 在断点到期前十秒收到新邀请，核对到期前后可执行的操作。 |
| 7. [表驱动测试](https://go.dev/wiki/TableDrivenTests)用一组输入与预期结果复用同一段检查。 | 用房间播放、暂停、缓冲三种状态核对等待中的成员能否接任。 |
| 8. [分支覆盖率](https://coverage.readthedocs.io/en/latest/branch.html)统计执行过的条件去向。 | 用未覆盖的路径寻找线索，再按出错后果决定是否补测。 |

数据库的读写故障测试适合检验失败后能否重试，浏览器实际回收策略还要用真存储验证。支付系统用[幂等键](https://docs.stripe.com/api/idempotent_requests)关联同一次操作。这里借用操作身份来查证关房结果，不能据此推断可以重发关房请求。

> 从全仓找真实操作中可能丢数据、误授权或误报成功的路径。优先写能观察后果的小测试。对关键判断做一次改错对照，保留只有真实浏览器才能提供的验收证据。
