# 本地 CPU 抠图选用 IS-Net 并留存原图

在自托管纯 CPU 容器（目标 4 核 4 GB Linux Docker）约束下，为解决旧版 `u2netp` 边缘粗糙与白边问题，并为后续重跑去背景和 AI **Studio Shot** 提供原始素材，Stage 1 决定在 `apps/cutout` 中采用 `isnet-general-use`（约 170 MiB ONNX）并配套小孤岛清理、测地边缘去色溢（不改动衣物主体原色）、关闭 ONNX Runtime 持久化内存池与 Linux `malloc_trim(0)`；同时 `apps/api` 在入库与换照时持久化留存 **Original Photo**。

## Considered Options

- **继续使用 `u2netp`（4.6 MiB）叠加 `decontaminate` / `alpha_matting`**：体积与内存极小，但复杂衣物边缘锯齿、浅色背景粘连与细肩带/镂空细节无法满足轻奢画廊的视觉要求。
- **升级至 `birefnet-general-lite`**：单张 CPU 推理峰值内存达 7.7–9.5 GiB 且耗时比 `isnet-general-use` 慢 6–10 倍，无法稳定运行于 4 核 4 GB 目标容器。

## Consequences

- 本机 Apple M5（`OMP_NUM_THREADS=2`）实测热推理约 0.8s，加载后常驻约 400 MiB，单张推理峰值约 2.2–2.4 GiB；历史 Linux Docker 冒烟测试已验证可用，但 4 核 4 GB 目标容器的连续负载内存释放仍需在生产升级时实机观察。
- 新单品同时留存原图与透明成图（兼容历史 `.webp` 原图），已支撑详情页本地重跑去背景与轨道 B 按原图生成 **Studio Shot**。具体尺寸、编码与接口规格见 [抠图服务说明](../../apps/cutout/README.md)。
