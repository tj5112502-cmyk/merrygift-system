# 机主操作手册 · 加密移动硬盘备份和季度恢复演练

每日逻辑备份、在线巡检和日常业务都在同一个 Cloudflare 账号。机主将验证过的副本放进加密移动硬盘，安全弹出后分开保管。即使该账号暂时不可用，也能在离线机器上取回数据。

## 先准备一次

- **两处存储**。一处是机主电脑的加密暂存区，一处是机主保管的加密移动硬盘。确认磁盘已加密、已解锁、可用空间充足，再手动建立专用父目录。示例适用于 macOS 或 Linux，建议使用支持 Unix 文件权限的加密卷。不要格式化已有数据的硬盘。工具不会替你加密、挂载或删除文件。
- **单独保管凭据**。硬盘恢复密钥、主密钥 MASTER_KEY、清单与回执的核对记录，分别存放在机主控制的独立保管渠道。避免硬盘和解锁材料同时遗失。不要把任何密钥、导出文件、对象名、日志或业务明细发给 AI、写到 Git 或放进同步网盘。
- **代码和软件**。用与备份表结构匹配的可信仓库版本和 Node.js 22，在未放入真实数据前运行 `npm ci`。保留该版本及可离线安装的依赖。下文从代码根目录执行。若有完整可信的本地导出，可跳过 rclone 下载环节。
- **只读导出**。可由机主在自己电脑配置 rclone 的 Cloudflare R2 远端，使用仅限目标桶的对象读取与列表权限。权限中不要授予写入、删除或管理功能。远端示例为 `r2only:your-private-bucket`，在本机替换。配置文件另行保护。脚本本身不联网、不需要任何密钥。

## 每次备份

建议每日巡检通过后复制。若每周复制一次，在原账号整体不可用时可能损失最近一周的更新。至少保留两轮已经独立复验的副本。条件允许可用两块硬盘轮换，分地点保管。

### 1. 先核对归档日

全店管理员进入工作台「设置 → 概览 → 最近备份巡检」，展开 manifest.json。确认巡检通过，单独记下 **UTC 归档日和 64 位清单 SHA-256**。雅加达 03:35 备份、04:07 巡检，通常对应前一天的 UTC 日期。失败、过期或同日重跑后，请等待新的成功巡检。不要从待验证的文件自行算出一个摘要作为可信值。

### 2. 在加密暂存区只下载本轮所需文件

这一步保持移动硬盘断开。示例为同一个终端会话中的命令。按实际情况替换前四项。每一步都必须成功，遇到错误就停下。重新尝试请换新的暂存目录。

```sh
DAY='2026-12-17'
MANIFEST_SHA256='替换为独立记录的清单摘要'
PRIVATE='/private/encrypted-staging'
REMOTE='r2only:your-private-bucket'

umask 077
WORK="$(mktemp -d "$PRIVATE/export-XXXXXX")"
SOURCE="$WORK/objects"
PLAN="$WORK/plan"
mkdir -m 700 "$SOURCE"
git rev-parse HEAD
rclone copy "$REMOTE/backup/$DAY" "$SOURCE/backup/$DAY" --immutable --log-file "$WORK/transfer.log"
node --experimental-sqlite --import tsx scripts/backup-drill.mjs plan "$SOURCE" "$DAY" "$MANIFEST_SHA256" "$PLAN"
```

核对 `plan` 已成功给出所需原件数量。它逐片核验数据库，按引用生成机密文件 `required.txt`，不需要把对象名粘到命令行。接下来只读取清单内的原件。第二条 rclone 命令会再次下载比对，预留相应的网络时间。

```sh
if test -s "$PLAN/required.txt"; then
  rclone copy "$REMOTE" "$SOURCE" --immutable --files-from-raw "$PLAN/required.txt" --no-traverse --log-file "$WORK/transfer.log" &&
  rclone check "$REMOTE" "$SOURCE" --one-way --download --files-from-raw "$PLAN/required.txt" --log-file "$WORK/transfer.log"
fi
```

仅当清单数量确为 0 才可跳过原件。若已有导出，`SOURCE` 指向保留原始对象键的只读根目录。必须包含 `backup/归档日/manifest.json`、该轮所有 NDJSON 分片、被引用的 `archive/` 清单和压缩分片，以及 `kol/`、`assets/`、`thumbs/`、`media/`、`cuts/`、`kb/`、`img/` 原件。不要使用来源不明的目录和符号链接。仅有 backup 目录无法恢复被引用的附件。

### 3. 断网后插盘、复制和复读

完成导出后断网，插入并解锁加密移动硬盘，核对卷名、挂载位置和剩余空间。目标目录需在仓库及源目录之外。下方 `VAULT` 是硬盘上已存在的专用父目录。macOS 可用 `/Volumes/卷名/跨境电商备份`，Linux 可用 `/media/用户名/卷名/跨境电商备份`。用 `df` 明确确认是目标硬盘，切勿在未挂载时创建同名父目录。

```sh
VAULT='/Volumes/卷名/跨境电商备份'
df -h "$VAULT"
COPY="$VAULT/$DAY-round1"
node --experimental-sqlite --import tsx scripts/backup-drill.mjs copy "$SOURCE" "$DAY" "$MANIFEST_SHA256" "$COPY"
```

工具只创建全新目录。同日再复制，请改成 round2 等新名称。仅在退出码为 0、目录含 `verified.json` 且命令输出 `receipt` 后，单独记录 **receipt、清单摘要、归档日、代码提交、硬盘编号和轮次**。两种摘要用途不同，不能混用。用独立记录的 receipt 复验。

```sh
RECEIPT='替换为独立保管的离线回执摘要'
node --experimental-sqlite --import tsx scripts/backup-drill.mjs verify "$COPY" "$RECEIPT"
```

核对成功再通过系统安全弹出，拔盘离线保管。建议重新挂载后再执行一次 verify。确认副本可用后按保管制度清理加密暂存区和传输日志。若写入中断或校验失败，隔离残留目录并保留前一轮可用副本。不可重新生成摘要给坏副本放行。

## 每季度从硬盘重新建库

1. 在隔离机器准备对应版本的可信代码、Node.js 和依赖，断网后取回一轮副本。按独立记录重新设置上面的 DAY、COPY、PRIVATE、MANIFEST_SHA256、RECEIPT。仅从硬盘的 objects 重建数据库到另一块加密暂存区。
2. 下列两个命令都要成功。不能把恢复库连接到生产 Worker、队列、定时任务、登录服务或任何平台接口。

```sh
node --experimental-sqlite --import tsx scripts/backup-drill.mjs verify "$COPY" "$RECEIPT" &&
node --experimental-sqlite --import tsx scripts/backup-drill.mjs copy "$COPY/objects" "$DAY" "$MANIFEST_SHA256" "$PRIVATE/drill-$DAY-round1"
```

3. 以只读方式抽查两家店同一雅加达日期的订单量、含取消的实付 GMV、完成退款和结算单，核对样本金额与原始记录。另抽查合同、凭证和冷归档。
4. 由机主从独立保管渠道核实能否取回对应版本的 MASTER_KEY，使用获授权的隔离流程验证一条已知密文，只登记成功或失败。工具不读取密钥、不解密，回执也无法证明密钥可用。
5. 记录实际耗时、数据截至时间、两店核对结果、抽查结论、密钥可用性、负责人和下次演练日期。按可接受的恢复时长和损失窗口确定复制频率。修复问题后重演，完成后依保管制度清除演练副本。

## 验证范围与限制

- 导入严格核对可信清单、本地迁移、表顺序、字段、分片行数、大小和 SHA-256。核对 SQLite 完整性和外键，冷归档核对压缩前后摘要和归属。缺表、列不匹配、混批、缺件或损坏会中止。
- 已登记签署版合同会比对签署时的 SHA-256。其余附件按引用、已知大小和复制时计算的 SHA-256 复读。离线原件不带 R2 ETag，缺少原始摘要时无法据此发现导出之前的等长替换。应结合线上巡检和受信导出。副本外额外文件不在验证范围。
- `restored.sqlite`、`objects/`、`files.ndjson`、`verified.json` 均含敏感信息。目录和文件分别请求 0700 和 0600 权限，磁盘加密和密钥保管由机主负责。
- 逻辑备份按表分页，跨表更新可能存在时间差。范围跟随 `src/ops/backup.ts`。会话、缓存、原始接口响应等不在恢复范围。生产切换前还需核查凭据时效、任务防重、报警、派生汇总与数据缺口。此流程只做隔离恢复，不执行线上覆盖或业务重放。
