# Wearly v2 演进规划：双轨成图与 AI 穿搭能力

本文档记录 Wearly v2 的产品愿景、长期架构边界与未开工阶段纲要，作为后续使用 `/grill-with-docs` 细化需求时的输入依据。已拍板的架构决策见 [ADR-0001](adr/0001-dual-track-two-stage-image-pipeline.md) 与 [ADR-0002](adr/0002-local-cutout-isnet-model.md)，环境变量与隐私边界见 [API 与数据管理](../apps/api/DATA.md#生产配置)。

---

## 1. 产品定位与核心原则

- **同一代码库、双轨能力并存**：
  - **轨道 A（默认底座）**：本地 CPU 抠图，零外部 API 成本，服务规整单品实拍（平铺 / 挂拍），**不在本地强做人像衣物分割**。
  - **轨道 B（可选 AI 增强）**：在宿主机 `.env` 配置自带 API Key（BYOK）后解锁，提供单品 AI 棚拍图（**Studio Shot**，支持单品实拍与上身穿着照）、自动识图推荐品类与标签、后续全身穿搭照批量拆解入库，以及结构化穿搭 Agent。未配置 Key 时平滑退化为纯轨道 A。
- **使用场景与成本边界**：个人 / 小圈子自托管（低频重质量），暂不做多租户计费与高并发调度，但持续保持 `wardrobeId` 归属隔离与模块解耦。
- **遵循项目既有约束**：继续遵守仓库根目录 [AGENTS.md](../AGENTS.md)（前端数据访问只走 `apps/web/src/api/`、浅石膏暖灰画布 `#F1EFEA`、克制单色界面、克制数据模型、录入保持并行体验）。

---

## 2. 全局架构边界

- **三容器形态不变**：保持 `apps/web` + `apps/api` + `apps/cutout`，不引入第 4 个服务容器、独立数据库或对象存储。在标准 `compose.yaml` 中，`api` 始终连接 `edge` 与 `private` 网络（不暴露宿主机端口），`cutout` 仅位于 `private` 内网。
- **AI 能力收口与演进缝隙**：云端 AI 调用与未来编排统一收口在 `apps/api/src/ai/`；当前默认且唯一实现为火山方舟（`ark`），接口层保留后续扩展其他多模态/生图 Provider 的适配位。
- **防止标签污染**：AI 推荐标签时优先复用当前衣橱高频已有标签，新建议标签以未勾选虚线态呈现，仅在用户确认并保存单品时原子入库。
- **数据模型按阶段最小扩展**：已落地 `items.image_source`、`items.ai_profile`（服务端隐藏存储）与 `wardrobe_settings`（包含 `ai_studio_default`、`ai_recognize_default` 两项录入 AI 开关）；Stage 3 按需为 `outfits` 增加 `source_photo_key` 保留灵感原图。扩展防线与文件键约束见 [ADR-0001](adr/0001-dual-track-two-stage-image-pipeline.md#consequences)。

---

## 3. 阶段进展与后续规划

> 未开工阶段（Stage 3–4）在启动前，先结合本规划通过 `/grill-with-docs` 敲定交互细节，再拆解 spec 与 tickets。

### Stage 1：轨道 A 抠图升级与原图留存（已随 `v0.3.0` 发布）
- 已升级至 `isnet-general-use` CPU 抠图、无色偏边缘处理与原图持久化留存，详见 [ADR-0002](adr/0002-local-cutout-isnet-model.md) 与 [CHANGELOG.md](../CHANGELOG.md)。
- **实机验证状态**：历史 Linux Docker 少量样本冒烟已确认可用；目标 4 核 4 GB 主机的连续推理内存表现留待日常生产复验。

### Stage 2：轨道 B-1 — 单品 AI 棚拍图、自动识图与衣橱设置（已合入 `main`，纳入 `v0.4.0`）
- **选型与架构**：已通过多图对比实测拍板「原生透明 PNG 直出 + `sharp` 后处理」与「关闭思考链的结构化视觉识图」，详见 [ADR-0001](adr/0001-dual-track-two-stage-image-pipeline.md)。
- **已合入能力**（PR `#7`，Issues `#1–#6` 已关闭）：交付 `apps/api/src/ai/` 模块、迁移 `004`、衣橱设置页与居中「`＋`」导航布局、录入页双轨并行预览与识图建议、详情页无损棚拍生成/重生成及提交前取消保护，用户向变更见 [CHANGELOG.md](../CHANGELOG.md)。
- **Stage 2 明确不做**：全身穿搭照批量拆解、`outfits.source_photo_key`、穿搭 Agent、双图切换器、网页端持久化明文 AI Key、多账号/PostgreSQL/S3 改造。
- **待实机复验**：PR `#7` 交付时的本机（macOS）`apps/api` 与 `apps/web` 门禁已通过；目标 4 核 4 GB Linux Docker 主机的 `sharp` 镜像构建、火山方舟出网及并发内存表现待上线实机确认。

### Stage 2.1：轨道 B-1.5 — 录入体验与 AI 触发解耦（待随 `v0.5.0` 发布）
- **统一录入流程**：从 **Wardrobe** 进入录入页，先展示 **Original Photo**，棚拍、识图与品类和标签编辑可并行进行。
- **双开关与图像处理边界**：棚拍与识图可分别设为自动或手动。配置 AI Key 时，本地 **Cutout** 仅作为棚拍失败后的可选兜底。保存需要透明 **Studio Shot** 或 **Cutout** 成图。配置 AI Key 后，详情页换照按 **Item** 已有品类生成 **Studio Shot**。
- **迁移与交付**：迁移 `005` 的兼容规则及容器升级步骤见 [v0.5.0 更新日志](../CHANGELOG.md#050)，交互边界见 [ADR-0001](adr/0001-dual-track-two-stage-image-pipeline.md)。
- **明确不做**：后台异步生图队列、Stage 3 全身穿搭照拆解、Stage 4 穿搭 Agent、`items` / `outfits` / `tags` 表结构改动。

### Stage 3：轨道 B-2 — 全身穿搭照一键拆解（规划纲要）
- 新增「从穿搭照拆解」独立入口与两步确认流：
  1. 视觉模型识别全身照中的单品清单、预设品类、推荐标签（优先复用已有标签）及外观描述，用户勾选需要入库的单品；
  2. 后台并发按「完整原图 + 单品定向指令」生成透明 **Studio Shot**，支持单件失败或不满意时独立重试；
  3. 预览确认后一键批量入库，并自动创建对应 **Outfit**（可选保存 `outfits.source_photo_key`）。
- 暂不做 AI 自动衣橱视觉去重匹配（已拥有的单品直接取消勾选，入库后可在搭配编辑页补选）。

### Stage 4：轨道 B-3 — 结构化穿搭 Agent（规划纲要）
- 定位为「结构化穿搭引擎」而非纯文字聊天框。
- 基于真实衣橱与 **AI Profile** 支持场景/天气推荐搭配、单品延展搭配、批量补标签、压箱底单品发现与衣橱缺口建议。
- 搭配建议输出真实 `itemId` 列表，前端直接复用 `OutfitPuzzle` 渲染并支持一键保存或进入编辑器微调。

---

## 4. v2 之外：后续备选与明确不做

- **明确不做（v2 边界外）**：
  - **人物试穿 / 个人 Avatar**：需要人脸与全身照，涉及较高隐私风险与生图成本，与当前「轻奢极简、衣物本体为核心、个人自托管」定位存在张力。
  - **多账号体系、PostgreSQL 与对象存储（S3/OSS）**：在个人 / 小圈子自托管规模下暂不引入。
- **v2 之后潜在备选（未承诺）**：
  - **每日穿搭记录 / 穿搭日历**：记录实际穿过哪套搭配与穿着频率统计（若未来考虑，需单独评估是否满足克制数据模型约定）。
  - **好友分享与搭配投票链接**：一键生成临时链接征求朋友意见（需单独设计访问范围、隐私隔离与链接撤销机制）。
