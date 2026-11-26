// 共用逻辑：解析视频链接、抓取 TikTok 视频页上的公开数据、读写本地存储
export const TICK_MIN = 15;

export function videoIdFrom(url) {
  const m = String(url).match(/\/video\/(\d{8,25})/) || String(url).match(/[?&]item_id=(\d{8,25})/);
  return m ? m[1] : null;
}

// 从视频页 HTML 里读出统计数据（TikTok 网页内嵌的 JSON）
export function parseStats(html, id) {
  const pick = (re) => {
    const m = html.match(re);
    if (!m) return null;
    try {
      return JSON.parse(m[1]);
    } catch {
      return null;
    }
  };
  const uni = pick(/<script[^>]+id="__UNIVERSAL_DATA_FOR_REHYDRATION__"[^>]*>([\s\S]*?)<\/script>/);
  let item = uni?.__DEFAULT_SCOPE__?.['webapp.video-detail']?.itemInfo?.itemStruct;
  if (!item) {
    const sigi = pick(/<script[^>]+id="SIGI_STATE"[^>]*>([\s\S]*?)<\/script>/);
    item = sigi?.ItemModule?.[id];
  }
  if (!item) return null;
  const s = item.statsV2 || item.stats || {};
  const n = (v) => (v == null ? null : Number(v));
  return {
    views: n(s.playCount),
    likes: n(s.diggCount),
    comments: n(s.commentCount),
    shares: n(s.shareCount),
    saves: n(s.collectCount),
    author: item.author?.uniqueId || item.author || null,
    desc: item.desc || '',
    createTime: item.createTime ? Number(item.createTime) : null,
  };
}

export async function resolveUrl(url) {
  let id = videoIdFrom(url);
  if (id) return { id, url };
  // 短链接（vt.tiktok.com / vm.tiktok.com）先跟随跳转拿到真实地址
  const res = await fetch(url, { credentials: 'include', redirect: 'follow' });
  id = videoIdFrom(res.url);
  if (!id) throw new Error('链接里找不到视频 ID');
  return { id, url: res.url.split('?')[0] };
}

export async function fetchStats(video) {
  const res = await fetch(video.url, { credentials: 'include', cache: 'no-store' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const html = await res.text();
  const st = parseStats(html, video.id);
  if (!st || st.views == null) throw new Error('页面里读不到数据（可能需要在浏览器里打开一次 TikTok 完成验证或登录）');
  return st;
}

export async function getVideos() {
  return (await chrome.storage.local.get('videos')).videos || [];
}
export async function saveVideos(videos) {
  await chrome.storage.local.set({ videos });
}
export async function getSamples(id) {
  return (await chrome.storage.local.get('s_' + id))['s_' + id] || [];
}
export async function addSample(id, sample) {
  const list = await getSamples(id);
  list.push(sample);
  await chrome.storage.local.set({ ['s_' + id]: list });
}

// 采集一次：对每个还在追踪期内的视频抓一次数据
export async function collectAll(force = false) {
  const videos = await getVideos();
  const now = Date.now();
  for (const v of videos) {
    if (v.paused) continue;
    if (!force && now > v.until) continue;
    try {
      const st = await fetchStats(v);
      await addSample(v.id, { t: now, views: st.views, likes: st.likes, comments: st.comments, shares: st.shares, saves: st.saves });
      v.last = { t: now, ...st };
      v.author = v.author || st.author;
      v.desc = v.desc || st.desc;
      v.createTime = v.createTime || st.createTime;
      v.error = null;
    } catch (e) {
      v.error = `${new Date(now).toLocaleString()}：${e.message}`;
    }
    await new Promise((r) => setTimeout(r, 1500 + Math.random() * 1500)); // 每条之间稍作间隔
  }
  await saveVideos(videos);
}

// ---------- 连接中台（DATA-03）：领「到期要采的视频」，采完回写 ----------
export async function getHub() {
  const { hub } = await chrome.storage.local.get('hub');
  return hub && hub.key ? hub : null;
}
export async function saveHub(hub) {
  await chrome.storage.local.set({ hub });
}

async function hubFetch(hub, path, init = {}) {
  const res = await fetch(hub.base.replace(/\/$/, '') + path, {
    ...init,
    headers: { Authorization: 'Bearer ' + hub.key, 'Content-Type': 'application/json', ...(init.headers || {}) },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || 'HTTP ' + res.status);
  return body;
}

export async function collectHub() {
  const hub = await getHub();
  if (!hub) return { skipped: true };
  const status = { at: Date.now(), done: 0, failed: 0, error: null };
  try {
    const { tracks } = await hubFetch(hub, '/v1/tracks/due');
    for (const t of tracks || []) {
      try {
        const v = await resolveUrl(t.url);
        const st = await fetchStats(v);
        await hubFetch(hub, `/v1/tracks/${t.id}/samples`, {
          method: 'POST',
          body: JSON.stringify({ at: Math.floor(Date.now() / 1000), video_id: v.id, views: st.views, likes: st.likes, comments: st.comments, shares: st.shares, saves: st.saves }),
        });
        status.done++;
      } catch (e) {
        status.failed++;
        await hubFetch(hub, `/v1/tracks/${t.id}/samples`, { method: 'POST', body: JSON.stringify({ error: String(e.message || e) }) }).catch(() => {});
      }
      await new Promise((r) => setTimeout(r, 1500 + Math.random() * 1500));
    }
  } catch (e) {
    status.error = String(e.message || e);
  }
  await chrome.storage.local.set({ hubStatus: status });
  return status;
}
