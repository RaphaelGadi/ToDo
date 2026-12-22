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
let DB=ls.get("td.db",{}),DIRTY=ls.get("td.dirty",{}),proj=ls.get("td.proj",""),tab="heute",mode=ls.get("td.gs",null)?"load":"local",open=new Set();
const projects=()=>(DB.cfg&&DB.cfg.projects)||[];
const every=()=>Object.values(DB).filter(d=>d.id!=="cfg"&&!d.del);
const tasks=()=>every().filter(d=>!proj||d.cat===proj);
/* auch Projekte, die nur noch an offenen Aufgaben hängen */
const names=()=>[...new Set([...projects(),...every().filter(t=>!t.done&&t.cat).map(t=>t.cat)])].sort((a,b)=>a.localeCompare(b,"de"));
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
  const nx={...t,id:nid,base,due,done:0,dom:t.dom||+(t.due||due).slice(8),subs:(t.subs||[]).map(s=>({t:s.t,d:0}))};
  delete nx.next;
  nx.u=nx.fresh=Math.max(Date.now(),((DB[nid]||{}).u||0)+1);
  DB[nid]=nx;DIRTY[nid]=nx.u;
  put(t);
}

/* ---------- Sync: ein Aufruf schickt Änderungen und holt den Stand ---------- */
let busy=false,again=false;
async function sync(){
  const g=ls.get("td.gs",null);if(!g){mode="local";return status()}
  if(busy){again=true;return}busy=true;
  const sent={...DIRTY};
  try{
    const r=await fetch(g.url,{method:"POST",headers:{"Content-Type":"text/plain;charset=utf-8"},body:JSON.stringify({code:g.code,docs:Object.keys(sent).map(id=>DB[id]).filter(Boolean)})});
    const j=await r.json();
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
const byDue=(a,b)=>(a.due||"9999").localeCompare(b.due||"9999")||b.prio-a.prio||a.title.localeCompare(b.title,"de");
const PEN='<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4"/></svg>';
function row(t){
  const subs=t.subs||[],late=!t.done&&t.due&&t.due<today(),ex=open.has(t.id);
  const meta=[t.due&&`<em${late?' class="red"':""}>${dueTxt(t.due)}</em>`,t.cat&&!proj&&tab!=="alle"&&`<em>${esc(t.cat)}</em>`,t.rep&&'<em aria-label="wiederholt">↻</em>',t.note&&'<em>Notiz</em>'].filter(Boolean).join("");
  return `<div class="t${t.done?" done":""}" data-id="${esc(t.id)}"><div class="tr"><button class="ck p${t.prio|0}" role="checkbox" aria-checked="${!!t.done}" aria-label="Erledigt: ${esc(t.title)}"><i>${t.done?"✓":""}</i></button><button class="tx"${subs.length?` aria-expanded="${ex}"`:""}><b>${esc(t.title)}</b><span>${meta}</span></button>${subs.length?`<div class="act"><span class="sc">${subs.filter(s=>s.d).length}/${subs.length} ${ex?"▴":"▾"}</span><button class="pen" aria-label="Bearbeiten">${PEN}</button></div>`:""}</div>${ex&&subs.length?`<div class="subs">${subs.map((s,i)=>`<label><input type="checkbox" data-i="${i}"${s.d?" checked":""}><span>${esc(s.t)}</span></label>`).join("")}</div>`:""}</div>`;
}
const card=(h,list,o={})=>`<section class="card" id="${o.id||""}"><h2${o.red?' class="red"':""}>${esc(h)}<small>${list.length}</small>${o.add!==undefined?`<button class="pa" data-add="${esc(o.add)}" aria-label="Neue Aufgabe in ${esc(h)}">+</button>`:""}</h2>${list.map(row).join("")||'<div class="empty">Nichts offen</div>'}</section>`;
const group=(list,key)=>list.reduce((m,t)=>(m.set(key(t),[...(m.get(key(t))||[]),t]),m),new Map());
const VIEWS={
  heute(all){
    const t=today(),w=addD(t,7),o=all.filter(x=>!x.done).sort(byDue);
    const late=o.filter(x=>x.due&&x.due<t),now=o.filter(x=>x.due===t),week=o.filter(x=>x.due>t&&x.due<=w),high=o.filter(x=>x.prio===2&&(!x.due||x.due>w));
    const tile=(n,v,to,c="")=>`<button class="tl${c}" data-to="${to}"><span>${n}</span><b>${v}</b></button>`;
    return `<div class="tiles">${tile("Überfällig",late.length,"late",late.length?" red":"")}${tile("Heute",now.length,"now")}${tile("7 Tage",week.length,"week")}${tile("Wichtig später",high.length,"high")}</div><div class="cols">${late.length?card("Überfällig",late,{id:"late",red:1}):""}${card("Heute",now,{id:"now"})}${card("Nächste 7 Tage",week,{id:"week"})}${high.length?card("Wichtig später",high,{id:"high"}):""}</div>`;
  },
  geplant(all){
    const g=group(all.filter(x=>!x.done&&x.due).sort(byDue),x=>x.due<today()?"":x.due);
    return `<div class="cols">${[...g].map(([d,l])=>card(d?dueTxt(d):"Überfällig",l,{red:!d})).join("")||card("Geplant",[])}</div>`;
  },
  alle(all){
    const g=group(all.filter(x=>!x.done).sort(byDue),x=>x.cat||""),list=proj?[proj]:names();
    return `<div class="cols">${list.map(n=>card(n,g.get(n)||[],{add:n})).join("")}${g.has("")||!list.length?card("Ohne Projekt",g.get("")||[],{add:""}):""}</div>`;
  },
  erledigt(all){
    const min=Date.now()-30*864e5;
    return `<div class="cols">${card("Letzte 30 Tage",all.filter(x=>x.done>min).sort((a,b)=>b.done-a.done))}</div>`;
  }
};
const icon=p=>`<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;
const TABS={heute:["Heute",'<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/>'],geplant:["Geplant",'<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M8 3v4M16 3v4M3 10h18"/>'],alle:["Projekte",'<path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01"/>'],erledigt:["Erledigt",'<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>']};
const seg=(el,opts,val)=>el.innerHTML=Object.entries(opts).map(([k,v])=>`<button type="button" data-v="${k}" aria-pressed="${k===String(val)}">${v}</button>`).join("");
function render(){
  $("#hd").textContent=new Date().toLocaleDateString("de-AT",{weekday:"long",day:"numeric",month:"long"});
  const pn=names();if(proj&&!pn.includes(proj)){proj="";ls.set("td.proj","")}
  $("#proj").innerHTML=`<option value="">Alle Projekte</option>`+pn.map(p=>`<option${p===proj?" selected":""}>${esc(p)}</option>`).join("");
  $("#nav").innerHTML=Object.entries(TABS).map(([k,[n,p]])=>`<button data-tab="${k}"${k===tab?' aria-current="page"':""}>${icon(p)}<span>${n}</span></button>`).join("");
  $("#view").innerHTML=VIEWS[tab](tasks());
  status();
}

/* ---------- Editor ---------- */
const REPS={"":"Nie",d:"Tage",wd:"Werktags",w:"Wochen",m:"Monate",y:"Jahre"};
let cur=null,ePrio=0;
function fillCats(sel){const l=[...projects()];if(sel&&!l.includes(sel))l.push(sel);$("#eC").innerHTML=`<option value="">Keines</option>`+l.map(c=>`<option${c===sel?" selected":""}>${esc(c)}</option>`).join("")}
const subLine=(s={t:"",d:0})=>{const d=document.createElement("div");d.className="line sub";d.innerHTML=`<input type="checkbox" aria-label="erledigt"${s.d?" checked":""}><input type="text" aria-label="Unteraufgabe" value="${esc(s.t)}"><button type="button" aria-label="Entfernen">×</button>`;d.lastChild.onclick=()=>d.remove();$("#eS").append(d);return d};
const repUI=()=>$("#eNW").hidden=["","wd"].includes($("#eR").value);
function edit(id,p=proj){
  cur=id?DB[id]:null;
  const t=cur||{title:"",cat:p,due:tab==="heute"?today():"",prio:0};
  ePrio=t.prio|0;
  $("#eT").value=t.title;$("#eD").value=t.due||"";$("#eM").value=t.note||"";
  seg($("#eP"),{0:"Normal",1:"Mittel",2:"Hoch"},ePrio);fillCats(t.cat||"");
  $("#eR").value=t.rep?t.rep.u:"";$("#eN").value=t.rep&&t.rep.n||1;repUI();
  $("#eS").innerHTML="";(t.subs||[]).forEach(subLine);
  $("#eX").hidden=!cur;$("#eX").textContent="Löschen";
  $("#ed").showModal();if(!cur)$("#eT").focus();
}
$("#eR").innerHTML=Object.entries(REPS).map(([k,v])=>`<option value="${k}">${v}</option>`).join("");
$("#eR").onchange=repUI;
$("#eQ").innerHTML=[["Heute",0],["Morgen",1],["+1 Woche",7],["Ohne",""]].map(([n,v])=>`<button type="button" data-d="${v}">${n}</button>`).join("");
$("#eQ").onclick=e=>{const v=e.target.dataset.d;if(v!==undefined)$("#eD").value=v===""?"":addD(today(),+v)};
$("#eP").onclick=e=>{const v=e.target.dataset.v;if(!v)return;ePrio=+v;seg($("#eP"),{0:"Normal",1:"Mittel",2:"Hoch"},v)};
$("#eSA").onclick=()=>subLine().children[1].focus();
$("#eS").onkeydown=e=>{if(e.key==="Enter"){e.preventDefault();subLine().children[1].focus()}};
$("#ef").onsubmit=e=>{
  e.preventDefault();
  const title=$("#eT").value.trim();if(!title)return;
  const u=$("#eR").value,due=$("#eD").value||(u?today():"");
  const d={...(cur||{id:Date.now().toString(36)+Math.random().toString(36).slice(2,7),done:0}),title,cat:$("#eC").value,due,prio:ePrio,note:$("#eM").value.trim(),
    rep:u?{u,n:Math.max(1,parseInt($("#eN").value)||1)}:null,
    subs:[...$("#eS").children].map(l=>({t:l.children[1].value.trim(),d:+l.children[0].checked})).filter(s=>s.t)};
  if(!cur||cur.due!==due)d.dom=due?+due.slice(8):0;
  $("#ed").close();put(d);
};
$("#eK").onclick=()=>$("#ed").close();
$("#eX").onclick=e=>{if(e.target.textContent!=="Wirklich?")return e.target.textContent="Wirklich?";$("#ed").close();put({...cur,del:true})};

/* ---------- Einstellungen ---------- */
function catUI(){
  $("#pl").innerHTML=projects().map((c,i)=>`<div class="line"><input type="text" value="${esc(c)}" readonly aria-label="Projekt"><button data-i="${i}" aria-label="${esc(c)} entfernen">×</button></div>`).join("")+`<div class="line"><input type="text" id="pNew" placeholder="Neu" aria-label="Neues Projekt"><button data-new aria-label="Hinzufügen">+</button></div>`;
}
function catChange(i){
  const l=[...projects()];
  if(i===undefined){const v=$("#pNew").value.trim();if(!v||l.includes(v))return;l.push(v)}else l.splice(+i,1);
  put({id:"cfg",projects:l});catUI();
}
$("#se").onclick=e=>{const b=e.target.closest("button[data-i],button[data-new]");if(b)catChange(b.dataset.i)};
$("#se").onkeydown=e=>{if(e.key==="Enter"&&e.target.id==="pNew")catChange()};
$("#gear").onclick=()=>{const g=ls.get("td.gs",{});$("#gU").value=g.url||"";$("#gC").value=g.code||"";$("#msg").textContent="";catUI();$("#se").showModal()};
$("#seX").onclick=()=>$("#se").close();
$("#gGo").onclick=async()=>{
  const url=$("#gU").value.trim(),code=$("#gC").value;
  if(!/^https:\/\/script\.google\.com\//.test(url)||!code)return $("#msg").textContent="Adresse und Code eingeben";
  ls.set("td.gs",{url,code});$("#msg").textContent="Verbinde…";
  while(busy)await new Promise(r=>setTimeout(r,200));
  await sync();catUI();
  $("#msg").textContent=mode==="db"?"Verbunden":mode==="code"?"Code falsch":"Keine Verbindung";
};

/* ---------- Bedienung ---------- */
$("#add").onclick=()=>edit();
$("#proj").onchange=e=>{proj=e.target.value;ls.set("td.proj",proj);render()};
$("#nav").onclick=e=>{const b=e.target.closest("button");if(b){tab=b.dataset.tab;render();scrollTo(0,0)}};
$("#view").onclick=e=>{
  const b=e.target.closest("button");
  if(!b){const i=e.target.dataset.i;if(i!==undefined){const t=DB[e.target.closest(".t").dataset.id];put({...t,subs:t.subs.map((s,k)=>k===+i?{t:s.t,d:+e.target.checked}:s)})}return}
  if(b.dataset.to){const c=$("#"+b.dataset.to);return c&&c.scrollIntoView({behavior:"smooth"})}
  if(b.dataset.add!==undefined)return edit(undefined,b.dataset.add);
  const id=b.closest(".t").dataset.id;
  if(b.classList.contains("ck"))toggle(id);
  else if(b.classList.contains("tx")&&(DB[id].subs||[]).length){open.has(id)?open.delete(id):open.add(id);render()}
  else edit(id);
};
document.addEventListener("visibilitychange",()=>{if(!document.hidden){render();sync()}});
addEventListener("online",sync);
setInterval(()=>{if(!document.hidden)sync()},6e4);
if("serviceWorker"in navigator)navigator.serviceWorker.register("sw.js");
render();sync();
