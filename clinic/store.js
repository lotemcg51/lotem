/* כל הנתונים נשמרים רק במכשיר (localStorage). השרת הקטן רק מביא את קובץ היומן ולא שומר אותו. */
"use strict";
const RELAY="https://fxiqoznblqcjpsrtglbj.supabase.co/functions/v1/calendar-relay",KEY="clinic_v1",DAY=864e5;
const EMPTY=()=>({clients:[],sessions:[],payments:[],state:{connected:false},ics:null,next_id:1,backup_at:null});
const rd=()=>{const t=localStorage.getItem(KEY);return t?{...EMPTY(),...JSON.parse(t)}:EMPTY()},wr=d=>localStorage.setItem(KEY,JSON.stringify(d));
const ICS=/^https:\/\/calendar\.google\.com\/calendar\/ical\/[^\s\/]+\/private-[0-9a-f]+\/basic\.ics$/;
/* ---- איך מזהים מפגש ביומן ---- */
const WORD=/^(מפגש|פגישה|פגישת|אימון|טיפול|סשן)(?![א-ת])/,TASK=/^(הכנת|הכנה|להכין|לקבוע|לתאם|לשלוח|לכתוב|לדבר|להתקשר|לחזור|עיבוד|סיכום|תשלום|להסדיר|לבדוק|לוודא|לשאול|יום הולדת|שיחת|שיחה)(?![א-ת])/;
const words=s=>String(s).toLowerCase().match(/[א-תa-z0-9]+/g)||[];
function matchClient(title,clients){const w=words(title);let best=0,ids=new Set();
  for(const c of clients)for(const a of c.aliases||[]){const p=words(a);if(!p.length)continue;
    for(let k=0;k+p.length<=w.length;k++){if(!p.every((x,j)=>w[k+j]===x||w[k+j]==="ו"+x)||(k&&w[k-1]==="יום"))continue;
      if(p.length>best){best=p.length;ids=new Set([c.id])}else if(p.length===best)ids.add(c.id)}}
  return ids.size===1?[...ids][0]:null}
const isSession=(t,mins,who)=>{t=t.trim();return mins>=30&&mins<=240&&!TASK.test(t)&&(!!who||WORD.test(t))};
function parseIcs(ICAL,text,from,to){
  const root=new ICAL.Component(ICAL.parse(text)),masters=new Map(),exc=[],out=[];
  for(const z of root.getAllSubcomponents("vtimezone"))ICAL.TimezoneService.register(z);
  for(const v of root.getAllSubcomponents("vevent")){const e=new ICAL.Event(v);if(e.isRecurrenceException())exc.push(e);else masters.set(e.uid,e)}
  const push=(key,e,s,n)=>{if(!s||s.isDate||String(e.component.getFirstPropertyValue("status")||"").toUpperCase()==="CANCELLED")return;const a=+s.toJSDate(),b=+n.toJSDate();if(a>=from&&a<=to)out.push({key,title:String(e.summary||"").trim().slice(0,120),a,b})};
  for(const e of exc){const m=masters.get(e.uid);if(m)m.relateException(e);else push(e.uid+"|"+e.recurrenceId.toJSDate().toISOString(),e,e.startDate,e.endDate)}
  for(const e of masters.values()){
    if(!e.isRecurring()){push(e.uid,e,e.startDate,e.endDate);continue}
    const it=e.iterator();let n,i=0;while((n=it.next())&&i++<4000){if(+n.toJSDate()>to+60*DAY)break;const d=e.getOccurrenceDetails(n);push(e.uid+"|"+n.toJSDate().toISOString(),d.item,d.startDate,d.endDate)}}
  return out}
async function doSync(){
  const url=rd().ics;if(!url)return{ok:false,reason:"not_connected"};
  try{
    const ICAL=(await import("./ical.js")).default,r=await fetch(RELAY,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({url})});
    if(!r.ok)throw new Error(r.status===404?"הכתובת כבר לא פעילה":"היומן לא ענה");
    const from=Date.now()-200*DAY,to=Date.now()+200*DAY,ev=parseIcs(ICAL,await r.text(),from,to);
    if(!ev.length)throw new Error("היומן חזר ריק"); /* לא מוחקים מפגשים בגלל תשובה ריקה */
    const d=rd(),have=new Map(d.sessions.filter(s=>s.ext_id).map(s=>[s.ext_id,s])),seen=new Set();let added=0;
    for(const e of ev){const who=matchClient(e.title,d.clients),old=have.get(e.key);
      if(!(old&&old.client_locked)&&!isSession(e.title,(e.b-e.a)/6e4,who))continue;
      seen.add(e.key);const row={title:e.title,starts_at:new Date(e.a).toISOString(),ends_at:new Date(e.b).toISOString(),removed:false};
      if(old){Object.assign(old,row);if(!old.client_locked)old.client_id=who}
      else{d.sessions.push({id:d.next_id++,ext_id:e.key,source:"calendar",client_id:who,client_locked:false,status_set:null,ignored:false,note:null,...row});added++}}
    for(const[k,s]of have){const t=Date.parse(s.starts_at);if(!seen.has(k)&&t>=from&&t<=to)s.removed=true}
    d.state={connected:true,last_ok:new Date().toISOString(),error:null,found:seen.size};wr(d);return{ok:true,added,found:seen.size}
  }catch(x){const m=x instanceof TypeError?"אין חיבור לאינטרנט":/[א-ת]/.test(x.message)?x.message:"שגיאה בקריאת היומן",d=rd();d.state.error=m;wr(d);return{ok:false,reason:"sync_failed",error:m}}}
const T={clients:"clients",sessions:"sessions",payments:"payments"};
async function api(p,b={}){try{
  if(p==="sync")return{data:await doSync(),error:null};
  const d=rd(),ok={data:{ok:true},error:null};
  if(p==="data")return{data:{clients:d.clients,sessions:d.sessions,payments:d.payments,state:d.state,backup_at:d.backup_at},error:null};
  if(p==="ics"){const u=String(b.url||"").trim();if(!ICS.test(u))return{data:null,error:{error:"bad address"}};d.ics=u;d.state.connected=true;wr(d);return ok}
  const L=d[T[b.table]];if(!L)return{data:null,error:{error:"table"}};
  if(p==="insert"){const i=d.next_id++,base={clients:{active:true},sessions:{ignored:false,removed:false,status_set:null},payments:{state:"firm",paid_date:null}}[b.table];L.push({id:b.table==="clients"?"c"+i:i,...base,...b.row});wr(d);navigator.storage?.persist?.().catch(()=>{});return ok}
  if(p==="update"){const h=L.find(r=>String(r.id)===String(b.id));if(!h)return{data:null,error:{error:"missing"}};Object.assign(h,b.row);wr(d);return ok}
  return{data:null,error:{error:"path"}}
}catch(e){return{data:null,error:e}}}
/* ---- גיבוי: קובץ אחד, בלי הכתובת הסודית של היומן ---- */
async function backup(){const d=rd();d.ics=null;const name="גיבוי קליניקה "+new Date().toLocaleDateString("en-CA")+".json",f=new File([JSON.stringify(d)],name,{type:"application/json"});
  const done=()=>{const x=rd();x.backup_at=new Date().toISOString();wr(x);return true};
  if(matchMedia("(pointer:coarse)").matches&&navigator.canShare?.({files:[f]})){try{await navigator.share({files:[f]});return done()}catch(e){if(e.name==="AbortError")return false}}
  const a=document.createElement("a");a.href=URL.createObjectURL(f);a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),6e4);return done()}
function restore(text){const x=JSON.parse(text),num=r=>Number.isInteger(r.id),A=Array.isArray;
  if(!A(x.clients)||!A(x.sessions)||!A(x.payments)||!x.clients.every(c=>/^c\d+$/.test(c.id)&&typeof c.name==="string")||!x.sessions.every(num)||!x.payments.every(num)||!Number.isInteger(x.next_id))throw new Error("bad file");
  const cur=rd();wr({...EMPTY(),clients:x.clients,sessions:x.sessions,payments:x.payments,next_id:x.next_id,backup_at:x.backup_at||null,ics:cur.ics,state:{connected:!!cur.ics}})}
