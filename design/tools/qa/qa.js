window.QA=(()=>{
 const logic=()=>{const el=document.querySelector('.app');const k=Object.keys(el).find(x=>x.startsWith('__reactFiber'));let f=el[k];while(f){const s=f.stateNode;if(s&&s.logic&&s.logic.fresh)return s.logic;f=f.return}};
 const cv=document.createElement('canvas');cv.width=cv.height=1;const cx=cv.getContext('2d',{willReadFrequently:true});const cc={};
 const rgba=(c)=>{if(cc[c])return cc[c];cx.clearRect(0,0,1,1);cx.fillStyle=c;cx.fillRect(0,0,1,1);const d=cx.getImageData(0,0,1,1).data;return cc[c]=[d[0],d[1],d[2],d[3]/255]};
 const lum=(c)=>{const f=c.slice(0,3).map(v=>{v/=255;return v<=.03928?v/12.92:Math.pow((v+.055)/1.055,2.4)});return .2126*f[0]+.7152*f[1]+.0722*f[2]};
 const over=(a,b)=>[0,1,2].map(i=>a[i]*a[3]+b[i]*(1-a[3])).concat(1);
 const bgOf=(el)=>{const st=[];let e=el;while(e&&e!==document.documentElement){const s=getComputedStyle(e);if(s.backgroundImage!=='none'&&s.backgroundImage.includes('gradient'))return null;const c=rgba(s.backgroundColor);if(c[3]>0){st.push(c);if(c[3]===1)break}e=e.parentElement}let r=[255,255,255,1];for(const c of st.reverse())r=over(c,r);return r};
 const nm=(e)=>{const c=(typeof e.className==='string'?e.className:e.className.baseVal||'').split(' ').slice(0,2).join('.');return e.tagName.toLowerCase()+'.'+c};
 const vis=(e)=>{const r=e.getBoundingClientRect();if(!r.width||!r.height)return null;const s=getComputedStyle(e);if(s.visibility==='hidden'||+s.opacity===0)return null;return r};
 const audit=(tag,out,opt,root)=>{
  const app=root||document.querySelector('.app'),ar=app.getBoundingClientRect(),sc=app.querySelector('.scroll');
  const add=(k,m)=>{const key=k+' | '+m;(out[key]=out[key]||new Set()).add(tag)};
  if(sc&&sc.scrollWidth>sc.clientWidth+1)add('hscroll','+'+(sc.scrollWidth-sc.clientWidth));
  const touch=/Lm|Lt/.test(app.className);
  for(const e of app.querySelectorAll('*')){
   if(e.closest('svg'))continue;const r=vis(e);if(!r)continue;const s=getComputedStyle(e);
   if(r.right>ar.right+1.5||r.left<ar.left-1.5){let p=e.parentElement,ok=false;while(p&&p!==app){const ps=getComputedStyle(p);if(/auto|scroll|hidden/.test(ps.overflowX)&&p!==sc&&!p.classList.contains('main')){ok=true;break}p=p.parentElement}if(!ok&&!e.closest('.island,.punch'))add('outside',nm(e))}
   if(/hidden|clip/.test(s.overflowX)&&e.scrollWidth>e.clientWidth+1&&s.textOverflow!=='ellipsis'&&e.textContent.trim()&&s.display!=='-webkit-box'&&!e.querySelector('svg')&&!['auto','scroll'].includes(s.overflowX))add('clip-x',nm(e));
   if(s.textOverflow==='ellipsis'&&s.overflowX==='hidden'&&e.scrollWidth>e.clientWidth+1)add('ellipsis',nm(e)+' «'+e.textContent.trim().slice(0,38)+'»');
   if(s.webkitLineClamp!=='none'&&e.scrollHeight>e.clientHeight+2)add('clamp',nm(e)+' «'+e.textContent.trim().slice(0,30)+'»');
   if(e.tagName==='BUTTON'){
     if(!(e.getAttribute('aria-label')||e.textContent.trim()))add('noname',nm(e));
     if(touch&&!e.disabled&&(r.height<43.5||r.width<43.5)&&!e.classList.contains('anhit')&&!e.classList.contains('sw'))add('tap',nm(e)+' '+Math.round(r.width)+'x'+Math.round(r.height)+' '+e.textContent.trim().slice(0,14));
     if(e.querySelector('button,a'))add('nested',nm(e));
     if(e.scrollWidth>e.clientWidth+2&&s.overflowX==='visible'&&!e.classList.contains('anhit')&&!e.classList.contains('ava')&&!e.classList.contains('sw'))add('btn-overflow',nm(e)+' «'+e.textContent.trim().slice(0,24)+'»');
   }
   let own='';for(const n of e.childNodes)if(n.nodeType===3)own+=n.nodeValue;own=own.trim();
   if(own&&!e.closest('[aria-hidden=true]')&&!e.closest(':disabled')){const bg=bgOf(e);if(bg){const fg=over(rgba(s.color),bg);const a=lum(fg),b=lum(bg),cr=(Math.max(a,b)+.05)/(Math.min(a,b)+.05);const big=parseFloat(s.fontSize)>=24||(parseFloat(s.fontSize)>=18.6&&+s.fontWeight>=700);if(cr<(big?3:4.5)&&!e.closest('.video,.mth,.vth'))add('contrast',nm(e)+' '+cr.toFixed(2)+' «'+own.slice(0,18)+'»');if(parseFloat(s.fontSize)<11)add('small',nm(e)+' '+s.fontSize)}}
  }
  // bottom content hidden by bars
  if(sc&&opt!=='nobot'){sc.scrollTop=1e6;const bars=[...app.querySelectorAll('.nav,.bbar')].map(vis).filter(Boolean);const last=[...sc.querySelectorAll('button,p,.rows')].filter(e=>vis(e)&&!e.closest('.side')).pop();if(last&&bars.length){const top=Math.min(...bars.map(b=>b.top));const lb=last.getBoundingClientRect().bottom;if(lb>top+1)add('under-bar',nm(last)+' '+Math.round(lb-top))}sc.scrollTop=0}
  const ids={};for(const e of app.querySelectorAll('[id]')){if(ids[e.id])add('dupid',e.id);ids[e.id]=1}
 };
 const SCREENS=[['home',null],['courses',null],['materials',null],['courses',[{s:'course',id:'first'}]],['courses',[{s:'course',id:'sound'}]],['courses',[{s:'course',id:'first'},{s:'lesson',id:'l5'}]],['courses',[{s:'course',id:'first'},{s:'lesson',id:'a1'}]],['materials',[{s:'mat',id:'guide'}]],['materials',[{s:'mat',id:'plan'}]],['materials',[{s:'mat',id:'montage'}]],['materials',[{s:'col',id:'mics'}]],['home',[{s:'nav'}]],['courses',[{s:'course',id:'first'},{s:'nav',id:'first'}]],['home',[{s:'lives'}]],['home',[{s:'profile'}]],['home',[{s:'signin'}]],['home',[{s:'code'}]],['home',[{s:'tg',id:'club'}]],['home',[{s:'land',id:'first'}]],['home',[{s:'ext',id:'first'}]]];
 const allowed=(v,e)=>{if(!e)return true;const l=e[0].s;const L=logic();L.state.viewer=v;if(l==='course')return L.hasCourse(e[0].id);if(l==='mat')return L.hasS(e[0].id);if(l==='col')return v!=='guest'&&v!=='new';if(l==='nav')return L.member();return true};
 const wait=(n)=>new Promise(r=>setTimeout(r,n||0));
 return {logic,audit,wait,SCREENS,async run(devs,viewers,themes,extra){const out={};const L=logic();let n=0;document.head.insertAdjacentHTML('beforeend','<style id="qaoff">.app *,.app *::before,.app *::after{animation:none!important;transition:none!important}</style>');
  for(const v of viewers)for(const d of devs)for(const th of themes)for(const [tab,e] of SCREENS){const base=L.fresh(v,null);const keep=L.state.viewer;if(!allowed(base.viewer,e))continue;
   L.setState(Object.assign(base,{device:d,theme:th,tab:tab,stacks:e?{[tab]:e}:{}},extra||{}));await wait(6);n++;audit([v,d,th==='dark'?'D':'L',e?e.map(x=>x.s+(x.id?':'+x.id:'')).join('>'):tab].join('/'),out);}
  document.querySelector('#qaoff').remove();
  return {n,issues:Object.entries(out).map(([k,s])=>[k,s.size,[...s].slice(0,2).join(' ; ')]).sort((a,b)=>a[0]<b[0]?-1:1)}}};
})();
