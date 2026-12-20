import {now,type Env} from '../env';

type Mode='active'|'full';
export const sampleKey=(shop:number,mode:Mode)=>'kol_sample_fresh:'+mode+':'+shop;

// 只保留每店每种范围的最近结果和完整成功时间。不记录账号、会话、错误正文或分页凭证。
// 只观察原有循环。达到限页或时间预算不能算完整结束，监测写入失败也不改变同步返回值。
export async function observeSamples<T>(env:Env,shop:number,mode:Mode,expected:number,run:(done:()=>void)=>Promise<T>){
  const start=Date.now();
  let complete=0;
  let state:'partial'|'ok'|'error'='error';
  try{
    const value=await run(()=>{complete++});
    state=complete===expected&&expected>0?'ok':'partial';
    return value;
  }finally{
    try{
      const at=now();
      await env.DB.prepare(`INSERT INTO settings(key,value,encrypted,updated_at)
        VALUES(?,json_object('state',?,'at',?,'start',?,'ok',?),0,?)
        ON CONFLICT(key) DO UPDATE SET
          value=json_set(excluded.value,'$.ok',MAX(IFNULL(json_extract(settings.value,'$.ok'),0),IFNULL(json_extract(excluded.value,'$.ok'),0))),
          updated_at=excluded.updated_at WHERE settings.encrypted=0 AND
          COALESCE(json_extract(settings.value,'$.start'),0)<=json_extract(excluded.value,'$.start')`)
        .bind(sampleKey(shop,mode),state,at,start,state==='ok'?at:0,at).run();
    }catch{console.warn('Sample sync status unavailable')}
  }
}
