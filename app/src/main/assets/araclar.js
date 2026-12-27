'use strict';
/* C4 B7 Teşhis — Testler sekmesi (sağlık analizi, akü, performans, muayene hazırlığı, mod 06, araç bilgisi,
   kod sözlüğü), ayarlar, uyarı sistemi, HUD, parametre detayı, yolculuk bilgisayarı, kara kutu,
   yağ tüketimi, test geçmişi, yedekleme ve PDF rapor. app.js'den sonra yüklenir. */

/* ---------- Yardımcılar ---------- */
const sleep = ms => new Promise(r => setTimeout(r, ms));
const plain = v => (v == null ? '–' : typeof v === 'number' ? String(v).replace('.', ',') : String(v));
const nf = (x, d) => (x == null || !isFinite(x) ? '–' : Number(x).toFixed(d == null ? 1 : d).replace('.', ','));
const pad2 = n => String(n).padStart(2, '0');
const ymd = d => d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate()) + '-' + pad2(d.getHours()) + pad2(d.getMinutes());
const todayTr = () => new Date().toLocaleDateString('tr-TR');
const kmNum = s => parseInt(String(s == null ? '' : s).replace(/\D/g, ''), 10) || 0;
function durTxt(s) {
  s = Math.max(0, Math.round(s || 0));
  const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60;
  return h ? h + ' sa ' + m + ' dk' : m ? m + ' dk ' + x + ' sn' : x + ' sn';
}
const LVL = { ok: ['ok', 'İyi'], warn: ['warnp', 'Dikkat'], bad: ['bad', 'Sorun'], info: ['', 'Bilgi'] };
const lvlPill = l => { const x = LVL[l] || LVL.info; return '<span class="pill ' + x[0] + '">' + x[1] + '</span>'; };

async function readAtrv() {
  if (!S.elm) return null;
  const r = await S.elm.cmd('ATRV', 2000);
  const m = String(r || '').match(/(\d{1,2}[.,]\d{1,2})\s*V/i);
  return m ? parseFloat(m[1].replace(',', '.')) : null;
}
function fuelCfg() { const d = parseInt(SET.disp, 10); return { disp: d > 300 && d < 8000 ? d : 1199 }; }
function setKm(v, onlyHigher) {
  const n = kmNum(v);
  if (!n) return;
  if (onlyHigher && kmNum(S.km) >= n) return;
  S.km = String(v).trim(); save('psa_km', S.km);
}
function addTest(e) {
  S.tests.unshift(e);
  let ev = 0;
  S.tests = S.tests.filter(x => x.type !== 'olay' || ++ev <= 15).slice(0, 80);
  save('psa_tests', S.tests);
}
async function testRun(name, fn) {
  if (!ready()) return;
  await stopLiveWait();
  S.busy = true; S.t.running = name; render();
  try { await fn(); } catch (e) { addLog('!', name + ': ' + e.message); toast('Okunamadı: ' + e.message); }
  S.busy = false; S.t.running = null; render();
}
function jump(id) { const el = document.getElementById(id); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); }

/* ---------- Uyarı sistemi: bip, titreşim, Türkçe konuşma ---------- */
const ALM = { st: {}, last: {} };
let audioCtx = null;
function audioUnlock() {
  try {
    if (!audioCtx) { const C = window.AudioContext || window.webkitAudioContext; if (C) audioCtx = new C(); }
    if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
  } catch (e) { /* ses yok */ }
}
function webBeep() {
  try {
    audioUnlock();
    if (!audioCtx) return;
    const t = audioCtx.currentTime;
    [0, 0.24].forEach(dt => {
      const o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.type = 'square'; o.frequency.value = 1150;
      g.gain.setValueAtTime(0.0001, t + dt);
      g.gain.exponentialRampToValueAtTime(0.25, t + dt + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dt + 0.17);
      o.connect(g); g.connect(audioCtx.destination); o.start(t + dt); o.stop(t + dt + 0.2);
    });
  } catch (e) { /* ses yok */ }
}
function beep() { try { N.beep(); } catch (e) { webBeep(); } }
const UNIT_SPEAK = { '°C': 'derece', V: 'volt', bar: 'bar', 'dev/dk': 'devir', 'km/s': 'kilometre', kPa: 'kilopaskal', 'L/100km': 'litre', 'L/sa': 'litre' };
function spoken(d, v) {
  const nm = d.name.replace(/\s*\([^)]*\)\s*/g, ' ').trim();
  const val = plain(typeof v === 'number' ? Math.round(v * 10) / 10 : v);
  return d.unit === '%' ? nm + ' yüzde ' + val : nm + ' ' + val + ' ' + (UNIT_SPEAK[d.unit] || '');
}
function alarm(txt, speech, pattern) {
  if (SET.beep) beep();
  if (SET.vib) { try { N.vibrate(pattern || '350,150,350'); } catch (e) { /* */ } }
  if (SET.tts && speech) { try { N.speak(speech); } catch (e) { /* */ } }
  toast('⚠ ' + txt, 5000);
}
function alarmCheck(d, v, w) {
  const k = d.key, prev = !!ALM.st[k];
  ALM.st[k] = !!w;
  if (!w || prev || !S.live.on) return;
  const now = Date.now();
  if (ALM.last[k] && now - ALM.last[k] < 30000) return;
  ALM.last[k] = now;
  const txt = d.name + ': ' + plain(v) + (d.unit ? ' ' + d.unit : '');
  addLog('!', 'UYARI — ' + txt);
  alarm(txt, 'Dikkat. ' + spoken(d, v));
}
function testAlarm() {
  audioUnlock();
  beep();
  try { N.vibrate('350,150,350'); } catch (e) { /* */ }
  if (SET.tts) { try { N.speak('Dikkat. Soğutma suyu 106 derece'); } catch (e) { /* */ } }
  toast('⚠ Deneme uyarısı: Soğutma suyu 106 °C', 3000);
}

/* ---------- Grafikler ---------- */
function chartGeom(h, W, H, pad) {
  const a = (h || []).filter(v => typeof v === 'number' && isFinite(v));
  if (a.length < 2) return null;
  let lo = Math.min(...a), hi = Math.max(...a);
  if (hi === lo) { hi += 1; lo -= 1; }
  const n = a.length - 1;
  const pts = a.map((v, i) => (i * W / n).toFixed(1) + ',' + (H - pad - (v - lo) / (hi - lo) * (H - 2 * pad)).toFixed(1)).join(' ');
  return { pts, area: '0,' + H + ' ' + pts + ' ' + W + ',' + H, lo, hi };
}
const lbl = x => plain(Math.abs(x) >= 100 ? Math.round(x) : +x.toFixed(2));
function chartSvg(h, big, mark) {
  const W = 300, H = big ? 130 : 84, g = chartGeom(h, W, H, 6);
  const mx = mark != null && isFinite(mark) ? Math.round(Math.max(0, Math.min(1, mark)) * W) : null;
  return '<div class="chart-wrap"><svg class="chart' + (big ? ' big' : '') + '" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none">' +
    (mx != null ? '<line class="c-mark" x1="' + mx + '" y1="0" x2="' + mx + '" y2="' + H + '"/>' : '') +
    '<line class="c-grid" x1="0" y1="' + Math.round(H / 3) + '" x2="' + W + '" y2="' + Math.round(H / 3) + '"/>' +
    '<line class="c-grid" x1="0" y1="' + Math.round(2 * H / 3) + '" x2="' + W + '" y2="' + Math.round(2 * H / 3) + '"/>' +
    '<polygon class="c-area" points="' + (g ? g.area : '') + '"/><polyline class="c-line" points="' + (g ? g.pts : '') + '"/></svg>' +
    '<span class="c-hi">' + (g ? lbl(g.hi) : '') + '</span><span class="c-lo">' + (g ? lbl(g.lo) : '') + '</span></div>';
}
function chartUpdate(root, h, big) {
  if (!root) return;
  const svg = root.querySelector('svg.chart');
  if (!svg) return;
  const g = chartGeom(h, 300, big ? 130 : 84, 6);
  if (!g) return;
  svg.querySelector('.c-line').setAttribute('points', g.pts);
  svg.querySelector('.c-area').setAttribute('points', g.area);
  const hi = root.querySelector('.c-hi'), lo = root.querySelector('.c-lo');
  if (hi) hi.textContent = lbl(g.hi);
  if (lo) lo.textContent = lbl(g.lo);
}
function chartCardHtml(d) {
  const L = S.live, k = d.key, v = L.vals[k], mm = L.mm[k];
  const w = typeof v === 'number' && d.warn && d.warn(v);
  return '<div class="ccard' + (w ? ' warnv' : '') + '" id="' + SID(k) + '" data-pkey="' + esc(k) + '">' +
    '<div class="ghead"><div class="gn">' + esc(d.name) + '</div><div class="cval"><span class="val-num">' + fmtVal(v) + '</span> <span class="g-u">' + esc(d.unit) + '</span></div></div>' +
    chartSvg(L.hist[k], false) +
    '<div class="g-mm"><span class="val-min">min ' + (mm ? fmtVal(mm.min) : '–') + '</span><span class="val-max">maks ' + (mm ? fmtVal(mm.max) : '–') + '</span></div></div>';
}

/* ---------- Parametre detayı & uyarı eşiği ---------- */
function statsHtml(k) {
  const L = S.live, h = (L.hist[k] || []).filter(x => typeof x === 'number');
  const mm = L.mm[k];
  const avg = h.length ? h.reduce((a, b) => a + b, 0) / h.length : null;
  return '<span>min <b>' + (mm ? fmtVal(mm.min) : '–') + '</b></span><span>ort <b>' + (avg == null ? '–' : plain(+avg.toFixed(2))) + '</b></span><span>maks <b>' + (mm ? fmtVal(mm.max) : '–') + '</b></span>';
}
function openDetail(key) {
  const d = defOf(key);
  if (!d) return;
  const base = defOfBase(key) || d;
  const L = S.live, t = THR[key] || {};
  const src = d.calc ? 'Hesaplanan değer' : d.elm ? 'ELM327 adaptörü (ATRV)' : d.isPsa ? 'Üretici değeri ' + (d.hex || '') + ' · ' + d.ecu : d.tcu ? 'EAT6 OBD PID 0x' + d.pid : 'Motor OBD PID 0x' + d.pid;
  const defTxt = base.wlo != null || base.whi != null
    ? (base.wlo != null ? '≤ ' + plain(base.wlo) : '') + (base.wlo != null && base.whi != null ? ' veya ' : '') + (base.whi != null ? '≥ ' + plain(base.whi) : '')
    : base.warn ? 'var' : 'yok';
  S.detailKey = key;
  let html = '<div class="det-top"><div class="det-v"><span id="detVal">' + fmtVal(L.vals[key]) + '</span> <small>' + esc(d.unit) + '</small></div>' +
    '<div class="det-st" id="detStats">' + statsHtml(key) + '</div></div>' +
    '<div id="detChart">' + chartSvg(L.hist[key] || [], true) + '</div>' +
    '<div class="mute small" style="margin:6px 0 10px">' + esc(src) + (d.info ? ' — ' + esc(d.info) : '') + '. Grafik son ' + (L.hist[key] || []).length + ' okumayı gösterir.</div>';
  if (!d.txt) {
    html += '<div class="grp-t">Uyarı sınırı</div><div class="row">' +
      '<div class="sp"><label class="small mute">Alt sınır (≤)</label><input id="thLo" inputmode="decimal" style="width:100%;margin-top:3px" value="' + esc(t.lo != null ? t.lo : '') + '" placeholder="' + (base.wlo != null ? plain(base.wlo) : 'yok') + '"></div>' +
      '<div class="sp"><label class="small mute">Üst sınır (≥)</label><input id="thHi" inputmode="decimal" style="width:100%;margin-top:3px" value="' + esc(t.hi != null ? t.hi : '') + '" placeholder="' + (base.whi != null ? plain(base.whi) : 'yok') + '"></div></div>' +
      '<label class="chk-line"><input type="checkbox" id="thOff"' + (t.off ? ' checked' : '') + '> Bu değer için uyarı verme</label>' +
      '<div class="mute small">Varsayılan uyarı: ' + esc(defTxt) + '. Boş bırakılırsa varsayılan kullanılır.</div>';
  }
  modal(d.name, html, d.txt ? [{ t: 'Kapat', v: false, cls: 'pri' }] : [{ t: 'Varsayılan', v: 'def' }, { t: 'Kapat', v: false }, { t: 'Kaydet', v: 'save', cls: 'pri' }]).then(act => {
    S.detailKey = null;
    if (act === 'def') { delete THR[key]; save('psa_thr', THR); toast('Varsayılan uyarı sınırı'); render(); }
    else if (act === 'save') {
      const num = s => { const x = String(s || '').trim().replace(',', '.'); return x === '' || !isFinite(+x) ? '' : +x; };
      const lo = num($('#thLo').value), hi = num($('#thHi').value), off = $('#thOff').checked;
      if (lo === '' && hi === '' && !off) delete THR[key]; else THR[key] = { lo, hi, off };
      save('psa_thr', THR);
      ALM.st[key] = false;
      toast(off ? d.name + ': uyarı kapalı' : d.name + ': uyarı sınırı kaydedildi');
      render();
    }
  });
}
function detailUpdate(d) {
  const L = S.live, k = d.key;
  const v = $('#detVal'); if (v) v.textContent = plain(L.vals[k]);
  const s = $('#detStats'); if (s) s.innerHTML = statsHtml(k);
  chartUpdate($('#detChart'), L.hist[k], true);
}

/* ---------- HUD (büyük ekran / ön cama yansıtma) ---------- */
function hudKeys() {
  const L = liveInit();
  syncActiveSel();
  const num = L.sel.filter(k => { const d = defOf(k); return d && !d.txt && isShown(d); });
  const pref = ['obd:0D', 'obd:0C', 'obd:05', 'calc:l100'];
  let keys = pref.filter(k => num.includes(k)).concat(num.filter(k => !pref.includes(k))).slice(0, 4);
  if (!keys.length) keys = ['obd:0D', 'obd:0C', 'obd:05', 'obd:42'];
  return keys;
}
function openHud() {
  if (!S.conn) { toast('Önce adaptöre bağlan'); return; }
  closeHud(true);
  S.hudKeys = hudKeys();
  S.hud = true;
  const L = S.live;
  const cells = S.hudKeys.map(k => {
    const d = defOf(k) || { name: k, unit: '' };
    return '<div class="hud-cell" id="h' + SID(k) + '"><div class="hv">' + fmtVal(L.vals[k]) + '</div><div class="hn">' + esc(d.name) + ' <span>' + esc(d.unit) + '</span></div></div>';
  }).join('');
  const el = document.createElement('div');
  el.id = 'hud';
  el.className = 'hud' + (SET.hudMirror ? ' mirror' : '');
  el.innerHTML = '<div class="hud-grid n' + S.hudKeys.length + '">' + cells + '</div>' +
    '<div class="hud-bar"><button type="button" class="btn sm" onclick="hudMirror()">Ayna (ön cam)</button><button type="button" class="btn sm red" onclick="closeHud()">Kapat</button></div>';
  document.body.appendChild(el);
  N.keepScreenOn(true);
  if (!L.on) startLive();
}
function closeHud(silent) {
  const el = document.getElementById('hud');
  if (el) el.remove();
  if (S.hud && !silent && !S.live.on) N.keepScreenOn(false);
  S.hud = false;
}
function hudMirror() {
  SET.hudMirror = !SET.hudMirror; saveSet();
  const el = document.getElementById('hud');
  if (el) el.classList.toggle('mirror', SET.hudMirror);
}
function hudUpdate(d, v, w) {
  if (!S.hud) return;
  const c = document.getElementById('h' + SID(d.key));
  if (!c) return;
  c.querySelector('.hv').textContent = plain(v);
  c.classList.toggle('warnv', !!w);
}

/* ---------- Yolculuk bilgisayarı ---------- */
const linked = () => { if (S.conn && S.init && S.init.ok) return true; toast('Önce adaptöre bağlan'); return false; };
function tripStart() {
  if (!linked()) return;
  const L = liveInit();
  L.trip = P.newTrip();
  toast('Yolculuk başladı');
  if (!L.on) startLive(); else render();
}
function tripStop() {
  const L = S.live;
  if (!L.trip) return;
  const s = P.tripSummary(L.trip, SET.fuelPrice);
  if (s.dist >= 0.05 || s.time >= 30) {
    addTest(Object.assign({ type: 'yolculuk', date: L.trip.t0, end: Date.now(), demo: S.demo }, s));
    toast('Yolculuk kaydedildi: ' + nf(s.dist, 1) + ' km');
  } else toast('Yolculuk çok kısa, kaydedilmedi');
  L.trip = null;
  render();
}
const tripCell = (id, k, v) => '<div class="trip-c"><div class="mute small">' + k + '</div><b id="' + id + '">' + esc(v) + '</b></div>';
function tripVals(s) {
  return {
    trDist: nf(s.dist, 2) + ' km', trTime: durTxt(s.time), trAvg: nf(s.avgSpeed, 0) + ' km/s', trMax: s.vmax + ' km/s',
    trFuel: s.fuel == null ? '–' : nf(s.fuel, 2) + ' L', trL100: s.l100 == null ? '–' : nf(s.l100, 1) + ' L/100',
    trCost: s.cost == null ? '–' : nf(s.cost, 2) + ' TL'
  };
}
function tripCardHtml() {
  const L = S.live, T = L.trip;
  if (!T) {
    return '<div class="card mini-card"><div class="row nowrap"><div class="sp"><b>Yolculuk Bilgisayarı</b><div class="mute small">Mesafe, süre, ortalama hız, yakıt ve maliyet (canlı veriyle birlikte çalışır)</div></div>' +
      '<button type="button" class="btn sm soft" onclick="tripStart()">Başlat</button></div></div>';
  }
  const s = P.tripSummary(T, SET.fuelPrice), v = tripVals(s);
  return '<div class="card mini-card"><div class="row nowrap"><div class="sp"><b>Yolculuk Bilgisayarı</b> ' +
    (L.on ? '<span class="pill ok">kayıtta</span>' : '<span class="pill warnp">duraklatıldı</span>') + '</div>' +
    '<button type="button" class="btn sm red" onclick="tripStop()">Bitir</button></div>' +
    '<div class="trip-grid">' + tripCell('trDist', 'Mesafe', v.trDist) + tripCell('trTime', 'Süre', v.trTime) + tripCell('trAvg', 'Ort. hız', v.trAvg) +
    tripCell('trMax', 'En yüksek', v.trMax) + tripCell('trFuel', 'Yakıt', v.trFuel) + tripCell('trL100', 'Ortalama', v.trL100) +
    (SET.fuelPrice ? tripCell('trCost', 'Maliyet', v.trCost) : '') + '</div>' +
    (s.fuelSrc ? '<div class="mute small">Yakıt hesabı: ' + esc(s.fuelSrc) + ' (yaklaşık)</div>' : '') + '</div>';
}
function tripUi() {
  if (!S.live.trip || S.view !== 'canli') return;
  const v = tripVals(P.tripSummary(S.live.trip, SET.fuelPrice));
  Object.keys(v).forEach(id => { const e = document.getElementById(id); if (e) e.textContent = v[id]; });
}

/* ---------- Kara kutu: son 60 sn sürekli tutulur, olay anında kaydedilir ---------- */
const BB_KEYS = ['0C', '0D', '04', '11', '05', '5C', '0B', '06', '07', '0E', '42', '23', '0F', '10'].map(p => 'obd:' + p);
function bbToggle() {
  const L = liveInit();
  if (L.bb) { L.bb = null; toast('Kara kutu kapatıldı'); render(); return; }
  if (!linked()) return;
  L.bb = { on: true, buf: [], lastChk: 0, mil: null, count: null, pend: null, post: null, saved: 0 };
  toast('Kara kutu açık: son 60 sn sürekli tutuluyor', 3500);
  if (!L.on) startLive(); else render();
}
function bbInfo() {
  const B = S.live.bb;
  if (!B) return '';
  const sec = B.buf.length ? Math.round((Date.now() - B.buf[0].t) / 1000) : 0;
  return 'Tampon ' + Math.min(sec, 60) + ' sn · lamba ' + (B.mil == null ? '?' : B.mil ? 'YANIK' : 'kapalı') +
    (B.pend && B.pend.length ? ' · bekleyen: ' + B.pend.join(', ') : '') + ' · kaydedilen olay: ' + B.saved + (B.post ? ' · olay sonrası 10 sn kaydediliyor…' : '');
}
function bbCardHtml() {
  const B = S.live.bb;
  if (!B) {
    return '<div class="card mini-card"><div class="row nowrap"><div class="sp"><b>Kara Kutu (Olay Kaydı)</b><div class="mute small">Son 60 sn\'yi sürekli tutar. Arıza lambası yanınca, yeni kod gelince ya da sen işaretleyince o anı kaydeder — aralıklı arızaları yakalamak için.</div></div>' +
      '<button type="button" class="btn sm soft" onclick="bbToggle()">Aç</button></div></div>';
  }
  return '<div class="card mini-card bb-on"><div class="row nowrap"><div class="sp"><b>Kara Kutu</b> <span class="pill ' + (S.live.on ? 'bad' : 'warnp') + '">' + (S.live.on ? '● kayıtta' : 'duraklatıldı') + '</span>' +
    '<div class="mute small" id="bbInfo">' + esc(bbInfo()) + '</div></div><button type="button" class="btn sm" onclick="bbToggle()">Kapat</button></div>' +
    '<button type="button" class="btn red big" style="margin-top:8px" onclick="bbManual()">● Şimdi Oldu — Kaydet</button></div>';
}
async function bbStep() {
  const L = S.live, B = L.bb;
  if (!B) return;
  const now = Date.now();
  const keys = new Set(BB_KEYS.concat(L.sel));
  const row = { t: now, v: {} };
  keys.forEach(k => { const v = L.vals[k]; if (typeof v === 'number') row.v[k] = v; });
  B.buf.push(row);
  const keep = B.post ? 90000 : 62000;
  while (B.buf.length && now - B.buf[0].t > keep) B.buf.shift();
  if (B.post && now >= B.post.until) { bbSave(); return; }
  if (!B.post && now - B.lastChk >= 6000) {
    B.lastChk = now;
    let trig = null;
    const m = await P.readMilFast(S.elm);
    if (m) {
      if (B.mil === false && m.mil) trig = 'Arıza lambası yandı';
      else if (B.count != null && m.count > B.count) trig = 'Yeni kayıtlı arıza kodu';
      B.mil = m.mil; B.count = m.count;
    }
    const pend = await P.readPendingFast(S.elm);
    if (B.pend && pend.some(c => !B.pend.includes(c))) trig = trig || ('Yeni bekleyen kod: ' + pend.filter(c => !B.pend.includes(c)).join(', '));
    B.pend = pend;
    if (trig) bbTrigger(trig);
  }
  const e = $('#bbInfo');
  if (e) e.textContent = bbInfo();
}
function bbTrigger(trig) {
  const B = S.live.bb;
  if (!B || B.post) return;
  B.post = { trigger: trig, at: Date.now(), until: Date.now() + 10000, codes: (B.pend || []).slice() };
  addLog('!', 'Kara kutu: ' + trig);
  alarm('Olay yakalandı: ' + trig + ' (10 sn daha kaydediliyor)', 'Olay kaydediliyor. ' + trig, '200,100,200,100,200');
}
function bbManual() {
  if (!S.live.bb || !S.live.on) { toast('Önce kara kutuyu aç ve canlı veriyi başlat'); return; }
  bbTrigger('Elle işaretlendi');
}
function bbSave() {
  const B = S.live.bb;
  if (!B || !B.post) return;
  const post = B.post;
  B.post = null;
  const rows = B.buf.filter(r => r.t >= post.at - 60000);
  if (!rows.length) return;
  const keys = Array.from(new Set(rows.flatMap(r => Object.keys(r.v))));
  const t0 = rows[0].t;
  addTest({
    type: 'olay', date: post.at, trigger: post.trigger, codes: post.codes, demo: S.demo, keys,
    names: keys.map(k => { const d = defOf(k); return d ? d.name + (d.unit ? ' (' + d.unit + ')' : '') : k; }),
    trigAt: Math.round((post.at - t0) / 100) / 10,
    rows: rows.map(r => [Math.round((r.t - t0) / 100) / 10].concat(keys.map(k => (r.v[k] == null ? null : r.v[k]))))
  });
  B.saved++;
  toast('Olay kaydedildi (' + rows.length + ' satır) — Raporlar sekmesinde', 4000);
}

/* ---------- Testler sekmesi ---------- */
const HC_KEYS = ['0C', '05', '5C', '06', '07', '0B', '33', '0F', '46', '42', '23', '59', '14', '15', '24', '34', '11', '04', '0E', '44', '1F'].map(p => 'obd:' + p);

function vTestler() {
  let h = '<div class="card hero"><div class="card-head"><h2>Testler & Analiz</h2><span class="pill acc">Pin 6/14 · kablosuz</span></div>' +
    '<div class="mute small">Hepsi standart OBD hattı üzerinden çalışır, PSA ara kablosu gerekmez. Sadece okuma yapılır.</div>' +
    '<div class="chips" style="margin-top:10px">' +
    [['t_saglik', 'Sağlık'], ['t_termostat', 'Termostat'], ['t_aku', 'Akü'], ['t_perf', 'Performans'], ['t_hazir', 'Muayene'], ['t_m06', 'Tekleme'], ['t_info', 'Araç Bilgisi'], ['t_sozluk', 'Kod Sözlüğü']]
      .map(x => '<button type="button" class="chip" onclick="jump(\'' + x[0] + '\')">' + x[1] + '</button>').join('') + '</div></div>';
  return h + healthCardHtml() + warmupCardHtml() + batteryCardHtml() + perfCardHtml() + readyCardHtml() + m06CardHtml() + infoCardHtml() + dictCardHtml();
}

/* --- Termostat & ısınma eğrisi testi --- */
function warmupCardHtml() {
  const W = S.t.wu;
  let h = '<div class="card" id="t_termostat"><div class="card-head"><h2>Termostat & Isınma Eğrisi</h2><span class="pill acc">P0128 / P0597</span></div>' +
    '<div class="mute small">Gösterge panelinde hararet saati olmayan C4 B7 için soğutma suyu (PID 05) ve yağ sıcaklığını (PID 5C) izleyip ısınma hızını ve termostat açılma noktasını kontrol eder.</div>';
  if (W && W.running) {
    h += '<div class="perf-box" style="padding:10px"><div class="row" style="justify-content:space-around">' +
      '<div><div class="mute small">Su</div><div class="perf-spd" style="font-size:38px" id="wuEct">' + (W.ect == null ? '–' : W.ect) + '<small>°C</small></div></div>' +
      '<div><div class="mute small">Yağ</div><div class="perf-spd" style="font-size:38px;color:var(--sec)" id="wuEot">' + (W.eot == null ? '–' : W.eot) + '<small>°C</small></div></div></div>' +
      '<div class="perf-st" id="wuTxt">' + esc(W.msg || 'Ölçülüyor…') + '</div></div>' +
      '<div id="wuChart">' + chartSvg((W.trace || []).map(x => x[1]), false) + '</div>' +
      '<div class="row" style="margin-top:8px"><button type="button" class="btn pri sp" onclick="S.t.wu.finish=true">Bitir & Değerlendir</button>' +
      '<button type="button" class="btn red" onclick="S.t.wu.cancel=true">İptal</button></div>';
  } else {
    h += '<button type="button" class="btn soft big" style="margin-top:10px" onclick="wuStart()"' + (S.busy && !S.live.on ? ' disabled' : '') + '>Isınma Takibini Başlat</button>';
  }
  if (W && W.result) h += warmupResultHtml(W.result, true);
  return h + '</div>';
}
function warmupResultHtml(r, btns) {
  let h = '<div class="finding ' + r.lvl + '" style="margin-top:10px"><div class="f-t">' + lvlPill(r.lvl) + ' <b>' + esc(r.title) + '</b>' + (r.demo ? ' <span class="pill acc">DEMO</span>' : '') + '</div>' +
    '<div class="f-d">' + esc(r.text) + '</div>' +
    (r.startTemp != null ? '<div class="mute small" style="margin-top:5px">Başlangıç ' + nf(r.startTemp, 1) + ' °C · Son ' + nf(r.endTemp, 1) + ' °C · Maks ' + nf(r.maxTemp, 1) + ' °C · Süre ' + durTxt(r.durationSec) + '</div>' : '') + '</div>';
  if (r.trace && r.trace.length > 2) h += chartSvg(r.trace.map(x => x[1]), false);
  if (btns) h += '<div class="row" style="margin-top:8px"><button type="button" class="btn sm soft" onclick="N.shareText(testText(S.t.wu.result))">Paylaş</button><button type="button" class="btn sm" onclick="printWarmup(S.t.wu.result)">PDF / Yazdır</button></div>';
  return h;
}
function wuUi() {
  const W = S.t.wu;
  if (!W) return;
  const e1 = $('#wuEct'), e2 = $('#wuEot'), t = $('#wuTxt');
  if (e1) e1.innerHTML = (W.ect == null ? '–' : W.ect) + '<small>°C</small>';
  if (e2) e2.innerHTML = (W.eot == null ? '–' : W.eot) + '<small>°C</small>';
  if (t) t.textContent = W.msg || '';
  chartUpdate($('#wuChart'), (W.trace || []).map(x => x[1]), false);
}
async function wuStart() {
  if (!ready()) return;
  await stopLiveWait();
  const W = S.t.wu = { running: true, finish: false, cancel: false, trace: [], ect: null, eot: null, msg: 'Başlatılıyor…', result: null };
  S.busy = true; N.keepScreenOn(true); render();
  try {
    const L = liveInit();
    if (!L.sup) L.sup = await P.supportedPids(S.elm);
    if (!L.sup.has(0x05)) {
      S.t.wu = null; S.busy = false; N.keepScreenOn(false); render();
      toast('Araç soğutma suyu sıcaklığını (PID 05) desteklemiyor');
      return;
    }
    await P.selectEngineObd(S.elm);
    const rpmDef = defOf('obd:0C'), ectDef = defOf('obd:05'), eotDef = L.sup.has(0x5C) ? defOf('obd:5C') : null;
    const rpm0 = await P.readPid(S.elm, rpmDef);
    if (!(rpm0 > 400)) {
      S.t.wu = null; S.busy = false; N.keepScreenOn(false); render();
      modal('Motor çalışmıyor', 'Isınma eğrisi testi için motoru çalıştır (soğuk marştan itibaren ölçmek en doğru sonucu verir).');
      return;
    }
    if (S.demo && S.sim && S.sim.startWarmup) S.sim.startWarmup();
    const t0 = Date.now();
    let warmSince = null;
    const defs = [ectDef, rpmDef].concat(eotDef ? [eotDef] : []);
    while (!W.cancel && !W.finish && S.conn) {
      const vals = await P.readPidsFast(S.elm, defs, { multi: SET.multi, stop: () => W.cancel || W.finish });
      const el = (Date.now() - t0) / 1000;
      const ect = vals['obd:05'], eot = vals['obd:5C'], rpm = vals['obd:0C'];
      if (typeof ect === 'number') {
        W.ect = ect; W.eot = typeof eot === 'number' ? eot : null;
        W.trace.push([Math.round(el * 10) / 10, ect, W.eot, typeof rpm === 'number' ? rpm : null]);
        if (W.trace[0][1] <= 65 && ect >= 90) {
          if (warmSince == null) warmSince = el;
          else if (el - warmSince >= 35) break;
        } else warmSince = null;
      }
      W.msg = durTxt(el) + ' · ' + W.trace.length + ' ölçüm' + (typeof rpm === 'number' ? ' · ' + rpm + ' dev/dk' : '');
      wuUi();
      if (el >= 900) break;
      await sleep(1800);
    }
    if (S.demo && S.sim && S.sim.stopWarmup) S.sim.stopWarmup();
    if (!W.cancel && W.trace.length >= 3) {
      const res = Object.assign({ type: 'termostat', date: Date.now(), demo: S.demo, trace: W.trace.slice(0, 450) }, P.analyzeWarmup(W.trace));
      W.result = res;
      addTest(res);
      toast(res.title, 4000);
    } else if (!W.cancel) toast('Yeterli ölçüm alınamadı');
  } catch (e) {
    if (S.demo && S.sim && S.sim.stopWarmup) S.sim.stopWarmup();
    addLog('!', 'Termostat testi: ' + e.message);
    toast('Test hatası: ' + e.message);
  }
  W.running = false; S.busy = false; N.keepScreenOn(false); render();
}
function printWarmup(r) {
  printDoc('Termostat & Isınma Eğrisi Raporu', '<p>' + esc(new Date(r.date).toLocaleString('tr-TR')) + (r.demo ? ' · DEMO' : '') + '</p>' +
    '<table>' + tr2('Sonuç', '<b>' + esc(r.title) + '</b>') + tr2('Açıklama', esc(r.text)) +
    (r.startTemp != null ? tr2('Başlangıç / Son / Maks', esc(nf(r.startTemp, 1) + ' °C / ' + nf(r.endTemp, 1) + ' °C / ' + nf(r.maxTemp, 1) + ' °C')) : '') +
    (r.ratePerMin != null ? tr2('Isınma hızı', esc(nf(r.ratePerMin, 1) + ' °C/dk')) : '') +
    (r.openTemp != null ? tr2('Termostat dengelenme', esc('~' + nf(r.openTemp, 1) + ' °C')) : '') + '</table>');
}

/* --- Motor sağlık analizi --- */
function healthCardHtml() {
  const H = S.t.hc;
  let h = '<div class="card" id="t_saglik"><div class="card-head"><h2>Motor Sağlık Analizi</h2><span class="pill acc">~1,5 dk</span></div>' +
    '<div class="mute small">Motor rölantide 40 sn veri toplar, istersen 2500 devirde 25 sn daha ölçer. Yakıt düzeltmeleri, rölanti, şarj, oksijen sensörleri, katalizör, yakıt basıncı, tekleme sayaçları ve kodları birlikte değerlendirir. En doğru sonuç sıcak motorda (su 80 °C üstü) alınır.</div>';
  if (H && H.phase && H.phase !== 'done') {
    h += '<div class="prog"><div id="hcBar" style="width:' + Math.round((H.prog || 0) * 100) + '%"></div></div>' +
      '<div class="mute small" id="hcTxt">' + esc(H.msg || '') + '</div>' +
      '<button type="button" class="btn red" style="margin-top:8px" onclick="S.t.hc.cancel=true">Durdur</button>';
  } else h += '<button type="button" class="btn pri big" style="margin-top:10px" onclick="hcStart()"' + (S.busy && !S.live.on ? ' disabled' : '') + '>Analizi Başlat</button>';
  if (H && H.result) h += healthResultHtml(H.result, true);
  return h + '</div>';
}
function healthResultHtml(r, btns) {
  const c = r.counts || {};
  let h = '<div class="hc-sum">' + (r.demo ? '<span class="pill acc">DEMO</span>' : '') + '<span class="pill bad">' + (c.bad || 0) + ' sorun</span><span class="pill warnp">' + (c.warn || 0) + ' dikkat</span><span class="pill ok">' + (c.ok || 0) + ' iyi</span>' + (c.info ? '<span class="pill">' + c.info + ' bilgi</span>' : '') + '</div>';
  r.findings.forEach(f => { h += '<div class="finding ' + f.lvl + '"><div class="f-t">' + lvlPill(f.lvl) + ' <b>' + esc(f.title) + '</b></div><div class="f-d">' + esc(f.text) + '</div></div>'; });
  if (btns) h += '<div class="row" style="margin-top:8px"><button type="button" class="btn sm soft" onclick="N.shareText(healthText(S.t.hc.result))">Paylaş</button><button type="button" class="btn sm" onclick="printHealth(S.t.hc.result)">PDF / Yazdır</button></div>';
  return h;
}
function healthText(r) {
  const L = ['C4 B7 Motor Sağlık Analizi' + (r.demo ? ' (DEMO)' : ''), new Date(r.date).toLocaleString('tr-TR'),
    (r.counts.bad || 0) + ' sorun, ' + (r.counts.warn || 0) + ' dikkat, ' + (r.counts.ok || 0) + ' iyi', ''];
  r.findings.forEach(f => { L.push('[' + LVL[f.lvl][1].toUpperCase() + '] ' + f.title); L.push('  ' + f.text); });
  return L.join('\n');
}
function hcUi() {
  const H = S.t.hc, b = $('#hcBar'), t = $('#hcTxt');
  if (b && t) { b.style.width = Math.round((H.prog || 0) * 100) + '%'; t.textContent = H.msg || ''; }
  else if (S.view === 'testler') render();
}
async function hcCollect(H, store, defs, dur, band, kind) {
  const isRev = kind === 'rev';
  const t0 = Date.now();
  let last = t0, acc = 0, lastRv = 0;
  const needRv = !defs.some(d => d.pid === '42');
  for (;;) {
    if (H.cancel || !S.conn) return false;
    const vals = await P.readPidsFast(S.elm, defs, { multi: SET.multi, stop: () => H.cancel });
    const now = Date.now(), dt = (now - last) / 1000;
    last = now;
    const rpm = vals['obd:0C'];
    const inBand = !band || (typeof rpm === 'number' && rpm >= band[0] && rpm <= band[1]);
    if (inBand) {
      Object.keys(vals).forEach(k => { if (typeof vals[k] === 'number') (store[k] = store[k] || []).push(vals[k]); });
      acc += dt;
    }
    if (needRv && now - lastRv > 3000) { lastRv = now; const v = await readAtrv(); if (v != null) H.atrv.push(v); }
    const el = (now - t0) / 1000;
    H.prog = Math.min(1, acc / dur);
    const r = typeof rpm === 'number' ? rpm + ' dev/dk' : '–';
    H.msg = (inBand ? (isRev ? 'Ölçülüyor' : 'Rölanti verisi toplanıyor') : (isRev ? 'Devri 2100–2900 arasına getir' : 'Motoru rölantide bırak, gaza basma')) +
      ' · ' + r + ' · ' + Math.round(acc) + '/' + dur + ' sn';
    hcUi();
    if (acc >= dur) return true;
    if (el > (isRev ? 120 : 150)) return 'timeout';
  }
}
async function hcStart() {
  if (!ready()) return;
  await stopLiveWait();
  const H = S.t.hc = { phase: 'check', prog: 0, msg: 'Motor kontrol ediliyor…', idle: {}, rev: null, atrv: [], cancel: false, result: null };
  S.busy = true; N.keepScreenOn(true); render();
  if (S.demo && S.sim) { S.sim.engine = 'run'; S.sim.hold = 'idle'; }
  try {
    const L = liveInit();
    if (!L.sup) L.sup = await P.supportedPids(S.elm);
    const defs = HC_KEYS.filter(k => L.sup.has(parseInt(k.slice(4), 16))).map(defOf).filter(Boolean);
    await P.selectEngineObd(S.elm);
    const rpm = await P.readPid(S.elm, defOf('obd:0C'));
    if (!(rpm > 400)) {
      S.t.hc = null; S.busy = false; N.keepScreenOn(false); render();
      modal('Motor çalışmıyor', 'Analiz için motoru çalıştır ve rölantide beklet (vites P veya N).' + (rpm == null ? '<div class="warn">Devir okunamadı; bağlantıyı kontrol et.</div>' : ''));
      return;
    }
    H.phase = 'idle'; render();
    const r1 = await hcCollect(H, H.idle, defs, 40, [400, 1500], 'idle');
    if (r1 === false) throw new Error('iptal');
    if (r1 === 'timeout' && !((H.idle['obd:0C'] || []).length >= 10)) throw new Error('motor rölantide tutulamadı');
    const go2 = await modal('2500 devir ölçümü (isteğe bağlı)',
      'Vites <b>P veya N</b> konumunda, gaz pedalıyla devri yaklaşık <b>2500</b>\'de tut. Devir 2100–2900 arasındayken 25 sn ölçülür. Bu adım karışım ve katalizör değerlendirmesini iyileştirir.',
      [{ t: 'Atla', v: false }, { t: 'Başla', v: true, cls: 'pri' }]);
    if (H.cancel) throw new Error('iptal');
    if (go2) {
      H.rev = {}; H.phase = 'rev'; H.prog = 0; render();
      if (S.demo && S.sim) S.sim.hold = 'rev';
      const r2 = await hcCollect(H, H.rev, defs, 25, [2100, 2900], 'rev');
      if (S.demo && S.sim) S.sim.hold = 'idle';
      if (r2 === false) throw new Error('iptal');
      if (r2 === 'timeout') toast('Devir yeterince aralıkta kalmadı; 2500 ölçümü kısmi', 3500);
    }
    H.phase = 'final'; H.prog = 1; H.msg = 'Kodlar, monitörler ve tekleme sayaçları okunuyor…'; hcUi();
    let readiness = null, codes = null, misfire = null;
    try { readiness = await P.readReadiness(S.elm, L.sup); } catch (e) { /* desteklenmiyor */ }
    try { misfire = await P.readMode06(S.elm, { onlyMisfire: true }); } catch (e) { /* desteklenmiyor */ }
    try { codes = await P.readObdCodes(S.elm); } catch (e) { /* */ }
    const res = P.analyzeHealth({ idle: H.idle, rev: H.rev, readiness, codes, misfire, atrv: H.atrv });
    res.date = Date.now(); res.demo = S.demo;
    H.result = res; H.phase = 'done';
    addTest(Object.assign({ type: 'saglik' }, res));
    toast('Analiz bitti: ' + res.counts.bad + ' sorun, ' + res.counts.warn + ' dikkat', 4000);
  } catch (e) {
    if (e.message !== 'iptal') { addLog('!', 'Sağlık analizi: ' + e.message); toast('Analiz yarıda kaldı: ' + e.message); }
    if (S.t.hc) S.t.hc.phase = null;
  }
  if (S.sim) S.sim.hold = null;
  S.busy = false; N.keepScreenOn(false); render();
}

/* --- Akü & şarj testi --- */
function batStep(n, title, sub, r, fn, val) {
  const B = S.t.bat, v = r && (r.verdict || r);
  return '<div class="step"><div class="step-n">' + n + '</div><div class="sp"><div><b>' + title + '</b> ' + (v ? lvlPill(v.lvl) : '') + '</div>' +
    '<div class="mute small">' + sub + '</div>' +
    (v ? '<div class="small" style="margin-top:4px"><b>' + esc(val) + '</b> — ' + esc(v.title) + '. ' + esc(v.text) + '</div>' : '') +
    (B.running === n ? '<div class="mono small batlive" id="batLive">ölçülüyor…</div>' : '') +
    '</div><button type="button" class="btn sm ' + (r ? '' : 'soft') + '" onclick="' + fn + '"' + (B.running ? ' disabled' : '') + '>' + (r ? 'Tekrar' : 'Ölç') + '</button></div>';
}
function batteryCardHtml() {
  const B = S.t.bat = S.t.bat || {};
  let h = '<div class="card" id="t_aku"><div class="card-head"><h2>Akü & Şarj Testi</h2><span class="pill acc">ATRV</span></div>' +
    '<div class="mute small">Adaptör, OBD soketinden akü voltajını ölçer. Sırayla yap: önce motor kapalıyken, sonra marşta, sonra motor çalışırken.</div>';
  h += batStep(1, 'Durgun voltaj', 'Motor kapalı, kontak açık.', B.rest, 'batRest()', B.rest ? nf(B.rest.v, 2) + ' V · ~%' + B.rest.soc : '');
  h += batStep(2, 'Marş testi', 'Kontak açık, motor kapalıyken başlat; "Şimdi marşa bas" yazısında motoru çalıştır (12 sn ölçer).', B.crank, 'batCrank()',
    B.crank ? (B.crank.min != null ? 'en düşük ' + nf(B.crank.min, 2) + ' V' : 'düşüş yok') : '');
  if (B.crank && B.crank.trace && B.crank.trace.length > 2) h += chartSvg(B.crank.trace.map(x => x[1]), false);
  h += batStep(3, 'Şarj (rölanti)', 'Motor çalışıyor, tüketiciler kapalı.', B.charge, 'batCharge()', B.charge ? nf(B.charge.v, 2) + ' V' : '');
  h += batStep(4, 'Yük altında şarj', 'Motor çalışırken far, arka cam ısıtıcı ve fanı aç.', B.load, 'batLoad()', B.load ? nf(B.load.v, 2) + ' V' : '');
  if (B.rest || B.crank || B.charge || B.load) h += '<div class="row" style="margin-top:8px"><button type="button" class="btn sm soft" onclick="batSave()">Sonuçları Kaydet</button><button type="button" class="btn sm" onclick="S.t.bat={};render()">Temizle</button></div>';
  return h + '</div>';
}
async function batMeasure(samples, gap) {
  const vals = [];
  for (let i = 0; i < samples && S.conn; i++) {
    const v = await readAtrv();
    if (v != null) { vals.push(v); const e = $('#batLive'); if (e) e.textContent = nf(v, 2) + ' V'; }
    await sleep(gap);
  }
  return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
}
async function batRun(n, fn) {
  if (!ready()) return;
  await stopLiveWait();
  const B = S.t.bat = S.t.bat || {};
  B.running = n; S.busy = true; render();
  try { await fn(B); } catch (e) { toast('Ölçüm hatası: ' + e.message); }
  B.running = null; S.busy = false; render();
}
function batRest() {
  batRun(1, async B => {
    if (S.demo && S.sim) S.sim.engineOff();
    const v = await batMeasure(6, 250);
    if (S.demo && S.sim) S.sim.engine = 'run'; // demo: diğer ekranlar için motoru tekrar çalıştır
    if (v == null) { toast('Voltaj okunamadı'); return; }
    B.rest = Object.assign({ v: +v.toFixed(2) }, P.restVerdict(v));
  });
}
function batCrank() {
  batRun(2, async B => {
    if (S.demo && S.sim) { S.sim.engineOff(); setTimeout(() => { if (S.sim) S.sim.crank(); }, 2500); }
    const trace = [], t0 = Date.now();
    toast('Şimdi marşa bas!', 3500);
    try { N.vibrate('150'); } catch (e) { /* */ }
    while (Date.now() - t0 < 12000 && S.conn) {
      const v = await readAtrv();
      if (v == null) continue;
      trace.push([+((Date.now() - t0) / 1000).toFixed(2), v]);
      const e = $('#batLive');
      if (e) e.textContent = 'Şimdi marşa bas · ' + nf(v, 2) + ' V · en düşük ' + nf(Math.min(...trace.map(x => x[1])), 2) + ' V';
    }
    const a = P.crankAnalyze(trace);
    B.crank = Object.assign({ trace }, a, { verdict: P.crankVerdict(a.min) });
  });
}
function batCharge() {
  batRun(3, async B => {
    const v = await batMeasure(8, 300);
    if (v != null) B.charge = Object.assign({ v: +v.toFixed(2) }, P.chargeVerdict(v));
  });
}
function batLoad() {
  batRun(4, async B => {
    const v = await batMeasure(8, 300);
    if (v == null) return;
    const c = P.chargeVerdict(v);
    B.load = Object.assign({ v: +v.toFixed(2) }, c.lvl === 'warn'
      ? { lvl: 'warn', title: 'Yük altında şarj zayıf', text: 'Tüketiciler açıkken 13,2 V altında: alternatör, kayış ve şase bağlantıları kontrol edilmeli.' } : c);
  });
}
function batSave() {
  const B = S.t.bat;
  const pick = r => (r ? { v: r.v, soc: r.soc, lvl: r.lvl, title: r.title } : null);
  addTest({
    type: 'aku', date: Date.now(), demo: S.demo, rest: pick(B.rest), charge: pick(B.charge), load: pick(B.load),
    crank: B.crank ? { min: B.crank.min, base: B.crank.base, dip: B.crank.dip, lvl: B.crank.verdict.lvl, title: B.crank.verdict.title } : null
  });
  toast('Akü testi kaydedildi');
}

/* --- Performans ölçümü --- */
function perfBest() {
  const b = {};
  S.tests.forEach(t => { if (t.type === 'perf' && (!b[t.test] || t.time < b[t.test].time)) b[t.test] = t; });
  return b;
}
function perfStateTxt() {
  const R = S.t.perf, run = R && R.run;
  if (!run) return '';
  const T = run.t;
  if (run.state === 'arm') return run.decel ? 'Hızı ' + (T.from + 2) + ' km/s üstüne çıkar' : T.from === 0 ? 'Aracı tamamen durdur' : 'Hızı ' + (T.from - 3) + ' km/s altına düşür';
  if (run.state === 'ready') return run.decel ? 'Hazır — frene bas' : 'Hazır — gaza bas!';
  if (run.state === 'run') return 'Ölçülüyor…' + (T.dist ? ' ' + Math.round(run.d) + ' m' : '');
  return '';
}
function perfTimeTxt() {
  const R = S.t.perf, e = R && R.run ? R.run.elapsed(R.t || 0) : null;
  return (e == null ? '0,00' : nf(e, 2)) + ' sn';
}
function perfCardHtml() {
  const R = S.t.perf = S.t.perf || { sel: '0-100' };
  const best = perfBest();
  let h = '<div class="card" id="t_perf"><div class="card-head"><h2>Performans Ölçümü</h2><span class="pill acc">0–100 · ara hızlanma · fren</span></div>' +
    '<div class="warn">Sadece trafiğe kapalı, güvenli bir alanda ve kurallara uygun ölç. Telefonu sabitle; sürerken ekranla uğraşma, sonuç sesli bildirilir.</div>' +
    '<div class="chips" style="margin:8px 0">' + P.PERF_TESTS.map(t => '<button type="button" class="chip' + (R.sel === t.id ? ' on' : '') + '" onclick="perfSel(\'' + t.id + '\')">' +
      esc(t.name) + (best[t.id] ? ' · ' + nf(best[t.id].time, 2) + ' sn' : '') + '</button>').join('') + '</div>';
  if (R.active) {
    h += '<div class="perf-box"><div class="perf-spd"><span id="pfSpd">' + (R.speed == null ? '–' : R.speed) + '</span><small>km/s</small></div>' +
      '<div class="perf-time" id="pfTime">' + perfTimeTxt() + '</div><div class="perf-st" id="pfSt">' + esc(perfStateTxt()) + '</div></div>' +
      '<button type="button" class="btn red big" onclick="S.t.perf.active=false">Durdur</button>';
  } else h += '<button type="button" class="btn pri big" onclick="perfStart()">Ölçüme Hazırlan</button>';
  if (R.last) {
    const x = R.last;
    h += '<div class="okbox" style="margin-top:8px"><b>' + esc(x.name) + ': ' + nf(x.time, 2) + ' sn</b>' + (x.dist ? ' · ' + x.dist + ' m' : '') + (x.test === '402m' ? ' · çıkış ' + x.speed + ' km/s' : '') +
      (best[x.test] && best[x.test].time < x.time ? ' · en iyi ' + nf(best[x.test].time, 2) + ' sn' : ' · en iyi derece') + '</div>' + (x.trace ? chartSvg(x.trace.map(p => p[1]), false) : '');
  }
  return h + '</div>';
}
function perfSel(id) { if (S.t.perf.active) return; S.t.perf.sel = id; render(); }
function perfUi() {
  const R = S.t.perf;
  const a = $('#pfSpd'), b = $('#pfTime'), c = $('#pfSt');
  if (a) a.textContent = R.speed == null ? '–' : R.speed;
  if (b) b.textContent = perfTimeTxt();
  if (c) c.textContent = perfStateTxt();
}
async function perfStart() {
  if (!ready()) return;
  await stopLiveWait();
  const R = S.t.perf;
  const test = P.PERF_TESTS.find(x => x.id === R.sel) || P.PERF_TESTS[0];
  const run = R.run = new P.PerfRun(test);
  R.active = true; R.speed = null; R.t = 0;
  S.busy = true; N.keepScreenOn(true); audioUnlock(); render();
  let lastState = 'arm', fails = 0;
  try {
    await P.selectEngineObd(S.elm);
    const def = defOf('obd:0D');
    const t0 = Date.now();
    while (R.active && S.conn) {
      const v = await P.readPid(S.elm, def);
      if (v == null) { if (++fails >= 15) { toast('Hız okunamıyor'); break; } continue; }
      fails = 0;
      R.t = (Date.now() - t0) / 1000; R.speed = v;
      const st = run.push(R.t, v);
      if (st !== lastState) {
        lastState = st;
        if (st === 'ready') { beep(); if (SET.tts) N.speak(run.decel ? 'Hazır. Frene bas.' : 'Hazır. Gaza bas.'); }
      }
      perfUi();
      if (st === 'done') {
        const res = Object.assign({ type: 'perf', date: Date.now(), demo: S.demo, trace: run.trace.slice(0, 400) }, run.result);
        R.last = res;
        addTest(res);
        beep();
        try { N.speak(res.name.replace('–', ' ') + ' ' + plain(res.time) + ' saniye'); } catch (e) { /* */ }
        break;
      }
      if (st === 'abort') { toast('Ölçüm iptal: ' + run.msg, 4000); break; }
    }
  } catch (e) { addLog('!', 'Performans: ' + e.message); }
  R.active = false; S.busy = false; N.keepScreenOn(false); render();
}

/* --- Muayene hazırlığı (PID 01 / 41) --- */
function readinessHtml(r) {
  const rows = r.monitors.filter(m => m.sup);
  let h = '<div class="row" style="margin:8px 0">' +
    (r.mil != null ? '<span class="pill ' + (r.mil ? 'bad' : 'ok') + '">Arıza lambası ' + (r.mil ? 'YANIYOR' : 'kapalı') + '</span><span class="pill">' + r.count + ' OBD kodu</span>' : '') +
    '<span class="pill ' + (r.incomplete ? 'warnp' : 'ok') + '">' + (r.supported - r.incomplete) + '/' + r.supported + ' monitör tamam</span></div>';
  h += '<div class="mon-grid">' + rows.map(m => {
    const c = r.cycle ? r.cycle.monitors.find(x => x.id === m.id) : null;
    return '<div class="mon ' + (m.done ? 'ok' : 'inc') + '"><span class="mon-dot"></span><span class="sp">' + esc(m.name) +
      (c && c.sup ? '<span class="mute small"> · bu sürüş: ' + (c.done ? 'tamam' : 'bekliyor') + '</span>' : '') + '</span><b>' + (m.done ? 'Tamam' : 'Tamamlanmadı') + '</b></div>';
  }).join('') + '</div>';
  const C = r.counters || {}, kv = [];
  if (C.distClr != null) kv.push(['Kod silindikten sonra yol', C.distClr + ' km']);
  if (C.warmups != null) kv.push(['Kod silindikten sonra ısınma', C.warmups + ' kez']);
  if (C.timeClr != null) kv.push(['Kod silindikten sonra süre', durTxt(C.timeClr * 60)]);
  if (C.distMil != null) kv.push(['Lamba yanıkken yol', C.distMil + ' km']);
  if (C.timeMil != null) kv.push(['Lamba yanıkken süre', durTxt(C.timeMil * 60)]);
  if (kv.length) h += '<div class="kv" style="margin-top:10px">' + kv.map(x => '<b>' + x[0] + '</b><span>' + esc(x[1]) + '</span>').join('') + '</div>';
  return h;
}
function readyCardHtml() {
  const r = S.t.ready;
  let h = '<div class="card" id="t_hazir"><div class="card-head"><h2>Muayene Hazırlık Durumu</h2><button type="button" class="btn sm soft" onclick="rdRead()">Oku</button></div>' +
    '<div class="mute small">Emisyon monitörlerinin tamamlanıp tamamlanmadığını gösterir. Kod silindikten sonra monitörler birkaç normal sürüşte tamamlanır; emisyon ölçümünden hemen önce kod silme.</div>';
  if (r) h += r.ok ? readinessHtml(r) : '<div class="warn">Araç hazırlık bilgisine cevap vermedi.</div>';
  return h + '</div>';
}
function rdRead() { return testRun('ready', async () => { S.t.ready = await P.readReadiness(S.elm, S.live.sup); }); }

/* --- Mod 06 --- */
function misfireHtml(m) {
  const mf = m.misfire;
  if (!mf || !mf.cylinders.length) return '<div class="mute small" style="margin-top:8px">Silindir bazında tekleme sayacı desteklenmiyor.</div>';
  return '<div class="grp-t">Tekleme sayaçları</div><div class="mf-grid">' + mf.cylinders.map(c =>
    '<div class="mf' + ((c.cur || 0) > 0 ? ' bad' : (c.avg10 || 0) > 0 ? ' warn' : '') + '"><div class="mf-n">Silindir ' + c.cyl + '</div><div class="mf-v">' + (c.cur == null ? '–' : c.cur) + '</div>' +
    '<div class="mute small">bu sürüş<br>son 10 ort: ' + (c.avg10 == null ? '–' : c.avg10) + '</div></div>').join('') + '</div>';
}
function m06ListHtml(m) {
  const groups = {};
  m.tests.forEach(t => { if (t.mid >= 0xA1 && t.mid <= 0xAD) return; (groups[t.midName] = groups[t.midName] || []).push(t); });
  const names = Object.keys(groups);
  if (!names.length) return '';
  const nf2 = m.tests.filter(t => !t.pass && !(t.mid >= 0xA1 && t.mid <= 0xAD)).length;
  return '<details style="margin-top:8px"' + (nf2 ? ' open' : '') + '><summary>' + names.length + ' monitör, ' + names.reduce((a, n) => a + groups[n].length, 0) + ' test' +
    (nf2 ? ' · ' + nf2 + ' sınır dışı' : ' · hepsi sınır içinde') + '</summary>' +
    names.map(n => '<div class="grp-t">' + esc(n) + '</div>' + groups[n].map(t => '<div class="m6' + (t.pass ? '' : ' bad') + '"><span class="sp">' + esc(t.tidName) + '</span>' +
      '<span class="mono">' + plain(t.value) + (t.unit ? ' ' + esc(t.unit) : '') + '</span><span class="mute small mono">' + plain(t.min) + '…' + plain(t.max) + '</span>' +
      (t.pass ? '<span class="pill ok">✓</span>' : '<span class="pill bad">✗</span>') + '</div>').join('')).join('') + '</details>';
}
function m06CardHtml() {
  const m = S.t.m06;
  let h = '<div class="card" id="t_m06"><div class="card-head"><h2>Tekleme & Monitör Testleri (Mod 06)</h2><button type="button" class="btn sm soft" onclick="m06Read()">Oku</button></div>' +
    '<div class="mute small">Motor beyninin kendi yaptığı testlerin sonuçları: silindir bazında tekleme sayaçları, oksijen sensörü ve katalizör testleri. Arıza lambası yanmadan önceki erken işaretleri gösterir.</div>';
  if (m) h += m.ok ? misfireHtml(m) + m06ListHtml(m) : '<div class="warn">Araç mod 06 test sonuçlarını desteklemiyor veya cevap vermedi.</div>';
  return h + '</div>';
}
function m06Read() { return testRun('m06', async () => { S.t.m06 = await P.readMode06(S.elm, {}); }); }

/* --- Araç bilgisi (mod 09) --- */
function infoCardHtml() {
  const v = S.t.info;
  let h = '<div class="card" id="t_info"><div class="card-head"><h2>Araç & Beyin Bilgisi (Mod 09)</h2><button type="button" class="btn sm soft" onclick="infoRead()">Oku</button></div>' +
    '<div class="mute small">Şase numarası, motor ve şanzıman beyni yazılım kimliği (CALID), doğrulama kodu (CVN) ve monitör çalışma oranları. Servise yazılım güncellemesi sorarken işe yarar.</div>';
  if (v) {
    if (!v.ok) h += '<div class="warn">Araç mod 09 bilgisine cevap vermedi.</div>';
    else {
      const vi = v.vin && P.decodeVin ? P.decodeVin(v.vin) : null;
      if (v.vin) h += '<div class="kv" style="margin-top:8px"><b>Şase No</b><span class="mono">' + esc(v.vin) + '</span>' + (vi ? '<b>Araç</b><span>' + esc(vi.brand + ' ' + vi.model + ' · ' + vi.engine) + '</span>' : '') + '</div>';
      v.ecus.forEach(e => {
        h += '<div class="ecu"><div class="nm">' + esc(e.name || e.label) + ' <span class="mute small mono">' + e.tx + '/' + e.rx + '</span></div><div class="kv" style="margin-top:6px">' +
          (e.calid.length ? '<b>Yazılım (CALID)</b><span class="mono">' + e.calid.map(esc).join('<br>') + '</span>' : '') +
          (e.cvn.length ? '<b>CVN</b><span class="mono">' + e.cvn.map(esc).join(', ') + '</span>' : '') +
          (e.ipt ? '<b>Kontak sayacı</b><span>' + e.ipt.igncntr + '</span><b>OBD izleme koşulu</b><span>' + e.ipt.obdcond + '</span>' : '') + '</div>';
        if (e.ipt && e.ipt.ratios.length) {
          h += '<div class="small mute" style="margin-top:8px">Monitör çalışma oranı (tamamlanan / uygun koşul):</div>' + e.ipt.ratios.map(r =>
            '<div class="m6"><span class="sp">' + esc(r.name) + '</span><span class="mono">' + r.comp + ' / ' + r.cond + '</span><span class="pill' + (r.ratio != null && r.ratio < 0.1 ? ' warnp' : '') + '">' + (r.ratio == null ? '–' : nf(r.ratio, 2)) + '</span></div>').join('');
        }
        h += '</div>';
      });
    }
  }
  return h + '</div>';
}
function infoRead() { return testRun('info', async () => { S.t.info = await P.readVehicleInfo(S.elm); }); }

/* --- Arıza kodu sözlüğü --- */
function dictResHtml(q) {
  if (!String(q || '').trim()) return '<div class="mute small">' + Object.keys(P.DTC_DESC).length + ' kod açıklaması ve PureTech / EAT6 ipuçları yüklü.</div>';
  const r = P.searchDtc(q);
  if (r.exact) {
    const x = r.exact;
    return '<div class="dtc ' + (x.known ? 'gecmis' : 'bekleme') + '"><span class="c">' + esc(x.full) + '</span><span class="lbl">' + esc(x.sys) + '</span>' +
      '<div class="d">' + esc(x.desc) + (x.ftbText ? ' — <i>' + esc(x.ftbText) + '</i>' : '') + '</div>' +
      (x.hint ? '<div class="hint"><b>C4 B7 Teşhis İpucu:</b> ' + esc(x.hint) + '</div>' : '') + '</div>';
  }
  if (!r.list.length) return '<div class="mute small">Eşleşen kod yok.</div>';
  return '<div class="mute small">' + r.list.length + ' sonuç' + (r.list.length >= 60 ? ' (ilk 60)' : '') + '</div>' + r.list.map(x =>
    '<div class="dtc gecmis"><span class="c">' + esc(x.code) + '</span><div class="d">' + esc(x.desc) + '</div>' + (x.hint ? '<div class="hint">' + esc(x.hint) + '</div>' : '') + '</div>').join('');
}
function dictCardHtml() {
  return '<div class="card" id="t_sozluk"><h2>Arıza Kodu Sözlüğü</h2><div class="mute small">İnternet ve araç gerekmez. Kod (P0524, P0016-64) veya kelime (yağ basıncı, termostat, şanzıman) yaz.</div>' +
    '<input id="dq" style="width:100%;margin-top:8px" placeholder="Kod veya kelime ara…" autocapitalize="off" autocomplete="off" value="' + esc(S.t.dq || '') + '" oninput="dictSearch(this.value)">' +
    '<div id="dqRes" style="margin-top:6px">' + dictResHtml(S.t.dq) + '</div></div>';
}
function dictSearch(q) { S.t.dq = q; const el = $('#dqRes'); if (el) el.innerHTML = dictResHtml(q); }

/* --- Donmuş kare (Arızalar sekmesinde) --- */
function ffCardHtml(ff) {
  const g = k => { const it = ff.items.find(x => x.key === k); return it ? it.value : null; };
  const parts = [];
  if (g('obd:0C') != null) parts.push(g('obd:0C') + ' dev/dk');
  if (g('obd:0D') != null) parts.push(g('obd:0D') + ' km/s');
  if (g('obd:04') != null) parts.push('%' + g('obd:04') + ' yük');
  if (g('obd:05') != null) parts.push('su ' + g('obd:05') + ' °C');
  if (g('obd:5C') != null) parts.push('yağ ' + g('obd:5C') + ' °C');
  return '<div class="card"><div class="card-head"><h2>Donmuş Kare — Arıza Anı</h2><span class="pill acc">' + esc(ff.src || 'Motor') + '</span></div>' +
    (ff.dtc ? '<div class="dtc gecmis"><span class="c">' + esc(ff.dtc) + '</span><div class="d">' + esc(P.describe(ff.dtc)) + '</div>' +
      (P.hintFor(ff.dtc) ? '<div class="hint"><b>C4 B7 Teşhis İpucu:</b> ' + esc(P.hintFor(ff.dtc)) + '</div>' : '') + '</div>' : '') +
    (parts.length ? '<div class="info"><b>Kod kaydedildiğinde:</b> ' + esc(parts.join(' · ')) + '</div>' : '') +
    '<div class="kv" style="margin-top:8px">' + ff.items.map(i => '<b>' + esc(i.name) + '</b><span>' + esc(plain(i.value)) + ' ' + esc(i.unit) + '</span>').join('') + '</div>' +
    '<div class="mute small" style="margin-top:8px">Beyin arızayı kaydettiği anda bu değerleri dondurur. Yüksek devirde / yük altında kaydedilen bir arıza, sorunun yük altında ortaya çıktığını gösterir.</div></div>';
}

/* ---------- Ayarlar ---------- */
function swRow(key, title, sub) {
  return '<label class="sw-row"><div class="sp"><div class="sw-t">' + title + '</div>' + (sub ? '<div class="mute small">' + sub + '</div>' : '') + '</div>' +
    '<input type="checkbox" class="sw"' + (SET[key] ? ' checked' : '') + ' onchange="setOpt(\'' + key + '\', this.checked)"></label>';
}
function setOpt(k, v) {
  SET[k] = v; saveSet();
  if (k === 'beep' && v) { audioUnlock(); beep(); }
  if (k === 'vib' && v) { try { N.vibrate('200'); } catch (e) { /* */ } }
  if (k === 'tts' && v) { try { N.speak('Sesli uyarılar açık'); } catch (e) { /* */ } }
  if (k === 'multi' && S.elm) S.elm.multiOk = v ? undefined : false;
  if (k === 'bgDrive') {
    if (v) { try { N.requestNotifPermission(); } catch (e) { /* */ } if (S.live.on) bgNotifSync(true); }
    else { try { N.bgStop(); } catch (e) { /* */ } }
  }
}
function resetThr() { Object.keys(THR).forEach(k => delete THR[k]); save('psa_thr', THR); toast('Uyarı sınırları varsayılana döndü'); render(); }
function vAyarlar() {
  const nThr = Object.keys(THR).length;
  let h = '<div class="card hero"><div class="card-head"><h2>Ayarlar</h2><button class="btn sm" type="button" onclick="go(\'baglan\')">‹ Geri</button></div>' +
    '<div class="mute small">Ayarlar bu telefonda saklanır ve yedeğe dahildir.</div></div>';
  h += '<div class="card"><h2>Bağlantı</h2>' +
    swRow('autoConn', 'Açılışta son adaptöre bağlan', S.lastDev ? 'Son adaptör: ' + esc(S.lastDev.name) : 'Henüz bir adaptöre bağlanılmadı') +
    swRow('reconn', 'Bağlantı koparsa tekrar dene', '3 kez dener; canlı veri açıksa kaldığı yerden devam eder') + '</div>';
  h += '<div class="card"><h2>Canlı Veri</h2>' +
    swRow('multi', 'Hızlı okuma (tek istekte 6 PID)', 'Desteklemeyen araçta kendiliğinden kapanır') +
    swRow('watch', 'Kritik değerleri arka planda izle', 'Hararet, yağ sıcaklığı ve akü tabloda olmasa da izlenir, sınırı aşınca uyarır') +
    swRow('bgDrive', 'Arka planda sürüş servisi', 'Navigasyon açıkken canlı veri, yolculuk ve kara kutu durmaz; bildirimde su/yağ gösterilir') + '</div>';
  h += '<div class="card"><h2>Uyarılar</h2>' + swRow('beep', 'Sesli uyarı (bip)', '') + swRow('vib', 'Titreşim', '') +
    swRow('tts', 'Konuşarak uyar (Türkçe)', 'Ör. "Dikkat. Soğutma suyu 106 derece". Telefonun metin okuma motorunu kullanır') +
    '<div class="row" style="margin-top:8px"><button type="button" class="btn sm soft" onclick="testAlarm()">Uyarıyı Dene</button><span class="sp"></span>' +
    '<button type="button" class="btn sm" onclick="resetThr()"' + (nThr ? '' : ' disabled') + '>Özel sınırları sıfırla (' + nThr + ')</button></div>' +
    '<div class="mute small" style="margin-top:6px">Bir değerin uyarı sınırını değiştirmek için Canlı sekmesinde o değere dokun.</div></div>';
  h += '<div class="card"><h2>Yakıt & Motor</h2><div class="row">' +
    '<div class="sp"><label class="small mute">Yakıt fiyatı (TL/L)</label><input style="width:100%;margin-top:3px" inputmode="decimal" placeholder="Ör. 47,50" value="' + esc(SET.fuelPrice) + '" onchange="setOpt(\'fuelPrice\', this.value.trim())"></div>' +
    '<div class="sp"><label class="small mute">Motor hacmi (cc)</label><input style="width:100%;margin-top:3px" inputmode="numeric" value="' + esc(SET.disp) + '" onchange="setOpt(\'disp\', this.value.trim())"></div></div>' +
    '<div class="mute small" style="margin-top:6px">Yakıt fiyatı yolculuk maliyetinde, motor hacmi beynin yakıt debisi ya da MAF vermediği araçlarda tüketim tahmininde kullanılır (1.2 PureTech: 1199 cc).</div></div>';
  h += '<div class="card"><h2>Veriler</h2><div class="mute small">Raporlar, bakım ve yağ kayıtları, test geçmişi, özel tablolar, sensörler ve ayarlar tek dosyada yedeklenir.</div>' +
    '<div class="row" style="margin-top:10px"><button type="button" class="btn soft sp" onclick="backupData()">Yedekle</button><button type="button" class="btn sp" onclick="restoreData()">Geri Yükle</button></div>' +
    '<button type="button" class="btn red big" style="margin-top:8px" onclick="wipeData()">Tüm Verileri Sil</button></div>';
  h += '<div class="card"><h2>Hakkında</h2><div class="kv"><b>Sürüm</b><span>' + esc(N.version()) + '</span><b>Kaynak kod</b><span><a href="https://github.com/ugurpokemon52-a11y/psa-teshis" style="color:var(--acc)">GitHub · psa-teshis</a></span></div>' +
    '<div class="mute small" style="margin-top:8px">Uygulama sadece okuma yapar; beyne yazma, kodlama ve programlama komutları engellidir.</div></div>';
  return h;
}

/* ---------- Yedekleme ---------- */
function backupData() {
  const data = {};
  try {
    for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.startsWith('psa_')) data[k] = localStorage.getItem(k); }
  } catch (e) { toast('Veriler okunamadı'); return; }
  N.exportFile('c4b7-yedek-' + ymd(new Date()) + '.json', JSON.stringify({ app: 'c4b7-teshis', ver: 1, date: Date.now(), data }));
}
function restoreData() {
  if (S.conn) { toast('Geri yüklemeden önce bağlantıyı kes'); return; }
  N.importFile();
}
function handleImport(text) {
  let o = null;
  try { o = JSON.parse(text); } catch (e) { o = null; }
  if (!o || o.app !== 'c4b7-teshis' || !o.data || typeof o.data !== 'object') { toast('Bu dosya C4 B7 Teşhis yedeği değil', 3500); return; }
  const keys = Object.keys(o.data).filter(k => k.startsWith('psa_') && typeof o.data[k] === 'string');
  ask('Yedeği geri yükle', '<b>' + keys.length + '</b> veri grubu (' + esc(new Date(o.date).toLocaleString('tr-TR')) + ') yüklenecek. Bu telefondaki mevcut kayıtların yerini alır.', 'Yükle').then(ok => {
    if (!ok) return;
    keys.forEach(k => { try { localStorage.setItem(k, o.data[k]); } catch (e) { /* yer yok */ } });
    toast('Yedek yüklendi, uygulama yenileniyor…');
    setTimeout(() => location.reload(), 900);
  });
}
async function wipeData() {
  if (!await ask('Tüm verileri sil', 'Raporlar, bakım ve yağ kayıtları, test geçmişi, özel tablolar, sensörler ve ayarlar silinir. Önce yedek almanı öneririm.', 'Hepsini sil', 'red')) return;
  if (S.conn) disconnect();
  try { Object.keys(localStorage).filter(k => k.startsWith('psa_')).forEach(k => localStorage.removeItem(k)); } catch (e) { /* */ }
  toast('Veriler silindi');
  setTimeout(() => location.reload(), 700);
}

/* ---------- Raporlar: bakım, yağ tüketimi, test geçmişi ---------- */
function maintStatus(m, rec, curKm) {
  const mKm = kmNum(rec.km);
  const diff = curKm && mKm && curKm >= mKm ? curKm - mKm : null;
  const t = P.parseTrDate(rec.date);
  const days = t ? Math.floor((Date.now() - t) / 86400000) : null;
  const dueKm = diff != null && m.warnKm && diff >= m.warnKm;
  const dueDays = days != null && m.warnDays && days >= m.warnDays;
  return { diff, days, due: dueKm || dueDays, dueKm, dueDays };
}
function maintCardHtml() {
  const curKm = kmNum(S.km);
  let due = 0;
  let h = '<div class="card hero"><div class="card-head"><h2>C4 B7 1.2 PureTech Bakım Takibi</h2><span class="pill acc">Dokun & Kaydet</span></div>' +
    '<div class="row"><label class="small mute" style="white-space:nowrap">Güncel km</label><input class="grow" inputmode="numeric" placeholder="Ör. 181500" value="' + esc(S.km) + '" onchange="setKm(this.value);render()"></div>' +
    '<div class="maint-grid">';
  MAINT_DEF.forEach(m => {
    const rec = S.maint[m.id] || {};
    const st = maintStatus(m, rec, curKm);
    if (st.due) due++;
    const sub = st.due
      ? '<span style="color:var(--red);font-weight:700">' + (st.dueKm ? '+' + st.diff.toLocaleString('tr-TR') + ' km' : '') + (st.dueKm && st.dueDays ? ' · ' : '') + (st.dueDays ? Math.floor(st.days / 30) + ' ay' : '') + ' — zamanı!</span>'
      : st.diff != null ? '+' + st.diff.toLocaleString('tr-TR') + ' km geçti' + (st.days != null ? ' · ' + Math.floor(st.days / 30) + ' ay' : '')
        : esc(rec.date || m.rec);
    h += '<div class="maint-item' + (st.due ? ' due' : '') + '" onclick="editMaint(\'' + m.id + '\')">' +
      '<div class="mt">' + esc(m.name) + '</div><div class="mv">' + (rec.km ? esc(rec.km) + ' km' : '<span class="mute">Girilmedi</span>') + '</div>' +
      '<div class="mute small">' + sub + '</div></div>';
  });
  h += '</div>' + (due ? '<div class="warn">' + due + ' bakım kaleminin zamanı gelmiş görünüyor.</div>' : '') + '</div>';
  return h;
}
function oilCardHtml() {
  const c = P.oilConsumption(S.oil);
  let h = '<div class="card"><div class="card-head"><h2>Yağ Tüketimi Takibi</h2><button type="button" class="btn sm soft" onclick="oilAdd()">+ Yağ Ekledim</button></div>' +
    '<div class="mute small">Her eklemede yağı aynı seviyeye (MAX) tamamla; km ve eklenen litreyi gir. İlk kayıt başlangıç noktasıdır (eklenen 0 olabilir).</div>';
  if (c.rate != null) {
    h += '<div class="stat-grid"><div class="stat-box"><div class="stat-k">Ortalama tüketim</div><div class="stat-v">' + nf(c.rate, 2) + ' L / 1000 km</div></div>' +
      '<div class="stat-box"><div class="stat-k">Toplam</div><div class="stat-v">' + nf(c.totalL, 2) + ' L · ' + c.totalKm.toLocaleString('tr-TR') + ' km</div></div></div>';
  }
  if (S.oil.length) {
    const rows = S.oil.map((x, i) => Object.assign({ i }, x)).sort((a, b) => kmNum(b.km) - kmNum(a.km));
    h += '<div class="list" style="margin-top:6px">' + rows.map(x => {
      const sg = c.seg.find(s => s.to === kmNum(x.km));
      return '<div class="item"><div class="sp"><b>' + esc(x.km) + ' km</b> · ' + esc(String(x.liters).replace('.', ',')) + ' L' + (x.date ? ' <span class="mute small">' + esc(x.date) + '</span>' : '') +
        '<div class="mute small">' + (sg ? sg.km.toLocaleString('tr-TR') + ' km\'de ' + nf(sg.l, 2) + ' L → ' + nf(sg.rate, 2) + ' L / 1000 km' : 'başlangıç') + (x.note ? ' · ' + esc(x.note) : '') + '</div></div>' +
        '<button type="button" class="btn xs red" onclick="oilDel(' + x.i + ')">Sil</button></div>';
    }).join('') + '</div>';
  }
  return h + '</div>';
}
function oilAdd() {
  modal('Yağ ekleme kaydı',
    '<label class="small mute">Km</label><input id="olKm" style="width:100%;margin:4px 0 8px" inputmode="numeric" value="' + esc(S.km || '') + '">' +
    '<label class="small mute">Eklenen yağ (litre)</label><input id="olL" style="width:100%;margin:4px 0 8px" inputmode="decimal" placeholder="Ör. 0,4 (ilk kayıtta 0)">' +
    '<label class="small mute">Tarih</label><input id="olD" style="width:100%;margin:4px 0 8px" value="' + todayTr() + '">' +
    '<label class="small mute">Not</label><input id="olN" style="width:100%;margin:4px 0" placeholder="Yağ markası / seviye notu">',
    [{ t: 'Vazgeç', v: false }, { t: 'Kaydet', v: true, cls: 'pri' }]).then(ok => {
    if (!ok) return;
    const km = $('#olKm').value.trim();
    if (!kmNum(km)) { toast('Km girin'); return; }
    S.oil.push({ km, liters: $('#olL').value.trim() || '0', date: $('#olD').value.trim(), note: $('#olN').value.trim() });
    save('psa_oil', S.oil);
    setKm(km, true);
    render();
  });
}
async function oilDel(i) {
  if (!await ask('Kaydı sil', 'Bu yağ ekleme kaydı silinsin mi?', 'Sil', 'red')) return;
  S.oil.splice(i, 1); save('psa_oil', S.oil); render();
}

const TEST_T = { saglik: 'Motor Sağlık Analizi', termostat: 'Termostat & Isınma Testi', aku: 'Akü & Şarj Testi', perf: 'Performans', yolculuk: 'Yolculuk', olay: 'Kara Kutu Olayı' };
function testLine(t) {
  if (t.type === 'saglik') return (t.counts.bad || 0) + ' sorun, ' + (t.counts.warn || 0) + ' dikkat, ' + (t.counts.ok || 0) + ' iyi';
  if (t.type === 'termostat') return t.title + (t.maxTemp != null ? ' · maks ' + nf(t.maxTemp, 1) + ' °C' : '');
  if (t.type === 'aku') return [t.rest ? 'durgun ' + nf(t.rest.v, 2) + ' V' : '', t.crank && t.crank.min != null ? 'marş ' + nf(t.crank.min, 2) + ' V' : '', t.charge ? 'şarj ' + nf(t.charge.v, 2) + ' V' : '', t.load ? 'yükte ' + nf(t.load.v, 2) + ' V' : ''].filter(Boolean).join(' · ') || 'sonuç yok';
  if (t.type === 'perf') return t.name + ': ' + nf(t.time, 2) + ' sn' + (t.dist ? ' · ' + t.dist + ' m' : '');
  if (t.type === 'yolculuk') return nf(t.dist, 1) + ' km · ' + durTxt(t.time) + (t.l100 != null ? ' · ' + nf(t.l100, 1) + ' L/100' : '') + (t.cost != null ? ' · ' + nf(t.cost, 2) + ' TL' : '');
  if (t.type === 'olay') return t.trigger + (t.codes && t.codes.length ? ' (' + t.codes.join(', ') + ')' : '') + ' · ' + t.rows.length + ' satır';
  return '';
}
function testText(t) {
  const head = (TEST_T[t.type] || t.type) + (t.demo ? ' (DEMO)' : '') + ' — ' + new Date(t.date).toLocaleString('tr-TR');
  if (t.type === 'saglik') return healthText(t);
  if (t.type === 'termostat') return head + '\n' + t.title + '\n' + t.text + (t.startTemp != null ? '\nBaşlangıç ' + nf(t.startTemp, 1) + ' °C · Son ' + nf(t.endTemp, 1) + ' °C · Maks ' + nf(t.maxTemp, 1) + ' °C · Süre ' + durTxt(t.durationSec) : '');
  if (t.type === 'aku') {
    const L = [head];
    [['Durgun', t.rest], ['Marş', t.crank], ['Şarj', t.charge], ['Yükte', t.load]].forEach(([n, r]) => { if (r) L.push(n + ': ' + (r.v != null ? nf(r.v, 2) + ' V' : r.min != null ? 'en düşük ' + nf(r.min, 2) + ' V' : '–') + ' — ' + r.title); });
    return L.join('\n');
  }
  if (t.type === 'perf') return head + '\n' + t.name + ': ' + nf(t.time, 2) + ' sn' + (t.dist ? ', ' + t.dist + ' m' : '') + (t.test === '402m' ? ', çıkış hızı ' + t.speed + ' km/s' : '');
  if (t.type === 'yolculuk') return head + '\nMesafe ' + nf(t.dist, 2) + ' km · süre ' + durTxt(t.time) + ' · ort. hız ' + nf(t.avgSpeed, 0) + ' km/s · en yüksek ' + t.vmax + ' km/s' +
    (t.fuel != null ? '\nYakıt ' + nf(t.fuel, 2) + ' L' + (t.l100 != null ? ' · ' + nf(t.l100, 1) + ' L/100 km' : '') + (t.cost != null ? ' · ' + nf(t.cost, 2) + ' TL' : '') + ' (' + t.fuelSrc + ', yaklaşık)' : '');
  if (t.type === 'olay') {
    const L = [head, 'Tetik: ' + t.trigger + (t.codes && t.codes.length ? ' · kodlar: ' + t.codes.join(', ') : ''), 'Tetik anı: kaydın ' + nf(t.trigAt, 1) + ' sn noktası', ''];
    t.keys.forEach((k, j) => {
      const v = t.rows.map(r => r[j + 1]).filter(x => typeof x === 'number');
      if (!v.length) return;
      L.push(t.names[j] + ': min ' + plain(Math.min(...v)) + ' · maks ' + plain(Math.max(...v)) + ' · son ' + plain(v[v.length - 1]));
    });
    return L.join('\n');
  }
  return head;
}
function testsCardHtml() {
  let h = '<div class="card"><div class="card-head"><h2>Test & Olay Geçmişi</h2><span class="mute small">' + S.tests.length + ' kayıt</span></div>';
  if (!S.tests.length) return h + '<div class="mute">Henüz kayıt yok. Testler sekmesindeki ölçümler, yolculuklar ve kara kutu olayları burada saklanır.</div></div>';
  S.tests.slice(0, 40).forEach((t, i) => {
    h += '<div class="hist-item"><div><b>' + esc(TEST_T[t.type] || t.type) + '</b>' + (t.demo ? ' <span class="pill acc">DEMO</span>' : '') +
      '<div class="mute small">' + new Date(t.date).toLocaleString('tr-TR') + ' · ' + esc(testLine(t)) + '</div></div>' +
      '<div class="row" style="margin-top:6px"><button type="button" class="btn xs soft" onclick="testOpen(' + i + ')">Aç</button><button type="button" class="btn xs" onclick="N.shareText(testText(S.tests[' + i + ']))">Paylaş</button>' +
      (t.type === 'olay' ? '<button type="button" class="btn xs" onclick="testCsv(' + i + ')">CSV</button>' : '') +
      '<span class="sp"></span><button type="button" class="btn xs red" onclick="testDel(' + i + ')">Sil</button></div></div>';
  });
  return h + '</div>';
}
function testOpen(i) {
  const t = S.tests[i];
  if (!t) return;
  let html = '<div class="mute small" style="margin-bottom:8px">' + new Date(t.date).toLocaleString('tr-TR') + (t.demo ? ' · DEMO' : '') + '</div>';
  if (t.type === 'saglik') html += healthResultHtml(t, false);
  else if (t.type === 'termostat') html += warmupResultHtml(t, false);
  else if (t.type === 'olay') {
    html += '<div class="info"><b>' + esc(t.trigger) + '</b>' + (t.codes && t.codes.length ? ' · ' + esc(t.codes.join(', ')) : '') + '<br>Tetik anı kaydın ' + nf(t.trigAt, 1) + ' sn noktasında (kesikli kırmızı çizgi); öncesi ve 10 sn sonrası kayıtlı.</div>';
    t.keys.forEach((k, j) => {
      const pts = t.rows.filter(r => typeof r[j + 1] === 'number');
      const v = pts.map(r => r[j + 1]);
      if (v.length < 2) return;
      const ti = pts.findIndex(r => r[0] >= t.trigAt);
      html += '<div class="ev-ch"><div class="row"><b class="sp small">' + esc(t.names[j]) + '</b><span class="mute small">' + plain(Math.min(...v)) + ' – ' + plain(Math.max(...v)) + '</span></div>' +
        chartSvg(v, false, ti < 0 ? null : ti / (v.length - 1)) + '</div>';
    });
  } else if (t.type === 'perf' && t.trace) html += '<div class="okbox"><b>' + esc(t.name) + ': ' + nf(t.time, 2) + ' sn</b>' + (t.dist ? ' · ' + t.dist + ' m' : '') + '</div>' + chartSvg(t.trace.map(p => p[1]), true);
  else html += '<pre class="term">' + esc(testText(t)) + '</pre>';
  modal(TEST_T[t.type] || 'Kayıt', html);
}
function testCsv(i) {
  const t = S.tests[i];
  const head = ['zaman_sn'].concat(t.names);
  const csv = '\uFEFF' + [head].concat(t.rows.map(r => r.map(c => (c == null ? '' : String(c).replace('.', ','))))).map(row => row.map(c => (/[;"\n]/.test(c) ? '"' + String(c).replace(/"/g, '""') + '"' : c)).join(';')).join('\n');
  N.exportFile('c4b7-olay-' + ymd(new Date(t.date)) + '.csv', csv);
}
async function testDel(i) {
  if (!await ask('Kaydı sil', 'Bu kayıt silinsin mi?', 'Sil', 'red')) return;
  S.tests.splice(i, 1); save('psa_tests', S.tests); render();
}

/* ---------- PDF / yazdırma ---------- */
const PRINT_CSS = 'body{font:12px/1.45 -apple-system,Roboto,sans-serif;color:#111;margin:18px}h1{font-size:18px;margin:0 0 4px}' +
  'h2{font-size:14px;margin:16px 0 6px;border-bottom:1px solid #bbb;padding-bottom:3px}table{border-collapse:collapse;width:100%;margin:4px 0}' +
  'td,th{border:1px solid #ccc;padding:4px 6px;text-align:left;vertical-align:top}th{background:#f1f1f1}.bad{color:#b00020;font-weight:700}' +
  '.warn{color:#9a5400;font-weight:700}.ok{color:#0a7a3a;font-weight:700}.mono{font-family:monospace}.mute{color:#666}.foot{margin-top:18px;color:#777;font-size:10px}';
function printDoc(title, body) {
  const html = '<!DOCTYPE html><html lang="tr"><head><meta charset="utf-8"><title>' + esc(title) + '</title><style>' + PRINT_CSS + '</style></head><body>' +
    '<h1>' + esc(title) + '</h1>' + body + '<div class="foot">C4 B7 Teşhis · ' + esc(new Date().toLocaleString('tr-TR')) + '</div></body></html>';
  try { N.printHtml(title, html); } catch (e) { toast('Yazdırma açılamadı'); }
}
const tr2 = (a, b) => '<tr><th>' + a + '</th><td>' + b + '</td></tr>';
function scanHtml(sc) {
  let h = '<table>' + tr2('Tarih', esc(new Date(sc.date).toLocaleString('tr-TR'))) + (sc.km ? tr2('Km', esc(sc.km)) : '') +
    (sc.vin ? tr2('Şase no', '<span class="mono">' + esc(sc.vin) + '</span>') : '') + tr2('Adaptör', esc((sc.adapter || '?') + (sc.voltage ? ' · akü ' + sc.voltage : ''))) +
    (sc.mil ? tr2('Arıza lambası', sc.mil.mil ? '<span class="bad">YANIYOR</span>' : 'kapalı') : '') +
    (sc.calid && sc.calid.length ? tr2('Motor yazılımı', '<span class="mono">' + sc.calid.map(esc).join(', ') + '</span>') : '') + '</table>';
  h += '<h2>Beyinler</h2><table><tr><th>Beyin</th><th>Durum</th><th>Kodlar</th></tr>' + sc.ecus.map(e => '<tr><td>' + esc(e.name) + '</td><td>' +
    (!e.present ? '<span class="mute">cevap yok</span>' : !e.read ? '<span class="warn">okunamadı</span>' : e.dtcs.length ? '<span class="bad">' + e.dtcs.length + ' kod</span>' : '<span class="ok">temiz</span>') + '</td><td>' +
    e.dtcs.map(d => '<b class="mono">' + esc(d.full) + '</b> ' + esc(d.label) + ' — ' + esc(d.desc) + (d.hint ? '<br><span class="mute">' + esc(d.hint) + '</span>' : '')).join('<br>') + '</td></tr>').join('') + '</table>';
  if (sc.psaBlocked) h += '<p class="warn">PSA beyinlerine ulaşılamadı: tanı hattı OBD pin 3/8, adaptör pin 6/14.</p>';
  if (sc.obd) {
    h += '<h2>Standart OBD Kodları</h2><table>' + [['kayitli', 'Kayıtlı (03)'], ['bekleyen', 'Bekleyen (07)'], ['kalici', 'Kalıcı (0A)']].map(([k, t]) => tr2(t,
      !sc.obd[k + 'Ok'] ? '<span class="mute">cevap yok</span>' : !sc.obd[k].length ? '<span class="ok">temiz</span>' : sc.obd[k].map(c => '<b class="mono">' + esc(c.code) + '</b> ' + esc(c.desc)).join('<br>'))).join('') + '</table>';
  }
  if (sc.ff && sc.ff.dtc) h += '<h2>Donmuş Kare (' + esc(sc.ff.dtc) + ')</h2><table>' + sc.ff.items.map(i => tr2(esc(i.name), esc(plain(i.value) + ' ' + i.unit))).join('') + '</table>';
  if (sc.ready && sc.ready.ok) h += '<h2>Hazırlık Monitörleri</h2><table>' + sc.ready.monitors.filter(m => m.sup).map(m => tr2(esc(m.name), m.done ? '<span class="ok">tamam</span>' : '<span class="warn">tamamlanmadı</span>')).join('') + '</table>';
  if (sc.misfire && sc.misfire.ok && sc.misfire.misfire && sc.misfire.misfire.cylinders.length) {
    h += '<h2>Tekleme Sayaçları (Mod 06)</h2><table><tr><th>Silindir</th><th>Bu sürüş</th><th>Son 10 ort.</th></tr>' +
      sc.misfire.misfire.cylinders.map(c => '<tr><td>' + c.cyl + '</td><td>' + (c.cur == null ? '–' : c.cur) + '</td><td>' + (c.avg10 == null ? '–' : c.avg10) + '</td></tr>').join('') + '</table>';
  }
  return h;
}
function printScan(i) { const sc = S.reports[i]; if (sc) printDoc('Citroën C4 B7 Teşhis Raporu', scanHtml(sc)); }
function printHealth(r) {
  printDoc('Motor Sağlık Analizi', '<p>' + esc(new Date(r.date).toLocaleString('tr-TR')) + (r.demo ? ' · DEMO' : '') + ' — ' + (r.counts.bad || 0) + ' sorun, ' + (r.counts.warn || 0) + ' dikkat, ' + (r.counts.ok || 0) + ' iyi</p>' +
    '<table>' + r.findings.map(f => '<tr><td class="' + (f.lvl === 'bad' ? 'bad' : f.lvl === 'warn' ? 'warn' : f.lvl === 'ok' ? 'ok' : '') + '">' + LVL[f.lvl][1] + '</td><td><b>' + esc(f.title) + '</b><br>' + esc(f.text) + '</td></tr>').join('') + '</table>');
}

/* ---------- Parametreye dokununca detay ---------- */
document.addEventListener('click', e => {
  if (S.view !== 'canli') return;
  const el = e.target.closest('[data-pkey]');
  if (el) openDetail(el.dataset.pkey);
});

/* ---------- Açılış ---------- */
render();
setTimeout(() => {
  if (!SET.autoConn || !S.lastDev || S.conn) return;
  try {
    if (N.btAvailable() && N.hasBtPermission() && N.btEnabled()) connectDevice(S.lastDev.addr, S.lastDev.name, S.lastDev.ble);
  } catch (e) { /* */ }
}, 700);
