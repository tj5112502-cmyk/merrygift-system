import { now, type Env } from '../env';

// 仅用于 0064 切换。正常随 #19 移除。即使发布中断，也不会永久阻断旧系统的正常操作。
export function outreachPaused() {
  const t = Date.now();
  return Date.parse('2026-12-19T04:30:00Z') <= t && t < Date.parse('2026-12-19T05:05:00Z');
}

// 旧版发送前先把批次改为 running。只读探测不回传数量、时间、店铺或达人信息。
// 仍须从确认线上暂停起另等满 20 分钟，让旧版定时任务和后台请求退出。
export async function outreachSignal(env: Env) {
  const r = await env.DB.prepare(
    `SELECT NOT EXISTS(SELECT 1 FROM outreach_batches
       WHERE status='running' OR confirmed_at>=?1 OR finished_at>=?1) AS quiet`,
  ).bind(now() - 16 * 60).first<{ quiet: number }>();
  return r?.quiet === 1 && outreachPaused() ? 'paused-quiet' : 'paused-hold';
}
