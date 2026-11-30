window.QB={
 async states(devs){const out={},L=QA.logic();let n=0;document.head.insertAdjacentHTML('beforeend','<style id="qaoff">.app *,.app *::before,.app *::after{animation:none!important;transition:none!important}</style>');
  const go=async(v,d,th,tab,e,x,tag)=>{L.setState(Object.assign(L.fresh(v,null),{device:d,theme:th,tab:tab,stacks:e?{[tab]:e}:{}},x||{}));await QA.wait(8);n++;QA.audit([tag,v,d,th].join('/'),out,'nobot')};
  for(const d of devs)for(const th of['light','dark']){
   for(const id of['first','club'])for(const st of['form','opening','wait','check','slow','fail','exp','dup','code','ok'])for(const v of['guest'])await go(st==='ok'?(id==='club'?'joined':'bought'):v,d,th,'home',[{s:'pay',id:id}],{pay:{id:id,st:st,period:'m',email:'very.long.student.address@university.example',err:st==='form'?'Проверь почту':'',code:'48'}},'pay:'+id+':'+st);
   await go('member',d,th,'home',[{s:'pay',id:'first'}],{net:'err',pay:{id:'first',st:'check',email:'a@b.example'}},'pay:off');
   for(const st of['wait','check','fail','ok'])await go('learner',d,th,'home',null,{pay:{id:'club',st:st,email:'a@b.example'}},'strip:'+st);
   await go('member',d,th,'courses',[{s:'course',id:'first'},{s:'lesson',id:'l5'}],{sheet:true},'sheet');
   await go('member',d,th,'courses',[{s:'course',id:'first'}],{accessFor:'first'},'access');
   await go('member',d,th,'materials',null,{fsheet:true},'filters');
   await go('member',d,th,'materials',null,{q:'ыыыы'},'empty-search');
   await go('member',d,th,'materials',null,{mTopic:'Звук',mType:'video',fSaved:true},'filtered');
   await go('member',d,th,'materials',null,{net:'err'},'err');await go('member',d,th,'courses',[{s:'course',id:'first'},{s:'lesson',id:'l5'}],{net:'err'},'lesson-err');
   await go('member',d,th,'home',null,{loading:true},'skeleton');await go('member',d,th,'home',null,{toast:'Сохранено · на Главной в «Мои материалы»'},'toast');
   await go('member',d,th,'home',[{s:'code'}],{codeErr:'Код не подошёл',code:'000000',email:'very.long.student.address@university.example'},'code-err');
   await go('guest',d,th,'home',[{s:'signin'}],{emailErr:'Проверь адрес',email:'x'},'mail-err');
   await go('new',d,th,'courses',null,{cSeg:'mine'},'no-courses');await go('new',d,th,'home',[{s:'profile'}],{},'profile-new');
   await go('learner',d,th,'home',[{s:'lives'}],{},'lives-learner');await go('member',d,th,'home',[{s:'lives'}],{rem:{lv1:true,lv2:true}},'rem');
   for(const seg of['mats','lives'])await go('member',d,th,'courses',[{s:'course',id:'first'}],{cseg:{first:seg}},'course-'+seg);
  }
  document.querySelector('#qaoff').remove();return{n,i:Object.entries(out).filter(x=>!/^(clamp|ellipsis)/.test(x[0])).map(([k,s])=>k+' # '+s.size+' # '+[...s].slice(0,2).join(' ; '))}},
 async long(devs){const L=QA.logic(),D0=L.D.bind(L);const W=' и ещё немного слов, чтобы название стало действительно длинным';L.D=function(){const D=D0();for(const g of['C','L','S','COLS','LIVES'])for(const k in D[g])if(D[g][k].title&&!D[g][k].__l){D[g][k]=Object.assign({},D[g][k],{title:D[g][k].title+W,__l:1})}return D};
  const r=await QA.run(devs,['member','learner','guest'],['light'],{});L.D=D0;return{n:r.n,i:r.issues.filter(x=>!/^(clamp|ellipsis|tap|contrast|small)/.test(x[0])).map(x=>x.join(' # '))}},
 async crawl(dev,viewers){const L=QA.logic(),bad={};let n=0;const add=(m)=>bad[m]=(bad[m]||0)+1;const oe=window.onerror;window.onerror=(m)=>{add('ERR '+m)};const ce=console.error;console.error=(...a)=>{add('CE '+String(a[0]).slice(0,120))};
  for(const v of viewers)for(const[tab,e]of QA.SCREENS){const set=async()=>{L.setState(Object.assign(L.fresh(v,null),{device:dev,tab:tab,stacks:e?{[tab]:e}:{}}));await QA.wait(5)};
   const base=L.fresh(v,null);L.setState(base);await QA.wait(4);if(e){const l=e[0];if(l.s==='course'&&!L.hasCourse(l.id))continue;if(l.s==='mat'&&!L.hasS(l.id))continue;if(l.s==='col'&&(v==='guest'||v==='new'))continue;if(l.s==='nav'&&!L.member())continue}
   await set();const cnt=document.querySelectorAll('.app button').length;
   for(let i=0;i<cnt;i++){await set();const b=document.querySelectorAll('.app button')[i];if(!b||b.disabled)continue;const before=JSON.stringify([L.state.tab,L.state.stacks,L.state.sheet,L.state.fsheet,L.state.accessFor,L.state.rem,L.state.saved,L.state.seen,L.state.toast,L.state.cseg,L.state.openMods,L.state.aboutOpen,L.state.mTopic,L.state.fOrder,L.state.theme,L.state.annOut,L.state.pay,L.state.marked,L.state.cSeg,L.state.viewer,L.state.navSec,L.state.notifMail,L.state.notifTg,L.state.tg,L.state.group,L.state.emailErr,L.state.cTopic,L.state.welcome,L.state.net,L.state.taps,L.state.nav]);
    const lab=(b.getAttribute('aria-label')||b.textContent.trim()).slice(0,30);try{b.click()}catch(x){add('THROW '+x.message+' @'+lab)}await QA.wait(5);n++;
    const sc=document.querySelector('.app .view');if(!sc||sc.innerText.trim().length<3)add('BLANK after «'+lab+'» on '+(e?e.map(x=>x.s).join('>'):tab)+' '+v);
    const after=JSON.stringify([L.state.tab,L.state.stacks,L.state.sheet,L.state.fsheet,L.state.accessFor,L.state.rem,L.state.saved,L.state.seen,L.state.toast,L.state.cseg,L.state.openMods,L.state.aboutOpen,L.state.mTopic,L.state.fOrder,L.state.theme,L.state.annOut,L.state.pay,L.state.marked,L.state.cSeg,L.state.viewer,L.state.navSec,L.state.notifMail,L.state.notifTg,L.state.tg,L.state.group,L.state.emailErr,L.state.cTopic,L.state.welcome,L.state.net,L.state.taps,L.state.nav]);
    if(after===before&&!/Закрыть/.test(lab))add('DEAD «'+lab+'» .'+b.className.split(' ')[0]+' on '+(e?e.map(x=>x.s+(x.id||'')).join('>'):tab));}}
  window.onerror=oe;console.error=ce;return{n,bad}}
};
