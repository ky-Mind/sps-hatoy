#!/usr/bin/env python3
"""Rakit tampilan aplikasi Android (android/app/src/main/assets/www) dari src/app.html (versi artifact) + bagian versi mandiri."""
import pathlib,re,sys
R=pathlib.Path(__file__).resolve().parent.parent
NAMA="SPS Hatoy"  # nama aplikasi yang tampil ke pengguna
s=(R/"src/app.html").read_text()
def rep(a,b):
    global s
    if s.count(a)!=1: sys.exit(f"build: pola tidak ditemukan tepat sekali: {a[:70]}")
    s=s.replace(a,b)
css=(R/"src/standalone.css").read_text()
js=(R/"src/standalone.js").read_text()
rep('<meta name="viewport" content="width=device-width, initial-scale=1">','''<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#ffd23f">
<meta name="description" content="Aplikasi administrasi PAUD/TK: rapor, keuangan BOP, surat, kesiswaan dan perencanaan. Cetak rapi ke Word, Excel dan PDF.">
<script src="config.js"></script>''')
s=re.sub(r'<meta name="claude:search"[^>]*>\n','',s)
rep('</style>',css+'</style>')
# simpan: tiap perubahan dikirim ke server sekolah (per dokumen); mode coba tidak menyimpan ke perangkat
rep('const lsSave=()=>{','const lsSave=()=>{if(apDemo())return;')
rep('  isSample=false;lsSave();setState("Menyimpan…");','  isSample=false;lsSave();setState("Menyimpan…");apMark(key);')
rep('/* ---------- mulai ---------- */',js+'\n/* ---------- mulai ---------- */')
rep('boot();\ndocument.fonts','apStart();\nboot();\ndocument.fonts')
s=s.replace("Admin PAUD",NAMA)
# simpan file dari versi Android lewat jembatan Asli (WebView tidak bisa mengunduh blob)
s=s.replace("async function saveFile(name,blob){","async function saveFile(name,blob){\n  if(window.Asli){const b64=await new Promise(r=>{const f=new FileReader();f.onload=()=>r(String(f.result).split(',')[1]);f.readAsDataURL(blob)});Asli.simpanFile(name,b64,blob.type||'application/octet-stream');return}",1)
import shutil
W=R/"android/app/src/main/assets/www"
shutil.rmtree(W,ignore_errors=True);(W/"icons").mkdir(parents=True)
(W/"index.html").write_text(s);shutil.copy(R/"src/config.js",W/"config.js")
for f in ("icon-192.png","icon-512.png"):shutil.copy(R/"src/icons"/f,W/"icons"/f)
print("android/app/src/main/assets/www siap,",len(s)//1024,"KB")
