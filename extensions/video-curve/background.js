import { collectAll, collectHub, TICK_MIN } from './core.js';

// 对齐到整 15 分钟（:00 / :15 / :30 / :45）
function nextQuarter() {
  const d = new Date();
  d.setSeconds(0, 0);
  d.setMinutes(Math.floor(d.getMinutes() / TICK_MIN) * TICK_MIN + TICK_MIN);
  return d.getTime();
}

async function ensureAlarm() {
  const a = await chrome.alarms.get('tick');
  if (!a) chrome.alarms.create('tick', { when: nextQuarter(), periodInMinutes: TICK_MIN });
}

chrome.runtime.onInstalled.addListener(ensureAlarm);
chrome.runtime.onStartup.addListener(ensureAlarm);
chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === 'tick') collectAll().catch(console.error).finally(() => collectHub().catch(console.error));
});
chrome.action.onClicked.addListener(() => chrome.tabs.create({ url: chrome.runtime.getURL('dashboard.html') }));
chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg?.type === 'collect-now') {
    collectAll(true)
      .then(() => collectHub())
      .then(() => reply({ ok: true }), (e) => reply({ ok: false, error: String(e) }));
    return true;
  }
  if (msg?.type === 'hub-now') {
    collectHub().then((st) => reply({ ok: true, st }), (e) => reply({ ok: false, error: String(e) }));
    return true;
  }
});
ensureAlarm();
