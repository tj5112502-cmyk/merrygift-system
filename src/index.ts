// 入口：按域名分流
//   api.tobiahwork.com → 数据中台（授权回调、TikTok 推送、/v1 内部接口）
//   app.tobiahwork.com → 工作台
import { reportNewKolVideos, runCreatorVideos } from './hub/creator_videos';
import { capturePlatformDays } from './hub/shop_check';
import { syncAudience } from './hub/audience';
import { handleLarkEvent } from './lark/bot';
import { ttsCooling } from './lib/tts';
import { refreshUsdIdr } from './lib/fx';
import { recoverVideos } from './hub/video_recovery';
import { refreshFulfillmentAuthors } from './hub/shop_video_fulfillment';
import { refreshShopAuthors } from './hub/shop_author_list';
import { refreshShopVideos } from './hub/shop_video_evidence';
import { pullSource } from './hub/video_monitor';
import { scheduledReviews } from './kol/result_windows';
import { refreshPartnerBook } from './kol/partner_book';
import { refreshNatural } from './kol/natural';
import { cycleMaintenance } from './hub/video_watch';
import { Hono } from 'hono';
import type { Env } from './env';
import { now } from './env';
import { web } from './app/web';
import { hubApi } from './hub/api';
import { handleCallback } from './hub/oauth';
import { refreshExpiringTokens, syncAllAffiliate, syncAllOrders, syncAllTracking } from './hub/sync';
import { receiveWebhook, retryPendingEvents } from './hub/webhooks';
import { syncAllFinance } from './hub/finance';
import { syncAllAfterSales } from './hub/aftersales';
import { syncAllProducts } from './hub/products';
import { syncAllProductPerf } from './hub/product_perf';
import { runCreatorRadar } from './hub/creator_radar';
import { notifyProductTrends } from './hub/product_trends';
import { fillAllRegions } from './hub/region_fill';
import { syncAllProductImages } from './hub/product_images';
import { cleanStaged } from './app/bigupload';
import { refreshPostMetrics } from './app/footage_posts';
import { syncAds } from './hub/ads';
import { scanR2Usage } from './ops/r2usage';
import { syncAllOwn } from './hub/own';
import { translatePending } from './brain/translate';
import { processEnrichQueue } from './kol/tiktok';
import { runAutoInvites, runBatches } from './kol/outreach';
import { liveReminders } from './kol/lives';
import { scanTickets } from './hub/tickets';
import { kolDailyReminders } from './kol/reminders';
import { refreshAvatars } from './kol/avatars';
import { syncAllSamples } from './kol/sample_sync';
import { runCleanup } from './kol/invite_cleanup';
import { syncAllUnsettled } from './hub/unsettled';
import { refreshUnread } from './kol/messages';
import { checkBackup, dailyBackup } from './ops/backup';
import {runDaily,refreshChanged} from './hub/daily';
import {storageReport} from './ops/storage';
import { retention } from './ops/retention';
import { esc } from './app/layout';

const hub = new Hono<{ Bindings: Env }>();
hub.get('/health', async (c) => {
  const r = await c.env.DB.prepare('SELECT COUNT(*) AS shops FROM shops').first<{ shops: number }>();
  return c.json({ ok: true, time: now(), shops: r?.shops ?? 0 });
});
hub.get('/oauth/callback', async (c) => {
  let result: { ok: boolean; message: string };
  try {
    result = await handleCallback(c.env, new URL(c.req.url).searchParams);
  } catch (e) {
    result = { ok: false, message: `授权失败：${String(e)}` };
  }
  const back = `https://${c.env.APP_HOST}/admin/shops?m=${encodeURIComponent(result.message)}${result.ok ? '' : '&err=1'}`;
  return c.html(`<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="2;url=${esc(back)}"><p style="font:16px sans-serif;padding:40px">${esc(result.message)}</p>`);
});
hub.post('/webhooks/tiktok', (c) => receiveWebhook(c.env, c.req.raw, (p) => c.executionCtx.waitUntil(p)));
// Lark 对话机器人事件回调（只读查数，src/lark/bot.ts）
hub.post('/lark/events', (c) => handleLarkEvent(c.env, c.req.raw, (p) => c.executionCtx.waitUntil(p)));
// 同一个 Webhook 地址可能不能被两个 App 同时登记，所以每个 App 可以用带后缀的地址（例如 /webhooks/tiktok/maiden-anna），验签按店铺来
hub.post('/webhooks/tiktok/:tag', (c) => receiveWebhook(c.env, c.req.raw, (p) => c.executionCtx.waitUntil(p)));
hub.route('/v1', hubApi);

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext) {
    const url = new URL(req.url);
    // 维护模式（迁移数据库时用）：只读。写操作和 TikTok 推送一律 503，推送 TikTok 会自动重发，不会丢
    if (env.MAINTENANCE === '1' && req.method !== 'GET' && req.method !== 'HEAD') {
      const msg = '系统维护中（约 15 分钟），请稍后再提交 · Sistem sedang maintenance, coba lagi nanti';
      return new Response(url.pathname.startsWith('/webhooks/') ? 'maintenance' : `<!doctype html><meta charset="utf-8"><p style="font:16px sans-serif;padding:40px">${msg}</p>`, {
        status: 503,
        headers: { 'content-type': 'text/html; charset=utf-8', 'retry-after': '900' },
      });
    }
    // 中台的路径和工作台不重叠：按域名或路径前缀分流（本地开发时域名会被改写，所以也认路径）
    const hubPath = /^\/(health|oauth\/|webhooks\/|v1\/)/.test(url.pathname);
    if (url.host === env.API_HOST || hubPath) return hub.fetch(req, env, ctx);
    return web.fetch(req, env, ctx);
  },

  async scheduled(event: ScheduledEvent, env: Env, ctx: ExecutionContext) {
    if (env.MAINTENANCE === '1') return; // 维护中不跑定时任务（尤其令牌续期：新令牌写进旧库就丢了）
    // 雅加达时间（UTC+7）的小时 / 分钟，用来按时段决定低频任务跑不跑
    const jak = new Date(event.scheduledTime + 7 * 3600_000);
    const jh = jak.getUTCHours();
    const jm = jak.getUTCMinutes();
    switch (event.cron) {
      case '*/10 * * * *': // 每 10 分钟：token 续期、补处理推送（订单增量改到每小时，机主 2026-11-29 定；推送来的订单变动仍即时拉）
        // 不占用 TikTok 的请求额度。即使汇率源超时，也不阻塞令牌续期和订单同步。
        ctx.waitUntil(refreshUsdIdr(env).then(status => {
          if (status === 'failed') console.warn('[fx] refresh unavailable');
        }).catch(() => console.warn('[fx] cache unavailable')));
        ctx.waitUntil(
          (async () => {
            await refreshExpiringTokens(env);
            await retryPendingEvents(env);
            await liveReminders(env); // 达人直播：开播前确认样品 / 加车、播后登记时长
            // 下面这些共用 TikTok 应用组额度、可以晚一点：刚被限流（冷却中）就跳过这一轮，把额度让给页面上的操作
            if (await ttsCooling(env)) return;
            await refreshUnread(env);
            const idle = !(await ttsCooling(env, 'mkt')) && await processEnrichQueue(env, 5) === 0; // 达人广场补全：每 10 分钟补 5 个（原来每小时一次补 30 个，集中调用容易撞限流）
            await runCleanup(env, 120_000).catch(() => console.warn('[invite_cleanup] failed')); // 邀约清理：人确认过的才移除，到时间下一轮接着
            await runBatches(env, 240_000); // 批量邀约 / 私信排队发送（定时任务可以跑几分钟，私信按 1.2 秒间隔发）
            // 排队发送完成后才存图。补全繁忙或广场冷却时，只复用已有响应，不新增平台调用。
            const free=idle && !(await ttsCooling(env,'mkt'));
            await refreshAvatars(env,jm===20 && jh%6===0,free?undefined:null).catch(()=>console.warn('[avatars] skipped'));
          })(),
        );
        break;
      case '*/15 * * * *': // 每 15 分钟：TikTok 视频监测——从 Vultr 采集器（Cloudflare Tunnel + Access）拉 history.csv 入库
        if (jm===15) ctx.waitUntil(scheduledReviews(env)); // 独立读取已同步数据；不重试外部写入
        ctx.waitUntil(
          (async () => {
            const synced = await pullSource(env, 'cron');
            // 寄样申请（机主 2026-12-08 定）：雅加达 9:00–18:00 每半小时，其余时间 00:00、06:00 各一次。只取有更新的，每天 03:00 另按状态核对总数
            const sampleDue = jm % 30 === 0 && ((jh >= 9 && jh < 18) || (jh === 18 && jm === 0) || (jm === 0 && (jh === 0 || jh === 6)));
            if (sampleDue && !(await ttsCooling(env))) await syncAllSamples(env, false);
            if (synced && !synced.skipped) {
              await recoverVideos(env).catch(() => console.warn('[video_recovery] failed'));
              await refreshShopVideos(env).catch(() => console.warn('[shop_video_evidence] failed'));
              await refreshShopAuthors(env).catch(() => console.warn('[shop_author_list] failed'));
              await refreshFulfillmentAuthors(env).catch(() => console.warn('[shop_video_fulfillment] failed'));
            }
          })(),
        );
        break;
      case '7 * * * *': // 每小时：订单增量（按水位线，一小时一次不漏单）；联盟订单回看 3 天（佣金结算状态会变）；在途订单查物流轨迹识别派送失败；结算单
        if (jh === 4) ctx.waitUntil(checkBackup(env, Math.floor(event.scheduledTime / 1000)));
        ctx.waitUntil(
          (async () => {
            // 低频项（机主 2026-12-08 定，省 TikTok 额度）：物流轨迹每 6 小时；联盟订单、结算单、自营每 12 小时；商品和商品图片每天一次
            const every6 = jh % 6 === 0; // 雅加达 00 / 06 / 12 / 18 点
            const every12 = jh === 3 || jh === 15; // 雅加达 03 / 15 点（错开物流轨迹那一轮）
            const daily = jh === 4; // 雅加达 04 点（夜里 03:00 大回看之后）
            await syncAllOrders(env); // 放最前，后面的物流轨迹、售后工单用到新订单
            if (every6) await syncAllTracking(env);
            // 联盟订单（达人带单归因）：每 2 小时（雅加达奇数点，机主 2026-12-10 定）回看 1 天；03 / 15 点仍回看 3 天（佣金结算状态会变）
            if (jh % 2 === 1 && !(await ttsCooling(env))) await syncAllAffiliate(env, every12 ? 3 : 1);
            // 仅用本地业务记录更新复投名单。失败保留上一版，不阻断其他同步。
            if (jh % 2 === 1) await refreshPartnerBook(env).catch(()=>console.warn('[kol-partners] refresh failed'));
            if (jh % 2 === 1) await refreshNatural(env).catch(()=>console.warn('[kol-natural] refresh failed'));
            if (every12) await syncAllFinance(env, 7); // 结算单（印尼按天出）
            await syncAllUnsettled(env).catch(() => console.warn('[unsettled] failed')); // 未结算预估：约 6 小时读一遍，没读完的每小时接着读
            await syncAllAfterSales(env); // 退货退款、取消申请（增量）
            await refreshChanged(env).catch(()=>console.warn('[summary] queued'));
            await cycleMaintenance(env); // 视频监测：到期停采写快照、补自营账号
            await scanTickets(env); // 售后工单：建新单、关掉已解决的（放在售后和物流同步之后）
            if (!(await ttsCooling(env))) {
              if (daily) {
                await syncAllProducts(env); // 商品和 SKU（价格、库存、状态）
                await syncAllProductImages(env, 400); // 商品主图和 SKU 图复制进 R2（变了才拉，按调用数分批）
              }
              if (every12) await syncAllOwn(env, 2); // 自营短视频、直播（昨天、前天）
              await syncAllProductPerf(env, jh >= 19 || jh < 6); // 商品流量（按商品按天，每店每小时最多 120 次；夜里补历史最多 500 次）
              await fillAllRegions(env); // 历史拒收单补省份（物流轨迹里的城市 → 省，每店每小时最多 150 单，补完就不再调用）
            }
            // 批量邀约全自动（机主 2026-12-15 定）：到点的模板按条件找达人直接发，每店每天有上限
            if (!(await ttsCooling(env))) await runAutoInvites(env).catch((e) => console.warn('[outreach_auto]', String(e)));
            // 商品起量 / 掉量：每天雅加达 10 点发 Lark（只读库，不调 TikTok）
            if (jh === 10) await notifyProductTrends(env).catch((e) => console.warn('[product_trends]', String(e)));
            // 达人雷达：每天雅加达 02 点拉一次类目达人榜快照（避开 03 点大回看、04 点商品同步）
            if (jh === 2 && !(await ttsCooling(env))) await runCreatorRadar(env).catch((e) => console.warn('[radar]', String(e)));
            // 新发视频（达人 + 官号 / 矩阵号）：每 2 小时（雅加达奇数点，机主 2026-12-10 定）发现、归类、自动加入采集；09 点那轮发 Lark 汇总
            if (jh % 2 === 1 && !(await ttsCooling(env))) await runCreatorVideos(env, jh === 9).catch((e) => console.warn('[creator_videos]', String(e)));
            // 机主 12-10 定：每天 11 点、17 点报 MerryGift 新发布的达人视频（带链接，没有也说一声），放在新发视频那一轮之后
            if (jh === 11 || jh === 17) await reportNewKolVideos(env, 1).catch((e) => console.warn('[kol_video_report]', String(e)));
            await translatePending(env, 120); // 新商品名、视频 / 直播标题翻成中文
            await syncAds(env).catch(() => {}); // 广告：GMV Max / 竞价广告每日报表（只读，授权后才跑）
            await refreshPostMetrics(env).catch(() => {}); // 成片发布记录：官号 / 矩阵号按观察周期自动算播放、订单、GMV
            await cleanStaged(env).catch(() => {}); // 24 小时没登记的大文件分片上传：中止 / 删除
            await scanR2Usage(env).catch(() => {}); // 云存储已用空间（分批列对象，一天一轮）
          })(),
        );
        break;
      case '0 20 * * *': // 每天 UTC 20:00 = 雅加达 03:00：联盟回看 45 天
        ctx.waitUntil(
          (async () => {
            await syncAllAffiliate(env, 45);
            await syncAllSamples(env, true);
            await syncAllFinance(env, 45); // 结算单到账状态可能晚几天才变
            await syncAllOwn(env, 7); // 自营数据偶尔晚几天补
          })(),
        );
        break;
      case '13,43 * * * *': // 订单等增量之后，03:13 另外回看近 45 天
        // 低频画像刷新和逐周回填，避开凌晨长回看及备份时段，不拖慢原有日汇总。
        if (jh !== 3 && !(jh === 10 && jm === 43) && !(jh === 17 && jm === 43)) {
          ctx.waitUntil(syncAudience(env, Math.floor(event.scheduledTime / 1000))
            .catch(() => console.warn('[audience] check unavailable')));
        }
        if(jm===43 && (jh===10||jh===17))ctx.waitUntil(capturePlatformDays(env,Math.floor(event.scheduledTime/1000)));
        ctx.waitUntil(runDaily(env,Math.floor(event.scheduledTime / 1000),jh===3 && jm===13));
        break;
      case '17 22,23 * * *': // 雅加达 05:17，每日监测、周一报告。06:17 仅重试缺少回执的项目。
        ctx.waitUntil(storageReport(env,Math.floor(event.scheduledTime / 1000)));
        break;
      case '23 20 * * *': // 雅加达 03:23，错开平台同步、整点任务与备份
        ctx.waitUntil(retention(env, Math.floor(event.scheduledTime / 1000)));
        break;
      case '35 20 * * *': // 雅加达 03:35 独立备份，不受 03:00 同步成败影响。04:07 巡检。
        ctx.waitUntil(dailyBackup(env, Math.floor(event.scheduledTime / 1000)));
        break;
      case '0 1 * * *': // 每天 UTC 01:00 = 雅加达 08:00：达人联盟提醒
        ctx.waitUntil(kolDailyReminders(env));
        break;
    }
  },
};
