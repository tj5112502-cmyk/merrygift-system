// 达人工作台入口。先挂载团队与头像，再应用统一校验。其余路由按下方顺序注册。
import { Hono } from 'hono';
import { canSeeKol } from '../kol/rules';
import { audit } from '../lib/db';
import { registerApprovals } from './kol/approvals';
import { registerAssets } from './kol/assets';
import { registerCollaborations } from './kol/collaborations';
import { registerContacts } from './kol/contacts';
import { registerContent } from './kol/content';
import { back, flashOf, loadForOp, visibleShops, type KolEnv } from './kol/context';
import { registerContractReviews, registerContracts } from './kol/contracts';
import { registerCreators } from './kol/creators';
import { registerDelivery } from './kol/delivery';
import { registerCollaborationDetail } from './kol/detail';
import { parseIdr } from './kol/forms';
import { registerInbox } from './kol/inbox';
import { registerMarket, registerMarketActions } from './kol/market';
import { menuFor, subnav } from './kol/navigation';
import { nextStep } from './kol/next_step';
import { registerPayments } from './kol/payments';
import { registerQuotes } from './kol/quotes';
import { registerRenewal, registerReports, registerResults } from './kol/results';
import { registerSamples } from './kol/samples';
import { registerScoring } from './kol/scoring';
import { registerBoard } from './kol_board';
import { registerFollowups } from './kol_followups';
import { k } from './kol_i18n';
import { registerIntake } from './kol_intake';
import { registerKocSamples } from './kol_koc_samples';
import { registerLives } from './kol_lives';
import { registerPayBoard } from './kol_pay';
import { registerBudget } from './kol_budget';
import { registerRadar } from './kol_radar';
import { registerSettlements } from './kol_settlements';
import { team } from './kol_team_routes';
import { esc, page } from './layout';
import { registerOutreach } from './outreach';
import { portraitResponse, withPortraits } from './portraits';
import { withProductPictures } from './product_photos';

export { parseIdr };

export const kol = new Hono<KolEnv>();

kol.route('/team',team);

// 图片请求不查询汇率、不重新访问平台。先校验登录者、角色、店铺与短期签名。
kol.get('/avatars/:path/:signature',c=>portraitResponse(c.env,c.get('user'),c.req.param('path'),c.req.param('signature')));

// 只在需要换算美元金额的页面读取本地汇率，附件、无权请求和其他业务不查。
kol.use('*', async (c, next) => {
  const u = c.get('user');
  if (!u) return c.redirect('/login');
  if (!canSeeKol(u)) return c.html(page(u, c.get('lang'), '/kol', k(c.get('lang'), 'no_kol_access'), `<div class="card">${esc(k(c.get('lang'), 'no_kol_access'))}</div>`), 403);
  const path=c.req.path.replace(/^\/kol(?=\/)/,'');
  const file=/^\/(?:c\/\d+\/(?:vfile\/\d+|file\/(?:contract|invoice|signed)|review\/\d+\/print|settlement\/\d+\/proof)|payments\/\d+\/proof|assets\/\d+)$/.test(path);
  if(/^\/c\/\d+\/file\//.test(path)&&!file) return c.notFound();
  if(u.role==='brand_manager' && file && path.endsWith('/proof')) return c.notFound();
  const response=await withProductPictures(c.env,u,c.get('lang'),()=>withPortraits(c.env,u,async()=>{await next();return c.res;}));
  if(response!==c.res)c.res=response;
  if(file && c.req.method==='GET' && [200,206].includes(c.res.status)) {
    const ref=c.req.query('version')||c.req.query('event');
    await audit(c.env,{actor_type:'user',actor_id:u.id,action:'kol.file.read',target:path,
      after:{version:ref&&/^\d+$/.test(ref)?ref:null}});
    c.header('Cache-Control','private, no-store');
    c.header('X-Content-Type-Options','nosniff');
  }
});

registerSettlements(kol,{loadForOp,back,parseIdr});

registerFollowups(kol,visibleShops,async c=>subnav(c.get('lang'),'follow',menuFor(c.get('user')!)),back,flashOf);
registerKocSamples(kol,visibleShops,async c=>subnav(c.get('lang'),'koc',menuFor(c.get('user')!),Number(c.req.param('shop')??c.req.query('store'))),back,flashOf);

// 批量触达（筛选 → 批量邀约 / 私信）页面在 outreach.ts
registerOutreach(kol, async (c) => subnav(c.get('lang'), /\/(?:creators\/market|outreach\/search)$/.test(c.req.path)?'market':'outreach', menuFor(c.get('user')!)));

// 达人看板和付款看板共用导航，合作下一步提示来自 kol/next_step.ts。
registerPayBoard(kol, { nav: async (c, on) => subnav(c.get('lang'), on, menuFor(c.get('user')!)) });
registerBudget(kol, { nav: async (c, on) => subnav(c.get('lang'), on, menuFor(c.get('user')!)) });
registerIntake(kol,visibleShops,async c=>subnav(c.get('lang'),'projects',menuFor(c.get('user')!)),back,flashOf);
registerRadar(kol, { nav: async (c, on) => subnav(c.get('lang'), on, menuFor(c.get('user')!)) });
registerBoard(kol, { nav: async (c, on) => subnav(c.get('lang'), on, menuFor(c.get('user')!)), nextStep: (L, col, a, p, v) => nextStep(L, col, a, p, v) });
registerLives(kol, { header: async (c) => subnav(c.get('lang'), 'lives', menuFor(c.get('user')!)), loadForOp: (c) => loadForOp(c), back: (c, p, m, e) => back(c, p, m, e) });

// 静态路径和带参数的路径可能相互匹配，调整顺序前请检查对应入口。
registerReports(kol);
registerCollaborations(kol);
registerCreators(kol);
registerApprovals(kol);
registerCollaborationDetail(kol);
registerMarket(kol);
registerSamples(kol);
registerInbox(kol);
registerScoring(kol);
registerMarketActions(kol);
registerContent(kol);
registerContractReviews(kol);
registerContacts(kol);
registerContracts(kol);
registerPayments(kol);
registerQuotes(kol);
registerResults(kol);
registerAssets(kol);
registerDelivery(kol);
registerRenewal(kol);
