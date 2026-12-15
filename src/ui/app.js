// Interfaz de la app: calendario, vista de movimientos y diálogos.
// Recibe el estado inicial y un Store que lo guarda y sincroniza; cada cambio
// pasa por commit(), que permite deshacer y dispara el guardado.

import { ymd, parseYmd as pd, addDays, dayDiff, daysToCycle } from '../core/dates';
import { occurrences as occ, applyEffect as effect, balancesAt, settleAdjustments, isAnchor } from '../core/ledger';
import { COLORS, uid, defaultCategories } from '../core/categories';
import { parseCSV, buildImport, applyImport, exportCSV, parseBackup } from '../core/csv';
import { descriptionIndex, suggest, exactMatch } from '../core/suggest';
import { pasteCopies, copyable } from '../core/copy';

export function startApp({ state, store, cloud, email, onSignOut }) {
const $=s=>document.querySelector(s);
const M2=new Intl.NumberFormat('es-MX',{style:'currency',currency:'MXN'});
const M0=new Intl.NumberFormat('es-MX',{style:'currency',currency:'MXN',maximumFractionDigits:0});
const fm=n=>M2.format(n),f0=n=>M0.format(n);
const fk=n=>{const a=Math.abs(n);return a<1000?String(Math.round(a)):(a/1000).toFixed(a<10000&&a%1000?1:0)+'k'};
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const cap=s=>s.charAt(0).toUpperCase()+s.slice(1);
const REP={none:'',w:'cada semana','2w':'cada 2 semanas',m:'cada mes'};
const UIKEY='fincal.ui';

let S=state;
// Selección (Ctrl/Cmd + clic) y portapapeles de movimientos: clave id|fecha de la ocurrencia.
let picked=new Map(),clip=[];
const pk=(id,d)=>id+'|'+d;
let lf={q:'',type:'',cat:'',acc:'',sort:'da',per:'mes',from:'',to:'',col:'acc',guard:{on:false,every:4,start:''}};
try{Object.assign(lf,JSON.parse(localStorage.getItem(UIKEY))||{})}catch{}
function save(){store.save(S);try{localStorage.setItem(UIKEY,JSON.stringify(lf))}catch{}}
const now=new Date(),TODAY=ymd(now);
let view=new Date(now.getFullYear(),now.getMonth(),1),sel=TODAY,mode='calendario';
const accBy=id=>S.acc.find(a=>a.id===id);
const catBy=id=>S.cat.find(c=>c.id===id);
const isRec=m=>m.rep&&m.rep!=='none';
const tops=k=>S.cat.filter(c=>!c.parent&&(!k||c.kind===k));
const kids=id=>S.cat.filter(c=>c.parent===id);
const catPath=id=>{const c=catBy(id);if(!c)return '';const p=c.parent&&catBy(c.parent);return p?p.name+' › '+c.name:c.name};
const topOf=id=>{const c=catBy(id);return c?(c.parent&&catBy(c.parent)?c.parent:c.id):''};
const guardIn=ds=>lf.guard&&lf.guard.on?daysToCycle(ds,lf.guard.start,+lf.guard.every):-1;
const noCat=m=>m.type!=='tr'&&m.type!=='adj'&&!catBy(m.cat);

function balAt(to){return balancesAt(S,to)}
const vis=()=>new Set(S.acc.filter(a=>a.on&&!a.arch).map(a=>a.id));
const actv=keep=>S.acc.filter(a=>!a.arch||keep.includes(a.id));
const accOpts=keep=>{const L=actv(keep);return L.map(a=>`<option value="${a.id}">${esc(a.name)}${a.arch?' (archivada)':''}</option>`).join('')};
const total=(b,V)=>[...V].reduce((s,k)=>s+(b[k]||0),0);
const shows=(m,V)=>V.has(m.acc)||(m.type==='tr'&&V.has(m.to));
const sign=m=>m.type==='in'?'+':m.type==='out'?'−':m.type==='adj'?(m.amount<0?'−':'+'):'';
const amt=m=>sign(m)+fm(Math.abs(m.amount));
const tcls=m=>m.type==='in'?'pos':m.type==='out'?'neg':'';
const ord={in:0,tr:1,out:2,adj:3};
const monthRange=()=>[ymd(view),ymd(new Date(view.getFullYear(),view.getMonth()+1,0))];
function listRange(){
 const y=now.getFullYear();
 switch(lf.per){
  case 'p30':return[addDays(TODAY,-29),TODAY];
  case 'n30':return[TODAY,addDays(TODAY,29)];
  case 'ano':return[`${y}-01-01`,`${y}-12-31`];
  case 'custom':if(lf.from&&lf.to)return lf.from<=lf.to?[lf.from,lf.to]:[lf.to,lf.from];
 }
 return monthRange();
}
const ranged=()=>mode==='movimientos'&&lf.per&&lf.per!=='mes';
function rangeLabel(){const[a,b]=listRange(),o={day:'numeric',month:'short',year:'numeric'};return `${pd(a).toLocaleDateString('es-MX',o)} – ${pd(b).toLocaleDateString('es-MX',o)}`}

function chip(m,ds){
 const a=accBy(m.acc),b=accBy(m.to)||a;
 return `<button class="chip ${m.type}${m.prov?' prov':''}${picked.has(pk(m.id,ds))?' picked':''}" style="--c:${esc(a.color)};--c2:${esc(b.color)}" data-id="${m.id}" data-d="${ds}" title="${esc(m.desc)} · ${amt(m)}${m.prov?' · por confirmar':''}"><span class="t">${m.type==='tr'?'⇄ ':m.type==='adj'?'± ':''}${esc(m.desc)}</span><span class="a">${sign(m)}${fk(m.amount)}</span></button>`;
}

let monthMin=null;
function renderCal(){
 const y=view.getFullYear(),mo=view.getMonth(),first=new Date(y,mo,1),lead=first.getDay();
 const weeks=Math.ceil((lead+new Date(y,mo+1,0).getDate())/7);
 const days=Array.from({length:weeks*7},(_,i)=>new Date(y,mo,1-lead+i));
 const from=ymd(days[0]),to=ymd(days[days.length-1]);
 const b=balAt(ymd(new Date(y,mo,-lead))),V=vis(),by={};
 S.mov.forEach(m=>occ(m,from,to).forEach(d=>(by[d]??=[]).push(m)));
 monthMin=null;
 $('#grid').style.setProperty('--wk',weeks);
 // Mapa de calor: neto del día (ingresos − gastos de las cuentas marcadas), relativo al día más intenso del mes.
 const heat=lf.col==='type',net={};let hmax=0;
 $('#grid').classList.toggle('bytype',heat);
 if(heat)days.forEach(d=>{if(d.getMonth()!==mo)return;const ds=ymd(d);let n=0;
  (by[ds]||[]).forEach(m=>{if(!V.has(m.acc))return;if(m.type==='in')n+=m.amount;else if(m.type==='out')n-=m.amount});
  net[ds]=n;hmax=Math.max(hmax,Math.abs(n))});
 const hcls=ds=>{const n=net[ds];if(!heat||!n||!hmax)return '';
  return `${n>0?' hin':' hout'}" style="--h:${Math.round(8+30*Math.sqrt(Math.abs(n)/hmax))}%`};
 $('#grid').innerHTML=days.map(d=>{
  const ds=ymd(d),L=(by[ds]||[]);L.forEach(m=>effect(m,b));
  const t=total(b,V),inM=d.getMonth()===mo;
  if(inM&&ds>=TODAY&&(!monthMin||t<monthMin.t))monthMin={t,ds};
  const sh=L.filter(m=>shows(m,V)).sort((p,q)=>ord[p.type]-ord[q.type]);
  const max=sh.length>3?2:3;
  return `<div class="cell${inM?'':' dim'}${ds===TODAY?' today':''}${ds===sel?' sel':''}${guardIn(ds)===0?' guard':''}${hcls(ds)}" data-d="${ds}" tabindex="0" role="button" aria-label="${esc(d.toLocaleDateString('es-MX',{weekday:'long',day:'numeric',month:'long'}))}, saldo ${f0(t)}${guardIn(ds)===0?', día de guardia':''}"><span class="n">${d.getDate()}</span>${sh.slice(0,max).map(m=>chip(m,ds)).join('')}${sh.length>max?`<span class="more">${sh.length-max} más</span>`:''}<span class="bal${t<0?' neg':''}"><span class="f">${f0(t)}</span><span class="s">${t<0?'−':''}${fk(t)}</span></span></div>`;
 }).join('');
}

function renderSide(){
 {const g=lf.guard;$('#gOn').checked=!!g.on;$('#gCfg').hidden=!g.on;$('#gL').hidden=!g.on;
  if(document.activeElement!==$('#gEvery'))$('#gEvery').value=g.every;if(document.activeElement!==$('#gStart'))$('#gStart').value=g.start;
  $('#gSet').hidden=!g.on;$('#gSet').textContent=`El ${pd(sel).toLocaleDateString('es-MX',{day:'numeric',month:'short'})} estoy de guardia`;
  $('#gL').textContent=g.start?'Tus días de guardia se marcan en azul. Para corregir el ciclo, toca en el calendario un día de guardia y luego el botón.':'Toca en el calendario un día en que estés de guardia y luego el botón de arriba.'}
 document.querySelectorAll('#sCol button').forEach(x=>x.setAttribute('aria-pressed',x.dataset.c===(lf.col||'acc')));$('#sColL').hidden=lf.col!=='type';
 const b=balAt(TODAY),V=vis(),t=total(b,V);
 $('#sTot').textContent=fm(t);$('#sTot').className='big'+(t<0?' neg':'');
 const ar=S.acc.filter(a=>a.arch);
 $('#archT').hidden=!ar.length;$('#archT').textContent=`Cuentas archivadas (${ar.length}) ${$('#archL').hidden?'▸':'▾'}`;
 $('#archL').innerHTML=ar.map(a=>`<li><span>${esc(a.name)}</span><span>${f0(b[a.id])}</span><button class="btn" data-unarch="${a.id}">Restaurar</button></li>`).join('');
 $('#accs').innerHTML=S.acc.filter(a=>!a.arch).map(a=>`<li><input type="checkbox" id="ac-${a.id}" data-on="${a.id}" ${a.on?'checked':''} style="accent-color:${esc(a.color)}"><label for="ac-${a.id}">${esc(a.name)}</label><span class="${b[a.id]<0?'neg':''}">${f0(b[a.id])}</span><button class="ico" data-edit="${a.id}" aria-label="Editar ${esc(a.name)}">✎</button></li>`).join('');
}

function renderDay(){
 const b=balAt(sel),V=vis(),t=total(b,V),d=pd(sel);
 $('#dTitle').textContent=cap(d.toLocaleDateString('es-MX',{weekday:'long',day:'numeric',month:'long',year:'numeric'}));
 $('#dTot').textContent=fm(t);$('#dTot').className='big'+(t<0?' neg':'');
 {const k=guardIn(sel);$('#dGuard').innerHTML=k<0?'':k===0?'<b>Día de guardia</b>':`Próxima guardia: ${esc(pd(addDays(sel,k)).toLocaleDateString('es-MX',{weekday:'long',day:'numeric',month:'short'}))} (${sel===TODAY?(k===1?'mañana':'en '+k+' días'):(k===1?'al día siguiente':k+' días después')})`}
 if(sel===TODAY)$('#dDelta').textContent='Hoy';
 else{const diff=t-total(balAt(TODAY),V);$('#dDelta').innerHTML=`<span class="${diff<0?'neg':'pos'}">${diff<0?'−':'+'}${fm(Math.abs(diff))}</span> respecto a hoy`}
 $('#dAcc').innerHTML=S.acc.filter(a=>a.on&&!a.arch).map(a=>`<li><button data-adj="${a.id}" title="Ajustar saldo de ${esc(a.name)}"><i class="dot" style="--c:${esc(a.color)}"></i><span>${esc(a.name)}</span><em>Ajustar</em><b class="${b[a.id]<0?'neg':''}">${fm(b[a.id])}</b></button></li>`).join('');
 const L=S.mov.filter(m=>shows(m,V)&&occ(m,sel,sel).length).sort((p,q)=>ord[p.type]-ord[q.type]);
 $('#dPaste').hidden=!clip.length;
 $('#dPaste').textContent=clip.length===1?`Pegar aquí: ${clip[0].m.desc}`:`Pegar aquí ${clip.length} movimientos`;
 $('#dList').innerHTML=L.length?L.map(m=>{const a=accBy(m.acc),to=accBy(m.to),c=catBy(m.cat);
  const where=(m.type==='tr'?`${esc(a.name)} → ${esc(to?to.name:'?')}`:esc(a.name))+(m.type==='adj'?' · Saldo fijado'+(typeof m.bal==='number'?' '+fm(m.bal):''):c?' · '+esc(catPath(m.cat)):'');
  return `<li><button class="row" data-id="${m.id}"><i class="dot ${m.type}${m.prov?' prov':''}" style="--c:${esc(a.color)};--c2:${esc((to||a).color)}"></i><span>${esc(m.desc)}<small>${where}${isRec(m)?' · '+REP[m.rep]:''}${m.prov?' · por confirmar':''}</small></span><b class="${tcls(m)}">${amt(m)}</b></button></li>`}).join(''):'<li class="lbl">Sin movimientos este día.</li>';
 if(monthMin){const md=pd(monthMin.ds);$('#dMin').hidden=false;$('#dMin').innerHTML=`Saldo más bajo por venir en ${esc(view.toLocaleDateString('es-MX',{month:'long'}))}: <b class="${monthMin.t<0?'neg':''}">${fm(monthMin.t)}</b> el ${md.getDate()}.`}else $('#dMin').hidden=true;
}

const opt=(c,val)=>`<option value="${esc(c.id)}"${c.id===val?' selected':''}>${esc(catPath(c.id))}</option>`;
const catOpts=(kind,val,withNone=true)=>(withNone?`<option value="">Sin categoría</option>`:'')+tops(kind).map(c=>opt(c,val)+kids(c.id).map(s=>opt(s,val)).join('')).join('');

let lastRows=[];
function renderList(){
 const [from,to]=listRange(),V=vis();if(lf.acc&&accBy(lf.acc)&&accBy(lf.acc).arch)V.add(lf.acc);const mName=ranged()?'el periodo':view.toLocaleDateString('es-MX',{month:'long'});
 $('#lPer').value=lf.per||'mes';$('#lFrom').value=from;$('#lTo').value=to;
 const all=[];S.mov.forEach(m=>{if(shows(m,V))occ(m,from,to).forEach(d=>all.push({m,d}))});
 let inS=0,outS=0;const byCat={};
 const fc=lf.cat&&lf.cat!=='_none'?catBy(lf.cat):null,drill=fc?(fc.parent?catBy(fc.parent):kids(fc.id).length?fc:null):null;
 all.forEach(({m})=>{if(m.type==='in')inS+=m.amount;if(m.type==='out'){outS+=m.amount;const t=topOf(m.cat);if(drill){if(t!==drill.id)return;const k=m.cat===drill.id||!catBy(m.cat)?drill.id:m.cat;byCat[k]=(byCat[k]||0)+m.amount}else byCat[t]=(byCat[t]||0)+m.amount}});
 $('#barsT').textContent=drill?`Gastos en ${drill.name}`:'Gastos por categoría';$('#barsBack').hidden=!drill;
 $('#kIn').textContent=f0(inS);$('#kOut').textContent=f0(outS);
 $('#kNet').textContent=(inS-outS<0?'−':'+')+f0(Math.abs(inS-outS));$('#kNet').className='big '+(inS-outS<0?'neg':'pos');
 const cats=Object.entries(byCat).sort((a,b)=>b[1]-a[1]),mx=cats.length?cats[0][1]:1;
 $('#bars').innerHTML=cats.length?cats.map(([id,v])=>{const c=catBy(id);const key=id||'_none';const name=drill?(id===drill.id?'Sin subcategoría':c.name):(c?c.name:'Sin categoría');return `<li><button data-cf="${esc(key)}" aria-pressed="${lf.cat===key&&!(drill&&id===drill.id)}"><span>${esc(name)}</span><i style="--w:${(v/mx*100).toFixed(1)}%"></i><b>${f0(v)}</b></button></li>`}).join(''):`<li class="lbl">Sin gastos en ${esc(mName)}.</li>`;
 // filtros
 $('#lCat').innerHTML=`<option value="">Todas las categorías</option><option value="_none">Sin categoría</option>`+catOpts('',null,false);
 {const ar=S.acc.filter(a=>a.arch),o=a=>`<option value="${a.id}">${esc(a.name)}</option>`;$('#lAcc').innerHTML=`<option value="">Todas las cuentas activas</option>`+S.acc.filter(a=>!a.arch).map(o).join('')+(ar.length?`<optgroup label="Archivadas">${ar.map(o).join('')}</optgroup>`:'')}
 if(lf.cat&&lf.cat!=='_none'&&!catBy(lf.cat))lf.cat='';if(lf.acc&&!accBy(lf.acc))lf.acc='';
 $('#lQ').value=lf.q;$('#lType').value=lf.type;$('#lCat').value=lf.cat;$('#lAcc').value=lf.acc;$('#lSort').value=lf.sort;
 const q=lf.q.trim().toLowerCase();
 const rows=all.filter(({m})=>(!q||m.desc.toLowerCase().includes(q))&&(!lf.type||m.type===lf.type)&&(!lf.cat||(lf.cat==='_none'?noCat(m):m.cat===lf.cat||(catBy(m.cat)||{}).parent===lf.cat))&&(!lf.acc||m.acc===lf.acc||m.to===lf.acc));
 const sf={da:(a,b)=>a.d<b.d?-1:a.d>b.d?1:0,dd:(a,b)=>a.d<b.d?1:a.d>b.d?-1:0,ad:(a,b)=>Math.abs(b.m.amount)-Math.abs(a.m.amount),aa:(a,b)=>Math.abs(a.m.amount)-Math.abs(b.m.amount)}[lf.sort]||((a,b)=>0);
 rows.sort(sf);lastRows=rows;
 $('#lBody').innerHTML=rows.map(({m,d})=>{const a=accBy(m.acc),t=accBy(m.to),dt=pd(d),c=catBy(m.cat);
  const where=m.type==='tr'?`${esc(a.name)} → ${esc(t?t.name:'?')}`:esc(a.name);
  const catCell=m.type==='tr'?'<span>Transferencia</span>':m.type==='adj'?`<span>Saldo fijado${typeof m.bal==='number'?' '+fm(m.bal):''}</span>`:`<select data-cat="${m.id}" aria-label="Categoría de ${esc(m.desc)}" class="${c?'':'none'}">${catOpts(m.type,c?m.cat:'')}</select>`;
  return `<tr data-id="${m.id}" data-d="${d}"><td class="d">${dt.getDate()} ${esc(dt.toLocaleDateString('es-MX',{month:'short'}).replace('.',''))}<small>${esc(dt.toLocaleDateString('es-MX',{weekday:'short'}).replace('.',''))}</small></td><td class="t">${esc(m.desc)}<small>${where}${isRec(m)?' · ↻ '+REP[m.rep]:''}${m.prov?' · por confirmar':''}</small></td><td class="c">${catCell}</td><td class="amt ${tcls(m)}">${amt(m)}</td></tr>`}).join('')||'<tr><td colspan="4" class="lbl">Ningún movimiento coincide con los filtros.</td></tr>';
 const unc=all.filter(({m})=>noCat(m)).length;
 $('#lCount').textContent=`${rows.length} de ${all.length} movimientos en ${mName}`+(unc?` · ${unc} sin categoría`:'');
}

function render(){
 settleAdjustments(S); // los ajustes son saldos fijos: su monto se recalcula
 for(const[k,{id,d}]of picked){const m=S.mov.find(x=>x.id===id);if(!m||!occ(m,d,d).length)picked.delete(k)}
 $('#selBar').hidden=!picked.size;$('#selBar').title='Ctrl+C copia · Ctrl+V pega en el día elegido · arrástralos para moverlos (con Ctrl, para copiarlos) · Esc quita la selección';$('#selN').textContent=`${picked.size} seleccionado${picked.size===1?'':'s'}`;
 $('#month').textContent=ranged()?rangeLabel():cap(view.toLocaleDateString('es-MX',{month:'long',year:'numeric'}));
 $('#main').classList.toggle('list',mode==='movimientos');
 $('#vCal').setAttribute('aria-pressed',mode==='calendario');$('#vLst').setAttribute('aria-pressed',mode==='movimientos');
 if(mode==='movimientos')renderList();else{renderCal();renderDay()}
 renderSide();save();
}

// Vistas (#calendario / #movimientos)
function route(){mode=location.hash==='#movimientos'?'movimientos':'calendario';render()}
window.addEventListener('hashchange',route);
document.querySelector('.views').addEventListener('click',e=>{const b=e.target.closest('button');if(b){if(location.hash!=='#'+b.dataset.v)location.hash=b.dataset.v;else route()}});

// Deshacer
let undoSnap=null,tt;
function commit(msg,fn){undoSnap=JSON.stringify(S);
 const prev=new Map(S.mov.filter(isAnchor).map(m=>[m.id,m.bal]));
 fn();
 // Avisar si un cambio en el pasado recalculó algún ajuste (no el que se está editando).
 const re=settleAdjustments(S).map(id=>S.mov.find(m=>m.id===id)).filter(m=>m&&prev.has(m.id)&&prev.get(m.id)===m.bal);
 if(re.length===1)msg+=` · Se recalculó el ajuste de ${(accBy(re[0].acc)||{}).name||''} del ${pd(re[0].date).toLocaleDateString('es-MX',{day:'numeric',month:'short'})}`;
 else if(re.length>1)msg+=` · Se recalcularon ${re.length} ajustes de saldo`;
 render();$('#tUndo').hidden=false;$('#tMsg').textContent=msg;$('#toast').hidden=false;clearTimeout(tt);tt=setTimeout(()=>$('#toast').hidden=true,6000)}
$('#tUndo').onclick=()=>{if(undoSnap){S=JSON.parse(undoSnap);undoSnap=null;render();if($('#dc').open)renderCats()}$('#toast').hidden=true};

// Pregunta "solo este / toda la serie"
let askCb=null;
function ask(title,cb){$('#dqT').textContent=title;askCb=cb;$('#dq').showModal()}
$('#qOne').onclick=()=>{$('#dq').close();askCb&&askCb('one')};
$('#qAll').onclick=()=>{$('#dq').close();askCb&&askCb('all')};
$('#qNo').onclick=()=>$('#dq').close();
function splitOne(m,occDate,changes){(m.skip??=[]).push(occDate);S.mov.push({...m,id:uid(),rep:'none',skip:[],series:m.id,date:occDate,...changes})}
function shiftSeries(m,n){m.date=addDays(m.date,n);m.skip=(m.skip||[]).map(s=>addDays(s,n))}

function moveMov(id,from,to){
 const m=S.mov.find(x=>x.id===id);if(!m||from===to)return;
 const label='Movido al '+pd(to).toLocaleDateString('es-MX',{day:'numeric',month:'long'});
 if(!isRec(m))return commit(label,()=>{m.date=to;sel=to});
 ask('Mover movimiento recurrente',sc=>commit(label,()=>{if(sc==='one')splitOne(m,from,{date:to});else shiftSeries(m,dayDiff(from,to));sel=to}));
}

// Navegación
$('#prev').onclick=()=>{lf.per='mes';view=new Date(view.getFullYear(),view.getMonth()-1,1);render()};
$('#next').onclick=()=>{lf.per='mes';view=new Date(view.getFullYear(),view.getMonth()+1,1);render()};
$('#today').onclick=()=>{lf.per='mes';view=new Date(now.getFullYear(),now.getMonth(),1);sel=TODAY;render()};

let justDragged=false;
$('#grid').addEventListener('click',e=>{
 if(justDragged)return;
 const c=e.target.closest('.chip');if(c){if(e.ctrlKey||e.metaKey){togglePick(c.dataset.id,c.dataset.d);return}if(picked.size){picked.clear();render()}openMov(c.dataset.id,c.dataset.d);return}
 const cell=e.target.closest('.cell');if(!cell)return;
 sel=cell.dataset.d;const d=pd(sel);
 if(d.getMonth()!==view.getMonth())view=new Date(d.getFullYear(),d.getMonth(),1);
 render();
});
$('#grid').addEventListener('dblclick',e=>{const cell=e.target.closest('.cell');if(cell&&!e.target.closest('.chip'))openMov(null,null,cell.dataset.d)});
$('#grid').addEventListener('keydown',e=>{if((e.key==='Enter'||e.key===' ')&&e.target.classList.contains('cell')){e.preventDefault();e.target.click()}});
$('#grid').addEventListener('contextmenu',e=>{if(e.target.closest('.chip'))e.preventDefault()});

// Arrastrar y soltar (mouse: arrastrar; táctil: mantener presionado y arrastrar)
let drag=null,dropCell=null;
$('#grid').addEventListener('pointerdown',e=>{
 const c=e.target.closest('.chip');if(!c||e.button>0)return;
 drag={id:c.dataset.id,from:c.dataset.d,el:c,x:e.clientX,y:e.clientY,lx:e.clientX,ly:e.clientY,on:false,touch:e.pointerType!=='mouse',group:c.classList.contains('picked')&&picked.size>1};
 if(drag.touch)drag.timer=setTimeout(startDrag,380);
});
function startDrag(){
 if(!drag)return;
 const r=drag.el.getBoundingClientRect(),g=drag.el.cloneNode(true);
 g.classList.add('ghost');g.style.width=r.width+'px';if(drag.group)g.insertAdjacentHTML('beforeend',`<span class="cnt">${picked.size}</span>`);
 drag.ox=drag.x-r.left;drag.oy=drag.y-r.top;drag.g=g;drag.on=true;
 document.body.append(g);drag.el.classList.add('dragging');document.body.classList.add('dragging');
 try{navigator.vibrate&&navigator.vibrate(15)}catch{}
 moveGhost(drag.lx,drag.ly);
}
function moveGhost(x,y){
 drag.g.style.transform=`translate(${x-drag.ox}px,${y-drag.oy}px) scale(1.04)`;
 const el=document.elementFromPoint(x,y),cell=el&&el.closest('#grid .cell');
 if(cell!==dropCell){dropCell&&dropCell.classList.remove('drop');cell&&cell.classList.add('drop');dropCell=cell}
}
function endDrag(){drag.g&&drag.g.remove();drag.el.classList.remove('dragging');document.body.classList.remove('dragging');dropCell&&dropCell.classList.remove('drop')}
document.addEventListener('pointermove',e=>{
 if(!drag)return;drag.lx=e.clientX;drag.ly=e.clientY;
 if(!drag.on){
  const far=Math.hypot(e.clientX-drag.x,e.clientY-drag.y);
  if(drag.touch){if(far>8){clearTimeout(drag.timer);drag=null}return}
  if(far<5)return;startDrag();
 }
 drag.copy=e.ctrlKey||e.altKey||e.metaKey;drag.g.classList.toggle('copy',drag.copy);
 moveGhost(e.clientX,e.clientY);
});
document.addEventListener('pointerup',e=>{
 if(!drag)return;clearTimeout(drag.timer);
 if(drag.on){const cell=dropCell,dr=drag;endDrag();dropCell=null;justDragged=true;setTimeout(()=>justDragged=false,60);if(cell)dropTo(dr,cell.dataset.d,e.ctrlKey||e.altKey||e.metaKey)}
 drag=null;
});
document.addEventListener('pointercancel',()=>{if(drag){clearTimeout(drag.timer);if(drag.on){endDrag();dropCell=null}drag=null}});
document.addEventListener('touchmove',e=>{if(drag&&drag.on)e.preventDefault()},{passive:false});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&drag&&drag.on){endDrag();dropCell=null;drag=null}});

// Seleccionar, copiar y pegar
const fmtD=ds=>pd(ds).toLocaleDateString('es-MX',{day:'numeric',month:'short'});
function note(msg){$('#tUndo').hidden=true;$('#tMsg').textContent=msg;$('#toast').hidden=false;clearTimeout(tt);tt=setTimeout(()=>$('#toast').hidden=true,4500)}
function togglePick(id,d){
 const k=pk(id,d),m=S.mov.find(x=>x.id===id);if(!m)return;
 if(picked.has(k))picked.delete(k);else if(!copyable(m))return note('Los ajustes de saldo no se pueden seleccionar ni copiar.');else picked.set(k,{id,d});
 render();
}
const clipOf=items=>items.map(({id,d})=>({m:S.mov.find(x=>x.id===id),d})).filter(c=>c.m&&copyable(c.m)).map(c=>({m:structuredClone(c.m),d:c.d}));
function copyPicked(){
 clip=clipOf([...picked.values()]);if(!clip.length)return;
 render();note(`${clip.length===1?'Movimiento copiado':clip.length+' movimientos copiados'}. Elige un día y presiona Ctrl+V o «Pegar aquí».`);
}
function pasteAt(ds){
 const L=pasteCopies(clip,ds,uid);if(!L.length)return;
 commit(`${L.length===1?'Movimiento pegado':L.length+' movimientos pegados'} el ${fmtD(ds)}`,()=>{S.mov.push(...L)});
}
/** Soltar lo arrastrado: mueve, o copia si se mantiene Ctrl/Alt. Con varios seleccionados, todos conservan su distancia. */
function dropTo(dr,to,copy){
 const n=dayDiff(dr.from,to),items=dr.group?[...picked.values()]:[{id:dr.id,d:dr.from}];
 if(copy){
  const cl=clipOf(items);if(!cl.length)return note('Los ajustes de saldo no se copian.');
  const first=cl.reduce((a,c)=>c.d<a?c.d:a,cl[0].d),L=pasteCopies(cl,addDays(first,n),uid);
  return commit(`${L.length===1?'Movimiento copiado':L.length+' movimientos copiados'} al ${fmtD(to)}`,()=>{S.mov.push(...L);sel=to});
 }
 if(!n)return;
 if(!dr.group)return moveMov(dr.id,dr.from,to);
 commit(`${items.length} movimientos movidos`,()=>{
  for(const{id,d}of items){const m=S.mov.find(x=>x.id===id);if(!m)continue;const nd=addDays(d,n);if(isRec(m))splitOne(m,d,{date:nd});else m.date=nd}
  picked.clear();sel=to});
}
$('#selCopy').onclick=copyPicked;
$('#selClear').onclick=()=>{picked.clear();render()};
$('#dPaste').onclick=()=>pasteAt(sel);
$('#fCopy').onclick=()=>{
 const m=S.mov.find(x=>x.id===editId);if(!m)return;
 clip=clipOf([{id:m.id,d:editOcc}]);$('#dm').close();render();
 note('Movimiento copiado. Elige un día y toca «Pegar aquí».');
};
document.addEventListener('keydown',e=>{
 if(document.querySelector('dialog[open]')||(e.target.closest&&e.target.closest('input,textarea,select')))return;
 const mod=e.ctrlKey||e.metaKey,k=e.key.toLowerCase();
 if(e.key==='Escape'&&picked.size&&!(drag&&drag.on)){picked.clear();render()}
 else if(mod&&k==='c'&&picked.size&&!String(getSelection())){e.preventDefault();copyPicked()}
 else if(mod&&k==='v'&&clip.length){e.preventDefault();pasteAt(sel)}
});

$('#dList').addEventListener('click',e=>{const r=e.target.closest('.row');if(r)openMov(r.dataset.id,sel)});
$('#dAdd').onclick=()=>openMov(null,null,sel);
$('#new').onclick=()=>openMov(null,null,sel);
$('#accs').addEventListener('change',e=>{const a=accBy(e.target.dataset.on);if(a){a.on=e.target.checked;render()}});
$('#accs').addEventListener('click',e=>{const b=e.target.closest('[data-edit]');if(b)openAcc(b.dataset.edit)});
$('#addAcc').onclick=()=>openAcc(null);
$('#gOn').addEventListener('change',e=>{lf.guard.on=e.target.checked;render()});
$('#gEvery').addEventListener('input',e=>{const n=parseInt(e.target.value,10);if(n>=1&&n<=60){lf.guard.every=n;render()}});
$('#gStart').addEventListener('change',e=>{if(e.target.value){lf.guard.start=e.target.value;render()}});
$('#gSet').onclick=()=>{lf.guard.start=sel;render();note('Guardias ajustadas: el '+pd(sel).toLocaleDateString('es-MX',{day:'numeric',month:'long'})+' es día de guardia')};
$('#sCol').addEventListener('click',e=>{const x=e.target.closest('button');if(x){lf.col=x.dataset.c;render()}});

// Vista de movimientos: filtros, clasificación rápida, edición
$('#lPer').addEventListener('change',e=>{const[a,b]=listRange();lf.per=e.target.value;if(lf.per==='custom'){lf.from=a;lf.to=b}render()});
['#lFrom','#lTo'].forEach(s=>$(s).addEventListener('change',()=>{const a=$('#lFrom').value,b=$('#lTo').value;if(!a||!b)return;lf.per='custom';lf.from=a;lf.to=b;render()}));
$('#lQ').addEventListener('input',e=>{lf.q=e.target.value;render()});
[['#lType','type'],['#lCat','cat'],['#lAcc','acc'],['#lSort','sort']].forEach(([s,k])=>$(s).addEventListener('change',e=>{lf[k]=e.target.value;render()}));
$('#bars').addEventListener('click',e=>{const b=e.target.closest('[data-cf]');if(!b)return;const k=b.dataset.cf,c=catBy(k);
 lf.cat=lf.cat===k?(c&&c.parent?c.parent:(c&&kids(c.id).length?k:'')):k;lf.type='';render()});
$('#barsBack').onclick=()=>{lf.cat='';render()};
$('#lBody').addEventListener('change',e=>{const s=e.target.closest('[data-cat]');if(!s)return;const m=S.mov.find(x=>x.id===s.dataset.cat),c=catBy(s.value);
 commit(c?`Clasificado como ${catPath(c.id)}`+(isRec(m)?' (toda la serie)':''):'Categoría quitada',()=>{m.cat=s.value})});
$('#lBody').addEventListener('click',e=>{if(e.target.closest('select'))return;const r=e.target.closest('tr[data-id]');if(r)openMov(r.dataset.id,r.dataset.d)});

// Diálogo de movimiento
let editId=null,editOcc=null,fType='out';
function setType(t){
 fType=t;document.querySelectorAll('#fType button').forEach(b=>b.setAttribute('aria-pressed',b.dataset.t===t));
 $('#fToW').style.display=t==='tr'?'':'none';$('#fCatW').style.display=t==='tr'?'none':'';
 $('#fAccL').textContent=t==='tr'?'Desde la cuenta':'Cuenta';
 const v=$('#fCat').value;$('#fCat').innerHTML=catOpts(t,v);
}
$('#fType').addEventListener('click',e=>{const b=e.target.closest('button');if(b)setType(b.dataset.t)});
function openMov(id,occDate,date){
 const m=id?S.mov.find(x=>x.id===id):null;
 if(m&&m.type==='adj')return openAdj(m);
 $('#fAdj').hidden=!!m;editId=m?m.id:null;editOcc=m?(occDate||m.date):null;
 const opts=accOpts(m?[m.acc,m.to]:[]);
 $('#fAcc').innerHTML=opts;$('#fTo').innerHTML=opts;
 $('#fmT').textContent=m?'Editar movimiento':'Nuevo movimiento';
 $('#fCat').innerHTML=catOpts(m?m.type:'out',m?m.cat:'');
 setType(m?m.type:'out');$('#fCat').value=m&&catBy(m.cat)?m.cat:'';
 $('#fAmt').value=m?m.amount:'';$('#fDesc').value=m?m.desc:'';
 $('#fDate').value=m?editOcc:(date||sel);$('#fRep').value=m?m.rep||'none':'none';
 {const L=actv([]);$('#fAcc').value=m?m.acc:(L[0]||{}).id;$('#fTo').value=m&&m.to?m.to:((L[1]||L[0])||{}).id}
 $('#fDel').style.visibility=m?'visible':'hidden';$('#fCopy').hidden=!m;
 $('#fProv').checked=!!(m&&m.prov);$('#fMemo').textContent=m&&m.note?'Nota: '+m.note:'';
 $('#fNote').textContent=m&&isRec(m)?`Se repite ${REP[m.rep]}. Al guardar o eliminar podrás elegir si aplica solo a este día o a toda la serie.`:'';
 $('#fErr').textContent=S.acc.length?'':'Primero crea una cuenta.';
 sugIdx=null;hideSug();
 $('#dm').showModal();$('#fAmt').focus();
}
$('#fm').addEventListener('submit',e=>{
 e.preventDefault();
 const amount=Math.round(parseFloat($('#fAmt').value)*100)/100,acc=$('#fAcc').value,to=$('#fTo').value;
 if(!(amount>0))return $('#fErr').textContent='Escribe un monto mayor a cero.';
 if(!acc)return $('#fErr').textContent='Primero crea una cuenta.';
 if(fType==='tr'&&acc===to)return $('#fErr').textContent='Elige dos cuentas distintas.';
 const data={type:fType,amount,desc:$('#fDesc').value.trim()||'Sin descripción',date:$('#fDate').value,rep:$('#fRep').value,acc,to:fType==='tr'?to:'',cat:fType==='tr'?'':$('#fCat').value,prov:$('#fProv').checked};
 const m=editId&&S.mov.find(x=>x.id===editId),occD=editOcc;
 const goTo=()=>{sel=data.date;const d=pd(sel);view=new Date(d.getFullYear(),d.getMonth(),1)};
 $('#dm').close();
 if(m&&isRec(m))ask('Guardar movimiento recurrente',sc=>commit('Movimiento actualizado',()=>{
  if(sc==='one')splitOne(m,occD,{...data,rep:'none'});
  else{const n=dayDiff(occD,data.date);const{date,...rest}=data;Object.assign(m,rest);shiftSeries(m,n)}
  goTo()}));
 else commit(m?'Movimiento actualizado':'Movimiento agregado',()=>{
  if(m)Object.assign(m,data);else S.mov.push({id:uid(),skip:[],...data});goTo()});
});
$('#fCancel').onclick=()=>$('#dm').close();

// Autocompletado: al escribir la descripción se sugieren movimientos anteriores
// parecidos; al elegir uno se copian su tipo, categoría, cuenta y monto.
let sugIdx=null,sugList=[],sugAct=-1;
const descEl=$('#fDesc'),sugEl=$('#fSug');
const accName=id=>(accBy(id)||{}).name||'';
function hideSug(){sugEl.hidden=true;sugList=[];sugAct=-1;descEl.setAttribute('aria-expanded','false');descEl.removeAttribute('aria-activedescendant')}
function drawSug(){
 sugEl.innerHTML=sugList.map((g,i)=>{const m=g.last;
  const info=m.type==='tr'?`Transferencia · ${accName(m.acc)} → ${accName(m.to)}`:`${catPath(m.cat)||'Sin categoría'} · ${accName(m.acc)}`;
  return `<li role="option" id="fSug${i}" data-i="${i}" aria-selected="${i===sugAct}"><b>${esc(g.desc)}</b><span>${esc(info)} · ${fm(m.amount)}${g.count>1?` · ${g.count} veces`:''}</span></li>`}).join('');
 if(sugAct>=0){descEl.setAttribute('aria-activedescendant','fSug'+sugAct);sugEl.children[sugAct].scrollIntoView({block:'nearest'})}
}
function showSug(){
 sugIdx??=descriptionIndex(S);
 sugList=suggest(sugIdx,descEl.value);sugAct=-1;
 if(!sugList.length){hideSug();return}
 sugEl.hidden=false;descEl.setAttribute('aria-expanded','true');drawSug();
}
const hasOpt=(sel,v)=>[...$(sel).options].some(o=>o.value===v);
function applySug(g,all=true){
 const m=g.last;descEl.value=g.desc;hideSug();
 if(editId&&all){ // Al editar solo se copia la categoría, para no mover el movimiento de cuenta sin querer.
  if(m.type===fType&&fType!=='tr'&&catBy(m.cat))$('#fCat').value=m.cat;return}
 if(all){setType(m.type);if(hasOpt('#fAcc',m.acc))$('#fAcc').value=m.acc;if(m.type==='tr'&&hasOpt('#fTo',m.to))$('#fTo').value=m.to;
  if(!$('#fAmt').value)$('#fAmt').value=m.amount}
 if(m.type!=='tr'&&m.type===fType&&catBy(m.cat))$('#fCat').value=m.cat;
}
descEl.addEventListener('input',showSug);
descEl.addEventListener('keydown',e=>{
 if(sugEl.hidden)return;
 if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();const n=sugList.length;sugAct=e.key==='ArrowDown'?(sugAct+1)%n:(sugAct<=0?n-1:sugAct-1);drawSug()}
 else if(e.key==='Enter'&&sugAct>=0){e.preventDefault();applySug(sugList[sugAct])}
 else if(e.key==='Escape'){e.preventDefault();e.stopPropagation();hideSug()}
});
$('#dm').addEventListener('cancel',e=>{if(!sugEl.hidden){e.preventDefault();hideSug()}});
// pointerdown (y no click) para elegir antes de que el campo pierda el foco.
sugEl.addEventListener('pointerdown',e=>{const li=e.target.closest('li[data-i]');if(!li)return;e.preventDefault();applySug(sugList[+li.dataset.i]);descEl.focus()});
descEl.addEventListener('blur',()=>{
 hideSug();
 // Si escribió exactamente una descripción conocida y no eligió categoría, se pone la de siempre.
 if(fType!=='tr'&&!$('#fCat').value){sugIdx??=descriptionIndex(S);const g=exactMatch(sugIdx,descEl.value);if(g)applySug(g,false)}
});
$('#fAdj').onclick=()=>{const a=$('#fAcc').value,d=$('#fDate').value;$('#dm').close();openAdj(null,a,d)};
$('#fDel').onclick=()=>{
 const m=S.mov.find(x=>x.id===editId),occD=editOcc;$('#dm').close();if(!m)return;
 if(isRec(m))ask('Eliminar movimiento recurrente',sc=>commit('Movimiento eliminado',()=>{if(sc==='one')(m.skip??=[]).push(occD);else S.mov=S.mov.filter(x=>x.id!==m.id)}));
 else commit('Movimiento eliminado',()=>{S.mov=S.mov.filter(x=>x.id!==m.id)});
};

// Diálogo de cuenta
let accId=null,accCol=COLORS[0];
function setCol(c){accCol=c;document.querySelectorAll('#aCol button').forEach(b=>b.setAttribute('aria-pressed',b.dataset.c===c))}
$('#aCol').innerHTML=COLORS.map(c=>`<button type="button" data-c="${c}" style="--c:${c}" aria-label="Color ${c}"></button>`).join('');
$('#aCol').addEventListener('click',e=>{const b=e.target.closest('button');if(b)setCol(b.dataset.c)});
function openAcc(id){
 const a=id?accBy(id):null;accId=a?a.id:null;
 $('#faT').textContent=a?'Editar cuenta':'Nueva cuenta';
 $('#aName').value=a?a.name:'';$('#aInit').value=a?a.init:0;
 setCol(a?a.color:COLORS[S.acc.length%COLORS.length]);
 $('#aDel').style.visibility=a?'visible':'hidden';$('#aAdj').hidden=!a;$('#aArch').hidden=!a;
 if(a){$('#aArch').textContent=a.arch?'Restaurar':'Archivar';$('#aArchInfo').textContent=a.arch?'Cuenta archivada: no aparece en tus cuentas ni cuenta en tu saldo neto. Sus movimientos se conservan.':'¿Ya no la usas? Archívala: se oculta y deja de contar en tu saldo neto, pero sus movimientos se conservan. Eliminar borra también sus movimientos.'}else $('#aArchInfo').textContent='';
 $('#da').showModal();$('#aName').focus();
}
$('#fa').addEventListener('submit',e=>{
 e.preventDefault();
 const data={name:$('#aName').value.trim()||'Cuenta',init:Math.round((parseFloat($('#aInit').value)||0)*100)/100,color:accCol};
 $('#da').close();
 commit(accId?'Cuenta actualizada':'Cuenta agregada',()=>{if(accId)Object.assign(accBy(accId),data);else S.acc.push({id:uid(),on:true,...data})});
});
$('#aCancel').onclick=()=>$('#da').close();
function setArch(id,v){const a=accBy(id);if(!a)return;commit(v?`${a.name} archivada`:`${a.name} restaurada`,()=>{a.arch=v;if(!v)a.on=true;if(lf.acc===id&&v)lf.acc=''})}
$('#aArch').onclick=()=>{const a=accBy(accId);$('#da').close();if(a)setArch(a.id,!a.arch)};
$('#archT').onclick=()=>{const h=!$('#archL').hidden;$('#archL').hidden=h;$('#archT').setAttribute('aria-expanded',!h);render()};
$('#archL').addEventListener('click',e=>{const b=e.target.closest('[data-unarch]');if(b)setArch(b.dataset.unarch,false)});
$('#aAdj').onclick=()=>{const id=accId;$('#da').close();openAdj(null,id,sel)};
$('#aDel').onclick=()=>{const id=accId;$('#da').close();commit('Cuenta y sus movimientos eliminados',()=>{S.acc=S.acc.filter(a=>a.id!==id);S.mov=S.mov.filter(m=>m.acc!==id&&m.to!==id)})};

// Categorías
function renderCats(){
 const n={};S.mov.forEach(m=>n[m.cat]=(n[m.cat]||0)+1);
 const row=(c,sub)=>`<li class="${sub?'sub':''}"><input value="${esc(c.name)}" data-cn="${esc(c.id)}" maxlength="30" aria-label="Nombre de categoría"><em>${sub?'':c.kind==='in'?'Ingreso · ':'Egreso · '}${n[c.id]||0} mov.</em><button class="ico" data-cd="${esc(c.id)}" aria-label="Eliminar ${esc(c.name)}">×</button></li>`;
 $('#catList').innerHTML=tops().map(c=>row(c,false)+kids(c.id).map(s=>row(s,true)).join('')).join('');
 const pv=$('#cPar').value;
 $('#cPar').innerHTML='<option value="">Categoría principal</option>'+tops().map(c=>`<option value="${esc(c.id)}">Dentro de ${esc(c.name)}</option>`).join('');
 $('#cPar').value=catBy(pv)?pv:'';syncKind();
}
function syncKind(){const p=catBy($('#cPar').value);$('#cKind').disabled=!!p;if(p)$('#cKind').value=p.kind}
$('#cPar').addEventListener('change',syncKind);
$('#mngCat').onclick=()=>{renderCats();$('#dc').showModal()};
$('#cDone').onclick=()=>$('#dc').close();
$('#catList').addEventListener('change',e=>{const i=e.target.closest('[data-cn]');if(!i)return;const c=catBy(i.dataset.cn),v=i.value.trim();if(c&&v&&v!==c.name)commit('Categoría renombrada',()=>{c.name=v})});
$('#catList').addEventListener('click',e=>{const b=e.target.closest('[data-cd]');if(!b)return;const c=catBy(b.dataset.cd);if(!c)return;
 if(c.parent)commit(`Subcategoría eliminada; sus movimientos pasaron a ${catPath(c.parent)}`,()=>{S.cat=S.cat.filter(x=>x.id!==c.id);S.mov.forEach(m=>{if(m.cat===c.id)m.cat=c.parent})});
 else{const ids=new Set([c.id,...kids(c.id).map(x=>x.id)]);commit('Categoría eliminada; sus movimientos quedaron sin categoría',()=>{S.cat=S.cat.filter(x=>!ids.has(x.id));S.mov.forEach(m=>{if(ids.has(m.cat))m.cat=''})})}
 renderCats()});
$('#fc').addEventListener('submit',e=>{e.preventDefault();const v=$('#cName').value.trim();if(!v)return;
 const p=catBy($('#cPar').value);
 commit(p?`Subcategoría agregada en ${p.name}`:'Categoría agregada',()=>{S.cat.push(p?{id:uid(),name:v,kind:p.kind,parent:p.id}:{id:uid(),name:v,kind:$('#cKind').value})});$('#cName').value='';renderCats()});

// Ajuste de saldo
let adjId=null,delArm=false;
function appBal(acc,date){return balancesAt(S,date,adjId||undefined)[acc]||0}
function updAdj(){
 const acc=$('#jAcc').value,c=appBal(acc,$('#jDate').value||sel),r=parseFloat($('#jReal').value);
 $('#jCalc').innerHTML=`Saldo en la app al cierre de ese día: <b class="${c<0?'neg':''}">${fm(c)}</b>`;
 if(isNaN(r)){$('#jDiff').textContent='';return null}
 const d=Math.round((r-c)*100)/100;
 $('#jDiff').innerHTML=d===0?'El saldo coincide: el ajuste queda en $0 y deja fijo el saldo de ese día.':`Monto del ajuste hoy: <b class="${d<0?'neg':'pos'}">${d<0?'−':'+'}${fm(Math.abs(d))}</b>`;
 return d;
}
function openAdj(m,acc,date){
 adjId=m?m.id:null;
 $('#jAcc').innerHTML=accOpts(m?[m.acc]:[acc]);
 $('#fjT').textContent=m?'Editar ajuste de saldo':'Ajustar saldo';
 $('#jAcc').value=m?m.acc:(accBy(acc)?acc:(actv([])[0]||{}).id);$('#jDate').value=m?m.date:(date||sel);
 $('#jReal').value=m?(typeof m.bal==='number'?m.bal:Math.round((appBal(m.acc,m.date)+m.amount)*100)/100):'';
 delArm=false;$('#jDel').textContent='Eliminar';
 $('#jDesc').value=m&&m.desc!=='Ajuste de saldo'?m.desc:'';
 $('#jDel').style.visibility=m?'visible':'hidden';$('#jErr').textContent=S.acc.length?'':'Primero crea una cuenta.';
 updAdj();$('#dj').showModal();$('#jReal').focus();
}
['#jAcc','#jDate','#jReal'].forEach(s=>{$(s).addEventListener('input',updAdj);$(s).addEventListener('change',updAdj)});
$('#fj').addEventListener('submit',e=>{
 e.preventDefault();const d=updAdj(),acc=$('#jAcc').value,date=$('#jDate').value;
 if(!acc)return $('#jErr').textContent='Primero crea una cuenta.';
 if(d===null)return $('#jErr').textContent='Escribe el saldo real.';
 const data={type:'adj',amount:d,bal:Math.round(parseFloat($('#jReal').value)*100)/100,acc,to:'',date,desc:$('#jDesc').value.trim()||'Ajuste de saldo',rep:'none',cat:''},id=adjId;
 $('#dj').close();
 commit(id?'Ajuste actualizado':'Ajuste de saldo registrado',()=>{const m=id&&S.mov.find(x=>x.id===id);if(m)Object.assign(m,data);else S.mov.push({id:uid(),skip:[],...data});sel=date;const dt=pd(date);view=new Date(dt.getFullYear(),dt.getMonth(),1)});
});
$('#jCancel').onclick=()=>$('#dj').close();
// Borrar un saldo fijo pide confirmación: sin él, los cambios en el pasado vuelven a mover el saldo de hoy.
$('#jDel').onclick=()=>{
 if(!delArm){delArm=true;$('#jDel').textContent='Sí, eliminar';$('#jErr').textContent='¿Eliminar este saldo fijo? Los movimientos anteriores volverán a afectar el saldo de este día y de los siguientes.';return}
 const id=adjId;$('#dj').close();commit('Ajuste eliminado',()=>{S.mov=S.mov.filter(x=>x.id!==id)})};
$('#dAdj').onclick=()=>openAdj(null,null,sel);
$('#dAcc').addEventListener('click',e=>{const b=e.target.closest('[data-adj]');if(b)openAdj(null,b.dataset.adj,sel)});

// ---------- Importar / exportar
let IMP=null;
function impSummary(){
 const o=IMP.items,inc=$('#iProv')?$('#iProv').checked:true,list=o.filter(m=>inc||!m.prov),mode=(document.querySelector('[name=iMode]:checked')||{}).value||(S.mov.length?'add':'replace');
 const cnt=t=>list.filter(m=>m.type===t).length,provN=o.filter(m=>m.prov).length;
 const accs=[...new Set(list.flatMap(m=>[m.accName,m.toName]).filter(Boolean))];
 const cats=new Set(list.filter(m=>m.path&&m.path.length).map(m=>m.type+'|'+m.path.join('›')));
 const exist=new Set(S.mov.map(m=>m.ext).filter(Boolean)),dupe=mode==='add'?list.filter(m=>m.ext&&exist.has(m.ext)).length:0;
 const fd=d=>pd(d).toLocaleDateString('es-MX',{day:'numeric',month:'short',year:'numeric'});
 return {list,mode,dupe,html:`<div class="sum">
  <div><b>${list.length-dupe}</b><span>movimientos a importar</span></div>
  <div><b>${cnt('out')}</b><span>egresos</span></div><div><b>${cnt('in')}</b><span>ingresos</span></div>
  <div><b>${cnt('tr')}</b><span>transferencias (${IMP.mergedTransfers} duplicadas unidas)</span></div>
  <div><b>${cnt('adj')}</b><span>ajustes de saldo</span></div><div><b>${cats.size}</b><span>categorías y subcategorías</span></div></div>
 <p class="lbl">${list.length?`Del ${fd(list[0].date)} al ${fd(list[list.length-1].date)}.`:''}${IMP.skipped?` Se omiten ${IMP.skipped} filas sin fecha o con importe cero.`:''}${dupe?` ${dupe} ya existían y se omiten.`:''}</p>
 <p id="iAccs"><b>Cuentas:</b> ${accs.map(esc).join(', ')}</p>
 ${provN?`<label class="chk"><input type="checkbox" id="iProv" ${inc?'checked':''}> Incluir ${provN} movimientos provisionales (quedan marcados “por confirmar” y se ven atenuados)</label>`:''}
 <label class="chk"><input type="radio" name="iMode" value="replace" ${mode==='replace'?'checked':''}> Reemplazar todo lo actual (cuentas, categorías y movimientos)</label>
 <label class="chk"><input type="radio" name="iMode" value="add" ${mode==='add'?'checked':''}> Agregar a lo que ya tengo (omite los que ya se importaron)</label>`};
}
function showImp(){const s=impSummary();$('#iInfo').innerHTML=s.html;$('#iGo').disabled=!(s.list.length-s.dupe);$('#iGo').textContent=`Importar ${s.list.length-s.dupe} movimientos`}
function openImp(){IMP=null;$('#iFile').value='';$('#iInfo').innerHTML='';$('#iErr').textContent='';$('#iGo').disabled=true;$('#iGo').textContent='Importar';$('#di').showModal()}
$('#iFile').addEventListener('change',e=>{
 const f=e.target.files[0];if(!f)return;$('#iErr').textContent='';$('#iInfo').innerHTML='<p class="lbl">Leyendo…</p>';
 f.text().then(t=>{
  if(/^﻿?\s*\{/.test(t)){
   const B=parseBackup(t);
   if(!B){$('#iInfo').innerHTML='';$('#iErr').textContent='Ese JSON no es un respaldo de esta app.';return}
   IMP={backup:B};$('#iInfo').innerHTML=`<p>Respaldo con <b>${B.mov.length}</b> movimientos, ${B.acc.length} cuentas y ${B.cat.length} categorías. Al restaurarlo se reemplaza todo lo actual (puedes deshacer).</p>`;$('#iGo').disabled=false;$('#iGo').textContent='Restaurar respaldo';return}
  const res=buildImport(parseCSV(t));if(res.error){$('#iInfo').innerHTML='';$('#iErr').textContent=res.error;return}IMP=res;showImp()})
  .catch(()=>{$('#iInfo').innerHTML='';$('#iErr').textContent='No pude leer el archivo.'});
});
$('#iInfo').addEventListener('change',()=>IMP&&showImp());
$('#iCancel').onclick=()=>$('#di').close();
$('#iGo').onclick=()=>{
 if(!IMP)return;
 if(IMP.backup){const B=IMP.backup;$('#di').close();commit('Respaldo restaurado',()=>{S=structuredClone(B)});return}
 const{list,mode}=impSummary();$('#di').close();
 const r=applyImport(S,list,mode);
 commit(`Importados ${r.added} movimientos`,()=>{S=r.state;lf={...lf,cat:'',acc:''}});
};
function openExp(){
 $('#xText').value=exportCSV(S,lastRows);
 $('#xInfo').textContent=`${lastRows.length} movimientos (los que muestra la tabla con el periodo y filtros actuales). Este formato se puede volver a importar.`;
 $('#xMsg').textContent='';$('#dx').showModal();
}
const download=(name,text,type)=>{const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([text],{type}));a.download=name;document.body.append(a);a.click();setTimeout(()=>{URL.revokeObjectURL(a.href);a.remove()},1000)};
$('#xBak').onclick=()=>{$('#xText').value=JSON.stringify(S);$('#xInfo').textContent=`Respaldo completo: ${S.mov.length} movimientos, ${S.acc.length} cuentas y ${S.cat.length} categorías, con series recurrentes y cuentas archivadas. Se restaura desde Importar.`;$('#xMsg').textContent=''};
$('#xDown').onclick=()=>{const t=$('#xText').value,json=t.startsWith('{');download(`finanzas-${TODAY}.${json?'json':'csv'}`,json?t:'﻿'+t,json?'application/json':'text/csv;charset=utf-8')};
$('#bExp').onclick=openExp;$('#bImp').onclick=openImp;
$('#sImp').onclick=()=>{if(location.hash!=='#movimientos')location.hash='movimientos';openImp()};
$('#xClose').onclick=()=>$('#dx').close();
$('#xCopy').onclick=()=>{const t=$('#xText');
 Promise.resolve().then(()=>navigator.clipboard.writeText(t.value)).then(()=>$('#xMsg').textContent='Copiado.')
  .catch(()=>{t.focus();t.select();$('#xMsg').textContent='No se pudo copiar automáticamente: el texto quedó seleccionado, cópialo con Ctrl+C o Cmd+C.'})};

// ---------- Sesión y bienvenida
$('#who').textContent=cloud?email:'Modo local: los datos se guardan solo en este navegador.';
$('#signOut').hidden=!cloud;
$('#signOut').onclick=()=>onSignOut&&onSignOut();
if(!S.acc.length&&!S.mov.length){
 if(!S.cat.length)S.cat=defaultCategories();
 $('#dw').showModal();
}
$('#wImp').onclick=()=>{$('#dw').close();openImp()};
$('#wAcc').onclick=()=>{$('#dw').close();openAcc(null)};
$('#wClose').onclick=()=>$('#dw').close();

// Cambios hechos en otro dispositivo
const pull=()=>{if(document.visibilityState!=='visible'||document.querySelector('dialog[open]'))return;
 store.refresh().then(ns=>{if(ns){S=ns;render()}})};
document.addEventListener('visibilitychange',pull);
setInterval(pull,60_000);

route();
}
