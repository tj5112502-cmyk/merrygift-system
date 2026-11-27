# 视频监测采集器（dtk-trends）

24 小时监测达人视频的采集端，跑在 Vultr 服务器 `45.77.38.163` 上。每 15 分钟读一次清单里 22 条 TikTok 视频的播放、点赞、评论、分享，写成 `history.csv`。

工作台不直接抓 TikTok，只同步这份 CSV：Worker 每 15 分钟通过 Cloudflare Tunnel + Access 读取 `https://dtk-feed.tobiahwork.com/history.csv`，入库后在 `/kol/videos/monitor` 画曲线。入库代码在 `src/hub/video_monitor.ts`。

```
Vultr（采集）                                   Cloudflare                    Worker（工作台）
dtk-trends.timer ─每15分钟→ collect.py
   → docker exec dtk-api-1 dtk fetch …
   → /var/lib/dtk-trends/history.sqlite
   → /var/lib/dtk-trends/public/history.csv
dtk-trends-web（127.0.0.1:18082）← cloudflared ←  Tunnel dtk-feed ← Access 服务令牌 ← cron */15 pullSource()
```

## 文件

| 仓库里 | 服务器上 | 作用 |
|---|---|---|
| `collect.py` | `/opt/dtk-trends/collect.py` | 采集一轮：每条视频、每个 15 分钟时段采一次，写 sqlite，再原子发布 `history.csv` 和 `index.html` |
| `targets.txt` | `/opt/dtk-trends/targets.txt` | 正式清单，必须正好 22 条、不重复、完整 `/video/<id>` 链接（脚本里有断言） |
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

## 改监测清单（两边都要改）

1. 服务器：编辑 `/opt/dtk-trends/targets.txt`（22 条）。同时改仓库里的 `collector/dtk-trends/targets.txt` 并提交。
2. 工作台：`/kol/videos/monitor` 管理员区「正式清单」粘贴同样的 22 条并保存。

工作台只入库清单内的视频；两边不一致时，核对表会显示缺数据的视频。

## 从仓库部署 / 更新（在你自己电脑的仓库目录里）

```bash
scp collector/dtk-trends/{collect.py,targets.txt,chart.html} root@45.77.38.163:/opt/dtk-trends/
scp collector/dtk-trends/systemd/* root@45.77.38.163:/etc/systemd/system/
ssh root@45.77.38.163 'systemctl daemon-reload && systemctl enable --now dtk-trends.timer dtk-trends-web.service && systemctl list-timers dtk-trends.timer --no-pager'
```

新服务器从零装：先装好 Docker 和 `dtk-api-1`，建目录 `mkdir -p /opt/dtk-trends /var/lib/dtk-trends/public`、建组 `groupadd -f dtk-trends-read` 并让 `public/` 对该组可读，再执行上面三条；然后按 Cloudflare 隧道页面装 cloudflared 连接器（令牌只在服务器上粘贴，不写进仓库）。

## Cloudflare 侧（已配置）

- Tunnel `dtk-feed`：公共主机名 `dtk-feed.tobiahwork.com`，路径只放行 `^/history\.csv$`，转到 `http://127.0.0.1:18082`。
- Access 应用 `dtk-feed`：唯一策略 `merrygift-worker only`（Service Auth，服务令牌 `merrygift-worker`）。不带令牌访问返回 403。
- 令牌的 Client ID / Secret 只加密存在工作台 settings（`monitor_access_id` / `monitor_access_secret`）。
