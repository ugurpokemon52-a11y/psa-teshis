'use strict';
/* PSA Teşhis — demo modu: ELM327 adaptörü ve PSA aracını taklit eder (gerçek ELM metin biçimiyle).
   opt.drive: 100 sn'lik sürüş döngüsü (rölanti → hızlanma → 120 km/s seyir → fren → rölanti)
   opt.obdDtc: motor beyninde kayıtlı P0524 + donmuş kare */
(function (G) {
  const P = G.PSA = G.PSA || {};
  const h2 = n => (n & 0xFF).toString(16).toUpperCase().padStart(2, '0');
  const fromHex = s => { const o = []; for (let i = 0; i + 1 < s.length; i += 2) o.push(parseInt(s.substr(i, 2), 16)); return o; };
  const eq = (a, s) => a.map(h2).join('') === s;
  const asc = (s, n) => { const o = s.split('').map(c => c.charCodeAt(0)); while (o.length < n) o.push(0); return o.slice(0, n); };
  const w16 = v => [(v >> 8) & 0xFF, v & 0xFF];
  const VIN = 'VF7NC5GZTFY000000';

  function makeCar() {
    return {
      // Motor: UDS. P0524 geçmiş, P0016 geçmiş, bir de "test tamamlanmadı" kaydı (listelenmemeli)
      '6A8': { rx: '688', proto: 'UDS', dtc: [[0x05, 0x24, 0x00, 0x28], [0x00, 0x16, 0x64, 0x2C], [0x01, 0x35, 0x00, 0x50]] },
      // Şanzıman: KWP
      '6A9': { rx: '689', proto: 'KWP', dtc: [[0x07, 0x15, 0x20]] },
      '6AD': { rx: '68D', proto: 'UDS', dtc: [] },
      // Airbag: FF maskesini reddeder, 2F ile okunur
      '744': { rx: '644', proto: 'UDS', dtc: [], rejectFF: true },
      // BSI: gösterge ile iletişim kaybı (geçmiş)
      '752': { rx: '652', proto: 'UDS', dtc: [[0xC1, 0x55, 0x87, 0x2C]] },
      '75F': { rx: '65F', proto: 'UDS', dtc: [] }
    };
  }

  // Mod 06 test kaydı: MID TID UAS değer min maks (9 bayt)
  const T6 = (mid, tid, uas, v, mn, mx) => [mid, tid, uas, ...w16(v), ...w16(mn), ...w16(mx)];

  class SimElm {
    constructor(onData, opt) {
      opt = opt || {};
      this.onData = onData;
      this.echo = true; this.hdrOn = false; this.spaces = true;
      this.sh = '7DF'; this.cra = null;
      this.fcSupported = opt.fcSupported !== false;
      this.fcUserBroken = !!opt.fcUserBroken; // mod 1 'OK' der ama çalışmaz (senin adaptör)
      this.psaBlocked = !!opt.psaBlocked;     // PSA tanı hattı pin 3/8'de: üretici adresleri cevap vermez
      this.drive = !!opt.drive;
      this.obdDtc = !!opt.obdDtc;
      this.tcuPending = opt.tcuPending || null;
      this.warmupAt = 0;
      this.multi = opt.multi !== false;       // tek istekte çoklu PID desteği
      this.engine = 'run';
      this.hold = null;                       // demo sağlık analizi: 'idle' rölantide, 'rev' 2500 devirde sabit
      this.crankAt = 0;
      this.fcMode = '0';
      this.car = makeCar();
      this.delay = opt.delay == null ? 25 : opt.delay;
      this.t0 = Date.now();
    }

    send(cmd) {
      const out = this.handle(String(cmd).trim().toUpperCase());
      setTimeout(() => this.onData(out + '\r\r>'), this.delay + Math.random() * this.delay);
    }

    // Demo akü ve termostat testi için yardımcılar
    engineOff() { this.engine = 'off'; }
    crank() { this.crankAt = Date.now(); this.engine = 'run'; this.t0 = Date.now(); }
    startWarmup() { this.warmupAt = Date.now(); this.engine = 'run'; }
    stopWarmup() { this.warmupAt = 0; }

    handle(c) {
      const echo = this.echo ? c + '\r' : '';
      const s = c.replace(/\s/g, '');
      if (s.startsWith('AT')) return echo + this.at(s.slice(2));
      if (!/^[0-9A-F]+$/.test(s)) return echo + '?';
      const data = s.length % 2 === 1 ? s.slice(0, -1) : s;
      let resps = this.route(fromHex(data));
      if (this.cra) resps = resps.filter(r => r.h === this.cra);
      if (!resps.length) return echo + 'NO DATA';
      const lines = [];
      for (const r of resps) lines.push(...this.frames(r.h, r.d));
      return echo + lines.join('\r');
    }

    rv() {
      if (!this.drive) return '12.6V';
      const ms = Date.now() - this.crankAt;
      if (this.crankAt && ms < 1600) {
        const v = ms < 200 ? 12.4 - ms / 200 * 2.2 : 10.2 + (ms - 200) / 1400 * 0.9 + Math.random() * 0.15;
        return v.toFixed(1) + 'V';
      }
      if (this.engine === 'off') return (12.5 + Math.random() * 0.05).toFixed(1) + 'V';
      return (14.1 + Math.random() * 0.1).toFixed(1) + 'V';
    }

    at(a) {
      if (a === 'Z') { this.echo = true; this.hdrOn = false; this.sh = '7DF'; this.cra = null; return '\r\rELM327 v1.5'; }
      if (a === 'I') return 'ELM327 v1.5';
      if (a === 'RV') return this.rv();
      if (a === 'DP') return 'ISO 15765-4 (CAN 11/500)';
      if (a === 'E0') { this.echo = false; return 'OK'; }
      if (a === 'H1') { this.hdrOn = true; return 'OK'; }
      if (a === 'H0') { this.hdrOn = false; return 'OK'; }
      if (a === 'S0') { this.spaces = false; return 'OK'; }
      if (a === 'S1') { this.spaces = true; return 'OK'; }
      if (a.startsWith('SH')) { this.sh = a.slice(2); return 'OK'; }
      if (a === 'CRA') { this.cra = null; return 'OK'; }
      if (a.startsWith('CRA')) { this.cra = a.slice(3); return 'OK'; }
      if (a.startsWith('FCSM')) { if (!this.fcSupported) return '?'; this.fcMode = a.slice(4); return 'OK'; }
      if (a.startsWith('FC')) return this.fcSupported ? 'OK' : '?';
      return 'OK';
    }

    fmt(h, bytes) {
      const b = bytes.map(h2);
      if (!this.hdrOn) return this.spaces ? b.join(' ') : b.join('');
      return this.spaces ? h + ' ' + b.join(' ') : h + b.join('');
    }

    frames(h, d) {
      const pad = a => { const x = a.slice(); while (x.length < 8) x.push(0x55); return x; };
      if (d.length <= 7) return [this.fmt(h, pad([d.length, ...d]))];
      const out = [this.fmt(h, [0x10 | (d.length >> 8), d.length & 0xFF, ...d.slice(0, 6)])];
      const obd = this.sh === '7DF' || this.sh === '7E0' || this.sh === '7E1';
      if (!this.fcSupported && !obd) return out; // yanlış akış kontrolü: devamı gelmez
      if (this.fcUserBroken && this.fcMode === '1') return out;
      let sn = 1;
      for (let i = 6; i < d.length; i += 7) { out.push(this.fmt(h, pad([0x20 | (sn & 0x0F), ...d.slice(i, i + 7)]))); sn++; }
      return out;
    }

    route(req) {
      if (this.sh === '7DF') return this.obd(req, true);
      if (this.sh === '7E0') {
        if (req[0] === 0x3E || req[0] === 0x10 || req[0] === 0x22) return this.obdUds(req, '7E8', 'motor');
        return this.obd(req, false);
      }
      if (this.sh === '7E1') {
        if (req[0] === 0x3E || req[0] === 0x10 || req[0] === 0x22) return this.obdUds(req, '7E9', 'eat6');
        if (req[0] === 0x07) return [{ h: '7E9', d: this.tcuPending ? [0x47, 0x01, ...this.tcuPending] : [0x47, 0x00] }];
        if (req[0] === 0x09) return this.tcu9(req);
        return [];
      }
      const e = this.car[this.sh];
      if (!e || this.psaBlocked) return [];
      const R = d => [{ h: e.rx, d }];
      const sid = req[0];
      if (e.proto === 'UDS') {
        if (eq(req, '1003')) return R([0x50, 0x03, 0x00, 0x32, 0x01, 0xF4]);
        if (eq(req, '3E00')) return R([0x7E, 0x00]);
        if (sid === 0x19 && req[1] === 0x02) {
          if (e.rejectFF && req[2] === 0xFF) return R([0x7F, 0x19, 0x31]);
          const out = [0x59, 0x02, 0xFF];
          for (const x of e.dtc) if (x[3] & req[2]) out.push(...x);
          return R(out);
        }
        if (eq(req, '14FFFFFF')) { e.dtc = []; return [{ h: e.rx, d: [0x7F, 0x14, 0x78] }, { h: e.rx, d: [0x54] }]; }
        if (sid === 0x22 && req.length === 3) {
          const did = req[1] * 256 + req[2];
          const t = (Date.now() - this.t0) / 1000;
          const v = this.did(did, t);
          return v ? R([0x62, req[1], req[2], ...v]) : R([0x7F, 0x22, 0x31]);
        }
        return R([0x7F, sid, 0x11]);
      }
      if (eq(req, '10C0')) return R([0x50, 0xC0]);
      if (eq(req, '3E')) return R([0x7E]);
      if (eq(req, '17FF00')) { const out = [0x57, e.dtc.length]; for (const x of e.dtc) out.push(...x); return R(out); }
      if (eq(req, '14FF00')) { e.dtc = []; return R([0x54, 0xFF, 0x00]); }
      if (sid === 0x21 && req.length === 2) {
        if (req[1] === 0x05) return R([0x61, 0x05, 40 + 78]);
        return R([0x7F, 0x21, 0x12]);
      }
      return R([0x7F, sid, 0x12]);
    }

    // Demo: OBD pin 6/14 üzerinden UDS 0x22 (Motor 7E0 & EAT6 7E1)
    obdUds(req, rx, kind) {
      const R = d => [{ h: rx, d }];
      if (eq(req, '3E00')) return R([0x7E, 0x00]);
      if (eq(req, '1003')) return R([0x50, 0x03, 0x00, 0x32, 0x01, 0xF4]);
      if (req[0] === 0x22 && req.length === 3) {
        const did = req[1] * 256 + req[2];
        const t = (Date.now() - this.t0) / 1000;
        if (kind === 'motor') {
          const s = this.state(t);
          const op = Math.round(this.drive ? 900 + s.rpm * 0.62 + 60 * Math.sin(t) : 2600 + 250 * Math.sin(t)); // mbar
          if (did === 0xD40A) return R([0x62, req[1], req[2], op >> 8, op & 0xFF]);
          if (did === 0xD40B) return R([0x62, req[1], req[2], 0x0B, 0xB8]);
          if (did === 0xD412) return R([0x62, req[1], req[2], 0x63]);
          if (did === 0xF190) return R([0x62, req[1], req[2], ...asc(VIN, 17)]);
        } else if (kind === 'eat6') {
          const atf = 40 + Math.round(76 + 2 * Math.sin(t * 0.2)); // EAT6 yağ sıcaklığı (~76°C)
          if (did === 0xD401) return R([0x62, req[1], req[2], atf]);
          if (did === 0xD402) return R([0x62, req[1], req[2], 0x00, 0x01]); // Vites P/N/1
        }
        return R([0x7F, 0x22, 0x31]);
      }
      return R([0x7F, req[0], 0x11]);
    }

    // Demo: motor ve BSI beyninde birkaç üretici tanımlayıcısı (gerçek PSA numaraları değil)
    did(did, t) {
      if (this.sh === '752') {
        if (did === 0xD410) return [84];      // %84 IBS SOC
        if (did === 0xD411) return [40 + 26]; // 26 °C akü sıcaklığı
        return null;
      }
      if (this.sh !== '6A8') return null;
      const op = Math.round(2600 + 250 * Math.sin(t)); // mbar
      if (did === 0xD40A) return [op >> 8, op & 0xFF];
      if (did === 0xD40B) return [0x0B, 0xB8];
      if (did === 0xD412) return [0x63];
      if (did === 0xF190) return asc(VIN, 17);
      return null;
    }

    // Aracın anlık durumu. drive kapalıysa sabit rölanti (testler bunu bekler)
    state(t) {
      const idle = { rpm: 820 + Math.round(35 * Math.sin(t)), spd: 0, load: 0.22 + 0.04 * Math.sin(t * 0.8), thr: 0.14 + 0.02 * Math.sin(t), map: 34 + Math.round(5 * Math.sin(t * 0.9)), adv: 16 + 2 * Math.sin(t) };
      if (this.drive && this.engine === 'off') return { rpm: 0, spd: 0, load: 0, thr: 0, map: 101, adv: 0, off: true };
      if (this.hold === 'rev') return { rpm: 2500 + Math.round(40 * Math.sin(t * 1.3)), spd: 0, load: 0.3, thr: 0.18, map: 48 + Math.round(3 * Math.sin(t)), adv: 28 };
      if (!this.drive || this.hold === 'idle') return idle;
      const c = t % 100;
      const K = [118, 68, 45, 34, 26, 21]; // devir / (km/s), vitese göre
      if (c < 25 || c >= 73) return idle;
      if (c < 43) {
        const spd = 130 * (1 - Math.exp(-(c - 25) / 6.5));
        let g = 0;
        while (g < 5 && spd * K[g] > 5300) g++;
        return { rpm: Math.round(Math.max(2200, spd * K[g])), spd: Math.round(spd), load: 0.9, thr: 0.86, map: 195 + Math.round(8 * Math.sin(t * 3)), adv: 6 };
      }
      if (c < 65) {
        const spd = 120 + Math.round(Math.sin(t * 0.7));
        return { rpm: spd * 21, spd, load: 0.45, thr: 0.22, map: 92 + Math.round(4 * Math.sin(t)), adv: 24 };
      }
      const spd = Math.max(0, Math.round(120 * (1 - (c - 65) / 8)));
      return { rpm: Math.max(900, spd * 21), spd, load: 0.05, thr: 0, map: 22, adv: 10 };
    }

    pidData(pid, t) {
      const s = this.state(t);
      const rpm = s.rpm;
      const cat = (s.off ? 300 : 470 + Math.round(12 * Math.sin(t * 0.4))) * 10;
      const maf = Math.round((s.off ? 0 : Math.max(3, rpm * s.load * 0.0175)) * 100);
      const front = s.off ? 0.1 : 0.45 + 0.38 * Math.sin(t * 7.3);
      const tq = s.off ? 125 : 125 + Math.round(s.load * 92);
      const drive = this.drive;
      let ectDemo = 88 + 2 * Math.sin(t * 0.25);
      let eotDemo = 92 + 2 * Math.sin(t * 0.2);
      if (this.warmupAt) {
        const wt = Math.max(0, (Date.now() - this.warmupAt) / 1000);
        if (wt < 120) {
          if (wt < 22) ectDemo = 32 + wt * (64 / 22);
          else if (wt < 30) ectDemo = 96 - (wt - 22) * (5 / 8); // termostat açılma düşüşü
          else ectDemo = 91 + Math.sin(wt * 0.3) * 1.2;
          eotDemo = Math.min(94, 30 + wt * 0.72);
        } else this.warmupAt = 0;
      }
      const v = {
        0x00: [0xBE, 0x3F, 0xB8, 0x13],
        0x20: drive ? [0xA0, 0x07, 0xA0, 0x11] : [0x80, 0x07, 0xA0, 0x11],
        0x40: drive ? [0xFE, 0xD0, 0x00, 0x11] : [0xFE, 0xD0, 0x00, 0x10],
        0x60: drive ? [0xE0, 0x00, 0x00, 0x00] : null,
        0x01: [this.obdDtc ? 0x81 : 0x00, 0x07, 0xE5, 0x00], 0x03: [0x02, 0x00],
        0x04: [Math.round(255 * s.load)],
        0x05: [40 + Math.round(ectDemo)],
        0x06: [128 + Math.round(2 + 2 * Math.sin(t * 0.6))], 0x07: [128 - 3],
        0x0B: [s.map],
        0x0C: [(rpm * 4) >> 8, (rpm * 4) & 0xFF], 0x0D: [s.spd],
        0x0E: [Math.round(64 * 2 + s.adv * 2)], 0x0F: [40 + 24],
        0x10: [maf >> 8, maf & 0xFF], 0x11: [Math.round(255 * s.thr)],
        0x14: [Math.round(Math.max(0, front) * 200), 128], 0x15: [132 + Math.round(3 * Math.sin(t * 0.3)), 128],
        0x1C: [6], 0x1F: [0x01, 0x2C + (Math.floor(t) & 0xFF)],
        0x21: [0x00, 0x00], 0x23: [0x0F, 0xA0], 0x2E: [Math.round(255 * 0.16)],
        0x2F: [148], 0x30: [12], 0x31: [0x01, 0x40], 0x33: [101],
        0x3C: [cat >> 8, cat & 0xFF],
        0x41: [0x00, 0x07, 0xE5, 0x24],
        0x42: [0x37, 0x8C], 0x43: [0x00, Math.round(255 * 0.24)], 0x44: [0x80, 0x00],
        0x45: [Math.round(255 * 0.08)], 0x46: [40 + 14], 0x47: [Math.round(255 * 0.14)],
        0x49: [Math.round(255 * Math.max(0.15, s.thr))], 0x4A: [Math.round(255 * 0.08)], 0x4C: [Math.round(255 * 0.14)],
        0x5C: [40 + Math.round(eotDemo)],
        0x61: drive ? [tq + 2] : null, 0x62: drive ? [tq] : null, 0x63: drive ? [0x00, 0xE6] : null
      }[pid];
      return v || null;
    }

    obd(req, functional) {
      const E = d => ({ h: '7E8', d });
      const T = d => ({ h: '7E9', d });
      const t = (Date.now() - this.t0) / 1000;
      const m = req[0], pid = req[1];
      if (m === 0x03) return [E(this.obdDtc ? [0x43, 0x01, 0x05, 0x24] : [0x43, 0x00]), T([0x43, 0x00])];
      if (m === 0x07) {
        const out = [E([0x47, 0x00])];
        if (functional && this.tcuPending) out.push(T([0x47, 0x01, ...this.tcuPending]));
        return out;
      }
      if (m === 0x0A) return [E([0x4A, 0x00])];
      if (m === 0x04) { this.obdDtc = false; return [E([0x44])]; }
      if (m === 0x02) return this.mode02(req).map(E);
      if (m === 0x06) { const d = this.mode06(pid); return d ? [E(d)] : []; }
      if (m === 0x09) {
        const out = [];
        const e = this.eng9(pid);
        if (e) out.push(E(e));
        if (functional && pid !== 0x02) { const x = this.tcu9data(pid); if (x) out.push(T(x)); }
        return out;
      }
      if (m !== 0x01) return [];
      if (req.length > 2) {
        if (!this.multi) { const d = this.pidData(pid, t); return d ? [E([0x41, pid, ...d])] : []; }
        const out = [0x41];
        for (const p of req.slice(1, 7)) { const d = this.pidData(p, t); if (d) out.push(p, ...d); }
        return out.length > 1 ? [E(out)] : [];
      }
      const v = this.pidData(pid, t);
      return v ? [E([0x41, pid, ...v])] : [];
    }

    // Mod 02 donmuş kare (kare no 00). Kayıtlı kod yoksa sadece PID 02 = 0000
    mode02(req) {
      const pid = req[1];
      const frame = req.length >= 3;
      const R = d => [[0x42, pid].concat(frame ? [0x00] : [], d)];
      const ff = this.obdDtc ? {
        0x00: [0x7E, 0x3E, 0x80, 0x01], 0x20: [0x00, 0x00, 0x00, 0x01], 0x40: [0x40, 0x00, 0x00, 0x10],
        0x02: [0x05, 0x24], 0x03: [0x04, 0x00], 0x04: [209], 0x05: [40 + 97], 0x06: [130], 0x07: [124],
        0x0B: [205], 0x0C: [0x43, 0xF8], 0x0D: [92], 0x0E: [64 * 2 + 8], 0x0F: [40 + 34], 0x11: [199],
        0x42: [0x37, 0x14], 0x5C: [40 + 112]
      } : { 0x00: [0x40, 0x00, 0x00, 0x00], 0x02: [0x00, 0x00] };
      return ff[pid] ? R(ff[pid]) : [];
    }

    mode06(mid) {
      const tests = {
        0x00: [0xC0, 0x00, 0x00, 0x01], 0x20: [0x80, 0x00, 0x00, 0x01], 0x40: [0x00, 0x00, 0x00, 0x01],
        0x60: [0x00, 0x00, 0x00, 0x01], 0x80: [0x00, 0x00, 0x00, 0x01], 0xA0: [0xF0, 0x00, 0x00, 0x00]
      };
      if (tests[mid]) return [0x46, mid, ...tests[mid]];
      const recs = {
        0x01: [T6(0x01, 0x81, 0x0B, 700, 400, 4000), T6(0x01, 0x82, 0x10, 120, 0, 400)],
        0x02: [T6(0x02, 0x83, 0x0B, 680, 600, 4000)],
        0x21: [T6(0x21, 0x84, 0x01, 160, 0, 400)],
        0xA1: [T6(0xA1, 0x0B, 0x24, 0, 0, 0xFFFF), T6(0xA1, 0x0C, 0x24, 0, 0, 0xFFFF)],
        0xA2: [T6(0xA2, 0x0B, 0x24, 0, 0, 0xFFFF), T6(0xA2, 0x0C, 0x24, 0, 0, 0xFFFF)],
        0xA3: [T6(0xA3, 0x0B, 0x24, 2, 0, 0xFFFF), T6(0xA3, 0x0C, 0x24, this.obdDtc ? 5 : 0, 0, 0xFFFF)],
        0xA4: [T6(0xA4, 0x0B, 0x24, 0, 0, 0xFFFF), T6(0xA4, 0x0C, 0x24, 0, 0, 0xFFFF)]
      }[mid];
      return recs ? [0x46].concat(...recs) : null;
    }

    eng9(pid) {
      if (pid === 0x00) return [0x49, 0x00, 0x55, 0x40, 0x00, 0x00];
      if (pid === 0x02) return [0x49, 0x02, 0x01, ...asc(VIN, 17)];
      if (pid === 0x04) return [0x49, 0x04, 0x01, ...asc('DEMO-VD46-C4B7', 16)];
      if (pid === 0x06) return [0x49, 0x06, 0x01, 0x1A, 0x2B, 0x3C, 0x4D];
      if (pid === 0x08) {
        const c = [312, 1250, 140, 300, 0, 0, 210, 300, 0, 0, 95, 300, 0, 0, 40, 280, 150, 300, 0, 0];
        return [0x49, 0x08, c.length].concat(...c.map(w16));
      }
      if (pid === 0x0A) return [0x49, 0x0A, 0x01, ...asc('ECM', 4), 0x2D, ...asc('EngineControl', 15)];
      return null;
    }

    tcu9data(pid) {
      if (pid === 0x00) return [0x49, 0x00, 0x10, 0x40, 0x00, 0x00];
      if (pid === 0x04) return [0x49, 0x04, 0x01, ...asc('DEMO-AISIN-EAT6', 16)];
      if (pid === 0x0A) return [0x49, 0x0A, 0x01, ...asc('TCM', 4), 0x2D, ...asc('TransmissionCtl', 15)];
      return null;
    }

    tcu9(req) {
      const d = this.tcu9data(req[1]);
      return d ? [{ h: '7E9', d }] : [];
    }
  }

  P.SimElm = SimElm;
  if (typeof module !== 'undefined' && module.exports) module.exports = P;
})(typeof window !== 'undefined' ? window : globalThis);
