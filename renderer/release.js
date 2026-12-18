'use strict';
const releaseButton=document.getElementById('app-release-check');const releaseMessage=document.getElementById('app-release-status');const releaseOpen=document.getElementById('app-release-open');
releaseButton.addEventListener('click',async()=>{releaseButton.disabled=true;releaseOpen.hidden=true;releaseMessage.textContent='Checking…';try{const r=await window.api.release.check();releaseMessage.textContent=r.error?r.error:!r.configured?'Source build: set GitHub repository when packaging.':r.available?'New release '+r.latest+' (installed '+r.current+')':'Up to date · '+r.current;releaseOpen.hidden=!r.configured;}catch(e){releaseMessage.textContent=e.message;}finally{releaseButton.disabled=false;}});
releaseOpen.addEventListener('click',()=>window.api.release.open());document.getElementById('app-data-open').addEventListener('click',()=>window.api.release.data());

document.getElementById('app-maria-choose').addEventListener('click',async()=>{try{const r=await window.api.release.chooseMaria();if(!r.cancelled)releaseMessage.textContent=r.ok?'MariaDB folder configured.':r.error;}catch(e){releaseMessage.textContent=e.message;}});
