"""R40 browser checks with mocked seller-scoped API. Run with Playwright + Chromium."""
from pathlib import Path
from playwright.sync_api import sync_playwright
import json, os, tempfile
p=Path(__file__).resolve().parents[1]/'frontend'
out=Path(os.environ.get('MYRAA_SCREENSHOT_DIR') or tempfile.mkdtemp(prefix='myraa-r40-'));out.mkdir(exist_ok=True,parents=True)
s=(p/'factory-studio.html').read_text().replace('<link rel="stylesheet" href="factory-studio-r34.css?v=nov30-r42">','<style>'+(p/'factory-studio-r34.css').read_text()+'</style>')
for f in ['numeric-entry-r37.js','factory-r40.js','factory-r42.js','factory-studio-r34.js']:
 s=s.replace(f'<script src="{f}?v={"nov30-r40" if f=="numeric-entry-r37.js" else "nov30-r42"}"></script>','<script>'+(p/f).read_text()+'</script>')
# R44 assets are loaded by the real page; inline them in this legacy fixture too.
s=s.replace('<link rel="stylesheet" href="factory-mobile-r44.css?v=nov30-r44">','<style>'+(p/'factory-mobile-r44.css').read_text()+'</style>')
s=s.replace('<script src="factory-mobile-r44.js?v=nov30-r44"></script>','<script>'+(p/'factory-mobile-r44.js').read_text()+'</script>')
state={'revision':1,'designs':[],'catalog':{}}
for i in range(1,16):
 day='2026-11-29' if i!=15 else '2026-11-30';lot=f'DEMO-{i}';sku=f'SKU-{i:02}'
 b=dict(id=f'B-test{i}',display_id=f'PB-{i:06d}',date=day,sizes=['S','M','L','XL'],purchases=[dict(date=day,supplier=f'Purchase Party {i}',lot=lot,finish='Printed',meters=20,rate=100)],issues=[dict(date=day,master='Master',lot=lot,meters=16)],cut=dict(date=day,master='Master',meters=15,consumption=1.5,waste=0,ratio=[2,3,3,2],actual=[2,3,3,2]),jobs=[dict(date=day,worker='Worker',operation='Stitching',qty=10,rate=65)],qc=dict(date=day,accepted=[2,3,3,2],rejected=[0,0,0,0],extra=50),transfer=None)
 state['catalog'][sku]={'name':f'Catalog Product {i:02}','party':f'Vendor {i:02}'}
 state['designs'].append(dict(id=f'D-test{i}',display_id=f'DS-{i:06d}',name=f'Design {i:02}',sku=sku,date=day,fabric='Cotton',finish='Printed',shade='Pink',ref='',meters=2,width=44,swatch='pink',photo='',supplier=f'Sample Party {i:02}',sample_lot=lot,batches=[b]))
s=s.replace('</head>', '<script>let mockState='+json.dumps(state)+''';window.fetch=async(u,o={})=>{if(u.includes('/export?')){window.exportURL=u;return new Response('test export')};if(u.includes('/attachments'))return new Response(JSON.stringify({items:[]}));if(u.includes('/invoice-scope'))return new Response(JSON.stringify({scope:'test:invoice'}));if(o.method==='POST'&&u.includes('/transfer')){window.transferBody=JSON.parse(o.body);return new Response(JSON.stringify(mockState))}return new Response(JSON.stringify(mockState))}</script></head>''')
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/usr/bin/chromium'),args=['--no-sandbox']);pg=b.new_page(viewport={'width':1440,'height':900});errors=[];pg.on('pageerror',lambda e:errors.append(str(e)));pg.set_content(s,wait_until='domcontentloaded');pg.get_by_role('heading',name='Factory overview').wait_for()
 assert pg.locator('.look:visible').count()==3;assert pg.locator('.activity:visible').count()==6;assert pg.locator('.tablewrap tbody tr:visible').count()==6
 pg.locator('.lookgrid + .r40-pager button').last.click();assert pg.locator('.look:visible').first.inner_text()!= ''
 for width in [320,390,430,768,1024,1440]:
  pg.set_viewport_size({'width':width,'height':844 if width<1000 else 900})
  pg.evaluate("go('history')");pg.locator('[name=q]').fill('Catalog Product 15');assert pg.locator('.tablewrap').first.locator('tbody tr:visible').count()==1;assert 'Purchase Party 15' in pg.locator('.tablewrap').first.inner_text();assert pg.get_by_text('Previously uploaded files').count()==0
  pg.locator('[name=q]').fill('');pg.locator('[name=from]').fill('2026-11-30');assert pg.locator('.tablewrap').first.locator('tbody tr:visible').count()==1;pg.locator('[data-clear]').click();assert pg.locator('.tablewrap').first.locator('tbody tr:visible').count()==6;pg.locator('.tablewrap + .r40-pager').first.locator('button').last.click();assert pg.locator('.tablewrap + .r40-pager').first.inner_text().find('7–12')>=0
  pg.evaluate("go('lookbook')");assert pg.locator('.look:visible').count()==6;pg.locator('#app .search').fill('Vendor 15');assert pg.locator('.look:visible').count()==1;pg.locator('#app .search').fill('Purchase Party 15');assert pg.locator('.look:visible').count()==1
  for stage in ['purchases','issue','cutting','jobs','qc','transfer']:
   pg.evaluate('go('+json.dumps(stage)+')');pg.locator('.batch-dropdown summary').click();assert pg.locator('.batch-option:visible').count()==6;pg.locator('.batch-search').fill('SKU-15');assert pg.locator('.batch-option:visible').count()==1;pg.locator('.batch-option:visible').click();assert pg.locator('.batch-selection b').inner_text()=='Design 15';assert pg.locator('body').evaluate('e=>e.scrollWidth<=innerWidth+1'),(width,stage)
   assert pg.locator('[data-export]').count()==1;assert pg.locator('[data-batch]').count()==1
  pg.get_by_role('button',name='Confirm stock transfer').click();check=pg.locator('[name=confirm]');assert check.bounding_box()['width']<=22;assert pg.get_by_role('button',name='Confirm transfer',exact=True).is_disabled();check.check();assert pg.get_by_role('button',name='Confirm transfer',exact=True).is_enabled();assert pg.locator('body').evaluate('e=>e.scrollWidth<=innerWidth+1');
  if width==390:pg.screenshot(path=str(out/'MYRAA_R40_Mobile_Transfer.png'))
  if width==1440:pg.screenshot(path=str(out/'MYRAA_R40_Transfer.png'))
  pg.get_by_role('button',name='Cancel').click();pg.locator('[data-batch]').click();pg.wait_for_function("window.exportURL && window.exportURL.includes('batch_id=B-test15')")
  pg.get_by_role('button',name='View design file').click();assert pg.get_by_text('Fabric purchases',exact=True).count()==1;assert pg.get_by_role('button',name='Download design Excel').count()==1;pg.get_by_role('button',name='Back',exact=True).click();assert pg.evaluate('page')=='transfer'
 pg.evaluate("go('history');r40PageState.clear();render()");pg.screenshot(path=str(out/'MYRAA_R40_History.png'),full_page=True)
 pg.set_viewport_size({'width':390,'height':844});pg.evaluate("go('dashboard');r40PageState.clear();render()");pg.screenshot(path=str(out/'MYRAA_R40_Mobile_Overview.png'),full_page=True)
 assert not errors,errors;print('PASS: six widths; overview, history, lookbook, all six stage pickers, search, date filter, transfer confirmation and export URL');print(out);b.close()
