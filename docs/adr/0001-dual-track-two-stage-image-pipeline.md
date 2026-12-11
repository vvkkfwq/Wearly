# 双轨成图与单槽位棚拍图（Studio Shot）管线

为满足个人及小圈子自托管（离线零成本可用，配置 BYOK API Key 后按需增强）的定位，Wearly v2 保持 `web` / `api` / `cutout` 三容器形态：默认由本地 CPU 抠图（轨道 A）提供零外部成本的实拍去底能力，可选的云端 AI 能力（轨道 B）收口在 `apps/api/src/ai/` 中，仅 `api` 与 `web` 接入外网网络（`api` 不暴露宿主机端口），`cutout` 保持纯内网隔离；每个 **Item** 保留一份 **Original Photo** 与单个活跃透明成图槽位（复用 `items.cutout_key`，仅以 `image_source` 区分 `'cutout' | 'studio'`）。

经火山方舟实测选型，轨道 B 确定采用**原生透明 PNG 直出**路线：生图调用支持透明背景的模型后，在 `apps/api` 内用 `sharp` 完成紧裁边与透明 WebP 编码，彻底绕过本地 `apps/cutout` 的高内存推理峰值；视觉识图则采用关闭思考链的严格结构化输出，并发推荐预设品类、优先复用的衣橱 **Tag** 及隐藏 **AI Profile**。

在事务与取消语义上，录入页的棚拍预览产物与隐藏 **AI Profile** 均按令牌/原图哈希暂存服务端，保存 **Item** 时直接落盘预览结果且绝不二次调用云端生图，新确认的 **Tag** 与 **Item** 在同一事务内原子写入；详情页的 **Studio Shot** 重生成与换照采用同步请求模型（不与本地后台抠图 worker 争抢队列）。UI 主动取消覆盖录入棚拍预览及详情页棚拍生成/重生成与换照，同时后端在保存与改图落盘提交前持续检测客户端断连，提交前中断即中止上游请求、回滚数据库并清理本次新建文件（若恰逢服务端已完成提交：详情页主动取消会自动重查服务端真值，录入保存断连则提示失败并由用户回衣橱确认后再决定是否重试）。

在 Stage 2.1 录入与触发解耦演进中，进一步确立如下交互与开关边界：从 **Wardrobe** 发起录入一律先进入 `/pages/capture/index`（与「存好，再拍一件」体验统一），选图后先在浏览器本地预览 **Original Photo**，确认使用后才展开品类与 **Tag** 编辑区并按偏好触发自动处理。当服务端已配置 AI Key 时，`wardrobe_settings` 提供两项独立录入偏好：`ai_studio_default` 重定义为「确认照片后自动生成 **Studio Shot**，或停留在 **Original Photo** 待选好品类后手动点击生成」（默认关闭，不再受是否启用本地 **Cutout** 制约）；`ai_recognize_default` 控制「确认照片后自动执行视觉识图，或展示手动触发入口」（默认开启，关闭时点击生成 **Studio Shot** 也不在后台静默补跑识图）。AI 启用期间，录入页绝不自动触发本地 **Cutout** 并在正常流隐藏局部抠图切换（仅在未配 AI Key 的纯轨道 A 模式与 AI **Studio Shot** 失败兜底时使用），保存 **Item** 需要透明 **Studio Shot** 或 **Cutout** 成图，后者用于纯本地录入或棚拍失败后的手动兜底。同时，详情页换照（`PUT /api/items/:id/photo`）与 `ai_studio_default` 解耦：只要服务端配置了 AI Key，换照一律使用 **Item** 已知品类直接生成 **Studio Shot**。

## Considered Options

- **纯色影棚底 + 本地 `apps/cutout` 二次去底**：端到端耗时与原生透明直出相近，却仍会触发本地 IS-Net 2.2–2.4 GiB 推理内存峰值，且接触投影易留灰边、浅色镂空细节与逆光多件同框主体抓取明显更弱。
- **单品双槽位并行保留 `Cutout` + `Studio Shot` 切换器**：轨道 B 支持直接上传上身穿着照生成 **Studio Shot**，而本地抠图无法从上身照干净提取单品，双图切换会引入冗余字段与无效入口。
- **新增第 4 个 AI 容器，或提前迁移至 PostgreSQL / 对象存储**：在 4 核 4 GB 单机自托管规模下运维与常驻内存成本过高。
- **在网页设置页配置并存储明文 AI Key**：引入服务端密钥加密/备份隔离与自定义端点的安全校验复杂度；当前阶段统一通过宿主机 `.env` 注入。
- **把云端透明 PNG 转发给 `apps/cutout` 后处理**：会令轨道 B 强耦合本地抠图服务，放弃本地直跑时的独立 AI 路径。
- **详情页 Studio Shot 复用 `cutout_status = 'pending'` 异步队列**：会与后台本地抠图 worker 竞争待处理行并引入额外状态机；个人低频单件操作直接同步等待并支持中途取消更简单、失败零副作用。
- **保存时由前端回传成图字节 / 后端重生图 / 拆步先建标签**：客户端字节不可信，重生图会二次计费且易与预览不一致，拆步建标签会在保存失败时留下孤立标签。
- **将本地 Cutout 作为 AI 模式的默认预览，或在用户确认照片前生成 Studio Shot**：对同一张照片先跑本地抠图会增加推理开销。在确认照片前请求云端生成，选错图时也可能计费。确认照片后，只有启用了自动棚拍偏好才会自动请求云端生成，手动棚拍可以先选择品类。
- **详情页换照继续共用 `ai_studio_default`**：关闭录入自动生图后会导致详情页换照静默退化为本地 Cutout，甚至在纯 AI 环境下报 `503`。

## Consequences

- SQLite 仅做最小扩展（`items.image_source`、`items.ai_profile` 与 `wardrobe_settings`），不增加额外服务容器；迁移 `005` 为 `wardrobe_settings` 新增 `ai_recognize_default`（`DEFAULT 1`），无行默认视为 `ai_studio_default = 0`（关闭）与 `ai_recognize_default = 1`（开启），老库升级保留已有行的 `ai_studio_default` 原值，且 `PUT /api/items/:id/photo` 在 AI 启用时固定生成 **Studio Shot**。
- 从 Stage 2 起在 SQLite + 本地磁盘架构下守住扩展防线：照片发布与替换统一收口到 `apps/api/src/photos.ts`，使用不可变扁平 `<uuid>.ext` 键名且替换时保留旧文件（确保在线 `VACUUM INTO` 快照一致）；`apps/api/src/ai/` 始终显式接收 `wardrobeId`，不硬编码单衣橱常量。
- 未配置 AI Key 时系统平滑退化为纯轨道 A；详情页重生成失败或提交前取消绝不覆盖已有成图；生图并发名额在原生 `sharp` 后处理退出后释放，已发往云端的推理仍可能按上游规则计费。具体环境变量默认值与隐私出机边界见 [API 与数据管理](../../apps/api/DATA.md#生产配置)。
