// 本地测试用的 TikTok Shop 模拟服务：校验签名，返回假数据
// 用法：node scripts/mock-tts.mjs  （监听 8788）
import http from 'node:http';
import crypto from 'node:crypto';

const APP_KEY = 'testkey';
const APP_SECRET = 'testsecret';
const now = () => Math.floor(Date.now() / 1000);

function sign(path, query, body) {
  const keys = Object.keys(query).filter((k) => k !== 'sign' && k !== 'access_token').sort();
  let s = path;
  for (const k of keys) s += k + query[k];
  s += body;
  return crypto.createHmac('sha256', APP_SECRET).update(APP_SECRET + s + APP_SECRET).digest('hex');
}

const tokens = (n) => ({
  access_token: `AT_${n}`,
  access_token_expire_in: now() + 7 * 86400,
  refresh_token: `RT_${n}`,
  refresh_token_expire_in: now() + 365 * 86400,
  open_id: 'open1',
  seller_name: 'Test Seller',
  seller_base_region: 'ID',
  user_type: 0,
  granted_scopes: ['seller.order.info', 'seller.affiliate_collaboration.read'],
});

const FATES = [
  { status: 'AWAITING_SHIPMENT' },
  { status: 'CANCELLED' },
  { status: 'CANCELLED', collection_time: 1 },
  { status: 'DELIVERED', collection_time: 1, delivery_time: 1 },
  { status: 'IN_TRANSIT', collection_time: 1 },
];
const SKUS = ['500ml, Pink', '500ml, Blue', '1L, Pink', 'Gift set'];
const order = (id, ut) => {
  const n = [...id].reduce((s, c) => s + c.charCodeAt(0), 0);
  const f = FATES[n % FATES.length];
  return {
  id,
  ...f,
  collection_time: f.collection_time ? ut - 50 : undefined,
  delivery_time: f.delivery_time ? ut - 10 : undefined,
  user_id: 'buyer' + (n % 3),
  // 发货后取消的：一半是派送失败（算拒收），一半是途中取消（算发货后取消）
  cancel_reason: f.status === 'CANCELLED' ? (n % 2 ? 'Package delivery failed' : 'No longer needed') : undefined,
  payment_method_name: n % 2 ? 'COD' : 'DANA',
  create_time: ut - 100,
  update_time: ut,
  paid_time: ut - 90,
  is_cod: n % 2 === 1,
  payment: { currency: 'IDR', total_amount: '150000', sub_total: '140000', shipping_fee: '10000', seller_discount: '0', platform_discount: '5000' },
  recipient_address: { name: 'SHOULD NOT BE STORED', phone_number: '0812', district_info: [{ address_level: 'L1', address_name: 'Jawa Barat' }] },
  line_items: [{ id: `${id}-1`, sku_id: 'sku1', product_id: 'p1', product_name: 'Gift Box', sku_name: SKUS[n % SKUS.length], sale_price: '140000', original_price: '150000', currency: 'IDR' }],
  };
};

let calls = { bad_sign: 0, ok: 0 };
const prod = { status: 'ACTIVATE', updated: now() - 86400, price: { sku1: '150000', sku2: '60000' }, inv: { sku1: [{ warehouse_id: 'W1', quantity: 40 }, { warehouse_id: 'W2', quantity: 5 }], sku2: [{ warehouse_id: 'W1', quantity: 3 }] } };

http
  .createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    let body = '';
    for await (const ch of req) body += ch;
    const q = Object.fromEntries(url.searchParams);
    const send = (o) => {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(o));
    };
    if (url.pathname === '/__stats') return send(calls);
    if (url.pathname === '/api/v2/token/get') {
      if (q.app_key !== APP_KEY || q.app_secret !== APP_SECRET || q.grant_type !== 'authorized_code') return send({ code: 1, message: 'bad token request' });
      return send({ code: 0, message: 'success', data: tokens(1) });
    }
    if (url.pathname === '/api/v2/token/refresh') return send({ code: 0, message: 'success', data: tokens(2) });

    if (q.sign !== sign(url.pathname, q, body) || !req.headers['x-tts-access-token']) {
      calls.bad_sign++;
      return send({ code: 106001, message: 'invalid sign' });
    }
    calls.ok++;
    if (url.pathname === '/authorization/202309/shops')
      return send({ code: 0, message: 'success', data: { shops: [{ id: '7495540735365777507', name: 'MerryGift Test', region: 'ID', seller_type: 'LOCAL', cipher: 'ROW_test', code: 'IDTEST' }] } });
    // 本地周报验收。第二家模拟店没有可分析 Pixel，其他接口仍按原约束。
    if (['ROW_test', 'ROW_empty'].includes(q.shop_cipher) && req.method === 'GET') {
      const empty = q.shop_cipher === 'ROW_empty';
      const success = data => send({ code: 0, message: 'success', data });
      if (url.pathname === '/analytics/202610/off_site/pixels')
        return success({ pixels: empty ? [] : [{ pixel_id: 'test-pixel', pixel_name: 'Local fixture' }] });
      if (url.pathname === '/analytics/202610/off_site/insights' && !empty && q.pixel_id === 'test-pixel'
        && q.attribution_setting === 'VIEW_14D' && q.date) {
        const row = (name, value) => ({ name, tts_customers_value: value, off_site_customers_value: '99.99%' });
        return success({
          age: [row('25–34','42%'), row('18–24','28%'), row('35–44','21%'), row('45+','9%')],
          gender: [row('Female','67%'), row('Male','33%')],
          followed_shop: [row('Not following','86%'), row('Following','14%')],
          consumption_level: [row('Medium','50%'), row('High','32%'), row('Low','18%')],
          region: [row('Jakarta','8%'), row('Bandung','5.2%'), row('Surabaya','4.75%')],
          top_favorite_content: [row('Beauty','19%'), row('Fashion','8%'), row('Food',null)],
          top_purchase_category_preferences: [row('Accessories','11%'), row('Clothing','0%')],
          personas: [row('Quality-focused','27%'), row('Explorers','19%')],
        });
      }
      if (url.pathname === '/analytics/202609/shop/performance' && q.granularity === 'ALL')
        return success({ performance: { intervals: [{ start_date: q.start_date_ge, end_date: q.end_date_lt, sales: { customers_count: empty ? 38 : 152 } }] } });
      if (url.pathname === '/analytics/202611/ai_report/catalog')
        return success({ dimensions: [{ code: 'content_type' }] });
    }
    if (q.shop_cipher !== 'ROW_test') return send({ code: 2, message: 'missing shop_cipher' });
    if (url.pathname === '/order/202309/orders/search') {
      const t = now() - 1000;
      if (!q.page_token) return send({ code: 0, message: 'success', data: { orders: Array.from({ length: 20 }, (_, i) => order('O' + i, t + i)), next_page_token: 'p2' } });
      return send({ code: 0, message: 'success', data: { orders: Array.from({ length: 15 }, (_, i) => order('Q' + i, t + 30 + i)), next_page_token: '' } });
    }
    if (url.pathname === '/order/202507/orders') return send({ code: 0, message: 'success', data: { orders: q.ids.split(',').map((id) => ({ ...order(id, now()), status: 'IN_TRANSIT' })) } });
    // 结算：两张结算单（昨天、前天）；ST1 有 3 笔订单交易（分两页）+ 1 笔调整，ST2 有 1 笔
    if (url.pathname === '/finance/202309/statements') {
      const d0 = now() - 86400;
      return send({ code: 0, message: 'success', data: { next_page_token: '', statements: [
        { id: 'ST2', statement_time: d0 - 86400, currency: 'IDR', settlement_amount: '80000', revenue_amount: '100000', fee_amount: '-15000', shipping_cost_amount: '-5000', adjustment_amount: '0', payment_status: 'PAID' },
        { id: 'ST1', statement_time: d0, currency: 'IDR', settlement_amount: '235000', revenue_amount: '300000', fee_amount: '-45000', shipping_cost_amount: '-15000', adjustment_amount: '-5000', payment_status: 'PROCESSING' },
      ] } });
    }
    // 商品流量（数据分析）：清单 + 单商品明细
    if (url.pathname === '/analytics/202509/shop_products/performance') {
      const y = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
      return send({ code: 0, message: 'success', data: { latest_available_date: y, next_page_token: '', total_count: 2, products: [{ id: 'P1', overall_performance: { orders: 5 } }, { id: 'P2', overall_performance: { orders: 1 } }] } });
    }
    const pm = url.pathname.match(/^\/analytics\/202405\/shop_products\/([^/]+)\/performance$/);
    if (pm) {
      const k = pm[1] === 'P1' ? 3 : 1;
      const b = (v, l, c) => [{ type: 'LIVE', amount: l }, { type: 'VIDEO', amount: v }, { type: 'PRODUCT_CARD', amount: c }];
      return send({ code: 0, message: 'success', data: { performance: { intervals: [{ start_date: q.start_date_ge, end_date: q.end_date_lt, impressions: 9000 * k, page_views: 300 * k, avg_page_visitors: 250 * k, orders: 5 * k, units_sold: 6 * k,
        gmv: { amount: String(500000 * k), currency: 'IDR' }, impression_breakdowns: b(6000 * k, 100, 2900 * k), page_view_breakdowns: b(200 * k, 5, 95 * k), avg_page_visitor_breakdowns: b(170 * k, 4, 76 * k),
        unit_sold_breakdowns: b(5 * k, 0, k), gmv_breakdowns: [{ type: 'LIVE', amount: '0' }, { type: 'VIDEO', amount: String(400000 * k) }, { type: 'PRODUCT_CARD', amount: String(100000 * k) }] }] } } });
    }
    if (url.pathname === '/finance/202501/statements/ST1/statement_transactions') {
      const tx = (id, order, rev, fee, ship, pc, ac) => ({ id, type: 'ORDER', order_id: order, currency: 'IDR', order_create_time: now() - 3 * 86400,
        settlement_amount: String(rev + fee + ship), revenue_amount: String(rev), fee_amount: String(fee), shipping_cost_amount: String(ship), adjustment_amount: '0',
        platform_commission_amount: String(pc), affiliate_commission_amount: String(ac), transaction_fee_amount: String(fee - pc - ac) });
      if (!q.page_token) return send({ code: 0, message: 'success', data: { next_page_token: 'tx2', statement_transactions: [tx('T1', 'O0', 100000, -15000, -5000, -8000, -5000), tx('T2', 'O1', 100000, -15000, -5000, -8000, -5000)] } });
      return send({ code: 0, message: 'success', data: { next_page_token: '', statement_transactions: [tx('T3', 'O2', 100000, -15000, -5000, -8000, 0),
        { id: 'T4', type: 'ADJUSTMENT', order_id: null, currency: 'IDR', settlement_amount: '-5000', revenue_amount: '0', fee_amount: '0', shipping_cost_amount: '0', adjustment_amount: '-5000' }] } });
    }
    if (url.pathname === '/finance/202501/statements/ST2/statement_transactions')
      // 202501 风格的嵌套字段，测试按名字查找
      return send({ code: 0, message: 'success', data: { next_page_token: '', statement_transactions: [{ id: 'T5', type: 'ORDER', order_id: 'O3', currency: 'IDR',
        settlement_amount: '80000', revenue_amount: '100000', fee_tax_amount: '-15000', shipping_cost_amount: '-5000', adjustment_amount: '0',
        fee_tax_breakdown: { fee: { platform_commission_amount: '-8000', affiliate_commission_amount: '-5000', transaction_fee_amount: '-2000' } } }] } });
    // 售后：两笔退货退款（一笔已完成、一笔处理中），一笔取消申请
    if (url.pathname === '/return_refund/202309/returns/search') {
      const t0 = now() - 2 * 86400;
      return send({ code: 0, message: 'success', data: { next_page_token: '', return_orders: [
        { return_id: 'R1', order_id: 'O4', return_type: 'RETURN_AND_REFUND', return_status: 'RETURN_OR_REFUND_REQUEST_COMPLETE', return_reason_text: 'Wrong item sent', role: 'BUYER',
          create_time: t0, update_time: t0 + 3600, refund_amount: { currency: 'IDR', refund_total: '140000', refund_subtotal: '140000', refund_shipping_fee: '0' },
          return_line_items: [{ order_line_item_id: 'O4-1', sku_id: 'sku1', refund_amount: { currency: 'IDR', refund_total: '140000' } }] },
        { return_id: 'R2', order_id: 'O5', return_type: 'REFUND', return_status: 'RETURN_OR_REFUND_REQUEST_PENDING', return_reason_text: 'Damaged packaging', role: 'BUYER',
          create_time: t0, update_time: t0 + 60, refund_amount: { currency: 'IDR', refund_total: '50000' },
          return_line_items: [{ order_line_item_id: 'O5-1', sku_id: 'sku1', refund_amount: { currency: 'IDR', refund_total: '50000' } }] },
      ] } });
    }
    if (url.pathname === '/return_refund/202309/cancellations/search')
      return send({ code: 0, message: 'success', data: { next_page_token: '', cancellations: [
        { cancel_id: 'C1', order_id: 'O6', cancel_type: 'BUYER_CANCEL', cancel_status: 'CANCELLATION_REQUEST_COMPLETE', cancel_reason_text: 'Changed my mind', role: 'BUYER',
          create_time: now() - 86400, update_time: now() - 86000, refund_amount: { currency: 'IDR', refund_total: '150000' }, cancel_line_items: [{ order_line_item_id: 'O6-1', sku_id: 'sku1' }] },
      ] } });
    // 商品：一个商品两个 SKU（sku1 有销量，sku2 库存少）；改价 / 改库存 / 上下架会改这里的状态
    // 数据分析：自营视频（官方号 1 条、营销号 2 条，播放随日期变化）、直播 1 场（开播在该日 19:05 WIB）
    if (url.pathname === '/analytics/202509/shop_videos/performance') {
      const d = Number(q.start_date_ge.slice(8, 10));
      const mk = (id, u, views, gmv, orders) => ({ id, username: u, title: `video ${id} #merrygift`, video_post_time: '2026-11-10 12:00:00', duration: 20, views, gmv: { amount: String(gmv), currency: 'IDR' }, sku_orders: orders, items_sold: orders, avg_customers: orders, click_through_rate: '0.0500', products: [{ id: 'p1', name: 'Gift Box Parfum' }] });
      const list = q.account_type === 'OFFICIAL_ACCOUNTS' ? [mk('V1', 'merrygift_id', 100 + d, 140000, 1)]
        : q.account_type === 'MARKETING_ACCOUNTS' ? [mk('V2', 'layerfusiondaily', d > 20 ? 5 : 400, 0, 0), mk('V3', 'layerfusionstudio', 0, 0, 0)]
        : q.account_type === 'AFFILIATE_ACCOUNTS' ? [{ ...mk('77' + q.start_date_ge.replace(/-/g, ''), 'kokoparfum', 5000 + d, 250000, 2), video_post_time: `${q.start_date_ge} 18:30:00` }] : [];
      return send({ code: 0, message: 'success', data: { latest_available_date: q.start_date_ge, next_page_token: '', total_count: list.length, videos: list } });
    }
    if (url.pathname === '/analytics/202509/shop_lives/performance') {
      const st = Math.floor(Date.parse(`${q.start_date_ge}T19:05:00+07:00`) / 1000);
      return send({ code: 0, message: 'success', data: { next_page_token: '', total_count: 1, live_stream_sessions: [
        { id: 'L' + q.start_date_ge, username: 'merrygift_id', title: 'Unbox A merry Day', start_time: String(st), end_time: String(st + 7200),
          interaction_performance: { viewers: 300, views: 400, product_impressions: 1500, product_clicks: 90, click_through_rate: '6.00%', avg_viewing_duration: '40', comments: 20, likes: 900, new_followers: 4 },
          sales_performance: { gmv: { amount: '280000', currency: 'IDR' }, sku_orders: 2, items_sold: 2, customers: 2, click_to_order_rate: '2.22%' } },
      ] } });
    }
    if (url.pathname === '/product/202309/products/p1' && req.method === 'GET')
      return send({ code: 0, message: 'success', data: { id: 'p1', title: 'Gift Box Parfum', description: '<p>Wangi tahan lama</p><img src="https://example.com/d1.jpg">', main_images: [{ urls: ['https://example.com/m1.jpg'] }],
        category_chains: [{ local_name: 'Pewangi' }], product_attributes: [], skus: [{ sales_attributes: [{ name: 'Size', value_name: '30 mL' }], price: { tax_exclusive_price: '150000' } }] } });
    if (url.pathname === '/product/202502/products/search')
      return send({ code: 0, message: 'success', data: { next_page_token: '', total_count: 1, products: [
        { id: 'p1', title: 'Gift Box Parfum', status: prod.status, create_time: now() - 90 * 86400, update_time: prod.updated, audit: { status: prod.status === 'PENDING' ? 'AUDITING' : 'APPROVED' },
          skus: [
            { id: 'sku1', seller_sku: 'GB-30', sales_attributes: [{ name: 'Size', value_name: '30 mL' }], price: { currency: 'IDR', tax_exclusive_price: prod.price.sku1, sale_price: String(Math.min(140000, Number(prod.price.sku1))) }, inventory: prod.inv.sku1 },
            { id: 'sku2', seller_sku: 'GB-10', sales_attributes: [{ name: 'Size', value_name: '10 mL' }], price: { currency: 'IDR', tax_exclusive_price: prod.price.sku2, sale_price: prod.price.sku2 }, inventory: prod.inv.sku2 },
          ] },
      ] } });
    if (url.pathname === '/product/202309/products/p1/prices/update' && req.method === 'POST') {
      const b = JSON.parse(body);
      calls.writes = [...(calls.writes ?? []), { path: url.pathname, ...b }];
      // 价格 13 → 模拟 TikTok 拒绝；价格 7 → 模拟断线（非 JSON）
      if (b.skus.some((x) => x.price.amount === '13')) return send({ code: 12052048, message: 'price out of allowed range' });
      if (b.skus.some((x) => x.price.amount === '7')) { res.statusCode = 502; return res.end('bad gateway'); }
      for (const x of b.skus) prod.price[x.id] = x.price.amount;
      prod.updated = now();
      return send({ code: 0, message: 'success', data: {} });
    }
    if (url.pathname === '/product/202309/products/p1/inventory/update' && req.method === 'POST') {
      const b = JSON.parse(body);
      calls.writes = [...(calls.writes ?? []), { path: url.pathname, ...b }];
      for (const x of b.skus) for (const w of x.inventory) { const cur = prod.inv[x.id].find((y) => y.warehouse_id === w.warehouse_id); if (cur) cur.quantity = w.quantity; }
      prod.updated = now();
      return send({ code: 0, message: 'success', data: {} });
    }
    if ((url.pathname === '/product/202309/products/activate' || url.pathname === '/product/202309/products/deactivate') && req.method === 'POST') {
      const b = JSON.parse(body);
      calls.writes = [...(calls.writes ?? []), { path: url.pathname, ...b }];
      prod.status = url.pathname.endsWith('/activate') ? 'PENDING' : 'SELLER_DEACTIVATED';
      prod.updated = now();
      return send({ code: 0, message: 'success', data: { errors: [] } });
    }
    if (url.pathname === '/affiliate_seller/202410/orders/search')
      return send({
        code: 0,
        message: 'success',
        data: {
          orders: [
            {
              id: 'O2',
              create_time: now() - 2000,
              skus: [{ sku_id: 'sku1', product_id: 'p1', creator_username: 'kreator_a', content_type: 'VIDEO', content_id: 'v123', commission_rate: '1000', quantity: 1, price: { amount: '140000', currency: 'IDR' }, estimated_paid_commission: { amount: '14000', currency: 'IDR' } }],
            },
          ],
          next_page_token: '',
        },
      });
    if (url.pathname === '/affiliate_seller/202608/marketplace_creators/search') {
      // 关键词 rlcreator：前 4 次返回频率限制（ttsCall 自带 3 次重试会被耗尽），之后正常
      if (body.includes('rlcreator') && (calls.rl = (calls.rl ?? 0) + 1) <= 4) return send({ code: 36009002, message: 'Too many requests. This app has exceeded a shared app-group rate limit.' });
      const b = JSON.parse(body || '{}');
      const all = [
        { username: 'Alpha.One', nickname: 'Alpha', creator_open_id: 'OPEN_alpha', follower_count: 52000, gmv: { currency: 'USD', amount: '1530.20' }, video_gmv: { currency: 'USD', amount: '1200' }, live_gmv: { currency: 'USD', amount: '330.2' }, creator_profile: { creator_level: 3, pps_score: '4.1' } },
        { username: 'gamma_3', nickname: 'Gamma', creator_open_id: 'OPEN_gamma', follower_count: 8000, gmv: { currency: 'USD', amount: '90' }, creator_profile: { creator_level: 1 } },
      ];
      calls.market = (calls.market ?? 0) + 1;
      calls.lastSearch = b;
      // 关键词 bulk：45 个达人分 3 页，GMV 0..440 美元、等级 1..4 轮换，用来测批量
      if (b.keyword === 'bulk') {
        const pg = Number(q.page_token || 0);
        const gen = Array.from({ length: 45 }, (_, i) => ({ username: `bulk_${i}`, nickname: `Bulk ${i}`, creator_open_id: `OPEN_bulk_${i}`, follower_count: 1000 * (i + 1), gmv: { currency: 'USD', amount: String(i * 10) }, video_gmv: { currency: 'USD', amount: String(i * 8) }, avg_ec_video_view_count: i * 30, creator_profile: { creator_level: (i % 4) + 1 } }));
        return send({ code: 0, message: 'success', data: { creators: gen.slice(pg, pg + 20), search_key: 'SKB', next_page_token: pg + 20 < 45 ? String(pg + 20) : '' } });
      }
      const list = b.keyword ? all.filter((x) => x.username.toLowerCase().includes(String(b.keyword).toLowerCase())) : all;
      return send({ code: 0, message: 'success', data: { creators: list, search_key: 'SK1', next_page_token: '' } });
    }
    if (url.pathname === '/affiliate_seller/202608/marketplace_creators/search/filter')
      return send({ code: 0, message: 'success', data: { data: { option_list: [{ option_type: 'OPTION_LANGUAGE', options: [{ id: '1', name: 'Bahasa Indonesia' }, { id: '2', name: 'English' }] }, { option_type: 'OPTION_CREATOR_LEVEL', options: [{ id: 'L3', name: 'Lv3' }] }], sorters: [{ algorithm_id: '1', name: 'related' }, { algorithm_id: '2', name: 'gmv' }] } } });
    if (url.pathname === '/product/202309/categories')
      return send({ code: 0, message: 'success', data: { categories: [{ id: '601450', parent_id: '0', local_name: 'Kecantikan & Perawatan Pribadi' }, { id: '856208', parent_id: '601450', local_name: 'Pewangi' }, { id: '700437', parent_id: '0', local_name: 'Fashion Wanita' }] } });
    if (url.pathname === '/affiliate_seller/202608/target_collaborations/creator_promotion_details/query')
      return send({ code: 0, message: 'success', data: { data: { product_details: [{ product_base_info: { product_id: 'p1', title: 'Gift Box Parfum' }, video_count: 0, live_count: 1 }] } } });
    if (url.pathname === '/affiliate_seller/202605/target_collaborations/conflicts/check') {
      const b = JSON.parse(body);
      const hit = b.creator_open_id_list.filter((o) => o === 'OPEN_bulk_31');
      return send({ code: 0, message: 'success', data: { has_conflict: hit.length > 0, conflict_items: hit.map((o) => ({ creator_open_id: o, product_id: b.product_id_list[0], existing_collaboration_id: 'X1' })) } });
    }
    if (url.pathname === '/affiliate_seller/202607/creator_outreach/quota')
      return send({ code: 0, message: 'success', data: { data: { quota_sum: '50', quota_use: String(calls.invites ?? 0), unlimited: false } } });
    if (url.pathname === '/affiliate_seller/202508/target_collaborations' && req.method === 'POST') {
      const b = JSON.parse(body);
      calls.tc = [...(calls.tc ?? []), b];
      if (b.creator_user_open_ids.some((o) => o.startsWith('OPEN_bulk'))) {
        if (b.creator_user_open_ids.length > 50) return send({ code: 16024999, message: 'too many creators' });
        return send({ code: 0, message: 'success', data: { target_collaboration: { id: 'TCB' + calls.tc.length }, invalid_open_id_list: b.creator_user_open_ids.filter((o) => o === 'OPEN_bulk_35'), target_collaboration_conflicts: [] } });
      }
      calls.invites = (calls.invites ?? 0) + 1;
      calls.lastInvite = b;
      return send({ code: 0, message: 'success', data: { target_collaboration: { id: '7365861555575916210' }, target_collaboration_conflicts: [] } });
    }
    if (url.pathname === '/affiliate_seller/202508/sample_applications/search') {
      const b = JSON.parse(body || '{}');
      const apps = [
        { id: 'SA1', status: calls.sa1 ?? 'PENDING', is_approvable: true, commission_rate: '0.15', approve_expiration_time: now() + 86400, creator: { creator_open_id: 'OPEN_x', username: 'sample.girl', follower_count: 12000, gmv: { amount: '300', currency: 'USD' }, fulfillment_percentage: '72.5' }, product: { id: 'P1', title: 'Neon Sweetheart 30 mL', sku_name: '30 mL' } },
        { id: 'SA2', status: 'PENDING', is_approvable: false, disapprovable_reasons: ['Product out of stock'], creator: { username: 'nope_creator', follower_count: 500 }, product: { id: 'P2', title: 'Abyss Bonfire' } },
        { id: 'SA3', status: 'CONTENT_PENDING', creator: { username: 'slowpoke', follower_count: 9000 }, product: { id: 'P1', title: 'Neon Sweetheart 30 mL' }, tracking_number: 'JX1' },
      ];
      const list = b.status ? apps.filter((a) => a.status === b.status) : apps;
      return send({ code: 0, message: 'success', data: { sample_applications: list, next_page_token: '' } });
    }
    if (url.pathname.startsWith('/affiliate_seller/202507/sample_applications/') && url.pathname.endsWith('/review')) {
      const b = JSON.parse(body);
      calls.reviews = [...(calls.reviews ?? []), { path: url.pathname, ...b }];
      if (url.pathname.includes('SA1')) calls.sa1 = b.review_result === 'APPROVE' ? 'AWAITING_SHIPMENT' : 'REJECT_CANCELLED';
      return send({ code: 0, message: 'success', data: {} });
    }
    if (url.pathname === '/affiliate_seller/202412/conversations')
      return send({ code: 0, message: 'success', data: { has_more: false, conversations: [{ id: 'C1', unread_count: calls.read ? 0 : 2, username: 'alpha.one', creator_im_id: 'IM_A', avatar: '' }, { id: 'C2', unread_count: 0, username: 'stranger_x', creator_im_id: 'IM_S' }] } });
    if (url.pathname.startsWith('/affiliate_seller/202412/conversation/') && url.pathname.endsWith('/messages'))
      return send({ code: 0, message: 'success', data: { has_more: false, messages: [
        { conversation_index: '1', message_body: { id: 'M1', type: 'TEXT', content: JSON.stringify({ content: 'Halo kak, mau sample dong' }), sender_id: 'IM_A', create_time: now() - 3600 } },
        { conversation_index: '2', message_body: { id: 'M2', type: 'PRODUCT_CARD', content: JSON.stringify({ product_id: '1729' }), sender_id: 'IM_SELLER', create_time: now() - 1800 } },
      ] } });
    if (url.pathname === '/affiliate_seller/202412/conversatons/read') { calls.read = true; return send({ code: 0, message: 'success', data: {} }); }
    if (url.pathname === '/affiliate_seller/202508/conversations' && req.method === 'POST') {
      const b = JSON.parse(body);
      if (String(b.creator_open_id).startsWith('OPEN_bulk')) return send({ code: 0, message: 'success', data: { conversation_id: 'CB_' + b.creator_open_id, is_new: true, username: b.creator_open_id.replace('OPEN_', ''), creator_im_id: 'IM_B' } });
      return send({ code: 0, message: 'success', data: { conversation_id: 'C9', is_new: true, username: 'gamma_3', creator_im_id: 'IM_G' } });
    }
    if (url.pathname === '/affiliate_seller/202412/conversations/CB_OPEN_bulk_32/messages') return send({ code: 16030100, message: 'Shop has reached IM send message quota with this creator' });
    if (url.pathname.startsWith('/affiliate_seller/202412/conversations/') && url.pathname.endsWith('/messages')) { calls.sent = [...(calls.sent ?? []), JSON.parse(body)]; return send({ code: 0, message: 'success', data: { message_id: 'SENT' + (calls.sent.length) } }); }
    send({ code: 404, message: 'not mocked ' + url.pathname });
  })
  .listen(8788, () => console.log('mock tts on 8788'));
