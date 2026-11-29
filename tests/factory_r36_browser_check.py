from pathlib import Path
from bs4 import BeautifulSoup
from playwright.sync_api import sync_playwright
import json, re, sys
p=Path(__file__).resolve().parents[1]/'frontend'
import os, tempfile
output=Path(os.environ.get('MYRAA_R36_SCREENSHOTS') or tempfile.mkdtemp(prefix='myraa-r36-'))
output.mkdir(parents=True, exist_ok=True)
# Preserve production HTML/styles. Use srcdoc due browser navigation policy; mock authenticated API.
child=(p/'factory-studio.html').read_text().replace('<link rel="stylesheet" href="factory-studio-r34.css?v=nov29-r36">','<style>'+(p/'factory-studio-r34.css').read_text()+'</style>')
child=child.replace('<script src="factory-studio-r34.js?v=nov29-r36"></script>','<script>'+(p/'factory-studio-r34.js').read_text().replace('},location.origin)','},"*")')+'</script>')
child=child.replace('</head>', '''<script>let mockState={revision:0,designs:[]};window.fetch=async(u,o={})=>({ok:true,json:async()=>{if(u.includes('/attachments'))return {items:[]};if(o.method==='PUT'){mockState=JSON.parse(o.body);mockState.revision++}return mockState}})</script></head>''')
soup=BeautifulSoup((p/'index.html').read_text(),'html.parser')
for t in soup.find_all('script'):t.decompose()
for t in soup.find_all('link'):
 href=t.get('href','').split('?')[0].removeprefix('/app/');q=p/href
 if t.get('rel')==['stylesheet'] and q.is_file():
  st=soup.new_tag('style');st.string=q.read_text();t.replace_with(st)
 else:t.decompose()
# Parent scripts using exact logic except navigation to srcdoc and opaque test postMessage destination.
js=(p/'factory-shell-r35.js').read_text().replace('},location.origin)','},"*")').replace("frame.src='/app/factory-studio.html?v=nov29-r36'",'frame.src="about:blank";frame.srcdoc=window.testChild').replace("frame.removeAttribute('src');","{frame.removeAttribute('srcdoc');frame.removeAttribute('src')};")
parent=str(soup).replace('</body>','<script>window.testChild='+json.dumps(child).replace('</','<\\/')+';window.fetch=async()=>({ok:true,json:async()=>({designs:1,active_batches:2,purchased_meters:300,ready_pieces:198,transferred_pieces:20})});</script><script>'+js+'''</script><script>document.querySelectorAll('.rail-link[data-view]').forEach(b=>b.addEventListener('click',()=>{document.querySelectorAll('.rail-link').forEach(v=>v.classList.toggle('is-active',v===b));document.querySelectorAll('.view').forEach(v=>v.classList.toggle('is-active',v.id==='view-'+b.dataset.view));window.scrollTo(0,0);window.dispatchEvent(new CustomEvent('myraa:view',{detail:b.dataset.view}))}));document.querySelectorAll('[data-theme-toggle]').forEach(b=>b.onclick=()=>document.documentElement.dataset.theme=document.documentElement.dataset.theme==='dark'?'light':'dark');</script></body>''')
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or ('/usr/bin/chromium' if Path('/usr/bin/chromium').exists() else None),args=['--no-sandbox']); page=b.new_page(viewport={'width':1440,'height':900});errors=[];page.on('pageerror',lambda e:errors.append(str(e)));page.set_content(parent,wait_until='domcontentloaded');page.locator('[data-factory-stat="ready_pieces"]').get_by_text('198').wait_for();page.screenshot(path=str(output/'MYRAA_R36_Dashboard.png'));page.locator('#factory-summary-open').click();f=page.frame_locator('#factory-frame');f.get_by_role('heading',name='Factory overview').wait_for(timeout=5000);page.wait_for_timeout(250)
 print('frame',page.locator('#factory-frame').evaluate('e=>({h:e.clientHeight,src:e.src})'));print('errors',errors)
 page.screenshot(path=str(output/'MYRAA_R36_Factory_Light.png'));page.locator('#stage [data-theme-toggle]').first.evaluate('e=>e.click()');f.locator('body.dark').wait_for();assert f.locator('html').evaluate('e=>getComputedStyle(e).backgroundColor')=='rgb(12, 37, 34)';assert f.locator('body').evaluate('e=>getComputedStyle(e).backgroundColor')=='rgb(12, 37, 34)';assert f.get_by_text('Owner',exact=True).count()==0
 page.wait_for_timeout(350);page.screenshot(path=str(output/'MYRAA_R36_Factory_Dark.png'));page.evaluate('window.scrollTo(0,500)');page.wait_for_timeout(100);print('sticky',page.locator('.factory-nav-r35').bounding_box(), 'scroll',page.evaluate('window.scrollY'));assert page.locator('.factory-nav-r35').bounding_box()['y']>=0
 rail=page.locator('#sidebar'); nav=page.locator('#sidebar .rail-nav'); before=rail.bounding_box(); nav_before=nav.evaluate('e=>e.scrollTop');page.evaluate('window.scrollTo({top:0,behavior:"instant"})');page.wait_for_timeout(100); assert abs(rail.bounding_box()['y']-before['y'])<=1,(rail.bounding_box(),before); assert nav.evaluate('e=>e.scrollTop')==nav_before
 assert page.locator('[data-factory-page] svg').count()==9
 toggle=page.locator('#factory-nav-toggle');toggle.click();assert toggle.get_attribute('aria-expanded')=='false';assert page.locator('.factory-nav-r35').bounding_box()['width']<=70;toggle.click();assert toggle.get_attribute('aria-expanded')=='true';page.wait_for_timeout(150);print('after collapse',page.evaluate('window.scrollY'));
 page.wait_for_timeout(150);y=page.evaluate('window.scrollY');page.locator('[data-factory-page=dashboard]').click();page.wait_for_timeout(150);assert abs(page.evaluate('window.scrollY')-y)<=1
 page.locator('[data-factory-page=purchases]').click();f.get_by_role('heading',name='Fabric purchasing').wait_for();page.wait_for_timeout(200);print('short page y',page.evaluate('window.scrollY'),'prev',y,'rail',rail.bounding_box(),'nav',nav.evaluate('e=>e.scrollTop'));assert page.evaluate('window.scrollY')==0;assert abs(rail.bounding_box()['y'])<=1;assert nav.evaluate('e=>e.scrollTop')==nav_before
 page.locator('[data-factory-page=dashboard]').click();f.get_by_role('heading',name='Factory overview').wait_for();page.wait_for_timeout(150)
 for key in ['lookbook','purchases','issue','cutting','jobs','qc','transfer','history','dashboard']:
  page.locator('[data-factory-page="'+key+'"]').click();page.wait_for_function("key=>document.querySelector('[data-factory-page=\"'+key+'\"]').getAttribute('aria-current')==='page'",arg=key);assert f.locator('#app h1').count()==1
 # sample form photo preview and save on mocked backend
 f.get_by_role('button',name='+ New fabric sample').click();f.locator('#name').fill('R35 sample');f.locator('#fabric').fill('Cotton');f.locator('#shade').fill('Green');f.locator('#meters').fill('2');f.locator('#width').fill('44');f.get_by_role('button',name='Save record').click();f.get_by_role('heading',name='R35 sample').wait_for();
 page.locator('[data-factory-page="dashboard"]').click();f.get_by_role('heading',name='Factory overview').wait_for();
 for width in [320,390,430,768,1024,1440,1920,3840]:
  page.set_viewport_size({'width':width,'height':900 if width<2000 else 2160});page.wait_for_timeout(100);assert f.locator('body').evaluate('e=>e.scrollWidth<=innerWidth+1'),width;assert f.locator('main').evaluate('e=>e.getBoundingClientRect().bottom<=innerHeight+1'),width;assert page.locator('html').evaluate('e=>e.scrollWidth<=innerWidth+1'),width
  if width==390:page.screenshot(path=str(output/'MYRAA_R36_Factory_Mobile.png'));toggle.click();assert toggle.get_attribute('aria-expanded')=='false';assert not page.locator('#factory-page-select').is_visible();toggle.click();assert page.locator('#factory-page-select').is_visible();page.locator('#factory-page-select').select_option('lookbook');f.get_by_role('heading',name='Fabric sample lookbook').wait_for();page.locator('#factory-page-select').select_option('dashboard');f.get_by_role('heading',name='Factory overview').wait_for()
 print('PASS: live dashboard mocked summary, 9 navigation pages, theme canvas, no owner, sticky scroll, sample save, 8 viewport checks, mobile navigation. Errors:',errors);assert not errors,errors
 # Exercise real R36 profile renderer without authenticating to external Clerk.
 auth=(p/'clerk-auth.js').read_text();auth=auth[:auth.index('  const startup=loginPage?initLoginPage:initAppPage;')]+'window.testRefreshProfile=refreshAppProfile;})();'
 page.add_script_tag(content=auth.replace('new URL(photo,location.origin)', 'new URL(photo,"https://myraa.test")'));page.evaluate("""()=>{const orig=document.createElement.bind(document);window.testImages=[];document.createElement=(tag,...rest)=>{const e=orig(tag,...rest);if(tag==='img'){window.testImages.push(e);Object.defineProperty(e,'src',{set(v){this.dataset.testSrc=v},get(){return this.dataset.testSrc}})}return e}}""")
 assert page.locator('#workspace-user-profile').is_disabled();assert page.locator('#workspace-user-name').text_content()=='Account'
 page.evaluate("testRefreshProfile({id:1,display_name:'Test Seller',email:'seller@example.invalid',photo_url:'/api/photo'})");assert page.locator('#workspace-user-profile').is_disabled();assert page.locator('#workspace-user-name').text_content()=='Account';page.evaluate('testImages.at(-1).onload()');assert page.locator('#workspace-user-profile').is_enabled();assert page.locator('#workspace-user-name').text_content()=='Test Seller';assert page.locator('.workspace-avatar-initial img').count()==1
 page.evaluate("testRefreshProfile({id:1,display_name:'Test Seller',email:'seller@example.invalid',photo_url:'/api/photo'})");assert page.evaluate('testImages.length')==1;assert page.locator('.workspace-avatar-initial img').count()==1
 page.evaluate("testRefreshProfile({id:1,display_name:'Test Seller',email:'seller@example.invalid',photo_url:'/api/photo'},true)");assert page.locator('.workspace-avatar-initial img').count()==1;page.evaluate('testImages.at(-1).onload()');assert page.locator('.workspace-avatar-initial img').count()==1
 page.evaluate("testRefreshProfile({id:2,display_name:'Other Seller',email:'other@example.invalid',photo_url:'/api/photo2'})");assert page.locator('#workspace-user-name').text_content()=='Account';assert page.locator('.workspace-avatar-initial img').count()==0;page.evaluate('testImages.at(-1).onerror()');assert page.locator('#workspace-user-name').text_content()=='Other Seller';assert page.locator('#workspace-user-profile').is_enabled();assert page.locator('.workspace-avatar-initial').text_content()=='O';assert not errors,errors
 print('PASS: pending neutral identity, delayed photo, verified account, unchanged identity refresh, forced photo refresh, different identity isolation, image-error fallback')
 b.close()
