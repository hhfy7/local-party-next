# Docker 部署

Docker Compose 启动精简 Node.js 房间服务与固定版本的 Nginx 前端。前端在 `/local-party/` 提供静态页面（入口 HTML 不缓存，带内容哈希的 assets 长期缓存；不存在的资源返回 404），将同源 `/socket.io/` 和 `/api/admin/` 请求转发给后端；视频字节不会上传到服务器。

## 管理入口与口令

开发访问 `http://localhost:5173/admin`，容器访问 `http://localhost:3000/local-party/admin`。登录页沿用观影前端，管理操作需要独立的固定口令，房主没有管理权限。没有默认口令。未配置或格式不正确时，管理接口返回 503，场次记录照常写入。

按启动方式选择配置模板。在项目根目录执行对应的复制命令，已有配置时直接编辑原文件。

| 启动方式       | 模板                                                            | 首次配置                                                  |
| -------------- | --------------------------------------------------------------- | --------------------------------------------------------- |
| 本地开发       | [packages/server/.env.example](../packages/server/.env.example) | `cp -n packages/server/.env.example packages/server/.env` |
| Docker Compose | [.env.example](../.env.example)                                 | `cp -n .env.example .env`                                 |

按模板里的命令生成随机盐的 scrypt 哈希，把完整输出填到对应文件的 `LP_ADMIN_HASH=` 后。仅保存哈希，限制配置文件的读取权限。登录时输入原口令。修改后重启开发后端或按原部署参数重新创建后端容器，这会结束当前场次并使原管理会话失效。

如果只想临时启用，在项目根目录用 Bash 执行以下命令，再从同一终端启动 `pnpm dev` 或 Docker Compose。

```bash
read -rs -p '管理口令 ' password
printf '\n'
LP_ADMIN_HASH=$(printf '%s' "$password" | node scripts/admin-hash.mjs)
unset password
export LP_ADMIN_HASH
```

会话保存在后端内存，Cookie 为 HttpOnly、SameSite=Strict，有效期 8 小时，HTTPS 下启用 Secure。登录按直接连接地址限制每分钟 8 次，成功后重置，经过同一代理的设备共享限额。普通 HTTP 的传输没有加密，限可信环境使用。

## SQLite 数据、备份与恢复

- 开发数据库默认为 `~/.local/share/local-party/local-party.sqlite`。可用 `LP_DATABASE` 指定前端静态目录和项目目录以外的绝对路径。Compose 使用 `party-data` 卷挂载整个 `/app/data` 目录，后端以 node 用户写入。保留卷与附属文件，不要用 `down -v` 更新服务。
- 一个库只能由一个服务持有。启动先取得独占锁，核对 `PRAGMA user_version` 并处理上次中断。当前结构版本为 2。首次启动会在同一事务内给版本 1 的事件表增加可空的诊断字段，旧记录保留，缺少来源时显示「来源未记录」。遇到锁冲突、权限问题或不匹配的版本，先检查是否已有实例、目录属主、可用空间及镜像版本，禁止用空库覆盖原文件。
- 场次结束 7 天后连同事件和任务一起清理，中断且结束时间未知时从发现时起算。关房操作从发生时起独立保留 30 天。启动及运行中每小时清理，时间按 UTC 毫秒存储。备份也需按用途及时清理。

升级数据库前先排空房间并停止后端，记录镜像标签。用 Node.js 24 运行[备份脚本](../scripts/backup-admin.mjs)，脚本支持版本 1 和 2，使用 SQLite 备份 API，校验版本、完整性和外键，拒绝覆盖已有备份。以下示例使用默认开发路径。

```bash
archive=$(mktemp -d)
node scripts/backup-admin.mjs "$HOME/.local/share/local-party/local-party.sqlite" "$archive/backup.sqlite"
```

Compose 可在停服后从容器导出已正常关闭的库，再做一致性备份。以下命令可独立执行。

```bash
archive=$(mktemp -d)
docker compose stop local-party-backend
docker cp lp-backend:/app/data/local-party.sqlite "$archive/source.sqlite"
node scripts/backup-admin.mjs "$archive/source.sqlite" "$archive/backup.sqlite"
docker compose start local-party-backend
```

把校验过的备份和标签移到受保护的持久目录。回滚前核对目标代码支持的结构版本。发布脚本只切换镜像，不会降级数据。只支持版本 1 的旧服务无法直接打开升级后的库，回滚时使用升级前的版本 1 备份，保留版本 2 库以便核对升级后产生的记录。需要恢复时，停服并保留当前卷或目录，把备份复制到**新目录或新卷**，确认属主可读写，使用匹配的镜像和独立数据库路径启动，核对 `/health`、房间记录和操作结果后再切换。不要把原库日志和备份文件混用。

## 质量门禁与发布

GitHub 工作流在 work 和 master 分支验证代码、生产 bundle 及实际容器；只有 master 的完整提交通过全部质量检查才触发 SSH 发布。服务器需要 Git、Docker、Docker Compose及 `flock`。在干净的 master 工作区，手动发布已通过相同质量门禁的完整提交：

```bash
DEPLOY_COMMIT=<40位通过检查的提交哈希> ./deploy.sh
```

脚本使用进程锁避免并发发布，快进更新 master，核对完整提交且拒绝 dirty 工作树。按完整提交哈希标记镜像，并保留已有带标签版本。构建完成后，先请求现有后端进入排空：禁止新建房间，已有成员继续观影。如果检测到活动房间（包括房主恢复期），自动取消发布并恢复接入。首次部署至不支持排空的旧服务或明确计划维护时，先通知用户并确认会话影响，再由运维显式设置 `ALLOW_ACTIVE_ROOMS=1`。后端内存房间仍会在实际服务重启时失效。

新旧前后端作为同一版本一起切换，等待两服务健康检查；失败时自动尝试恢复先前同标签镜像。发布入口 [http://localhost:3000/local-party/](http://localhost:3000/local-party/)。

| 操作             | 命令                                                 |
| ---------------- | ---------------------------------------------------- |
| 只构建已验证版本 | `DEPLOY_COMMIT=<hash> ./deploy.sh build`             |
| 回滚已有镜像     | `./deploy.sh rollback <TAG>`                         |
| 查看状态和日志   | `docker compose ps`、`docker compose logs`           |
| 清理项目悬空镜像 | `./deploy.sh clean`                                  |
| 本机开发镜像     | `TAG=local docker compose build`（不通过发布脚本）   |
| 独立容器 smoke   | `pnpm smoke:container <TAG>`（需项目浏览器测试环境） |

## HTTPS 与网络

远程访问应使用可信 HTTPS（例如已有反向代理或 Caddy），将 `/local-party/`、`/socket.io/` 和 `/api/admin/` 一起转发并保留浏览器请求的 Host（含非默认端口）到前端端口 3000，并支持 WebSocket 升级。后端端口 4000 仅绑定主机回环，维护控制接口仅接收容器本机请求，不由 Nginx 对外代理。

在线点播需要 Node 进程能通过 HTTPS 访问 `api.bilibili.com`，浏览器能直连平台媒体域名。若部署另设 CSP，`media-src` 需保留本地 Blob 并允许 `https://*.bilivideo.com` 和 `https://*.akamaized.net`。无需配置 B 站账号或转发媒体请求。

大文件 OPFS 暂存、Web Locks 与系统文件句柄要求相应浏览器能力及安全上下文。普通局域网 HTTP 可通过系统选片，接收大文件时若站点允许写入 IndexedDB，可使用本地分块暂存。跨网络 P2P 依赖可用的 ICE 直连路径；目前不提供 TURN 中继。部署成功不意味着所有 NAT、代理或防火墙环境都能直连。按[测试规范](TESTING.md)验证浏览器及可控网络场景。
