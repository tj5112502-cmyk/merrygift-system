// 脚本与初稿版本、文件读取、发布核对和广告码。
import { bodyLimit } from 'hono/body-limit';
import { imageLimit } from '../../kol/jpeg';
import { reviewPack, showCover } from '../../kol/post_pack';
import { sendFeedback } from '../../kol/content_exchange';
import { verifyBoost } from '../../kol/boost';
import { runScriptPrecheck } from '../../kol/precheck';
import { KolError, getCollab, publish, requestPublishCheck, setAdCode, submitVersion } from '../../kol/service';
import { audit } from '../../lib/db';
import { previewHeaders } from '../bigupload';
import { boostWord } from '../kol_boost';
import { back, canView, loadForOp, type KolRouter } from './context';
import { seesPrecheck } from './scoring';

export function registerContent(kol: KolRouter) {
  kol.post('/c/:id/precheck/:vid', async (c) => {
    const u = c.get('user')!;
    const path = `/kol/c/${c.req.param('id')}#content`;
    const col = await getCollab(c.env, Number(c.req.param('id')));
    if (!col || !canView(u, col) || !seesPrecheck(u)) return back(c, path, '没有权限', true);
    const v = await c.env.DB.prepare(`SELECT id FROM kol_versions WHERE id = ? AND collab_id = ? AND kind = 'script'`).bind(Number(c.req.param('vid')), col.id).first<{ id: number }>();
    if (!v) return back(c, path, '找不到这一版脚本', true);
    await runScriptPrecheck(c.env, v.id, u.id);
    return back(c, path, 'AI 初审已更新');
  });

  kol.post('/c/:id/versions/:vid/feedback',async c=>{
    const path=`/kol/c/${Number(c.req.param('id'))}#content`;
    try{
      const {u,col}=await loadForOp(c);
      await sendFeedback(c.env,u,col,Number(c.req.param('vid')),await c.req.parseBody({all:true}));
      return back(c,path,'已处理');
    }catch(e){if(e instanceof KolError)return back(c,path,e.message,true);throw e;}
  });

  kol.post('/c/:id/version', async (c) => {
    const path = `/kol/c/${c.req.param('id')}`;
    try {
      const { u, col } = await loadForOp(c);
      const f = await c.req.parseBody();
      const kind = ['brief', 'script', 'draft'].includes(String(f.kind)) ? (String(f.kind) as 'brief' | 'script' | 'draft') : null;
      if (!kind) throw new KolError('类型不对');
      const link = String(f.link ?? '').trim();
      if (link && !/^https?:\/\//i.test(link)) throw new KolError('链接要以 http 开头');
      let fileKey: string | null = null;
      const file = f.file as File;
      if (file instanceof File && file.size) {
        if (file.size > 100 * 1024 * 1024) throw new KolError('文件不能超过 100MB，视频请用链接');
        const safe = file.name.replace(/[^\w.\-]+/g, '_').slice(-80);
        fileKey = `kol/${col.id}/${kind}-${crypto.randomUUID()}-${safe}`;
        await c.env.RAW.put(fileKey, file.stream(), { httpMetadata: { contentType: file.type || 'application/octet-stream' } });
      }
      const r = await submitVersion(c.env, u, col, kind, {
        via:f.via,sent_at:f.sent_at,confirm:f.confirm,resolution:f.resolution,brief_id:f.brief_id,script_id:f.script_id,
        delivery_seq:Number(f.delivery_seq)||null, previous_id:f.previous_id==null?undefined:Number(f.previous_id), body: String(f.body ?? '').trim() || null, link: link || null, file_key: fileKey });
      // 脚本提交后后台跑 AI 初审（KOL-13），结果给审批人参考
      if (kind === 'script') c.executionCtx.waitUntil(runScriptPrecheck(c.env, r.id, u.id).catch(() => null));
      await audit(c.env, { actor_type: 'user', actor_id: u.id, action: `kol.version.${kind}`, target: String(col.id), shop_id: col.shop_id, after: { version: r.version } });
      return back(c, path, `已提交第 ${r.version} 版`);
    } catch (e) {
      return back(c, path, (e as Error).message, true);
    }
  });

  kol.get('/c/:id/vfile/:vid', async (c) => {
    const u = c.get('user')!;
    const col = await getCollab(c.env, Number(c.req.param('id'))).catch(() => null);
    if (!col || !canView(u, col)) return c.text('forbidden', 403);
    const v = await c.env.DB.prepare('SELECT file_key FROM kol_versions WHERE id = ? AND collab_id = ?').bind(Number(c.req.param('vid')), col.id).first<{ file_key: string | null }>();
    if (!v?.file_key) return c.notFound();
    const obj = await c.env.RAW.get(v.file_key);
    if (!obj) return c.notFound();
    return new Response(obj.body, {
      headers: { ...previewHeaders(obj.httpMetadata?.contentType, v.file_key.split('/').pop() ?? 'file'), 'cache-control': 'private, no-store' },
    });
  });

  kol.get('/c/:id/cover/:key',async c=>{
    try{return await showCover(c.env,c.get('user')!,Number(c.req.param('id')),c.req.param('key'));}
    catch(e){if(e instanceof KolError)return c.notFound();throw e;}
  });
  kol.post('/c/:id/artwork/:slot',bodyLimit({maxSize:imageLimit+32768}),async c=>{
    const id=Number(c.req.param('id')),slot=Number(c.req.param('slot'));
    const url=`/kol/c/${id}#art-${slot}`;
    try{
      if(!Number.isSafeInteger(id)||id<1||!Number.isSafeInteger(slot)||slot<1)return c.notFound();
      const fields=await c.req.parseBody({all:true}).catch(()=>null);
      if(!fields)return c.notFound();
      await reviewPack(c.env,c.get('user')!,await getCollab(c.env,id),slot,fields);
      return back(c,url,'已处理');
    }catch(e){if(e instanceof KolError)return back(c,url,e.message,true);throw e;}
  });

  kol.post('/c/:id/publish', async (c) => {
    const path = `/kol/c/${c.req.param('id')}`;
    try {
      const { u, col } = await loadForOp(c);
      const f = await c.req.parseBody();
      await publish(c.env, u, col, {
        post_revision:String(f.post_revision??''),matches_post:f.matches_post==='1',
        claim:String(f.claim??''),published_at:String(f.published_at??''),authorization_ref:String(f.authorization_ref??''),
        product_id:String(f.product_id??''),draft_id:Number(f.draft_id)||undefined,script_id:Number(f.script_id)||undefined,
        revision:String(f.delivery_revision??''), deliverable_id: Number(f.deliverable_id) || null, url: String(f.url ?? ''), ad_code: String(f.ad_code ?? ''), matches_draft: f.matches_draft === '1', product_ok: f.product_ok === '1' });
      const live = col.kind === 'live';
      return back(c, path, live ? '已登记发布，等审核人核对' : '已登记发布，等审核人核对；曲线追踪已开始');
    } catch (e) {
      return back(c, path, (e as Error).message, true);
    }
  });

  kol.post('/c/:id/request-check', async (c) => {
    const path = `/kol/c/${c.req.param('id')}`;
    try {
      const { u, col } = await loadForOp(c);
      await requestPublishCheck(c.env, u, col);
      return back(c, path, '已提交发布核对');
    } catch (e) {
      return back(c, path, (e as Error).message, true);
    }
  });

  kol.post('/c/:id/purpose', async (c) => {
    const path = `/kol/c/${c.req.param('id')}#recover`;
    try {
      const { u, col } = await loadForOp(c);
      const f = await c.req.parseBody();
      const v = f.purpose === 'seeding' || f.purpose === 'sales' ? f.purpose : null;
      await c.env.DB.prepare('UPDATE kol_collabs SET purpose = ?, updated_at = ? WHERE id = ?').bind(v, Math.floor(Date.now() / 1000), col.id).run();
      await audit(c.env, { actor_type: 'user', actor_id: u.id, action: 'kol.purpose', target: String(col.id), shop_id: col.shop_id, after: { purpose: v } });
      return back(c, path, '已保存');
    } catch (e) {
      return back(c, path, (e as Error).message, true);
    }
  });

  kol.post('/c/:id/boost-check',async c=>{
    const path=`/kol/c/${c.req.param('id')}#codes`;
    try{
      const {u,col}=await loadForOp(c);
      const f=await c.req.parseBody();
      await verifyBoost(c.env,u,col,Number(f.deliverable_id),{until:String(f.until??''),scope:String(f.scope??''),
        stamp:String(f.stamp??''),confirmed:f.confirm==='1'});
      return back(c,path,boostWord(c.get('lang'),'active'));
    }catch(e){return back(c,path,(e as Error).message,true)}
  });

  kol.post('/c/:id/adcode', async (c) => {
    const path = `/kol/c/${c.req.param('id')}#recover`;
    try {
      const { u, col } = await loadForOp(c);
      const f = await c.req.parseBody();
      await setAdCode(c.env, u, col, String(f.ad_code ?? ''), Number(f.deliverable_id) || null, String(f.stamp??''));
      return back(c, path, '已保存广告码');
    } catch (e) {
      return back(c, path, (e as Error).message, true);
    }
  });
}
