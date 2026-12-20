// 只看本周期最近六个已落库的样本。重复读文件、失败重传以及中断的同步都不会累加次数。
// 插件以 NULL 状态写入真实样本。主采集器必须状态成功且四项齐全，零值有效。
export const failureStreakSql = `(CASE WHEN t.last_sample_at IS NULL THEN 0 ELSE (
  SELECT COALESCE(MIN(seq) FILTER (WHERE good),COUNT(*)+1)-1
  FROM (
    SELECT ROW_NUMBER() OVER (ORDER BY at DESC) seq,good FROM (
      SELECT v.at,CASE WHEN v.origin IN ('monitor','public') THEN
        v.status='ok' AND v.views IS NOT NULL AND v.likes IS NOT NULL AND v.comments IS NOT NULL AND v.shares IS NOT NULL
        ELSE (v.status IS NULL OR v.status='ok') AND (v.views IS NOT NULL OR v.likes IS NOT NULL) END AS good
      FROM video_samples v WHERE v.track_id=t.id AND v.at>=COALESCE(t.cycle_start,t.started_at)
      ORDER BY v.at DESC LIMIT 6
    )
  )
) END)`;

const HOUR = 3600;
export const retryGap = (bad: number) => bad >= 6 ? HOUR * 4 : bad >= 3 ? HOUR : 0;

// 与原本的 dueSql 取交集，不缩短已降至 4/8 小时的正常周期。已过最长等待时直接放行。
export const retryDueSql = `(CASE
  WHEN t.last_sample_at IS NULL OR ?1-t.last_sample_at >= ${HOUR * 4} THEN 1
  ELSE ${failureStreakSql} < CASE WHEN ?1-t.last_sample_at >= ${HOUR} THEN 6 ELSE 3 END
END)`;

export function failureGroup(error: string | null) {
  const code = (error ?? '').toLowerCase();
  if (/limit|throttle/.test(code)) return 'retry_limited';
  if (/private|deleted|unavailable|not_found/.test(code) && !/upstream|service/.test(code)) return 'retry_gone';
  if (/service|upstream|timeout|network|connect/.test(code)) return 'retry_service';
  if (/partial|invalid_response/.test(code)) return 'retry_partial';
  return 'retry_fetch';
}
