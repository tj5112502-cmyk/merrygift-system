import type { Env, SessionUser } from '../env';
import { canSeeKol, seesAllCollabs } from '../kol/rules';
import { roleNames, type Lang } from './i18n';
import { k } from './kol_i18n';
import { esc } from './layout';

const labels = {
  scope: ['按当前筛选中合同审批通过的合作统计。每单每个角色记一份评价，代评归入所代角色，缺评不计零分。',
    'For contracts approved in the current selection. One rating per role per deal, including proxy ratings. Missing ratings are excluded.',
    'Kontrak yang disetujui dalam filter ini. Satu penilaian per peran dan kerja sama, termasuk yang diwakilkan. Penilaian kosong dikecualikan.'],
  votes: ['评价数','Ratings','Penilaian'],
  review: ['脚本与初稿审批','Script and draft reviews','Tinjauan skrip dan draf'],
  kind: ['类型','Type','Jenis'],
  hours: ['平均审结小时','Mean hours to decision','Rata-rata jam tinjauan'],
  timed: ['可计时版本','Timed versions','Versi dengan waktu'],
  note: ['每个版本只计一次。用提交到最终通过或退回的时间，未审完或时间不全的版本不计入平均时长。',
    'Each version counts once. The average runs from submission to the final decision and excludes pending or undated reviews.',
    'Setiap versi dihitung sekali. Rata-rata dari pengajuan hingga keputusan akhir. Versi tertunda atau tanpa waktu lengkap tidak disertakan.'],
};
type Vote={ role:string; n:number; cooperation:number; quality:number; punctuality:number; yes:number; maybe:number; no:number };
type Round={ kind:'script'|'draft'; approved:number; rejected:number; pending:number; hours:number|null; timed:number };

// 沿用短视频看板的合同通过期和筛选，不用发布时间或评价提交日替换。查询只返回聚合值。
export async function ratingSummary(env:Env,u:SessionUser,L:Lang,ids:number[]) {
  const text=(key:keyof typeof labels)=>esc(labels[key][L==='zh'?0:L==='en'?1:2]);
  if (!ids.length || !canSeeKol(u)) return `<p class="muted">${k(L,'none')}</p>`;
  const cohort=`SELECT id FROM kol_collabs WHERE id IN (SELECT value FROM json_each(?))
    AND kind='video' AND IFNULL(is_koc,0)=0 AND stage IN ('contracted','invited','content','published','accepted','closed')
    AND (? OR shop_id IN (SELECT value FROM json_each(?))) AND (? OR bd_user_id=?)`;
  const args=[JSON.stringify(ids),Number(u.shop_scope==='*'),
    JSON.stringify(u.shop_scope.split(',').map(Number).filter(Number.isSafeInteger)),Number(seesAllCollabs(u)),u.id];
  const [votes,rounds]=await env.DB.batch([
    env.DB.prepare(`SELECT role,COUNT(*) n,AVG(cooperation) cooperation,AVG(quality) quality,AVG(punctuality) punctuality,
      SUM(rehire='yes') yes,SUM(rehire='maybe') maybe,SUM(rehire='no') no FROM kol_ratings
      WHERE collab_id IN (${cohort}) GROUP BY role ORDER BY role`).bind(...args),
    // 先合并同一版本的多个审批人，防止双审计两次。没有精确 ref_id 的旧数据只计状态。
    env.DB.prepare(`WITH versions AS (
      SELECT v.id,v.kind,v.status,v.created_at,CASE WHEN COUNT(*)=COUNT(a.decided_at) THEN MAX(a.decided_at) END closed_at
      FROM kol_versions v
      LEFT JOIN kol_approvals a ON a.collab_id=v.collab_id AND a.ref_id=v.id AND a.step=v.kind AND a.status=v.status
      WHERE v.collab_id IN (${cohort}) AND v.kind IN ('script','draft') GROUP BY v.id
    ), measured AS (
      SELECT *,CASE WHEN status IN ('approved','rejected') AND created_at>0 AND closed_at>=created_at
        THEN (closed_at-created_at)/3600.0 END hours FROM versions
    ) SELECT kind,SUM(status='approved') approved,SUM(status='rejected') rejected,SUM(status='submitted') pending,
      AVG(hours) hours,COUNT(hours) timed FROM measured GROUP BY kind ORDER BY kind DESC`).bind(...args),
  ]);
  const table=(head:string[],rows:string[][])=>rows.length?`<div class="tbl-scroll"><table>
    <thead><tr>${head.map(x=>`<th scope="col">${x}</th>`).join('')}</tr></thead>
    <tbody>${rows.map(row=>`<tr>${row.map(x=>`<td>${esc(x)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`:
    `<p class="muted">${k(L,'none')}</p>`;
  const ratings=(votes.results as Vote[]).map(r=>[roleNames[r.role]?.[L]??r.role,String(r.n),
    r.cooperation.toFixed(1),r.quality.toFixed(1),r.punctuality.toFixed(1),[r.yes,r.maybe,r.no].join(' / ')]);
  const efficiency=(rounds.results as Round[]).map(r=>[k(L,r.kind),String(r.approved),String(r.rejected),
    String(r.pending),String(r.timed),r.hours==null?'—':r.hours.toFixed(1)]);
  return `<p class="muted">${text('scope')}</p>
    ${table([k(L,'role'),text('votes'),k(L,'r_coop'),k(L,'r_quality'),k(L,'r_punct'),
      k(L,'r_rehire')+' · '+[k(L,'rh_yes'),k(L,'rh_maybe'),k(L,'rh_no')].join(' / ')],ratings)}
    <h3>${text('review')}</h3><p class="muted">${text('note')}</p>
    ${table([text('kind'),k(L,'approved'),k(L,'rejected'),k(L,'submitted'),text('timed'),text('hours')],efficiency)}`;
}
