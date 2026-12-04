/**
 * SwiftPOS Server — Simple & Reliable
 * No login system. Just saves/loads data from Supabase.
 * Password protected via HTTP Basic Auth.
 */

const http = require('http');
const fs   = require('fs');
const path = require('path');

const PORT     = process.env.PORT          || 3000;
const PASSWORD = process.env.POS_PASSWORD  || 'swiftpos2024';
const SB_URL   = process.env.SUPABASE_URL  || '';
const SB_KEY   = process.env.SUPABASE_KEY  || '';
const IS_LOCAL = !process.env.PORT;
const POS_HTML = path.join(__dirname, 'pos.html');

// ── PWA: TG app icon (SVG, brand green) ──
const TG_ICON_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#22B083"/><stop offset="1" stop-color="#0F6E56"/></linearGradient></defs><rect width="512" height="512" rx="112" fill="url(#g)"/><text x="256" y="308" font-family="Arial,Helvetica,sans-serif" font-size="230" font-weight="800" fill="#ffffff" text-anchor="middle" letter-spacing="-8">TG</text><rect x="96" y="360" width="320" height="20" rx="10" fill="#ffffff" opacity="0.85"/></svg>';
const TG_ICON_DATA = 'data:image/svg+xml;base64,' + Buffer.from(TG_ICON_SVG).toString('base64');

// ── PWA: web app manifest ──
const MANIFEST_JSON = JSON.stringify({
  name: 'SwiftPOS — TechGeek',
  short_name: 'SwiftPOS',
  description: 'TechGeek Automotive Paint & Electronic — Point of Sale',
  start_url: '/?src=pwa',
  scope: '/',
  display: 'standalone',
  display_override: ['standalone', 'fullscreen', 'minimal-ui'],
  orientation: 'any',
  background_color: '#0F6E56',
  theme_color: '#1D9E75',
  categories: ['business', 'productivity', 'shopping'],
  lang: 'en',
  dir: 'ltr',
  icons: [
    { src: TG_ICON_DATA, sizes: '192x192', type: 'image/svg+xml', purpose: 'any' },
    { src: TG_ICON_DATA, sizes: '512x512', type: 'image/svg+xml', purpose: 'any' },
    { src: TG_ICON_DATA, sizes: '512x512', type: 'image/svg+xml', purpose: 'maskable' }
  ],
  shortcuts: [
    { name: 'New Sale', short_name: 'Sell', url: '/?tab=catalog', description: 'Start a new sale' },
    { name: 'Repairs Drop-off', short_name: 'Repairs', url: '/?tab=dropoffs', description: 'New repair ticket' }
  ]
});

// ── PWA: service worker ──
// Strategy: cache the app shell (the HTML) so the app OPENS with no internet.
// Network-first for the page (fresh when online, cached when offline).
// API calls (/data/*) are never cached — the app's own localStorage handles
// offline data, and syncs to the server when back online.
const SW_JS = `
const CACHE='swiftpos-v2';
const SHELL=['/','/pos.html','/manifest.json'];
self.addEventListener('install',function(e){
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then(function(c){return c.addAll(SHELL).catch(function(){});}));
});
self.addEventListener('activate',function(e){
  e.waitUntil(
    caches.keys().then(function(keys){
      return Promise.all(keys.map(function(k){ if(k!==CACHE) return caches.delete(k); }));
    }).then(function(){ return self.clients.claim(); })
  );
});
self.addEventListener('fetch',function(e){
  var url=new URL(e.request.url);
  if(e.request.method!=='GET') return;                 // never cache POSTs (saves)
  if(url.pathname.indexOf('/data/')===0) return;        // never cache API/sync
  if(url.pathname.indexOf('/track')===0) return;        // never cache public tracking (status changes)
  if(url.pathname==='/ping'||url.pathname==='/debug') return;
  // App shell: network-first, fall back to cache when offline
  if(url.pathname==='/'||url.pathname==='/pos.html'||url.pathname==='/manifest.json'||url.pathname==='/sw.js'){
    e.respondWith(
      fetch(e.request).then(function(resp){
        var copy=resp.clone();
        caches.open(CACHE).then(function(c){ c.put(e.request,copy).catch(function(){}); });
        return resp;
      }).catch(function(){
        return caches.match(e.request).then(function(m){ return m || caches.match('/pos.html'); });
      })
    );
    return;
  }
  // Everything else: cache-first with network fallback
  e.respondWith(
    caches.match(e.request).then(function(m){
      return m || fetch(e.request).then(function(resp){
        var copy=resp.clone();
        caches.open(CACHE).then(function(c){ c.put(e.request,copy).catch(function(){}); });
        return resp;
      }).catch(function(){ return m; });
    })
  );
});
`;

// ── Public repair-tracking page (served at /track) ──
const TRACK_HTML = `<!DOCTYPE html><html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Track Your Repair</title>
<link rel="icon" href="/manifest.json">
<style>
*{margin:0;padding:0;box-sizing:border-box;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;}
body{background:linear-gradient(160deg,#0F6E56,#1D9E75);min-height:100vh;display:flex;align-items:flex-start;justify-content:center;padding:28px 16px;color:#1a1a1a;}
.wrap{width:100%;max-width:420px;}
.card{background:#fff;border-radius:20px;box-shadow:0 20px 50px rgba(0,0,0,.25);overflow:hidden;}
.hd{background:linear-gradient(135deg,#0F6E56,#22B083);color:#fff;padding:20px 22px;text-align:center;}
.hd .store{font-size:17px;font-weight:800;}
.hd .sub{font-size:12px;opacity:.85;margin-top:2px;}
.body{padding:22px;}
.row{display:flex;justify-content:space-between;padding:9px 0;border-bottom:1px solid #eee;font-size:14px;}
.row:last-child{border-bottom:none;}
.row .k{color:#777;}
.row .v{font-weight:700;text-align:right;}
.tid{font-family:monospace;}
.status-box{text-align:center;margin:8px 0 18px;}
.badge{display:inline-block;padding:9px 18px;border-radius:30px;font-size:15px;font-weight:800;}
.steps{display:flex;justify-content:space-between;margin:22px 4px 6px;position:relative;}
.steps::before{content:'';position:absolute;top:13px;left:8%;right:8%;height:3px;background:#e5e5e5;z-index:0;}
.stp{position:relative;z-index:1;text-align:center;flex:1;}
.dot{width:26px;height:26px;border-radius:50%;background:#e5e5e5;color:#999;display:flex;align-items:center;justify-content:center;margin:0 auto 5px;font-size:12px;font-weight:800;}
.stp.done .dot{background:#1D9E75;color:#fff;}
.stp.cur .dot{background:#0F6E56;color:#fff;box-shadow:0 0 0 4px rgba(29,158,117,.25);animation:pulse 1.6s infinite;}
@keyframes pulse{0%,100%{box-shadow:0 0 0 4px rgba(29,158,117,.25)}50%{box-shadow:0 0 0 7px rgba(29,158,117,.12)}}
.stp .lbl{font-size:9px;color:#888;font-weight:600;line-height:1.2;}
.stp.done .lbl,.stp.cur .lbl{color:#0F6E56;}
.msg{text-align:center;padding:40px 20px;color:#fff;}
.msg h2{font-size:20px;margin-bottom:8px;}
.ft{text-align:center;font-size:11px;color:#888;padding:14px;}
.ready-note{background:#E8F7F1;color:#0F6E56;border-radius:12px;padding:12px;text-align:center;font-weight:700;font-size:14px;margin-top:4px;}
.loading{text-align:center;color:#fff;padding:50px;font-size:15px;}
.callbtn{display:block;text-align:center;background:#1D9E75;color:#fff;text-decoration:none;padding:12px;border-radius:12px;font-weight:700;margin-top:14px;font-size:14px;}
</style></head>
<body><div class="wrap" id="root"><div class="loading">Loading your repair status…</div></div>
<script>
var STAGES=[
  {k:'received',label:'Received',emoji:'1'},
  {k:'diagnosing',label:'Checking',emoji:'2'},
  {k:'repairing',label:'Repairing',emoji:'3'},
  {k:'ready',label:'Ready',emoji:'4'},
  {k:'collected',label:'Collected',emoji:'5'}
];
var STATUS_LABEL={received:'📥 Received',diagnosing:'🔍 Being Checked',repairing:'🔧 Being Repaired',ready:'✅ Ready for Pickup',collected:'🎉 Collected',cancelled:'❌ Cancelled'};
var STATUS_COLOR={received:'#FFF3E0|#E65100',diagnosing:'#E3F2FD|#1565C0',repairing:'#F3E5F5|#6A1B9A',ready:'#E8F5E9|#2E7D32',collected:'#ECEFF1|#546E7A',cancelled:'#FCEBEB|#C62828'};
var ORDER_STAGES=[
  {k:'requested',label:'Requested',emoji:'1'},
  {k:'ordered',label:'Ordered',emoji:'2'},
  {k:'ready',label:'Ready',emoji:'3'},
  {k:'collected',label:'Collected',emoji:'4'}
];
var ORDER_LABEL={requested:'📝 Order Received',ordered:'📦 On the Way',ready:'✅ Ready for Pickup',collected:'🎉 Collected',cancelled:'❌ Cancelled'};
var ORDER_COLOR={requested:'#FFF3E0|#E65100',ordered:'#E3F2FD|#1565C0',ready:'#E8F5E9|#2E7D32',collected:'#ECEFF1|#546E7A',cancelled:'#FCEBEB|#C62828'};
function esc(s){return String(s==null?'':s).replace(/[&<>"]/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c];});}
function money(n){return '$'+Number(n||0).toFixed(2);}
function getId(){var m=location.search.match(/[?&]id=([^&]+)/);return m?decodeURIComponent(m[1]):'';}
function fmtDate(s){try{var d=new Date(s);return d.toLocaleDateString()+' '+d.toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'});}catch(e){return s;}}
var id=getId();
var __first=true;
function loadStatus(){
  if(!id){ document.getElementById('root').innerHTML='<div class="msg"><h2>No ticket number</h2><p>Please scan the QR code on your drop-off receipt.</p></div>'; return; }
  // cache-buster + no-store so the status is always fresh, never a cached copy
  fetch('/track/data?id='+encodeURIComponent(id)+'&_='+Date.now(),{cache:'no-store'}).then(function(r){return r.json();}).then(function(j){
    if(!j||!j.ok){ if(__first) document.getElementById('root').innerHTML='<div class="msg"><h2>Ticket not found</h2><p>Check the number on your receipt, or contact the shop.</p></div>'; return; }
    __first=false; render(j.ticket);
  }).catch(function(){ if(__first) document.getElementById('root').innerHTML='<div class="msg"><h2>Could not load</h2><p>Please try again in a moment.</p></div>'; });
}
loadStatus();
// auto-refresh every 20s and whenever the customer returns to the page
setInterval(loadStatus, 20000);
document.addEventListener('visibilitychange', function(){ if(document.visibilityState==='visible') loadStatus(); });
function render(t){
  var isOrder=(t.kind==='order');
  var STG=isOrder?ORDER_STAGES:STAGES;
  var LBL=isOrder?ORDER_LABEL:STATUS_LABEL;
  var CLR=isOrder?ORDER_COLOR:STATUS_COLOR;
  var st=t.status||(isOrder?'requested':'received');
  var curIdx=STG.map(function(s){return s.k;}).indexOf(st);
  if(st==='cancelled') curIdx=-1;
  var allDone=(st==='collected');  // final stage: every step is complete
  var steps=STG.map(function(s,i){
    var done=i<curIdx||allDone;
    var cur=(i===curIdx&&!allDone);
    var cls=done?'done':(cur?'cur':'');
    // show a tick for any completed step (including the current one once done)
    var inner=(done||(i===curIdx))?'✓':s.emoji;
    return '<div class="stp '+cls+'"><div class="dot">'+inner+'</div><div class="lbl">'+s.label+'</div></div>';
  }).join('');
  var col=(CLR[st]||'#eee|#333').split('|');
  var bal=Number(t.balance||0);
  var ready=(st==='ready');
  var phone=(t.storePhone||'').replace(/[^0-9+]/g,'');
  var html=''+
   '<div class="card">'+
    '<div class="hd"><div class="store">'+esc(t.storeName||'Order Status')+'</div><div class="sub">'+(isOrder?'Order Tracking':'Repair Tracking')+'</div></div>'+
    '<div class="body">'+
      '<div class="status-box"><span class="badge" style="background:'+col[0]+';color:'+col[1]+';">'+(LBL[st]||st)+'</span></div>'+
      (st!=='cancelled'?'<div class="steps">'+steps+'</div>':'')+
      (ready?'<div class="ready-note">Your '+(isOrder?'order':'item')+' is ready! Please visit us to collect it.</div>':'')+
      '<div style="margin-top:16px;">'+
        '<div class="row"><span class="k">Ticket #</span><span class="v tid">'+esc(t.id)+'</span></div>'+
        '<div class="row"><span class="k">'+(isOrder?'Item':'Device')+'</span><span class="v">'+esc(t.device)+'</span></div>'+
        '<div class="row"><span class="k">'+(isOrder?'Order date':'Dropped off')+'</span><span class="v">'+esc(fmtDate(t.date))+'</span></div>'+
        (t.estCost>0?'<div class="row"><span class="k">'+(isOrder?'Price':'Estimated cost')+'</span><span class="v">'+money(t.estCost)+'</span></div>':'')+
        (t.deposit>0?'<div class="row"><span class="k">Deposit paid</span><span class="v">'+money(t.deposit)+'</span></div>':'')+
        (bal>0?'<div class="row"><span class="k">Balance due</span><span class="v" style="color:#C62828;">'+money(bal)+'</span></div>':'')+
      '</div>'+
      (phone?'<a class="callbtn" href="tel:'+esc(phone)+'">📞 Call the shop</a>':'')+
    '</div>'+
    '<div class="ft">Last updated '+esc(fmtDate(t.updatedAt||t.date))+'</div>'+
   '</div>';
  document.getElementById('root').innerHTML=html;
}
</script></body></html>`;

// ── Supabase ──────────────────────────────────────────────

let sb = null, dbReady = false, dbError = null;

async function connectDB() {
  if (!SB_URL || !SB_KEY) { dbError = 'SUPABASE_URL or SUPABASE_KEY not set'; console.log('[DB]', dbError); return; }
  try {
    const { createClient } = require('@supabase/supabase-js');
    sb = createClient(SB_URL, SB_KEY, { auth: { persistSession: false } });
    const { error } = await sb.from('posdata').select('key').limit(1);
    if (error && !['42P01','PGRST116'].includes(error.code) && !error.message.includes('does not exist')) throw new Error(error.message);
    dbReady = true; dbError = null;
    console.log('[DB] Connected to Supabase');
  } catch(e) { dbError = e.message; dbReady = false; console.error('[DB] Failed:', e.message); }
}

// ── Data helpers ──────────────────────────────────────────
async function dbGetAll() {
  if (!sb || !dbReady) return {};
  try {
    const { data, error } = await sb.from('posdata').select('key,value');
    if (error) return {};
    const out = {};
    (data||[]).forEach(r => { out[r.key] = r.value; });
    // Auto-migrate old sp_* key names to new names
    const km = { sp_p:'products', sp_t:'transactions', sp_c:'customers', sp_b:'branding', sp_v:'vat', sp_si:'storeInfo', sp_cats:'categories', sp_q:'quotations', sp_m:'meta' };
    let migrated = false;
    Object.entries(km).forEach(([o,n]) => { if (out[o]!==undefined && out[n]===undefined) { out[n]=out[o]; migrated=true; } });
    if (migrated) {
      const rows = Object.entries(km).filter(([o]) => out[o]!==undefined).map(([o,n]) => ({ key:n, value:out[o], updated_at:new Date().toISOString() }));
      await sb.from('posdata').upsert(rows, { onConflict:'key' });
      console.log('[DB] Migrated', rows.length, 'old keys');
    }
    return out;
  } catch(e) { return {}; }
}

async function dbSetAll(obj) {
  if (!sb || !dbReady) return false;
  try {
    // ── Concurrency-safe merge for list collections ──
    // When multiple devices save at once, union records by id instead of
    // blindly overwriting, so concurrent additions are never lost.
    // Collections merged by union of ids (concurrency-safe).
    // 'products' and 'categories' use soft deletes (deleted:true tombstones)
    // so a delete on one device isn't undone by a stale copy from another.
    const mergeKeys = ['transactions','orders','layaways','walkins','customers','quotations','products','dropoffs'];
    const current = await dbGetAll();
    mergeKeys.forEach(k => {
      if (Array.isArray(obj[k]) && Array.isArray(current[k])) {
        const byId = {};
        // Start with existing server records
        current[k].forEach(r => { if (r && r.id!=null) byId[r.id]=r; });
        // Overlay incoming records — newest updatedAt wins for the same id
        obj[k].forEach(r => {
          if (!r || r.id==null) return;
          const ex = byId[r.id];
          if (!ex) { byId[r.id]=r; return; }
          const tIn = new Date(r.updatedAt||r.timestamp||r.createdAt||0).getTime();
          const tEx = new Date(ex.updatedAt||ex.timestamp||ex.createdAt||0).getTime();
          // If neither has a timestamp, prefer the incoming (client just edited it)
          byId[r.id] = (tIn >= tEx) ? r : ex;
        });
        let merged = Object.values(byId);
        // Drop tombstones older than 7 days so the list doesn't grow forever
        const cutoff = Date.now() - 7*24*60*60*1000;
        merged = merged.filter(r => {
          if (!r.deleted) return true;
          const t = new Date(r.updatedAt||0).getTime();
          return t > cutoff;   // keep recent tombstones, purge old ones
        });
        merged.sort((a,b) => {
          const ta = new Date(a.timestamp||a.createdAt||0).getTime();
          const tb = new Date(b.timestamp||b.createdAt||0).getTime();
          return tb - ta;
        });
        obj[k] = merged;
      }
    });
    const rows = Object.entries(obj).filter(([,v]) => v!=null).map(([key,value]) => ({ key, value, updated_at:new Date().toISOString() }));
    if (!rows.length) return true;
    const { error } = await sb.from('posdata').upsert(rows, { onConflict:'key' });
    if (error) { console.error('[DB] save error:', error.message); return false; }
    return true;
  } catch(e) { console.error('[DB] merge save error:', e.message); return false; }
}

async function dbGet(key) {
  if (!sb||!dbReady) return null;
  try { const {data}=await sb.from('posdata').select('value').eq('key',key).single(); return data?data.value:null; } catch(e) { return null; }
}
async function dbSet(key, value) {
  if (!sb||!dbReady) return false;
  try { const {error}=await sb.from('posdata').upsert({key,value,updated_at:new Date().toISOString()},{onConflict:'key'}); return !error; } catch(e) { return false; }
}
// Safe store identity for the public track page
async function safeStoreName(){
  try{ const s=await dbGet('storeInfo'); if(s&&s.name) return s.name;
       const b=await dbGet('branding'); if(b&&b.name) return b.name; }catch(e){}
  return 'Our Shop';
}
async function safeStorePhone(){
  try{ const s=await dbGet('storeInfo'); if(s&&s.phone) return s.phone; }catch(e){}
  return '';
}

// ── HTTP helpers ──────────────────────────────────────────
function cors(res) {
  // The app is same-origin with the API, so '*' isn't needed. Allowing the
  // token header but NOT credentials keeps other sites from acting as the user.
  res.setHeader('Access-Control-Allow-Origin',  '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization,X-POS-Token');
  // Security headers
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'no-referrer');
}
function sendJ(res, code, obj) { cors(res); res.writeHead(code,{'Content-Type':'application/json'}); res.end(JSON.stringify(obj)); }
function getBody(req) {
  const MAX = 12 * 1024 * 1024; // 12 MB cap — generous for the full dataset, blocks abuse
  return new Promise((res,rej) => {
    let b=''; let size=0; let aborted=false;
    req.on('data',c=>{
      if(aborted) return;
      size += c.length;
      if(size > MAX){ aborted=true; try{req.destroy();}catch(e){} return rej(new Error('payload too large')); }
      b+=c;
    });
    req.on('end',()=>{ if(aborted) return; try{res(b?JSON.parse(b):{});}catch(e){rej(e);} });
    req.on('error',rej);
  });
}

// Simple token auth that works inside an installed PWA (Basic Auth popups
// don't appear in iOS standalone mode). The app posts the password to /login,
// gets a token, and sends it as a header on data requests.
const crypto = require('crypto');
// Secret for signing tokens — derived from the password + a server secret.
// Set TOKEN_SECRET in env for best security; falls back to password-derived.
const TOKEN_SECRET = process.env.TOKEN_SECRET || crypto.createHash('sha256').update('swiftpos::'+PASSWORD).digest('hex');
const TOKEN_TTL_MS = 30*24*60*60*1000; // 30 days

function makeToken(){
  // payload = expiry timestamp; signature = HMAC so it can't be forged
  const exp = Date.now() + TOKEN_TTL_MS;
  const payload = String(exp);
  const sig = crypto.createHmac('sha256', TOKEN_SECRET).update(payload).digest('base64url');
  return Buffer.from(payload).toString('base64url') + '.' + sig;
}
function validToken(t){
  if(!t || typeof t!=='string' || t.length>400) return false;
  const parts = t.split('.');
  if(parts.length!==2) return false;
  try{
    const payload = Buffer.from(parts[0],'base64url').toString();
    const expected = crypto.createHmac('sha256', TOKEN_SECRET).update(payload).digest('base64url');
    // constant-time compare to avoid timing attacks
    const a = Buffer.from(parts[1]); const b = Buffer.from(expected);
    if(a.length!==b.length || !crypto.timingSafeEqual(a,b)) return false;
    const exp = parseInt(payload,10);
    return Number.isFinite(exp) && Date.now() < exp;   // reject expired
  }catch(e){ return false; }
}

// ── Brute-force protection on /login ──
const loginAttempts = {};  // ip -> {count, first}
function loginLimited(ip){
  const now = Date.now();
  const rec = loginAttempts[ip] || {count:0, first:now};
  // reset the window every 15 min
  if(now - rec.first > 15*60*1000){ rec.count=0; rec.first=now; }
  loginAttempts[ip] = rec;
  return rec.count >= 10;   // max 10 tries / 15 min
}
function loginFailed(ip){
  const rec = loginAttempts[ip] || {count:0, first:Date.now()};
  rec.count++; loginAttempts[ip]=rec;
}
// Occasionally clean old entries so the map doesn't grow forever
const _cleanup = setInterval(function(){
  const now=Date.now();
  for(const ip in loginAttempts){ if(now-loginAttempts[ip].first > 60*60*1000) delete loginAttempts[ip]; }
}, 30*60*1000);
if(_cleanup.unref) _cleanup.unref();
function checkAuth(req, res) {
  if (IS_LOCAL) return true; // no auth locally
  // Accept either our app token (header/query) or legacy Basic Auth
  const tok = req.headers['x-pos-token'] || (req.url.split('token=')[1]||'').split('&')[0];
  if (validToken(tok)) return true;
  const auth = req.headers['authorization'] || '';
  if (auth.startsWith('Basic ')) {
    const pass = Buffer.from(auth.slice(6),'base64').toString().split(':').slice(1).join(':');
    if (pass === PASSWORD) return true;
  }
  res.writeHead(401,{'Content-Type':'application/json'});
  res.end(JSON.stringify({ok:false,error:'auth'}));
  return false;
}

// ── Server ────────────────────────────────────────────────
async function start() {
  await connectDB();

  http.createServer(async (req, res) => {
    const url=req.url.split('?')[0], method=req.method.toUpperCase();
    if (method==='OPTIONS') { cors(res); res.writeHead(204); return res.end(); }
    if (url==='/favicon.ico') { res.writeHead(204); return res.end(); }

    // Public — no auth needed
    if (url==='/ping') return sendJ(res, 200, {ok:true, db:dbReady});

    // ── PWA: service worker (must be served from same origin, no auth) ──
    if (url==='/sw.js' && method==='GET') {
      cors(res);
      res.writeHead(200,{'Content-Type':'application/javascript; charset=utf-8','Cache-Control':'no-cache','Service-Worker-Allowed':'/'});
      return res.end(SW_JS);
    }
    if (url==='/manifest.json' && method==='GET') {
      cors(res);
      res.writeHead(200,{'Content-Type':'application/manifest+json; charset=utf-8'});
      return res.end(MANIFEST_JSON);
    }

    // ── PUBLIC repair tracking (no login) ──
    // The QR on the drop-off ticket points here. Shows ONLY safe fields for
    // one ticket looked up by its id, and nothing else in the database.
    if (url.split('?')[0]==='/track/data' && method==='GET') {
      cors(res);
      try{
        const q = require('url').parse(req.url, true).query;
        const id = String(q.id||'').trim().toUpperCase();
        if(!id){ return sendJ(res,400,{ok:false,error:'no id'}); }
        // Look up in repairs (dropoffs) first, then custom orders (walkins)
        let t = null, kind = 'repair';
        const drops = (await dbGet('dropoffs')) || [];
        t = drops.find(x => x && String(x.id).toUpperCase()===id);
        if(!t){
          const orders = (await dbGet('walkins')) || [];
          const o = orders.find(x => x && String(x.id).toUpperCase()===id);
          if(o){ t = o; kind = 'order'; }
        }
        if(!t){ return sendJ(res,404,{ok:false,error:'not found'}); }
        const price = Number(t.estCost||t.price||0);
        const deposit = Number(t.deposit||0);
        // Normalise status/item label depending on which kind it is
        let status, itemLabel, collected;
        if(kind==='order'){
          status = t.status || 'requested';
          collected = (status==='collected');
          itemLabel = t.description || t.device || '';
        } else {
          status = t.status || (t.collected ? 'collected' : 'received');
          collected = !!t.collected;
          itemLabel = t.device || '';
        }
        const payload = { ok:true, ticket:{
          id: t.id,
          kind: kind,
          device: itemLabel,
          status: status,
          collected: collected,
          date: t.date || t.createdAt || '',
          updatedAt: t.updatedAt||'',
          estCost: price,
          deposit: deposit,
          balance: Math.max(0, price - deposit),
          storeName: (await safeStoreName()),
          storePhone: (await safeStorePhone())
        }};
        cors(res);
        res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store, no-cache, must-revalidate, max-age=0','Pragma':'no-cache','Expires':'0'});
        return res.end(JSON.stringify(payload));
      }catch(e){ return sendJ(res,500,{ok:false,error:'server error'}); }
    }
    if (url.split('?')[0]==='/track' && method==='GET') {
      cors(res);
      res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-cache, must-revalidate'});
      return res.end(TRACK_HTML);
    }

    if (url==='/debug') {
      // Requires auth now — this used to leak Supabase URL & data counts publicly.
      if (!checkAuth(req,res)) return;
      cors(res); res.writeHead(200,{'Content-Type':'application/json'});
      const info = {server:'SwiftPOS',env:IS_LOCAL?'local':'cloud',node_version:process.version,db_connected:dbReady,db_error:dbError?'yes':'none',supabase_configured:!!(SB_URL&&SB_KEY),uptime_seconds:Math.floor(process.uptime()),time:new Date().toISOString()};
      if (dbReady) { try { const all=await dbGetAll(); info.db_products_count=Array.isArray(all.products)?all.products.length:0; info.db_transactions_count=Array.isArray(all.transactions)?all.transactions.length:0; } catch(e){} }
      return res.end(JSON.stringify(info,null,2));
    }

    // Login endpoint — returns a token if the password is correct
    if (url==='/login' && method==='POST') {
      try{
        const ip = (req.headers['x-forwarded-for']||'').split(',')[0].trim() || req.socket.remoteAddress || 'unknown';
        if(loginLimited(ip)){
          return sendJ(res,429,{ok:false,error:'Too many attempts. Wait 15 minutes.'});
        }
        const body=await getBody(req);
        const pass = (body && typeof body.password==='string') ? body.password : '';
        // constant-time password compare
        let ok = IS_LOCAL;
        if(!ok){
          const a=Buffer.from(pass), b=Buffer.from(PASSWORD);
          ok = a.length===b.length && crypto.timingSafeEqual(a,b);
        }
        if(ok){
          return sendJ(res,200,{ok:true,token:makeToken()});
        }
        loginFailed(ip);
        return sendJ(res,401,{ok:false,error:'wrong password'});
      }catch(e){ return sendJ(res,400,{ok:false,error:'bad request'}); }
    }

    // Serve POS app — NO auth here, so it loads (and caches for offline).
    // The app shows its own login screen; data endpoints stay protected.
    if (method==='GET' && (url==='/'||url==='/pos.html')) {
      if (!fs.existsSync(POS_HTML)) { res.writeHead(404); return res.end('pos.html not found'); }
      cors(res); res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});
      return res.end(fs.readFileSync(POS_HTML));
    }

    if (!checkAuth(req,res)) return;

    if (url==='/data/all' && method==='GET') {
      const data=await dbGetAll(); data._db=dbReady;
      return sendJ(res,200,data);
    }

    if (url==='/data/save' && method==='POST') {
      try {
        const d=await getBody(req);
        if (!dbReady) return sendJ(res,200,{ok:false,db:false,error:dbError||'DB not connected'});
        const ok=await dbSetAll(d);
        return sendJ(res,200,{ok,db:true});
      } catch(e) { return sendJ(res,400,{ok:false,error:e.message}); }
    }

    if (url==='/data/patch' && method==='POST') {
      // Fast partial save: only the collections included in the body are
      // merged & written. Much smaller payload than /data/save.
      try {
        const body=await getBody(req);
        const keys=Object.keys(body).filter(k=>k!=='savedAt');
        if(!keys.length) return sendJ(res,200,{ok:true});
        const partial={};
        keys.forEach(k=>{ partial[k]=body[k]; });
        // Stamp meta.savedAt so OTHER devices' sync loop sees this change.
        // Without this, patch saves are invisible to other devices.
        const stamp = (body.savedAt && typeof body.savedAt==='number') ? body.savedAt : Date.now();
        const incomingMeta = (partial.meta && typeof partial.meta==='object') ? partial.meta : {};
        partial.meta = Object.assign({}, incomingMeta, {savedAt: stamp});
        const ok=await dbSetAll(partial);   // dbSetAll already merges list collections by id
        return sendJ(res,200,{ok:ok!==false});
      } catch(e) { return sendJ(res,400,{ok:false,error:e.message}); }
    }

    if (url==='/data/transaction' && method==='POST') {
      try {
        const tx=await getBody(req);
        const all=(await dbGet('transactions'))||[];
        // Dedupe: don't add if this id already exists (concurrency-safe)
        if (!all.some(t => t && t.id===tx.id)) { all.unshift(tx); await dbSet('transactions',all); }
        return sendJ(res,200,{ok:true});
      } catch(e) { return sendJ(res,400,{ok:false,error:e.message}); }
    }

    if (url==='/backup/full' && method==='POST') {
      try { const d=await getBody(req); if(dbReady) await sb.from('posbackups').insert({data:d,created_at:new Date().toISOString()}); return sendJ(res,200,{ok:true,file:`backup-${Date.now()}.json`}); } catch(e){ return sendJ(res,200,{ok:true}); }
    }
    if (url==='/backup/list' && method==='GET') {
      try { if(dbReady){const{data}=await sb.from('posbackups').select('id,created_at').order('created_at',{ascending:false}).limit(20);return sendJ(res,200,{ok:true,backups:(data||[]).map(b=>({name:`backup-${b.created_at.slice(0,10)}.json`,size:0,modified:b.created_at}))});} return sendJ(res,200,{ok:true,backups:[]}); } catch(e){ return sendJ(res,200,{ok:true,backups:[]}); }
    }

    sendJ(res,404,{ok:false,error:`Unknown: ${method} ${url}`});

  }).listen(PORT, '0.0.0.0', () => {
    console.log(`\nSwiftPOS on port ${PORT} | DB:${dbReady?'Supabase ✓':'connecting...'} | No login system\n`);
    if (IS_LOCAL) require('child_process').exec(process.platform==='win32'?`start http://localhost:${PORT}`:`open http://localhost:${PORT}`,()=>{});
  });
}

start();
process.on('uncaughtException', e => { console.error('Error:', e.message); if(e.code!=='ECONNRESET') process.exit(1); });
