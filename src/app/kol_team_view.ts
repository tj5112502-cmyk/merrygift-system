import type {Env,SessionUser} from '../env';
import {accessRoom} from '../kol/team_access';
import type {Lang} from './i18n';
import {esc} from './layout';
import {keyOf,type Topic} from '../kol/team_access';

const words={
  name:['业务沟通','Team chat','Obrolan tim'],
  discuss:['讨论这笔业务','Discuss this item','Bahas bersama'],
  list:['会话','Chats','Obrolan'],
  start:['发起沟通','New chat','Obrolan baru'],
  current:['当前单据','Current item','Dokumen ini'],
  close:['关闭','Close','Tutup'],
  back:['返回','Back','Kembali'],
  refresh:['刷新','Refresh','Muat ulang'],
  unread:['未读','Unread','Belum dibaca'],
  empty:['还没有消息','No messages yet','Belum ada pesan'],
  team:['店内沟通','Shop team','Tim toko'],
  bd:['BD、主管、品牌和管理员可见','Visible to the BD, supervisors, brand and admins','Terlihat oleh BD, supervisor, merek, dan admin'],
  restricted:['仅相关 BD、主管及管理员可见','Visible to the assigned BD, supervisors and admins','Terlihat oleh BD terkait, supervisor, dan admin'],
  privacy:['仅限内部沟通。请勿上传买家个人信息、密钥或凭证。','Internal only. Omit buyer data, secrets and credentials.','Hanya untuk internal. Hindari data pembeli, rahasia, dan kredensial.'],
  deal:['合作','Deal','Kerja sama'],
  sample:['寄样','Sample','Sampel'],
  creator:['达人','Creator','Kreator'],
  lead:['达人跟进','Follow-up','Tindak lanjut'],
  bdName:['店内沟通','Shop team','Tim toko'],
  send:['发送','Send','Kirim'],
  photo:['图片','Image','Gambar'],
  text:['输入消息','Write a message','Tulis pesan'],
  reply:['回复','Reply','Balas'],
  remove:['移除','Remove','Hapus'],
  older:['更早消息','Older messages','Pesan sebelumnya'],
  more:['下一页','Next','Berikutnya'],
  read:['已读','Read','Dibaca'],
  loading:['正在加载…','Loading…','Memuat…'],
  sending:['正在发送…','Sending…','Mengirim…'],
  unavailable:['单据已变化或无权访问，请刷新。','Item unavailable or access changed. Refresh the page.','Dokumen atau akses berubah. Muat ulang halaman.'],
  retry:['操作未确认，请重新尝试。','Could not confirm. Please try again.','Belum terkonfirmasi. Coba lagi.'],
  badImage:['请选择不超过 12 MB 的 JPG、PNG 或 WebP 图片。','Choose a JPG, PNG or WebP up to 12 MB.','Pilih JPG, PNG, atau WebP maksimal 12 MB.'],
  viewer:['查看大图','View image','Lihat gambar'],
  failed:['图片加载失败','Image unavailable','Gambar tidak tersedia'],
  open:['查看单据','Open item','Buka dokumen'],
  contacts:['选择店铺和 BD','Choose shop and BD','Pilih toko dan BD'],
  me:['我','You','Saya'],
} as const;
const copy=(L:Lang)=>Object.fromEntries(Object.entries(words).map(([k,v])=>[k,v[L==='en'?1:L==='id'?2:0]]));
const icon=`<svg aria-hidden="true" width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linejoin="round" stroke-width="1.7">
  <path d="M21 11.1c0 4.6-4 8-9 8-1.4 0-2.6-.2-3.7-.6L3 21l1.4-5.4A7.4 7.4 0 0 1 3 11c0-4.4 4-8 9-8s9 3.6 9 8Z"/>
  <path d="M7 10.9h1.8m2.3 0h1.8m2.3 0H17"/></svg>`;
export const teamButton=(L:Lang)=>`<button id="team-open" type="button" aria-haspopup="dialog" aria-controls="team-dialog"
  aria-label="${copy(L).name}" title="${copy(L).name}">${icon}<span hidden></span></button>`;
export const topicButton=(L:Lang,t:Topic)=>`<button type="button" class="team-link ghost" data-team-key="${esc(keyOf(t))}"
  aria-haspopup="dialog" aria-controls="team-dialog">${icon}${copy(L).discuss}</button>`;
export async function availableTopic(env:Env,u:SessionUser,L:Lang,t:Topic){
  const room=await accessRoom(env,u,keyOf(t)).catch(()=>null);
  return room?topicButton(L,t):'';
}
export const teamDialog=(L:Lang)=>`<dialog id="team-dialog" aria-label="${copy(L).name}" data-words="${esc(JSON.stringify(copy(L)))}"></dialog>
  <script defer src="/kol/team/ui.js?v=1"></script>`;

export const teamStyle=`
#team-open,button.team-link{box-shadow:none;display:inline-flex;align-items:center;justify-content:center;gap:6px;color:var(--accent-link);min-height:44px;font-weight:500;position:relative}
#team-open{flex:none;min-width:44px;padding:0;background:none;border:0;color:var(--text-2)}
#team-open:hover{background:var(--track)}
#team-open span{position:absolute;top:0;right:-3px;font-size:11px;line-height:17px;border-radius:var(--r-pill);padding-inline:4px;min-width:17px;background:var(--bad);color:var(--surface);font-weight:700}
#team-dialog [hidden],#team-open [hidden]{display:none!important}
#team-dialog{background:var(--surface);color:var(--text);width:min(438px,96vw);height:min(700px,88dvh);max-width:100%;max-height:100dvh;margin:auto 18px 22px auto;padding:0;border:1px solid var(--hairline);box-shadow:var(--sh-panel);border-radius:var(--r-card);overflow:hidden;font-size:14px}
#team-dialog[open]{display:flex;flex-direction:column}
#team-dialog::backdrop{background:var(--veil)}
#team-dialog :is(button,a,textarea,summary):focus-visible,#team-open:focus-visible{outline:3px solid var(--accent-link);outline-offset:-3px}
#team-dialog :is(button,a,summary){display:inline-flex;gap:6px;min-height:44px;align-items:center;justify-content:center;cursor:pointer;color:var(--accent-link);max-width:100%;font-size:14px;min-width:44px}
#team-dialog button{background:none;padding:6px 9px;box-shadow:none;border:0}
#team-dialog button:not(:disabled):hover{background:var(--track)}
#team-dialog :is(button,span,small,p,b,div){white-space:normal;overflow-wrap:anywhere;min-width:0}
#team-dialog button:disabled{opacity:.55;cursor:default}
#team-dialog .tc-bar,#team-dialog .tc-ops{display:flex;align-items:center;justify-content:space-between;gap:6px;flex:none;padding:5px 9px}
#team-dialog .tc-bar{border-bottom:1px solid var(--hairline)}
#team-dialog .tc-bar b{font-size:16px;flex:auto;line-height:1.35}
#team-dialog .tc-stream{overflow:auto;overscroll-behavior:contain;scrollbar-gutter:stable;flex:1;min-height:0;padding:8px 14px}
#team-dialog .tc-row{display:flex;width:100%;gap:8px;align-items:center;justify-content:space-between;border-bottom:1px solid var(--hairline);border-radius:0;text-align:left;padding:10px 0;color:var(--text)}
#team-dialog .tc-row span{flex:1}
#team-dialog .tc-row em{font-style:normal;color:var(--accent-link);background:var(--sel);border-radius:var(--r-pill);padding:2px 8px}
#team-dialog small,#team-dialog .tc-label{display:block;color:var(--text-2);font-size:13px;line-height:1.5}
#team-dialog .tc-intro{padding:4px 0 8px}
#team-dialog .tc-line{text-align:left;display:flex;flex-direction:column;align-items:flex-start;padding:6px 0}
#team-dialog .tc-line.mine{align-items:flex-end}
#team-dialog .tc-bubble{max-width:92%;background:var(--track);padding:9px 13px;border-radius:var(--r-card);color:var(--text);line-height:1.55;overflow-wrap:anywhere}
#team-dialog .mine .tc-bubble{background:var(--sel)}
#team-dialog .tc-bubble p{white-space:pre-wrap;margin:0;font-size:15px}
#team-dialog .tc-quote{border-inline-start:3px solid var(--accent-link);padding-inline-start:8px;margin:3px 0 6px}
#team-dialog .tc-image{display:block;padding:0;min-height:44px}
#team-dialog .tc-image img{display:block;width:auto;max-width:100%;max-height:210px;border-radius:var(--r-thumb);object-fit:contain}
#team-dialog .tc-meta{display:flex;align-items:start;justify-content:flex-end;flex-wrap:wrap;gap:5px}
#team-dialog .tc-meta :is(button,summary){font-size:13px;padding:0 3px}
#team-dialog .tc-meta summary{color:var(--text-2)}
#team-dialog .tc-compose{border-top:1px solid var(--hairline);padding:6px 12px max(6px,env(safe-area-inset-bottom));flex:none;overflow:auto;max-height:46%}
#team-dialog textarea{width:100%;max-width:100%;min-height:48px;resize:vertical;font:inherit;font-size:16px;line-height:1.4}
#team-dialog .tc-ops{padding:2px 0}
#team-dialog [data-send]{background:var(--accent-link);color:var(--surface);font-weight:600;min-width:70px}
#team-dialog [data-send]:hover:not(:disabled){background:var(--accent-link);filter:brightness(.95)}
#team-dialog .tc-preview{display:flex;align-items:center;justify-content:space-between;gap:4px}
#team-dialog .tc-preview img{max-height:68px;max-width:100px;border-radius:var(--r-thumb)}
#team-dialog .tc-note{margin:0;padding:6px 16px;line-height:1.4;color:var(--bad)}
#team-dialog .tc-full{position:absolute;inset:0;background:var(--surface);display:flex;align-items:center;justify-content:center;z-index:1}
#team-dialog .tc-full img{max-height:100%;max-width:100%;object-fit:contain}
#team-dialog .tc-full button{position:absolute;right:8px;top:8px;background:var(--surface)}
@media(max-width:560px){
  #team-dialog{margin:auto 0 0;width:100%;height:92dvh;border-radius:var(--r-card) var(--r-card) 0 0}
  body.workspace .workspace-bar:has(#team-open){gap:2px}
}
@media(max-height:450px){#team-dialog{height:100dvh;margin:0 0 0 auto}}
@media print{#team-open,.team-link,#team-dialog{display:none!important}}
`;
