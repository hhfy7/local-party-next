# Docker 部署

Docker Compose 启动精简 Node.js 房间服务与固定版本的 Nginx 前端。前端在 `/local-party/` 提供静态页面（入口 HTML 不缓存，带内容哈希的 assets 长期缓存；不存在的资源返回 404），将同源 `/socket.io/` 请求转发给后端；视频字节不会上传到服务器。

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

远程访问应使用可信 HTTPS（例如已有反向代理或 Caddy），将 `/local-party/` 与 `/socket.io/` 一起转发到前端端口 3000，并支持 WebSocket 升级。后端端口 4000 仅绑定主机回环，维护控制接口仅接收容器本机请求，不由 Nginx 对外代理。

哔哩哔哩点播需要 Node 进程能通过 HTTPS 访问 `api.bilibili.com`，浏览器能直连平台媒体域名。若部署另设 CSP，`media-src` 需保留本地 Blob 并允许 `https://*.bilivideo.com` 和 `https://*.akamaized.net`。无需配置 B 站账号或转发媒体请求。

大文件 OPFS 暂存、Web Locks 与系统文件句柄要求相应浏览器能力及安全上下文。普通局域网 HTTP 可通过系统选片，接收大文件时若站点允许写入 IndexedDB，可使用本地分块暂存。跨网络 P2P 依赖可用的 ICE 直连路径；目前不提供 TURN 中继。部署成功不意味着所有 NAT、代理或防火墙环境都能直连。按[测试规范](TESTING.md)验证浏览器及可控网络场景。

## YouTube 点播

1. 在 [Google Cloud 控制台](https://console.cloud.google.com/apis/library/youtube.googleapis.com)启用 YouTube Data API v3，创建仅允许调用该 API 的服务端密钥。固定出口可再限制来源 IP。留意查询配额。
2. 本地开发在 `packages/server/.env` 设置 `YOUTUBE_API_KEY` 后启动 `pnpm dev`。Compose 部署在项目根目录的 `.env` 或部署进程环境设置同名变量，后端容器在创建时读取。密钥只在后端运行时使用，不要设置为 `VITE_*`、提交到 Git 或写入镜像。未配置时不发起 YouTube 请求。未配置、密钥无效或配额耗尽时，房主粘贴 YouTube 链接会看到「暂不支持 YouTube 播放」，哔哩哔哩和本地影片仍可用。
3. 服务端需能访问 `https://youtube.googleapis.com`。每台观影设备都要能加载 YouTube 脚本、嵌入页面和媒体。自定义 CSP 时检查 `script-src`、`frame-src` 对 `https://www.youtube.com` 的许可及脚本依赖，封面预览需要 `img-src` 允许 `https://i.ytimg.com`。浏览器需能向嵌入页面提供站点来源，建议保留 `strict-origin-when-cross-origin`。禁止发送 Referer 可能导致播放器错误 153。
4. 上线前核对 [YouTube 开发者政策](https://developers.google.com/youtube/terms/developer-policies)、站点隐私披露及当地同意要求。用[真实平台验收步骤](TESTING.md#youtube-点播)在目标域名和两端实际网络验证。
