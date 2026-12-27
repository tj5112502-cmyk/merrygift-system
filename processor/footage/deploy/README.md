# Ubuntu 处理机部署支持

用于 Ubuntu 24.04、独立用户 `mg-footage`。每个 release 有独立 `.venv`；原片仍在 R2。这里不包含密码、API token 或浏览器会话，也不负责合并 PR 或应用数据库迁移。

## 安装

先把已审核的仓库代码放到服务器的 staging 目录。将本目录放在仓库 `processor/footage/deploy/` 下，或把下面的 bootstrap 路径替换为 staging 中本目录的实际路径。示例中的 `RELEASE_ID` 应使用将上线的提交 SHA 或独立版本号。

```bash
bash /path/to/staged-repo/processor/footage/deploy/bootstrap-ubuntu.sh --source /path/to/staged-repo --release RELEASE_ID
```

需要 root。脚本只在缺包时执行 apt update/install，安装 `python3`、`python3-venv`、FFmpeg、CA 证书；安装所需依赖可能随之更新。包安装使用非交互模式，并让 needrestart 仅列出待重启服务。脚本不会运行全系统升级或重启机器。代码路径是 `/opt/merrygift-footage/releases/RELEASE_ID`，`current` 指向通过本地技术自测的新版本；原版本保留，换版本时记录 `previous`。

相同 release 和相同内容可重复执行；不同内容使用新 release ID。安装中断后保留的同版本环境可以续装。服务运行时脚本会停止部署，要求先人工暂停。不会自动停止已有服务，也不会启动或启用素材服务。

## 安全登录

在已登录服务器的交互 SSH 终端执行：

```bash
/opt/merrygift-footage/current/deploy/login.sh YOUR_SYSTEM_USERNAME
```

输入 MerryGift **系统账号密码**。应使用有视频权限且限定所需店铺的账号。输入隐藏，不能通过参数或管道传入密码；无法隐藏输入时中止。会话只写入 `/var/lib/merrygift-footage/session.txt`，目录 0700、文件 0600，不打印内容。服务运行时与登录共用锁，先暂停再更换会话。系统会话当前有效期为 14 天，过期需要重新运行此命令；程序没有自动续期。

## 技术自测与首条真实任务

bootstrap 自动生成 3 秒蓝色视频和静音音轨，在临时目录检查 FFprobe、FFmpeg、帧提取与时间码，并通过 `faster_whisper.audio.decode_audio` 实际验证音频解码及依赖兼容性，随后清理。它使用明确为空的合成转写来跳过 ASR，不下载模型、不连接生产 API、不分类、不创建业务结果。部署自测成功时 `audioDecodeTested=true`，仍为 `asrInferenceTested=false`；安装及解码通过不等于已验证模型下载、真实转写质量或资源峰值。

合并上线、数据库迁移和模型路由准备好后，先在网页只提交 1 条有使用权的真实原片。通过原有 `--once` 运行，仍使用同一锁与资源限制：

```bash
systemd-run --unit=merrygift-footage-pilot --wait --collect --property=User=mg-footage --property=Group=mg-footage --property=CPUQuota=100% --property=MemoryMax=2300M --property=Nice=10 --property=UMask=0077 --property=KillSignal=SIGINT --property=TimeoutStopSec=60 --setenv=HOME=/var/lib/merrygift-footage --setenv=HF_HOME=/var/cache/merrygift-footage/huggingface --setenv=PYTHONDONTWRITEBYTECODE=1 --setenv=PYTHONUNBUFFERED=1 /usr/bin/flock --nonblock --no-fork /var/lib/merrygift-footage/worker.lock /opt/merrygift-footage/current/.venv/bin/python /opt/merrygift-footage/current/worker.py run --once --cookie-file /var/lib/merrygift-footage/session.txt --workdir /var/cache/merrygift-footage/jobs --model small --device cpu
```

`--once` 只领取一条任务；没有排队任务会直接结束。首次 ASR 会下载模型到上述 HF_HOME。另一个 SSH 窗口可查看 `systemctl show merrygift-footage-pilot -p MemoryCurrent -p MemoryPeak -p CPUUsageNSec`、`journalctl -u merrygift-footage-pilot -n 50 --no-pager`；不要输出 session 文件。短暂任务结束并回收后，systemctl 的瞬时指标可能不再可查。网页确认候选是正确的原句和时间段后，再做 5 条实际短视频试跑，记录耗时、内存峰值、磁盘变化与对原采集器的影响。

## 启动、暂停、恢复

以下操作只针对本处理器，不影响既有采集器：

```bash
systemctl start merrygift-footage
systemctl status merrygift-footage --no-pager
```

先验证运行；确需开机启动时再执行 `systemctl enable merrygift-footage`。默认 `Restart=no`，会话过期或启动失败时保留停止状态，避免循环失败。

暂停：

```bash
systemctl stop merrygift-footage
```

这是进程暂停，不是队列取消。进行中的未提交任务需等租约到期或按网页状态重试；已保存候选不变。需要处理的任务仍留在系统里。恢复用 `systemctl start merrygift-footage`。如果已启用开机启动且需要跨重启保持暂停，再执行 `systemctl disable merrygift-footage`。

服务限制为一份实例及共享文件锁、最多约 1 核 CPU、MemoryMax 2300M、低优先级。内存上限是初次部署保护线，不是已测峰值。正常完成/异常及正常 SIGINT 停止会清理任务临时目录；OOM、强制杀进程或掉电可留残留目录。停止服务并确认没有 pilot/manual 任务后，只清理 `/var/cache/merrygift-footage/jobs/` 中确认过期的本程序目录，不清除模型缓存或其他服务文件。

## 回滚

暂停服务，核对 `/opt/merrygift-footage/previous` 指向已知旧 release，将 `current` 原子切回旧 release 后恢复该版本的 unit 并 `systemctl daemon-reload`，再启动。首次部署没有 previous。不要删除 session、原件、数据库表或历史 release。数据库迁移回滚不由这些脚本执行。可先停处理器以阻止继续领取任务，保留队列和已生成结果。
