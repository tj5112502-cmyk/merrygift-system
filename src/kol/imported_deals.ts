// 与历史导入核账页的来源一致。仅分开已验收或结束的正式 KOL，进行中的合作继续跟进。
// 带本系统合同快照的单据不能仅凭可编辑备注转成历史档案。
import type {Collab} from './service';

export function isImportedDeal(c:Collab & {history_key?:string|null}) {
  return !c.is_koc && ['accepted','closed','rejected','cancelled'].includes(c.stage)
    && (c.history_key!=null || (c.contract_nonce==null && !!c.quote_note?.startsWith('[导入:')));
}
