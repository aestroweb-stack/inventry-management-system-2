"""R42 focused browser regression using fake API; no production writes."""
from pathlib import Path
from playwright.sync_api import sync_playwright
import json, os
p=Path(__file__).resolve().parents[1]/'frontend'
s=(p/'factory-studio.html').read_text().replace('<link rel="stylesheet" href="factory-studio-r34.css?v=nov30-r42">','<style>'+(p/'factory-studio-r34.css').read_text()+'</style>')
for f in ['numeric-entry-r37.js','factory-r40.js','factory-r42.js','factory-studio-r34.js']:
    v='nov30-r40' if f=='numeric-entry-r37.js' else 'nov30-r42';s=s.replace(f'<script src="{f}?v={v}"></script>','<script>'+(p/f).read_text()+'</script>')
# R44 assets are loaded by the real page; inline them in this legacy fixture too.
s=s.replace('<link rel="stylesheet" href="factory-mobile-r44.css?v=nov30-r44">','<style>'+(p/'factory-mobile-r44.css').read_text()+'</style>')
s=s.replace('<script src="factory-mobile-r44.js?v=nov30-r44"></script>','<script>'+(p/'factory-mobile-r44.js').read_text()+'</script>')
state={'revision':1,'designs':[],'catalog':{}}
for i in range(1,9):
    lot=f'LOT-{i}';b=dict(id=f'B-test{i}',display_id=f'PB-{i:06d}',date='2026-11-30',sizes=['S','M'],purchases=[dict(date='2026-11-30',supplier=f'Party {i}',lot=lot,finish='Printed',meters=20,rate=100)],issues=[],cut=None,jobs=[],qc=None,transfer=None)
    state['designs'].append(dict(id=f'D-test{i}',display_id=f'DS-{i:06d}',name=f'Design {i}',sku=f'SKU-{i}',date='2026-11-30',fabric='Cotton',finish='Printed',shade='Pink',ref='',meters=2,width=44,swatch='pink',photo='',supplier=f'Party {i}',sample_lot=lot,batches=[b]))
s=s.replace('</head>','<script>let mockState='+json.dumps(state)+''';window.fetch=async(u,o={})=>{if(u.includes('/invoice-scope'))return new Response(JSON.stringify({scope:'test:invoice'}));if(u.includes('/attachments'))return new Response(JSON.stringify({items:[]}));if(o.method==='PUT'){let next=JSON.parse(o.body);mockState={...next,revision:next.revision+1,catalog:{}}}return new Response(JSON.stringify(mockState))}</script></head>''')
out=Path(os.environ.get('MYRAA_SCREENSHOT_DIR','/tmp/myraa-r42-previews'));out.mkdir(exist_ok=True,parents=True)
with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/usr/bin/chromium'),args=['--no-sandbox']);pg=browser.new_page(viewport={'width':1440,'height':900});errors=[];pg.on('pageerror',lambda e:errors.append(str(e)));pg.set_content(s,wait_until='domcontentloaded');pg.get_by_role('heading',name='Factory overview').wait_for()
    for width in [320,390,430,768,1024,1440]:
        pg.set_viewport_size({'width':width,'height':900})
        for dark in [False,True]:
            pg.evaluate('(x)=>document.body.classList.toggle("dark",x)',dark);pg.evaluate("go('purchases');clearBatch()")
            first=pg.locator('.tablewrap tbody tr:visible').first
            assert first.get_by_role('button',name='Invoice',exact=True).count()==1
            assert first.get_by_role('button',name='View',exact=True).count()==1
            first.get_by_role('button',name='Invoice',exact=True).click();pg.get_by_role('heading',name='Fabric purchase invoice').wait_for();assert pg.get_by_text('No attachments yet.').count()==1;assert pg.locator('body').evaluate('e=>e.scrollWidth<=innerWidth+1')
            if width in [390,1440] and dark:pg.screenshot(path=str(out/f'R42_Invoice_{width}.png'))
            pg.get_by_role('button',name='Done',exact=True).click();first.get_by_role('button',name='View',exact=True).click();pg.get_by_role('heading',name='Fabric purchase details').wait_for();assert pg.get_by_text('Total amount',exact=True).count()==1;assert pg.locator('.attachment-panel').count()==0
            if width==1440 and dark:pg.screenshot(path=str(out/'R42_Purchase_View.png'))
            pg.get_by_role('button',name='Open design file',exact=True).click();pg.get_by_role('button',name='Back',exact=True).click();assert pg.evaluate('page')=='purchases'
            first.get_by_role('button',name='Edit',exact=True).click();assert pg.locator('[name=lot]').get_attribute('readonly') is not None;pg.locator('[name=rate]').fill('115');pg.get_by_role('button',name='Save record').click();pg.locator('#overlay .modal').wait_for(state='detached');assert pg.evaluate('data.some(d=>d.batches.some(b=>b.purchases.some(p=>p.rate===115)))')
            first.get_by_role('button',name='Delete',exact=True).click();btn=pg.get_by_role('button',name='Delete record');assert btn.is_disabled();pg.locator('[name=confirm]').check();assert btn.is_enabled();pg.get_by_role('button',name='Cancel',exact=True).click()
            pg.evaluate("go('lookbook')");assert pg.locator('.look:visible').count()==6;assert pg.locator('.look:visible').first.get_by_role('button',name='Edit').count()==1
    pg.evaluate("go('purchases');clearBatch()");pg.locator('.tablewrap tbody tr:visible').first.get_by_role('button',name='Delete',exact=True).click();pg.locator('[name=confirm]').check();pg.get_by_role('button',name='Delete record').click();pg.locator('#overlay .modal').wait_for(state='detached');assert pg.evaluate('data.reduce((n,d)=>n+d.batches[0].purchases.length,0)')==7
    assert not errors,errors;browser.close()
print('PASS: 12 viewport/theme combinations, invoice and view separate, edit persisted, confirmation/cancel/delete, lookbook actions, back routing and no page overflow')
