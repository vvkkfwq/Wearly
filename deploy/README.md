# Wearly 上线手册

本手册适用于单台 Linux 服务器（推荐 2 核及以上 CPU、4 GB 内存；可额外开启 2 GB Swap 作为峰值冗余，但不建议用小内存加 Swap 单独替代 4 GB 实体内存，以满足本地 `isnet-general-use` 抠图单张约 2.2–2.4 GiB 的推理峰值，本机 Apple M5 实测口径见 [抠图服务说明](../apps/cutout/README.md)）。标准 Docker Compose 始终运行三个服务：`web`（Caddy 提供 H5 与 HTTPS）、`api`（共享口令登录、长期会话、SQLite 与照片存储）和 `cutout`（镜像内 CPU 抠图，`api` 依赖其健康就绪）。公网只需开放 Caddy 的 TCP 80 和 443 端口；`api` 连接 `edge` 与 `private` 网络但不暴露宿主机端口，`cutout` 仅位于 `private` 内网。

## 首次上线

1. 在服务器安装 Docker Engine 和 Compose 插件，用 `sudo docker compose version` 确认插件可用。检出代码，将域名的 DNS 记录指向服务器，并开放 TCP 80 和 443。以下命令从仓库根目录执行。已有 Docker 操作权限时可省略 Docker 命令前的 `sudo`。
2. 将根目录 `.env.example` 复制为 `.env`（保持 `0600` 权限），在 `WEARLY_DOMAIN` 填写主机名（例如 `wearly.example.com`），并在 `WEARLY_PASSCODE` 填写共享登录口令（技术下限为 4 位，公网部署强烈建议使用长且唯一的口令）。`WEARLY_STATE_DIR` 默认是 `/srv/wearly`，请使用仓库外的持久磁盘并提前创建目录（API 容器以 UID/GID `1000` 运行）：

   ```sh
   install -m 0600 .env.example .env
   : "${state_dir:=/srv/wearly}"
   sudo install -d -m 0700 -o 1000 -g 1000 "$state_dir" "$state_dir/data" "$state_dir/backups"
   ```

   如果不想在 `.env` 里保留明文口令，也可在构建 `api` 镜像后运行 `sudo docker compose run --rm --no-deps api node src/hash-passcode.ts`，把输出的单引号行（例如 `WEARLY_PASSCODE_HASH='scrypt:...'`）直接粘贴到 `.env` 并留空 `WEARLY_PASSCODE`。在 Docker Compose 的 `.env` 文件中，含特殊字符的哈希请始终使用单引号包裹。

   如需启用轨道 B（AI 棚拍图与识图建议），在 `.env` 中补充 `WEARLY_AI_API_KEY=<你的火山方舟 Key>` 即可（可选模型与端点变量、取消及计费边界见 [API 与数据管理](../apps/api/DATA.md#生产配置)）；留空则保持纯本地处理、零云端 AI 费用。启用后，缩放后的照片（含上身照）会发往配置的云端 AI 服务商，AI 识图还会一并发送当前衣橱最多 100 个常用标签名；在设置页关闭自动开关仅改为手动触发，录入页手动生图/识图与详情页棚拍/换照仍会调用云端 AI。如需彻底停用全部云端调用，请清空 `WEARLY_AI_API_KEY`（及任何外部注入覆盖项）并强制重建 `api` 容器（`sudo docker compose up -d --no-build --force-recreate --wait api`，仅执行 `restart` 不会重载 `.env`）。实际 `.env` 文件由 Git 忽略。

3. 构建并启动三个服务。

   ```sh
   sudo docker compose config --quiet
   sudo docker compose up -d --build --wait
   sudo docker compose ps
   ```

   前端构建和抠图模型下载需要出网。抠图模型加载完成后，API 才启动。API 会应用数据库迁移并创建共享衣橱，首次启动得到空衣橱。Caddy 的证书和配置数据保存在 Docker 卷里。`ps` 中 `api` 和 `cutout` 应显示 `healthy`，`web` 应在运行。

## 上线验收

| 服务 | 验收 |
| --- | --- |
| H5 / Caddy | 在无痕窗口访问首页应自动进入口令登录页，未登录访问 `/api/items` 和照片直链应返回 `401`；`/apple-touch-icon.png` 和 `/manifest.webmanifest` 应直接返回 `200`，支持手机「添加到主屏幕」。输入口令后两台手机应看到同一个衣橱，且重启主屏 App 后保持登录。 |
| 衣橱 API | 全新部署第一次登录时衣橱为空（升级场景应看到已有单品与照片）。用一台手机完成录入，另一台能看到单品和照片。`docker compose restart api` 后无需重新登录，照片内容仍可读。打开顶栏右上角设置页，确认脱敏 AI 状态与「录入自动生成棚拍图」（全新默认关闭）、「录入自动 AI 识图建议」（全新默认开启）两项开关（未配 Key 时均置灰；老库升级保留已有自动棚拍偏好）。 |
| 抠图服务 | `docker compose ps` 中 `cutout` 应显示 `healthy`。未配 AI Key 时，进入录入页选图后先显示完整原图预览，点击「使用这张」后应自动变为透明成图，保存后在单品详情页「单品操作」菜单可执行「重新去背景」（已配 AI Key 时可通过详情页菜单验收「改用本地重新去背景」）。停掉 `cutout` 后在纯本地抠图模式下用新照片试录，失败时应保留原有数据且不新增单品。运行 `docker compose start cutout` 恢复服务后，在原页面重试。 |
| AI 棚拍与识图（可选） | 在 `.env` 配置 `WEARLY_AI_API_KEY` 并重建 `api` 后，先确认设置页显示已就绪，再实际生成和识图验证方舟可达。关闭两个自动开关后，用手机选图，检查预览能重选，确认后可手动识图和棚拍。分别开启一个自动开关，确认照片后核验只有对应任务自动开始。生成期间测试「取消」或「换一张」。关闭录入自动棚拍后，再在单品详情页实测换照仍按现有品类生成棚拍图。在目标 4 核 4 GB Linux 主机观察并发内存。 |

验收手机录入时，分别试拍照和从相册选图。确认横图、竖图完整显示，只有点击「使用这张」后才开始自动处理。处理期间分别使用页头返回和手机浏览器返回，核验离开确认。直接打开录入页后，确认离开应回到衣橱，再后退应回到打开录入页前的位置。换照期间打开关联搭配后，第一次后退应回到换照进度，换照仍在进行时再次后退应提示确认。浏览器刷新和关页的确认以设备实际行为为准。

验收搭配与衣橱时，滚动浏览已有单品和搭配，确认列表会继续显示后续卡片。在衣橱切换列数后刷新，确认保留所选列数。打开有叠穿的搭配，对照列表、详情和编辑页中的拼图，并在列表试点收藏。

遇到启动问题，用 `sudo docker compose logs --tail=100 web api cutout` 查看日志。容器启动后，用手机访问公网域名，确认 DNS、HTTPS 证书和登录都正常。

## 更新、备份和恢复

上线验收后，按 [运维手册](OPERATIONS.md) 巡检、更新代码、备份和恢复生产数据，以及更换共享口令。
