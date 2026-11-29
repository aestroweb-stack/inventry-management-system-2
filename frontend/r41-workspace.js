/* Initial boot only: never turn normal inventory requests into a loading overlay. */
(()=>{
 const root=document.documentElement,shell=document.getElementById('shell'),avatar=document.getElementById('workspace-user-profile'),retry=document.getElementById('r41-startup-retry'),text=document.getElementById('r41-startup-text');
 if(!shell||!avatar)return;
 let finished=false,identityVerified=false;
 const finish=()=>{if(finished||!identityVerified||avatar.disabled||avatar.getAttribute('aria-busy')==='true')return;finished=true;observer.disconnect();clearTimeout(timer);shell.removeAttribute('inert');root.classList.remove('r41-booting');document.getElementById('r41-startup')?.remove();};
 const observer=new MutationObserver(finish);observer.observe(avatar,{attributes:true,attributeFilter:['disabled','aria-busy']});
 window.addEventListener('myraa:account',()=>{identityVerified=true;queueMicrotask(finish)},{once:true});
 const timer=setTimeout(()=>{if(!finished){text.textContent='Workspace is taking longer to load. Retry if it does not continue.';retry.hidden=false;}},20000);
 retry.onclick=()=>location.reload();
})();
