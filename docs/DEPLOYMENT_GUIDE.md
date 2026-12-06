# Docker 部署

Docker Compose 启动 Node.js 房间服务与 Nginx 前端。前端在 `/local-party/` 提供静态页面，将同源 `/socket.io/` 请求转发给后端。视频不会通过业务服务器传输。

## 构建与启动

已安装 Git、Docker、Docker Compose 的服务器在仓库根目录运行：

```bash
./deploy.sh
```

脚本快进更新 master，使用 Git 提交短哈希标记镜像，启动容器并等待健康检查。前端入口为 [http://localhost:3000/local-party/](http://localhost:3000/local-party/)。

| 操作                 | 命令                                            |
| -------------------- | ----------------------------------------------- |
| 只更新代码并构建镜像 | `./deploy.sh build`                             |
| 启动已存在的镜像版本 | `./deploy.sh rollback <提交短哈希>`             |
| 查看状态和日志       | `docker compose ps`、`docker compose logs`      |
| 清理悬空镜像         | `./deploy.sh clean`                             |
| 测试当前本地工作树   | `TAG=local docker compose up --build -d --wait` |

GitHub 工作流先执行质量检查，只在 master 对应提交检查通过后 SSH 部署；若检查期间 master 已前进，跳过本次部署，等待新提交通过检查。后端内存房间在部署、停止或崩溃后失效；两位成员需要重新进入新的房间。前后端共享当前协议，部署时一起更新。

## HTTPS 与网络

远程访问应使用可信 HTTPS（例如已有反向代理或 Caddy），将 `/local-party/` 与 `/socket.io/` 一起转发至前端端口 3000，并支持 WebSocket 升级。后端 4000 只供本机/容器服务，避免直接对外暴露。实际域名、证书、防火墙和适用地区的合规要求由部署环境确定。

大文件 OPFS 暂存、Web Locks 与系统文件句柄要求浏览器支持相应 API 和安全上下文。普通局域网 HTTP 可以使用普通文件选择及小文件传输，但不能假定大文件磁盘接收可用。

跨网络 P2P 依赖双方可用的 ICE 直连路径。当前版本不提供 TURN 中继；部署成功不意味着任意运营商、代理或防火墙都能建立直连。按 [测试与验收](TESTING.md)验证浏览器功能与可控网络场景。
