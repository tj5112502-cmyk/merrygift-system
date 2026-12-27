import type { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import type { Env, SessionUser } from '../env';
import { activeShops } from '../hub/sync';
import { inShopScope } from '../lib/db';
import {
  AnalysisError, createAnalysisBatch, listAnalysisSources, listAnalysisJobs, getAnalysisJob,
  retryAnalysisJob, cancelAnalysisJob, searchAnalysisSegments, reviewAnalysisSegment,
  claimAnalysisJob, heartbeatAnalysisJob, classifyAnalysisTask, completeAnalysisJob, failAnalysisJob,
} from '../media/analysis';
import type { Lang } from './i18n';
import { esc, pager, subnav, ts } from './layout';
import { assetsNav } from './video_nav';

const A = {
  title: ['达人素材拆解', 'Creator footage analysis', 'Analisis materi kreator'],
  intro: ['批量拆解原片，按用途找画面和声音。确认片段后保留在素材库，同期音画可加入镜头库，继续沿用原有授权。', 'Analyze footage in batches and find video or audio by use. Confirmed segments stay in this library; synchronized video and audio can join the clip library with their source rights retained.', 'Analisis video secara batch dan cari gambar atau suara sesuai kebutuhan. Klip yang dikonfirmasi tersimpan di sini; gambar dan suara sinkron dapat masuk ke pustaka klip dengan izin sumbernya.'],
  library: ['分类检索', 'Find segments', 'Cari klip'], sources: ['选择原片', 'Select footage', 'Pilih video asli'], jobs: ['处理进度', 'Processing', 'Proses'],
  shop: ['店铺', 'Shop', 'Toko'], all: ['全部', 'All', 'Semua'], search: ['搜索', 'Search', 'Cari'],
  searchHint: ['中文、印尼语原句或用途…', 'Chinese, Indonesian transcript or use…', 'Teks Mandarin, Indonesia, atau kegunaan…'],
  sourceHint: ['文件名或达人账号…', 'File name or creator…', 'Nama berkas atau kreator…'],
  creator: ['达人', 'Creator', 'Kreator'], purpose: ['用途', 'Use', 'Kegunaan'], kind: ['音画形式', 'Media', 'Media'], review: ['复核状态', 'Review', 'Pemeriksaan'],
  hook: ['Hook 开头', 'Opening hook', 'Hook pembuka'], selling_point: ['卖点介绍', 'Selling points', 'Keunggulan'], scent: ['香型介绍', 'Scent description', 'Deskripsi aroma'], highlight: ['高光画面', 'Visual highlight', 'Momen visual'], occasion: ['使用场景', 'Use occasion', 'Situasi pemakaian'], sound: ['原声音频', 'Source audio', 'Audio asli'], cta: ['结尾引导', 'Closing CTA', 'Ajakan beli'],
  video: ['画面', 'Video', 'Gambar'], audio: ['声音', 'Audio', 'Suara'], av: ['同期音画', 'Video and source audio', 'Gambar dan suara asli'],
  proposed: ['待确认', 'To review', 'Perlu diperiksa'], needs_review: ['待确认', 'To review', 'Perlu diperiksa'], confirmed: ['已入素材库', 'In footage library', 'Di pustaka materi'], linked: ['已关联同期镜头', 'Linked synchronized clip', 'Klip sinkron tertaut'], rejected: ['已排除', 'Excluded', 'Dikecualikan'],
  queued: ['等待处理', 'Queued', 'Menunggu'], running: ['处理中', 'Processing', 'Diproses'], succeeded: ['分析完成', 'Analyzed', 'Selesai dianalisis'], failed: ['处理失败', 'Failed', 'Gagal'], cancelled: ['已取消', 'Cancelled', 'Dibatalkan'],
  source: ['原片', 'Source footage', 'Video asli'], file: ['文件', 'File', 'Berkas'], duration: ['时长', 'Duration', 'Durasi'], size: ['文件大小', 'File size', 'Ukuran'], state: ['状态', 'Status', 'Status'], created: ['创建时间', 'Created', 'Dibuat'], actions: ['操作', 'Actions', 'Tindakan'],
  selectPage: ['选择本页', 'Select this page', 'Pilih halaman ini'], clear: ['清空选择', 'Clear selection', 'Hapus pilihan'], selected: ['已选 {n} 条', '{n} selected', '{n} dipilih'],
  queue: ['开始批量拆解', 'Start batch analysis', 'Mulai analisis batch'], queuedOk: ['已加入处理队列。可在处理进度查看结果。', 'Added to the queue. Check Processing for results.', 'Ditambahkan ke antrean. Lihat hasil di Proses.'],
  selectionHint: ['可跨页选择，单批最多 100 条。未接通处理机时任务会保持等待，不会显示为完成。', 'Select across pages, up to 100 per batch. Jobs remain queued until a processor is connected.', 'Pilih lintas halaman, maksimal 100 per batch. Tugas menunggu sampai mesin pemroses terhubung.'],
  fallbackHint: ['未启用脚本时，仅提交本页已勾选的原片。', 'Without JavaScript, only checked footage on this page is submitted.', 'Tanpa JavaScript, hanya video yang dicentang di halaman ini yang dikirim.'],
  chooseSome: ['请先选择 1–100 条原片。', 'Select 1–100 footage files first.', 'Pilih 1–100 video terlebih dahulu.'],
  noSources: ['没有符合条件的原片。先上传原片，或调整店铺与搜索条件。', 'No matching footage. Upload footage or adjust the shop and search filters.', 'Tidak ada video yang cocok. Unggah video atau ubah toko dan filter.'],
  noJobs: ['还没有符合条件的处理任务。选择原片后即可批量拆解。', 'No matching jobs yet. Select footage to start a batch.', 'Belum ada tugas yang cocok. Pilih video untuk memulai batch.'],
  noSegments: ['没有符合条件的片段。检查处理进度，或调整用途与复核筛选。', 'No matching segments. Check processing or adjust use and review filters.', 'Tidak ada klip yang cocok. Periksa proses atau ubah filter kegunaan dan pemeriksaan.'],
  openSources: ['打开原片库', 'Open footage library', 'Buka pustaka video'], openClip: ['打开镜头', 'Open clip', 'Buka klip'], sourceContext: ['回看完整原片', 'View full source', 'Lihat video lengkap'],
  original: ['口播原句', 'Original speech', 'Ucapan asli'], translation: ['中文翻译', 'Chinese translation', 'Terjemahan Mandarin'], description: ['画面与用途说明', 'Description', 'Deskripsi'],
  confirm: ['确认入库', 'Confirm segment', 'Konfirmasi klip'], reject: ['排除此片段', 'Exclude segment', 'Kecualikan klip'], reviewed: ['已保存复核结果。', 'Review saved.', 'Hasil pemeriksaan disimpan.'],
  reviewHint: ['请结合原片核对完整句意、香型和切点。确认片段不会新增使用授权。', 'Check the full meaning, scent and cut points against the source. Confirming a segment does not grant usage rights.', 'Periksa makna lengkap, varian, dan titik potong pada sumber. Konfirmasi klip tidak menambah izin penggunaan.'],
  retry: ['重试失败任务', 'Retry failed job', 'Ulangi tugas gagal'], cancel: ['取消任务', 'Cancel job', 'Batalkan tugas'], updated: ['任务已更新。', 'Job updated.', 'Tugas diperbarui.'],
  waiting: ['等待处理机领取。刷新页面只更新状态，不会启动另一批任务。', 'Waiting for a processor. Refreshing only updates status and does not create another batch.', 'Menunggu mesin pemroses. Memuat ulang hanya memperbarui status, tanpa membuat batch baru.'],
  batch: ['批次', 'Batch', 'Batch'], refresh: ['刷新进度', 'Refresh status', 'Muat ulang status'], matches: ['共 {n} 条', '{n} results', '{n} hasil'],
  capacity: ['容量规划', 'Storage estimate', 'Perkiraan kapasitas'],
  capacityNote: ['估算每条 60 秒、原片 8–20 Mbps，100 条连同预览、压缩音轨和 30% 余量约 9–21 GB。建议首期 100 GB 预算预警，不含独立备份和后续成片。这是规划估算，不代表当前实际占用。', 'For 100 files of 60 seconds at 8–20 Mbps, allow about 9–21 GB including previews, compressed audio and 30% headroom. A 100 GB initial budget alert is suggested, excluding independent backups and final cuts. This is an estimate, not measured usage.', 'Untuk 100 video berdurasi 60 detik pada 8–20 Mbps, perkiraan 9–21 GB mencakup pratinjau, audio terkompresi, dan cadangan 30%. Saran awal peringatan anggaran 100 GB, di luar backup terpisah dan video final. Ini perkiraan, bukan pemakaian aktual.'],
  forbidden: ['没有权限查看或处理这些素材。', 'You do not have access to this footage.', 'Anda tidak memiliki akses ke materi ini.'],
  notFound: ['任务或素材不存在，或当前账号无权访问。', 'Job or footage not found or not accessible.', 'Tugas atau materi tidak ditemukan atau tidak dapat diakses.'],
  conflict: ['内容已更新，请刷新后再操作。', 'This item changed. Refresh before trying again.', 'Data telah berubah. Muat ulang sebelum mencoba lagi.'],
  failure: ['操作未完成，请检查处理进度后重试。', 'The action did not complete. Check the job status before retrying.', 'Tindakan belum selesai. Periksa status sebelum mencoba lagi.'],
  invalid: ['提交内容不完整或格式不正确。', 'The submitted data is incomplete or invalid.', 'Data yang dikirim tidak lengkap atau tidak valid.'],
  model: ['分类服务尚未配置或暂不可用。请管理员检查 AI 路由后重试。', 'Classification is not configured or is unavailable. Ask an admin to check the AI route.', 'Layanan klasifikasi belum diatur atau tidak tersedia. Minta admin memeriksa rute AI.'],
  tooLarge: ['提交内容过大，请减少本次上传内容。', 'The payload is too large.', 'Data yang dikirim terlalu besar.'],
  asrMissing: ['处理机缺少语音转写组件。请管理员完成安装后重试。', 'The processor needs speech transcription installed. Ask an admin to set it up before retrying.', 'Mesin pemroses belum memiliki transkripsi suara. Minta admin memasangnya sebelum mencoba lagi.'],
  transcriptTooLong: ['原片过长或转写内容过多。请将原片拆短后重试。', 'The source or transcript is too long. Split the footage into shorter files before retrying.', 'Video atau transkripsinya terlalu panjang. Bagi video menjadi berkas yang lebih pendek sebelum mencoba lagi.'],
  sourceTooLarge: ['原片超过处理机的单文件限制。请调整限制或上传较小的原片后重试。', 'The footage exceeds the processor file limit. Adjust the limit or upload a smaller source before retrying.', 'Video melebihi batas ukuran mesin pemroses. Ubah batas atau unggah sumber yang lebih kecil sebelum mencoba lagi.'],
  mediaFailed: ['无法读取或处理原片。请检查文件能否正常播放后重试。', 'The source could not be processed. Check that the file plays correctly before retrying.', 'Sumber tidak dapat diproses. Pastikan berkas dapat diputar sebelum mencoba lagi.'],
  processorDisconnected: ['处理连接已中断。请检查处理机连接和登录状态后重试。', 'The processor connection was interrupted. Check its connection and sign-in before retrying.', 'Koneksi pemroses terputus. Periksa koneksi dan status login sebelum mencoba lagi.'],
  resultInvalid: ['分析结果未通过校验，尚未作为可用素材入库。请检查分类配置后重试。', 'The analysis did not pass validation and was not added as usable footage. Check the classification settings before retrying.', 'Hasil analisis tidak lolos validasi dan belum masuk sebagai materi siap pakai. Periksa pengaturan klasifikasi sebelum mencoba lagi.'],
  sourceProtected: ['这份原片已有拆解任务或素材片段，需要保留用于播放和追溯，暂不能删除。', 'This source has analysis jobs or segments and must be retained for playback and traceability. It cannot be deleted.', 'Sumber ini memiliki tugas analisis atau klip dan harus disimpan untuk pemutaran dan penelusuran. Sumber tidak dapat dihapus.'],
  snapshot: ['这里保留分析时的原句与切点，后续镜头编辑不会同步修改此记录。', 'This is the speech and range recorded during analysis. Later clip edits do not change this snapshot.', 'Ucapan dan rentang ini dicatat saat analisis. Edit klip berikutnya tidak mengubah catatan ini.'],
  linkedDeleted: ['关联镜头已删除；这里只保留分析记录和原片预览。', 'The linked clip was deleted. This analysis record and source preview remain available.', 'Klip tertaut telah dihapus. Catatan analisis dan pratinjau sumber tetap tersedia.'],
  audioRange: ['声音区间', 'Audio range', 'Rentang audio'], videoRange: ['画面区间', 'Video range', 'Rentang gambar'],
  separatePreview: ['音画区间不同，请分别预览。画面预览已静音。', 'Video and audio ranges differ. Preview them separately; the video is muted.', 'Rentang gambar dan audio berbeda. Pratinjau terpisah; video dibisukan.'],
  perPage: ['每页 30 条', '30 per page', '30 per halaman'],
} as const;
type TextKey = keyof typeof A;
export const analysisText = (L: Lang, key: TextKey, values: Record<string, string | number> = {}) =>
  (A[key][L === 'en' ? 1 : L === 'id' ? 2 : 0] as string).replace(/\{(\w+)\}/g, (_, key) => String(values[key] ?? ''));
const word = (L: Lang, key: string) => key in A ? analysisText(L, key as TextKey) : key;
const purposes = ['hook', 'selling_point', 'scent', 'highlight', 'occasion', 'sound', 'cta'];
const kinds = ['video', 'audio', 'av'];
const reviews = ['proposed', 'confirmed', 'rejected'];
const states = ['queued', 'running', 'succeeded', 'failed', 'cancelled'];
function jobErrorText(L:Lang,code:string){
  code=code.toLowerCase();
  const key:TextKey=code==='asr_not_installed'?'asrMissing':code==='analysis_too_large'?'transcriptTooLong':code==='source_too_large'?'sourceTooLarge':
    /^(session_expired|lease_lost|completion_unconfirmed)$/.test(code)?'processorDisconnected':
    /^(media_|invalid_duration_or_media|invalid_media_response|empty_source)/.test(code)?'mediaFailed':
    /^(model_unavailable|http_50[234])$/.test(code)?'model':
    /^(invalid_|incomplete_sentence|missing_evidence|unsynced_av|api_rejected)/.test(code)?'resultInvalid':'failure';
  return analysisText(L,key);
}
type Query = Record<string, string | undefined>;
type Vars = { user: SessionUser | null; lang: Lang };
type Deps = { render: (c: any, active: 'assets' | 'cuts', title: string, body: string) => Response | Promise<Response>; canEdit: (u: SessionUser) => boolean };
const pageSize = 30;
const scopeShop = (q: Query) => /^[1-9]\d*$/.test(q.shop ?? '') ? Number(q.shop) : undefined;
const selectedPage = (q: Query) => Math.max(1, Math.floor(Number(q.pg)) || 1);
const option = (value: string | number, current: unknown, label: string) => `<option value="${esc(String(value))}"${String(current ?? '') === String(value) ? ' selected' : ''}>${esc(label)}</option>`;
function link(q: Query, changes: Query = {}) {
  const params = new URLSearchParams();
  const merged = { ...q, ...changes };
  for (const k of ['view', 'shop', 'q', 'person', 'purpose', 'kind', 'review', 'state', 'batch', 'pg']) if (merged[k]) params.set(k, String(merged[k]));
  return '/own/analysis' + (params.size ? '?' + params : '');
}
const hidden = (name: string, value: string | number | undefined) => value == null ? '' : `<input type="hidden" name="${esc(name)}" value="${esc(String(value))}">`;
const range = (start: number | null, end: number | null) => start == null || end == null ? '—' : `${(start / 1000).toFixed(2)}–${(end / 1000).toFixed(2)} s`;
const sourcePath = (r: { source: string; asset_id: number }) => `/own/assets/${r.source}/${r.asset_id}`;
const rowStyles = `<style>
.analysis-list>article+article{border-top:1px solid var(--hairline)}
.analysis-row{display:grid;grid-template-columns:minmax(180px,240px) minmax(0,1fr);gap:20px;padding:20px 0}
.analysis-row>div{min-width:0}.analysis-row video,.analysis-row audio{width:100%;max-height:240px;border-radius:var(--r-thumb);background:var(--track)}
.analysis-row p,.analysis-table td{overflow-wrap:anywhere}.analysis-table{overflow:auto}.analysis-table table{min-width:620px}
.analysis-row .page-tools{flex-wrap:wrap}.analysis-lines{white-space:pre-wrap}.analysis-selection{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
.analysis-selection label{display:flex;align-items:center;min-height:44px}.analysis-row button,.analysis-row a,.analysis-selection button{min-height:44px}
@media(max-width:680px){.analysis-row{grid-template-columns:1fr}.analysis-row video{max-height:280px}.analysis-row audio{max-width:100%}}
</style>`;

export function parseAnalysisSources(raw: unknown): Array<{ source: 'own' | 'kol'; assetId: number }> {
  if (!Array.isArray(raw) || !raw.length || raw.length > 100) throw new Error('invalid_sources');
  const unique = [...new Set(raw)];
  return unique.map(value => {
    if (typeof value !== 'string' || !/^(own|kol):[1-9]\d*$/.test(value)) throw new Error('invalid_sources');
    const [source, id] = value.split(':');
    const assetId = Number(id);
    if (!Number.isSafeInteger(assetId)) throw new Error('invalid_sources');
    return { source: source as 'own' | 'kol', assetId };
  });
}

export interface CandidateView {
  id: number; source: 'own' | 'kol'; asset_id: number; kind: string; purpose: string;
  video_start_ms: number | null; video_end_ms: number | null; audio_start_ms: number | null; audio_end_ms: number | null;
  quote: string | null; translation: string | null; description: string | null; tags_json: string;
  review_state: string; review_version: number; linked_clip: number | null; linked_clip_available: number;
  linked_clip_deleted_at: number | null; linked_clip_updated_at: number | null; updated_at: number; name: string; person: string | null;
}
export function candidateHtml(L: Lang, r: CandidateView, q: Query): string {
  const t = (key: TextKey) => analysisText(L, key);
  const linkedAvailable=!!r.linked_clip && r.linked_clip_available===1;
  const onlyAudio = r.kind === 'audio';
  const start = onlyAudio ? r.audio_start_ms : r.video_start_ms;
  const end = onlyAudio ? r.audio_end_ms : r.video_end_ms;
  const separateAudio = r.kind === 'av' && (r.audio_start_ms !== start || r.audio_end_ms !== end);
  const media = start != null && end != null ? `<${onlyAudio ? 'audio' : 'video'} controls preload="none" ${onlyAudio ? '' : `playsinline${r.kind === 'video' || separateAudio ? ' muted' : ''}`} data-analysis-start="${start / 1000}" data-analysis-end="${end / 1000}" aria-label="${esc(r.name)}" src="${sourcePath(r)}/file#t=${start / 1000},${end / 1000}"></${onlyAudio ? 'audio' : 'video'}>` : '';
  const audioPreview = separateAudio && r.audio_start_ms != null && r.audio_end_ms != null ? `<p class="muted">${esc(t('separatePreview'))}</p><audio controls preload="none" data-analysis-start="${r.audio_start_ms / 1000}" data-analysis-end="${r.audio_end_ms / 1000}" aria-label="${esc(t('audioRange'))}" src="${sourcePath(r)}/file#t=${r.audio_start_ms / 1000},${r.audio_end_ms / 1000}"></audio><p class="muted">${esc(t('audioRange'))} ${range(r.audio_start_ms,r.audio_end_ms)}</p>` : '';
  let tags: string[] = [];
  try { const parsed = JSON.parse(r.tags_json || '[]'); if (Array.isArray(parsed)) tags = parsed.filter(x => typeof x === 'string').slice(0,20); } catch {}
  return `<article class="analysis-row" id="segment-${r.id}"><div>${media}<p class="muted">${esc(t(onlyAudio ? 'audioRange' : 'videoRange'))} ${range(start, end)}</p>${audioPreview}</div>
    <div><h3>${esc(word(L, r.purpose))} <span class="pill">${esc(word(L, r.kind))}</span></h3><p><a href="${sourcePath(r)}">${esc(r.name)}</a>${r.person ? ` / ${esc(r.person)}` : ''}</p>
    ${r.quote ? `<p class="analysis-lines"><b>${esc(t('original'))}</b><br>${esc(r.quote)}</p>` : ''}
    ${r.translation ? `<p class="analysis-lines"><b>${esc(t('translation'))}</b><br>${esc(r.translation)}</p>` : ''}
    ${r.description ? `<p class="analysis-lines">${esc(r.description)}</p>` : ''}${tags.length ? `<p class="muted">${tags.map(esc).join(' / ')}</p>` : ''}
    <div class="page-tools"><span class="pill${r.review_state === 'confirmed' ? ' ok' : ''}">${esc(word(L, r.review_state==='confirmed'&&linkedAvailable?'linked':r.review_state))}</span><a href="${sourcePath(r)}">${esc(t('sourceContext'))}</a>${linkedAvailable ? `<a href="/own/clips/${r.linked_clip}">${esc(t('openClip'))}</a>` : ''}</div>
    ${r.linked_clip?`<p class="muted">${esc(t(linkedAvailable?'snapshot':'linkedDeleted'))}</p>`:''}
    ${r.review_state === 'proposed' || r.review_state === 'needs_review' ? `<form method="post" action="/own/analysis/segments/${r.id}/review" class="inline">${hidden('updatedAt',r.updated_at)}${hidden('version',r.review_version)}${['shop','q','purpose','kind','person','review','pg'].map(k=>hidden(k,q[k])).join('')}<button name="decision" value="confirmed">${esc(t('confirm'))}</button><button class="ghost" name="decision" value="rejected">${esc(t('reject'))}</button></form>` : ''}</div></article>`;
}

const playerScript = `<script>(function(){var players=document.querySelectorAll('[data-analysis-start]');players.forEach(function(p){var start=Number(p.dataset.analysisStart),end=Number(p.dataset.analysisEnd);p.addEventListener('loadedmetadata',function(){p.currentTime=start});p.addEventListener('play',function(){players.forEach(function(x){if(x!==p)x.pause()});if(p.currentTime<start||p.currentTime>=end)p.currentTime=start});p.addEventListener('timeupdate',function(){if(p.currentTime>=end){p.pause();p.currentTime=end}})})})();</script>`;
const selectScript = `<script>(function(){var f=document.getElementById('analysis-batch');if(!f)return;var key=f.dataset.selectionKey,boxes=Array.from(f.querySelectorAll('[name=ids]')),chosen=new Set();try{var saved=JSON.parse(sessionStorage.getItem(key)||'[]');if(Array.isArray(saved))saved.slice(0,100).forEach(function(x){if(/^(own|kol):[1-9]\\d*$/.test(x))chosen.add(x)})}catch(e){}boxes.forEach(function(x){x.checked=chosen.has(x.value)});var output=f.querySelector('[data-selected]'),serialized=f.querySelector('[name=source_refs]');function sync(){boxes.forEach(function(x){if(x.checked)chosen.add(x.value);else chosen.delete(x.value)});serialized.value=JSON.stringify(Array.from(chosen));output.textContent=f.dataset.selectedLabel.replace('{n}',chosen.size);try{sessionStorage.setItem(key,serialized.value)}catch(e){}}boxes.forEach(function(x){x.addEventListener('change',sync)});f.querySelector('[data-select-page]').addEventListener('click',function(){boxes.forEach(function(x){x.checked=true});sync()});f.querySelector('[data-clear]').addEventListener('click',function(){chosen.clear();boxes.forEach(function(x){x.checked=false});sync()});f.addEventListener('submit',function(e){sync();if(!chosen.size||chosen.size>100){e.preventDefault();output.textContent=f.dataset.invalid;output.focus()}});sync()})();</script>`;

function errorText(L: Lang, error: unknown) {
  if (error instanceof AnalysisError) {
    if (error.status === 403) return analysisText(L, 'forbidden');
    if (error.status === 404) return analysisText(L, 'notFound');
    if (error.status === 409) return analysisText(L, 'conflict');
    if (/ai|model|route|classif/.test(error.code)) return analysisText(L, 'model');
    if (error.status === 400 || error.status === 422) return analysisText(L, 'invalid');
  }
  return error instanceof Error && error.message === 'invalid_sources' ? analysisText(L, 'chooseSome') : analysisText(L, 'failure');
}

export function registerAnalysis(app: Hono<{ Bindings: Env; Variables: Vars }>, deps: Deps) {
  const back = (c: any, path: string, msg: string, error = false) => c.redirect(path + (path.includes('?') ? '&' : '?') + 'm=' + encodeURIComponent(msg) + (error ? '&err=1' : ''));
  app.use('/analysis/*', async (c, next) => {
    const u = c.get('user');
    if (!u || !deps.canEdit(u)) return c.req.path.includes('/analysis/api/') ? c.json({ok:false,error:u?'forbidden':'session_expired'},u?403:401) : c.text(analysisText(c.get('lang'),'forbidden'),403);
    await next();
  });
  app.use('/analysis/api/*', bodyLimit({maxSize:4*1024*1024,onError:c=>c.json({ok:false,error:'payload_too_large'},413)}));

  app.get('/analysis', async c => {
    const u = c.get('user'); const L = c.get('lang');
    if (!u || !deps.canEdit(u)) return c.text(analysisText(L,'forbidden'),403);
    const q: Query = c.req.query();
    const view = q.view === 'sources' || q.view === 'jobs' ? q.view : 'library';
    const shops = (await activeShops(c.env)).filter(s=>inShopScope(u.shop_scope,s.id));
    if (scopeShop(q) && !shops.some(s=>s.id===scopeShop(q))) return c.text(analysisText(L,'forbidden'),403);
    const t = (key:TextKey, v:Record<string,string|number>={})=>analysisText(L,key,v);
    const tabs = subnav(['library','sources','jobs'].map(v=>({href:link({view:v,shop:q.shop}),label:t(v as TextKey),on:view===v})),2);
    const filter = `<form method="get" action="/own/analysis" class="grid">${hidden('view',view)}<label>${t('shop')}<select name="shop">${option('',q.shop,t('all'))}${shops.map(s=>option(s.id,q.shop,s.name)).join('')}</select></label>${view!=='jobs'?`<label>${t('search')}<input name="q" autocomplete="off" value="${esc(q.q??'')}" maxlength="200" placeholder="${esc(t(view==='sources'?'sourceHint':'searchHint'))}"></label>`:''}${view==='library'?`<label>${t('purpose')}<select name="purpose">${option('',q.purpose,t('all'))}${purposes.map(p=>option(p,q.purpose,word(L,p))).join('')}</select></label><label>${t('kind')}<select name="kind">${option('',q.kind,t('all'))}${kinds.map(p=>option(p,q.kind,word(L,p))).join('')}</select></label><label>${t('review')}<select name="review">${option('',q.review,t('all'))}${reviews.map(p=>option(p,q.review,word(L,p))).join('')}</select></label><label>${t('creator')}<input name="person" autocomplete="off" spellcheck="false" maxlength="100" value="${esc(q.person??'')}"></label>`:view==='jobs'?`<label>${t('state')}<select name="state">${option('',q.state,t('all'))}${states.map(s=>option(s,q.state,word(L,s))).join('')}</select></label><label>${t('batch')}<input name="batch" autocomplete="off" maxlength="100" value="${esc(q.batch??'')}"></label>`:''}<div><button>${t('search')}</button></div></form>`;
    let body = '';
    const paginate = (total:number,page:number) => pager(L,total,{pg:page,per:pageSize,last:Math.max(1,Math.ceil(total/pageSize))},pg=>link({...q,view},{pg:String(pg)}));
    try {
      if (view==='sources') {
        const result = await listAnalysisSources(c.env,u,{shop:scopeShop(q),q:q.q,page:selectedPage(q)});
        body = `<p>${t('matches',{n:result.total})} <span class="muted">${t('perPage')}</span></p><p class="muted">${t('selectionHint')}</p>`;
        if(!result.rows.length)body+=`<p>${t('noSources')}</p><a href="/own/assets">${t('openSources')}</a>`;
        else body+=`<form method="post" action="/own/analysis/batches" id="analysis-batch" data-selection-key="mg-analysis-${u.id}-${scopeShop(q)??'all'}" data-selected-label="${esc(t('selected',{n:'{n}'}))}" data-invalid="${esc(t('chooseSome'))}">${hidden('batchKey',crypto.randomUUID())}${hidden('shop',q.shop)}${hidden('source_refs','')}<div class="analysis-selection"><button type="button" class="ghost" data-select-page>${t('selectPage')}</button><button type="button" class="ghost" data-clear>${t('clear')}</button><span data-selected role="status" aria-live="polite" tabindex="-1">${t('selected',{n:0})}</span><button>${t('queue')}</button></div><noscript><p>${t('fallbackHint')}</p></noscript><div class="analysis-table"><table><thead><tr><th>${t('file')}</th><th>${t('creator')}</th><th>${t('shop')}</th><th>${t('duration')}</th><th>${t('size')}</th></tr></thead><tbody>${result.rows.map(r=>`<tr><td><label class="analysis-selection"><input type="checkbox" name="ids" value="${r.source}:${r.asset_id}">${esc(r.name)}</label><a href="${sourcePath(r)}">${t('sourceContext')}</a></td><td>${esc(r.person??'—')}</td><td>${esc(shops.find(s=>s.id===r.shop_id)?.name??'—')}</td><td>${r.duration_ms==null?'—':(r.duration_ms/1000).toFixed(1)+' s'}</td><td>${r.size==null?'—':(r.size/1e6).toFixed(1)+' MB'}</td></tr>`).join('')}</tbody></table></div></form>${selectScript}`;
        body+=paginate(result.total,result.page);
      } else if (view==='jobs') {
        const result = await listAnalysisJobs(c.env,u,{shop:scopeShop(q),state:q.state,batchKey:q.batch,page:selectedPage(q)});
        body = `<div class="page-tools"><span>${t('matches',{n:result.total})}</span><a href="${esc(link(q))}">${t('refresh')}</a></div><p class="muted">${t('waiting')}</p>`;
        body += result.rows.length ? `<div class="analysis-table"><table><thead><tr><th>${t('file')}</th><th>${t('state')}</th><th>${t('created')}</th><th>${t('actions')}</th></tr></thead><tbody>${result.rows.map(r=>`<tr><td><a href="${sourcePath(r)}">${esc(r.name)}</a><p class="muted">${esc(r.person??'')} / #${r.id}</p></td><td><span class="pill${r.state==='failed'?' bad':''}">${esc(word(L,r.state))}</span>${r.error_code?`<p class="muted" title="${esc(r.error_code)}">${esc(jobErrorText(L,r.error_code))}</p>`:''}</td><td>${ts(r.created_at)}</td><td>${r.state==='failed'&&(r.owner_id===u.id||u.role==='admin'||u.role==='supervisor')?`<form method="post" action="/own/analysis/jobs/${r.id}/retry">${hidden('shop',q.shop)}<button class="ghost">${t('retry')}</button></form>`:''}${(r.state==='queued'||r.state==='running')&&(r.owner_id===u.id||u.role==='admin'||u.role==='supervisor')?`<form method="post" action="/own/analysis/jobs/${r.id}/cancel">${hidden('shop',q.shop)}<button class="ghost">${t('cancel')}</button></form>`:''}</td></tr>`).join('')}</tbody></table></div>` : `<p>${t('noJobs')}</p><a href="${link({view:'sources',shop:q.shop})}">${t('sources')}</a>`;
        body+=paginate(result.total,result.page);
      } else {
        const result=await searchAnalysisSegments(c.env,u,{shop:scopeShop(q),purpose:q.purpose,kind:q.kind,reviewState:q.review,q:q.q,person:q.person,page:selectedPage(q)});
        body=`<p>${t('matches',{n:result.total})}</p><p class="muted">${t('reviewHint')}</p><div class="analysis-list">${result.rows.length?result.rows.map(r=>candidateHtml(L,r,q)).join(''):`<p>${t('noSegments')}</p><a href="${link({view:'jobs',shop:q.shop})}">${t('jobs')}</a>`}</div>${paginate(result.total,result.page)}${playerScript}`;
      }
    } catch(e) { body=`<p role="alert" class="bad">${esc(errorText(L,e))}</p>`; }
    return deps.render(c,'assets',t('title'),`${rowStyles}${assetsNav(L,'analysis',u.role==='admin'||u.role==='supervisor')}<h2>${t('title')}</h2><p class="muted">${t('intro')}</p>${tabs}<section class="card">${filter}</section><section class="card">${body}</section><details class="card"><summary>${t('capacity')}</summary><p>${t('capacityNote')}</p></details>`);
  });

  app.post('/analysis/batches',async c=>{
    const u=c.get('user')!,L=c.get('lang');
    try{const f=await c.req.parseBody({all:true});let raw:unknown=f.ids==null?[]:Array.isArray(f.ids)?f.ids:[f.ids];if(typeof f.source_refs==='string'&&f.source_refs)raw=JSON.parse(f.source_refs);const result=await createAnalysisBatch(c.env,u,{batchKey:String(f.batchKey??''),sources:parseAnalysisSources(raw)});return back(c,link({view:'jobs',batch:result.batchKey,shop:typeof f.shop==='string'?f.shop:undefined}),analysisText(L,'queuedOk'));}catch(e){return back(c,link({view:'sources'}),errorText(L,e),true);}
  });
  for(const action of ['retry','cancel'] as const)app.post('/analysis/jobs/:id{[0-9]+}/'+action,async c=>{
    const L=c.get('lang');try{if(action==='retry')await retryAnalysisJob(c.env,c.get('user')!,Number(c.req.param('id')));else await cancelAnalysisJob(c.env,c.get('user')!,Number(c.req.param('id')));return back(c,link({view:'jobs'}),analysisText(L,'updated'));}catch(e){return back(c,link({view:'jobs'}),errorText(L,e),true);}
  });
  app.post('/analysis/segments/:id{[0-9]+}/review',async c=>{
    const L=c.get('lang');let q:Query={};try{const f=await c.req.parseBody();q=Object.fromEntries(['shop','q','purpose','kind','person','review','pg'].map(k=>[k,String(f[k]??'')]));if(f.decision!=='confirmed'&&f.decision!=='rejected')throw new Error('invalid_review');if(!Number.isSafeInteger(Number(f.version)))throw new Error('invalid_review');await reviewAnalysisSegment(c.env,c.get('user')!,Number(c.req.param('id')),{decision:f.decision,expectedUpdatedAt:Number(f.updatedAt),expectedVersion:Number(f.version)});return back(c,link(q),analysisText(L,'reviewed'));}catch(e){return back(c,link(q),errorText(L,e),true);}
  });

  const jsonAction = (action:(c:any,b:any)=>Promise<unknown>) => async(c:any)=>{
    try{if(!/^application\/json(?:\s*;|$)/i.test(c.req.header('content-type')??''))return c.json({ok:false,error:'invalid_content_type'},415);let b:any;try{b=await c.req.json();}catch{return c.json({ok:false,error:'invalid_json'},400);}if(!b||typeof b!=='object'||Array.isArray(b))return c.json({ok:false,error:'invalid_payload'},400);return c.json({ok:true,result:await action(c,b)});}catch(e){return c.json({ok:false,error:e instanceof AnalysisError?e.code:'analysis_unavailable'},e instanceof AnalysisError?e.status:503);}
  };
  app.post('/analysis/api/claim',jsonAction((c,b)=>claimAnalysisJob(c.env,c.get('user'),{jobId:b.jobId})));
  app.post('/analysis/api/jobs/:id{[0-9]+}/heartbeat',jsonAction((c,b)=>heartbeatAnalysisJob(c.env,c.get('user'),Number(c.req.param('id')),b.attemptToken)));
  app.post('/analysis/api/jobs/:id{[0-9]+}/classify',jsonAction((c,b)=>classifyAnalysisTask(c.env,c.get('user'),Number(c.req.param('id')),b.attemptToken,b.input)));
  app.post('/analysis/api/jobs/:id{[0-9]+}/complete',jsonAction((c,b)=>completeAnalysisJob(c.env,c.get('user'),Number(c.req.param('id')),b.attemptToken,b.input)));
  app.post('/analysis/api/jobs/:id{[0-9]+}/fail',jsonAction((c,b)=>failAnalysisJob(c.env,c.get('user'),Number(c.req.param('id')),b.attemptToken,b.code)));
  app.get('/analysis/api/jobs/:id{[0-9]+}',async c=>{try{const job=await getAnalysisJob(c.env,c.get('user')!,Number(c.req.param('id')));if(!job)return c.json({ok:false,error:'not_found'},404);const {attempt_token,worker_id,...publicJob}=job;return c.json({ok:true,result:publicJob});}catch{return c.json({ok:false,error:'analysis_unavailable'},503);}});
}
