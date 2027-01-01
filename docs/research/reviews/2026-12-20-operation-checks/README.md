# 怎样发现状态与操作之间漏掉的判断

2026-12-20 · `master` 的 `22478a7` · Linux x86_64、Node 24.24.0、pnpm 10.34.10、TypeScript 7.0.2 · [原型补丁](prototype.patch)仅用于在该基线上复测。

**后续实施**　已采用授权字段失效测试、分享资格的穷尽检查和三个事件的单文件发送检查。下文保留原始实验，现行范围见[项目决定](../../../decisions/README.md#房间操作与恢复)和[测试说明](../../../TESTING.md#操作约束)。

在 `34ba2ac` 上实施后，隔离副本复现了缺少授权字段用例、资格结果未处理、删去成员标识比较和三个事件分别出现第二个发送文件四类错误。正常版本通过 `pnpm verify quick`，包括 14 条脚本测试、742 条客户端单测、319 条服务端单测及 4 条 Chromium 回归。未复测真机跨网传输。

[选片授权](../../../../packages/client/src/features/player/localMedia.ts)核对五个字段。[原有单测](../../../../packages/client/src/features/player/__tests__/localMedia.test.ts)覆盖了连接、请求、场次、影片版本和房主角色，唯独没有单独改变成员标识 `clientId`。在副本中删掉这一项比较，该文件的 16 条测试仍全部通过。**建议先让授权字段决定测试表必须有哪些行。** 这能发现真实的测试缺口，无需再维护一份全房状态清单。

## 三种遗漏怎样区分

| 观察到的现象 | 问题 | 适合的检查 |
| --- | --- | --- |
| 本地能报错，交付时没人执行 | 检查未执行 | [交付约定](../../../../AGENTS.md#验证改动)要求最终版本通过 `pnpm lint`。这是工作约定，未增加推送拦截。 |
| 新增一种授权字段或判断结果，旧代码仍能编译 | 分支未穷尽 | 让实际类型决定测试或界面必须处理的键。 |
| 分支都在，成员已匹配却仍留在勾选名单 | 业务不变量被破坏 | 测试操作顺序和可见结果，再故意删改条件验证测试是否有效。 |

最值得防的是第三种。它能绕过类型检查，第二种检查则能提醒人把漏掉的情况写进测试。以下按收益排序。

## 实验一 让选片授权决定测试覆盖范围

[房间约束](../../../proposals/0012-room-consistency.md#状态关系与约束)要求旧授权失效。`publicationIntent` 保存本次选片所依赖的事实，`canPublish` 提交前重新核对。[在线选片](../../../../packages/client/src/features/player/onlineSelection.ts)与本地文件共用这条规则。

原型只改测试，把手写的字符串数组和一串 `if` 换成每行一个动作的表。关键类型可以简写为

```ts
type Field = keyof NonNullable<Publication>
type Cases = Record<Field | 'role', Change>
```

`Change` 表示改变一个条件的函数。五个字段名从授权对象推导。另列 `role`，因为当前是否为房主在取得授权时判断，授权对象本身没有这个字段。测试逐行调用函数，再尝试发布，断言没有发布也没有发消息。

| 故意改动 | 原型观察 |
| --- | --- |
| 从测试表删掉 `clientId` 一行 | 类型检查报 TS2741，缺少 `clientId`。 |
| 在授权返回值增加假设字段 `hostEpoch` | 同样报 TS2741，缺少 `hostEpoch`。 |
| 保留表，从 `canPublish` 删去 `clientId` 比较 | 新增用例失败，发布函数实际被调用一次。恢复比较后 17 条通过。 |

这是单独改变一个输入的单测，证明该条件有测试保护。没有证据表明线上能在同一连接里单独改变成员标识。类型也不能确认测试动作真的改对了字段。

## 实验二 让分享资格决定可见操作

[分享资格](../../../../packages/client/src/features/transfer/shareEligibility.ts)按顺序判断房主或待签收、已有邀请、已经匹配，最后才是可邀请。四处客户端调用中，[分享名单](../../../../packages/client/src/features/transfer/SharePicker.tsx)要解释每种结果。[发送前复核](../../../../packages/client/src/features/transfer/useP2PManager.ts)只放行 `eligible`，服务端仍须按[当前房间](../../../../packages/server/src/socket/handlers/p2pHandler.ts)独立核对身份、影片和接收者。

在副本中给 `User` 加假设字段 `acceptsInvites?: boolean`，再让资格函数在值为 `false` 时返回 `paused`。原客户端两步都通过类型检查。甲为房主，乙暂停接收，丙可接收。打开面板仍能勾选乙，点击后才提示重新选择，发出的邀请数为零。这是模拟新增功能的后果。

原型把名单实际渲染的控件放进表，键来自 `ReturnType<typeof shareEligibility>`。不可用时隐藏，忙碌和已匹配显示说明，只有明确可邀请才显示勾选框。多出 `paused` 后，类型检查直接指出缺行。补上「暂停接收」标签后，新例和原有匹配用例均通过。其他只关心能否邀请的调用方保留正向判断。

再把名单订阅中的 `=== 'eligible'` 改成 `!== 'busy'`。此时 `pnpm lint` 通过，[页面回归](../../../../packages/client/src/pages/__tests__/RoomPage.test.tsx)失败。房主勾选乙，乙随后匹配成功，按钮应变为「邀请 0 位成员」。还应覆盖失去资格后立即恢复、移交后立即归还，两种情况下旧选择都应失效。只看最后一次渲染会漏掉中间的撤销。

## 实验三 跨文件只检查能观察的事实

[现有脚本](../../../../scripts/check-doc-links.mts)已经用[语法树](../../../../scripts/contracts.mts)核对协议声明、发送、监听、文档中的事件名。对客户端每个发送调用记录事件名和文件路径，得到 48 处调用、34 个事件名。四个事件分布在多个文件中，分别是 `end_transfer`、`online_ready`、`playback_command`、`update_follow_state`。例如两套播放器都能发播放命令。

原型只对 `send_transfer_offer`、`publish_file`、`select_video` 试验单文件发送约束。把已有的发送事件集合改为按事件记录文件集合。第二个文件直接发送邀请时，原脚本和客户端类型检查均通过，原型列出冲突的两个路径。测试还验证了同文件多次调用、未限制的事件、已失效的规则。

这项检查只能数文件。单独移动发送点、同文件绕过复核、通过别名间接调用都可能漏掉。新增事件也不会自动加入限制。建议等确有多个入口重复校验或绕过校验的风险时再启用，避免脚本依赖业务函数名、源码行号或文件布局。

## 新增状态时怎样查影响

1. 先问哪些决定会变化。例如「暂停接收」是否禁止新邀请、是否撤销旧勾选、是否影响已经开始的传输。这三件事需要分别确认。仅给 `User` 增加字段，工具无法替产品作答。
2. 在负责该决定的模块修改判据，沿调用方检查展示、执行前复核和失效处理。对有限结果要求穷尽，对操作授权的字段逐项测试。服务端权限另查事件处理器。
3. 至少举一个允许、一个拒绝和一个恢复后的例子。判断拒绝时同时看界面提示、发出的消息和房间是否改变。删掉新增判断再跑，确认失败原因与预期一致。

```sh
node scripts/lsp.mts callers packages/client/src/features/player/localMedia.ts canPublish
node scripts/lsp.mts callers packages/client/src/features/transfer/shareEligibility.ts shareEligibility
rg -n 'send_transfer_offer' packages/server/src
```

查引用只能找到已经写出的关系。`keyof ClientToServerEvents` 还包含诊断、测延迟等事件，又不含本地勾选。把它当作业务操作全集，会同时引入无关规则并遗漏本地动作。若同一模块将来已有有限的操作联合类型，可直接用其成员约束决策表的行，避免再手写一份名单。

## 可以直接用于需求的术语

按本次对实现选择的影响排序。链接指向采用相应概念的项目或资料，无需安装新框架。

| 术语与含义 | 对应的担心 | 可以直接交给开发者的任务 |
| --- | --- | --- |
| 1. [穷尽检查](https://www.typescriptlang.org/docs/handbook/2/narrowing.html)要求有限集合中的每一项都有处理方式。 | 新增字段时忘记补用例 | 用 [TypeScript 的 satisfies](https://www.typescriptlang.org/docs/handbook/release-notes/typescript-4-9.html) 和授权对象的键约束测试表。 |
| 2. [不变量](https://hypothesis.readthedocs.io/en/latest/stateful.html)是每一步之后都必须成立的规则。 | 资格恢复后旧选择复活 | 断言失效的旧勾选必须经用户重新选择才能生效。 |
| 3. [守卫条件](https://stately.ai/docs/guards)决定当前是否允许执行某个动作。 | 不同入口的判断不一致 | 让本地发布和在线选片在提交前复用 `canPublish`。 |
| 4. [决策表](https://docs.camunda.io/docs/components/modeler/dmn/decision-table/)把输入条件和对应结果逐项列清楚。 | 想一眼看出谁能被勾选 | 让分享名单直接用资格结果选控件，删除默认可勾选的分支。 |
| 5. [变异测试](https://stryker-mutator.io/docs/)通过故意改错一处代码，检查测试能否发现。 | 现有测试全过仍会漏条件 | 临时删去成员标识比较，确认对应用例失败。 |
| 6. [有状态测试](https://hypothesis.readthedocs.io/en/latest/stateful.html)让上一步的结果影响下一步可做的动作。 | 操作顺序改变结果 | 从已勾选开始，依次模拟移交、归还、确认，核对发送数。 |
| 7. [参照完整性](https://www.postgresql.org/docs/current/ddl-constraints.html)要求一处引用的对象在另一处存在。 | 跨模块登记遗漏 | 检查受限制事件名仍有对应的协议声明和发送点。 |
| 8. [契约测试](https://docs.pact.io/)分别检验通信双方能否按约定收发消息。 | 客户端和服务端理解不同 | 验证旧版本邀请收到拒绝，并验证客户端能正确处理拒绝。 |
| 9. [组合测试](https://csrc.nist.gov/projects/automated-combinatorial-testing-for-software)选取覆盖多个因素交互的样本。 | 断网、换片和角色变更多到测不完 | 优先覆盖角色、连接、影片版本的交叉情况，另外保留顺序敏感用例。 |

三个相邻领域提供了不同的办法。数据库的参照完整性能查出孤立引用，不能证明权限正确。业务决策系统的决策表适合解释有限结果，单张当前状态表无法表达中途失权。自动化测试中的有状态测试和不变量适合处理操作历史，仍需人写出正确的预期，模拟时序也代替不了真实网络。

**建议的需求表述**

> 按业务模块集中关键操作的守卫条件。用授权字段约束失效测试表，用有限的判断结果约束界面决策表。对失效和恢复过程检验不变量。复用现有协议脚本检查能静态识别的跨文件关系。新增规则时用一次故意遗漏验证它能报出具体字段、操作或文件。

## 复测

从仓库根目录在临时目录还原基线。补丁仅包含测试表、名单渲染和协议检查原型及脚本测试。假设功能和故意删掉的判断不在补丁内。

```sh
patch="$PWD/docs/research/reviews/2026-12-20-operation-checks/prototype.patch"
study=$(mktemp -d)
git archive 22478a7 | tar -x -C "$study"
cd "$study"
pnpm install --frozen-lockfile
git apply --check "$patch"
git apply "$patch"
pnpm lint
pnpm --filter @local-party/client exec vitest run localMedia.test.ts RoomPage.test.tsx
```

实测补丁应用后静态检查通过，脚本测试 14 条、上述客户端测试 68 条通过。按上文单独删字段、删比较或新增资格结果可复测失败分支，每次还原后再试下一项。复测第二发送点时，在另一客户端源码文件添加直接调用 `socket.emit('send_transfer_offer', ...args)`，执行 `node scripts/check-doc-links.mts`。单独运行脚本只检查结构。

[根命令](../../../../package.json)中的 `pnpm lint` 会跑脚本测试、协议和文档检查、类型检查、代码检查及 Shell 语法检查。它没有运行上述客户端行为测试。[完整验证和 quick](../../../../scripts/verification.mts)均包含静态检查和单测。上述实验未执行端到端浏览器或真实跨网测试。
