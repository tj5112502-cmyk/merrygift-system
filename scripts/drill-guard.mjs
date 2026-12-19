// 仅供本次临时预览。只允许一条固定文本发往已配置的官方机器人，禁止重定向。
export const text = '【MerryGift】备份告警演练、无需处理。仅验证备份异常通知通道，未发生真实故障。';
export let http = 0;
let attempted = false;
export function approved(hook) {
  if (typeof hook !== 'string') return false;
  const u = new URL(hook);
  return ['https://open.larksuite.com', 'https://open.feishu.cn'].includes(u.origin) &&
    !u.username && !u.password && !u.search && !u.hash &&
    /^\/open-apis\/bot\/v2\/hook\/[a-zA-Z0-9_-]{10,160}$/.test(u.pathname);
}
async function single(hook, init) {
  if (attempted || !approved(hook) || init?.method !== 'POST' ||
      init.body !== JSON.stringify({msg_type: 'text', content: {text}})) throw new Error('blocked');
  attempted = true;
  const response = await globalThis.fetch(hook, {...init, redirect:'manual', signal:AbortSignal.timeout(9000)});
  http = response.status;
  return response;
}
export { single as fetch };
