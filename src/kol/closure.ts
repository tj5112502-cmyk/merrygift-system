import { now, type Env, type SessionUser } from '../env';
import { inShopScope } from '../lib/db';
import { sha256Hex } from '../lib/crypto';
import { canOperate,canSeeKol } from './rules';
import { KolError, type Collab } from './service';

export type Agreement={raw:number;rights:string[];note:string;key:string};
export type ArchiveRow={id:number;archive_key:string|null;agreement:string|null;originals:number;covered:number;raw_waived:number;rights_waived:number;
  disputed:number;unsettled:number;changing:number;proof:number};
export const archiveState=(env:Env,id:number)=>env.DB.prepare('SELECT * FROM kol_close_state WHERE id=?').bind(id).first<ArchiveRow>();
const stale='归档条件或合作进度已变化，请刷新核对';
const verify='请核对原片数量、授权约定和处理依据';
export const manager=(u:SessionUser)=>u.role==='supervisor'||u.role==='admin';
export const maySpecify=(c:Collab)=>c.is_koc?['draft','content'].includes(c.stage)&&!c.published_at:c.stage==='negotiating';
function check(c:Collab,u:SessionUser,mode:'note'|'manager'|'op') {
  if (!inShopScope(u.shop_scope,c.shop_id) || !canSeeKol(u) || (mode==='manager' && !manager(u)) ||
    ((mode==='op'||u.role==='bd') && !canOperate(u,c.bd_user_id))) throw new KolError('没有权限');
}

async function save(env:Env,u:SessionUser,c:Collab,kind:string,text:string,sql:D1PreparedStatement[],condition='1',args:unknown[]=[]) {
  await commitClosure(env,[
    env.DB.prepare(`INSERT INTO kol_events(collab_id,user_id,at,kind,text)
      VALUES((SELECT c.id FROM kol_collabs c WHERE c.id=? AND c.stage=? AND c.shop_id=? AND c.bd_user_id IS ?
       AND c.archive_key IS ? AND (${condition})),?,?,?,?)`)
      .bind(c.id,c.stage,c.shop_id,c.bd_user_id,(c as Collab & {archive_key?:string}).archive_key??null,...args,u.id,now(),kind,text),
    ...sql,
    env.DB.prepare(`INSERT INTO audit_log(at,actor_type,actor_id,action,target,shop_id)
      VALUES(?,'user',?,?,?,?)`).bind(now(),String(u.id),'kol.'+kind,String(c.id),c.shop_id),
  ]);
}
export async function commitClosure(env:Env,sql:D1PreparedStatement[]) {
  try { await env.DB.batch(sql); }
  catch(e) {
    if (/NOT NULL constraint failed: kol_events.collab_id|UNIQUE constraint failed: (kol_assets|index 'kol_archive_waiver')|closure unresolved|verified original/i.test(String(e))) throw new KolError(stale);
    throw e;
  }
}

export async function agree(env:Env,u:SessionUser,c:Collab,input:{raw:number;rights:string[];note:string;previous:string}) {
  check(c,u,'op');
  const key=crypto.randomUUID();
  if (!maySpecify(c) || !Number.isSafeInteger(input.raw) || input.raw<0 || input.raw>100 || !input.note.trim() ||
    input.rights.some(p=>!['edit','post','ads'].includes(p))) throw new KolError(verify);
  const agreement:Agreement={key,raw:input.raw,rights:[...new Set(input.rights)],note:input.note.trim().slice(0,300)};
  await save(env,u,c,'archive_terms',JSON.stringify(agreement),[
    env.DB.prepare('UPDATE kol_collabs SET archive_key=?,updated_at=? WHERE id=?').bind(key,now(),c.id),
  ],`COALESCE(c.archive_key,'')=? AND NOT EXISTS(SELECT 1 FROM kol_deliverables d
    WHERE d.collab_id=c.id AND (d.status<>'pending' OR d.publish_url IS NOT NULL))`,[input.previous]);
  return key;
}

// 原片以实际在库的 R2 视频为准。历史链接或普通附件不自动认定；相同内容重复上传只算一次。
export async function verifyOriginal(env:Env,u:SessionUser,c:Collab,id:number) {
  check(c,u,'manager');
  if (!['content','published','accepted'].includes(c.stage)) throw new KolError(stale);
  const a=await env.DB.prepare(`SELECT * FROM kol_assets WHERE id=? AND collab_id=? AND kind='file' AND mime LIKE 'video/%' AND archive_by IS NULL`)
    .bind(id,c.id).first<{r2_key:string;size:number}>();
  if (!a?.r2_key) throw new KolError(verify);
  const head=await env.RAW.head(a.r2_key);
  if (!head || head.size<=0 || head.size!==a.size || !head.etag) throw new KolError('原片缺失或大小不符');
  const digest=await sha256Hex(head.etag+':'+head.size);
  await save(env,u,c,'archive_file',JSON.stringify({asset:id,digest}),[
    env.DB.prepare('UPDATE kol_assets SET archive_by=?,archive_at=?,archive_digest=? WHERE id=?').bind(u.id,now(),digest,id),
  ],'EXISTS(SELECT 1 FROM kol_assets a WHERE a.id=? AND a.collab_id=c.id AND a.r2_key=? AND a.archive_by IS NULL)',[id,a.r2_key]);
}

// 登记合同附件中的授权证明可以独立于交原片。归档、豁免均不赋予剪辑或发布权限。
export async function archiveDecision(env:Env,u:SessionUser,c:Collab,input:{item:string;key:string;reason:string;proof?:string}) {
  check(c,u,'manager');
  const {item,key}=input,reason=input.reason.trim().slice(0,300),proof=input.proof?.trim();
  if (c.stage!=='accepted' || !key || !reason || !['raw','rights','proof'].includes(item) ||
    (item==='proof' && !/^[A-Za-z0-9][A-Za-z0-9./_-]{2,100}$/.test(proof||''))) throw new KolError(verify);
  const v=await archiveState(env,c.id);
  const terms:Agreement=v?.agreement && JSON.parse(v.agreement);
  if (!v || !terms || terms.key!==key || (item==='raw'? !terms.raw || v.raw_waived : !terms.rights.length || v.rights_waived || v.proof)) throw new KolError(stale);
  await save(env,u,c,item==='proof'?'archive_rights':'archive_waive',JSON.stringify({item,key,reason,proof:item==='proof'?proof:null}),[],
    `c.archive_key=? AND NOT EXISTS(SELECT 1 FROM kol_events e WHERE e.collab_id=c.id AND e.kind IN ('archive_waive','archive_rights')
       AND json_extract(e.text,'$.key')=? AND (json_extract(e.text,'$.item')='raw')=?)`,[key,key,Number(item==='raw')]);
}

export async function noteIssue(env:Env,u:SessionUser,c:Collab,category:string,raw:string,serious:boolean) {
  check(c,u,'note');
  if (serious && ['closed','cancelled','rejected'].includes(c.stage)) throw new KolError(stale);
  const text=raw.trim().slice(0,1000);
  await save(env,u,c,'issue',(serious?'! ':'')+category+' · '+text,[
    env.DB.prepare('INSERT INTO kol_issues(collab_id,category,text,created_by,created_at,serious) VALUES(?,?,?,?,?,?)')
      .bind(c.id,category,text,u.id,now(),Number(serious)),
  ]);
}
export async function resolveIssue(env:Env,u:SessionUser,c:Collab,id:number,reason:string) {
  check(c,u,'manager');
  if (!reason.trim()) throw new KolError(verify);
  const text=reason.trim().slice(0,500);
  await save(env,u,c,'issue_done',`#${id} · ${text}`,[
    env.DB.prepare('UPDATE kol_issues SET resolution=?,resolved_by=?,resolved_at=? WHERE id=?').bind(text,u.id,now(),id),
  ],'EXISTS(SELECT 1 FROM kol_issues WHERE collab_id=c.id AND id=? AND serious=1 AND resolved_at IS NULL)',[id]);
}

export function archiveBlockers(v:ArchiveRow|null,lang:'zh'|'en'|'id'='zh') {
  if (!v) return [stale];
  const out:string[]=[],at=lang==='zh'?0:lang==='en'?1:2;
  const a:Agreement|null=v.agreement && JSON.parse(v.agreement);
  if (v.disputed) out.push(['重大问题待处理','Major issue unresolved','Masalah penting belum selesai'][at]);
  if (v.unsettled) out.push(['结算调整待复核','Adjustment awaiting review','Penyesuaian menunggu verifikasi'][at]);
  if (v.changing) out.push(['变更待审批','Pending amendment','Perubahan menunggu persetujuan'][at]);
  if (a && a.raw>v.originals && !v.raw_waived) out.push(['约定原片未齐','Missing agreed originals','Berkas asli belum lengkap'][at]);
  if (a?.rights.length && v.covered<Math.max(a.raw,1) && !v.proof && !v.rights_waived) out.push(['授权证明待核实','Verify evidence of rights','Verifikasi bukti izin'][at]);
  return out;
}
