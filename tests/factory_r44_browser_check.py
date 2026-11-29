"""R44 real HTML/CSS/JS browser regression with fake seller API, no production writes."""
from pathlib import Path
from playwright.sync_api import sync_playwright
import json, os, re

ROOT=Path(__file__).resolve().parents[1]/'frontend'
OUT=Path(os.getenv('MYRAA_SCREENSHOT_DIR','/tmp/myraa-r44-previews'));OUT.mkdir(parents=True,exist_ok=True)
STATE={'revision':1,'designs':[],'catalog':{}}
for i in range(1,10):
    day=f'2026-11-{20+i:02}';lot=f'LOT-{i:02}';sku=f'MYRAA-LONG-SKU-DESIGN-{i:02}'
    batch=dict(id=f'B-test{i}',display_id=f'PB-{i:06}',date=day,sizes=['S','M'],purchases=[dict(date=day,supplier='Demo Fabric Supplier',lot=lot,finish='Printed',meters=20,rate=100)],issues=[],cut=None,jobs=[],qc=None,transfer=None)
    STATE['designs'].append(dict(id=f'D-test{i}',display_id=f'DS-{i:06}',name=f'Cotton Kurta {i:02}' if i!=9 else 'Embroidered Festive Collection with Long Design Name',sku=sku,date=day,fabric='Cotton',finish='Printed',shade='Rose',ref='',meters=2,width=44,swatch='pink',photo='',supplier='Demo Textile Supplier',sample_lot=lot,batches=[batch] if i!=8 else []))

def check_overflow(page):
    assert page.evaluate('document.documentElement.scrollWidth<=innerWidth+1'),page.viewport_size
    assert page.evaluate('document.body.scrollWidth<=innerWidth+1'),page.viewport_size

def check_dates(page, expected='Any date'):
    for name in ['from','to']:
        field=page.locator(f'.r44-date-control:has(input[name={name}])')
        assert field.count()==1
        assert field.locator('.r44-date-display').text_content()==expected
        assert field.bounding_box()['height']==44
        assert field.bounding_box()['width']>=110,field.bounding_box()
        assert field.locator('.r44-date-display').evaluate('e=>e.scrollWidth<=e.clientWidth+1')

def main():
  with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/usr/bin/chromium'),args=['--no-sandbox'])
    count=0
    for width in [320,360,390,430,768,1024,1440]:
      for dark in [False,True]:
        mobile=width<=600
        ctx=browser.new_context(viewport={'width':width,'height':850},is_mobile=mobile,has_touch=mobile,device_scale_factor=1,reduced_motion='reduce')
        page=ctx.new_page();errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
        html=(ROOT/'factory-studio.html').read_text()
        html=re.sub(r'<link rel="stylesheet" href="(?:/app/)?([^"?]+)\?[^"]+">',lambda m:'<style>'+(ROOT/m[1]).read_text()+'</style>',html)
        html=re.sub(r'<script src="(?:/app/)?([^"?]+)\?[^"]+"(?: defer)?></script>',lambda m:'<script>'+(ROOT/m[1]).read_text()+'</script>',html)
        mock="""<script>let mockState="""+json.dumps(STATE)+""";window.fetch=async(u,o={})=>{if(u.includes('/attachments'))return new Response(JSON.stringify({items:[]}));if(u.includes('/invoice-scope'))return new Response(JSON.stringify({scope:'test:invoice'}));if(o.method==='PUT'){mockState={...JSON.parse(o.body),catalog:{},revision:mockState.revision+1}}return new Response(JSON.stringify(mockState))}</script>"""
        html=html.replace('</head>',mock+'</head>')
        page.set_content(html,wait_until='domcontentloaded');page.get_by_role('heading',name='Factory overview').wait_for()
        page.evaluate('(d)=>{document.body.classList.toggle("dark",d);document.documentElement.dataset.theme=d?"dark":"light"}',dark)
        check_dates(page);check_overflow(page)
        page.locator('[name=from]').fill('2026-11-21');page.locator('[name=to]').fill('2026-11-29')
        assert page.locator('.r44-date-control:has(input[name=from]) .r44-date-display').text_content()=='21 Nov 2026'
        assert page.locator('.r44-date-control:has(input[name=to]) .r44-date-display').text_content()=='29 Nov 2026'
        page.locator('[name=to]').blur();page.locator('[data-clear]').click();check_dates(page)
        cards=page.locator('.look:visible');assert cards.count()==3
        first=cards.first;assert first.locator('time').inner_text()=='29 Nov 2026'
        if mobile:
          assert page.locator('.lookgrid').first.evaluate('e=>getComputedStyle(e).gridTemplateColumns.split(" ").length')==1
          for label in ['View','Edit','Delete']:
            btn=first.get_by_role('button',name=label,exact=True);box=btn.bounding_box();assert box['width']>=44 and box['height']>=44,(width,label,box)
            assert btn.get_attribute('aria-label')==label
          assert first.get_by_role('button',name='View').bounding_box()['y']==first.get_by_role('button',name='Edit').bounding_box()['y']
        else:assert first.get_by_role('button',name='View').locator('span').evaluate('e=>e.getBoundingClientRect().width')>1
        if width==390:
          page.locator('.r40-tools').screenshot(path=str(OUT/f'R44_Dates_{"dark" if dark else "light"}.png'))
          page.locator('.lookgrid').first.screenshot(path=str(OUT/f'R44_Recent_{"dark" if dark else "light"}.png'))
        page.locator('.lookgrid + .r40-pager button').last.click();assert page.locator('.look:visible').count()==3
        page.evaluate("go('lookbook')");assert page.locator('.look:visible').count()==6
        page.locator('[name=from]').fill('2026-11-29');assert page.locator('.look:visible').count()==1
        page.locator('[data-clear]').click();first=page.locator('.look:visible').first;first.get_by_role('button',name='Edit',exact=True).click()
        date=page.locator('#modalform [name=date]');assert date.input_value()=='2026-11-21'
        assert page.locator('#modalform .r44-date-display').text_content()=='21 Nov 2026'
        date.fill('2026-11-22');assert page.locator('#modalform .r44-date-display').text_content()=='22 Nov 2026'
        assert page.evaluate("new FormData(document.getElementById('modalform')).get('date')")=='2026-11-22'
        page.get_by_role('button',name='Cancel',exact=True).click()
        page.locator('.look:visible').first.get_by_role('button',name='View',exact=True).click();page.get_by_role('button',name='Back',exact=True).click();assert page.evaluate('page')=='lookbook'
        page.evaluate("go('history')");page.locator('[name=from]').fill('2026-11-29');assert page.locator('.tablewrap').first.locator('tbody tr:visible').count()==1
        assert page.locator('.r44-date-control:has(input[name=from]) .r44-date-display').text_content()=='29 Nov 2026';page.locator('[data-clear]').click()
        page.evaluate("go('purchases');clearBatch()")
        row=page.locator('.tablewrap tbody tr:visible').first;row.get_by_role('button',name='View',exact=True).click();page.get_by_role('heading',name='Fabric purchase details').wait_for();page.get_by_role('button',name='Back',exact=True).click()
        row.get_by_role('button',name='Delete',exact=True).click();assert page.get_by_role('button',name='Delete record').is_disabled();page.get_by_role('button',name='Cancel',exact=True).click()
        for stage in ['issue','cutting','jobs','qc','transfer']:
          page.evaluate(f"go('{stage}');clearBatch()");check_dates(page);check_overflow(page)
        assert not errors,errors;count+=1;ctx.close();print(f'PASS {width}px {"dark" if dark else "light"}',flush=True)
    browser.close()
    print(f'PASS {count} viewport/theme combinations; native dates, filters, pagination, card actions, modal values and overflow')
if __name__=='__main__':main()
