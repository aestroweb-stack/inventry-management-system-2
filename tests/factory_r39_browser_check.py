"""Responsive and manual batch selection checks (mocked authenticated API)."""
from pathlib import Path
from playwright.sync_api import sync_playwright
import json, os, tempfile
p=Path(__file__).resolve().parents[1]/'frontend'
out=Path(os.environ.get('MYRAA_SCREENSHOT_DIR') or tempfile.mkdtemp(prefix='myraa-r39-'))
out.mkdir(exist_ok=True,parents=True)
s=(p/'factory-studio.html').read_text().replace('<link rel="stylesheet" href="factory-studio-r34.css?v=nov29-r39">','<style>'+(p/'factory-studio-r34.css').read_text()+'</style>')
for f in ['numeric-entry-r37.js','factory-studio-r34.js']:
 s=s.replace(f'<script src="{f}?v=nov29-r39"></script>','<script>'+(p/f).read_text()+'</script>')
# Six realistic mock records, including completed cutting/QC without transfer.
state={'revision':1,'designs':[]}
for i in range(1,7):
 day='2026-11-29';lot=f'DEMO-{i}';b=dict(id=f'B-test{i}',display_id=f'PB-{i:06d}',date=day,sizes=['28','30','32'],purchases=[dict(date=day,supplier='Fabric Party',lot=lot,finish='Printed',meters=300,rate=100)],issues=[dict(date=day,master='Master',lot=lot,meters=300)],cut=dict(date=day,master='Master',meters=300,consumption=1.5,waste=0,ratio=[2,3,2],actual=[60,80,60]),jobs=[dict(date=day,worker='Worker',operation='Stitching',qty=200,rate=65)],qc=dict(accepted=[60,79,60],rejected=[0,1,0],extra=200),transfer=None)
 state['designs'].append(dict(id=f'D-test{i}',display_id=f'DS-{i:06d}',name=f'Sample design {i}',sku='',date=day,fabric='Cotton',finish='Printed',shade='Pink',ref='',meters=2,width=44,swatch='pink',photo='',supplier='Fabric Party',sample_lot=lot,batches=[b]))
s=s.replace('</head>', '<script>let mockState='+json.dumps(state)+''';window.fetch=async(u,o={})=>{if(u.includes('/invoice-scope'))return new Response(JSON.stringify({scope:'test:invoice'}));if(u.includes('/attachments'))return new Response(JSON.stringify({items:[]}));if(o.method==='PUT'){mockState=JSON.parse(o.body);mockState.revision++}return new Response(JSON.stringify(mockState))}</script></head>''')
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox']);pg=b.new_page(viewport={'width':1440,'height':900});errors=[];pg.on('pageerror',lambda e:errors.append(str(e)));pg.set_content(s,wait_until='domcontentloaded');pg.get_by_role('heading',name='Factory overview').wait_for()
 stages=['purchases','issue','cutting','jobs','qc','transfer']
 for width in [320,390,430,768,1024,1440,1920,3840]:
  pg.set_viewport_size({'width':width,'height':844 if width<1000 else 900})
  for stage in stages:
   pg.evaluate('go("dashboard");go('+json.dumps(stage)+')');assert pg.locator('.batch-selection b').inner_text()=='Select design / production batch',stage;assert pg.get_by_role('button',name='Open Lookbook',exact=True).count()==0
   pg.locator('.batch-dropdown summary').click();pg.locator('.batch-search').fill('PB-000006');assert pg.locator('.batch-option:visible').count()==1
   assert pg.locator('.batch-search').bounding_box()['height']<=48
   assert pg.locator('body').evaluate('e=>e.scrollWidth<=innerWidth+1'),(width,stage,'open')
   if width==390 and stage=='purchases':pg.screenshot(path=str(out/'MYRAA_R39_Mobile_Search.png'))
   pg.locator('.batch-option:visible').click();assert pg.locator('.batch-selection b').inner_text()=='Sample design 6';assert pg.locator('body').evaluate('e=>e.scrollWidth<=innerWidth+1'),(width,stage,'selected')
   pg.get_by_role('button',name='View design file →',exact=True).click();assert pg.evaluate('activeFactoryPage()')==stage;assert pg.locator('#nav .nav.active').inner_text().strip().endswith({'purchases':'Fabric Purchasing','issue':'Fabric Issue','cutting':'Cutting & Planning','jobs':'Stitching & Job Work','qc':'Finishing & QC','transfer':'Inventory Transfer'}[stage]);assert pg.locator('body').evaluate('e=>e.scrollWidth<=innerWidth+1');assert pg.get_by_role('button',name='← Lookbook',exact=True).count()==0;assert pg.get_by_role('button',name='Open Lookbook',exact=True).count()==0;pg.get_by_role('button',name='← Back',exact=True).click();assert pg.evaluate('page')==stage;assert pg.locator('.batch-selection b').inner_text()=='Sample design 6';pg.get_by_role('button',name='Clear',exact=True).click();assert pg.locator('.batch-selection b').inner_text()=='Select design / production batch'
  pg.evaluate("go('history')");assert pg.get_by_role('button',name='Open Lookbook',exact=True).count()==0;pg.evaluate("openDesign('D-test6','B-test6')");assert pg.evaluate('activeFactoryPage()')=='history';assert pg.get_by_text('Fabric purchases',exact=True).count()==1;assert pg.get_by_text('Master issues',exact=True).count()==1;assert pg.get_by_text('Worker job records',exact=True).count()==1
  assert pg.get_by_text('Cost & inventory transfer',exact=True).count()==1;assert pg.locator('body').evaluate('e=>e.scrollWidth<=innerWidth+1'),(width,'detail')
  if width==1440:pg.screenshot(path=str(out/'MYRAA_R39_Design_View.png'),full_page=True)
  if width==390:pg.screenshot(path=str(out/'MYRAA_R39_Mobile_Design.png'),full_page=True)
 pg.set_viewport_size({'width':1440,'height':900});pg.evaluate("go('dashboard');document.body.classList.add('dark');document.documentElement.dataset.theme='dark'");pg.screenshot(path=str(out/'MYRAA_R39_Dark_Overview.png'))
 assert pg.get_by_role('button',name='Lookbook',exact=True).count()==0;assert not errors,errors;print('PASS: 8 widths × 6 stage selectors, blank defaults, ID search, clear, compact input, full design detail, source-aware back navigation, no Lookbook shortcuts, no horizontal page overflow.');print(out);b.close()
