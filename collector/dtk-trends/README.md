# 视频监测采集器（dtk-trends）

24 小时监测达人视频的采集端，跑在 Vultr 服务器 `45.77.38.163` 上。每 15 分钟读一次监测清单里 TikTok 视频的播放、点赞、评论、分享，写成 `history.csv`。清单由工作台决定：自营成片、达人合作贴发布链接后自动加入，也可在 `/videos` 手动加入；每条采 7 天，爆款延长一次到 14 天，到期自动从清单里去掉。采集器每轮开始前从中台取最新清单，并行采集（`DTK_WORKERS`，默认 4），一轮限时 12 分钟。

工作台不直接抓 TikTok，只同步这份 CSV：Worker 每 15 分钟通过 Cloudflare Tunnel + Access 读取 `https://dtk-feed.tobiahwork.com/recent.csv`，入库后在 `/kol/videos/monitor` 画曲线。入库代码在 `src/hub/video_monitor.ts`。

```
Vultr（采集）                                   Cloudflare                    Worker（工作台）
dtk-trends.timer ─每15分钟→ collect.py ─先取清单→ https://api.tobiahwork.com/v1/monitor/targets（monitor 权限密钥）
   → docker exec dtk-api-1 dtk fetch …
   → /var/lib/dtk-trends/history.sqlite
   → /var/lib/dtk-trends/public/history.csv
dtk-trends-web（127.0.0.1:18082）← cloudflared ←  Tunnel dtk-feed ← Access 服务令牌 ← cron */15 pullSource()
```

## 文件

| 仓库里 | 服务器上 | 作用 |
|---|---|---|
| `collect.py` | `/opt/dtk-trends/collect.py` | 采集一轮：每条视频、每个 15 分钟时段采一次，写 sqlite，再原子发布 `history.csv` 和 `index.html` |
| `targets.txt` | `/opt/dtk-trends/targets.txt` | 清单的本地备份：每轮从中台取到最新清单就覆盖它；中台取不到时用它继续采 |
| （生成） | `/var/lib/dtk-trends/public/recent.csv` | 最近 3 天的记录，工作台每 15 分钟同步这个；`history.csv` 是完整历史，首次导入 / 补数用，和 `index.html` 一起约每小时重写一次（`--repair` 时立即重写） |
| `dtk-trends.env.example` | `/etc/dtk-trends.env`（权限 600） | 中台清单地址和 monitor 权限密钥（真实密钥只放服务器，不进仓库） |
| `chart.html` | `/opt/dtk-trends/chart.html` | 服务器本机的简易图表模板（近 7 天），只在本机看 |
| `systemd/dtk-trends.service` + `.timer` | `/etc/systemd/system/` | 每刻钟 00/15/30/45 跑一次 `collect.py`；`Persistent=true`，重启后补跑 |
| `systemd/dtk-trends-web.service` | `/etc/systemd/system/` | 只在 `127.0.0.1:18082` 提供 `public/` 目录，不对外开端口 |

数据：`/var/lib/dtk-trends/history.sqlite`（主键 视频 + 时段）、`/var/lib/dtk-trends/public/history.csv`（UTF-8 带 BOM，列 `url,slot_unix,observed_jakarta,plays,likes,comments,shares,status`）。

依赖：服务器上的 Docker 容器 `dtk-api-1`（`dtk fetch` 命令和登录身份）。仓库里不放这个容器的配置，也不放任何 Cookie 或密钥。

状态值：`ok`（四项都有）/ `partial`（有空值）/ `fetch_failed` / `timeout` / `invalid_response` / 大写错误码（如 `RATE_LIMITED`）。失败也会写一行，工作台曲线在那里断开。

## 常用操作（在 Vultr 上，root）

```bash
systemctl list-timers dtk-trends.timer          # 下一次采集时间
journalctl -u dtk-trends.service -n 50 --no-pager   # 最近一轮的输出
systemctl status dtk-trends-web cloudflared --no-pager
tail -n 3 /var/lib/dtk-trends/public/history.csv
```

补采某个时段里失败的视频：`python3 /opt/dtk-trends/collect.py --repair <slot_unix>`

## 加减监测视频

都在工作台 `/videos` 里做，服务器上的 `targets.txt` 不用手改：

- 自营成片贴发布链接、达人合作贴发布链接 → 自动加入，采 7 天。
- 手动加入：`/videos` 底部贴链接，选自营或达人。
- 爆款延长：视频卡片上点「爆款延长 +7 天」，只能一次，最长 14 天。
- 停止：视频卡片上点「停止采集」。到期或停止后数据都保留，并记第 1 / 3 / 7 / 14 天快照。

## 容量与轮转

旧脚本只接收前 100 条。Worker 按 15 分钟时段轮转任务 ID，同轮重试沿用起点，跨轮从上一批之后继续。管理页显示已下发和剩余数量。清单不等于成功采集数。

新版脚本用 `X-DTK-Capacity` 告知 Worker 本轮可接收数量。`DTK_BATCH_SIZE` 默认 200，取值 1 至 1000。任务先按视频 ID 去重，再优先处理本机最久未采集的链接。仍在 12 分钟内停止分配，写库、发布和缓存回退保留原路径。并发数仍由 `DTK_WORKERS` 控制，默认 4。先观察实际耗时、限流、CSV 体积和 Worker 资源余量，再考虑调大。历史表首次增加按时段查重的索引。

### 已运行的服务器仅升级脚本

先发布 Worker，再在两个时段之间确认 `dtk-trends.service` 已结束。仅上传 `collect.py`，保留清单缓存、环境配置、定时器和所有历史文件。以下命令使用已配置的管理通道。

```bash
scp collector/dtk-trends/collect.py root@45.77.38.163:/opt/dtk-trends/collect.py.next
ssh root@45.77.38.163 'cd /opt/dtk-trends && python3 -m py_compile collect.py.next && test "$(systemctl show -p ActiveState --value dtk-trends.service)" = inactive && cp -p collect.py collect.py.prev && chmod --reference=collect.py collect.py.next && mv collect.py.next collect.py'
```

下一轮定时器自动加载，不另启动采集。检查日志及工作台心跳容量，核对两轮待采、下发、实际回传和重复数。必要时在服务空闲时将 `collect.py.prev` 拷贝到同目录临时文件，再原子改回 `collect.py`，Worker 会自动恢复旧端轮转。

## 从仓库首次部署（在你自己电脑的仓库目录里）

```bash
scp collector/dtk-trends/{collect.py,targets.txt,chart.html} root@45.77.38.163:/opt/dtk-trends/
scp collector/dtk-trends/systemd/* root@45.77.38.163:/etc/systemd/system/
# 首次：在服务器上建 /etc/dtk-trends.env（照 dtk-trends.env.example 填密钥），chmod 600
ssh root@45.77.38.163 'systemctl daemon-reload && systemctl enable --now dtk-trends.timer dtk-trends-web.service && systemctl list-timers dtk-trends.timer --no-pager'
```

新服务器从零装：先装好 Docker 和 `dtk-api-1`，建目录 `mkdir -p /opt/dtk-trends /var/lib/dtk-trends/public`、建组 `groupadd -f dtk-trends-read` 并让 `public/` 对该组可读，再执行上面三条；然后按 Cloudflare 隧道页面装 cloudflared 连接器（令牌只在服务器上粘贴，不写进仓库）。

## Cloudflare 侧（已配置）

- Tunnel `dtk-feed`：公共主机名 `dtk-feed.tobiahwork.com`，路径只放行 `^/history\.csv$`，转到 `http://127.0.0.1:18082`。
- Access 应用 `dtk-feed`：唯一策略 `merrygift-worker only`（Service Auth，服务令牌 `merrygift-worker`）。不带令牌访问返回 403。
- 令牌的 Client ID / Secret 只加密存在工作台 settings（`monitor_access_id` / `monitor_access_secret`）。
