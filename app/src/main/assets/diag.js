'use strict';
/* PSA Teşhis — beyin listesi, arıza hafızası okuma/silme, OBD standart kodlar, canlı veri */
(function (G) {
  const P = G.PSA = G.PSA || {};

  // CAN tanı adresleri (istek:cevap). Kaynak: ludwig-v/arduino-psa-diag ECU_LIST
  P.ECUS = [
    { id: 'motor', name: 'Motor beyni', sub: 'Enjeksiyon', tx: '6A8', rx: '688' },
    { id: 'sanziman', name: 'Şanzıman', sub: 'EAT6 / AM6 otomatik', tx: '6A9', rx: '689' },
    { id: 'abs', name: 'ABS / ESP', sub: 'Fren ve denge kontrol', tx: '6AD', rx: '68D', critical: true },
    { id: 'airbag', name: 'Airbag', sub: 'Hava yastığı', tx: '744', rx: '644', critical: true },
    { id: 'bsi', name: 'BSI', sub: 'Ana elektrik / konfor beyni', tx: '752', rx: '652' },
    { id: 'gosterge', name: 'Gösterge paneli', sub: 'Kombine', tx: '75F', rx: '65F' },
    { id: 'direksiyon', name: 'Elektrikli direksiyon', sub: 'EPS', tx: '6B5', rx: '695', critical: true },
    { id: 'park', name: 'Park sensörü', sub: 'AAS', tx: '75D', rx: '65D' },
    { id: 'klima', name: 'Klima', sub: 'Otomatik klima', tx: '76D', rx: '66D' },
    { id: 'radyo', name: 'Radyo', sub: 'Ses sistemi', tx: '760', rx: '660' },
    { id: 'ekran', name: 'Ekran', sub: 'Çok fonksiyonlu ekran', tx: '765', rx: '665' },
    { id: 'multimedya', name: 'Multimedya', sub: 'Navigasyon / telematik', tx: '764', rx: '664' }
  ];

  // Standart OBD CAN (pin 6/14) üzerinden UDS 0x22 okunabilen modüller (ara kablo gerektirmez)
  P.OBD_DID_ECUS = [
    { id: 'obd_motor', name: 'Motor (OBD 7E0)', sub: '1.2 PureTech · Pin 6/14', tx: '7E0', rx: '7E8', obdCan: true },
    { id: 'obd_eat6', name: 'EAT6 Şanzıman (OBD 7E1)', sub: 'Aisin TF-71SC · Pin 6/14', tx: '7E1', rx: '7E9', obdCan: true }
  ];

  function findAnyEcu(id) {
    return P.ECUS.find(e => e.id === id) || P.OBD_DID_ECUS.find(e => e.id === id) || null;
  }

  const OBD_SRC = { '7E8': 'Motor', '7E9': 'Şanzıman', '7EA': 'Hibrit / diğer', '7EB': 'Diğer' };

  /* ---------- PSA beyni: arıza hafızası ---------- */

  async function openSession(elm, R) {
    const s = await elm.diag('1003');
    if (s.pos) { R.present = true; R.proto = 'UDS'; return; }
    if (s.any) R.present = true;
    const k = await elm.diag('10C0');
    if (k.pos) { R.present = true; R.proto = 'KWP'; return; }
    if (k.any) R.present = true;
    const k2 = await elm.diag('81');
    if (k2.pos) { R.present = true; R.proto = 'KWP'; return; }
    if (k2.any) R.present = true;
  }

  function parseUds(d) {
    // 59 02 <maske> [DTC_H DTC_M FTB DURUM] ...
    const out = [];
    for (let i = 3; i + 3 < d.length; i += 4) {
      const st = d[i + 3];
      if (!(st & 0xAF)) continue; // sadece "test tamamlanmadı" bitleri: arıza değil
      if (!d[i] && !d[i + 1] && !d[i + 2]) continue;
      out.push(P.mkDtc(d[i], d[i + 1], d[i + 2], st, 'UDS'));
    }
    return out;
  }

  function parseKwp(d) {
    // 57/58 <adet> [DTC_H DTC_L DURUM] ... (bazı beyinlerde 4 baytlık kayıt)
    const n = d[1], body = d.slice(2);
    const size = n > 0 && body.length === n * 4 ? 4 : 3;
    const out = [];
    for (let i = 0; i + size <= body.length; i += size) {
      const b = body.slice(i, i + size);
      if (!b[0] && !b[1]) continue;
      out.push(P.mkDtc(b[0], b[1], size === 4 ? b[2] : null, b[size - 1], 'KWP'));
    }
    return out;
  }

  async function readUds(elm, R) {
    for (const mask of ['FF', '2F', '09']) {
      const r = await elm.diag('1902' + mask);
      if (r.pos && r.pos[1] === 0x02) { R.partial = r.partial; return parseUds(r.pos); }
      if (r.nrc != null) R.lastNrc = r.nrc;
      if (r.nrc === 0x11 || !r.any) return null;
    }
    return null;
  }

  async function readKwp(elm, R) {
    for (const req of ['17FF00', '1802FF00', '1800FF00']) {
      const r = await elm.diag(req);
      if (r.pos) { R.partial = r.partial; return parseKwp(r.pos); }
      if (r.nrc != null) R.lastNrc = r.nrc;
    }
    return null;
  }

  async function readEcu(elm, ecu) {
    const R = { id: ecu.id, name: ecu.name, sub: ecu.sub, tx: ecu.tx, rx: ecu.rx, present: false, proto: null,
      dtcs: [], read: false, partial: false, error: null, lastNrc: null };
    if (!await elm.select(ecu.tx, ecu.rx)) {
      R.error = 'Adaptör bu adresi kabul etmedi (ATSH). Adaptör PSA beyinlerine erişemiyor.';
      return R;
    }
    await openSession(elm, R);
    if (!R.present) { R.error = 'Cevap yok'; return R; }
    let list = null;
    if (R.proto !== 'KWP') {
      list = await readUds(elm, R);
      if (list) R.proto = 'UDS';
    }
    if (!list) {
      list = await readKwp(elm, R);
      if (list) R.proto = 'KWP';
    }
    if (!list) {
      R.error = 'Beyin cevap verdi ama arıza hafızası okunamadı' + (R.lastNrc != null ? ' — ' + P.nrcText(R.lastNrc) : '');
      return R;
    }
    R.read = true;
    R.dtcs = list;
    return R;
  }

  async function clearEcu(elm, ecu, proto) {
    if (!await elm.select(ecu.tx, ecu.rx)) return { ok: false, msg: 'Adres ayarlanamadı' };
    if (proto === 'KWP') {
      const s = await elm.diag('10C0');
      if (!s.pos) await elm.diag('81');
      const r = await elm.diag('14FF00');
      if (r.pos) return { ok: true };
      return { ok: false, msg: r.nrc != null ? 'Beyin reddetti: ' + P.nrcText(r.nrc) : 'Cevap yok' };
    }
    await elm.diag('1003');
    const r = await elm.diag('14FFFFFF');
    if (r.pos) return { ok: true };
    return { ok: false, msg: r.nrc != null ? 'Beyin reddetti: ' + P.nrcText(r.nrc) : 'Cevap yok' };
  }

  /* ---------- Standart OBD (mod 03 / 07 / 0A) ---------- */

  async function readObdCodes(elm) {
    await elm.selectFunctional();
    const out = {};
    for (const [mode, key] of [['03', 'kayitli'], ['07', 'bekleyen'], ['0A', 'kalici']]) {
      const r = await elm.request(mode, { rx: null, rxFilter: P.isObdRx, timeout: 7000 });
      const want = parseInt(mode, 16) + 0x40;
      const list = [];
      let answered = false;
      for (const m of r.msgs) {
        if (m.d[0] !== want) continue;
        answered = true;
        let d = m.d.slice(1);
        if (d.length % 2 === 1) d = d.slice(1); // CAN'de ilk bayt kod sayısı
        for (let i = 0; i + 1 < d.length; i += 2) {
          if (!d[i] && !d[i + 1]) continue;
          const code = P.decode2(d[i], d[i + 1]);
          list.push({ code, desc: P.describe(code), hint: P.hintFor ? P.hintFor(code) : '', src: OBD_SRC[m.h] || (m.h || 'Motor') });
        }
      }
      out[key] = list;
      out[key + 'Ok'] = answered;
    }
    return out;
  }

  async function clearObd(elm) {
    await elm.selectFunctional();
    const r = await elm.request('04', { rx: null, rxFilter: P.isObdRx, timeout: 7000 });
    return r.msgs.some(m => m.d[0] === 0x44);
  }

  function parseVinMsgs(msgs) {
    for (const m of msgs || []) {
      if (m.partial || !m.d || m.d[0] !== 0x49 || m.d[1] !== 0x02) continue;
      const rest = m.d.slice(2);
      const body = (rest.length >= 18 && rest[0] === 0x01) || rest.length > 17 ? rest.slice(1) : rest;
      const s = body.filter(b => b >= 0x20 && b < 0x7F).map(b => String.fromCharCode(b)).join('').trim();
      if (s.length >= 11) return s;
    }
    return '';
  }

  async function readVin(elm) {
    await selectEngineObd(elm);
    const rp = await elm.request('0902', { timeout: 6000 });
    const v1 = parseVinMsgs(rp.msgs);
    if (v1) return v1;
    await elm.selectFunctional();
    const rf = await elm.request('0902', { rx: null, rxFilter: P.isObdRx, timeout: 7000 });
    return parseVinMsgs(rf.msgs);
  }

  async function readMil(elm) {
    await elm.selectFunctional();
    const r = await elm.request('0101', { rx: null, rxFilter: P.isObdRx, timeout: 6000 });
    for (const m of r.msgs) {
      if (m.d[0] === 0x41 && m.d[1] === 0x01 && m.d.length >= 3) return { mil: !!(m.d[2] & 0x80), count: m.d[2] & 0x7F };
    }
    return null;
  }

  /* ---------- Canlı veri (motor & EAT6 beyni, standart PID) ---------- */

  async function selectEngineObd(elm) {
    return elm.selectObd('7E0', '7E8');
  }

  async function selectTcuObd(elm) {
    return elm.selectObd('7E1', '7E9');
  }

  /* Standart OBD cevap verdiği halde hiçbir PSA beyni cevap vermediyse: tanı hattı OBD pin 3/8'de, ELM327 6/14'te */
  function psaBlocked(scan) {
    const obdOk = scan.obd && (scan.obd.kayitliOk || scan.obd.bekleyenOk);
    return !!obdOk && scan.ecus.length > 0 && scan.ecus.every(e => !e.present);
  }

  async function obdQuery(elm, pid) {
    let cmd = '01' + pid;
    if (elm.countOk === null) {
      const r = await elm.request(cmd + '1', { timeout: 3000 });
      const ok = r.msgs.some(m => m.d[0] === 0x41 && m.d[1] === parseInt(pid, 16));
      elm.countOk = ok;
      if (ok) return r;
      return elm.request(cmd, { timeout: 3000 });
    }
    return elm.request(cmd + (elm.countOk ? '1' : ''), { timeout: 3000 });
  }

  async function supportedPids(elm, tx, rx) {
    if (tx) await elm.selectObd(tx, rx || null);
    else await selectEngineObd(elm);
    const sup = new Set();
    for (const base of [0x00, 0x20, 0x40, 0x60, 0x80, 0xA0, 0xC0]) {
      if (base && !sup.has(base)) break;
      const r = await obdQuery(elm, P.h2(base));
      const m = r.msgs.find(x => x.d[0] === 0x41 && x.d[1] === base && x.d.length >= 6);
      if (!m) break;
      for (let i = 0; i < 32; i++) if (m.d[2 + (i >> 3)] & (0x80 >> (i & 7))) sup.add(base + i + 1);
    }
    return sup;
  }

  async function readPid(elm, def) {
    const id = parseInt(def.pid, 16);
    const r = await obdQuery(elm, def.pid);
    const minLen = def.rawObd ? 3 : 2 + (def.n || 1);
    const m = r.msgs.find(x => x.d[0] === 0x41 && x.d[1] === id && x.d.length >= minLen);
    if (!m) return null;
    try { return def.f(m.d.slice(2)); } catch (e) { return null; }
  }

  /* ---------- PSA özel değerler (üretici tanımlayıcıları, sadece okuma) ----------
     UDS 0x22 (ReadDataByIdentifier, 2 baytlık DID) / KWP 0x21 (ReadDataByLocalIdentifier, 1 bayt).
     PSA bu tabloları yayınlamıyor: tarayıcı cevap veren tanımlayıcıları bulur, değeri ham veya ölçekli gösterir. */

  const didHex = (did, proto) => proto === 'KWP' ? P.h2(did) : ('000' + did.toString(16).toUpperCase()).slice(-4);

  async function selectTarget(elm, ecu) {
    return ecu.obdCan ? elm.selectObd(ecu.tx, ecu.rx) : elm.select(ecu.tx, ecu.rx);
  }

  async function readDid(elm, ecu, did, proto) {
    if (!ecu || !await selectTarget(elm, ecu)) return { ok: false, err: 'adres' };
    const req = (proto === 'KWP' ? '21' : '22') + didHex(did, proto);
    const r = await elm.diag(req);
    if (r.pos) {
      const skip = proto === 'KWP' ? 2 : 3; // 61 id ... | 62 hi lo ...
      return { ok: true, data: r.pos.slice(skip), partial: r.partial };
    }
    return { ok: false, nrc: r.nrc, none: !r.any };
  }

  // Ham veriyi sayıya çevir: 1-4 bayt büyük-uçlu işaretsiz
  function rawNumber(data) {
    if (!data || !data.length || data.length > 4) return null;
    let v = 0;
    for (const b of data) v = v * 256 + b;
    return v;
  }

  // Özel ölçekli DID hesaplama: (ham * scale) + offset
  function scaleDid(data, cfg) {
    if (!data || !data.length) return null;
    cfg = cfg || {};
    const start = Math.max(0, cfg.byteStart | 0);
    const len = cfg.byteLen ? Math.min(4, Math.max(1, cfg.byteLen | 0)) : Math.min(4, data.length - start);
    const slice = data.slice(start, start + len);
    if (!slice.length) return null;
    let v = 0;
    for (const b of slice) v = v * 256 + b;
    if (cfg.signed) {
      const max = Math.pow(2, slice.length * 8);
      if (v >= max / 2) v -= max;
    }
    const sc = (cfg.scale != null && cfg.scale !== '' && isFinite(+cfg.scale)) ? +cfg.scale : 1;
    const off = (cfg.offset != null && cfg.offset !== '' && isFinite(+cfg.offset)) ? +cfg.offset : 0;
    const res = v * sc + off;
    const dec = cfg.dec != null ? cfg.dec : (Math.abs(sc) < 1 ? 2 : 1);
    return +res.toFixed(Math.min(4, Math.max(0, dec)));
  }

  async function detectProto(elm, ecu) {
    if (!ecu || !await selectTarget(elm, ecu)) return { error: 'Adaptör adresi kabul etmedi' };
    const s = await elm.diag('3E00');
    if (s.pos) return { proto: 'UDS' };
    const k = await elm.diag('3E');
    if (k.pos) return { proto: 'KWP' };
    if (s.nrc != null || k.nrc != null || s.any || k.any) return { proto: 'UDS' };
    return { error: 'Beyin cevap vermedi' };
  }

  /* Aralık tarama. ranges: [[başlangıç, bitiş], ...]. o.onProgress(i, total, found), o.stop() true dönerse durur */
  async function scanDids(elm, ecu, ranges, o) {
    o = o || {};
    const out = { proto: null, found: [], session: false, error: null, stopped: false };
    const d = await detectProto(elm, ecu);
    if (d.error) { out.error = d.error; return out; }
    out.proto = d.proto;
    if (out.proto === 'KWP') ranges = [[0x00, 0xFF]];
    const total = ranges.reduce((a, r) => a + (r[1] - r[0] + 1), 0);
    let i = 0, sinceTp = 0;
    for (const [start, end] of ranges) {
      for (let did = start; did <= end; did++) {
        if (o.stop && o.stop()) { out.stopped = true; return out; }
        let r = await readDid(elm, ecu, did, out.proto);
        if (!r.ok && (r.nrc === 0x7F || r.nrc === 0x22 || r.nrc === 0x33) && !out.session) {
          // Varsayılan oturumda izin yok: genişletilmiş oturum aç ve tekrar dene
          const se = await elm.diag(out.proto === 'KWP' ? '10C0' : '1003');
          if (se.pos) { out.session = true; r = await readDid(elm, ecu, did, out.proto); }
        }
        if (r.ok) out.found.push({ did, hex: didHex(did, out.proto), data: r.data, partial: r.partial });
        if (out.session && ++sinceTp >= 25) { sinceTp = 0; await elm.diag(out.proto === 'KWP' ? '3E' : '3E00'); }
        i++;
        if (o.onProgress) o.onProgress(i, total, out.found.length);
      }
    }
    return out;
  }

  // C4 B7 1.2 PureTech / EAT6 / BSI hazır UDS 0x22 aday sensör şablonları
  P.PSA_DID_LIB = [
    { id: 'pt_oil_p', ecu: 'obd_motor', proto: 'UDS', hex: 'D40A', name: 'Motor yağ basıncı (gerçek)', unit: 'bar', byteStart: 0, byteLen: 2, scale: 0.001, offset: 0, dec: 2, min: 0, max: 6, warnLo: 1.1, note: 'Pin 6/14 · 7E0 UDS aday şablonu' },
    { id: 'pt_oil_t', ecu: 'obd_motor', proto: 'UDS', hex: 'D40B', name: 'Motor yağ basıncı (hedef)', unit: 'bar', byteStart: 0, byteLen: 2, scale: 0.001, offset: 0, dec: 2, min: 0, max: 6, note: 'Pin 6/14 · 7E0 UDS aday şablonu' },
    { id: 'pt_oil_lvl', ecu: 'obd_motor', proto: 'UDS', hex: 'D412', name: 'Karter yağ seviyesi', unit: '%', byteStart: 0, byteLen: 1, scale: 1, offset: 0, dec: 0, min: 0, max: 100, warnLo: 25, note: 'Pin 6/14 · 7E0 UDS aday şablonu' },
    { id: 'eat6_atf', ecu: 'obd_eat6', proto: 'UDS', hex: 'D401', name: 'EAT6 şanzıman yağı sıcaklığı', unit: '°C', byteStart: 0, byteLen: 1, scale: 1, offset: -40, dec: 0, min: 0, max: 135, warnHi: 118, note: 'Pin 6/14 · 7E1 UDS aday şablonu' },
    { id: 'eat6_sel', ecu: 'obd_eat6', proto: 'UDS', hex: 'D402', name: 'EAT6 vites konum kodu', unit: '', byteStart: 0, byteLen: 2, scale: 1, offset: 0, dec: 0, min: 0, max: 10, note: 'Pin 6/14 · 7E1 UDS aday şablonu' },
    { id: 'psa_oil_p', ecu: 'motor', proto: 'UDS', hex: 'D40A', name: 'Motor yağ basıncı (PSA 6A8)', unit: 'bar', byteStart: 0, byteLen: 2, scale: 0.001, offset: 0, dec: 2, min: 0, max: 6, warnLo: 1.1, note: 'Pin 3/8 PSA tanı hattı' },
    { id: 'bsi_soc', ecu: 'bsi', proto: 'UDS', hex: 'D410', name: 'BSI akü şarj durumu (IBS)', unit: '%', byteStart: 0, byteLen: 1, scale: 1, offset: 0, dec: 0, min: 0, max: 100, warnLo: 35, note: 'Pin 3/8 · BSI 752' },
    { id: 'bsi_btmp', ecu: 'bsi', proto: 'UDS', hex: 'D411', name: 'BSI akü sıcaklığı (IBS)', unit: '°C', byteStart: 0, byteLen: 1, scale: 1, offset: -40, dec: 0, min: -20, max: 80, warnHi: 60, note: 'Pin 3/8 · BSI 752' }
  ];

  Object.assign(P, { findAnyEcu, readEcu, clearEcu, psaBlocked, readObdCodes, clearObd, readVin, readMil, supportedPids, readPid, obdQuery, selectEngineObd, selectTcuObd, parseUds, parseKwp, readDid, scanDids, detectProto, rawNumber, scaleDid, didHex, parseVinMsgs });
  if (typeof module !== 'undefined' && module.exports) module.exports = P;
})(typeof window !== 'undefined' ? window : globalThis);
