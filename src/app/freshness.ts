import type {Env,SessionUser} from '../env';
import {canSeeKol} from '../kol/rules';
import {canReadInbox,unreadSync} from '../kol/inbox_sync';
import {sampleKey} from '../kol/sample_status';
import {inShopScope} from '../lib/db';
import {canSeeBiz,canSeeTickets,seesOwn} from './section_access';
import type {Lang} from './i18n';
import {ts} from './layout';

const words={
  orders:['订单','Orders','Pesanan'],
  products:['商品','Products','Produk'],
  product_perf:['商品流量','Product traffic','Trafik produk'],
  affiliate_orders:['联盟订单','Affiliate orders','Pesanan afiliasi'],
  own:['自营内容','Own content','Konten sendiri'],
  active:['进行中的申样','Active samples','Sampel aktif'],
  full:['全部申样','All samples','Semua sampel'],
  inbox:['未读会话','Unread conversations','Percakapan belum dibaca'],
  returns:['退货','Returns','Retur'],
  success:['最近同步成功','Last successful sync','Sinkron berhasil terakhir'],
  missing:['暂无完整同步记录','No complete sync on record','Belum ada catatan sinkron lengkap'],
  none:['该范围没有可用店铺','No active shop in scope','Tidak ada toko aktif dalam cakupan ini'],
  error:['最近同步失败','Latest sync failed','Sinkron terakhir gagal'],
  partial:['最近一次只同步了部分数据','Last sync was partial','Sinkron terakhir hanya sebagian'],
  running:['同步中','Syncing','Sedang sinkron'],
} as const;
type Resource='orders'|'products'|'product_perf'|'affiliate_orders'|'own'|'active'|'full'|'inbox'|'returns';
type Snapshot={state:string;ok:number|null;at?:number};

// 资源由固定映射决定。角色、店铺权限以当前请求的会话为准，不读取其他设置或错误正文。
function sources(u:SessionUser,area:string):Resource[]{
  switch(area){
    case 'orders':return ['orders'];
    case 'catalog':return ['products'];
    case 'traffic':return canSeeBiz(u)?['product_perf','products']:[];
    case 'tickets':return canSeeTickets(u)?['orders','returns']:[];
    case 'own':return seesOwn(u)?['own']:[];
    case 'video':return seesOwn(u)?canSeeKol(u)?['own','affiliate_orders']:['own']:[];
    case 'affiliate':return canSeeKol(u)?['affiliate_orders']:[];
    case 'sample':return canReadInbox(u)?['active','full']:[];
    case 'desk':return canReadInbox(u)?['active','inbox']:[];
    case 'inbox':return canReadInbox(u)?['inbox']:[];
    default:return [];
  }
}
export async function freshness(env:Env,u:SessionUser,L:Lang,area:string,shop?:string){
  const tr=(k:keyof typeof words)=>words[k][L==='en'?1:L==='id'?2:0];
  const input=sources(u,area);
  if(!input.length)return null;
  const rows=(await env.DB.prepare("SELECT id,name FROM shops WHERE status='active' ORDER BY id").all<{id:number;name:string}>())
    .results.filter(s=>inShopScope(u.shop_scope,s.id)&&(!shop||shop==='0'||String(s.id)===shop));
  if(!rows.length)return [tr('none')];
  async function last(id:number,r:Resource):Promise<Snapshot|null>{
    if(r==='active'||r==='full'){
      const value=await env.DB.prepare('SELECT value FROM settings WHERE key=? AND encrypted=0').bind(sampleKey(id,r)).first<string>('value');
      return value?JSON.parse(value) as Snapshot:null;
    }
    if(r==='inbox'){
      const s=await unreadSync(env,id);
      return s?{state:s.state,ok:s.state==='ok'?s.at:null}:null;
    }
    return env.DB.prepare(`SELECT (SELECT status FROM sync_runs WHERE shop_id=? AND resource=? ORDER BY id DESC LIMIT 1) state,
      (SELECT finished_at FROM sync_runs WHERE shop_id=? AND resource=? AND status='ok' ORDER BY id DESC LIMIT 1) ok`)
      .bind(id,r,id,r).first<Snapshot>();
  }
  const render=async(s:{id:number;name:string},r:Resource)=>{
    const a=await last(s.id,r);
    const note=a?.state==='error'||a?.state==='partial'||a?.state==='running'?tr(a.state):'';
    return [s.name,tr(r),a?.ok?tr('success')+' '+ts(a.ok):tr('missing'),note].filter(Boolean).join(' · ');
  };
  return Promise.all(rows.flatMap(s=>input.map(r=>render(s,r))));
}
