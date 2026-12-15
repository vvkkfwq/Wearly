# Wearly 运维手册

适用于已经上线的单台 Linux + Docker Compose 部署。首次配置域名、共享口令和容器见 [上线手册](README.md)。命令以 `ubuntu` 用户、`~/wearly` 代码目录和 `/srv/wearly` 主机数据目录为例；如果 `.env` 修改了 `WEARLY_STATE_DIR`，请在每个操作终端先手动执行 `state_dir=<你的实际目录>`（**不要**直接 `source .env`），下方命令均使用 `: "${state_dir:=/srv/wearly}"`，不会覆盖已设定的值。容器内数据路径统一为 `/var/lib/wearly`。

## 日常巡检

通过 SSH 登录服务器，进入部署目录。标有「本机」的步骤在你的电脑上运行，其他命令在服务器上运行。

```sh
cd "$HOME/wearly"
: "${state_dir:=/srv/wearly}"
sudo docker compose ps
sudo docker compose logs --tail=80 web api cutout
df -h "$state_dir"
```

- `web` 应处于运行状态。`api` 和 `cutout` 应显示 `healthy`。
- 用手机无痕窗口打开站点，应进入口令登录页。输入口令登录后能看到衣橱和已有照片。未配置 AI Key 时可在录入页选一张照片并点「使用这张」，进入本地抠图预览后直接返回；已配置 AI Key 时可在录入页预览原图后直接返回（也可确认照片后试跑识图或棚拍，再不保存直接返回），衣橱数据均会保持原样。
- `df` 显示数据盘的剩余空间。空间偏紧时，先用 `sudo docker system df` 和 `du -sh "$state_dir/data" "$state_dir/backups"` 找出占用来源。保留生产数据和仍需使用的备份。

需要跟踪实时日志时，用 `sudo docker compose logs -f --tail=80 api`，按 `Ctrl+C` 退出日志查看。需要重启单个服务时，用 `sudo docker compose restart api`，再查 `ps` 等它恢复健康。

## 备份并下载到本机

重要更新前和日常使用中定期做备份。API 可以继续运行。备份命令会把 SQLite 和数据库引用的照片一起写入新目录，并生成校验清单。先在服务器运行：

```sh
cd "$HOME/wearly"
snapshot="wearly-$(date -u +%Y%m%dT%H%M%SZ)"
sudo docker compose exec -T api node src/data.ts backup \
  /var/lib/wearly/data "/var/lib/wearly/backups/$snapshot"
```

命令成功后，记下输出里的快照目录名。在 **本机** 将示例值换成真实服务器地址和快照目录名，再下载一份离机备份。

```sh
deploy_host=ubuntu@YOUR_SERVER_IP
: "${state_dir:=/srv/wearly}"
snapshot=YOUR_SNAPSHOT_NAME
install -d -m 0700 "$HOME/wearly-backups"
scp -r "$deploy_host:$state_dir/backups/$snapshot" "$HOME/wearly-backups/"
```

备份目录包含衣物照片，请放在私人位置。下载成功后应能看到 `snapshot.json`、`wearly.sqlite` 和 `photos/`。定期在临时目录执行一次恢复验证，确认照片和 SQLite 都能通过校验。服务器的 `.env`（包含域名与共享口令配置）请单独保管。

## 更新代码

先完成上面的生产备份，在服务器上为当前运行的镜像保留回退标签。每次更新会刷新这一组标签。

```sh
(
  set -eu
  cd "$HOME/wearly"
  for service in web api cutout; do
    image=$(sudo docker compose images -q "$service")
    sudo docker tag "$image" "wearly-$service:previous"
  done
)
```

> 升级前先查阅 [更新日志](../CHANGELOG.md) 中对应版本的「升级注意（自托管）」，确认是否包含数据库迁移、环境变量变更，以及需要重建哪些服务（常规升级重建 `web api`；如果抠图代码、镜像或依赖发生变化，必须把 `cutout` **同时**追加到下面的 `build` 和 `up` 服务列表中）。跨远古版本（如早于 `v0.2.1` 的 Caddy Basic Auth）升级说明亦归档于更新日志。

若服务器有 Git 工作区，先用 `git rev-parse HEAD` 记下当前提交，再按对应版本要求拉取并重建受影响服务（需升级抠图时同时给 `build` 与 `up` 追加 `cutout`）：

```sh
cd "$HOME/wearly" &&
  git pull --ff-only &&
  sudo docker compose build web api &&
  sudo docker compose up -d --no-build --force-recreate --wait web api
```

`--force-recreate` 会重新挂载随仓库更新的 Caddy 配置与环境变量。若服务器上是通过 `git archive` 上传的代码，按下面步骤分阶段更新。

先在 **本机的 Wearly 仓库** 确认要部署的提交。`git archive HEAD` 只打包当前已提交的内容。将归档解包到全新的 `~/wearly.next`，可避免沿用已经删除的源码文件。`tar -xpf` 保留归档中的文件权限，供容器运行用户读取。

```sh
deploy_host=ubuntu@YOUR_SERVER_IP
git status --short
git rev-parse --short HEAD
(
  set -o pipefail
  ssh "$deploy_host" 'test ! -e "$HOME/wearly.next" && mkdir -m 700 "$HOME/wearly.next"' &&
    git archive HEAD | ssh "$deploy_host" 'tar -xpf - -C "$HOME/wearly.next"'
)
```

然后在服务器上将 `.env` 复制到新目录并按更新日志补充所需变量，构建受影响服务（如未改动 `cutout`，沿用已有抠图镜像；改动了 `cutout` 则同时追加到本步 `build` 与下一步 `up`）：

```sh
cd "$HOME/wearly" &&
  sudo install -m 0600 -o "$(sudo stat -c %u .env)" -g "$(sudo stat -c %g .env)" \
    .env "$HOME/wearly.next/.env" &&
  cd "$HOME/wearly.next" &&
  sudo docker compose config --quiet &&
  sudo docker compose build web api
```

确认备份、镜像标签和构建都成功后再切换。旧代码目录会保留在 `wearly.previous.*`。容器重建时访问可能短暂中断。`--force-recreate` 同时刷新 Caddy 配置挂载与环境变量，`--no-build` 使用已确认构建成功的镜像（若上一步一并构建了 `cutout`，同步将其追加到 `up` 列表）：

```sh
previous="$HOME/wearly.previous.$(date -u +%Y%m%dT%H%M%SZ)"
cd "$HOME" && test ! -e "$previous" &&
  mv -T "$HOME/wearly" "$previous" &&
  mv -T "$HOME/wearly.next" "$HOME/wearly" &&
  cd "$HOME/wearly" &&
  sudo docker compose up -d --no-build --force-recreate --wait web api &&
  sudo docker compose ps
```

更新后对照 [上线手册 · 上线验收](README.md#上线验收) 检查受影响服务（注：该表中「首次登录衣橱为空」仅适用于全新上线，升级场景请核验已有单品、照片、搭配与新增/变更能力）。

从 `v0.4.0` 升级到 `v0.5.0` 时，先记录衣橱原来的自动棚拍偏好，再备份并更新。新版 API 启动会应用迁移 `005`。验收设置页时，核对原自动棚拍偏好是否保留，以及新增的自动识图是否开启。从未保存棚拍偏好的衣橱按关闭自动棚拍验收。保留升级前的版本 `4` 快照供回退使用。[v0.5.0 更新日志](../CHANGELOG.md#050)

### 回退版本

先判断目标旧版是否能读取当前数据库结构（若本次更新包含数据库迁移，旧版 `api` 会拒绝读取新版数据库，必须同步恢复更新前快照）。**如需同步恢复快照，请在同一维护窗口内按下方顺序逐步确认成功后再继续，切勿先执行下节「恢复数据」的重启命令**（否则新版 `api` 会立刻把刚恢复好的旧库再次迁移到新版本）。**任意一步失败都应保持 `api` 处于停止状态并先排查，不要跳步启动容器。**

> 以下回退标签规则适用于未自定义 Compose 项目名或 `image:` 字段的标准部署（默认镜像名为 `wearly-web:latest` / `wearly-api:latest` / `wearly-cutout:latest`）。若跨回早于 `v0.2.1` 的 Caddy Basic Auth 版本，还需一并恢复当时的 `deploy/users.caddy` 与兼容 `.env`。

1. **如需恢复旧快照**：先在当前目录把目标快照恢复并校验到新目录（不影响线上 `data`）。`src/data.ts restore` 会校验清单、SQLite 完整性、外键和照片。执行前需另行确认快照由目标旧版生成，或使用目标旧版支持的数据库版本。例如从迁移 `005` 回退到 `v0.4.0`，使用运行 `v0.4.0` 时备份的版本 `4` 快照。

   ```sh
   cd "$HOME/wearly"
   snapshot=YOUR_SNAPSHOT_NAME
   restored="restored-$(date -u +%Y%m%dT%H%M%SZ)"
   sudo docker compose run --rm --no-deps api node src/data.ts restore \
     "/var/lib/wearly/backups/$snapshot" "/var/lib/wearly/$restored"
   ```

2. **停止 `api`、切回旧代码并核对挂载源与配置**：先在当前目录停止 `api` 并核对实际挂载的宿主机数据目录（仅打印挂载源，不暴露 `.env` 密钥），再把上一份 `wearly.previous.*` 换回 `~/wearly`（归档部署，保留对应 `.env`）或切回升级前记下的 Git 提交（Git 部署）：

   ```sh
   cd "$HOME/wearly" &&
     sudo docker compose stop api &&
     sudo docker inspect -f '{{range .Mounts}}{{if eq .Destination "/var/lib/wearly"}}{{.Source}}{{end}}{{end}}' "$(sudo docker compose ps -q -a api)"
   ```

   **确认上方输出的宿主机目录与你的 `state_dir` 一致，且 `~/wearly` 已完成切回目标旧版本代码与 `.env` 后**，再执行第 3 步恢复旧镜像标签：

3. **核验并重标旧镜像（全部通过才继续）**：

   ```sh
   (
     set -eu
     cd "$HOME/wearly"
     sudo docker compose config --quiet
     for service in web api cutout; do
       sudo docker image inspect "wearly-$service:previous" >/dev/null
     done
     for service in web api cutout; do
       sudo docker tag "wearly-$service:previous" "wearly-$service:latest"
     done
   )
   ```

4. **（仅当需恢复旧快照时）切换数据目录**：在确认 `api` 保持停止、且第 2–3 步均已成功的前提下替换数据目录：

   ```sh
   : "${state_dir:=/srv/wearly}"
   previous_data="data-before-rollback-$(date -u +%Y%m%dT%H%M%SZ)"
   test -d "$state_dir/$restored" && test ! -e "$state_dir/$previous_data" &&
     sudo mv -T "$state_dir/data" "$state_dir/$previous_data" &&
     sudo mv -T "$state_dir/$restored" "$state_dir/data"
   ```

   若第二次 `mv` 失败，保持 `api` 停止，先检查 `"$state_dir/$previous_data"` 与 `"$state_dir/$restored"` 状态，将 `"$state_dir/$previous_data"` 移回 `"$state_dir/data"` 后再排查原因。

5. **以旧镜像和旧配置重新启动并核验运行镜像 ID**：

   ```sh
   cd "$HOME/wearly" &&
     sudo docker compose up -d --no-build --pull never --force-recreate --wait &&
     sudo docker compose ps &&
     sudo docker compose images -q web api cutout
   ```

   对比 `sudo docker image inspect -f '{{.Id}}' wearly-api:previous` 确认运行容器已切换为旧镜像，再验收登录、已有单品与照片可读。

## 恢复数据

适用于在**当前兼容版本**下把数据恢复到某个历史快照（如果是跨数据库迁移的版本回退，请改用上节 [回退版本](#回退版本) 的顺序步骤）。如果快照只保存在本机，先将它复制回服务器：

```sh
deploy_host=ubuntu@YOUR_SERVER_IP
: "${state_dir:=/srv/wearly}"
snapshot=YOUR_SNAPSHOT_NAME
scp -r "$HOME/wearly-backups/$snapshot" "$deploy_host:$state_dir/backups/"
```

恢复有两个阶段。先在 API 继续运行时，从快照恢复到**新目录**，确认校验通过。只做演练时，到此即可。

```sh
cd "$HOME/wearly"
snapshot=YOUR_SNAPSHOT_NAME
restored="restored-$(date -u +%Y%m%dT%H%M%SZ)"
sudo docker compose run --rm --no-deps api node src/data.ts restore \
  "/var/lib/wearly/backups/$snapshot" "/var/lib/wearly/$restored"
```

确实要用该快照接替生产数据时，在同一终端继续。先核对 `api` 实际挂载源与 `state_dir` 一致，再停止写入、保留当前目录并切入恢复目录。快照创建后新增的数据仍在切换前保留的目录中。

```sh
cd "$HOME/wearly"
: "${state_dir:=/srv/wearly}"
sudo docker inspect -f '{{range .Mounts}}{{if eq .Destination "/var/lib/wearly"}}{{.Source}}{{end}}{{end}}' "$(sudo docker compose ps -q -a api)"
previous="data-before-restore-$(date -u +%Y%m%dT%H%M%SZ)"
test -d "$state_dir/$restored" && test ! -e "$state_dir/$previous" &&
  sudo docker compose stop api &&
  sudo mv -T "$state_dir/data" "$state_dir/$previous" &&
  sudo mv -T "$state_dir/$restored" "$state_dir/data" &&
  sudo docker compose up -d --no-build --wait
```

恢复后检查已有单品、照片和搭配。若切换中的移动失败，先检查两个目录的位置，把保留的生产目录移回 `"$state_dir/data"` 后再启动 API。

## 更换共享口令

`WEARLY_PASSCODE` 与 `WEARLY_PASSCODE_HASH` 互斥，`.env` 中**只能保留其中一个**（同时填写两个会导致 API 拒绝启动）：

- 使用明文口令：在 `~/wearly/.env` 修改 `WEARLY_PASSCODE` 为新口令，并**清空或删除旧的 `WEARLY_PASSCODE_HASH`**。
- 使用哈希口令：运行 `sudo docker compose run --rm --no-deps api node src/hash-passcode.ts`，把输出的单引号行 `WEARLY_PASSCODE_HASH='scrypt:...'` 粘贴进 `.env`，并**清空或删除旧的 `WEARLY_PASSCODE`**。

保持 `.env` 权限为 `0600`，然后重建 `api` 容器即可生效。更换口令后，旧设备上的会话 Cookie 会自动失效，需要重新输入新口令登录。

```sh
cd "$HOME/wearly"
chmod 0600 .env
sudo docker compose up -d --no-build --no-deps --force-recreate api
```

用无痕窗口验证新口令登录，确认旧口令已被拒绝。

## 故障排查

| 现象 | 先查什么 |
| --- | --- |
| 构建镜像时卡在下载 | 看 `docker compose build` 的输出，区分是容器基础镜像、npm 包、PyPI 包还是抠图模型下载失败。 |
| 网页打不开或报证书错误 | 核对 DNS 和云服务器入站 TCP 80、443。用 `sudo docker compose logs --tail=100 web` 查看 Caddy 是否已签发证书。 |
| 接口返回 `401` 或跳回登录页 | 未登录或更换口令后这是正常的。确认 `.env` 中 `WEARLY_PASSCODE`（或 `WEARLY_PASSCODE_HASH`）已配置且已重建 `api`。 |
| 登录提示尝试次数过多（`429`） | 防爆破限流已触发（15 分钟内连续输错 5 次），等待锁定时间结束或核对口令后重试。 |
| 页面能打开，衣橱加载失败 | 看 `sudo docker compose ps` 和 `sudo docker compose logs --tail=100 api`，确认 API 健康、数据盘可写。 |
| 衣橱可看，照片预览失败 | 看 `sudo docker compose logs --tail=100 cutout api`。本地抠图时确认模型就绪且 `cutout` 未因内存不足重启（单张 `isnet-general-use` 推理峰值约 2.2–2.4 GiB，推荐 4 GB 实体内存主机，2 GB Swap 仅作辅助冗余，详见 [抠图服务说明](../apps/cutout/README.md)）；开启 AI 棚拍图时确认 `.env` 中 `WEARLY_AI_API_KEY` 有效、`api` 容器已接入 `edge` 出网且未触发上游限流或 60s 超时。 |
| 容器处于 `exited` 或 `unhealthy` | 先看对应服务的日志。修复原因后，用 `sudo docker compose up -d --no-build --wait` 启动已有镜像。 |

保留 Caddy 的证书卷和宿主机数据目录（`WEARLY_STATE_DIR`，默认 `/srv/wearly`）。日常看日志、重启服务和更新镜像都可以沿用现有存储。
