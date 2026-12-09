# 双轨成图与两阶段透明平铺图管线

为满足个人及小圈子自托管（离线零成本可用，配置 BYOK API Key 后可增强）的定位，Wearly v2 保持 `web` / `api` / `cutout` 三容器结构：默认由本地 CPU 抠图（轨道 A）提供零外部成本的实拍去底能力，可选的云端 AI 能力（轨道 B）收口在 `apps/api/src/ai/` 中并仅对 `api` 放开出网；需要透明平铺图时，统一采用「云端模型生成高对比度纯色影棚底平铺图 → 本地 `apps/cutout` 去底为 640px 透明 WebP」的两阶段管线，同时持久化 1024px 原图 JPEG 以支持在 `cutout` 与 `flatlay` 间零成本切换。

## Considered Options

- **直接依赖生图 API 原生透明通道（Alpha）**：各厂商 API 对透明通道支持不一致且边缘质量不可控，切换模型时前端与后处理耦合高。
- **完全用云端 AI 替代本地 `cutout`**：破坏无 Key 时的零成本离线自托管能力，且生成式改图对实拍原色与细节的 100% 保真度不如本地抠图。
- **独立第 4 个 AI 容器或提前引入多账号 / PostgreSQL / S3**：对个人及小圈子自托管场景运维过重，超出当前规模需求。

## Consequences

- 从 Stage 2 起在当前 SQLite + 本地磁盘架构下守住 3 条零成本扩展防线，确保未来平滑演进：
  1. 所有文件读写收口到 `apps/api/src/photos.ts`，且新增图像键（如 `flatlay_key`）同步纳入 `apps/api/src/snapshots.ts` 快照一致性校验；
  2. `apps/api/src/ai/` 显式接收 `wardrobeId`，禁止硬编码 `LOCAL_WARDROBE_ID`；
  3. 保持不可变扁平 `<uuid>.ext` 文件键名。
- 暂不引入多账号体系、PostgreSQL 或对象存储（S3/OSS）。
- 未配置云端 API Key 时，前端隐藏 AI 增强入口，系统平滑退化为纯轨道 A。
