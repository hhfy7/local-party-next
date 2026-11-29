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

## 免费托管选项

房间状态保存在 Node.js 进程内。托管平台应运行一个房间服务实例，同时让页面和 `/socket.io/` 使用同一个 HTTPS 域名。前端构建的入口是 `/local-party/`。打开邀请链接时，入口还需把房间深链接交给前端路由。

| 平台 | 免费入口 | 用于中国大陆访问时的取舍 |
| --- | --- | --- |
| Render Free | `*.onrender.com`、自动 TLS、WebSocket。 | 提供新加坡区域，15 分钟无入站流量会休眠。用单个 Web Service 同源提供构建产物和 Socket.IO。未添加付款方式时，流量超额会暂停服务至下个周期。[免费档](https://render.com/docs/free) · [区域](https://render.com/docs/regions) · [TLS](https://render.com/docs/tls) · [WebSocket](https://render.com/docs/websocket) |
| Northflank Sandbox | `*.code.run`、自动 TLS、WebSocket。价格页列出两个免费服务，需要有效付款方式。 | 官方区域接口将 Asia East 和 Asia Southeast 分别映射到香港及新加坡。先确认免费项目能选到这些区域，再实测目标运营商。可将前端设为公网服务，后端设为同项目内网服务，复用 Docker 构建。Nginx 上游要改成实际服务地址。[价格](https://northflank.com/pricing) · [区域](https://api.northflank.com/v1/regions) · [公网端口](https://northflank.com/docs/v1/application/network/configure-ports) |
| Railway Free | `*.up.railway.app`、自动 TLS、WebSocket。每月 1 美元用量额度，无需绑卡。 | 免费档不能自选区域。空闲约 5–10 分钟后休眠，额度用尽后停到下个周期，适合低频试用。[免费档](https://docs.railway.com/pricing/free-plan) · [公网入口](https://docs.railway.com/networking/public-networking) · [WebSocket](https://docs.railway.com/networking/public-networking/specs-and-limits) |
| Koyeb Free | `*.koyeb.app`、托管 TLS、WebSocket。每组织一个免费实例。 | 免费实例只在法兰克福或华盛顿，空闲一小时休眠，注册需进行信用卡验证。亚洲实例属于其他档位。[免费实例](https://www.koyeb.com/docs/reference/instances) · [TLS](https://www.koyeb.com/docs/reference/edge-network) · [Socket.IO](https://www.koyeb.com/tutorials/using-websockets-with-socketio-and-nodejs-on-koyeb) · [信用卡验证](https://www.koyeb.com/docs/faqs/pricing) |

亚洲机房只能缩短潜在的跨境路径。发布前，用目标用户的宽带和手机流量分别测试域名解析、首次加载、邀请深链接、WebSocket 升级和长连接重连。WebRTC 直连和 TURN 中继需要另外验收。

## 在已有阿里云服务器上使用域名

- **中国大陆地域。** 对外提供 Web 服务前，在阿里云确认实例是否符合备案条件，并完成所用域名的 ICP 备案或接入备案。已有自己的域名时，优先核对能否在该项目下使用其子域名。申请备案的域名须符合后缀、注册商和实名认证要求。[服务器检查](https://help.aliyun.com/zh/icp-filing/basic-icp-service/user-guide/icp-filing-server-access-information-check) · [域名核验](https://help.aliyun.com/zh/icp-filing/basic-icp-service/user-guide/prepare-and-check-the-domain-name) · [接入备案](https://help.aliyun.com/zh/icp-filing/basic-icp-service/support/access-for-the-record-the-faq/)
- **中国香港或其他非中国大陆地域。** 可在 Duck DNS 或 dynv6 申请免费子域名，将 DNS 记录指向实例公网 IP。阿里云文档说明此类地域无需 ICP 备案，并给出公安联网备案说明。[Duck DNS](https://www.duckdns.org/why.jsp) · [dynv6](https://dynv6.com/) · [阿里云备案 FAQ](https://help.aliyun.com/zh/icp-filing/basic-icp-service/product-overview/faq-about-icp-filing-applications-in-different-scenarios)

沿用 Docker Compose。若服务器已有 HTTPS 网关，在同一网关添加域名和反代规则。也可由 Caddy 监听 80 和 443，将站点及 `/socket.io/` 一起转发到前端容器映射的 `127.0.0.1:3000`。让容器的 3000 和 4000 端口留在本机，安全组对网站只开放 80 和 443。DNS 指向正确且证书验证端口可访问后，Caddy 会签发和续期证书。入口使用 `https://<域名>/local-party/`。[Caddy 自动 HTTPS](https://caddyserver.com/docs/automatic-https) · [Caddy 反代](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy)
