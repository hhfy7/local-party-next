# 工程、验证和发布讨论记录

[历史目录](README.md) · [现行资料](../README.md) · [项目决定](../decisions/README.md)

| 日期 | 当时状态 | 经过与证据 |
| --- | --- | --- |
| 2026-12-19 | 已实施 | 直传增加 8 项本地 UDP 回归后，两个分片耗时相差 172 秒。改用[按场景分组](../TESTING.md)，末轮重叠用例放行收集结束信号。见[前后计时](../PERFORMANCE.md#流水线分组与耗时)。 |
| 2026-12-13 | 分片方式和[部署条件](../decisions/README.md#管理与发布)已于 2026-12-19 调整 | [当次推送](https://github.com/hhfy7/local-party-next/actions/runs/49046945098)中，常规浏览器测试用时 5 分 43 秒，决定将它拆成五片，真实 P2P 分两片，单测与构建冒烟独立执行。每台运行机保留单 worker，避免干扰播放采样。三组全部通过才部署。见[工作流](../../.github/workflows/deploy.yml)和[分片复测](../TESTING.md)。本地命令保持不变。 |
| 2026-12-12 | 已实施 | 通过 engine.io-client 升级修复 [ws 安全公告](https://github.com/advisories/GHSA-37g9-w4hg-h9qr)，集中管理跨包版本并检查依赖声明。见[依赖维护](../TESTING.md#依赖维护)。 |
| 2026-12-12 | 已实施 | 升级 TypeScript 7，业务代码与测试统一启用索引访问和精确可选属性等严格检查。Oxlint 负责静态检查，Oxc Parser 核对协议，保留 Prettier 与 Tailwind 排序。见[静态检查与格式化](../TESTING.md#静态检查与格式化)和[协议检查回归](../../scripts/check-contracts.test.mjs)。 |
| 2026-12-12 | 已确定 | 项目所有者确认复用 Socket 连接和重连提示前端更新，不轮询、不强制刷新，以免打断用户操作。按[实际构建时间](../CURRENT_ARCHITECTURE.md#构建与诊断)区分同一提交的不同构建，旧分包不可用时引导[手动刷新](../../e2e/smoke/client-update.mjs)。 |
| 2026-12-12 | 已确定 | 项目所有者确认只维护[一份 Compose](../../docker-compose.yml)。ECS 的代理地址留在部署用户环境，按需为构建启用宿主机网络。保留 Docker 服务已有的拉取代理，不给运行容器或其他项目注入构建代理。见[部署与验证](../DEPLOYMENT_GUIDE.md#docker-与-npm-构建代理)。 |
| 2026-12-12 | 已由 12 月 13 日的分片方案取代 | 项目所有者确认将[常规验证和 P2P](../../.github/workflows/deploy.yml)拆到独立运行机并行执行，缩短等待时间并避免干扰播放采样。两项均通过才自动部署。本地保留串行验证，代理隧道下直连超时见 [P2P 快速检查](../TESTING.md#p2p-快速检查)。 |
| 2026-12-12 | 已确定 | 项目所有者确认手动运行 [deploy.sh](../../deploy.sh) 拉取并部署 master，Actions 继续限定已验证提交。按用户要求，发布默认不因活动房间而取消，保留可选的空闲检查。[手动部署](../DEPLOYMENT_GUIDE.md#手动部署) · [部署保护测试](../../e2e/smoke/deploy-guards.sh) |
| 2026-12-12 | 依赖冻结已解除 | 项目所有者确认冻结依赖，按[工程执行稿](../research/reviews/2026-12-12-project-review/01-engineering.md)做中等规模重构。六项架构调整、15 项修复、性能和新增测试分别验收。[产品候选](../research/reviews/2026-12-12-project-review/02-product.md)待工程验收后讨论，暂不实施。 |
| 2026-12-12 | 已复测 | 重构前常规验证通过，额外复测发现误选文件公开、邀请遗漏、超时占座、退房重入、旧片占用和跟随偏差等问题。见[复现条件](../research/reviews/2026-12-12-project-review/01-engineering.md)和[逐项复验](../research/reviews/2026-12-12-project-review/03-acceptance.md#逐项复验)。 |
| 2026-12-12 | 已确定 | 用户确认后端打成一个文件，前后端共用一个容器，只带构建产物。保留服务器拉取代码并重新构建的方式，CI 不传镜像。[工作流](../../.github/workflows/deploy.yml) · [发布脚本](../../deploy.sh) · [部署](../DEPLOYMENT_GUIDE.md) |
