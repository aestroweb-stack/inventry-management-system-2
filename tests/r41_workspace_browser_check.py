"""Targeted browser regression against real R41 reorder markup/functions and startup code.
Mocked API and synthetic conflicting legacy CSS; not full authenticated app E2E.
"""
from pathlib import Path
import re, os
from playwright.sync_api import sync_playwright
p=Path(__file__).resolve().parents[1]/'frontend'
html=(p/'index.html').read_text();js=(p/'app.js').read_text();css=(p/'r41-workspace.css').read_text();startup=(p/'r41-workspace.js').read_text()
reorder=re.search(r'<section id="view-reorder".*?</section>',html,re.S)[0]
boot=re.search(r'<div id="r41-startup".*?</div></div>',html,re.S)[0]
critical=re.search(r'<style>html\.r41-booting.*?</style>',html,re.S)[0]
logic=js[js.index('let reorderPart ='):js.index('\n// ',js.index('async function loadReorderList()'))]
mock='''const $=id=>document.getElementById(id),API='/api',esc=s=>String(s),debounce=fn=>fn;let total=13,fail=false;async function getJSON(url){if(fail)throw Error('mock failure');let p=new URL(url,'http://localhost').searchParams,offset=+p.get('offset'),limit=+p.get('limit'),n=p.get('part')==='MISSING'?0:total;return {total:n,offset,limit,items:Array.from({length:Math.max(0,Math.min(limit,n-offset))},(_,i)=>({sku:'DEMO-'+(offset+i+1),size:'M',current_stock:2,ordered_qty:5,dispatched_qty:1,required_qty:3}))}}'''
page=f'''<!doctype html><html class="r41-booting"><head><meta name="viewport" content="width=device-width,initial-scale=1">{critical}<style>body{{margin:0;font:14px Arial;background:#eef5f0;color:#153c32}}#shell{{padding:16px}}.view-head{{display:flex;align-items:stretch}}.reorder-part{{min-height:260px;height:260px}}.reorder-actions{{min-height:260px}}.grid{{min-width:700px;width:100%;border-collapse:collapse}}td,th{{padding:8px;border-bottom:1px solid #dbe8df}}.btn-primary{{background:#08785e;color:white;border-radius:10px}}.pager{{display:flex}}{css}</style></head><body>{boot}<div id="shell" inert><button id="workspace-user-profile" disabled aria-busy="true">Account</button>{reorder}</div><script>{startup}</script><script>{mock}\n{logic}</script></body></html>'''
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/usr/bin/chromium'),args=['--no-sandbox']);pg=b.new_page();errs=[];pg.on('pageerror',lambda e:errs.append(str(e)));pg.set_content(page,wait_until='domcontentloaded')
 assert pg.locator('#r41-startup').is_visible() and not pg.locator('#shell').is_visible();pg.evaluate("window.dispatchEvent(new CustomEvent('myraa:account')); ");assert pg.locator('#r41-startup').is_visible();pg.evaluate("document.querySelector('#workspace-user-profile').disabled=false;document.querySelector('#workspace-user-profile').removeAttribute('aria-busy')");pg.locator('#shell').wait_for(state='visible');assert pg.locator('#r41-startup').count()==0;assert pg.locator('#shell').get_attribute('inert') is None
 for theme in ['light','dark']:
  pg.evaluate('(theme)=>document.documentElement.dataset.theme=theme',theme)
  for width in [320,390,430,768,1024,1440]:
   pg.set_viewport_size({'width':width,'height':844});pg.evaluate('total=13;reorderPage.offset=0;reorderPart="";loadReorderList()');assert pg.locator('#reorder-part').bounding_box()['height']==44;assert pg.locator('#reorder-body tr').count()==6;assert pg.locator('#reorder-pager').is_visible();assert pg.evaluate('document.documentElement.scrollWidth<=innerWidth+1'),(width,theme)
   pg.locator('#reorder-next').click();assert pg.locator('#reorder-page-info').inner_text()=='7–12 of 13 sizes';pg.locator('#reorder-next').click();assert pg.locator('#reorder-body tr').count()==1;assert pg.locator('#reorder-next').is_disabled();pg.locator('#reorder-part').fill('missing');assert pg.locator('#reorder-empty').is_visible();assert not pg.locator('#reorder-table').is_visible() and not pg.locator('#reorder-pager').is_visible() and not pg.locator('#reorder-note').is_visible();pg.locator('#reorder-part').fill('');pg.evaluate('loadReorderList()');assert pg.locator('#reorder-body tr').count()==6
 pg.evaluate('fail=true;loadReorderList()');assert 'Could not load' in pg.locator('#reorder-empty').inner_text();assert not pg.locator('#reorder-table').is_visible();assert not errs,errs
 print('PASS: startup identity/photo gate; 12 viewport/theme combinations; 44px search, pagination, empty/error states, no viewport overflow (isolated mocked view).');b.close()
