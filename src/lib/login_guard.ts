// 登录防撞库：15 分钟内输错太多次就先不再核对密码。计数存 api_cache（login:），过期自动清掉
import {now,type Env} from '../env';
import {sha256Hex} from './crypto';

const WINDOW=900;
// 同一网络猜同一账号 / 同一网络 / 同一账号（各处一起猜）。最后一档放宽，避免别人故意把同事锁在外面
const LIMITS=[10,50,200] as const;
async function keys(name:string,ip:string|null){
  const h=async(v:string)=>'login:'+(await sha256Hex(v)).slice(0,32),n=name.trim().toLowerCase(),i=ip??'-';
  return Promise.all([h(`both|${i}|${n}`),h(`ip|${i}`),h(`user|${n}`)]);
}
export async function loginBlocked(env:Env,name:string,ip:string|null){
  const k=await keys(name,ip),t=now()-WINDOW;
  const {results}=await env.DB.prepare('SELECT key,CAST(body AS INTEGER) n FROM api_cache WHERE key IN (?,?,?) AND at>?').bind(...k,t).all<{key:string;n:number}>();
  return results.some(r=>r.n>=LIMITS[k.indexOf(r.key)]);
}
export async function loginFailed(env:Env,name:string,ip:string|null){
  const t=now();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM api_cache WHERE key>='login:' AND key<'login;' AND at<=?").bind(t-WINDOW),
    ...(await keys(name,ip)).map(k=>env.DB.prepare(`INSERT INTO api_cache(key,body,at) VALUES(?,'1',?)
      ON CONFLICT(key) DO UPDATE SET body=CAST(CAST(body AS INTEGER)+1 AS TEXT)`).bind(k,t)),
  ]);
}
/** 登录成功只清这个人在这个网络上的计数 */
export async function loginOk(env:Env,name:string,ip:string|null){
  await env.DB.prepare('DELETE FROM api_cache WHERE key=?').bind((await keys(name,ip))[0]).run();
}
