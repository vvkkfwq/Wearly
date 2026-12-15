# Wearly

Wearly 是一个面向手机浏览器、可自托管的数字衣橱。拍照或从相册导入衣物，自动去除背景，再把单品组合成搭配。

## 界面预览

以下是当前 H5 在手机视口下使用演示数据的截图。

| 搭配列表                                                                                     | 衣橱                                                                                  | 搭配编辑                                                                                             |
| -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| <img src="docs/screenshots/outfits.webp" alt="双列搭配卡片、收藏筛选与标签入口" width="240"> | <img src="docs/screenshots/wardrobe.webp" alt="按品类与标签浏览衣橱单品" width="240"> | <img src="docs/screenshots/outfit-editor.webp" alt="搭配拼图预览、搭配标签与单品选择区" width="240"> |

## 功能

- **录入单品**。拍照或选图后，先在录入页看完整原图，可以重新选。点「使用这张」才开始处理。未配 AI Key 时自动本地去背景。配置 AI Key 后，新衣橱默认自动识图并推荐品类与标签，棚拍图可按需生成。两项自动设置可独立切换，关闭自动识图后仍可点「开始识图」。可先选品类帮助棚拍准确提取单品，支持平铺实拍与上身照。处理期间可以选品类和标签，棚拍可以中途取消或换图。棚拍失败且本地抠图服务已启用时，可以手动改用本地抠图。保存会留存原图 JPEG 与透明成图 WebP，原图最长边为 1024 px。
- **管理衣橱**。按品类与标签筛选单品，支持 2/3 列视图切换（当前浏览器自动记住偏好）与随滚动分批加载；进入单品详情可修改品类与标签、替换照片（配置 AI Key 时直接按当前品类生成棚拍图，否则走本地抠图）、按品类生成或重生成 AI 棚拍图（失败或提交前取消均保留旧图）、基于原图重新本地去背景、发起搭配、分批查看关联搭配或移出衣橱。移出的单品仍可在已有搭配中查看。
- **记录搭配**。从衣橱按品类或标签分批挑衣，实时预览拼图，自动推荐已选单品的常用标签。保存后可在搭配页随滚动分批浏览、按「全部 / 收藏」与标签筛选、随机「换一批」，或在搭配详情中查看包含单品、编辑标签与收藏。
- **共享标签**。衣橱维护一套单品与搭配共用的自定义扁平标签库，支持即输即建、多选交集（AND）筛选以及重命名和删除管理。
- **衣橱设置与自托管**。通过顶栏右上角设置入口查看脱敏 AI 服务状态、独立管理「录入自动生成棚拍图」与「录入自动 AI 识图建议」开关及退出口令登录。单实例采用一个共享口令与一个衣橱，SQLite 与照片均保存在部署主机上，并支持手机浏览器添加到主屏幕使用。
  - **云端 AI 隐私与费用说明**：未配置 `WEARLY_AI_API_KEY` 时照片处理留在本地、零云端 AI 费用；配置后，缩放后的照片（含上身照）会发往所配置的云端 AI 服务商并按上游规则计费，AI 识图还会附带最多 100 个常用标签名。在设置页关闭两项自动开关仅改为手动触发，录入页手动生图/识图以及详情页棚拍/换照仍会调用云端 AI；如需彻底停用全部云端调用，请清空 `WEARLY_AI_API_KEY`（及任何外部注入覆盖项）——直接运行 Node 时重启 `api` 进程，Docker Compose 部署需强制重建 `api` 容器（见 [更新日志](CHANGELOG.md) 与 [API 与数据管理](apps/api/DATA.md#生产配置)，仅 `docker compose restart` 不会重载 `.env`）。

## Roadmap

后续演进保持「零外部 API 成本的本地底座」默认可用，AI 能力通过自带 API Key（BYOK）按需开启：

- [x] **本地抠图升级与原图留存**：升级为高清 CPU 抠图与无色偏边缘处理，留存 1024px 原图供随时重跑去背景。
- [x] **AI 棚拍图、自动识图标注与衣橱设置**：配置 `WEARLY_AI_API_KEY` 即可生成透明棚拍图并智能推荐品类与标签，未配置时平滑退化为纯本地抠图。
- [ ] **全身穿搭照一键拆解**：导入整身穿搭照片，识别并拆分出各件单品批量入库，同时自动生成对应搭配。
- [ ] **基于真实衣橱的穿搭推荐**：结合天气、场合与现有衣物生成可直接预览和保存的搭配方案，并辅助发现压箱底单品。

完整演进边界见 [v2 演进规划](docs/v2-roadmap.md)，版本历史与自托管升级说明见 [更新日志](CHANGELOG.md)。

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

未配置云端 AI Key 时，录入和换照默认使用本地抠图服务：按 [抠图服务说明](apps/cutout/README.md) 启动服务，在 `apps/api/.env.development` 设置 `WEARLY_CUTOUT_URL=http://127.0.0.1:7000/cutout`，然后重启 API。若要启用轨道 B（AI 棚拍图与识图建议），在 `apps/api/.env.development` 中补充 `WEARLY_AI_API_KEY` 即可（本地开发或直跑 API 时可不启动本地抠图服务单独运行轨道 B；标准 Docker Compose 部署默认同时启动三容器）。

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

H5 构建产物位于 `apps/web/dist/build/h5/`。完整的 Python 单测包含真实模型推理，首次运行需先按 [抠图服务说明](apps/cutout/README.md#本地安装并下载模型) 预缓存模型至 `apps/cutout/.models`；模型手测见 [服务验证步骤](apps/cutout/README.md#启动并验证)。

## 许可证

Wearly 自有代码采用 MIT 许可证。第三方组件和素材适用各自的许可。 [MIT 许可证](LICENSE)
