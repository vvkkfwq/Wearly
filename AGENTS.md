# Wearly

项目结构、本地启动和验证见 [README](README.md)。环境变量、演示库和恢复流程见 [数据管理](apps/api/DATA.md)。生产部署见 [部署手册](deploy/README.md)。

## 必须遵守的约定

**前端数据访问只走 `apps/web/src/api/`。** 页面和组件通过这一层读写数据。

**保持模块独立**，便于后续替换：前端源码中的 `api/` 和 `domain/sortOutfits.ts`。服务端以 `wardrobeId` 表示单品、搭配和标签归属。

**克制数据模型。** 保持现有单品、搭配与共享扁平标签的数据范围，不随意新增冗余字段。

**拼图按品类分区**：上衣与外套放左上，鞋包与配饰放左下，下装与连衣裙放右侧长区。空区折叠，同类上限与互斥规则按领域定义。

**现代轻奢极简字号层级**：19 / 15 / 14 / 13 / 11。11px 仅限 tab 标签和角标，正文不低于 14px。目录页大标题使用 30px，编辑/详情标题使用 18px-19px；正文、按钮与弹窗一律使用现代无衬线字体，品牌 Wordmark 使用衬线体。

**图标直接保存在项目中。** 使用项目内的 SVG，无需引入图标库。

**衣服永远放在浅石膏暖灰画布 `#F1EFEA`（柔光渐变）上。** 页面背景为通透暖白 `#FAF9F6`，既保证浅色/白色衣物清晰显形，也让卡其/米色系衣物保有呼吸感与立体投影。

**克制的单色界面，让衣物提供色彩。** 主控件与选中态使用曜石黑 `#18181B`，赤陶红 `#C84B31` 仅用于极小面积的收藏心形与危险操作提示。

**录入流程保持并行。** 选图后启动去背景，用户可同时选品类与标签。保存同时留存 1024px 原图 JPEG 与透明成图 WebP，失败时允许重试或换照。

## 协作与工程规范

**文档与代码必须对齐。** 凡涉及功能行为、接口与参数、环境变量、文件存储结构、模型/硬件资源要求或部署步骤的改动，交付前必须同步检查并更新受影响的文档（`README.md`、`apps/api/DATA.md`、`apps/cutout/README.md`、`deploy/README.md`、`deploy/OPERATIONS.md`、`docs/v2-roadmap.md`），不留过期描述。

**同步维护 `CHANGELOG.md`。** 凡用户可感知的新增、优化、修复或自托管部署变化，提交前必须追加到 `CHANGELOG.md` 的 `## [Unreleased]` 章节；涉及数据库迁移、环境变量变更或必须重建特定容器（如 `cutout`、`api`、`web`）时，必须在「升级注意（自托管）」中写明。未经确认不擅自定版本号或打 tag。

**多 Agent 并行与 Git 卫生。** 开工前先检查 `git status` 与分支；若当前目录已有其他未提交改动，严禁在同目录切分支、执行 `git stash` / `git reset` 或修改无关文件，应先征求用户确认是否使用独立 `git worktree` + 独立功能分支隔离开发。提交时始终按明确文件列表执行 `git add <file>`，禁止 `git add -A` / `git add .`（避免误带临时调研文件或他人未完成改动）；未经明确授权不执行 `git push`。

**本地环境与磁盘管理。** 依赖严格限定在项目内锁文件与虚拟环境（`apps/cutout/.venv`、`uv.lock`、`package-lock.json`），不污染全局环境。模型评测、压测脚本与临时大权重必须放在仓库外的独立临时目录，并通过 `U2NET_HOME`、`NUMBA_CACHE_DIR` 等环境变量隔离，不写入 `~` 主目录（如 `~/.u2net`）和项目工作区。选型拍板后及时清理落选权重与缓存；本地验证结束后主动关闭代为启动的后台服务。

**实测先行与诚实验收边界。** 引入或替换模型、核心算法或编码参数前，先产出可复现的对比数据（画质/效果、耗时、峰值内存、体积）由用户拍板后再改生产代码。如实区分本机（macOS）验证与目标自托管主机（Linux Docker，4 核 4 GB）容器验收，未在目标容器实机执行的项必须明确标注为待实机复验。

**测试质量与自托管数据一致性。** 交付前必须跑通受影响模块的全部 `type-check`、`test`、`build`（`apps/api`、`apps/web`、`apps/cutout`）。并发冲突、后台任务与在线备份测试必须使用确定性同步点，禁止靠 `sleep` 赌时序，并覆盖写盘半途失败与事务回滚。照片/文件写入坚持先独占创建并刷盘成功再发库，任何失败只清理本次新建文件且绝不误删同名旧文件；换照发布新键并保留旧文件，确保在线 `VACUUM INTO` 备份一致。

## Agent skills

### Issue tracker

Issues and specs are tracked in GitHub Issues (`vvkkfwq/Wearly`) via the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Domain docs

Single-context layout (`GLOSSARY.md` and `docs/adr/` at the repo root). See `docs/agents/domain.md`.
