// Lark 机器人二期：自然语言提问 → AI 选查询（只看问题）→ 系统查数 → AI 按结果整理回答（敏感，走 sensitive_providers）。
// 只读：工具全是查询；AI 不碰数据库，只能从下面的白名单工具里选，参数逐个校验。
import { systemName } from '../lib/system_name';
import type { Env } from '../env';
import { now } from '../env';
import { runTask } from '../brain/brain';
import { jakDay } from '../hub/own';
import { shopOf, product, creator, newVideos, hotVideos, trends, periodSummary, dailyTrend, topProducts, topCreators, dayCount, HELP } from './bot_cmds';

export interface Call {
  tool: string;
  args: Record<string, unknown>;
}

const TOOLS = `可用查询（全部只读）：
- summary {from, to, shop}：期间订单数、GMV、取消、达人带单、签收率，并自动对比前一段同样长的期间
- daily {from, to, shop}：每天的订单和 GMV（最多 31 天）
- top_products {from, to, shop, by: "orders"|"gmv", limit}：卖得最好的商品
- product {keyword, from, to, shop}：某个商品（按标题关键词）的 TikTok 曝光 / 访客 / 订单 / 转化 + 系统签收率
- top_creators {from, to, shop, limit}：带单最多的达人
- creator {handle}：某个达人（TikTok 账号）的合作状态、视频、近 30 天带单
- new_videos {shop}：近 24 小时新发现的达人视频和链接
- hot_videos {}：近 7 天起势 / 爆款视频
- trends {}：正在起量、掉量的商品和原因
shop 取值："MG"（MerryGift）、"Anna"（Maiden Anna）或 "both"。日期格式 YYYY-MM-DD。`;

export function routeSystem(today: string) {
  return `你是${systemName.zh}（TikTok Shop 印尼两店：MerryGift 简称 MG、Maiden Anna 简称 Anna）的查数助手，负责把用户的问题翻译成查询。
今天是 ${today}（雅加达时间）。"昨天" = 今天前一天；"这周" = 本周一到今天；"上周" = 上周一到上周日；"这个月 / 本月" = 本月 1 号到今天；"上个月" = 上月整月；"最近 N 天" = 截到昨天的 N 天。没说时间时：问总体用最近 7 天，问今天就是今天。
${TOOLS}
只输出 JSON：{"calls":[{"tool":"...","args":{...}}],"reply":""}
- calls 最多 3 个；对比两个店或两段时间时可以用多个 call（summary 已经自带和前一段的对比）。
- 问题和数据无关（打招呼、问你能做什么）或问的东西这些查询都查不到：calls 为空，reply 里用一两句话说明能查什么。
- 不要执行任何写操作（改价、发消息、邀约等），这些一律回答"机器人只能查数，请到工作台操作"。
- 用户可能用中文、印尼文或英文。`;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** 校验 / 夹住日期：to 不晚于今天，from ≤ to，最长 92 天；缺省 = 截到昨天的 7 天 */
export function clampRange(a: unknown, b: unknown, today = jakDay(0)): [string, string] {
  const shift = (d: string, n: number) => new Date(Date.parse(d) + n * 86400000).toISOString().slice(0, 10);
  let to = typeof b === 'string' && DATE.test(b) && !isNaN(Date.parse(b)) ? b : shift(today, -1);
  let from = typeof a === 'string' && DATE.test(a) && !isNaN(Date.parse(a)) ? a : shift(to, -6);
  if (to > today) to = today;
  if (from > to) from = to;
  if (dayCount(from, to) > 92) from = shift(to, -91);
  return [from, to];
}

const shopArg = (v: unknown) => (typeof v === 'string' ? shopOf(v) : null);
const str = (v: unknown, max = 60) => (typeof v === 'string' ? v.replace(/[\r\n]/g, ' ').trim().slice(0, max) : '');

/** 解析模型返回的 JSON；只留白名单工具，最多 3 个 */
export function parsePlan(text: string): { calls: Call[]; reply: string } {
  let j: any = null;
  try {
    j = JSON.parse(text);
  } catch {
    const m = /\{[\s\S]*\}/.exec(text);
    if (m) {
      try {
        j = JSON.parse(m[0]);
      } catch {}
    }
  }
  const ok = new Set(['summary', 'daily', 'top_products', 'product', 'top_creators', 'creator', 'new_videos', 'hot_videos', 'trends']);
  const calls: Call[] = (Array.isArray(j?.calls) ? j.calls : [])
    .filter((c: any) => c && ok.has(String(c.tool)))
    .slice(0, 3)
    .map((c: any) => ({ tool: String(c.tool), args: c.args && typeof c.args === 'object' ? c.args : {} }));
  return { calls, reply: str(j?.reply, 500) };
}

export async function execCall(env: Env, c: Call, today = jakDay(0)): Promise<string> {
  const a = c.args;
  const shop = shopArg(a.shop);
  const rng = () => clampRange(a.from, a.to, today);
  switch (c.tool) {
    case 'summary':
      return periodSummary(env, ...rng(), shop);
    case 'daily':
      return dailyTrend(env, ...rng(), shop);
    case 'top_products':
      return topProducts(env, ...rng(), shop, a.by === 'gmv' ? 'gmv' : 'orders', Number(a.limit) || 10);
    case 'top_creators':
      return topCreators(env, ...rng(), shop, Number(a.limit) || 10);
    case 'product': {
      const kw = str(a.keyword);
      return product(env, `${kw}${shop === 1 ? ' MG' : shop === 2 ? ' Anna' : ''}`, a.from || a.to ? rng() : undefined);
    }
    case 'creator':
      return creator(env, str(a.handle, 40));
    case 'new_videos':
      return newVideos(env, shop === 1 ? 'MG' : shop === 2 ? 'Anna' : '');
    case 'hot_videos':
      return hotVideos(env);
    case 'trends':
      return trends(env);
  }
  return '';
}

const ANSWER_SYSTEM = `你是${systemName.zh}的数据助手，在 Lark 里回答同事的问题。
- 只用下面「查询结果」里的数字和事实回答，不要编造，查询结果里没有的就说没有；可以做简单的加减、比较和百分比。
- 先直接回答问题（一两句），再列关键数字；总共不超过 12 行；不要用 Markdown 表格和 # 标题，可以用 • 列点。
- 保留查询结果里的链接（视频链接、工作台链接），原样照抄。
- 口径要带一句：系统订单 GMV = 买家实付、含取消单；TikTok 数据（曝光、访客、转化）来自 TikTok 数据分析，晚 1–2 天。
- 用提问的语言回答（中文 / 印尼文 / 英文）。`;

async function recentQuestions(env: Env, chatId: string): Promise<string[]> {
  if (!chatId) return [];
  const rows = (
    await env.DB.prepare('SELECT q FROM lark_bot_ctx WHERE chat_id = ? AND at > ? ORDER BY at DESC LIMIT 3').bind(chatId, now() - 1800).all<{ q: string }>()
  ).results;
  return rows.map((r) => r.q).reverse();
}

/** 自然语言提问的完整流程；任何一步 AI 失败都退回原始查询结果或帮助 */
export async function askAI(env: Env, chatId: string, question: string): Promise<string> {
  const today = jakDay(0);
  const prev = await recentQuestions(env, chatId);
  const q = question.slice(0, 500);
  const plan = await runTask(env, {
    userId: null,
    task: 'lark_route',
    dataClass: 'general',
    system: routeSystem(today),
    prompt: `${prev.length ? `这个对话里之前的问题（用来理解追问）：\n${prev.map((x) => `- ${x}`).join('\n')}\n\n` : ''}现在的问题：${q}`,
    json: true,
    maxTokens: 400,
  });
  if (!plan.ok) return `AI 暂时不可用（${String(plan.error).slice(0, 80)}）。可以先用固定指令：\n${HELP}`;
  const { calls, reply } = parsePlan(plan.text ?? '');
  if (chatId) {
    await env.DB.batch([
      env.DB.prepare('INSERT INTO lark_bot_ctx (chat_id, at, q) VALUES (?, ?, ?)').bind(chatId, now(), q),
      env.DB.prepare('DELETE FROM lark_bot_ctx WHERE at < ?').bind(now() - 86400),
    ]).catch(() => {});
  }
  if (!calls.length) return reply || HELP;
  const results = await Promise.all(calls.map((c) => execCall(env, c, today).catch((e) => `（${c.tool} 查询出错：${String(e).slice(0, 80)}）`)));
  const raw = results.filter(Boolean).join('\n\n');
  const ans = await runTask(env, {
    userId: null,
    task: 'lark_answer',
    dataClass: 'sensitive',
    system: ANSWER_SYSTEM,
    prompt: `今天：${today}\n问题：${q}\n\n查询结果：\n${raw}`,
    maxTokens: 900,
  });
  // 整理失败（或数据分级不允许）就直接给原始查询结果，数字不会错
  return ans.ok && ans.text?.trim() ? ans.text.trim() : raw;
}
