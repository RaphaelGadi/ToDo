const $=s=>document.querySelector(s);
const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const ls={get(k,d){try{const v=localStorage.getItem(k);return v?JSON.parse(v):d}catch(e){return d}},set(k,v){try{localStorage.setItem(k,JSON.stringify(v))}catch(e){}}};

/* ---------- Datum ---------- */
const iso=d=>d.toISOString().slice(0,10);
const utc=s=>new Date(s+"T00:00:00Z");
const today=()=>{const d=new Date();return iso(new Date(Date.UTC(d.getFullYear(),d.getMonth(),d.getDate())))};
const addD=(s,n)=>{const d=utc(s);d.setUTCDate(d.getUTCDate()+n);return iso(d)};
const addM=(s,n,dom)=>{const d=utc(s),y=d.getUTCFullYear(),m=d.getUTCMonth()+n;return iso(new Date(Date.UTC(y,m,Math.min(dom,new Date(Date.UTC(y,m+1,0)).getUTCDate()))))};
const fmt=(s,o)=>utc(s).toLocaleDateString("de-AT",{timeZone:"UTC",...o});
const dueTxt=s=>{const t=today();return s===t?"Heute":s===addD(t,1)?"Morgen":s===addD(t,-1)?"Gestern":fmt(s,{weekday:"short",day:"numeric",month:"numeric",...(s.slice(0,4)!==t.slice(0,4)&&{year:"numeric"})})};

/* Kalenderwoche nach ISO 8601: die Woche gehört zu dem Jahr, in dem ihr Donnerstag liegt */
const kw=s=>{const d=utc(s);d.setUTCDate(d.getUTCDate()+3-(d.getUTCDay()+6)%7);return 1+Math.floor((d-Date.UTC(d.getUTCFullYear(),0,1))/6048e5)};
/* Alle Vorkommen eines Eintrags zwischen from und to; ex = ausgenommene Tage, until = Serienende */
function occ(t,from,to){
  if(!t.due)return[];
  if(!t.rep)return t.due>=from&&t.due<=to?[t.due]:[];
  const{u,n=1}=t.rep,dom=t.dom||+t.due.slice(8),end=t.until&&t.until<to?t.until:to,out=[];
  for(let i=0,d=t.due;d<=end&&i<6000;i++){
    if(d>=from&&!(t.ex||[]).includes(d)&&!(u==="wd"&&[0,6].includes(utc(d).getUTCDay())))out.push(d);
    d=u==="d"?addD(t.due,n*(i+1)):u==="w"?addD(t.due,7*n*(i+1)):u==="m"?addM(t.due,n*(i+1),dom):u==="y"?addM(t.due,12*n*(i+1),dom):addD(d,1);
  }
  return out;
}

/* rep: {u:"d"|"w"|"m"|"y"|"wd", n}. Liefert den ersten Termin nach Fälligkeit und heute. */
function nextDue(t,now=today()){
  const{u,n=1}=t.rep,base=t.due||now,dom=t.dom||+base.slice(8),min=base>now?base:now;
  let d=base,i=0;
  do{i++;
    if(u==="d")d=addD(base,n*i);
    else if(u==="w")d=addD(base,7*n*i);
    else if(u==="m")d=addM(base,n*i,dom);
    else if(u==="y")d=addM(base,12*n*i,dom);
    else do d=addD(d,1);while([0,6].includes(utc(d).getUTCDay()));
  }while(d<=min&&i<5000);
  return d;
}

/* ---------- Daten ---------- */
let DB=ls.get("td.db",{}),DIRTY=ls.get("td.dirty",{}),proj=ls.get("td.proj",""),tab="heute",day="",month=today().slice(0,7),picked=today(),mode=ls.get("td.gs",null)?"load":"local",open=new Set(),upd="",draft="",query="";
const projects=()=>(DB.cfg&&DB.cfg.projects)||[];
const every=()=>Object.values(DB).filter(d=>d.id!=="cfg"&&!d.del);
const tasks=()=>every().filter(d=>!proj||d.cat===proj);
const offices=()=>(DB.cfg&&DB.cfg.offices)||[];
const persons=()=>(DB.cfg&&DB.cfg.persons)||[];
const officeOf=n=>(persons().find(p=>p.n===n)||{}).o||"";
const whoTxt=n=>officeOf(n)?`${n} · ${officeOf(n)}`:n;
/* Stichtag: eigene Aufgaben nach Termin, weitergegebene nach Nachhaktermin */
const act=t=>t.who?t.follow||t.due||"":t.due||"";
/* auch Projekte, die nur noch an offenen Aufgaben hängen */
const names=()=>[...new Set([...projects(),...every().filter(t=>!t.done&&t.cat).map(t=>t.cat)])].sort((a,b)=>a.localeCompare(b,"de"));
const isEv=t=>t.art==="t";
/* Kalendereinträge: {d,t,k,ghost} mit k = t(ermin), f (Deadline), u(pdate), a(ufgabe) */
function entries(list,from,to){
  const out=[],add=(d,t,k,ghost)=>out.push({d,t,k,ghost});
  for(const t of list){
    if(t.done)continue;
    if(t.who&&t.follow&&t.follow>=from&&t.follow<=to)add(t.follow,t,"u");
    if(t.who&&t.follow===t.due&&t.art!=="f")continue;
    for(const d of occ(t,from,to))add(d,t,isEv(t)?"t":t.art==="f"?"f":"a",!isEv(t)&&d!==t.due);
  }
  return out.sort((a,b)=>a.d.localeCompare(b.d)||(a.t.time||"99").localeCompare(b.t.time||"99")||a.t.title.localeCompare(b.t.title,"de"));
}
const save=()=>{ls.set("td.db",DB);ls.set("td.dirty",DIRTY)};
function put(...docs){for(const d of docs){d.u=Math.max(Date.now(),((DB[d.id]||{}).u||0)+1);DB[d.id]=d;DIRTY[d.id]=d.u}save();render();sync()}

function toggle(id){
  const t={...DB[id]};
  if(t.done){
    t.done=0;const nx=DB[t.next];delete t.next;
    /* Folgetermin nur entfernen, wenn er noch unverändert ist */
    return nx&&!nx.done&&!nx.del&&nx.fresh===nx.u?put(t,{...nx,del:true}):put(t);
  }
  t.done=Date.now();
  if(!t.rep)return put(t);
  const due=nextDue(t),base=t.base||t.id,nid=base+"."+due;
  t.next=nid;
  if(DB[nid]&&!DB[nid].del)return put(t);
  const nx={...t,id:nid,base,due,done:0,dom:t.dom||+(t.due||due).slice(8),subs:(t.subs||[]).map(s=>({t:s.t,d:0})),log:[]};
  delete nx.next;
  if(nx.who){nx.given=today();nx.follow=due}
  nx.u=nx.fresh=Math.max(Date.now(),((DB[nid]||{}).u||0)+1);
  DB[nid]=nx;DIRTY[nid]=nx.u;
  put(t);
}

/* ---------- Listen (Projekte, Büros, Personen) zweier Stände zusammenführen ----------
   at = wann ein Eintrag angelegt oder geändert wurde, gone = wann entfernt */
const LISTS=["projects","offices","persons"];
const keyOf=(k,v)=>k+":"+(k==="persons"?v.n:v);
function mergeCfg(a,b){
  const at={},gone={},c={id:"cfg",at,gone};
  for(const x of [a,b]){for(const[k,t]of Object.entries(x.at||{}))at[k]=Math.max(t,at[k]||0);for(const[k,t]of Object.entries(x.gone||{}))gone[k]=Math.max(t,gone[k]||0)}
  for(const k of LISTS){
    const m=new Map;
    for(const x of [a,b])for(const v of x[k]||[]){const key=keyOf(k,v),t=(x.at||{})[key]||0;if(!m.has(key)||t>m.get(key).t)m.set(key,{v,t})}
    c[k]=[...m].filter(([key,e])=>!(key in gone)||e.t>gone[key]).map(([,e])=>e.v);
  }
  return c;
}

/* ---------- Sync: ein Aufruf schickt Änderungen und holt den Stand ---------- */
let busy=false,again=false;
async function sync(){
  const g=ls.get("td.gs",null);if(!g){mode="local";return status()}
  if(busy){again=true;return}busy=true;
  const call=async docs=>(await fetch(g.url,{method:"POST",signal:AbortSignal.timeout(6e4),headers:{"Content-Type":"text/plain;charset=utf-8"},body:JSON.stringify({code:g.code,docs})})).json();
  try{
    /* Geänderte Listen erst mit dem Serverstand zusammenführen */
    if(DIRTY.cfg){
      const j=await call([]),srv=j.ok&&j.docs.find(d=>d.id==="cfg");
      if(srv){const c=mergeCfg(srv,DB.cfg);c.u=Math.max(Date.now(),srv.u+1,DB.cfg.u+1);DB.cfg=c;DIRTY.cfg=c.u;save();render()}
    }
    const sent={...DIRTY};
    const j=await call(Object.keys(sent).map(id=>DB[id]).filter(Boolean));
    if(j.ok){
      for(const id in sent)if(DIRTY[id]===sent[id])delete DIRTY[id];
      let changed=false;
      for(const d of j.docs)if(!DIRTY[d.id]&&(!DB[d.id]||d.u>DB[d.id].u)){DB[d.id]=d;changed=true}
      save();mode="db";if(changed)render();
    }else mode=j.err==="code"?"code":"off";
  }catch(e){mode="off"}
  busy=false;status();
  if(again){again=false;sync()}
}
function status(){
  const n=Object.keys(DIRTY).length;
  $("#st").textContent={db:n?"Speichert…":"Synchron",off:"Offline"+(n?" · "+n+" offen":""),code:"Code falsch",local:"Nur lokal",load:"Lädt…"}[mode];
}

/* ---------- Ansicht ---------- */
const byDue=(a,b)=>(act(a)||"9999").localeCompare(act(b)||"9999")||b.prio-a.prio||a.title.localeCompare(b.title,"de");
const short=d=>fmt(d,{day:"numeric",month:"numeric"});
const hue=s=>[...s].reduce((h,c)=>(h*31+c.charCodeAt(0))%360,200);
/* Knöpfe und Unteraufgaben erscheinen erst nach dem Antippen */
function evRow(t,d=t.due){
  const meta=[query&&`<em>${dueTxt(d)}</em>`,t.end&&`<em>bis ${esc(t.end)}</em>`,t.cat&&!proj&&`<em class="tag" style="--h:${hue(t.cat)}">${esc(t.cat)}</em>`,t.rep&&'<em aria-label="wiederholt">↻</em>',t.note&&'<em>Notiz</em>'].filter(Boolean).join("");
  return `<div class="t ev" data-id="${esc(t.id)}" data-d="${d}"><div class="tr">${t.time?`<em class="zeit">${esc(t.time)}</em>`:'<i class="bar"></i>'}<button class="tx"><b>${esc(t.title)}</b><span>${meta}</span></button></div></div>`;
}
const expands=t=>!!((t.subs||[]).length||(t.who&&!t.done));
/* Terminplan "Bei anderen": Balken ab heute bis Fälligkeit, Kreis = Update, Raute = fällig */
const days=(a,b)=>Math.round((utc(b)-utc(a))/864e5);
const span=()=>Math.min(42,Math.max(14,...tasks().filter(x=>!x.done&&x.who&&!isEv(x)).flatMap(x=>[x.due,x.follow]).filter(Boolean).map(d=>days(today(),d))));
const pos=(d,n)=>+(Math.min(1,Math.max(0,days(today(),d)/n))*100).toFixed(1);
const mondays=n=>{const t=today(),out=[];for(let i=7-(utc(t).getUTCDay()+6)%7;i<=n;i+=7)out.push(addD(t,i));return out};
const axis=n=>`<div class="axis" aria-hidden="true"><span>KW ${kw(today())}</span>${mondays(n).filter(d=>pos(d,n)>=16&&pos(d,n)<=95).map(d=>`<span style="left:${pos(d,n)}%">${kw(d)}</span>`).join("")}</div>`;
function plan(t){
  const n=span(),now=today(),ask=t.follow&&t.follow<=now,late=t.due&&t.due<now;
  return `<div class="plan" aria-hidden="true">${mondays(n).map(d=>`<i class="w" style="left:${pos(d,n)}%"></i>`).join("")}${t.due?`<i class="l" style="width:${pos(t.due,n)}%"></i>`:""}${t.follow?`<i class="u${ask?" red":""}" style="left:${pos(t.follow,n)}%"></i>`:""}${t.due?`<i class="f${late?" red":""}" style="left:${pos(t.due,n)}%"></i>`:""}</div><div class="pt"><span${ask?' class="red"':""}>${t.follow?"Update "+dueTxt(t.follow):""}</span><span${late?' class="red"':""}>${t.due?"fällig "+dueTxt(t.due):""}</span></div>`;
}
/* Vorschau am breiten Bildschirm: links der Tag, Antippen öffnet den Eintrag */
function soonRow({d,t,k}){
  const meta=[k==="u"&&`<em>Update · ${esc(t.who)}</em>`,k==="f"&&'<em class="dl">Deadline</em>',k==="t"&&t.time&&`<em>${esc(t.time)}${t.end?"–"+esc(t.end):""}</em>`,t.cat&&!proj&&`<em class="tag" style="--h:${hue(t.cat)}">${esc(t.cat)}</em>`].filter(Boolean).join("");
  return `<div class="t ev soon" data-id="${esc(t.id)}" data-d="${d}"><div class="tr"><em class="zeit">${fmt(d,{weekday:"short"})}<br>${+d.slice(8)}.</em><button class="tx"><b>${esc(t.title)}</b><span>${meta}</span></button></div></div>`;
}
function row(t){
  if(isEv(t))return evRow(t);
  const subs=t.subs||[],n=subs.filter(s=>s.d).length,open_=!t.done,late=open_&&t.due&&t.due<today(),ask=open_&&t.who&&t.follow&&t.follow<=today(),ex=open.has(t.id),bars=tab==="andere"&&!query&&open_&&t.who;
  const over=late&&!t.who?days(t.due,today()):0;
  const meta=[t.art==="f"&&'<em class="dl">Deadline</em>',!bars&&t.due&&`<em${late?' class="red"':""}>${over?`${over} ${over===1?"Tag":"Tage"} drüber`:(t.who?"bis ":"")+dueTxt(t.due)}</em>`,!bars&&open_&&t.who&&t.follow&&`<em${ask?' class="red"':""}>Update ${dueTxt(t.follow)}</em>`,t.who&&tab!=="andere"&&`<em>→ ${esc(t.who)}</em>`,t.who&&t.given&&`<em>seit ${short(t.given)}</em>`,!t.who&&t.from&&`<em>von ${esc(t.from)}</em>`,t.cat&&!proj&&`<em class="tag" style="--h:${hue(t.cat)}">${esc(t.cat)}</em>`,t.rep&&'<em aria-label="wiederholt">↻</em>',t.note&&'<em>Notiz</em>'].filter(Boolean).join("");
  const btns=ex?`<div class="nb">${open_&&t.who?`<button class="btn" data-plus="3">+3 Tage</button><button class="btn" data-plus="7">+1 Woche</button>${upd!==t.id?'<button class="btn nh">Update bekommen</button>':""}<button class="btn cp">Text kopieren</button>`:""}<button class="btn ed">Bearbeiten</button></div>`:ask?'<div class="nb q"><button class="btn pri cp">Text kopieren</button><button class="btn" data-plus="3">+3 Tage</button><button class="btn" data-plus="7">+1 Woche</button></div>':"";
  return `<div class="t${t.done?" done":""}" data-id="${esc(t.id)}"><div class="tr"><button class="ck p${t.prio|0}${open_&&n&&n<subs.length?" half":""}" role="checkbox" aria-checked="${!!t.done}" aria-label="Erledigt: ${esc(t.title)}"><i>${t.done?"✓":""}</i></button><button class="tx"${expands(t)?` aria-expanded="${ex}"`:""}><b>${esc(t.title)}</b><span>${meta}</span></button>${subs.length?`<span class="sc">${n}/${subs.length} ${ex?"▴":"▾"}</span>`:""}</div>${bars?plan(t):""}${t.log&&t.log.length?`<div class="stand">${short(t.log[0].d)} ${esc(t.log[0].t)}</div>`:""}${upd===t.id?`<div class="up"><input type="text" class="ui" maxlength="500" placeholder="Stand" aria-label="Stand" value="${esc(draft)}"></div>`:""}${ex&&subs.length?`<div class="subs">${subs.map((s,i)=>`<label><input type="checkbox" data-i="${i}"${s.d?" checked":""}><span>${esc(s.t)}</span></label>`).join("")}</div>`:""}${btns}</div>`;
}
const card=(h,list,o={})=>`<section class="card"><h2${o.who?' class="big"':""}>${esc(h)}<small>${list.length}</small>${o.who?`<button class="pa" data-add="${esc(o.who)}" aria-label="Neue Aufgabe in ${esc(h)}">+</button>`:""}</h2>${o.axis||""}${list.map(x=>x.soon?soonRow(x):x.k==="t"?evRow(x.t,x.d):row(x.t||x)).join("")||'<div class="empty">Nichts offen</div>'}</section>`;
const group=(list,key)=>list.reduce((m,t)=>(m.set(key(t),[...(m.get(key(t))||[]),t]),m),new Map());
const VIEWS={
  heute(all){
    const t=today(),o=all.filter(x=>!x.done&&!isEv(x)).sort(byDue),sel=day>t?day:t;
    const has=new Set(entries(all,t,addD(t,6)).map(x=>x.d));
    const strip=`<div class="days">${[0,1,2,3,4,5,6].map(i=>{const d=addD(t,i);return `<button data-day="${d}" aria-pressed="${d===sel}" class="${has.has(d)?"has":""}"><b>${+d.slice(8)}</b>${fmt(d,{weekday:"short"})}</button>`}).join("")}</div>`;
    if(sel!==t)return strip+`<div class="cols one">${card(dueTxt(sel),entries(all,sel,sel))}</div>`;
    const mine=o.filter(x=>!x.who),other=o.filter(x=>x.who),now=mine.filter(x=>x.due&&x.due<=t),ask=other.filter(x=>(act(x)&&act(x)<=t)||(x.due&&x.due<=t));
    const events=entries(all,t,t).filter(x=>x.k==="t"),dl=o.filter(x=>x.art==="f"&&x.due>t&&x.due<=addD(t,14));
    const side=[events.length&&card(events.length===1?"Termin":"Termine",events),ask.length&&card("Nachhaken",ask),dl.length&&card("Deadlines 14 Tage",dl)].filter(Boolean);
    const soon=entries(all,addD(t,1),addD(t,7)).map(x=>({...x,soon:1}));
    return strip+`<div class="cols one heute${side.length?" split":""}">${card("Jetzt dran",now)}<div class="cols one" style="margin:0">${side.join("")}<div class="wide">${card("Nächste 7 Tage",soon)}</div></div></div>`;
  },
  anstehend(all){
    const t=today(),from=addD(t,1);
    const list=[...all.filter(x=>!x.done&&!isEv(x)&&(!act(x)||act(x)>t)).map(x=>({d:act(x),t:x})),...entries(all.filter(isEv),from,addD(t,30))];
    list.sort((a,b)=>(a.d||"9999").localeCompare(b.d||"9999")||(a.t.time||"99").localeCompare(b.t.time||"99")||byDue(a.t,b.t));
    const g=group(list,x=>x.d);
    return `<div class="cols one">${[...g].map(([d,l])=>card(d?`${dueTxt(d)} · KW ${kw(d)}`:"Ohne Termin",l)).join("")||card("Anstehend",[])}</div>`;
  },
  kalender(all){
    const t=today(),first=month+"-01",start=addD(first,-((utc(first).getUTCDay()+6)%7)),last=addD(addM(first,1,1),-1);
    const weeks=Math.ceil(((utc(last)-utc(start))/864e5+1)/7),ent=entries(all,start,addD(start,weeks*7-1)),by=group(ent,x=>x.d);
    let g=`<span class="wd">KW</span>`+[0,1,2,3,4,5,6].map(i=>`<span class="wd">${fmt(addD(start,i),{weekday:"short"})}</span>`).join("");
    for(let w=0;w<weeks;w++){
      g+=`<span class="kw">${kw(addD(start,7*w))}</span>`;
      for(let i=0;i<7;i++){
        const d=addD(start,7*w+i),l=by.get(d)||[],cls=x=>"k-"+(x.k==="a"&&d<t?"f":x.k);
        g+=`<button class="d${d.slice(0,7)!==month?" off":""}${d===t?" today":""}" data-cal="${d}" aria-pressed="${d===picked}" aria-label="${fmt(d,{day:"numeric",month:"long"})}, ${l.length} Einträge"><b>${+d.slice(8)}</b><span class="dots">${l.slice(0,4).map(x=>`<i class="${cls(x)}"></i>`).join("")}</span>${l.map(x=>`<span class="it ${cls(x)}${x.ghost?" ghost":""}">${x.t.time?esc(x.t.time)+" ":""}${esc(x.t.title)}</span>`).join("")}</button>`;
      }
    }
    return `<div class="cal"><div class="ch"><h2>${fmt(first,{month:"long",year:"numeric"})}</h2><button data-m="-1" aria-label="Voriger Monat">‹</button><button data-m="0">Heute</button><button data-m="1" aria-label="Nächster Monat">›</button></div><div class="cg">${g}</div><div class="leg"><span class="k-t">Termin</span><span class="k-f">Deadline / überfällig</span><span class="k-u">Update</span><span class="k-a">Aufgabe</span></div></div><div class="cols one">${card(`${dueTxt(picked)} · KW ${kw(picked)}`,by.get(picked)||entries(all,picked,picked))}</div>`;
  },
  mir(all){
    return `<div class="cols">${card("Bei mir",all.filter(x=>!x.done&&!x.who&&!isEv(x)).sort(byDue))}</div>`;
  },
  andere(all){
    const g=group(all.filter(x=>!x.done&&x.who).sort(byDue),x=>x.who),list=[...g.keys()].sort((a,b)=>(officeOf(a)||a).localeCompare(officeOf(b)||b,"de")||a.localeCompare(b,"de"));
    return `<div class="cols">${list.map(n=>card(whoTxt(n),g.get(n),{who:n,axis:axis(span())})).join("")||card("Bei anderen",[])}</div>`;
  },
  erledigt(all){
    const min=Date.now()-30*864e5;
    return `<div class="cols">${card("Letzte 30 Tage",all.filter(x=>x.done>min).sort((a,b)=>b.done-a.done))}</div>`;
  }
};
const icon=p=>`<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;
const TABS={heute:["Heute",'<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/>'],anstehend:["Anstehend",'<path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01"/>'],kalender:["Kalender",'<rect x="4" y="5" width="16" height="16" rx="3"/><path d="M4 10h16M8 3v4M16 3v4"/>'],mir:["Bei mir",'<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 3.5-6 8-6s8 2 8 6"/>'],andere:["Bei anderen",'<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c0-3.5 3-5.5 6.5-5.5s6.5 2 6.5 5.5M16 5a3.5 3.5 0 0 1 0 6.5M18 15c2 .7 3.500 2.300 3.500 5"/>'],erledigt:["Erledigt",'<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>']};
const seg=(el,opts,val)=>el.innerHTML=Object.entries(opts).map(([k,v])=>`<button type="button" data-v="${k}" aria-pressed="${k===String(val)}">${v}</button>`).join("");
/* Suche geht über alle Aufgaben, unabhängig von Projektfilter und Reiter */
function found(){
  const hit=t=>[t.title,t.note,t.cat,t.who,officeOf(t.who),t.from,...(t.subs||[]).map(x=>x.t),...(t.log||[]).map(x=>x.t)].join("\n").toLowerCase().includes(query);
  return `<div class="cols">${card("Treffer",every().filter(hit).sort((a,b)=>!!a.done-!!b.done||byDue(a,b)))}</div>`;
}
function render(){
  const pn=names();if(proj&&!pn.includes(proj)){proj="";ls.set("td.proj","")}
  $("#proj").innerHTML=`<option value="">Alle Projekte</option>`+pn.map(p=>`<option${p===proj?" selected":""}>${esc(p)}</option>`).join("");
  $("#nav").innerHTML=Object.entries(TABS).filter(([k])=>k!=="erledigt").map(([k,[n,p]])=>`<button data-tab="${k}"${k===tab?' aria-current="page"':""}>${icon(p)}<span>${n}</span></button>`).join("");
  $("#proj").hidden=!!query;
  const heute=tab==="heute"&&!query,now=today();
  $("#ti").textContent=query?"Suche":heute?fmt(now,{weekday:"long"})+", "+ +now.slice(8)+".":TABS[tab][0];
  $("#hd").textContent=(heute?fmt(now,{month:"long"}):fmt(now,{weekday:"long",day:"numeric",month:"long"}))+" · KW "+kw(now);
  const cnt=p=>every().filter(t=>!t.done&&!isEv(t)&&(!p||t.cat===p)).length;
  const pb=(p,n)=>`<button data-proj="${esc(p)}" aria-pressed="${p===proj}"><span>${esc(n)}</span><small>${cnt(p)}</small></button>`;
  $("#side").innerHTML=Object.entries(TABS).map(([k,[n,p]])=>`<button data-tab="${k}"${k===tab?' aria-current="page"':""}>${icon(p)}<span>${n}</span></button>`).join("")+`<h2>Projekte</h2>`+pb("","Alle")+pn.map(p=>pb(p,p)).join("");
  $("#view").innerHTML=query?found():VIEWS[tab](tasks());
  status();
}

/* ---------- Editor ---------- */
const REPS={"":"Nie",d:"Tage",wd:"Werktags",w:"Wochen",m:"Monate",y:"Jahre"};
let cur=null,ePrio=0;
function fillCats(sel){const l=[...projects()];if(sel&&!l.includes(sel))l.push(sel);$("#eC").innerHTML=`<option value="">Keines</option>`+l.map(c=>`<option${c===sel?" selected":""}>${esc(c)}</option>`).join("")}
const subLine=(s={t:"",d:0})=>{const d=document.createElement("div");d.className="line sub";d.innerHTML=`<input type="checkbox" aria-label="erledigt"${s.d?" checked":""}><input type="text" maxlength="200" aria-label="Unteraufgabe" value="${esc(s.t)}"><button type="button" aria-label="Entfernen">×</button>`;d.lastChild.onclick=()=>d.remove();$("#eS").append(d);return d};
const ARTS={"":"Aufgabe",t:"Termin",f:"Deadline"};
let eArt="",occDay="";
const repUI=()=>{const u=$("#eR").value;$("#eNW").hidden=["","wd"].includes(u);$("#eUW").hidden=eArt!=="t"||!u};
const opt=(v,sel,txt=v)=>`<option value="${esc(v)}"${v===sel?" selected":""}>${esc(txt)}</option>`;
function fillWho(el,first,sel){
  const p=persons().map(x=>x.n),o=offices();
  el.innerHTML=opt("",sel,first)+(p.length?`<optgroup label="Personen">${p.map(n=>opt(n,sel,whoTxt(n))).join("")}</optgroup>`:"")+(o.length?`<optgroup label="Büros">${o.map(n=>opt(n,sel)).join("")}</optgroup>`:"")+(sel&&!p.includes(sel)&&!o.includes(sel)?opt(sel,sel):"");
}
/* Art und "Wer" bestimmen, welche Felder sichtbar sind */
function whoUI(){
  const ev=eArt==="t",w=!ev&&!!$("#eW").value;
  seg($("#eA"),ARTS,eArt);
  for(const id of ["#eWW","#ePW","#eSW"])$(id).hidden=ev;
  $("#eZ").hidden=!ev;$("#eVW").hidden=w||ev;$("#eD").hidden=w;$("#eH").hidden=$("#eBW").hidden=$("#eGW").hidden=$("#eSt").hidden=!w;
  $("#eDL").textContent=w?"Update holen am":ev?"Datum":eArt==="f"?"Deadline":"Fällig";
  $("#eBW").firstChild.textContent=eArt==="f"?"Deadline":"Fällig";
  $("#eT").placeholder=ARTS[eArt];
  if(w){$("#eG").value||=today();$("#eH").value||=addD(today(),7)}
  repUI();
}
function edit(id,who="",d=""){
  cur=id?DB[id]:null;occDay=d;
  const pre=tab==="kalender"?picked:tab==="heute"?(day>today()?day:today()):"";
  const t=cur||{title:"",cat:proj,who,due:pre,prio:0,art:tab==="kalender"&&!who?"t":""};
  ePrio=t.prio|0;eArt=t.art||"";
  $("#eT").value=t.title;$("#eD").value=t.due||"";$("#eM").value=t.note||"";
  seg($("#eP"),{0:"Normal",1:"Mittel",2:"Hoch"},ePrio);fillCats(t.cat||"");
  fillWho($("#eW"),"Ich",t.who||"");fillWho($("#eV"),"–",t.from||"");$("#eG").value=t.given||"";$("#eH").value=t.follow||"";
  $("#eB").value=t.due||"";$("#eL").value="";$("#eLog").innerHTML=(t.log||[]).map(l=>`<li>${short(l.d)} ${esc(l.t)}</li>`).join("");
  $("#eR").value=t.rep?t.rep.u:"";$("#eN").value=t.rep&&t.rep.n||1;$("#eZ1").value=t.time||"";$("#eZ2").value=t.end||"";$("#eU").value=t.until||"";
  whoUI();
  $("#eS").innerHTML="";(t.subs||[]).forEach(subLine);
  const series=!!(cur&&isEv(cur)&&cur.rep);
  $("#eX").hidden=!cur;$("#eX").textContent=series?"Serie löschen":"Löschen";$("#eX1").hidden=!(series&&occDay);
  $("#ed").showModal();if(!cur)$("#eT").focus();
}
$("#eR").innerHTML=Object.entries(REPS).map(([k,v])=>`<option value="${k}">${v}</option>`).join("");
$("#eR").onchange=repUI;
$("#eW").onchange=()=>{
  /* Termin beim Wechsel zwischen "Ich" und anderen mitnehmen */
  if($("#eW").value){if($("#eD").value&&!$("#eB").value)$("#eB").value=$("#eD").value}else if($("#eB").value)$("#eD").value=$("#eB").value;
  whoUI();
};
$("#eQ").innerHTML=[["Heute",0],["Morgen",1],["1 Woche",7],["Ohne",""]].map(([n,v])=>`<button type="button" data-d="${v}">${n}</button>`).join("");
$("#eA").onclick=e=>{const v=e.target.dataset.v;if(v===undefined)return;eArt=v;whoUI()};
$("#eQ").onclick=e=>{const v=e.target.dataset.d;if(v!==undefined)$($("#eW").value?"#eH":"#eD").value=v===""?"":addD(today(),+v)};
$("#eP").onclick=e=>{const v=e.target.dataset.v;if(!v)return;ePrio=+v;seg($("#eP"),{0:"Normal",1:"Mittel",2:"Hoch"},v)};
$("#eSA").onclick=()=>subLine().children[1].focus();
$("#eS").onkeydown=e=>{if(e.key==="Enter"){e.preventDefault();subLine().children[1].focus()}};
$("#ef").onsubmit=e=>{
  e.preventDefault();
  const title=$("#eT").value.trim();if(!title)return;
  const ev=eArt==="t",who=ev?"":$("#eW").value,u=$("#eR").value,due=$(who?"#eB":"#eD").value||(u||ev?today():"");
  const note=who?$("#eL").value.trim():"",log=[...(note?[{d:today(),t:note}]:[]),...((cur&&cur.log)||[])].slice(0,20);
  const d={...(cur||{id:Date.now().toString(36)+Math.random().toString(36).slice(2,7),done:0}),title,cat:$("#eC").value,due,who,from:who||ev?"":$("#eV").value,given:who?$("#eG").value:"",follow:who?$("#eH").value:"",art:eArt,time:ev?$("#eZ1").value:"",end:ev&&$("#eZ1").value?$("#eZ2").value:"",until:ev&&u?$("#eU").value:"",prio:ev?0:ePrio,note:$("#eM").value.trim(),
    log,
    rep:u?{u,n:Math.max(1,parseInt($("#eN").value)||1)}:null,
    subs:ev?[]:[...$("#eS").children].map(l=>({t:l.children[1].value.trim(),d:+l.children[0].checked})).filter(s=>s.t)};
  if(ev)d.done=0;
  if(!cur||cur.due!==due)d.dom=due?+due.slice(8):0;
  /* fehlt, "", 0, null und [] zählen als gleich */
  const neu=cur&&DB[cur.id],leer=v=>JSON.stringify(v&&v.length!==0?v:"");
  if(neu&&neu!==cur)for(const k of new Set([...Object.keys(neu),...Object.keys(d)]))if(leer(d[k])===leer(cur[k]))d[k]=neu[k];
  $("#ed").close();put(d);
};
$("#eK").onclick=()=>$("#ed").close();
$("#eX1").onclick=()=>{$("#ed").close();put({...cur,ex:[...(cur.ex||[]),occDay]})};
$("#eX").onclick=e=>{if(e.target.textContent!=="Wirklich?")return e.target.textContent="Wirklich?";$("#ed").close();put({...cur,del:true})};

/* ---------- Einstellungen ---------- */
const listLine=(k,i,v)=>`<div class="line"><input type="text" value="${esc(v)}" readonly aria-label="Eintrag"><button data-k="${k}" data-i="${i}" aria-label="${esc(v)} entfernen">×</button></div>`;
const newLine=(k,label,extra="")=>`<div class="line${extra?" person":""}"><input type="text" data-new="${k}" placeholder="${extra?"Name":"Neu"}" aria-label="${label}">${extra}<button data-k="${k}" aria-label="Hinzufügen">+</button></div>`;
function catUI(){
  $("#pl").innerHTML=projects().map((v,i)=>listLine("projects",i,v)).join("")+newLine("projects","Neues Projekt");
  $("#ol").innerHTML=offices().map((v,i)=>listLine("offices",i,v)).join("")+newLine("offices","Neues Büro");
  $("#ql").innerHTML=persons().map((p,i)=>listLine("persons",i,whoTxt(p.n))).join("")+newLine("persons","Neue Person",`<input type="text" id="pOff" list="offL" placeholder="Büro" aria-label="Büro"><datalist id="offL">${offices().map(o=>opt(o,"")).join("")}</datalist>`);
}
function catChange(k,i){
  const l=[...({projects,offices,persons})[k]()],c={...DB.cfg,id:"cfg"};
  if(i!==undefined)l.splice(+i,1);
  else{
    const v=$(`[data-new="${k}"]`).value.trim();if(!v)return;
    if(k==="persons"){
      const o=$("#pOff").value.trim(),at=l.findIndex(p=>p.n===v);
      if(v===o||offices().includes(v))return;
      /* gleicher Name nochmal: Büro wird geändert */
      if(at<0)l.push({n:v,o});else l[at]={n:v,o};
      if(o&&!offices().includes(o)&&!l.some(p=>p.n===o))c.offices=[...offices(),o];
    }else{
      if(l.includes(v)||(k==="offices"&&persons().some(p=>p.n===v)))return;
      l.push(v);
    }
  }
  const now=Date.now(),at={...c.at},gone={...c.gone},old=(DB.cfg&&DB.cfg[k])||[];
  for(const list of LISTS){
    const before=(DB.cfg&&DB.cfg[list])||[],after=list===k?l:c[list]||[];
    for(const v of after)if(!before.includes(v)){at[keyOf(list,v)]=now;delete gone[keyOf(list,v)]}
    const keys=after.map(v=>keyOf(list,v));
    for(const v of before)if(!keys.includes(keyOf(list,v)))gone[keyOf(list,v)]=now;
  }
  c[k]=l;c.at=at;c.gone=gone;put(c);catUI();
}
$("#se").onclick=e=>{const b=e.target.closest("button[data-k]");if(b)catChange(b.dataset.k,b.dataset.i)};
$("#se").onkeydown=e=>{if(e.key!=="Enter")return;if(e.target.id==="pOff")catChange("persons");else if(e.target.dataset.new)catChange(e.target.dataset.new)};
$("#gear").onclick=()=>{const g=ls.get("td.gs",{});$("#gU").value=g.url||"";$("#gC").value=g.code||"";$("#msg").textContent="";catUI();$("#se").showModal()};
$("#seX").onclick=()=>$("#se").close();
$("#seE").onclick=()=>{$("#se").close();go("erledigt")};
$("#gGo").onclick=async()=>{
  const url=$("#gU").value.trim(),code=$("#gC").value;
  if(!/^https:\/\/script\.google\.com\//.test(url)||!code)return $("#msg").textContent="Adresse und Code eingeben";
  ls.set("td.gs",{url,code});$("#msg").textContent="Verbinde…";
  while(busy)await new Promise(r=>setTimeout(r,200));
  await sync();catUI();
  $("#msg").textContent=mode==="db"?"Verbunden":mode==="code"?"Code falsch":"Keine Verbindung";
};

/* ---------- Bedienung ---------- */
let undoId="",undoT;
function undoShow(id){undoId=id;$("#undo").hidden=false;clearTimeout(undoT);undoT=setTimeout(()=>$("#undo").hidden=true,6000)}
$("#undo").onclick=()=>{$("#undo").hidden=true;if(DB[undoId]&&DB[undoId].done)toggle(undoId)};
/* Stand darf leer bleiben, dann wird nur der Termin verschoben */
function saveUpd(id,days=7){const t=DB[id],n=upd===id?draft.trim():"";upd="";put({...t,follow:addD(today(),days),log:n?[{d:today(),t:n},...(t.log||[])].slice(0,20):t.log||[]})}
const askText=t=>`Hallo${offices().includes(t.who)?"":" "+t.who}, kurze Nachfrage zu „${t.title}“${t.cat?` (${t.cat})`:""}: Wie ist der Stand?${t.due?` Termin ist der ${short(t.due)}`:""} Danke!`;
async function copyAsk(t,b){
  const text=askText(t);
  try{await navigator.clipboard.writeText(text);b.textContent="Kopiert"}catch(e){prompt("Text kopieren",text)}
}
$("#q").oninput=e=>{query=e.target.value.trim().toLowerCase();render()};
$("#view").oninput=e=>{if(e.target.classList.contains("ui"))draft=e.target.value};
$("#view").onkeydown=e=>{if(e.key==="Enter"&&e.target.classList.contains("ui"))saveUpd(e.target.closest(".t").dataset.id)};
$("#add").onclick=()=>edit();
$("#sb").onclick=()=>{const q=$("#q");q.hidden=!q.hidden;if(!q.hidden)return q.focus();query=q.value="";render()};
$("#proj").onchange=e=>{proj=e.target.value;ls.set("td.proj",proj);render()};
const go=k=>{tab=k;day="";month=today().slice(0,7);picked=today();query=$("#q").value="";$("#q").hidden=true;render();scrollTo(0,0)};
$("#nav").onclick=e=>{const b=e.target.closest("button");if(b)go(b.dataset.tab)};
$("#side").onclick=e=>{const b=e.target.closest("button");if(!b)return;if(b.dataset.tab)return go(b.dataset.tab);proj=b.dataset.proj;ls.set("td.proj",proj);render()};
$("#view").onclick=e=>{
  const b=e.target.closest("button");
  if(!b){const i=e.target.dataset.i;if(i!==undefined){const t=DB[e.target.closest(".t").dataset.id];put({...t,subs:t.subs.map((s,k)=>k===+i?{t:s.t,d:+e.target.checked}:s)})}return}
  if(b.dataset.cal){picked=b.dataset.cal;month=picked.slice(0,7);return render()}
  if(b.dataset.m!==undefined){const m=+b.dataset.m;month=m?addM(month+"-01",m,1).slice(0,7):today().slice(0,7);picked=month===today().slice(0,7)?today():month+"-01";return render()}
  if(b.dataset.day){day=b.dataset.day;return render()}
  if(b.dataset.add!==undefined)return edit(undefined,b.dataset.add);
  const el=b.closest(".t"),id=el.dataset.id;
  if(isEv(DB[id])||el.classList.contains("soon"))return edit(id,"",el.dataset.d);
  if(b.classList.contains("nh")){upd=id;draft="";render();return $(".ui").focus()}
  if(b.classList.contains("ed"))return edit(id);
  if(b.dataset.plus)return saveUpd(id,+b.dataset.plus);
  if(b.classList.contains("cp"))return copyAsk(DB[id],b);
  if(b.classList.contains("ck")){const offen=!DB[id].done;toggle(id);if(offen)undoShow(id)}
  else if(b.classList.contains("tx")&&expands(DB[id])){open.has(id)?open.delete(id):open.add(id);render()}
  else edit(id);
};
document.addEventListener("visibilitychange",()=>{if(!document.hidden){render();sync()}});
addEventListener("online",sync);
setInterval(()=>{if(!document.hidden)sync()},6e4);
if("serviceWorker"in navigator)navigator.serviceWorker.register("sw.js");
render();sync();
