/* ---------- versi mandiri: akun Google + server data sekolah (Cloudflare) ---------- */
// Data satu sekolah dipakai bersama semua anggota (admin dan guru). Setiap perubahan dikirim ke server
// per dokumen, lalu perubahan dari anggota lain ditarik secara berkala. Di HP hanya ada salinan sementara,
// yang dihapus total saat keluar akun.
const AP={
  SES:"ap-session",SRV:"ap-srv",SCH:"ap-school",SEQ:"ap-seq",DIRTY:"ap-dirty-keys",DEMO:"ap-demo",TOK:"ap-token",
  timer:null,poll:null,busy:false,again:false,pushed:{},state:"ok"
};
const apApi=()=>String(window.AP_CONFIG?.api||"").replace(/\/+$/,"");
const apSes=()=>{try{return JSON.parse(localStorage.getItem(AP.SES)||"null")}catch(e){return null}};
const apSchool=()=>{try{return JSON.parse(localStorage.getItem(AP.SCH)||"null")}catch(e){return null}};
const apDemo=()=>sessionStorage.getItem(AP.DEMO)==="1";
const apNative=()=>!!window.Asli;
const apDirty=()=>{try{return JSON.parse(localStorage.getItem(AP.DIRTY)||"[]")}catch(e){return []}};
const apSetDirty=a=>localStorage.setItem(AP.DIRTY,JSON.stringify([...new Set(a)]));
// sidik tiap dokumen yang terakhir sama dengan server, supaya yang tidak berubah tidak dikirim (dan tidak tercatat di riwayat)
const apHash=v=>{const s=JSON.stringify(v)??"null";let h=5381;for(let i=0;i<s.length;i++)h=(h*33+s.charCodeAt(i))|0;return (h>>>0).toString(36)+"."+s.length};
try{AP.pushed=JSON.parse(localStorage.getItem("ap-pushed")||"{}")}catch(e){}
const apSavePushed=()=>{try{localStorage.setItem("ap-pushed",JSON.stringify(AP.pushed))}catch(e){}};

/* ---- login Google ---- */
function apGis(){
  return new Promise((ok,no)=>{
    if(window.google?.accounts?.oauth2)return ok();
    const s=document.createElement("script");s.src="https://accounts.google.com/gsi/client";s.async=true;
    s.onload=()=>ok();s.onerror=()=>no(new Error("gis"));document.head.append(s);
  });
}
// token akses Google, hanya dipakai sekali untuk ditukar dengan sesi server
async function apGoogleToken(hint){
  if(window.AP_CONFIG?.devEmail)return "dev:"+AP_CONFIG.devEmail; // uji coba di komputer saja
  if(apNative())return new Promise((ok,no)=>{
    window.__apAuth=(tok,err)=>{window.__apAuth=null;if(tok){localStorage.setItem(AP.TOK,tok);ok(tok)}else no(new Error(err||"batal"))};
    Asli.masuk();
  });
  if(!window.AP_CONFIG?.clientId){toast("Client ID Google belum diisi di config.js");throw new Error("noclient")}
  await apGis();
  return new Promise((ok,no)=>{
    const tc=google.accounts.oauth2.initTokenClient({client_id:AP_CONFIG.clientId,scope:"openid email profile",
      callback:r=>{if(r.error)return no(r);localStorage.setItem(AP.TOK,r.access_token);ok(r.access_token)},error_callback:e=>no(e)});
    tc.requestAccessToken(hint?{prompt:"",login_hint:hint}:{prompt:"select_account"});
  });
}
async function apLogin(hint){
  const g=await apGoogleToken(hint);
  const r=await fetch(apApi()+"/api/login",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({google_token:g})});
  const j=await r.json().catch(()=>({}));
  if(!r.ok)throw new Error(j.error||"Login ditolak server ("+r.status+")");
  localStorage.setItem(AP.SRV,j.session);
  localStorage.setItem(AP.SES,JSON.stringify({email:j.email,name:j.name||j.email}));
  return j;
}
/* panggil server; sesi habis → masuk ulang diam-diam lalu ulangi sekali */
async function api(path,opt={},retry=true){
  const t=localStorage.getItem(AP.SRV);
  const r=await fetch(apApi()+path,{...opt,headers:{"content-type":"application/json",...(t?{authorization:"Bearer "+t}:{}),...(opt.headers||{})}});
  if(r.status===401&&retry){await apLogin(apSes()?.email);return api(path,opt,false)}
  const j=await r.json().catch(()=>({}));
  if(!r.ok)throw Object.assign(new Error(j.error||("Server "+r.status)),{status:r.status});
  return j;
}

/* ---- dokumen: dari isi aplikasi ke server dan sebaliknya ---- */
const LOGO_KEYS=["logoKiri","logoKanan","ttd","stempel"];
function apDocsFor(key){
  if(key==="lembaga"){const r={...L};LOGO_KEYS.forEach(k=>delete r[k]);delete r.absG;const lg={};LOGO_KEYS.forEach(k=>lg[k]=L[k]||"");return [{k:"lembaga",v:r},{k:"logo",v:lg}]}
  if(key==="bop")return [{k:"bop",v:B}];
  if(key==="surat")return [{k:"surat",v:S}];
  if(key==="absen")return [{k:"absen",v:A}];
  if(key==="rencana")return [{k:"rencana",v:P}];
  if(key.startsWith("del:"))return [{k:"kid:"+key.slice(4),v:null}];
  if(key.startsWith("foto:")){const [kid,fid]=key.slice(5).split("|"),f=(FOTO[kid]||[]).find(x=>x.fid===fid);return [{k:"foto:"+fid,v:f?{kid,fid,ket:f.ket,data:f.data,n:f.n||0}:null}]}
  if(key.startsWith("ag:")){const [,d,g]=key.split(":");return [{k:key,v:(L.absG?.[d]||{})[g]||null}]}
  const k=K.find(x=>x.id===key);return k?[{k:"kid:"+k.id,v:k}]:[];
}
function apApply(docs){
  for(const {k,v} of docs){
    AP.pushed[k]=apHash(v);
    if(k==="lembaga"){if(v){const keep={absG:L.absG||{}};LOGO_KEYS.forEach(x=>keep[x]=L[x]);L=Object.assign({},SAMPLE_L,v,keep)}}
    else if(k==="logo"){if(v)Object.assign(L,v)}
    else if(k==="bop"){if(v)B=Object.assign({},SAMPLE_B,v)}
    else if(k==="surat"){if(v){S=Object.assign({},SAMPLE_S,v);if(!S.list.some(x=>x.id===curS))curS=S.list[S.list.length-1]?.id}}
    else if(k==="absen"){if(v)A=v}
    else if(k==="rencana"){if(v)P=Object.assign({},SAMPLE_P,v)}
    else if(k.startsWith("kid:")){const id=k.slice(4),i=K.findIndex(x=>x.id===id);
      if(v===null){if(i>=0)K.splice(i,1)}else if(i>=0)K[i]=norm(v);else{K.push(norm(v));K.sort((a,b)=>String(a.id).localeCompare(String(b.id)))}
      if(!K.some(x=>x.id===cur))cur=K[0]?.id}
    else if(k.startsWith("foto:")){const fid=k.slice(5);for(const a of Object.values(FOTO)){const i=a.findIndex(x=>x.fid===fid);if(i>=0)a.splice(i,1)}
      if(v){(FOTO[v.kid]||=[]).push({fid:v.fid,ket:v.ket,data:v.data,n:v.n||0});FOTO[v.kid].sort((x,y)=>(x.n||0)-(y.n||0))}}
    else if(k.startsWith("ag:")){const [,d,g]=k.split(":"),ag=L.absG||(L.absG={});if(v===null){if(ag[d])delete ag[d][g]}else (ag[d]||(ag[d]={}))[g]=v}
  }
}
function apMark(key){
  if(apDemo()||!apSchool())return;
  apSetDirty([...apDirty(),key]);clearTimeout(AP.timer);AP.timer=setTimeout(apSync,1200);
}
async function apPush(){
  const keys=apDirty();if(!keys.length)return;
  const out=new Map();
  for(const key of keys)for(const d of apDocsFor(key)){if(AP.pushed[d.k]!==apHash(d.v))out.set(d.k,d)}
  const list=[...out.values()];
  for(let i=0;i<list.length;i+=20){
    const part=list.slice(i,i+20);
    await api("/api/docs",{method:"PUT",body:JSON.stringify({docs:part})});
    part.forEach(d=>AP.pushed[d.k]=apHash(d.v));apSavePushed();
  }
  apSetDirty(apDirty().filter(k=>!keys.includes(k)));
}
// jangan menimpa layar saat guru sedang mengetik, sedang membuka kunci edit, atau membuka lembar
const apEditing=()=>!!LOCK.on||!!document.querySelector("dialog[open]")||(document.activeElement?.matches?.("input,textarea,select")&&!!document.activeElement.closest("main"));
async function apPull(){
  if(apEditing())return false;
  const since=+localStorage.getItem(AP.SEQ)||0,r=await api("/api/docs?since="+since);
  if(r.school){const s=apSchool();if(s&&(s.role!==r.school.role||s.name!==r.school.name)){localStorage.setItem(AP.SCH,JSON.stringify(r.school));apAkun()}}
  const mine=new Set(apDirty().flatMap(k=>apDocsFor(k).map(d=>d.k)));
  const docs=r.docs.filter(d=>!mine.has(d.k)&&AP.pushed[d.k]!==apHash(d.v));
  if(docs.length){apApply(docs);apSavePushed();lsSave();apRefresh()}
  localStorage.setItem(AP.SEQ,String(r.seq||since));
  return docs.length>0;
}
function apRefresh(){
  const v=document.body.dataset.view||"home",y=scrollY;
  try{renderKids();renderEditor();paintPaper()}catch(e){}
  show(v,true);scrollTo(0,y);
}
async function apSync(){
  if(apDemo()||!apSchool())return;
  if(AP.busy){AP.again=true;return}
  if(!navigator.onLine){apChip("offline");return}
  AP.busy=true;apChip("sync");
  try{await apPush();await apPull();apChip(apDirty().length?"err":"ok")}
  catch(e){console.warn(e);if(e.status===403){apGone()}else apChip("err")}
  AP.busy=false;
  if(AP.again){AP.again=false;setTimeout(apSync,300)}
}
function apLoop(){
  clearInterval(AP.poll);
  AP.poll=setInterval(()=>{if(document.visibilityState==="visible")apSync()},20000);
  document.addEventListener("visibilitychange",()=>{if(document.visibilityState==="visible")apSync()});
  addEventListener("online",apSync);addEventListener("offline",()=>apChip("offline"));
}

/* ---- data sekolah dari server ke HP (HP baru, atau ganti akun) ---- */
async function apFullPull(school){
  const r=await api("/api/docs?since=0");
  L=Object.assign({},SAMPLE_L,{guru:[],absG:{},_edited:1});K=[];FOTO={};AP.pushed={};
  apApply(r.docs);apSavePushed();cur=K[0]?.id;curT=sorted()[0]?.id;
  localStorage.setItem(AP.SCH,JSON.stringify(school));localStorage.setItem(AP.SEQ,String(r.seq||0));
  isSample=false;lsSave();
}
/* sekolah baru: pakai data yang sudah ada di HP, atau mulai kosong kalau masih data contoh */
function apBlank(nama){
  const kosong={yayasan:"",nama,npsn:"",alamat:"",kontak:"",kepsek:"",nipKepsek:"",logoKiri:"",logoKanan:"",ttd:"",stempel:""};
  L=Object.assign({},SAMPLE_L,kosong,{guru:[],absG:{},_edited:0});K=[];FOTO={};cur=undefined;
  B=Object.assign({},SAMPLE_B,{trx:[]});curT=undefined;
  S=Object.assign({},SAMPLE_S,{list:[]});curS=undefined;
  A={hari:A.hari||"5",m:{}};
}
async function apCreateSchool(nama,btn){
  btn.disabled=true;btn.textContent="Membuat sekolah…";
  try{
    const r=await api("/api/school",{method:"POST",body:JSON.stringify({name:nama})});
    if(isSample)apBlank(nama);else if(!L.nama)L.nama=nama;
    localStorage.setItem(AP.SCH,JSON.stringify(r.school));localStorage.setItem(AP.SEQ,"0");
    isSample=false;lsSave();
    const keys=["lembaga","bop","surat","absen","rencana",...K.map(k=>k.id)];
    for(const [kid,a] of Object.entries(FOTO))a.forEach(f=>keys.push("foto:"+kid+"|"+f.fid));
    for(const [d,o] of Object.entries(L.absG||{}))for(const g of Object.keys(o))keys.push("ag:"+d+":"+g);
    apSetDirty(keys);btn.textContent="Mengunggah data…";await apPush();
    location.reload();
  }catch(e){btn.disabled=false;btn.textContent="Buat sekolah";toast(e.message||"Gagal membuat sekolah")}
}
async function apEnter(j){
  // j: hasil /api/login atau /api/me
  if(!j.school){apSchoolGate();return "gate"}
  const old=apSchool();
  if(old&&old.id===j.school.id){localStorage.setItem(AP.SCH,JSON.stringify(j.school));return "same"}
  const tok=localStorage.getItem(AP.SRV),ses=localStorage.getItem(AP.SES);
  try{localStorage.clear()}catch(e){}
  localStorage.setItem(AP.SRV,tok);localStorage.setItem(AP.SES,ses);
  await apFullPull(j.school);
  location.reload();return "reload";
}

/* ---- status & menu akun di Pengaturan ---- */
function apChip(state){
  if(state)AP.state=state;
  const g=$("#navSet"),w=!apDemo()&&apSchool()&&["err","offline"].includes(AP.state);
  if(g){if(w)g.dataset.warn="1";else delete g.dataset.warn}
  apAkun();
}
const apRow=(o)=>`<${o.act?"button":"div"} class="row2${o.cls?" "+o.cls:""}"${o.act?` data-ap="${o.act}"`:""}><span class="ri" aria-hidden="true">${o.ic}</span><span class="rt"><b>${o.t}</b>${o.d?`<small>${o.d}</small>`:""}</span>${o.chev?'<span class="chev" aria-hidden="true"></span>':""}</${o.act?"button":"div"}>`;
function apAkun(){
  const box=$("#aturAkun");if(!box)return;const s=apSes(),sc=apSchool(),st=AP.state||"ok";
  if(apDemo()){box.innerHTML=apRow({ic:"🧪",t:"Mode coba",d:"Memakai data contoh. Tidak ada yang disimpan."})+apRow({act:"login",ic:"🔑",t:"Masuk dengan Google",d:"Mulai memakai aplikasi dengan data sekolah sendiri",chev:1});return}
  if(!s||!sc){box.innerHTML="";return}
  const txt={ok:"Tersinkron dengan server sekolah",sync:"Sedang menyinkronkan…",err:"Belum terkirim. Ketuk untuk mencoba lagi.",offline:"Sedang offline. Isian disimpan di HP dulu, dikirim saat online."}[st]||"";
  const ini=esc((s.name||s.email||"?").trim()[0].toUpperCase());
  box.innerHTML=apRow({ic:ini,t:esc(s.name||s.email),d:`${esc(s.email||"")} · ${sc.role==="admin"?"Admin":"Guru"} di ${esc(sc.name||"")}`})
   +apRow({act:"sync",ic:st==="ok"?"✅":st==="sync"?"🔄":"⚠️",t:"Penyimpanan",d:txt})
   +apRow({act:"mem",ic:"👥",t:"Anggota sekolah",d:sc.role==="admin"?"Tambah atau hapus guru dan admin":"Lihat siapa saja yang memakai data ini",chev:1})
   +apRow({act:"log",ic:"🕘",t:"Riwayat perubahan",d:"Siapa mengubah apa, dan kapan",chev:1})
   +apRow({act:"out",ic:"🚪",t:"Keluar",d:"Data di HP ini dihapus. Data sekolah tetap aman di server."})
   +apRow({act:"leave",cls:"danger",ic:"🗑️",t:"Hapus akun saya dari sekolah",d:"Akun ini tidak bisa lagi membuka data sekolah."})
   +(sc.role==="admin"?apRow({act:"delsch",cls:"danger",ic:"⛔",t:"Hapus sekolah dan semua data",d:"Permanen untuk semua anggota. Tidak bisa dikembalikan."}):"");
}
document.addEventListener("click",e=>{
  const b=e.target.closest("[data-ap]");if(!b)return;const a=b.dataset.ap;
  if(a==="login"){apWipe(false).then(()=>location.replace(location.pathname))}
  else if(a==="sync")apSync();
  else if(a==="mem")apMembers();
  else if(a==="log")apLog();
  else if(a==="out")apSignOut();
  else if(a==="leave")apLeave();
  else if(a==="delsch")apDeleteSchool();
});

/* ---- lembar (bottom sheet) untuk anggota dan riwayat ---- */
function apSheet(title,html){
  let d=$("#apsheet");
  if(!d){d=document.createElement("dialog");d.id="apsheet";d.className="sheet";document.body.append(d);
    d.addEventListener("click",e=>{if(e.target===d||e.target.closest("[data-close]"))d.close()})}
  d.innerHTML=`<div class="sh-in"><div class="sh-grab" aria-hidden="true"></div><div class="sh-head"><h3>${title}</h3><button class="ib" data-close aria-label="Tutup"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div><div class="sh-body">${html}</div></div>`;
  if(!d.open)d.showModal();return d;
}
const ROLEN={admin:"Admin",guru:"Guru"};
async function apMembers(){
  const d=apSheet("Anggota sekolah",`<p class="sh-lead">Memuat…</p>`);
  let r;try{r=await api("/api/members")}catch(e){d.querySelector(".sh-body").innerHTML=`<p class="sh-lead">${esc(e.message)}</p>`;return}
  const adm=r.me.role==="admin",me=r.me.email;
  d.querySelector(".sh-body").innerHTML=`
   <p class="sh-lead">Semua anggota memakai data sekolah yang sama: absen guru, data anak, rapor, keuangan dan surat. ${adm?"Sebagai admin, Anda bisa menambah dan menghapus anggota.":"Hanya admin yang bisa menambah atau menghapus anggota."}</p>
   ${adm?`<form class="memadd" id="memAdd"><b>Tambah anggota</b>
     <label class="kl">Email Google<input type="email" id="memEmail" required placeholder="contoh: nama@gmail.com" autocomplete="off"></label>
     <label class="kl">Peran<select id="memRole"><option value="guru">Guru: bisa mengisi semua data</option><option value="admin">Admin: juga bisa mengatur anggota</option></select></label>
     <button class="pri" type="submit">Tambah</button>
     <small>Setelah ditambahkan, guru tersebut cukup memasang aplikasi lalu masuk dengan email itu.</small></form>`:""}
   <h4 class="logd">${r.members.length} anggota</h4>
   <div class="memlist">${r.members.map(m=>`<div class="mem" data-em="${esc(m.email)}"><div class="mrow"><span class="av">${esc((m.name||m.email)[0].toUpperCase())}</span>
     <span class="mt"><b>${esc(m.name||m.email.split("@")[0])}${m.email===me?" (Anda)":""}</b><small>${esc(m.email)}</small></span>
     <span class="agst ${m.role==="admin"?"s-DL":"s-H"}">${ROLEN[m.role]||m.role}</span></div>
     ${adm?`<div class="mact"><button class="sec" data-mrole="${m.role==="admin"?"guru":"admin"}">Jadikan ${m.role==="admin"?"guru":"admin"}</button><button class="sec danger" data-mdel>Hapus</button></div>`:""}</div>`).join("")}</div>`;
  d.querySelector("#memAdd")?.addEventListener("submit",async ev=>{ev.preventDefault();const em=d.querySelector("#memEmail").value.trim(),ro=d.querySelector("#memRole").value,bt=ev.target.querySelector("button");
    bt.disabled=true;try{await api("/api/members",{method:"POST",body:JSON.stringify({email:em,role:ro})});toast(em+" ditambahkan sebagai "+ROLEN[ro]);apMembers()}catch(e){toast(e.message);bt.disabled=false}});
  d.querySelector(".memlist").addEventListener("click",async ev=>{const m=ev.target.closest(".mem");if(!m)return;const em=m.dataset.em;
    const rb=ev.target.closest("[data-mrole]");
    if(rb){try{await api("/api/members",{method:"POST",body:JSON.stringify({email:em,role:rb.dataset.mrole})});toast("Peran "+em+" diubah jadi "+ROLEN[rb.dataset.mrole]);if(em===me){const s=apSchool();s.role=rb.dataset.mrole;localStorage.setItem(AP.SCH,JSON.stringify(s));apAkun()}apMembers()}catch(e){toast(e.message)}return}
    if(ev.target.closest("[data-mdel]")){if(!confirm(`Hapus ${em} dari sekolah?\n\nAkun itu tidak bisa lagi membuka data sekolah. Data yang sudah diisinya tetap ada.`))return;
      try{await api("/api/members/"+encodeURIComponent(em),{method:"DELETE"});toast(em+" dihapus dari sekolah");if(em===me){apGone();return}apMembers()}catch(e){toast(e.message)}}
  });
}
function apLabel(k,act){
  const gname=id=>guruL().find(g=>g.id===id)?.nama||"guru",kname=id=>{const x=K.find(z=>z.id===id);return x?(x.panggilan||x.nama):"anak"};
  if(k==="_sekolah")return "Membuat data sekolah";
  if(k.startsWith("_anggota:")){const em=k.slice(9),[a,r]=act.split(":");return a==="tambah"?`Menambahkan ${em} sebagai ${ROLEN[r]||r}`:a==="peran"?`Mengubah peran ${em} jadi ${ROLEN[r]||r}`:`Menghapus ${em} dari sekolah`}
  const verb=act==="hapus"?"Menghapus":"Mengubah";
  if(k==="lembaga")return verb+" profil sekolah atau daftar guru";
  if(k==="logo")return verb+" logo, tanda tangan atau stempel";
  if(k==="bop")return verb+" keuangan BOP";
  if(k==="surat")return verb+" surat";
  if(k==="absen")return verb+" daftar hadir anak";
  if(k==="rencana")return verb+" perencanaan";
  if(k.startsWith("kid:"))return act==="hapus"?"Menghapus data anak":`Mengubah data atau rapor ${kname(k.slice(4))}`;
  if(k.startsWith("foto:"))return verb+" foto lampiran rapor";
  if(k.startsWith("ag:")){const [,d,g]=k.split(":");return `${act==="hapus"?"Menghapus":"Mengisi"} absen ${gname(g)}, ${tglID(d)}`}
  return verb+" data";
}
async function apLog(){
  const d=apSheet("Riwayat perubahan",`<p class="sh-lead">Memuat…</p>`);
  let r;try{r=await api("/api/log?limit=80")}catch(e){d.querySelector(".sh-body").innerHTML=`<p class="sh-lead">${esc(e.message)}</p>`;return}
  let last="";
  const jam=t=>{const x=new Date(t);return String(x.getHours()).padStart(2,"0")+"."+String(x.getMinutes()).padStart(2,"0")};
  const tgl=t=>{const x=new Date(t);return `${x.getFullYear()}-${String(x.getMonth()+1).padStart(2,"0")}-${String(x.getDate()).padStart(2,"0")}`};
  d.querySelector(".sh-body").innerHTML=`<p class="sh-lead">Perubahan terakhir oleh semua anggota sekolah.</p>`+(r.log.map(x=>{const t=tgl(x.at),h=t!==last?`<h4 class="logd">${t===today()?"Hari ini":esc(tglHari(t))}</h4>`:"";last=t;
    return h+`<div class="logi"><span class="av">${esc((x.name||x.email)[0].toUpperCase())}</span><span class="mt"><b>${esc(apLabel(x.k,x.action))}</b><small>${esc(x.name||x.email)} · jam ${jam(x.at)}</small></span></div>`}).join("")||`<p class="sh-lead">Belum ada perubahan.</p>`);
}

/* ---- keluar, hapus, dikeluarkan ---- */
async function apWipe(keepSes){
  const tok=localStorage.getItem(AP.SRV),ses=localStorage.getItem(AP.SES);
  try{localStorage.clear()}catch(e){}
  try{sessionStorage.clear()}catch(e){}
  if(keepSes){if(tok)localStorage.setItem(AP.SRV,tok);if(ses)localStorage.setItem(AP.SES,ses);return}
  try{for(const d of (await indexedDB.databases?.())||[])if(d.name)indexedDB.deleteDatabase(d.name)}catch(e){}
  try{for(const k of await caches.keys())await caches.delete(k)}catch(e){}
  try{for(const r of await navigator.serviceWorker?.getRegistrations()||[])await r.unregister()}catch(e){}
  if(apNative())try{Asli.bersihkan()}catch(e){}
}
async function apRevoke(){
  const t=localStorage.getItem(AP.TOK);
  try{await api("/api/logout",{method:"POST"},false)}catch(e){}
  if(t&&apNative())try{Asli.lupakan(t)}catch(e){}
  if(t&&!t.startsWith("dev:"))try{await fetch("https://oauth2.googleapis.com/revoke?token="+encodeURIComponent(t),{method:"POST"})}catch(e){}
}
async function apSignOut(){
  if(apDirty().length&&!apDemo()){
    await apSync();
    if(apDirty().length&&!confirm("Ada perubahan yang belum terkirim ke server dan akan hilang. Tetap keluar?"))return;
  }
  await apRevoke();await apWipe(false);location.replace(location.pathname);
}
async function apLeave(){
  const em=apSes()?.email||"";
  if(!confirm(`Hapus akun ${em} dari sekolah?\n\nAkun ini tidak bisa lagi membuka data sekolah, dan semua data di HP ini dihapus. Data sekolah tetap ada untuk anggota lain.`))return;
  try{await api("/api/members/"+encodeURIComponent(em),{method:"DELETE"})}catch(e){toast(e.status===409?"Anda admin terakhir. Jadikan anggota lain admin dulu, atau hapus sekolah.":e.message);return}
  await apRevoke();await apWipe(false);alert("Akun Anda sudah dihapus dari sekolah.");location.replace(location.pathname);
}
async function apDeleteSchool(){
  const nm=apSchool()?.name||"";
  const t=prompt(`Hapus sekolah "${nm}" dan SEMUA datanya?\n\nData anak, rapor, absen, keuangan, surat dan foto akan hilang permanen untuk semua anggota dan tidak bisa dikembalikan.\n\nKetik HAPUS untuk melanjutkan.`);
  if(t!=="HAPUS")return;
  try{await api("/api/school",{method:"DELETE"})}catch(e){toast(e.message);return}
  await apRevoke();await apWipe(false);alert("Sekolah dan semua datanya sudah dihapus.");location.replace(location.pathname);
}
async function apGone(){
  clearInterval(AP.poll);
  await apWipe(true);apSchoolGate("Akun ini sudah tidak terdaftar di sekolah. Data di HP ini sudah dihapus.");
}

/* ---- layar masuk ---- */
const GLOGO=`<svg viewBox="0 0 48 48" width="22" height="22" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2c-2 1.5-4.5 2.4-7.2 2.4-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>`;
function apGateShell(html){
  let g=$("#gate");if(!g){g=document.createElement("div");g.id="gate";document.body.append(g)}
  g.innerHTML=`<div class="gbox"><img src="icons/icon-192.png" alt="" width="110" height="110">${html}</div>`;
  document.body.classList.add("gated");return g;
}
function apGate(){
  const g=apGateShell(`
    <h1>Admin PAUD</h1>
    <p class="lead">Absen guru, rapor, keuangan BOP, surat, kesiswaan dan perencanaan dalam satu aplikasi.</p>
    <button class="gbtn" id="gIn">${GLOGO}Masuk dengan Google</button>
    <button class="glink" id="gDemo">Coba dulu tanpa masuk</button>
    <ul class="gfeat">
      <li><b>Satu data untuk satu sekolah.</b> Admin menambahkan email guru, lalu semua guru melihat dan mengisi data yang sama.</li>
      <li><b>Transparan.</b> Setiap perubahan tercatat: siapa, apa, dan kapan.</li>
      <li><b>Keluar = bersih.</b> Saat keluar, semua data di HP ini dihapus tanpa sisa. Data sekolah tetap aman di server.</li>
    </ul>
    <p class="gsmall">Mode coba memakai data contoh dan tidak menyimpan apa pun.</p>`);
  g.querySelector("#gIn").onclick=e=>apSignIn(e.currentTarget);
  g.querySelector("#gDemo").onclick=()=>{try{localStorage.clear()}catch(e){}sessionStorage.setItem(AP.DEMO,"1");location.reload()};
}
function apSchoolGate(msg){
  const s=apSes()||{};
  const g=apGateShell(`
    <h1>Halo, ${esc(s.name||"")}</h1>
    ${msg?`<p class="gwarn">${esc(msg)}</p>`:""}
    <p class="lead">Akun <b>${esc(s.email||"")}</b> belum tergabung di sekolah mana pun.</p>
    <div class="gopt"><b>Saya guru</b><p>Minta admin sekolah menambahkan email di atas lewat <b>Pengaturan → Anggota sekolah</b>, lalu ketuk Coba lagi.</p><button class="sec" id="gRetry">Coba lagi</button></div>
    <div class="gopt"><b>Saya admin atau kepala sekolah</b><p>Buat data sekolah baru. Anda menjadi admin dan bisa menambahkan guru lain.</p>
      <label class="kl">Nama sekolah<input id="gSch" value="${esc(!isSample&&L.nama?L.nama:"")}" placeholder="contoh: SPS Hayyatan Thoyyibah"></label>
      <button class="pri" id="gMake">Buat sekolah</button></div>
    <button class="glink" id="gOut">Keluar dan pakai akun lain</button>`);
  g.querySelector("#gRetry").onclick=async e=>{const b=e.currentTarget;b.disabled=true;b.textContent="Memeriksa…";
    try{const j=await api("/api/me");if(j.school){if(await apEnter(j)==="same")location.reload()}else{toast("Email ini belum ditambahkan oleh admin");b.disabled=false;b.textContent="Coba lagi"}}catch(er){toast(er.message);b.disabled=false;b.textContent="Coba lagi"}};
  g.querySelector("#gMake").onclick=e=>{const n=g.querySelector("#gSch").value.trim();if(!n){toast("Isi nama sekolah dulu");g.querySelector("#gSch").focus();return}apCreateSchool(n,e.currentTarget)};
  g.querySelector("#gOut").onclick=async()=>{await apRevoke();await apWipe(false);location.replace(location.pathname)};
}
async function apSignIn(btn){
  btn.disabled=true;const t=btn.innerHTML;btn.textContent="Membuka Google…";
  try{
    const j=await apLogin();
    btn.textContent="Mengambil data sekolah…";
    const r=await apEnter(j);if(r==="same")location.reload();
  }catch(e){console.warn(e);btn.disabled=false;btn.innerHTML=t;if(e?.message==="noclient")return;
    const m=String(e?.message||"");
    if(/(^|\D)10(\D|$)|DEVELOPER/.test(m))toast("Login ditolak Google (kode 10): client Android di Google Cloud belum ada atau SHA-1 tidak cocok.");
    else if(/12501|batal/i.test(m))toast("Masuk dibatalkan. Coba lagi.");
    else toast("Masuk gagal: "+(m||"tidak diketahui").slice(0,140));}
}
async function apStart(){
  if(apDemo()){apChip("demo");return}
  const s=apSes();
  if(!s){apGate();return}
  if(!apSchool()||!localStorage.getItem(AP.SRV)){
    // dari versi lama (Google Drive), atau belum punya sekolah: sambungkan ke server dulu
    try{const j=localStorage.getItem(AP.SRV)?await api("/api/me"):await apLogin(s.email);
      const r=await apEnter(j);if(r!=="same")return;
    }catch(e){console.warn(e);apGate();toast("Tidak bisa tersambung ke server sekolah. Cek internet lalu masuk lagi.");return}
  }
  apChip("ok");apLoop();apSync();
}
// versi lama sempat memasang service worker (PWA); lepas supaya tidak ada sisa di perangkat
navigator.serviceWorker?.getRegistrations().then(rs=>rs.forEach(r=>r.unregister())).catch(()=>{});
caches?.keys().then(ks=>ks.forEach(k=>caches.delete(k))).catch(()=>{});
