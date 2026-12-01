# Wearly

Wearly 是一个面向手机浏览器、可自托管的数字衣橱。拍照或从相册导入衣物，自动去除背景，再把单品组合成搭配。

## 界面预览

以下是当前 H5 在手机视口下使用演示数据的截图。

| 搭配列表                                                                                     | 衣橱                                                                                  | 搭配编辑                                                                                             |
| -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| <img src="docs/screenshots/outfits.webp" alt="双列搭配卡片、收藏筛选与标签入口" width="240"> | <img src="docs/screenshots/wardrobe.webp" alt="按品类与标签浏览衣橱单品" width="240"> | <img src="docs/screenshots/outfit-editor.webp" alt="搭配拼图预览、搭配标签与单品选择区" width="240"> |

[查看完整界面与交互原型](design/README.md)

## 功能

- **录入单品**。拍照或选图后自动去背景，处理期间可同时选择品类与标签。保存后持久化留存 1024px 原图 JPEG 与 640px 透明成图 WebP，衣橱里展示高清透明背景的单品图。
- **管理衣橱**。按品类与标签筛选单品，支持 2/3 列视图切换；进入单品详情可修改品类与标签、替换照片、基于原图重新去背景、发起搭配或移出衣橱。移出的单品仍可在已有搭配中查看。
- **记录搭配**。从衣橱按品类或标签挑衣，实时预览拼图，自动推荐已选单品的常用标签。保存后可在搭配页按「全部 / 收藏」与标签筛选、随机「换一批」，或在搭配详情中查看包含单品、编辑标签与收藏。
- **共享标签**。衣橱维护一套单品与搭配共用的自定义扁平标签库，支持即输即建、多选交集（AND）筛选以及重命名和删除管理。
- **自托管**。部署实例使用一个共享口令和一个衣橱。SQLite 数据库与照片存放在部署主机上，并支持手机浏览器添加到主屏幕使用。

## Roadmap

后续演进保持「零外部 API 成本的本地底座」默认可用，AI 能力通过自配 API Key（BYOK）按需开启：

- [x] **本地抠图升级与原图留存**：升级至 `isnet-general-use` CPU 抠图模型与边缘去溢色/孤岛清理后处理，输出 640px 高清透明 WebP，并持久化留存 1024px 原始 JPEG 供随时重跑去背景。
- [ ] **单品 AI 平铺图与自动标注**：配置云端模型 Key 后支持将实拍单品转为影棚级平铺图（可与实拍抠图自由切换），并辅助建议品类与已有标签。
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

录入和换照需要抠图服务。按 [抠图服务说明](apps/cutout/README.md) 启动服务，在 `apps/api/.env.development` 设置 `WEARLY_CUTOUT_URL=http://127.0.0.1:7000/cutout`，然后重启 API。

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
