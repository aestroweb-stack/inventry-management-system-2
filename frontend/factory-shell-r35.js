/* Parent owns navigation, scrolling and dashboard summary. */
(()=>{'use strict';
 const view=document.getElementById('view-factory'),frame=document.getElementById('factory-frame'),select=document.getElementById('factory-page-select'),buttons=[...view.querySelectorAll('[data-factory-page]')];
 const active=()=>view.classList.contains('is-active');
 const allowed=new Set(buttons.map(b=>b.dataset.factoryPage));
 let selected='dashboard', summarySeq=0;
 const shell=view.querySelector('.factory-shell-r35'),toggle=document.getElementById('factory-nav-toggle');
 let collapsed=false;
 try{collapsed=localStorage.getItem('myraaFactoryNavCollapsed')==='true'}catch{}
 function collapse(value){collapsed=value;shell.classList.toggle('is-collapsed',value);toggle.setAttribute('aria-expanded',String(!value));toggle.setAttribute('aria-label',value?'Expand Factory navigation':'Collapse Factory navigation');toggle.title=toggle.getAttribute('aria-label');try{localStorage.setItem('myraaFactoryNavCollapsed',String(value))}catch{}}
 buttons.forEach(b=>{b.title=b.textContent.trim();b.setAttribute('aria-label',b.title)});
 toggle.addEventListener('click',()=>{collapse(!collapsed);toggle.focus({preventScroll:true});schedule()});collapse(collapsed);
 function mark(page){if(!allowed.has(page))return;selected=page;select.value=page;buttons.forEach(b=>b.setAttribute('aria-current',b.dataset.factoryPage===page?'page':'false'))}
 function navigate(page){if(!active()||!allowed.has(page)||!frame.hasAttribute('src'))return;frame.contentWindow.postMessage({type:'myraa:factory-navigate',page},location.origin);select.value=selected}
 buttons.forEach(b=>b.addEventListener('click',()=>navigate(b.dataset.factoryPage)));select.addEventListener('change',()=>navigate(select.value));
 function headerBottom(){let bottom=0;for(const el of document.querySelectorAll('#shell>.topbar,#stage>.workspace-topbar')){const cs=getComputedStyle(el),r=el.getBoundingClientRect();if(cs.display!=='none'&&['sticky','fixed'].includes(cs.position)&&r.height>0&&r.bottom>0)bottom=Math.max(bottom,r.bottom)}return Math.ceil(bottom+10)}
 function syncPosition(){if(active())view.style.setProperty('--factory-sticky-top',headerBottom()+'px')}
 let pending=false;function schedule(){if(pending)return;pending=true;requestAnimationFrame(()=>{pending=false;syncPosition()})}
 window.addEventListener('scroll',schedule,{passive:true});window.addEventListener('resize',schedule,{passive:true});
 window.addEventListener('message',e=>{if(!active()||!frame.hasAttribute('src')||e.origin!==location.origin||e.source!==frame.contentWindow)return;const d=e.data;if(d?.type==='myraa:factory-height'&&Number.isFinite(d.height)&&d.height>0&&d.height<2000000)frame.style.height=Math.ceil(d.height)+'px';if(d?.type==='myraa:factory-page')mark(d.page);if(d?.type==='myraa:factory-top'){const top=view.getBoundingClientRect().top;const header=headerBottom();if(top<header-1&&window.scrollY>0)window.scrollTo({top:Math.max(0,window.scrollY+top-header),behavior:'instant'})}});
 const status=document.getElementById('factory-summary-status'), stats=[...document.querySelectorAll('[data-factory-stat]')];
 async function summary(){const seq=++summarySeq;stats.forEach(el=>el.textContent='—');status.textContent='Production summary';try{const r=await fetch('/api/factory/summary',{credentials:'same-origin',cache:'no-store'});if(!r.ok)throw Error('summary unavailable');const d=await r.json();if(seq!==summarySeq||!document.getElementById('view-dashboard').classList.contains('is-active'))return;stats.forEach(el=>{const n=d[el.dataset.factoryStat];el.textContent=Number.isFinite(n)?n.toLocaleString('en-IN')+(el.dataset.factoryStat==='purchased_meters'?' m':''):'—'});status.textContent='Current seller · All production records';}catch{if(seq===summarySeq)status.textContent='Production summary unavailable. Open Factory Studio to retry.'}}
 document.getElementById('factory-summary-open').addEventListener('click',()=>document.querySelector('[data-view="factory"]').click());
 function change(name){if(name==='factory'){if(!frame.hasAttribute('src')){mark('dashboard');frame.style.height='650px';frame.src='/app/factory-studio.html?v=nov30-r41'}schedule()}else if(frame.hasAttribute('src'))frame.removeAttribute('src');if(name==='dashboard')summary();else ++summarySeq}
 window.addEventListener('myraa:view',e=>change(e.detail));document.addEventListener('DOMContentLoaded',()=>{if(active())change('factory');else if(document.getElementById('view-dashboard').classList.contains('is-active'))summary()});
})();
