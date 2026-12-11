# 本地 CPU 抠图选用 IS-Net 并留存 1024px 原图

在自托管纯 CPU 容器（目标 4 核 4 GB Linux Docker）约束下，为解决旧版 `u2netp` 边缘粗糙与白边问题并支持后续 AI 平铺图重生成，Stage 1 决定在 `apps/cutout` 中采用 `isnet-general-use`（`170 MiB` ONNX）输出 640px `quality=92` 透明 WebP，并配套向量化小孤岛清理（保留一双鞋等合理多连通块）、6 步测地边缘去溢色（严禁修改主体原色或自动白平衡）、关闭 ORT 持久化 arena 与 Linux `malloc_trim(0)`；同时 `apps/api` 在入库与换照时持久化留存 1024px 原图 `.jpg`。

## Considered Options

- **继续使用 `u2netp`（4.6 MiB）叠加 `decontaminate` / `alpha_matting`**：体积与内存极小，但复杂衣物边缘锯齿、浅色背景粘连与细肩带/镂空细节无法满足轻奢画廊的视觉要求。
- **升级至 `birefnet-general-lite`**：单张 CPU 推理峰值内存达 `7.7–9.5 GiB` 且耗时比 `isnet-general-use` 慢 6–10 倍，无法稳定运行于 4 核 4 GB 目标容器。

## Consequences

- Apple M5 本机实测（`OMP_NUM_THREADS=2`）热推理约 `0.8s`，常驻内存约 `400 MiB`，单张推理峰值约 `2.2–2.4 GiB`。
- 640px 原生 WebP 清晰度满足画布展示，且每件新单品均保留 1024px `.jpg` 原图，支持详情页重跑去背景及未来轨道 B 原图重生成（兼容旧数据 `original_key` 为 `.webp` 的情况）。
- 本机无 Docker，目标 Linux 4 核 4 GB 容器下的镜像构建与连续推理内存释放表现仍需实机复验。
