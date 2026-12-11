# Wearly 数据管理

以下命令从仓库根目录运行。备份和恢复的路径相对于运行命令的目录，命令也接受绝对路径。

## 数据环境

| 用途 | 存放位置 | 初始化 |
| --- | --- | --- |
| 本地演示和手测 | `apps/api/data/demo/wearly.sqlite` 和同目录的 `photos/` | `npm --prefix apps/api run seed` 导入初始演示。日常启动使用 `npm --prefix apps/api run dev`。 |
| 自动化测试 | 由测试新建并清理的临时数据库和照片目录 | `npm --prefix apps/api test`。 |
| 生产 | Compose 将主机的 `WEARLY_STATE_DIR/data` 挂载为容器内的 `/var/lib/wearly/data`。直接运行 Node 时由 `WEARLY_DATA_DIR` 指定。 | API 启动时应用迁移并初始化共享衣橱。 |

库内记录所属环境，演示和生产命令会拒绝打开对方的库。本地默认演示库位于 `apps/api/data/demo/`。

本地开发的 Express 只监听回环地址，H5 开发服务通过 `/api` 代理支持手机联调。当前演示 API 无登录，能访问开发服务的局域网设备都可以读写演示衣橱，请在可信局域网内使用。

## 开发配置

API 开发命令读取 `apps/api/.env.development`，H5 开发服务读取 `apps/web/.env.development`。API 的 `PORT` 默认是 `3000`，H5 的 `WEARLY_DEV_API_TARGET` 默认是 `http://127.0.0.1:3000`。更换 API 端口时同步更新 H5 的代理地址。

录入和换照可走本地抠图服务（轨道 A）或云端 AI 棚拍图（轨道 B）：先启动 [抠图服务](../cutout/README.md) 并在 `apps/api/.env.development` 中配置 `WEARLY_CUTOUT_URL=http://127.0.0.1:7000/cutout`，或在 `apps/api/.env.development` 中配置 `WEARLY_AI_API_KEY` 后重启 API（仅配 AI Key 而不配 `WEARLY_CUTOUT_URL` 也可独立运行轨道 B）。

## 生产配置

使用 Docker Compose 部署时，从仓库根目录的 `.env.example` 创建 `.env`，由 Compose 向 API 注入配置。生产备份和恢复也在容器中执行。 [上线手册](../../deploy/README.md) · [运维手册](../../deploy/OPERATIONS.md)

### 直接在主机上运行 Node

在 `apps/api/.env.production` 填写实际路径和域名，新检出可从 `apps/api/.env.example` 复制。`start` 和 `migrate` 都会读取该文件，也可以由部署平台注入同名变量。平台注入的变量优先。H5 生产构建可读取 `apps/web/.env.production`，浏览器使用当前站点的 `/api`。各环境实际配置文件由 Git 忽略。

| 变量 | 值 |
| --- | --- |
| `NODE_ENV` | `production`，生产 API 启动必填。 |
| `WEARLY_DATA_DIR` | 仓库外、已存在的持久化目录绝对路径，启动和迁移必填。 |
| `WEARLY_PUBLIC_ORIGIN` | H5 的外部 HTTPS 来源，例如 `https://wearly.example.com`，启动必填。只填写协议、域名和非默认端口。 |
| `WEARLY_PASSCODE` | 生产共享登录口令（至少 4 位，不能使用示例占位词），与 `WEARLY_PASSCODE_HASH` 互斥二选一必填。 |
| `WEARLY_PASSCODE_HASH` | 可选，`npm --prefix apps/api run hash-passcode` 生成的 `scrypt:` 哈希，与 `WEARLY_PASSCODE` 互斥，同时设置会拒绝启动。 |
| `PORT` | API 的本机端口，可选，默认 `3000`。 |
| `WEARLY_BIND_HOST` | 默认 `127.0.0.1`。容器中的私有生产网络使用 `0.0.0.0`。 |
| `WEARLY_CUTOUT_URL` | 本地抠图（轨道 A）内部地址，例如 `http://127.0.0.1:7000/cutout`。未配置 `WEARLY_AI_API_KEY` 时为录入/换照必需；直跑 Node 或本地开发且仅配置 `WEARLY_AI_API_KEY` 时可留空（设置页将锁定默认使用 AI 棚拍图），标准 Docker Compose 始终内置并启动 `cutout`。 |
| `WEARLY_AI_API_KEY` | 可选，启用轨道 B（AI 棚拍图与自动识图）的唯一必填变量。留空则平滑退化为纯本地抠图。 |
| `WEARLY_AI_PROVIDER` | 可选，默认 `ark`（火山方舟，当前仅支持该 Provider）。配置 `WEARLY_AI_API_KEY` 后若填不支持的值将拒绝启动。 |
| `WEARLY_AI_BASE_URL` | 可选，默认 `https://ark.cn-beijing.volces.com/api/v3`，需为不含账号密码与 `#hash` 的 HTTP(S) 地址；该受信任管理员配置地址会接收 Bearer Key、照片与标签，外网请使用 HTTPS。 |
| `WEARLY_AI_IMAGE_MODEL` | 可选，默认 `doubao-seedream-5-5-261028`（原生透明 PNG 棚拍模型）。 |
| `WEARLY_AI_VISION_MODEL` | 可选，默认 `doubao-seed-2-1-lite-260915`（视觉识图与语义画像模型）。 |

> **AI 隐私、取消与计费边界**：
> - **数据出机与彻底关闭**：配置 `WEARLY_AI_API_KEY` 后，棚拍图生成会把缩放后的单品或上身照发送至所配置的云端服务商，自动识图还会附带当前衣橱最多 100 个常用标签名。**在设置页关闭「录入默认生成棚拍图」仅切回本地抠图，选图时仍会自动触发云端识图**；如需彻底停止全部云端调用，请清空 `WEARLY_AI_API_KEY`（以及平台/环境覆盖层中的同名变量）——直接运行 Node 时重启 `api` 进程，Docker Compose 部署必须执行 `docker compose up -d --no-build --force-recreate --wait api` 强制重建容器（仅 `docker compose restart api` 不会重载 `.env`）。
> - **取消与计费**：录入页支持中途取消棚拍预览（配置了本地抠图时提供模式切换入口），详情页支持中途取消棚拍生成/重生成与换照（若取消恰逢服务端已完成提交，详情页会自动重查并以服务端状态为准）；录入保存本身无 UI 取消按钮，提交前客户端断连会中止上游请求、回滚数据库并清理本次新建文件，若断连恰逢服务端已完成提交，前端会提示失败，请先回衣橱确认单品是否已保存再决定是否重试；生图并发名额在原生 `sharp` 后处理退出后释放；一旦推理已到达云端，该次调用仍可能按上游规则计费。

```sh
npm --prefix apps/api ci --omit=dev
npm --prefix apps/api run migrate
npm --prefix apps/api start
```

迁移创建生产库和表。API 首次启动会初始化共享衣橱。反向代理通过 HTTPS 提供 H5 并将 `/api` 转发至 `127.0.0.1:$PORT`，保留外部 `Host`、`Origin` 与 `X-Forwarded-For`。API 通过共享口令与长期 `HttpOnly` 会话 Cookie 保护所有需登录的数据 `/api` 接口和照片直链（登录/登出/会话状态与健康检查等入口独立放行），来源校验用于约束浏览器请求。

## 导入演示数据

```sh
npm --prefix apps/api run seed
```

初次导入 28 件单品、28 张原始 WebP、6 套搭配与 5 个示例标签，保留收藏、标签关联、抠图展示和搭配内单品顺序。遇到已有记录或同名标签时保留已有数据并复用关联。导入成功后，重复运行会保留编辑和删除结果。导入和日常测试使用各自的数据目录。

## 备份当前状态

```sh
npm --prefix apps/api run backup -- apps/api/data/demo apps/api/data/backups/demo-2026-11-18
```

使用一个尚不存在的快照目录。命令可在 API 运行时执行。新录入与换照单品会在 `photos/` 中同时保留 1024 px `.jpg` 原图与透明 `.webp` 成图（本地抠图最长边 640 px，AI 棚拍图最长边 1280 px；演示和历史单品继续兼容 `.webp`）。备份先用 SQLite `VACUUM INTO` 取得一致的数据库视图（含 `wardrobe_settings`、`image_source` 与 `ai_profile`），再复制该视图引用的全部原图与成图，并记录文件校验和。换照片或生成棚拍图使用新文件键，旧文件保留供尚在进行的快照读取。快照只包含数据库仍引用的照片。 [SQLite VACUUM INTO](https://www.sqlite.org/lang_vacuum.html#vacuuminto)

## 恢复路径 A：重建初始演示

```sh
npm --prefix apps/api run seed -- apps/api/data/recovered-initial
```

使用一个全新目录，得到原始的 28 件单品、6 套搭配与 5 个示例标签。先检查生成的库和照片。已有演示库和编辑记录保留在原目录。

## 恢复路径 B：恢复某次编辑后的状态

```sh
npm --prefix apps/api run restore -- apps/api/data/backups/demo-2026-11-18 apps/api/data/recovered-snapshot
```

使用一个尚不存在的恢复目录。命令检查数据库、外键及所引用照片的校验和，验证全部通过后发布恢复目录。确认恢复内容后停掉 API，把现有 `apps/api/data/demo/` 改名保留，再把选定的恢复目录改名为 `apps/api/data/demo/`，最后重启 API。切换后可以通过还原原目录来回退。
