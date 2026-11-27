# 达人联盟全流程交互测试（本地）：BD 提报 → 主管/品牌经理审批 → 合同 → 付款凭证 → 邀约 → 寄样 → 脚本初稿 → 2 条发布 → 核对 → 尾款 → 回收评价 → 完成
# 用法：npx wrangler dev --port 8787 --var TTS_API_BASE:http://127.0.0.1:8788 --var TTS_AUTH_BASE:http://127.0.0.1:8788（另开 node scripts/mock-tts.mjs），然后 python3 tests/e2e/kol_full_flow.py
# 只连本地，账号密码是本地测试用的
import re, sys, time
H = f'flow_{int(time.time())%100000}'
from playwright.sync_api import sync_playwright
B = 'http://localhost:8787'
import time as _t
RUN = str(int(_t.time()))[-7:]  # 每次运行的视频 ID 不同（同一视频只登记一条追踪）
PW = {'boss':'pass123456','sup':'pass123456','bm':'pass123456','maria':'Maria-test-2026','nasshiwa':'Nass-test-2026','rere':'Rere-test-2026'}
ok, bad = [], []
def check(name, cond, extra=''):
    (ok if cond else bad).append(f"{name}{' — '+extra if extra and not cond else ''}")
    print(('✅ ' if cond else '❌ ') + name + ('' if cond else f'  [{extra}]'), flush=True)

with sync_playwright() as p:
    br = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
    ctxs = {}
    def as_(u):
        if u not in ctxs:
            ctx = br.new_context(viewport={'width':1280,'height':900}, locale='zh-CN')
            pg = ctx.new_page()
            pg.goto(B+'/login'); pg.fill('input[name=username]', u); pg.fill('input[name=password]', PW[u]); pg.click('form button')
            pg.goto(B+'/lang/zh')
            ctxs[u] = pg
        return ctxs[u]
    def flash(pg):
        f = pg.locator('.flash')
        return f.first.inner_text().strip() if f.count() else ''
    def shot(pg, name): pg.screenshot(path=f'/tmp/e2e/shots/{name}.png', full_page=True)
    def submit(pg, action, fields=None, button=None, files=None, checks=()):
        form = pg.locator(f'form[action="{action}"]').first
        for k,v in (fields or {}).items():
            el = form.locator(f'[name="{k}"]').first
            tag = el.evaluate('e=>e.tagName')
            if tag == 'SELECT': el.select_option(str(v))
            else: el.fill(str(v))
        for k,v in (files or {}).items(): form.locator(f'input[name="{k}"]').set_input_files(v)
        for k in checks: form.locator(f'input[name="{k}"]').check()
        (form.locator(f'button[value="{button}"]') if button else form.locator('button').last).click()
        pg.wait_for_load_state('networkidle')
        return flash(pg)

    # 1) 管理员建 BD 账号
    boss = as_('boss'); boss.goto(B+'/admin/users')
    for un, dn in [('maria','Maria'),('nasshiwa','Nasshiwa'),('rere','Rere')]:
        if boss.locator(f'text={dn}').count() == 0:
            submit(boss, '/admin/users', {'username':un,'display_name':dn,'role':'bd','shop_scope':'*','password':PW[un]})
    boss.goto(B+'/admin/users'); shot(boss,'01_users')
    check('建好 3 个 BD 账号', all(boss.locator(f'text={n}').count() for n in ['Maria','Nasshiwa','Rere']))

    # 2) Maria 一步提报
    m = as_('maria'); m.goto(B+'/kol')
    nav = m.locator('.card').first.inner_text()
    check('BD 导航是 6 个标签', all(x in nav for x in ['待办','合作','达人库','寄样','私信','回收']), nav)
    msg = submit(m, '/kol/propose', {'handles':'@'+H,'shop_id':'2','kind':'video','notes':'交互测试'})
    check('Maria 提报达人', '已提报 1 个' in msg, msg); shot(m,'02_propose')
    m.goto(B+'/kol?stage=all'); href = m.locator('tr', has_text=H).locator('a[href^="/kol/c/"]').first.get_attribute('href'); C = B+href
    m.goto(C); check('合作页「下一步」等主管审核名单', '等 电商主管 审批' in m.locator('.card').nth(2).inner_text())

    # 3) 隔离：Rere 看不到 Maria 的合作
    r = as_('rere'); r.goto(B+'/kol?stage=all')
    check('Rere 看不到 Maria 的合作', r.locator('text='+H+'').count() == 0)
    r.goto(C); check('Rere 打开 Maria 合作被拒', '没有权限' in r.content())

    # 4) 主管在待办里批量通过名单
    s = as_('sup'); s.goto(B+'/kol/approvals'); shot(s,'03_sup_todo')
    row = s.locator('tr', has_text=H); row.locator('input[type=checkbox]').check()
    s.locator('form[action="/kol/approvals/batch"] button').click(); s.wait_for_load_state('networkidle')
    m.goto(C); check('名单通过 → 谈判中', '谈判中' in m.locator('h1').inner_text())

    # 5) Maria 合同 + 发票一起传（本地没有 DeepSeek，AI 审核会报错但文件要存上）
    open('/tmp/e2e/c.pdf','wb').write(b'%PDF-1.4 test'); open('/tmp/e2e/inv.png','wb').write(b'\x89PNG test')
    msg = submit(m, f'{href}/upload', files={'contract':'/tmp/e2e/c.pdf','invoice':'/tmp/e2e/inv.png'})
    m.goto(C); check('合同和发票一起上传', 'c.pdf' in m.content() and 'inv.png' in m.content())
    msg = submit(m, f'{href}/fields', {'quote':'3jt','video_count':'2','script_rounds':'1','draft_rounds':'2','delivery_date':'2026-12-20','products':'1729384756001 12','payments':'头款 50 signing\n尾款 50 published'}, checks=['need_ad_code'])
    check('保存合同要点（报价 3jt、2 条视频）', '已保存' in msg, msg)
    msg = submit(m, f'{href}/submit-contract'); check('提交合同审批', '审' in msg or msg=='', msg)
    m.goto(C); check('下一步：等品牌经理审批合同（1–5jt 档）', '品牌经理' in m.locator('.card').nth(2).inner_text(), m.locator('.card').nth(2).inner_text()[:80])

    # 6) 品牌经理审批合同；主管审批头款
    bm = as_('bm')
    def approve(pg, who, step_text):
        pg.goto(C); forms = pg.locator('#approve form', has_text=step_text)
        n = forms.count()
        for i in range(n):
            f = pg.locator('#approve form', has_text=step_text).first
            f.locator('input[name=comment]').fill('ok'); f.locator('button[value=approve]').click(); pg.wait_for_load_state('networkidle')
        return n
    check('品牌经理审批合同', approve(bm,'bm','合同审批') == 1)
    check('主管审批头款', approve(s,'sup','付款审批') == 1)
    # 7) Maria 上传头款凭证 → 主管在待办确认
    m.goto(C); pay_form = m.locator('form[action$="/paid"]').first.get_attribute('action')
    msg = submit(m, pay_form, {'payee_name':'Flow Test A','note':'BCA'}, files={'proof':'/tmp/e2e/inv.png'})
    check('Maria 上传头款凭证', '等电商主管确认' in msg, msg)
    s.goto(B+'/kol/approvals'); check('主管待办出现「待确认付款」', '待确认付款' in s.content())
    s.locator('tr', has_text=H).locator('button[value=approve]').first.click(); s.wait_for_load_state('networkidle')
    check('主管确认付款', '付款已确认' in flash(s), flash(s))

    # 8) 邀约（达人没 open_id，用手动登记）
    m.goto(C); m.locator('summary', has_text='手动').click()
    msg = submit(m, f'{href}/invite-record', {'target_collab_id':'7300000000999'})
    m.goto(C); check('登记定向邀约 → 已邀约', '已邀约' in m.locator('h1').inner_text(), m.locator('h1').inner_text())

    # 9) 寄样计划 → 品牌经理批 → 登记快递 → 签收
    msg = submit(m, f'{href}/sample-plan', {'items':'21 Neon Sweetheart 10mL × 2','note':'交互测试'})
    check('提交寄样计划', '寄样计划已提交审批' in msg, msg)
    check('品牌经理审批寄样计划', approve(bm,'bm','寄样计划') == 1)
    m.goto(C); ship = m.locator('form[action*="/sample-plan/"][action$="/ship"]').first.get_attribute('action')
    submit(m, ship, {'courier':'JNE','tracking':'JNE-FLOW-1'})
    m.goto(C); rcv = m.locator('form[action$="/receive"]').first.get_attribute('action'); submit(m, rcv)
    m.goto(C); check('样品已签收', '已签收' in m.content())

    # 10) brief → 脚本 → 品牌经理批 → 初稿 v1 v2 → 批
    for kind, body in [('brief','卖点：分层香水'),('script','前 3 秒：开箱')]:
        m.goto(C); f = m.locator('form[action$="/version"]', has=m.locator(f'input[name=kind][value={kind}]')).first
        f.locator('textarea[name=body]').fill(body); f.locator('button').click(); m.wait_for_load_state('networkidle')
    check('品牌经理审批脚本', approve(bm,'bm','脚本') == 1)
    for i in (1,2):
        m.goto(C); f = m.locator('form[action$="/version"]', has=m.locator('input[name=kind][value=draft]')).first
        f.locator('input[name=link]').fill(f'https://drive.example/draft{i}'); f.locator('button').click(); m.wait_for_load_state('networkidle')
        approve(bm,'bm','初稿')
    m.goto(C); shot(m,'04_content')
    check('下一步：贴发布链接', '贴链接' in m.locator('.card').nth(2).inner_text(), m.locator('.card').nth(2).inner_text()[:80])

    # 11) 发布 2 条 → 品牌经理核对
    for i in (1,2):
        msg = submit(m, f'{href}/publish', {'url':'https://www.tiktok.com/@'+H+f'/video/741{RUN}00000000{i}','ad_code':f'#AD-{i}'}, checks=['matches_draft','product_ok'])
        check(f'发布第 {i} 条', '已登记发布' in msg, msg)
    msg = submit(m, f'{href}/publish', {'url':'https://www.tiktok.com/@'+H+f'/video/741{RUN}000000001'}, checks=['matches_draft','product_ok']) if m.locator(f'form[action="{href}/publish"]').count() else '已全部发布，没有发布表单'
    check('重复链接被拒（或已无发布表单）', '已经登记' in msg or '没有发布表单' in msg, msg)
    m.goto(C); check('BD 页面没有自己核对的按钮', m.locator('#approve').count() == 0)
    check('品牌经理核对 2 条', approve(bm,'bm','发布核对') == 2)
    m.goto(C); check('全部核对 → 已验收', '已验收' in m.locator('h1').inner_text(), m.locator('h1').inner_text())
    # 12) 尾款
    check('主管审批尾款', approve(s,'sup','付款审批') == 1)
    m.goto(C); pay_form = m.locator('form[action$="/paid"]').first.get_attribute('action')
    submit(m, pay_form, {'payee_name':'Flow Test A'}, files={'proof':'/tmp/e2e/inv.png'})
    s.goto(B+'/kol/approvals'); s.locator('tr', has_text=H).locator('button[value=approve]').first.click(); s.wait_for_load_state('networkidle')

    # 13) 回收：问题、评价、完成
    m.goto(C); txt = m.locator('#recover').inner_text()
    check('尾款已确认', '还有' not in txt or '付款节点' not in txt, txt[-200:])
    check('评价没填时不显示「完成合作」，并列出还差什么', m.locator(f'form[action="{href}/close"]').count() == 0 and '还差评价' in txt, txt[-200:])
    submit(m, f'{href}/issue', {'category':'delay','text':'草稿晚交 1 天'})
    msg = submit(m, f'{href}/rate', {'cooperation':'4','quality':'5','punctuality':'3','rehire':'yes','comment':'整体配合好'})
    check('Maria 评价', '已评价' in msg, msg)
    bm.goto(C); msg = submit(bm, f'{href}/rate', {'cooperation':'4','quality':'4','punctuality':'4','rehire':'yes'})
    check('品牌经理评价', '已评价' in msg, msg)
    s.goto(C); check('主管（1–5jt 档）不在评价人里', s.locator(f'form[action="{href}/rate"]').count() == 0)
    m.goto(C); shot(m,'05_recover')
    msg = submit(m, f'{href}/close'); check('完成合作', '合作已完成' in msg, msg)
    m.goto(C); check('阶段：已结束', '已结束' in m.locator('h1').inner_text(), m.locator('h1').inner_text())

    # 14) 汇总页
    m.goto(B+'/kol/roi'); check('回收 → 投入产出能看到这个合作', H in m.content())
    m.goto(C); check('两条视频各有一条曲线', m.content().count('视频曲线 · #') == 2, str(m.content().count('视频曲线 · #')))
    m.goto(B+'/kol/assets'); check('素材库页面打开', '素材库' in m.content())
    m.goto(B+'/kol/approvals'); shot(m,'06_maria_todo')
    br.close()
print(f"\n通过 {len(ok)} 项，失败 {len(bad)} 项")
for b in bad: print('  ❌', b)
