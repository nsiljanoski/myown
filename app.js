'use strict';
const KEY='mywealth.v1';
const blank=()=>({settings:{currency:'EUR',avKey:'',fhKey:'',buffer:6,backupDays:7},savings:[],crypto:[],securities:[],property:[],debts:[],income:[],expenses:[],history:[],fx:{},msg:''});
let db=blank();
let tab='Overview';
const $=s=>document.querySelector(s);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const num=v=>{const n=parseFloat(String(v??'').replace(',','.'));return isFinite(n)?n:0};
const uid=()=>Date.now().toString(36)+Math.random().toString(36).slice(2,6);
const iso=d=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
const today=()=>iso(new Date());
const days=d=>d?Math.floor((Date.now()-new Date(d))/864e5):9999;
const base=()=>db.settings.currency;
const money=(v,d=0)=>new Intl.NumberFormat('de-DE',{style:'currency',currency:base(),maximumFractionDigits:d,minimumFractionDigits:d}).format(v||0);

/* ---------- currency ---------- */
// db.fx[c] = units of currency c per 1 unit of base currency
function toBase(v,c){
  c=c||base(); if(c===base())return v;
  if(c==='GBX'){v/=100;c='GBP';if(c===base())return v}
  return db.fx[c]?v/db.fx[c]:NaN;
}
const safe=v=>isFinite(v)?v:0;

/* ---------- valuation ---------- */
const savVal=s=>safe(toBase(num(s.balance),s.currency));
const cryVal=c=>num(c.qty)*num(c.price);           // price is stored in base currency
const secVal=s=>safe(toBase(num(s.qty)*num(s.price),s.currency));
function propVal(p){
  let v=num(p.override)||num(p.land)*num(p.landPrice)+num(p.area)*num(p.areaPrice);
  const years=Math.max(0,days(p.valued||today()))/365.25;
  v*=Math.pow(1+num(p.trend)/100,years);
  return v*(p.share===''||p.share==null?100:num(p.share))/100;
}
const sum=(a,f)=>a.reduce((t,x)=>t+f(x),0);
function totals(){
  const t={Savings:sum(db.savings,savVal),Crypto:sum(db.crypto,cryVal),'ETF / Stocks':sum(db.securities,secVal),Property:sum(db.property,propVal)};
  const assets=sum(Object.values(t),x=>x), debt=sum(db.debts,d=>num(d.balance));
  return {t,assets,debt,net:assets-debt};
}

/* ---------- cashflow ---------- */
const STEP={monthly:1,quarterly:3,yearly:12};
const perMonth=x=>x.freq==='once'?0:num(x.amount)/STEP[x.freq];
const ym=d=>d.slice(0,7);
const mIndex=s=>{const[y,m]=s.split('-').map(Number);return y*12+m-1};
// amount of an entry that falls due in month "YYYY-MM"
function dueIn(x,month){
  const start=x.date||today();
  if(x.freq==='once')return ym(start)===month?num(x.amount):0;
  const diff=mIndex(month)-mIndex(start);
  if(diff<0||(x.end&&month>ym(x.end)))return 0;
  return diff%STEP[x.freq]===0?num(x.amount):0;
}
function months(from,n){const d=new Date();return Array.from({length:n},(_,i)=>ym(iso(new Date(d.getFullYear(),d.getMonth()+from+i,1))))}
const flow=m=>({m,inc:sum(db.income,x=>dueIn(x,m)),exp:sum(db.expenses,x=>dueIn(x,m))});
const active=x=>x.freq!=='once'&&(!x.end||x.end>=today())&&(x.date||today())<=iso(new Date(Date.now()+366*864e5));

/* ---------- insights ---------- */
function insights(){
  const out=[], add=(level,title,text)=>out.push({level,title,text});
  const exp=db.expenses.filter(active), inc=db.income.filter(active);
  const mExp=sum(exp,perMonth), mInc=sum(inc,perMonth);
  const irr=months(-11,12).reduce((t,m)=>t+sum(db.income.filter(x=>x.freq==='once'),x=>dueIn(x,m)),0);
  if(mInc){
    const rate=(mInc-mExp)/mInc*100;
    add(rate<0?'bad':rate<10?'warn':'good',`Regular savings rate: ${rate.toFixed(0)} %`,
      `${money(mInc)} regular income minus ${money(mExp)} regular costs per month. ${irr?`Irregular income of the last 12 months (${money(irr)}) is not counted.`:''}`);
  }
  // duplicates
  const seen={};
  exp.filter(e=>!e.auto).forEach(e=>{const k=(e.name||'').toLowerCase().replace(/[^a-z0-9äöüß]/g,'');(seen[k]=seen[k]||[]).push(e)});
  Object.values(seen).filter(a=>a.length>1).forEach(a=>add('warn',`Possible duplicate: ${a[0].name}`,`Entered ${a.length} times, together ${money(sum(a,perMonth)*12)} per year.`));
  const cats={};exp.filter(e=>['Insurance','Subscriptions','Telecom'].includes(e.category)).forEach(e=>(cats[e.category]=cats[e.category]||[]).push(e));
  Object.entries(cats).filter(([c,a])=>a.length>=(c==='Subscriptions'?3:2)).forEach(([c,a])=>add('warn',`${a.length} ${c==='Subscriptions'?'subscriptions':c.toLowerCase()+' contracts'}`,`${a.map(e=>e.name).join(', ')}: ${money(sum(a,perMonth)*12)} per year. Check for overlap or unused ones.`));
  // price increases
  db.expenses.forEach(e=>{const h=e.prev;if(h&&num(e.amount)>num(h.amount)&&days(h.date)<=365)
    add('warn',`Price increase: ${e.name}`,`${money(num(h.amount),2)} → ${money(num(e.amount),2)} (${money((num(e.amount)-num(h.amount))*12/(STEP[e.freq]||12),0)} more per year). Check cancellation or switching options.`)});
  // unusual one-off costs
  const once=db.expenses.filter(e=>e.freq==='once');
  once.forEach(e=>{const peers=once.filter(o=>o!==e&&o.category===e.category).map(o=>num(o.amount)).sort((a,b)=>a-b);
    if(peers.length>=3&&days(e.date)<=90){const med=peers[Math.floor(peers.length/2)];
      if(med&&num(e.amount)>2.5*med)add('warn',`Unusual cost: ${e.name}`,`${money(num(e.amount))} against a typical ${money(med)} in ${e.category}.`)}});
  // biggest optional costs
  const opt=exp.filter(e=>e.essential==='no').sort((a,b)=>perMonth(b)-perMonth(a));
  if(opt.length)add('info',`Saving potential: ${money(sum(opt,perMonth)*12*0.3)} per year`,`If you cut 30 % of optional costs (${money(sum(opt,perMonth)*12)} per year). Largest: ${opt.slice(0,3).map(e=>e.name).join(', ')}.`);
  // reserve for non-monthly bills
  const lumpy=exp.filter(e=>e.freq!=='monthly');
  if(lumpy.length)add('info',`Set aside ${money(sum(lumpy,perMonth))} per month`,'This covers your quarterly and yearly bills so they do not hit one month at once.');
  const next=months(0,12).map(flow).filter(f=>f.exp>f.inc&&mInc);
  if(next.length)add('warn','Months where costs exceed income',next.map(f=>`${f.m} (${money(f.inc-f.exp)})`).join(', '));
  // buffer, debt, concentration
  const T=totals(), cash=T.t.Savings;
  if(mExp){const n=cash/mExp;const goal=num(db.settings.buffer)||6;
    add(n<3?'bad':n<goal?'warn':'good',`Cash buffer: ${n.toFixed(1)} months`,n<goal?`${money(goal*mExp-cash)} short of your ${goal}-month target.`:`${money(cash-goal*mExp)} above your ${goal}-month target.`)}
  const low=db.savings.filter(s=>num(s.rate)<1&&savVal(s)>2000);
  if(low.length)add('warn','Cash earning under 1 %',`${low.map(s=>s.name).join(', ')}: ${money(sum(low,savVal))}. Compare current savings-account rates.`);
  const maxSav=Math.max(0,...db.savings.map(s=>num(s.rate)));
  db.debts.filter(d=>num(d.rate)>maxSav+2&&num(d.balance)>0).forEach(d=>add('warn',`Costly debt: ${d.name}`,`${num(d.rate)} % interest, more than your best savings rate (${maxSav} %). Compare early repayment with keeping the cash, including any fees.`));
  if(T.assets){const[k,v]=Object.entries(T.t).sort((a,b)=>b[1]-a[1])[0];if(v/T.assets>0.6)add('info',`${Math.round(v/T.assets*100)} % of assets in ${k}`,'A large share in one class means its swings drive your net worth.')}
  // stale or missing data
  const stale=[...db.savings.filter(s=>days(s.updated)>45).map(s=>s.name),...db.property.filter(p=>days(p.valued)>365).map(p=>p.name),
    ...db.securities.filter(s=>days(s.priceDate)>7).map(s=>s.name),...db.crypto.filter(c=>days(c.priceDate)>7).map(c=>c.name)];
  if(stale.length)add('info','Values to update',stale.join(', '));
  const nofx=[...db.savings,...db.securities].filter(x=>!isFinite(toBase(1,x.currency)));
  if(nofx.length)add('bad','Missing exchange rate',`${nofx.map(x=>x.name).join(', ')} counted as 0. Tap "Update prices".`);
  return out;
}

/* ---------- prices ---------- */
async function getJSON(url){const r=await fetch(url);if(!r.ok)throw new Error('HTTP '+r.status);return r.json()}
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
let refreshing=false;
async function refresh(btn){
  if(refreshing)return; refreshing=true;
  const errors=[]; if(btn){btn.disabled=true;btn.textContent='Updating…'}
  const need=[...new Set([...db.savings,...db.securities].map(x=>x.currency==='GBX'?'GBP':x.currency).concat('USD').filter(c=>c&&c!==base()))];
  if(need.length)try{const j=await getJSON(`https://api.frankfurter.dev/v1/latest?base=${base()}&symbols=${need.join(',')}`);Object.assign(db.fx,j.rates)}catch(e){errors.push('exchange rates')}
  if(db.crypto.length)try{
    const cur=base().toLowerCase();
    const j=await getJSON(`https://api.coingecko.com/api/v3/simple/price?ids=${db.crypto.map(c=>encodeURIComponent(c.coin)).join(',')}&vs_currencies=${cur}`);
    db.crypto.forEach(c=>{const p=j[c.coin]?.[cur];if(p!=null){c.price=p;c.priceDate=today()}else errors.push(c.name)});
  }catch(e){errors.push('crypto (try again in a minute)')}
  for(const s of db.securities){
    try{
      if(s.source==='finnhub'){
        if(!db.settings.fhKey)throw new Error('no key');
        const j=await getJSON(`https://finnhub.io/api/v1/quote?symbol=${encodeURIComponent(s.symbol)}&token=${encodeURIComponent(db.settings.fhKey)}`);
        if(!j.c)throw new Error('no quote'); s.price=j.c;s.priceDate=today();
      }else if(s.source==='alpha'){
        if(!db.settings.avKey)throw new Error('no key');
        if(s.priceDate===today())continue; // free tier: 25 requests per day
        const j=await getJSON(`https://www.alphavantage.co/query?function=GLOBAL_QUOTE&symbol=${encodeURIComponent(s.symbol)}&apikey=${encodeURIComponent(db.settings.avKey)}`);
        const p=num(j['Global Quote']?.['05. price']);
        if(!p)throw new Error('no quote'); s.price=p;s.priceDate=today();
        await sleep(1300);
      }
    }catch(e){errors.push(`${s.name} (${e.message})`)}
  }
  db.msg=errors.length?'Not updated: '+errors.join(', '):'Prices updated '+new Date().toLocaleString('de-DE');
  refreshing=false;
  snapshot();save();render();
}
function snapshot(){
  const T=totals(); if(!T.assets&&!T.debt)return;
  const d=today(); db.history=db.history.filter(h=>h.d!==d).concat({d,v:Math.round(T.net),c:base()}).slice(-730);
}

/* ---------- forms ---------- */
const CUR=['EUR','USD','CHF','GBP','GBX'];
const CATS=['Housing','Utilities','Food','Transport','Insurance','Telecom','Subscriptions','Health','Leisure','Taxes','Other'];
const F=(k,label,type='text',opt)=>({k,label,type,opt});
const FORMS={
  savings:['Savings account',[F('category','Type','select',['Tagesgeld','Girokonto','Festgeld','Cash','Other']),F('balance','Balance','number'),F('currency','Currency','select',CUR),F('rate','Interest % per year','number'),F('updated','Balance as of','date'),F('name','Label (optional)')]],
  crypto:['Crypto holding',[F('name','Coin name'),F('coin','CoinGecko ID (e.g. bitcoin, ethereum, solana)'),F('qty','Amount held','number'),F('cost',"Total paid (base currency, optional)",'number'),F('price','Price per coin (filled by update)','number')]],
  securities:['ETF / stock',[F('name','Name'),F('source','Price source','select',[['alpha','Alpha Vantage (incl. Xetra, end of day)'],['finnhub','Finnhub (US listings)'],['manual','Manual']]),F('symbol','Symbol (e.g. EUNL.DEX, AAPL)'),F('currency','Listing currency','select',CUR),F('qty','Shares','number'),F('cost','Total paid (listing currency, optional)','number'),F('price','Price per share (filled by update)','number')]],
  property:['Property',[F('kind','Type','select',['Apartment','House','Land','Plot','Other']),F('location','Location (town and district or postcode)'),F('land','Plot area m²','number'),F('area','Living area m² (buildings)','number'),
    F('built','Year built','number'),F('condition','Condition','select',[['','Not set'],'New or renovated','Good','Needs work']),F('water','Distance to lake, river or sea','select',[['','Not set'],'On the water','Under 500 m','500 m to 2 km','Over 2 km']),F('centre','Distance to town centre','select',[['','Not set'],'In the centre','Under 3 km','3 to 10 km','Over 10 km']),F('transit','Public transport','select',[['','Not set'],'Walking distance','Limited','Car needed']),F('extras','Extras (view, garden, garage, noise …)'),
    F('share','Your ownership %','number'),F('areaPrice','Price per m² of living area, land included (AI or your own)','number'),F('landPrice','Price per m² of land (land and plots)','number'),F('override','Or total value (overrides the above)','number'),F('trend','Price change % per year','number'),F('valued','Values as of','date'),F('name','Label (optional)')]],
  debts:['Loan / debt',[F('category','Type','select',['Mortgage','Car loan','Consumer loan','Credit card','Other loan']),F('balance','Remaining amount (base currency)','number'),F('rate','Interest % per year','number'),F('name','Label (optional)')]],
  income:['Income',[F('category','Type','select',['Salary','Side job','Rent received','Interest / dividends','Bonus','Gift','Other income']),F('amount','Amount (net)','number'),F('freq','Frequency','select',[['monthly','Monthly'],['quarterly','Quarterly'],['yearly','Yearly'],['once','Irregular (once)']]),F('date','First / payment date','date'),F('end','Ends (optional)','date'),F('name','Label (optional)')]],
  expenses:['Expense',[F('amount','Amount','number'),F('freq','Frequency','select',[['monthly','Monthly'],['quarterly','Quarterly'],['yearly','Yearly'],['once','One-off']]),F('category','Category','select',CATS),F('essential','Essential?','select',[['yes','Yes'],['no','No, optional']]),F('date','First / payment date','date'),F('end','Ends (optional)','date'),F('name','Label (optional)')]]
};
const autoName=(type,d)=>type==='property'?[d.kind,d.location].filter(Boolean).join(', '):d.category;
function edit(type,id){
  if(type==='crypto')return editCoin(id);
  if(type==='securities')return editTicker(id);
  const [title,fields]=FORMS[type], old=db[type].find(x=>x.id===id), it=old||{currency:base(),updated:today(),valued:today(),date:today(),share:100};
  const dlg=$('#dlg');
  dlg.innerHTML=`<form method="dialog"><h2>${old?'Edit':'Add'}: ${title}</h2>${fields.map(f=>{
    const v=f.k==='name'&&it.auto?'':it[f.k]??'';
    const ctl=f.type==='select'?`<select name="${f.k}">${f.opt.map(o=>{const[a,b]=Array.isArray(o)?o:[o,o];return`<option value="${a}" ${a===v?'selected':''}>${b}</option>`}).join('')}</select>`
      :`<input name="${f.k}" type="${f.type==='date'?'date':'text'}" ${f.type==='number'?'inputmode="decimal"':''} value="${esc(v)}" ${f.k==='name'?'list="labels" autocomplete="off"':''}>`;
    return`<label>${f.label}${ctl}</label>`}).join('')}
    <datalist id="labels">${[...new Set(db[type].filter(x=>!x.auto).map(x=>x.name))].map(n=>`<option value="${esc(n)}">`).join('')}</datalist>
    ${type==='property'?'<div class="btns"><button value="ai">Save and estimate price with AI</button></div>':''}
    <div class="btns"><button class="pri" value="ok">Save</button><button value="no" formnovalidate>Cancel</button>${old?'<button value="del" formnovalidate class="bad">Delete</button>':''}</div></form>`;
  dlg.returnValue='';
  dlg.onclose=()=>{
    const r=dlg.returnValue;
    if(r==='del'&&confirm('Delete this entry?'))db[type]=db[type].filter(x=>x!==old);
    else if(r==='ok'||r==='ai'){
      const data=Object.fromEntries(new FormData(dlg.querySelector('form')));
      if(type==='expenses'&&old&&old.freq===data.freq&&num(old.amount)!==num(data.amount))data.prev={amount:old.amount,date:today()};
      if((type==='crypto'||type==='securities')&&data.price&&(!old||num(old.price)!==num(data.price)))data.priceDate=today();
      if(type==='crypto')data.coin=data.coin.trim().toLowerCase();
      data.name=(data.name||'').trim(); data.auto=!data.name; if(data.auto)data.name=autoName(type,data);
      let item=old;
      if(old)Object.assign(old,data);else db[type].push(item={id:uid(),...data});
      if(r==='ai'){snapshot();save();render();return estimate(item)}
    }else return;
    snapshot();save();render();
  };
  dlg.showModal();
}

/* ---------- views ---------- */
function list(type,title,value,sub){
  return`<section class="card"><div class="head"><h2>${title}</h2><button data-add="${type}">+ Add</button></div>${
    db[type].length?db[type].map(x=>`<div class="row" role="button" tabindex="0" data-edit="${type}:${x.id}"><div>${esc(x.name)}<div class="mut">${esc(sub(x))}</div></div><div>${value(x)}</div></div>`).join(''):'<div class="mut">Nothing yet.</div>'}</section>`;
}
function gain(v,cost){if(!num(cost))return'';const g=v-cost;return`<div class="${g<0?'bad':'good'}">${g<0?'':'+'}${money(g)}</div>`}
function chart(data){ // grouped income / expense bars
  const max=Math.max(1,...data.flatMap(d=>[d.inc,d.exp])), w=360/data.length;
  return`<svg viewBox="0 0 360 120" role="img" aria-label="Income and costs per month">${data.map((d,i)=>`<rect x="${i*w+4}" y="${100-d.inc/max*96}" width="${w/2-4}" height="${d.inc/max*96}" fill="var(--c1)"/><rect x="${i*w+w/2}" y="${100-d.exp/max*96}" width="${w/2-4}" height="${d.exp/max*96}" fill="var(--c3)"/><text x="${i*w+w/2}" y="114" text-anchor="middle">${d.m.slice(5)}</text>`).join('')}</svg><div class="mut">Blue: income, amber: costs. Highest bar ${money(max)}</div>`;
}
function dueDate(x,m){
  const[y,mo]=m.split('-').map(Number), day=Math.min(+(x.date||today()).slice(8),new Date(y,mo,0).getDate());
  return`${m}-${String(day).padStart(2,'0')}`;
}
function ring(T){ // allocation ring around the net worth
  let at=0; const C=2*Math.PI*88;
  const arcs=Object.values(T.t).map((v,i)=>{const len=T.assets?v/T.assets*C:0;const a=len?`<circle cx="100" cy="100" r="88" fill="none" stroke="var(--c${i+1})" stroke-width="10" stroke-dasharray="${Math.max(1,len-2)} ${C}" stroke-dashoffset="${-at}" transform="rotate(-90 100 100)"/>`:'';at+=len;return a}).join('');
  return`<div class="ring"><svg viewBox="0 0 200 200" aria-hidden="true"><circle cx="100" cy="100" r="88" fill="none" stroke="var(--line)" stroke-width="10"/><circle cx="100" cy="100" r="76" fill="none" stroke="var(--line)" stroke-dasharray="1 7"/>${arcs}</svg><div><span class="mut">Net worth</span><span class="big">${money(T.net)}</span></div></div>`;
}
const VIEWS={
  Overview(){
    const T=totals(), f=flow(ym(today())), left=f.inc-f.exp;
    const empty=!T.assets&&!T.debt&&!db.income.length&&!db.expenses.length;
    if(empty)return`<h1>My Wealth</h1><section class="card"><h2>Start with what you have</h2><p class="mut">Add a savings account, or try the app with example data first.</p><div class="btns"><button class="pri" data-add="savings">Add savings account</button><button data-act="demo">Load example data</button></div></section>`;
    const h=db.history.filter(x=>x.c===base()), prev=h.filter(x=>x.d<today()).pop();
    const delta=prev?T.net-prev.v:null;
    const upcoming=months(0,3).flatMap(m=>db.expenses.filter(e=>e.freq!=='monthly'&&dueIn(e,m)).map(e=>({e,d:dueDate(e,m)}))).filter(x=>x.d>=today()).sort((a,b)=>a.d.localeCompare(b.d)).slice(0,3);
    const order={bad:0,warn:1,info:2,good:3}, top=insights().sort((a,b)=>order[a.level]-order[b.level])[0];
    const lo=Math.min(...h.map(x=>x.v)), hi=Math.max(...h.map(x=>x.v));
    return`<h1>Overview</h1>
    <div class="hero">${ring(T)}</div>
    <p class="mut" style="text-align:center;margin-top:-8px">Assets ${money(T.assets)}, debts ${money(T.debt)}${delta==null?'':`<br><span class="${delta<0?'bad':'good'}">${delta<0?'Down':'Up'} ${money(Math.abs(delta))} since ${prev.d}</span>`}</p>
    <div class="legend">${Object.entries(T.t).map(([k,v],i)=>`<button data-tab="Assets"><span class="mut"><i style="background:var(--c${i+1})"></i>${k}</span><b>${money(v)}</b><span class="mut">${T.assets?Math.round(v/T.assets*100):0} %</span></button>`).join('')}</div>
    <section class="card"><h2>This month</h2><div class="stats"><div><span class="mut">Income</span><b class="good">${money(f.inc)}</b></div><div><span class="mut">Costs</span><b class="warn">${money(f.exp)}</b></div><div><span class="mut">Left over</span><b class="${left<0?'bad':''}">${money(left)}</b></div></div><div class="bar" title="Share of income spent"><i style="width:${f.inc?Math.min(100,f.exp/f.inc*100):0}%;background:var(--c3)"></i></div></section>
    ${upcoming.length?`<section class="card"><h2>Coming up</h2>${upcoming.map(x=>`<div class="row" role="button" tabindex="0" data-edit="expenses:${x.e.id}"><div>${esc(x.e.name)}<div class="mut">${x.d}</div></div><div>${money(num(x.e.amount),2)}</div></div>`).join('')}</section>`:''}
    ${top?`<section class="card"><h2 class="${top.level==='info'?'':top.level}">${esc(top.title)}</h2><p class="mut">${esc(top.text)}</p><button data-tab="Insights">See all insights</button></section>`:''}
    ${h.length>1?`<section class="card"><h2>Net worth over time</h2><svg viewBox="0 0 360 80" role="img" aria-label="Net worth history"><polyline fill="none" stroke="var(--ac)" stroke-width="2.5" points="${h.map((x,i)=>`${i/(h.length-1)*354+3},${74-(x.v-lo)/((hi-lo)||1)*66}`).join(' ')}"/></svg><div class="mut">Since ${h[0].d}</div></section>`:''}
    <button data-act="refresh">Update prices</button><p class="mut">${esc(db.msg)}</p>`;
  },
  Assets(){return`<h1>Assets</h1><button class="pri" data-act="refresh">Update prices</button><p class="mut">${esc(db.msg)}</p>`+
    list('savings','Savings',x=>money(savVal(x)),x=>`${num(x.rate)} % · as of ${x.updated||'–'}`)+
    list('crypto','Crypto',x=>money(cryVal(x))+gain(cryVal(x),num(x.cost)),x=>`${x.qty} × ${money(num(x.price),2)} · ${x.priceDate||'no price yet'}`)+
    list('securities','ETF / Stocks',x=>money(secVal(x))+gain(secVal(x),safe(toBase(num(x.cost),x.currency))),x=>`${x.qty} × ${num(x.price).toFixed(2)} ${x.currency} · ${x.priceDate||'no price yet'}`)+
    list('property','Property (estimate)',x=>money(propVal(x)),x=>`${x.kind} · ${x.location||''} · ${x.valued||''}`)+
    `<p class="mut">Look up land values: <a style="color:var(--ac)" href="https://www.bodenrichtwerte-boris.de/" target="_blank" rel="noopener">BORIS-D</a></p>`+
    list('debts','Loans and debts',x=>money(num(x.balance)),x=>`${num(x.rate)} %`)},
  Cashflow(){
    const fl=x=>`${x.freq==='once'?'once':x.freq} · ${x.date||''}${x.category?' · '+x.category:''}`;
    const mi=sum(db.income.filter(active),perMonth), me=sum(db.expenses.filter(active),perMonth);
    const byCat=CATS.map(c=>[c,sum(db.expenses.filter(e=>e.category===c&&active(e)),perMonth)]).filter(x=>x[1]).sort((a,b)=>b[1]-a[1]);
    return`<h1>Cashflow</h1><section class="card"><div class="mut">Regular, averaged per month</div><div class="big ${mi-me<0?'bad':''}">${money(mi-me)}</div><div class="mut">${money(mi)} income · ${money(me)} costs</div></section>
    <section class="card"><h2>Next 6 months</h2>${chart(months(0,6).map(flow))}</section>`+
    (byCat.length?`<section class="card"><h2>Costs by category / month</h2>${byCat.map(([c,v])=>`<div style="margin-top:8px"><div class="head"><span>${c}</span><span>${money(v)}</span></div><div class="bar"><i style="width:${v/byCat[0][1]*100}%"></i></div></div>`).join('')}</section>`:'')+
    list('income','Income',x=>money(num(x.amount),2),fl)+list('expenses','Expenses',x=>money(num(x.amount),2),fl);
  },
  Insights(){
    const a=insights(), order={bad:0,warn:1,info:2,good:3}; a.sort((x,y)=>order[x.level]-order[y.level]);
    return`<h1>Insights</h1>${a.length?a.map(i=>`<section class="card"><h2 class="${i.level==='info'?'':i.level}">${esc(i.title)}</h2><div class="mut">${esc(i.text)}</div></section>`).join(''):'<p class="mut">Add income, expenses and assets to see findings.</p>'}<p class="mut">Simple rule-based checks on what you typed in, not financial advice.</p>`;
  },
  Settings(){const s=db.settings;return`<h1>Settings</h1><section class="card">
    <label>Appearance<select data-set="theme">${[['dark','Dark'],['light','Light'],['auto','Follow phone']].map(([v,n])=>`<option value="${v}" ${setTheme()===v?'selected':''}>${n}</option>`).join('')}</select></label>
    <label>Base currency<select data-set="currency">${['EUR','CHF','USD','GBP'].map(c=>`<option ${c===s.currency?'selected':''}>${c}</option>`).join('')}</select></label>
    <div class="mut">Amounts for loans, property, cashflow and crypto cost are not converted if you change this.</div>
    <label>Alpha Vantage key (free)<input data-set="avKey" value="${esc(s.avKey)}" autocomplete="off"></label>
    <label>Finnhub key (free)<input data-set="fhKey" value="${esc(s.fhKey)}" autocomplete="off"></label>
    <label>Claude API key (for property estimates, paid)<input data-set="aiKey" type="password" value="${esc(s.aiKey||'')}" autocomplete="off"></label>
    <p class="mut">Create it at <a href="https://platform.claude.com" target="_blank" rel="noopener">platform.claude.com</a> and set a low spending limit.</p>
    <label>Cash buffer target (months)<input data-set="buffer" inputmode="numeric" value="${esc(s.buffer)}"></label></section>
    <section class="card"><h2>App lock</h2><div class="mut">${lock?'On. Data is encrypted. Locks after 1 minute in the background. A forgotten PIN cannot be recovered.':'Off. Data is stored unencrypted.'}</div>
    <div class="btns"><button data-act="pin">${lock?'Change PIN':'Set PIN'}</button>${lock?`<button data-act="bio">${lock.bio?'Renew':'Add'} fingerprint / face</button><button data-act="locknow">Lock now</button><button data-act="unlockoff" class="bad">Turn lock off</button>`:''}</div></section>
    <section class="card"><h2>Backup</h2><label>Automatic schedule<select data-set="backupDays">${[[0,'Off'],[1,'Daily'],[7,'Weekly'],[30,'Monthly']].map(([v,n])=>`<option value="${v}" ${num(s.backupDays)===v?'selected':''}>${n}</option>`).join('')}</select></label>
    <p class="mut">When due, a copy is saved inside the app when you open it (last 5 kept), and you are reminded to save a file outside the app. Last file backup: ${db.lastBackup||'never'}. ${lock?'Backup files are encrypted with your PIN.':'Backup files are unencrypted and include your price keys.'}</p>
    <div class="btns"><button class="pri" data-act="export">Back up to file</button><button data-act="import">Restore from file</button></div>
    ${snaps().map((x,i)=>`<div class="row" role="button" tabindex="0" data-restore="${i}"><div>In-app copy</div><div class="mut">${new Date(x.t).toLocaleString('de-DE')} · restore</div></div>`).reverse().join('')}
    <div class="btns"><button data-act="wipe" class="bad">Delete all</button></div></section>`}
};
const ICONS={
  Overview:'M12 3a9 9 0 1 0 9 9h-9zM15 3.5A9 9 0 0 1 20.500 9H15z',
  Assets:'M12 3l9 5-9 5-9-5zM3 13l9 5 9-5',
  Cashflow:'M7 20V5M3 9l4-4 4 4M17 4v15M13 15l4 4 4-4',
  Insights:'M9 18h6M10 21h4M12 3a6 6 0 0 0-4 10.500c.700.700 1 1.500 1 2.500h6c0-1 .300-1.800 1-2.500A6 6 0 0 0 12 3z',
  Settings:'M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4'};
document.addEventListener('keydown',e=>{if((e.key==='Enter'||e.key===' ')&&e.target.matches('.row[data-edit],.row[data-restore]')){e.preventDefault();e.target.click()}});
function render(){
  $('#app').innerHTML=(fileDue()?'<section class="card"><b class="warn">Backup due</b><div class="btns"><button class="pri" data-act="export">Save backup file</button></div></section>':'')+VIEWS[tab]();
  $('#nav').innerHTML=Object.keys(VIEWS).map(v=>`<button data-tab="${v}" class="${v===tab?'on':''}" ${v===tab?'aria-current="page"':''}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[v]}"/></svg>${v}</button>`).join('');
}

function demo(){
  const t=today(), id=()=>uid();
  const e=(name,amount,freq,category,essential)=>({id:id(),name,amount,freq,category,essential,date:t});
  db.savings=[{id:id(),name:'Tagesgeld (example)',balance:9000,currency:'EUR',rate:2,updated:t},{id:id(),name:'Girokonto (example)',balance:3500,currency:'EUR',rate:0,updated:t}];
  db.crypto=[{id:id(),name:'Bitcoin',coin:'bitcoin',qty:0.05,cost:2500,price:''}];
  db.securities=[{id:id(),name:'MSCI World ETF',source:'alpha',symbol:'EUNL.DEX',currency:'EUR',qty:80,cost:6500,price:100,priceDate:t}];
  db.property=[{id:id(),name:'Plot (example)',kind:'Plot',location:'Nürnberg',land:400,landPrice:500,share:100,trend:0,valued:t}];
  db.debts=[{id:id(),name:'Car loan',balance:8000,rate:6.5}];
  db.income=[{id:id(),name:'Salary',amount:3800,freq:'monthly',date:t},{id:id(),name:'Side project',amount:600,freq:'once',date:t}];
  db.expenses=[e('Rent',1300,'monthly','Housing','yes'),e('Groceries',450,'monthly','Food','yes'),e('Streaming A',14,'monthly','Subscriptions','no'),e('Streaming B',11,'monthly','Subscriptions','no'),e('Gym',40,'monthly','Leisure','no'),e('Music',11,'monthly','Subscriptions','no'),e('Rundfunkbeitrag',55.08,'quarterly','Utilities','yes'),e('Car insurance',720,'yearly','Insurance','yes')];
}

document.addEventListener('click',ev=>{
  const b=ev.target.closest('[data-tab],[data-add],[data-edit],[data-act],[data-restore]'); if(!b)return;
  const d=b.dataset;
  if(d.tab){tab=d.tab;render();scrollTo(0,0)}
  else if(d.add)edit(d.add);
  else if(d.edit)edit(...d.edit.split(':'));
  else if(d.act==='refresh')refresh(b);
  else if(d.act==='demo'){demo();snapshot();save();render()}
  else if(d.act==='export')exportFile();
  else if(d.act==='import')$('#file').click();
  else if(d.restore!=null)restore(snaps()[d.restore].p);
  else if(d.act==='pin')enableLock();
  else if(d.act==='bio')enableBio();
  else if(d.act==='locknow')queue.then(()=>location.reload());
  else if(d.act==='unlockoff'&&confirm('Turn off the lock and store data unencrypted?')){lock=null;dataKey=null;localStorage.removeItem(SNAPS);save().then(render)}
  else if(d.act==='wipe'&&confirm('Delete ALL data and in-app copies on this device?'))queue.then(()=>{localStorage.removeItem(KEY);localStorage.removeItem(SNAPS);location.reload()});
});
document.addEventListener('change',async ev=>{
  const k=ev.target.dataset.set;
  if(k==='theme'){setTheme(ev.target.value);render()}
  else if(k){
    if(k==='currency'){db.fx={};db.coins=[];db.crypto.forEach(c=>{c.price='';c.priceDate=''})}
    db.settings[k]=ev.target.value.trim();save();render();
  }else if(ev.target.id==='file'&&ev.target.files[0]){
    const text=await ev.target.files[0].text(); ev.target.value=''; restore(text);
  }
});
if('serviceWorker' in navigator&&location.protocol.startsWith('http'))navigator.serviceWorker.register('sw.js').catch(()=>{});
