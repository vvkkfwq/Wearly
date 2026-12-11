# Wearly

Wearly 是一个面向手机浏览器、可自托管的数字衣橱。拍照或从相册导入衣物，自动去除背景，再把单品组合成搭配。

## 界面预览

以下是当前 H5 在手机视口下使用演示数据的截图。

| 搭配列表                                                                                     | 衣橱                                                                                  | 搭配编辑                                                                                             |
| -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| <img src="docs/screenshots/outfits.webp" alt="双列搭配卡片、收藏筛选与标签入口" width="240"> | <img src="docs/screenshots/wardrobe.webp" alt="按品类与标签浏览衣橱单品" width="240"> | <img src="docs/screenshots/outfit-editor.webp" alt="搭配拼图预览、搭配标签与单品选择区" width="240"> |

[查看完整界面与交互原型](design/README.md)

## 功能

- **录入单品**。拍照或选图后自动去背景（配置云端 AI Key 后默认生成 1280px 透明 AI 棚拍图，支持上身穿着照，并并发静默推荐品类、已有标签与待确认新标签），处理期间可同时选择品类与标签，也支持中途取消或切回本地抠图（提交前断连或取消会中止上游请求、回滚数据库并清理本次新建文件，并在原生图像后处理退出后释放并发名额；若取消恰逢服务端已完成提交，前端会自动刷新并以服务端状态为准；已发往云端的该次推理仍可能按次计费）。保存后持久化留存 1024px 原图 JPEG 与透明成图 WebP。
- **管理衣橱**。按品类与标签筛选单品，支持 2/3 列视图切换；进入单品详情可修改品类与标签、替换照片、按品类生成/重生成 AI 棚拍图（失败不覆盖旧图）、基于原图重新本地去背景、发起搭配或移出衣橱。移出的单品仍可在已有搭配中查看。
- **记录搭配**。从衣橱按品类或标签挑衣，实时预览拼图，自动推荐已选单品的常用标签。保存后可在搭配页按「全部 / 收藏」与标签筛选、随机「换一批」，或在搭配详情中查看包含单品、编辑标签与收藏。
- **共享标签**。衣橱维护一套单品与搭配共用的自定义扁平标签库，支持即输即建、多选交集（AND）筛选以及重命名和删除管理。
- **衣橱设置与自托管**。通过顶栏右上角设置入口查看脱敏 AI 服务状态、管理「录入默认生成棚拍图」开关及退出口令登录。部署实例使用一个共享口令和一个衣橱，SQLite 数据库与照片存放在部署主机上，并支持手机浏览器添加到主屏幕使用。

## Roadmap

后续演进保持「零外部 API 成本的本地底座」默认可用，AI 能力通过自配 API Key（BYOK）按需开启：

- [x] **本地抠图升级与原图留存**：升级至 `isnet-general-use` CPU 抠图模型与边缘去溢色/孤岛清理后处理，输出 640px 高清透明 WebP，并持久化留存 1024px 原始 JPEG 供随时重跑去背景。
- [x] **单品 AI 棚拍图（Studio Shot）、自动识图标注与衣橱设置**：在宿主机 `.env` 配置 `WEARLY_AI_API_KEY`（默认接入火山方舟原生透明棚拍与视觉识图模型）即可生成 1280px 透明棚拍图（支持上身照与按品类定向重生成）、并发建议品类/标签并静默提取 `ai_profile`，支持中途取消与无损升级；未配置 Key 时平滑退化为纯本地抠图。
- [ ] **全身穿搭照一键拆解**：导入整身穿搭照片，识别并拆分出各件单品批量入库，同时自动生成对应搭配。
- [ ] **基于真实衣橱的穿搭推荐**：结合天气、场合与现有衣物生成可直接预览和保存的搭配方案，并辅助发现压箱底单品。

版本历史与自托管升级说明见 [更新日志](CHANGELOG.md)。

## 本地开发

使用 Node.js 24 或更高版本和 npm。以下命令从仓库根目录运行。

```sh
npm --prefix apps/api ci
npm --prefix apps/web ci
```

首次试用可运行 `npm --prefix apps/api run seed`，导入示例衣物和搭配。

在两个终端分别启动 API 和 H5。

```sh
npm --prefix apps/api run dev
```

```sh
npm --prefix apps/web run dev
```

电脑打开 [http://localhost:5173](http://localhost:5173)。手机联调时，在同一可信局域网打开 `http://电脑的局域网IP:5173`。开发代理会把同源 `/api` 请求转发到本机 API，默认端口为 `3000`。修改端口或备份演示库时，见 [API 与数据管理](apps/api/DATA.md)。

录入和换照默认使用本地抠图服务。按 [抠图服务说明](apps/cutout/README.md) 启动服务，在 `apps/api/.env.development` 设置 `WEARLY_CUTOUT_URL=http://127.0.0.1:7000/cutout`，然后重启 API。若要启用轨道 B（AI 棚拍图与自动识图），在 `apps/api/.env.development` 中补充 `WEARLY_AI_API_KEY` 即可（也可在不启动本地抠图服务时单独运行轨道 B）。

## 自托管

使用 Docker Compose 在 Linux 服务器上部署。准备域名、持久化目录和一个共享口令。Caddy 提供 HTTPS 与静态页面服务，API 负责口令验证、长期 `HttpOnly` 会话 Cookie 与防爆破限流。首次部署见 [上线手册](deploy/README.md)，日常巡检、更新、备份和恢复见 [运维手册](deploy/OPERATIONS.md)。

## 项目结构

| 目录                           | 内容                                     |
| ------------------------------ | ---------------------------------------- |
| [`apps/web/`](apps/web/)       | uni-app、Vue 3、TypeScript 手机网页      |
| [`apps/api/`](apps/api/)       | Express、TypeScript、SQLite 与照片存储   |
| [`apps/cutout/`](apps/cutout/) | Python 3.12、FastAPI 与 rembg CPU 去背景 |
| [`deploy/`](deploy/)           | Caddy 配置、上线手册和运维手册           |

## 开发验证

```sh
npm --prefix apps/api test
npm --prefix apps/api run type-check
npm --prefix apps/web test
npm --prefix apps/web run type-check
npm --prefix apps/web run build
U2NET_HOME="$PWD/apps/cutout/.models" OMP_NUM_THREADS=2 uv --directory apps/cutout run --locked python -m unittest discover -s . -p 'test_*.py'
```

H5 构建产物位于 `apps/web/dist/build/h5/`。抠图服务的本地安装、模型下载与接口手测见 [服务验证步骤](apps/cutout/README.md#启动并验证)。

## 许可证

Wearly 自有代码采用 MIT 许可证。第三方组件和素材适用各自的许可。 [MIT 许可证](LICENSE)
