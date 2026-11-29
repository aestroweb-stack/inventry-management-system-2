"""Chromium smoke: interaction motion and accessibility; no external requests."""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright
root=Path(__file__).resolve().parents[1]/'frontend'
css=(root/'motion-r43.css').read_text();js=(root/'motion-r43.js').read_text()
html=f'''<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>{css}body{{margin:0;padding:10px}}.view:not(.is-active){{display:none}}button{{min-height:40px}}[role=dialog]{{position:fixed;inset:20% 10%;background:white}}</style><body><nav><button id="nav">Factory Studio</button></nav><main id="stage"><section class="view is-active" id="view-dashboard"><header class="view-head">Inventory</header></section><section class="view" id="view-factory"><header class="view-head">Factory Studio</header><button id="open">View</button><input id="search"></section></main><script>{js}</script><script>document.querySelector('#nav').onclick=()=>{{document.querySelector('#view-dashboard').classList.remove('is-active');document.querySelector('#view-factory').classList.add('is-active')}};document.querySelector('#open').onclick=()=>{{let d=document.createElement('div');d.setAttribute('role','dialog');d.textContent='Invoice';document.body.append(d)}};</script>'''
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/usr/bin/chromium'),args=['--no-sandbox'])
 for mode in ('no-preference','reduce'):
  for width in (320,390,430,768,1024,1440):
   pg=b.new_page(viewport={'width':width,'height':900},reduced_motion=mode);errors=[];pg.on('pageerror',lambda e:errors.append(str(e)));pg.set_content(html)
   pg.click('#nav');pg.wait_for_timeout(45)
   got=pg.locator('#view-factory .view-head').evaluate('(e)=>getComputedStyle(e).animationName');assert (got=='r43-view-enter')==(mode=='no-preference'),(width,mode,got)
   pg.locator('#search').fill('SKU');assert pg.locator('#search').input_value()=='SKU'
   pg.click('#open');pg.wait_for_timeout(45)
   got=pg.locator('[role=dialog]').evaluate('(e)=>getComputedStyle(e).animationName');assert (got=='r43-dialog-enter')==(mode=='no-preference'),(width,mode,got)
   pg.wait_for_timeout(300);assert pg.locator('[role=dialog]').evaluate('(e)=>getComputedStyle(e).animationName')=='none';assert pg.evaluate('document.documentElement.scrollWidth <= innerWidth+1');assert not errors,errors
   pg.close()
 b.close()
print('PASS: 12 viewport/reduced-motion combinations; view motion, modal motion, search usability and no horizontal overflow (isolated fixture).')
