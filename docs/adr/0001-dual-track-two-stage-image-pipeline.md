# 双轨成图与单槽位棚拍图（Studio Shot）管线

为满足个人及小圈子自托管（离线零成本可用，配置 BYOK API Key 后可增强）的定位，Wearly v2 保持 `web` / `api` / `cutout` 三容器结构：默认由本地 CPU 抠图（轨道 A，输出 640px `quality=92` 透明 WebP）提供零外部成本的实拍去底能力，可选的云端 AI 能力（轨道 B）收口在 `apps/api/src/ai/` 中并仅对 `api` 放开出网；单品仅保留一个生效的透明 WebP 成图槽位（复用现有 `items.cutout_key` 与 `items.cutout_status`）并持久化 1024px **Original Photo** JPEG，仅新增 `image_source`（`'cutout' | 'studio'`）标识成图来源。

经 Step 2A 火山方舟（Volcengine Ark）实测拍板，轨道 B 的透明 **Studio Shot** 与自动标注确定采用 **路径 1（原生 RGBA 透明 PNG 直出）**：
- **生图管线**：调用 `doubao-seedream-5-5-261028`（`background: "transparent"`、`output_format: "png"`、`watermark: false`，采用保留收腰弧度与设计抽褶、禁止脑补领标的微立体平铺 Prompt），在 `apps/api` 内执行 `alpha ≥ 16` 紧裁边、四边 5% 透明留白并编码为 **`1280px` `quality=95` 透明 WebP**（9 图实测均值 ~178 KiB），**完全绕过本地 `apps/cutout` 的 `2.2–2.4 GiB` CPU 推理内存峰值**；
- **视觉识图与标注**：调用 `doubao-seed-2-1-lite-260915`（显式传入 `thinking: {"type": "disabled"}` + 严格 `json_schema`），并发输出 7 预设品类、优先复用的衣橱标签（新建议 `≤ 3` 个）及隐藏 `ai_profile`（实测均耗时约 2.9s、单次约 ¥0.004）。

## Considered Options

- **路径 2（高对比纯色影棚底 + 本地 `apps/cutout` 去底，实测 `doubao-seedream-5-0-flash-260915`）**：实测端到端均值耗时（~16.0s）与路径 1（~16.5s）几乎无差，且仍需消耗本地 `apps/cutout` 2.2–2.4 GiB 推理内存；此外纯色影棚底常带接触投影导致 IS-Net 边缘产生灰影残留，在浅色镂空、白木耳边细节保留与逆光多件同框抓主体上也明显弱于路径 1，故淘汰。
- **为每个单品同时维护 `cutout_key` + `studio_key` + `display_variant` 并长期提供「实拍 / 棚拍」双图切换**：Stage 2 支持直接上传「上身穿着照」生成棚拍图，而本地抠图无法从上身照中干净提取单件衣物；保留双图并存与切换器不仅引入额外字段与 UI 冗余，且对上身照原图会呈现无效切换。
- **独立第 4 个 AI 容器或提前引入独立数据库服务（PostgreSQL）/ 对象存储（S3）**：对 4 核 4 GB 单机自托管场景运维与常驻内存开销过重，超出当前规模需求。
- **在网页设置页配置并存储明文 AI Key**：引入服务端密钥加密/备份隔离与自定义 Base URL 的 SSRF 校验复杂度；Stage 2 先通过宿主机 `.env` 环境变量配置 Key 与可选 Base URL。

## Consequences

- 继续沿用现有 SQLite：在 `004` 迁移中仅为 `items` 新增 `image_source`（`'cutout' | 'studio'`）与 `ai_profile` 两列，并新增按 `wardrobe_id` 隔离的 `wardrobe_settings` 表持久化设置偏好（如默认是否使用 AI 棚拍图），不引入第 4 个容器。
- 从 Stage 2 起在当前 SQLite + 本地磁盘架构下守住 3 条零成本扩展防线：
  1. 所有文件读写收口到 `apps/api/src/photos.ts`，替换 `cutout_key` 仍保持写入新 `<uuid>.webp` 并保留旧文件以兼容 `apps/api/src/snapshots.ts` 在线 `VACUUM INTO` 快照校验；
  2. `apps/api/src/ai/` 显式接收 `wardrobeId`，禁止硬编码 `LOCAL_WARDROBE_ID`；
  3. 保持不可变扁平 `<uuid>.ext` 文件键名。
- 重生成失败保护与零切图浪费：详情页重新生成 **Studio Shot** 失败时绝不覆盖已有 `cutout_key`；开启「默认使用 AI 棚拍图」录入上身照或单品实拍时直接跳过本地 `Cutout`（省下 IS-Net 推理内存），若多件同框抓错主体，用户选定品类后重生成即可传入品类定向提取；本地「重新去背景」仅作为规整实拍的兜底或低权重操作保留。
- 未配置云端 API Key 时：设置开关置灰不可开启，录入与详情页保留低权重不可用 AI 入口（点击时提示「请先配置 AI Key」），后台自动识别静默不触发且不展示错误条，系统平滑退化为纯轨道 A。
