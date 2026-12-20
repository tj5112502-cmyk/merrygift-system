import type {Env} from '../env';
import {getSetting} from '../lib/db';

export const defaultLimits={capacity:10,warn:5,urgent:8,backupWarn:50,backupUrgent:80,lag:1,failures:3};
export type StorageLimits=typeof defaultLimits;
export function parseLimits(fields:Record<string,unknown>):StorageLimits|null {
  const c={...defaultLimits};
  for(const k of Object.keys(c) as (keyof StorageLimits)[]) {
    const val=fields[k];
    if(typeof val!=='number' && typeof val!=='string')return null;
    if(!Number.isFinite(Number(val))||Number(val)<=0)return null;
    c[k]=Number(val);
  }
  if(c.capacity>10||c.warn>=c.urgent||c.urgent>=c.capacity||c.backupWarn>=c.backupUrgent
    ||c.backupUrgent>100||!Number.isInteger(c.lag)||c.lag>30||!Number.isInteger(c.failures)||c.failures>30) return null;
  return c;
}

export async function storageLimits(env: Env) {
  const json=await getSetting(env,'storage_limits');
  if(json) try{return parseLimits(JSON.parse(json))??defaultLimits}catch{ /* 配置异常时仍然监测 */ }
  return defaultLimits;
}
