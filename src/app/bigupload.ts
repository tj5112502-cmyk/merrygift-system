// 大文件分片上传（2026-12-07）：Workers 单个请求体上限 100MB，超过的视频在浏览器里切成 50MB 一片，
// 直接写进 R2 的 multipart upload，不经过内存拼接。流程：
//   POST /up/start → PUT /up/part（每片一次）→ POST /up/done → 原来的上传接口带 ?staged=token 登记（权限、时长等校验照旧在那里做）
// 未登记的分片上传：24 小时后 cleanStaged() 中止 / 删除（每小时跑）。登记信息放 api_cache（key = up:token）。
// 小于 SINGLE_MAX 的文件照旧一次 PUT。
import { Hono } from 'hono';
import type { Env, SessionUser } from '../env';
import { now } from '../env';

export const SINGLE_MAX = 95 * 1024 * 1024;
export const PART_SIZE = 50 * 1024 * 1024; // R2 要求除最后一片外每片一样大，且 ≥ 5MB
export const BIG_MAX = 5 * 1024 * 1024 * 1024; // 单个文件上限 5GB
const PURPOSE = { media: 'media', cut: 'cuts', kol: 'assets' } as const;

interface Staged { uid: number; key: string; uploadId: string; mime: string; size: number; name: string; done: boolean; used: boolean; at: number }
const ck = (t: string) => `up:${t}`;
async function load(env: Env, token: string) {
  if (!/^[a-f0-9-]{36}$/.test(token)) return null;
  const r = await env.DB.prepare('SELECT body FROM api_cache WHERE key = ?').bind(ck(token)).first<{ body: string }>();
  return r ? (JSON.parse(r.body) as Staged) : null;
}
async function save(env: Env, token: string, s: Staged) {
  await env.DB.prepare('INSERT OR REPLACE INTO api_cache (key, body, at) VALUES (?, ?, ?)').bind(ck(token), JSON.stringify(s), s.at).run();
}

export const bigUpload = new Hono<{ Bindings: Env; Variables: { user: SessionUser | null } }>();

bigUpload.post('/start', async (c) => {
  const u = c.get('user');
  if (!u) return c.json({ ok: false, error: 'login' }, 401);
  const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const purpose = String(b.purpose ?? '') as keyof typeof PURPOSE;
  const size = Number(b.size);
  const mime = String(b.mime ?? '');
  if (!Object.hasOwn(PURPOSE, purpose)) return c.json({ ok: false, error: 'purpose' }, 400);
  if (!(size > SINGLE_MAX && size <= BIG_MAX)) return c.json({ ok: false, error: 'size (max 5GB)' }, 400);
  if (!/^(video|image)\//.test(mime)) return c.json({ ok: false, error: 'video / image only' }, 400);
  const token = crypto.randomUUID();
  const key = `${PURPOSE[purpose]}/big/${u.id}/${now()}-${token}`;
  const mpu = await c.env.RAW.createMultipartUpload(key, { httpMetadata: { contentType: mime } });
  await save(c.env, token, { uid: u.id, key, uploadId: mpu.uploadId, mime, size, name: String(b.name ?? '').slice(0, 200), done: false, used: false, at: now() });
  return c.json({ ok: true, token, partSize: PART_SIZE });
});

bigUpload.put('/part', async (c) => {
  const u = c.get('user');
  const s = await load(c.env, c.req.query('token') ?? '');
  const n = Number(c.req.query('n'));
  if (!u || !s || s.uid !== u.id || s.done) return c.json({ ok: false, error: 'token' }, 400);
  if (!(Number.isInteger(n) && n >= 1 && n <= 10000) || !c.req.raw.body) return c.json({ ok: false, error: 'part' }, 400);
  const mpu = c.env.RAW.resumeMultipartUpload(s.key, s.uploadId);
  const p = await mpu.uploadPart(n, c.req.raw.body);
  return c.json({ ok: true, partNumber: p.partNumber, etag: p.etag });
});

bigUpload.post('/done', async (c) => {
  const u = c.get('user');
  const b = (await c.req.json().catch(() => ({}))) as { token?: string; parts?: Array<{ partNumber: number; etag: string }> };
  const s = await load(c.env, String(b.token ?? ''));
  if (!u || !s || s.uid !== u.id || s.done || !Array.isArray(b.parts) || !b.parts.length) return c.json({ ok: false, error: 'token' }, 400);
  const parts = b.parts.map((p) => ({ partNumber: Number(p.partNumber), etag: String(p.etag) })).sort((x, y) => x.partNumber - y.partNumber);
  const obj = await c.env.RAW.resumeMultipartUpload(s.key, s.uploadId).complete(parts);
  // 迟到的完成回执不能把已经登记的凭据重新变成可用。
  const changed = await c.env.DB.prepare('UPDATE api_cache SET body=? WHERE key=? AND body=? AND at>=?')
    .bind(JSON.stringify({ ...s, done: true, size: obj.size }), ck(String(b.token)), JSON.stringify(s), now()-86400).run();
  if (!changed.meta.changes) return c.json({ ok: false, error: 'token' }, 400);
  return c.json({ ok: true });
});

/** 登记时由 D1 一次核实本人、用途、有效期和完成状态。兼容旧的分片路径。 */
export async function takeStaged(env: Env, u: SessionUser, token: string | undefined, purpose: keyof typeof PURPOSE) {
  if (token == null) return null;
  const prefix = `${PURPOSE[purpose]}/big/${u.id}/`;
  const file = /^[a-f0-9-]{36}$/.test(token) && await env.DB.prepare(`UPDATE api_cache
    SET body=json_set(body,'$.used',json('true'))
    WHERE key=?1 AND at>=?2 AND json_extract(body,'$.uid')=?3
      AND json_extract(body,'$.done')=1 AND json_extract(body,'$.used')=0
      AND substr(json_extract(body,'$.key'),1,length(?4))=?4
    RETURNING json_extract(body,'$.key') AS key, json_extract(body,'$.size') AS size, json_extract(body,'$.mime') AS mime`)
    .bind(ck(token), now()-86400, u.id, prefix).first<Pick<Staged,'key'|'size'|'mime'>>();
  if (!file) throw new Error('upload expired, please retry');
  return file;
}

/** 上传者填写的类型不能决定浏览器能否在工作台域名下直接打开文件。 */
export function previewHeaders(mime: string | null | undefined, name: string) {
  const type = mime?.split(';')[0].trim().toLowerCase() ?? '';
  const inline = /^(?:image\/(?:png|jpeg|gif|webp|avif|bmp|heic|heif)|video\/(?:mp4|webm|quicktime|mpeg|ogg|x-m4v)|audio\/(?:mpeg|mp4|ogg|wav|webm)|application\/pdf|text\/plain)$/.test(type);
  return {
    'content-type': inline ? type : 'application/octet-stream',
    'content-disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(name)}`,
    'x-content-type-options': 'nosniff',
  };
}

/** 每小时：超过 24 小时没登记的分片上传中止或删除 */
export async function cleanStaged(env: Env) {
  const old = now() - 86400;
  const rows = (await env.DB.prepare(`SELECT key, body FROM api_cache WHERE key LIKE 'up:%' AND at < ? LIMIT 200`).bind(old).all<{ key: string; body: string }>()).results;
  for (const r of rows) {
    try {
      const s = JSON.parse(r.body) as Staged;
      if (!s.used) {
        if (s.done) await env.RAW.delete(s.key);
        else await env.RAW.resumeMultipartUpload(s.key, s.uploadId).abort().catch(() => {});
      }
    } catch {}
    await env.DB.prepare('DELETE FROM api_cache WHERE key = ?').bind(r.key).run();
  }
}

/**
 * 浏览器端：bigPut(file, url, purpose, onMsg) → Promise<json>
 * 小文件直接 PUT 到 url；大文件分片后 PUT url&staged=token（空请求体）
 */
export const BIG_UPLOAD_JS = `<script>
window.bigPut=async function(file,url,purpose,msg){
  var ct=file.type||'application/octet-stream';
  if(file.size<=${SINGLE_MAX}){var r=await fetch(url,{method:'PUT',body:file,headers:{'Content-Type':ct}});return r.json()}
  if(file.size>${BIG_MAX})return {ok:false,error:'> 5GB'};
  var s=await (await fetch('/up/start',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({purpose:purpose,size:file.size,mime:ct,name:file.name})})).json();
  if(!s.ok)return s;
  var parts=[],n=Math.ceil(file.size/s.partSize);
  for(var i=0;i<n;i++){
    var blob=file.slice(i*s.partSize,Math.min(file.size,(i+1)*s.partSize)),p=null;
    for(var t=0;t<3&&!(p&&p.ok);t++){try{p=await (await fetch('/up/part?token='+s.token+'&n='+(i+1),{method:'PUT',body:blob})).json()}catch(e){p={ok:false,error:String(e)}}}
    if(!p.ok)return p;
    parts.push({partNumber:p.partNumber,etag:p.etag});
    if(msg)msg(Math.round((i+1)/n*100)+'%');
  }
  var d=await (await fetch('/up/done',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:s.token,parts:parts})})).json();
  if(!d.ok)return d;
  var r2=await fetch(url+(url.indexOf('?')<0?'?':'&')+'staged='+s.token,{method:'PUT',headers:{'Content-Type':ct}});return r2.json();
};
</script>`;
