# Docker 部署

仓库使用 Docker Compose 启动 Node.js 房间服务和 Nginx 前端。前端容器在 `/local-party/` 提供静态页面，并将同源的 `/socket.io/` 请求转发到后端服务。两端的 WebRTC 文件传输直接在浏览器之间进行。

## 构建与启动

在装有 Git、Docker 和 Docker Compose 的服务器上，进入仓库根目录运行部署脚本。

```bash
./deploy.sh
```

脚本通过 `git pull --ff-only origin master` 更新代码，以当前提交的短哈希标记两个镜像，再启动服务并等待健康检查通过。前端入口是 [http://localhost:3000/local-party/](http://localhost:3000/local-party/)。本机 4000 端口保留给需要分别转发后端的部署。

| 操作 | 命令 |
| --- | --- |
| 只更新代码并构建镜像 | `./deploy.sh build` |
| 切换到本机已有的镜像版本 | `./deploy.sh rollback <提交短哈希>` |
| 查看容器和日志 | `docker compose ps`、`docker compose logs` |
| 清理本项目的悬空镜像 | `./deploy.sh clean` |

在本机验证当前工作树时，可用 `TAG=local docker compose up --build -d --wait` 构建并启动。脚本和工作流会重启后端，内存中的房间会随之结束。

## HTTPS 入口

公网部署由域名入口提供浏览器信任的 HTTPS。入口可以将网页和 `/socket.io/` 一起转发至前端容器的 3000 端口。已有宿主机 Nginx 也可以将 `/local-party/` 转给 3000，单独将 `/socket.io/` 转给 4000。对 Socket.IO 路径同时支持长轮询和 WebSocket 升级。示例放在宿主机现有的 HTTPS `server` 块内。

```nginx
location /local-party/ {
    proxy_pass http://127.0.0.1:3000;
    proxy_set_header Host $host;
}

location /socket.io/ {
    proxy_pass http://127.0.0.1:4000;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection $connection_upgrade;
    proxy_set_header Host $host;
}
```

在同一 Nginx 的 `http` 块内定义升级头。

```nginx
map $http_upgrade $connection_upgrade {
    default upgrade;
    ''      close;
}
```
