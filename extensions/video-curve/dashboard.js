import { getHub, getSamples, getVideos, resolveUrl, saveHub, saveVideos } from './core.js';

const $ = (s) => document.querySelector(s);
const fmt = (n) => (n == null ? '—' : Number(n).toLocaleString('en-US'));
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
let selected = null;

const METRICS = [
  ['views', '播放 · Tayang', '#2f6fde'],
  ['likes', '点赞 · Suka', '#e0457b'],
  ['comments', '评论 · Komentar', '#1e8e3e'],
];

async function render() {
  const videos = await getVideos();
  const tb = $('#list tbody');
  tb.innerHTML = videos.length
    ? videos
        .map((v) => {
          const l = v.last || {};
          const active = !v.paused && Date.now() < v.until;
          return `<tr data-id="${v.id}" class="${v.id === selected ? 'sel' : ''}">
<td><a href="${esc(v.url)}" target="_blank">@${esc(v.author || '?')}</a> <span class="muted">${esc(v.id)}</span>${v.label ? ` <span class="pill">${esc(v.label)}</span>` : ''}
<div class="muted">${esc((v.desc || '').slice(0, 60))}</div>${v.error ? `<div class="bad">${esc(v.error)}</div>` : ''}</td>
<td>${fmt(l.views)}</td><td>${fmt(l.likes)}</td><td>${fmt(l.comments)}</td><td>${fmt(l.shares)}</td><td>${fmt(l.saves)}</td>
<td>${new Date(v.until).toLocaleString()}<div class="muted">${active ? '追踪中 · Aktif' : v.paused ? '已暂停 · Jeda' : '已结束 · Selesai'}</div></td>
<td class="row"><button class="ghost" data-act="show">曲线 · Kurva</button><button class="ghost" data-act="${v.paused ? 'resume' : 'pause'}">${v.paused ? '继续 · Lanjut' : '暂停 · Jeda'}</button>
<button class="ghost" data-act="extend">+4 天 · hari</button><button class="ghost" data-act="del">删除 · Hapus</button></td></tr>`;
        })
        .join('')
    : `<tr><td colspan="8" class="muted">还没有视频 · Belum ada video</td></tr>`;
  if (selected) await renderDetail(selected);
}

function lineChart(points, color, title) {
  const W = 520, H = 220, L = 58, R = 12, T = 12, B = 30;
  if (points.length < 2) return `<div class="chart"><h3>${title}</h3><p class="muted">数据点不够，至少需要两次采集 · Butuh minimal 2 data</p></div>`;
  const xs = points.map((p) => p.t), ys = points.map((p) => p.v);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(0, ...ys), y1 = Math.max(...ys) || 1;
  const X = (t) => L + ((t - x0) / (x1 - x0 || 1)) * (W - L - R);
  const Y = (v) => T + (1 - (v - y0) / (y1 - y0 || 1)) * (H - T - B);
  const path = points.map((p, i) => `${i ? 'L' : 'M'}${X(p.t).toFixed(1)},${Y(p.v).toFixed(1)}`).join(' ');
  const yt = [0, 0.25, 0.5, 0.75, 1].map((f) => y0 + f * (y1 - y0));
  const xt = [0, 0.5, 1].map((f) => x0 + f * (x1 - x0));
  const short = (n) => (Math.abs(n) >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : Math.abs(n) >= 1e3 ? (n / 1e3).toFixed(1) + 'K' : Math.round(n));
  const dt = (t) => { const d = new Date(t); return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
  return `<div class="chart"><h3>${title} <span class="muted" style="font-weight:400">${fmt(ys[ys.length - 1])}</span></h3>
<svg viewBox="0 0 ${W} ${H}" width="100%">${yt.map((v) => `<line x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}" stroke="#eceef1"/><text x="${L - 6}" y="${Y(v) + 4}" text-anchor="end">${short(v)}</text>`).join('')}
${xt.map((t) => `<text x="${X(t)}" y="${H - 8}" text-anchor="middle">${dt(t)}</text>`).join('')}
<path d="${path}" fill="none" stroke="${color}" stroke-width="2"/>
${points.map((p) => `<circle cx="${X(p.t)}" cy="${Y(p.v)}" r="2.5" fill="${color}"><title>${dt(p.t)}  ${fmt(p.v)}</title></circle>`).join('')}</svg></div>`;
}

async function renderDetail(id) {
  const v = (await getVideos()).find((x) => x.id === id);
  if (!v) return;
  const samples = await getSamples(id);
  const mode = document.querySelector('input[name=mode]:checked').value;
  $('#detail').style.display = '';
  $('#dTitle').textContent = `@${v.author || '?'} · ${id}`;
  const first = samples[0]?.t, last = samples[samples.length - 1]?.t;
  $('#dSub').textContent = `${samples.length} 个数据点 · data${first ? ` · ${new Date(first).toLocaleString()} → ${new Date(last).toLocaleString()}` : ''}${v.createTime ? ` · 发布 · Terbit ${new Date(v.createTime * 1000).toLocaleString()}` : ''}`;
  $('#charts').innerHTML = METRICS.map(([key, title, color]) => {
    let pts = samples.filter((s) => s[key] != null).map((s) => ({ t: s.t, v: s[key] }));
    if (mode === 'delta') pts = pts.slice(1).map((p, i) => ({ t: p.t, v: Math.max(0, p.v - pts[i].v) }));
    return lineChart(pts, color, title);
  }).join('');
}

function toCsv(rows) {
  return rows.map((r) => r.map((c) => (/[",\n]/.test(String(c ?? '')) ? `"${String(c).replace(/"/g, '""')}"` : c ?? '')).join(',')).join('\n');
}
function download(name, text) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['﻿' + text], { type: 'text/csv;charset=utf-8' }));
  a.download = name;
  a.click();
}
async function csvFor(ids) {
  const videos = await getVideos();
  const rows = [['video_id', 'author', 'label', 'time', 'views', 'likes', 'comments', 'shares', 'saves']];
  for (const id of ids) {
    const v = videos.find((x) => x.id === id);
    for (const s of await getSamples(id)) rows.push([id, v?.author, v?.label, new Date(s.t).toISOString(), s.views, s.likes, s.comments, s.shares, s.saves]);
  }
  return toCsv(rows);
}

$('#add').addEventListener('submit', async (e) => {
  e.preventDefault();
  const lines = $('#urls').value.split(/\s+/).map((x) => x.trim()).filter(Boolean);
  const days = Number($('#days').value);
  const videos = await getVideos();
  let added = 0;
  const errs = [];
  for (const line of lines) {
    try {
      const { id, url } = await resolveUrl(line);
      if (videos.some((v) => v.id === id)) continue;
      videos.push({ id, url, label: $('#label').value.trim(), added: Date.now(), until: Date.now() + days * 86400000, paused: false });
      added++;
    } catch (err) {
      errs.push(`${line}：${err.message}`);
    }
  }
  await saveVideos(videos);
  $('#msg').textContent = `已添加 ${added} 条 · Ditambahkan ${added}${errs.length ? `；失败：${errs.join('；')}` : ''}`;
  $('#urls').value = '';
  if (added) chrome.runtime.sendMessage({ type: 'collect-now' }, () => render());
  render();
});

$('#list').addEventListener('click', async (e) => {
  const btn = e.target.closest('button');
  if (!btn) return;
  const id = btn.closest('tr').dataset.id;
  const videos = await getVideos();
  const v = videos.find((x) => x.id === id);
  const act = btn.dataset.act;
  if (act === 'show') selected = id;
  if (act === 'pause') v.paused = true;
  if (act === 'resume') v.paused = false;
  if (act === 'extend') v.until = Math.max(v.until, Date.now()) + 4 * 86400000;
  if (act === 'del') {
    if (!confirm('删除这条视频和它的全部数据？ · Hapus video dan datanya?')) return;
    videos.splice(videos.indexOf(v), 1);
    await chrome.storage.local.remove('s_' + id);
    if (selected === id) { selected = null; $('#detail').style.display = 'none'; }
  }
  await saveVideos(videos);
  render();
});

$('#now').addEventListener('click', () => {
  $('#msg').textContent = '采集中… · Mengambil data…';
  chrome.runtime.sendMessage({ type: 'collect-now' }, () => { $('#msg').textContent = '完成 · Selesai'; render(); });
});
$('#csvAll').addEventListener('click', async () => download(`video-curves-${new Date().toISOString().slice(0, 10)}.csv`, await csvFor((await getVideos()).map((v) => v.id))));
$('#csvOne').addEventListener('click', async () => selected && download(`video-${selected}.csv`, await csvFor([selected])));
document.querySelectorAll('input[name=mode]').forEach((r) => r.addEventListener('change', () => selected && renderDetail(selected)));
chrome.storage.onChanged.addListener(() => render());
render();

// ---------- 连接中台 ----------
async function renderHub() {
  const hub = await getHub();
  const { hubStatus: st } = await chrome.storage.local.get('hubStatus');
  if (hub) $('#hubBase').value = hub.base;
  $('#hubKey').placeholder = hub ? '已连接，留空不改 · Terhubung' : 'mgk_… 密钥 · Kunci';
  $('#hubMsg').innerHTML = !hub
    ? '未连接 · Belum terhubung'
    : st
      ? `已连接 · 上次同步 ${new Date(st.at).toLocaleString()}：成功 ${st.done}、失败 ${st.failed}${st.error ? ` · <span class="bad">${esc(st.error)}</span>` : ''}`
      : '已连接，等下一个整 15 分钟同步 · Terhubung';
}
$('#hubForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const old = await getHub();
  const key = $('#hubKey').value.trim() || old?.key;
  if (!key) return ($('#hubMsg').textContent = '请填密钥 · Isi kunci');
  await saveHub({ base: $('#hubBase').value.trim() || 'https://api.tobiahwork.com', key });
  $('#hubKey').value = '';
  renderHub();
});
$('#hubNow').addEventListener('click', async () => {
  $('#hubMsg').textContent = '同步中… · Menyinkronkan…';
  await chrome.runtime.sendMessage({ type: 'hub-now' });
  renderHub();
});
$('#hubOff').addEventListener('click', async () => {
  await chrome.storage.local.remove(['hub', 'hubStatus']);
  renderHub();
});
renderHub();
