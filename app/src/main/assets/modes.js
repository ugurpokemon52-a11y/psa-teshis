'use strict';
/* PSA Teşhis — standart OBD ek modları (hepsi salt okuma, pin 6/14 üzerinden ara kablosuz çalışır):
   muayene hazırlık monitörleri (PID 01 / 41), donmuş kare (mod 02), monitör test sonuçları ve
   silindir bazında tekleme sayaçları (mod 06), araç / beyin bilgisi (mod 09) ve tek istekte
   6 PID'e kadar hızlı okuma. Kaynak: SAE J1979 / ISO 15031-5, ISO 15765-4 (CAN). */
(function (G) {
  const P = G.PSA = G.PSA || {};
  const W = (a, b) => a * 256 + b;

  /* ---------- Muayene hazırlık monitörleri (PID 01 / PID 41) ---------- */
  const MON_BASE = [
    { id: 'misfire', name: 'Tekleme izleme', bit: 0 },
    { id: 'fuel', name: 'Yakıt sistemi', bit: 1 },
    { id: 'comp', name: 'Bileşen izleme', bit: 2 }
  ];
  const MON_SPARK = ['Katalizör', 'Isıtmalı katalizör', 'Yakıt buharı (EVAP)', 'İkincil hava', 'Klima gazı',
    'Oksijen sensörü', 'Oksijen sensörü ısıtıcısı', 'EGR / VVT sistemi'];
  const MON_DIESEL = ['NMHC katalizörü', 'NOx / SCR', '', 'Turbo basıncı', '', 'Egzoz gazı sensörü',
    'Partikül filtresi (DPF)', 'EGR / VVT sistemi'];

  // d: PID 01 (veya 41) veri baytları A B C D. cycle=true: "bu sürüş" (PID 41), A baytı kullanılmaz
  function decodeReadiness(d, cycle) {
    if (!d || d.length < 4) return null;
    const A = d[0], B = d[1], C = d[2], D = d[3];
    const diesel = !!(B & 0x08);
    const monitors = [];
    MON_BASE.forEach(m => {
      const sup = !!(B & (1 << m.bit));
      monitors.push({ id: m.id, name: m.name, sup, done: sup && !(B & (1 << (m.bit + 4))) });
    });
    (diesel ? MON_DIESEL : MON_SPARK).forEach((nm, i) => {
      if (!nm) return;
      const sup = !!(C & (1 << i));
      monitors.push({ id: 'm' + i, name: nm, sup, done: sup && !(D & (1 << i)) });
    });
    const out = { diesel, monitors };
    out.supported = monitors.filter(m => m.sup).length;
    out.incomplete = monitors.filter(m => m.sup && !m.done).length;
    if (!cycle) { out.mil = !!(A & 0x80); out.count = A & 0x7F; }
    return out;
  }

  // Tek PID ham verisi (motor beyni seçili olmalı)
  async function rawPid(elm, pid) {
    const id = parseInt(pid, 16);
    const r = await P.obdQuery(elm, pid);
    const m = r.msgs.find(x => x.d[0] === 0x41 && x.d[1] === id);
    return m ? m.d.slice(2) : null;
  }

  async function readReadiness(elm, sup) {
    if (!sup) sup = await P.supportedPids(elm);
    await P.selectEngineObd(elm);
    const d01 = await rawPid(elm, '01');
    if (!d01 || d01.length < 4) return { ok: false };
    const out = decodeReadiness(d01);
    out.ok = true;
    if (sup.has(0x41)) {
      const d41 = await rawPid(elm, '41');
      if (d41 && d41.length >= 4) out.cycle = decodeReadiness(d41, true);
    }
    out.counters = {};
    for (const [pid, key] of [['30', 'warmups'], ['31', 'distClr'], ['4E', 'timeClr'], ['21', 'distMil'], ['4D', 'timeMil']]) {
      if (!sup.has(parseInt(pid, 16))) continue;
      const d = await rawPid(elm, pid);
      if (!d || !d.length) continue;
      out.counters[key] = pid === '30' ? d[0] : (d.length >= 2 ? W(d[0], d[1]) : null);
    }
    return out;
  }

  /* ---------- Donmuş kare (mod 02): arıza lambası yandığı andaki motor koşulları ---------- */
  async function ffMsg(elm, pid, fmt, nData) {
    let cmd = '02' + pid + fmt;
    // Tek çerçeveye sığan cevaplarda "1 cevap bekle" eki adaptörün beklemesini kısaltır
    if (elm.countOk && fmt && nData != null && nData <= 4) cmd += '1';
    const r = await elm.request(cmd, { timeout: 3000 });
    const id = parseInt(pid, 16);
    const m = r.msgs.find(x => x.d[0] === 0x42 && x.d[1] === id && !x.partial);
    if (!m) return null;
    return m.d.slice(fmt ? 3 : 2);
  }

  async function readFreezeFrame(elm, o) {
    o = o || {};
    if (o.tcu) await P.selectTcuObd(elm); else await P.selectEngineObd(elm);
    const res = { ok: false, dtc: null, items: [], src: o.tcu ? 'EAT6' : 'Motor' };
    let fmt = '00';
    let db = await ffMsg(elm, '02', fmt, 2);
    if (!db) { fmt = ''; db = await ffMsg(elm, '02', fmt, 2); }
    if (!db) return res;
    res.ok = true;
    if (db.length >= 2 && (db[0] || db[1])) res.dtc = P.decode2(db[0], db[1]);
    const sup = new Set();
    for (const base of [0x00, 0x20, 0x40, 0x60, 0x80, 0xA0, 0xC0]) {
      if (base && !sup.has(base)) break;
      const bm = await ffMsg(elm, P.h2(base), fmt, 4);
      if (!bm || bm.length < 4) break;
      for (let i = 0; i < 32; i++) if (bm[i >> 3] & (0x80 >> (i & 7))) sup.add(base + i + 1);
    }
    res.sup = Array.from(sup);
    if (!res.dtc && !o.always) return res; // donmuş kare kayıtlı değil
    for (const def of P.PIDS) {
      const n = parseInt(def.pid, 16);
      if (!sup.has(n) || n <= 0x02 || P.isBitmapPid(n)) continue;
      const data = await ffMsg(elm, def.pid, fmt, def.n);
      if (!data || data.length < (def.n || 1)) continue;
      let v = null;
      try { v = def.f(data); } catch (e) { v = null; }
      if (v == null) continue;
      res.items.push({ key: def.key, pid: def.pid, g: def.g, name: def.name, unit: def.unit, value: v });
    }
    return res;
  }

  /* ---------- Mod 06: monitör test sonuçları ---------- */
  // Birim ve ölçek tanımları (J1979 Ek E). [çarpan, birim, ofset]. 0x80 ve üstü işaretli.
  const UAS = {
    0x01: [1, ''], 0x02: [0.1, ''], 0x03: [0.01, ''], 0x04: [0.001, ''], 0x05: [0.0000305, ''], 0x06: [0.000305, ''],
    0x07: [0.25, 'dev/dk'], 0x08: [0.01, 'km/s'], 0x09: [1, 'km/s'], 0x0A: [0.122, 'mV'], 0x0B: [0.001, 'V'],
    0x0C: [0.01, 'V'], 0x0D: [0.00390625, 'mA'], 0x0E: [0.001, 'A'], 0x0F: [0.01, 'A'], 0x10: [1, 'ms'],
    0x11: [100, 'ms'], 0x12: [1, 'sn'], 0x13: [1, 'mΩ'], 0x14: [1, 'Ω'], 0x15: [1, 'kΩ'], 0x16: [0.1, '°C', -40],
    0x17: [0.01, 'kPa'], 0x18: [0.0117, 'kPa'], 0x19: [0.079, 'kPa'], 0x1A: [1, 'kPa'], 0x1B: [10, 'kPa'],
    0x1C: [0.01, '°'], 0x1D: [0.5, '°'], 0x1E: [0.0000305, 'λ'], 0x1F: [0.05, 'oran'], 0x20: [0.00390625, 'oran'],
    0x21: [1, 'mHz'], 0x22: [1, 'Hz'], 0x23: [1, 'kHz'], 0x24: [1, 'adet'], 0x25: [1, 'km'], 0x26: [0.1, 'mV/ms'],
    0x27: [0.01, 'g/s'], 0x28: [1, 'g/s'], 0x29: [0.25, 'Pa/s'], 0x2A: [0.001, 'kg/sa'], 0x2B: [1, 'adet'],
    0x2C: [0.01, 'g/sil'], 0x2D: [0.01, 'mg/zaman'], 0x2E: [1, ''], 0x2F: [0.01, '%'], 0x30: [0.001526, '%'],
    0x31: [0.001, 'L'], 0x32: [0.0000305, 'inç'], 0x33: [0.00024414, 'oran'], 0x34: [1, 'dk'], 0x35: [10, 'ms'],
    0x36: [0.01, 'g'], 0x37: [0.1, 'g'], 0x38: [1, 'g'], 0x39: [0.01, '%', -327.68], 0x3A: [0.001, 'g'],
    0x3B: [0.0001, 'g'], 0x3C: [0.1, 'µs'], 0x3D: [0.01, 'mA'], 0x3E: [0.00006103516, 'mm²'], 0x3F: [0.01, 'L'],
    0x40: [1, 'ppm'], 0x41: [0.01, 'µA'],
    0x81: [1, ''], 0x82: [0.1, ''], 0x83: [0.01, ''], 0x84: [0.001, ''], 0x85: [0.0000305, ''], 0x86: [0.000305, ''],
    0x87: [1, 'ppm'], 0x8A: [0.122, 'mV'], 0x8B: [0.001, 'V'], 0x8C: [0.01, 'V'], 0x8D: [0.00390625, 'mA'],
    0x8E: [0.001, 'A'], 0x90: [1, 'ms'], 0x96: [0.1, '°C'], 0x99: [0.1, 'kPa'], 0x9C: [0.01, '°'], 0x9D: [0.5, '°'],
    0xA8: [1, 'g/s'], 0xA9: [0.25, 'Pa/s'], 0xAD: [0.01, 'mg/zaman'], 0xAE: [0.1, 'mg/zaman'], 0xAF: [0.01, '%'],
    0xB0: [0.003052, '%'], 0xB1: [2, 'mV/s'], 0xFC: [0.01, 'kPa'], 0xFD: [0.001, 'kPa'], 0xFE: [0.25, 'Pa']
  };

  function midName(mid) {
    const bank = n => 'B' + (Math.floor(n / 4) + 1) + 'S' + (n % 4 + 1);
    if (mid >= 0x01 && mid <= 0x10) return 'Oksijen sensörü ' + bank(mid - 1);
    if (mid >= 0x21 && mid <= 0x24) return 'Katalizör (sıra ' + (mid - 0x20) + ')';
    if (mid >= 0x31 && mid <= 0x34) return 'EGR (sıra ' + (mid - 0x30) + ')';
    if (mid >= 0x35 && mid <= 0x38) return 'VVT / kam ayarı (sıra ' + (mid - 0x34) + ')';
    if (mid === 0x39) return 'EVAP kaçak testi (1,5 mm)';
    if (mid === 0x3A) return 'EVAP kaçak testi (0,9 mm)';
    if (mid === 0x3B) return 'EVAP kaçak testi (0,4 mm)';
    if (mid === 0x3C) return 'EVAP kaçak testi (0,2 mm)';
    if (mid === 0x3D) return 'Kanister temizleme akışı';
    if (mid >= 0x41 && mid <= 0x50) return 'Oksijen sensörü ısıtıcısı ' + bank(mid - 0x41);
    if (mid >= 0x61 && mid <= 0x64) return 'Isıtmalı katalizör (sıra ' + (mid - 0x60) + ')';
    if (mid >= 0x71 && mid <= 0x74) return 'İkincil hava ' + (mid - 0x70);
    if (mid >= 0x81 && mid <= 0x84) return 'Yakıt sistemi (sıra ' + (mid - 0x80) + ')';
    if (mid === 0x85 || mid === 0x86) return 'Turbo basıncı (sıra ' + (mid - 0x84) + ')';
    if (mid === 0x90 || mid === 0x91) return 'NOx tutucu (sıra ' + (mid - 0x8F) + ')';
    if (mid === 0x98 || mid === 0x99) return 'NOx katalizörü (sıra ' + (mid - 0x97) + ')';
    if (mid === 0xA1) return 'Tekleme — genel';
    if (mid >= 0xA2 && mid <= 0xAD) return 'Tekleme — silindir ' + (mid - 0xA1);
    if (mid === 0xB0 || mid === 0xB1) return 'Partikül filtresi (sıra ' + (mid - 0xAF) + ')';
    return 'Monitör 0x' + P.h2(mid);
  }

  const TID_STD = {
    0x01: 'Zengin→fakir eşik voltajı', 0x02: 'Fakir→zengin eşik voltajı', 0x03: 'Geçiş süresi için alt voltaj',
    0x04: 'Geçiş süresi için üst voltaj', 0x05: 'Zengin→fakir geçiş süresi', 0x06: 'Fakir→zengin geçiş süresi',
    0x07: 'Test boyunca en düşük voltaj', 0x08: 'Test boyunca en yüksek voltaj', 0x09: 'Geçişler arası süre',
    0x0A: 'Sensör periyodu'
  };
  function tidName(mid, tid) {
    if (mid >= 0xA1 && mid <= 0xAD) {
      if (tid === 0x0B) return 'Tekleme sayısı (son 10 sürüş ortalaması)';
      if (tid === 0x0C) return 'Tekleme sayısı (son / şimdiki sürüş)';
    }
    if (mid >= 0x01 && mid <= 0x10 && TID_STD[tid]) return TID_STD[tid];
    return (tid >= 0x80 ? 'Üretici testi' : 'Test') + ' 0x' + P.h2(tid);
  }

  function uasValue(uas, raw) {
    let v = raw;
    if (uas >= 0x80 && v >= 0x8000) v -= 0x10000;
    const u = UAS[uas];
    if (!u) return { v, unit: '', known: false };
    const x = v * u[0] + (u[2] || 0);
    return { v: Math.round(x * 100000) / 100000, unit: u[1], known: true };
  }

  // d: [0x46, MID, TID, UAS, VH, VL, MINH, MINL, MAXH, MAXL, (MID, TID, ...)]
  function parseMode06(d) {
    const out = [];
    const b = d.slice(1);
    for (let i = 0; i + 9 <= b.length; i += 9) {
      const mid = b[i], tid = b[i + 1], uas = b[i + 2];
      const rv = W(b[i + 3], b[i + 4]), rmn = W(b[i + 5], b[i + 6]), rmx = W(b[i + 7], b[i + 8]);
      const s = x => (uas >= 0x80 && x >= 0x8000 ? x - 0x10000 : x);
      const val = uasValue(uas, rv), mn = uasValue(uas, rmn), mx = uasValue(uas, rmx);
      out.push({
        mid, tid, uas, midName: midName(mid), tidName: tidName(mid, tid),
        value: val.v, min: mn.v, max: mx.v, unit: val.unit, known: val.known,
        pass: s(rv) >= s(rmn) && s(rv) <= s(rmx)
      });
    }
    return out;
  }

  function misfireSummary(tests) {
    const cyl = {};
    let general = null;
    for (const t of tests) {
      if (t.mid === 0xA1) {
        general = general || {};
        if (t.tid === 0x0B) general.avg10 = t.value;
        if (t.tid === 0x0C) general.cur = t.value;
        continue;
      }
      if (t.mid < 0xA2 || t.mid > 0xAD) continue;
      const n = t.mid - 0xA1;
      const c = cyl[n] = cyl[n] || { cyl: n, avg10: null, cur: null };
      if (t.tid === 0x0B) c.avg10 = t.value;
      else if (t.tid === 0x0C) c.cur = t.value;
    }
    const list = Object.keys(cyl).map(k => cyl[k]).sort((a, b) => a.cyl - b.cyl);
    return { general, cylinders: list, any: list.some(c => (c.cur || 0) > 0 || (c.avg10 || 0) > 0) };
  }

  async function readMode06(elm, o) {
    o = o || {};
    await P.selectEngineObd(elm);
    const sup = new Set();
    for (const base of [0x00, 0x20, 0x40, 0x60, 0x80, 0xA0, 0xC0, 0xE0]) {
      if (base && !sup.has(base)) break;
      const r = await elm.request('06' + P.h2(base), { timeout: 4000 });
      const m = r.msgs.find(x => x.d[0] === 0x46 && x.d[1] === base && x.d.length >= 6);
      if (!m) break;
      for (let i = 0; i < 32; i++) if (m.d[2 + (i >> 3)] & (0x80 >> (i & 7))) sup.add(base + i + 1);
    }
    const mids = Array.from(sup).filter(x => x % 0x20 !== 0).sort((a, b) => a - b);
    const res = { ok: mids.length > 0, mids, tests: [], partial: false };
    if (!res.ok) return res;
    const want = o.onlyMisfire ? mids.filter(x => x >= 0xA1 && x <= 0xAD) : mids;
    for (const mid of want) {
      if (o.stop && o.stop()) break;
      const r = await elm.request('06' + P.h2(mid), { timeout: 5000 });
      for (const m of r.msgs) {
        if (m.d[0] !== 0x46 || m.d[1] !== mid) continue;
        if (m.partial) res.partial = true;
        res.tests.push(...parseMode06(m.d));
      }
      if (o.onProgress) o.onProgress(want.indexOf(mid) + 1, want.length);
    }
    res.misfire = misfireSummary(res.tests);
    res.failed = res.tests.filter(t => !t.pass).length;
    return res;
  }

  /* ---------- Mod 09: araç ve beyin bilgisi ---------- */
  const ascii = a => Array.from(a || []).map(b => (b >= 0x20 && b < 0x7F ? String.fromCharCode(b) : b === 0 ? '' : '·')).join('').trim();

  function split9(d, unit) {
    const rest = d.slice(2);
    let body = rest;
    if (rest.length >= 1 && (rest.length - 1) % unit === 0 && rest[0] === (rest.length - 1) / unit) body = rest.slice(1);
    else if (rest.length % unit !== 0) body = rest.slice(1);
    const out = [];
    for (let i = 0; i + unit <= body.length; i += unit) out.push(body.slice(i, i + unit));
    return out;
  }

  // Kıvılcım ateşlemeli motor kullanım içi performans takibi (IPT) sayaç sırası (J1979)
  const IPT_SPARK = [
    ['OBDCOND', 'OBD izleme koşulu sayacı'], ['IGNCNTR', 'Kontak sayacı'],
    ['CATCOMP1', ''], ['CATCOND1', 'Katalizör (sıra 1)'], ['CATCOMP2', ''], ['CATCOND2', 'Katalizör (sıra 2)'],
    ['O2SCOMP1', ''], ['O2SCOND1', 'Ön O2 sensörü (sıra 1)'], ['O2SCOMP2', ''], ['O2SCOND2', 'Ön O2 sensörü (sıra 2)'],
    ['EGRCOMP', ''], ['EGRCOND', 'EGR / VVT'], ['AIRCOMP', ''], ['AIRCOND', 'İkincil hava'],
    ['EVAPCOMP', ''], ['EVAPCOND', 'EVAP'], ['SO2SCOMP1', ''], ['SO2SCOND1', 'Arka O2 sensörü (sıra 1)'],
    ['SO2SCOMP2', ''], ['SO2SCOND2', 'Arka O2 sensörü (sıra 2)'],
    ['AFRICOMP1', ''], ['AFRICOND1', 'Hava/yakıt oranı (sıra 1)'], ['AFRICOMP2', ''], ['AFRICOND2', 'Hava/yakıt oranı (sıra 2)'],
    ['PFCOMP1', ''], ['PFCOND1', 'Partikül filtresi (sıra 1)'], ['PFCOMP2', ''], ['PFCOND2', 'Partikül filtresi (sıra 2)']
  ];

  function decodeIpt(vals) {
    const out = { obdcond: vals[0], igncntr: vals[1], ratios: [] };
    for (let i = 2; i + 1 < vals.length && i + 1 < IPT_SPARK.length; i += 2) {
      const comp = vals[i], cond = vals[i + 1];
      if (!comp && !cond) continue;
      out.ratios.push({ name: IPT_SPARK[i + 1][1], comp, cond, ratio: cond ? +(comp / cond).toFixed(3) : null });
    }
    return out;
  }

  async function info9(elm, type, unit) {
    const r = await elm.request('09' + type, { timeout: 5000 });
    const id = parseInt(type, 16);
    const m = r.msgs.find(x => x.d[0] === 0x49 && x.d[1] === id);
    return m ? { items: split9(m.d, unit), partial: !!m.partial } : null;
  }

  async function readEcuInfo(elm, tx, rx, label) {
    await elm.selectObd(tx, rx);
    const r0 = await elm.request('0900', { timeout: 4000 });
    const m0 = r0.msgs.find(x => x.d[0] === 0x49 && x.d[1] === 0x00 && x.d.length >= 6);
    if (!m0) return null;
    const bm = m0.d.length >= 7 ? m0.d.slice(3, 7) : m0.d.slice(2, 6);
    const sup = new Set();
    for (let i = 0; i < 32; i++) if (bm[i >> 3] & (0x80 >> (i & 7))) sup.add(i + 1);
    const out = { label, tx, rx, sup: Array.from(sup), vin: '', calid: [], cvn: [], name: '', ipt: null };
    if (sup.has(0x02)) {
      const v = await info9(elm, '02', 17);
      if (v && v.items.length) out.vin = ascii(v.items[0]);
    }
    if (sup.has(0x04)) {
      const c = await info9(elm, '04', 16);
      if (c) out.calid = c.items.map(ascii).filter(Boolean);
    }
    if (sup.has(0x06)) {
      const c = await info9(elm, '06', 4);
      if (c) out.cvn = c.items.map(x => P.toHex(x).replace(/ /g, ''));
    }
    if (sup.has(0x0A)) {
      const c = await info9(elm, '0A', 20);
      if (c && c.items.length) out.name = ascii(c.items[0]).replace(/\s*-\s*/, ' - ');
    }
    if (sup.has(0x08)) {
      const c = await info9(elm, '08', 2);
      if (c && c.items.length >= 2) out.ipt = decodeIpt(c.items.map(x => W(x[0], x[1])));
    }
    return out;
  }

  async function readVehicleInfo(elm, o) {
    o = o || {};
    const out = { ecus: [] };
    const eng = await readEcuInfo(elm, '7E0', '7E8', 'Motor beyni (7E0)');
    if (eng) out.ecus.push(eng);
    if (!o.engineOnly) {
      const tcu = await readEcuInfo(elm, '7E1', '7E9', 'EAT6 şanzıman (7E1)');
      if (tcu) out.ecus.push(tcu);
    }
    out.vin = (eng && eng.vin) || '';
    out.ok = out.ecus.length > 0;
    return out;
  }

  /* ---------- Hızlı okuma: tek istekte 6 PID'e kadar (ISO 15765-4) ----------
     Yalnızca veri uzunluğu kesin bilinen PID'ler birlikte istenir. Cevap tam olarak çözülemezse
     o tur tek tek okunur; iki kez üst üste başarısız olursa bu bağlantı boyunca kapatılır. */
  const PID_LEN = {};
  [[1, '04 05 06 07 08 09 0A 0B 0D 0E 0F 11 12 13 1C 1D 1E 2C 2D 2E 2F 30 33 45 46 47 48 49 4A 4B 4C 51 52 5A 5B 5C 61 62 8D 8E'],
    [2, '03 0C 10 14 15 16 17 18 19 1A 1B 1F 21 22 23 31 32 3C 3D 3E 3F 42 43 44 4D 4E 53 59 5D 5E 63 A2'],
    [4, '24 25 26 27 28 29 2A 2B 34 35 36 37 38 39 3A 3B 9D A4 A6']].forEach(([n, s]) => {
    s.split(' ').forEach(h => { PID_LEN[parseInt(h, 16)] = n; });
  });

  function splitMulti(d, wanted) {
    if (!d || d[0] !== 0x41) return null;
    const out = {};
    let i = 1, n = 0;
    while (i < d.length) {
      const pid = d[i], len = PID_LEN[pid];
      if (len == null || !wanted.has(pid) || out[pid]) return null;
      if (i + 1 + len > d.length) return null;
      out[pid] = d.slice(i + 1, i + 1 + len);
      i += 1 + len;
      n++;
    }
    return n ? out : null;
  }

  async function readPidsFast(elm, defs, o) {
    o = o || {};
    const res = {};
    const useMulti = o.multi !== false && elm.multiOk !== false;
    const batch = [], singles = [];
    for (const d of defs) {
      if (useMulti && !d.rawObd && PID_LEN[parseInt(d.pid, 16)] != null) batch.push(d); else singles.push(d);
    }
    const max = o.max || 6;
    for (let i = 0; i < batch.length; i += max) {
      if (o.stop && o.stop()) return res;
      const chunk = batch.slice(i, i + max);
      if (chunk.length === 1 || elm.multiOk === false) { singles.push(...chunk); continue; }
      const wanted = new Set(chunk.map(d => parseInt(d.pid, 16)));
      const r = await elm.request('01' + chunk.map(d => d.pid).join(''), { timeout: 3000 });
      let parsed = null;
      for (const m of r.msgs) {
        if (m.partial || m.d[0] !== 0x41) continue;
        parsed = splitMulti(m.d, wanted);
        if (parsed) break;
      }
      const cnt = parsed ? Object.keys(parsed).length : 0;
      if (cnt < 2) {
        elm.multiFail = (elm.multiFail || 0) + 1;
        if (elm.multiFail >= 2) elm.multiOk = false;
      } else { elm.multiFail = 0; elm.multiOk = true; }
      for (const d of chunk) {
        const data = parsed && parsed[parseInt(d.pid, 16)];
        if (!data) { singles.push(d); continue; }
        try { const v = d.f(data); if (v != null) res[d.key] = v; } catch (e) { /* bozuk veri */ }
      }
    }
    for (const d of singles) {
      if (o.stop && o.stop()) return res;
      const v = await P.readPid(elm, d);
      if (v != null) res[d.key] = v;
    }
    return res;
  }

  /* ---------- Kara kutu için hızlı durum: arıza lambası + bekleyen kodlar (motor beyni) ---------- */
  async function readMilFast(elm) {
    await P.selectEngineObd(elm);
    const d = await rawPid(elm, '01');
    if (!d || !d.length) return null;
    return { mil: !!(d[0] & 0x80), count: d[0] & 0x7F };
  }

  async function readPendingFast(elm) {
    await elm.selectFunctional();
    let r = await elm.request('07', { rx: null, rxFilter: P.isObdRx, timeout: 3000 });
    if (!r.msgs.length) {
      await P.selectEngineObd(elm);
      r = await elm.request('07', { timeout: 3000 });
    }
    const out = [];
    for (const m of r.msgs) {
      if (m.d[0] !== 0x47) continue;
      let d = m.d.slice(1);
      if (d.length % 2 === 1) d = d.slice(1);
      for (let i = 0; i + 1 < d.length; i += 2) if (d[i] || d[i + 1]) out.push(P.decode2(d[i], d[i + 1]));
    }
    return Array.from(new Set(out));
  }

  Object.assign(P, {
    decodeReadiness, readReadiness, readFreezeFrame, parseMode06, misfireSummary, readMode06, uasValue, midName, tidName,
    readVehicleInfo, decodeIpt, split9, PID_LEN, splitMulti, readPidsFast, readMilFast, readPendingFast, ascii9: ascii
  });
  if (typeof module !== 'undefined' && module.exports) module.exports = P;
})(typeof window !== 'undefined' ? window : globalThis);
