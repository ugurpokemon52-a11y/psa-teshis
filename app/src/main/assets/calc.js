'use strict';
/* PSA Teşhis — hesaplanan canlı değerler, yolculuk bilgisayarı, performans ölçümü, akü değerlendirmesi,
   yağ tüketimi ve motor sağlık analizi kuralları. Saf fonksiyonlar: tarayıcıda ve Node testlerinde aynı çalışır. */
(function (G) {
  const P = G.PSA = G.PSA || {};
  const num = v => (typeof v === 'number' && isFinite(v) ? v : null);
  const r1 = x => Math.round(x * 10) / 10;
  const r2 = x => Math.round(x * 100) / 100;
  const sup1 = (sup, pid) => !sup || sup.has(parseInt(pid, 16));
  const f1 = x => (x == null || !isFinite(x) ? '–' : String(r1(x)).replace('.', ','));
  const f2 = x => (x == null || !isFinite(x) ? '–' : x.toFixed(2).replace('.', ','));
  const sgn = x => (x >= 0 ? '+' : '') + f1(x);

  // Benzin için varsayılanlar. disp: motor hacmi (cc), ve: hacimsel verim tahmini
  P.FUEL = { afr: 14.7, density: 745, ve: 0.85, disp: 1199 };

  /* ---------- Yakıt debisi ----------
     Öncelik: PID 5E (beynin bildirdiği L/sa) → PID 10 MAF + istenen lambda → MAP + devir + emme sıcaklığı (hız-yoğunluk tahmini) */
  function fuelDeps(sup) {
    if (!sup) return ['obd:10', 'obd:44'];
    if (sup.has(0x5E)) return ['obd:5E'];
    if (sup.has(0x10)) return ['obd:10'].concat(sup.has(0x44) ? ['obd:44'] : []);
    if (sup.has(0x0B) && sup.has(0x0C)) return ['obd:0B', 'obd:0C'].concat(sup.has(0x0F) ? ['obd:0F'] : []);
    return null;
  }

  function fuelLh(v, cfg) {
    const c = Object.assign({}, P.FUEL, cfg || {});
    const lh = num(v['obd:5E']);
    if (lh != null) return { lh, src: 'beyin (PID 5E)' };
    const maf = num(v['obd:10']);
    const lamC = num(v['obd:44']);
    const lam = lamC != null && lamC > 0.5 && lamC < 2.5 ? lamC : 1;
    if (maf != null) return { lh: maf * 3600 / (c.afr * lam * c.density), src: 'MAF' };
    const map = num(v['obd:0B']), rpm = num(v['obd:0C']);
    if (map != null && rpm != null) {
      const iat = num(v['obd:0F']);
      const rho = map * 1000 / (287.05 * ((iat != null ? iat : 25) + 273.15)); // kg/m³
      const air = rho * (c.disp / 1e6) * c.ve * rpm / 120;                       // kg/s
      return { lh: air * 1000 * 3600 / (c.afr * c.density), src: 'tahmin (MAP)' };
    }
    return null;
  }

  /* ---------- Hesaplanan canlı değerler ---------- */
  P.CALCS = [
    {
      key: 'calc:boost', name: 'Turbo basıncı (göreceli)', unit: 'bar', min: -1, max: 1.8,
      info: 'Emme basıncı (PID 0B) eksi atmosfer basıncı (PID 33). Eksi değer manifold vakumudur.',
      deps: sup => (sup1(sup, '0B') ? ['obd:0B'].concat(sup1(sup, '33') ? ['obd:33'] : []) : null),
      f: v => { const m = num(v['obd:0B']); if (m == null) return null; const b = num(v['obd:33']); return r2((m - (b != null ? b : 101.3)) / 100); }
    },
    {
      key: 'calc:torque', name: 'Motor torku (gerçek)', unit: 'Nm', min: -50, max: 260,
      info: 'Gerçek tork yüzdesi (PID 62) × referans tork (PID 63).',
      deps: sup => (sup1(sup, '62') && sup1(sup, '63') ? ['obd:62', 'obd:63'] : null),
      f: v => { const p = num(v['obd:62']), r = num(v['obd:63']); return p == null || r == null ? null : Math.round(p * r / 100); }
    },
    {
      key: 'calc:power', name: 'Tahmini motor gücü', unit: 'PS', max: 150,
      info: 'Tork (Nm) × devir / 9549 = kW; PS için 1,36 ile çarpılır. Beyin tork verisine dayanır, yaklaşık değerdir.',
      deps: sup => (sup1(sup, '62') && sup1(sup, '63') && sup1(sup, '0C') ? ['obd:62', 'obd:63', 'obd:0C'] : null),
      f: v => {
        const p = num(v['obd:62']), r = num(v['obd:63']), n = num(v['obd:0C']);
        if (p == null || r == null || n == null) return null;
        return Math.max(0, Math.round(p * r / 100 * n / 9549 * 1.35962));
      }
    },
    {
      key: 'calc:trim', name: 'Toplam yakıt düzeltme', unit: '%', min: -25, max: 25, wlo: -15, whi: 15,
      info: 'Kısa (PID 06) + uzun (PID 07) yakıt düzeltme. ±8 içi normal; artı = karışım fakir, eksi = zengin.',
      deps: sup => (sup1(sup, '06') && sup1(sup, '07') ? ['obd:06', 'obd:07'] : null),
      f: v => { const s = num(v['obd:06']), l = num(v['obd:07']); return s == null || l == null ? null : r1(s + l); }
    },
    {
      key: 'calc:fuelLh', name: 'Yakıt tüketimi (saatlik)', unit: 'L/sa', max: 25,
      info: 'Beyin yakıt debisi (PID 5E) yoksa MAF (PID 10) veya MAP/devir/emme sıcaklığından hesaplanır; yaklaşık değerdir.',
      deps: fuelDeps,
      f: (v, cfg) => { const r = fuelLh(v, cfg); return r ? r2(r.lh) : null; }
    },
    {
      key: 'calc:l100', name: 'Anlık tüketim', unit: 'L/100km', max: 30,
      info: 'Saatlik tüketim / hız × 100. 5 km/s altında gösterilmez.',
      deps: sup => { const d = fuelDeps(sup); return d && sup1(sup, '0D') ? d.concat(['obd:0D']) : null; },
      f: (v, cfg) => { const r = fuelLh(v, cfg), s = num(v['obd:0D']); return !r || s == null || s < 5 ? null : r1(r.lh / s * 100); }
    },
    {
      key: 'calc:kmh1000', name: '1000 devirde hız', unit: 'km/s', max: 60,
      info: 'Hız / devir × 1000. Her viteste sabit bir değer verir: vitesi ve tork konvertörü kilitlenmesini anlamaya yarar.',
      deps: sup => (sup1(sup, '0C') && sup1(sup, '0D') ? ['obd:0C', 'obd:0D'] : null),
      f: v => { const n = num(v['obd:0C']), s = num(v['obd:0D']); return n == null || s == null || n < 600 || s < 5 ? null : r1(s / n * 1000); }
    }
  ];
  P.CALCS.forEach(d => {
    d.calc = true;
    d.g = 'Hesaplanan';
    if (!d.warn && (d.wlo != null || d.whi != null)) d.warn = x => (d.wlo != null && x <= d.wlo) || (d.whi != null && x >= d.whi);
  });

  P.ATRV_DEF = {
    key: 'elm:rv', g: 'Hesaplanan', name: 'Adaptör voltajı (ATRV)', unit: 'V', min: 10, max: 16, wlo: 11.9, whi: 15,
    warn: v => v < 11.9 || v > 15, elm: true,
    info: 'ELM327 adaptörünün OBD soketinin 16. pininden ölçtüğü akü voltajı. Beyin voltajı (PID 42) desteklenmese de çalışır.'
  };
  P.calcByKey = k => (k === 'elm:rv' ? P.ATRV_DEF : P.CALCS.find(d => d.key === k) || null);

  /* ---------- Yolculuk bilgisayarı ---------- */
  function newTrip() { return { on: true, t0: Date.now(), dist: 0, fuel: 0, time: 0, move: 0, vmax: 0, fuelOk: false, fuelSrc: '' }; }

  function tripStep(T, v, dt, cfg) {
    if (!(dt > 0)) return T;
    dt = Math.min(dt, 5); // bağlantı takılırsa sıçrama olmasın
    T.time += dt;
    const s = num(v['obd:0D']);
    if (s != null) { T.dist += s * dt / 3600; if (s > 0) T.move += dt; if (s > T.vmax) T.vmax = s; }
    const f = fuelLh(v, cfg);
    if (f) { T.fuel += f.lh * dt / 3600; T.fuelOk = true; T.fuelSrc = f.src; }
    return T;
  }

  function tripSummary(T, price) {
    const p = parseFloat(String(price == null ? '' : price).replace(',', '.'));
    return {
      dist: r2(T.dist), time: Math.round(T.time), move: Math.round(T.move), vmax: T.vmax,
      avgSpeed: T.move > 0 ? r1(T.dist / (T.move / 3600)) : 0,
      fuel: T.fuelOk ? r2(T.fuel) : null,
      l100: T.fuelOk && T.dist >= 0.3 ? r1(T.fuel / T.dist * 100) : null,
      cost: T.fuelOk && p > 0 ? r2(T.fuel * p) : null,
      fuelSrc: T.fuelSrc || ''
    };
  }

  /* ---------- Performans ölçümü (hız PID'i ile) ---------- */
  P.PERF_TESTS = [
    { id: '0-100', name: '0–100 km/s', from: 0, to: 100 },
    { id: '0-60', name: '0–60 km/s', from: 0, to: 60 },
    { id: '60-100', name: '60–100 km/s', from: 60, to: 100 },
    { id: '80-120', name: '80–120 km/s', from: 80, to: 120 },
    { id: '402m', name: '402 m (çeyrek mil)', from: 0, dist: 402 },
    { id: '100-0', name: '100–0 km/s fren', from: 100, to: 0 }
  ];

  function interp(t1, v1, t2, v2, lvl) {
    if (v2 === v1) return t2;
    const k = (lvl - v1) / (v2 - v1);
    return t1 + (t2 - t1) * Math.max(0, Math.min(1, k));
  }

  class PerfRun {
    constructor(test) {
      this.t = test; this.state = 'arm'; this.pt = null; this.pv = null;
      this.t0 = null; this.d = 0; this.vmax = 0; this.trace = []; this.result = null; this.msg = '';
    }
    get decel() { return this.t.to != null && this.t.to < this.t.from; }
    // t: saniye, v: km/s. Durum döner: arm | ready | run | done | abort
    push(t, v) {
      const T = this.t, pt = this.pt, pv = this.pv;
      this.pt = t; this.pv = v;
      if (this.state === 'done' || this.state === 'abort') return this.state;
      if (this.state === 'arm') {
        if (this.decel ? v >= T.from + 2 : T.from === 0 ? v === 0 : v <= T.from - 3) this.state = 'ready';
        return this.state;
      }
      if (this.state === 'ready') {
        if (pv == null) return this.state;
        let lvl = null;
        if (this.decel) { if (pv > T.from && v <= T.from) lvl = T.from; }
        else if (T.from === 0) { if (pv === 0 && v > 0) lvl = 0.5; }
        else if (pv < T.from && v >= T.from) lvl = T.from;
        if (lvl != null) {
          this.t0 = interp(pt, pv, t, v, lvl);
          this.state = 'run';
          this.vmax = v;
          this.d = (lvl + v) / 2 / 3.6 * (t - this.t0);
          this.trace = [[0, lvl < 1 ? 0 : Math.round(lvl)], [r2(t - this.t0), v]];
        }
        return this.state;
      }
      // run
      const seg = (pv + v) / 2 / 3.6 * (t - pt);
      const dPrev = this.d;
      this.d += seg;
      this.trace.push([r2(t - this.t0), v]);
      if (v > this.vmax) this.vmax = v;
      if (T.dist) {
        if (this.d >= T.dist) {
          const k = seg > 0 ? (T.dist - dPrev) / seg : 1;
          return this.finish(pt + (t - pt) * k, T.dist, pv + (v - pv) * k);
        }
        if (v < this.vmax - 8) return this.abortRun('Gaz bırakıldı (hız düştü)');
      } else if (this.decel) {
        if (v <= T.to + 0.5) {
          const lvl = T.to + 0.5, tEnd = interp(pt, pv, t, v, lvl);
          return this.finish(tEnd, dPrev + (pv + lvl) / 2 / 3.6 * (tEnd - pt), T.to);
        }
        if (v > pv + 5) return this.abortRun('Fren bırakıldı (hız arttı)');
      } else {
        if (v >= T.to) {
          const tEnd = interp(pt, pv, t, v, T.to);
          return this.finish(tEnd, dPrev + (pv + T.to) / 2 / 3.6 * (tEnd - pt), T.to);
        }
        if (v < this.vmax - 8) return this.abortRun('Gaz bırakıldı (hız düştü)');
      }
      if (t - this.t0 > 90) return this.abortRun('Zaman aşımı (90 sn)');
      return this.state;
    }
    finish(tEnd, dist, speed) {
      this.state = 'done';
      this.result = { test: this.t.id, name: this.t.name, time: r2(tEnd - this.t0), dist: Math.round(dist), speed: Math.round(speed), vmax: this.vmax };
      return 'done';
    }
    abortRun(msg) { this.state = 'abort'; this.msg = msg; return 'abort'; }
    elapsed(t) { return this.state === 'run' && this.t0 != null ? Math.max(0, t - this.t0) : null; }
  }

  /* ---------- Akü / şarj ---------- */
  const SOC = [[11.89, 0], [12.06, 25], [12.24, 50], [12.45, 75], [12.65, 100]];
  function batterySoc(v) {
    if (v == null) return null;
    if (v <= SOC[0][0]) return 0;
    if (v >= SOC[SOC.length - 1][0]) return 100;
    for (let i = 1; i < SOC.length; i++) {
      if (v <= SOC[i][0]) {
        const [a, pa] = SOC[i - 1], [b, pb] = SOC[i];
        return Math.round(pa + (pb - pa) * (v - a) / (b - a));
      }
    }
    return 100;
  }
  function restVerdict(v) {
    const soc = batterySoc(v);
    if (v >= 12.4) return { lvl: 'ok', title: 'Akü dolu', soc, text: 'Yaklaşık %' + soc + ' doluluk.' };
    if (v >= 12.2) return { lvl: 'warn', title: 'Akü yarı dolu', soc, text: 'Yaklaşık %' + soc + '. Uzun yol veya şarj cihazıyla doldurulmalı.' };
    return { lvl: 'bad', title: 'Akü boş / zayıf', soc, text: 'Yaklaşık %' + soc + '. Akü şarj edilmeli; tekrar düşüyorsa akü veya kaçak akım kontrol edilmeli.' };
  }
  function crankVerdict(min) {
    if (min == null) return { lvl: 'info', title: 'Marş algılanmadı', text: 'Ölçüm sırasında voltaj düşüşü görülmedi.' };
    if (min >= 10) return { lvl: 'ok', title: 'Marş performansı iyi', text: 'Marş anında en düşük ' + f2(min) + ' V (10,0 V üstü iyi).' };
    if (min >= 9.6) return { lvl: 'warn', title: 'Marş performansı sınırda', text: 'En düşük ' + f2(min) + ' V. Akü yaşlanıyor olabilir; soğuk havada sorun çıkarabilir.' };
    return { lvl: 'bad', title: 'Marş performansı zayıf', text: 'En düşük ' + f2(min) + ' V (9,6 V altı). Akü, kutup başları veya marş motoru kontrol edilmeli.' };
  }
  function chargeVerdict(v) {
    if (v > 15) return { lvl: 'bad', title: 'Aşırı şarj', text: 'Voltaj 15 V üstünde: alternatör regülatörü kontrol edilmeli.' };
    if (v >= 13.2) return { lvl: 'ok', title: 'Şarj normal', text: 'Alternatör aküyü şarj ediyor.' };
    if (v >= 12.8) return { lvl: 'warn', title: 'Şarj voltajı düşük', text: 'PSA akıllı şarj sistemi aküyü doluyken 13 V civarında tutabilir. Far, arka cam ısıtıcı ve fanı açıp tekrar ölçün; yine düşükse alternatör ve kayış kontrol edilmeli.' };
    return { lvl: 'bad', title: 'Şarj etmiyor', text: 'Motor çalışırken voltaj akü seviyesinde: alternatör, kayış ve sigortalar kontrol edilmeli.' };
  }
  // Marş testi izi: [[t, V], ...] → en düşük, başlangıç, düşüş
  function crankAnalyze(trace) {
    const v = trace.map(x => x[1]).filter(x => typeof x === 'number');
    if (v.length < 3) return { min: null, base: null, dip: null, crank: false };
    const base = v.slice(0, Math.min(3, v.length)).reduce((a, b) => a + b, 0) / Math.min(3, v.length);
    const min = Math.min(...v);
    const dip = base - min;
    return { min: dip >= 0.5 ? min : null, base: r2(base), dip: r2(dip), crank: dip >= 0.5, max: Math.max(...v) };
  }

  /* ---------- Yağ tüketimi: her yağ eklemede seviye aynı noktaya tamamlanır ---------- */
  function oilConsumption(entries) {
    const e = (entries || []).map(x => ({
      km: parseInt(String(x.km == null ? '' : x.km).replace(/\D/g, ''), 10),
      l: parseFloat(String(x.liters == null ? '' : x.liters).replace(',', '.')),
      date: x.date || ''
    })).filter(x => x.km > 0 && isFinite(x.l) && x.l >= 0).sort((a, b) => a.km - b.km);
    const seg = [];
    for (let i = 1; i < e.length; i++) {
      const dk = e[i].km - e[i - 1].km;
      if (dk <= 0) continue;
      seg.push({ from: e[i - 1].km, to: e[i].km, km: dk, l: e[i].l, rate: r2(e[i].l / dk * 1000) });
    }
    const totalKm = e.length >= 2 ? e[e.length - 1].km - e[0].km : 0;
    const totalL = e.slice(1).reduce((a, x) => a + x.l, 0);
    return { n: e.length, seg, totalKm, totalL: r2(totalL), rate: totalKm > 0 ? r2(totalL / totalKm * 1000) : null };
  }

  // "12.11.2026", "11.2026", "2026-11-12", "2026" → zaman damgası
  function parseTrDate(s) {
    s = String(s || '').trim();
    let m;
    if ((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/))) return new Date(+m[1], +m[2] - 1, +m[3]).getTime();
    if ((m = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/))) return new Date(+m[3], +m[2] - 1, +m[1]).getTime();
    if ((m = s.match(/^(\d{1,2})[./-](\d{4})$/))) return new Date(+m[2], +m[1] - 1, 15).getTime();
    if ((m = s.match(/^(\d{4})$/))) return new Date(+m[1], 6, 1).getTime();
    return null;
  }

  /* ---------- Motor sağlık analizi ---------- */
  function stats(a) {
    const x = (a || []).filter(v => typeof v === 'number' && isFinite(v));
    if (!x.length) return null;
    const n = x.length, avg = x.reduce((s, v) => s + v, 0) / n;
    const sd = Math.sqrt(x.reduce((s, v) => s + (v - avg) * (v - avg), 0) / n);
    return { n, min: Math.min(...x), max: Math.max(...x), avg, sd, last: x[n - 1] };
  }
  function crossings(a, level) {
    let c = 0;
    const x = (a || []).filter(v => typeof v === 'number');
    for (let i = 1; i < x.length; i++) if ((x[i - 1] < level) !== (x[i] < level)) c++;
    return c;
  }

  /* inp: { idle: {anahtar: [değerler]}, rev: {…} | null, readiness, codes, misfire, atrv: [V] } */
  function analyzeHealth(inp) {
    const F = [];
    const add = (lvl, title, text) => F.push({ lvl, title, text });
    const idle = inp.idle || {}, rev = inp.rev || null;
    const I = k => stats(idle[k]);
    const R = k => (rev ? stats(rev[k]) : null);

    const rd = inp.readiness;
    if (rd && rd.ok) {
      if (rd.mil) add('bad', 'Arıza lambası yanıyor', 'Motor beyni arıza lambası istiyor (' + rd.count + ' kayıtlı kod). Arızalar sekmesinden kodları ve donmuş kareyi inceleyin.');
      else if (rd.count) add('warn', 'Kayıtlı OBD kodu var', rd.count + ' kod kayıtlı (lamba kapalı).');
      if (rd.incomplete) add('info', 'Tamamlanmamış monitör', rd.incomplete + ' emisyon monitörü henüz tamamlanmamış. Kodlar yakın zamanda silindiyse normaldir; birkaç sürüşte tamamlanır.');
    }
    const cd = inp.codes;
    if (cd) {
      const list = (cd.kayitli || []).concat(cd.bekleyen || []);
      if (list.length) add('warn', 'OBD arıza kodları', list.map(c => c.code + ' — ' + c.desc).join('; '));
      else if (cd.kayitliOk) add('ok', 'OBD arıza kodu yok', 'Kayıtlı ve bekleyen standart OBD kodu bulunmadı.');
    }

    const rpm = I('obd:0C');
    const running = !!(rpm && rpm.avg > 400);
    if (rpm && !running) add('bad', 'Motor çalışmıyor', 'Analiz sırasında devir ' + Math.round(rpm.avg) + ' dev/dk. Motor rölantide çalışırken tekrarlayın.');

    const ect = I('obd:05');
    if (ect) {
      const mx = Math.max(ect.max, (R('obd:05') || { max: -99 }).max);
      if (mx >= 110) add('bad', 'Hararet yüksek', 'Soğutma suyu ' + f1(mx) + ' °C\'ye çıktı. Su seviyesi, fan, termostat ve su pompası kontrol edilmeli.');
      else if (ect.avg < 70) {
        const rt = I('obd:1F');
        if (rt && rt.max >= 900) add('warn', 'Motor ısınmıyor', '15 dakikadan uzun çalışmaya rağmen su ' + f1(ect.avg) + ' °C. Termostat açık kalıyor olabilir (C4 B7 elektronik termostat, P0128).');
        else add('info', 'Motor henüz soğuk', 'Su ' + f1(ect.avg) + ' °C. Sonuçlar su 80 °C\'yi geçtikten sonra daha anlamlıdır; ısındıktan sonra tekrarlayın.');
      } else add('ok', 'Soğutma suyu normal', 'Ortalama ' + f1(ect.avg) + ' °C (en yüksek ' + f1(mx) + ' °C).');
    }

    const eot = I('obd:5C');
    if (eot) {
      const mx = Math.max(eot.max, (R('obd:5C') || { max: -99 }).max);
      if (mx >= 130) add('bad', 'Yağ sıcaklığı yüksek', 'Motor yağı ' + f1(mx) + ' °C. Yağ seviyesi ve soğutma kontrol edilmeli; motoru zorlamayın.');
      else add('ok', 'Yağ sıcaklığı normal', 'Ortalama ' + f1(eot.avg) + ' °C.');
    }

    const st = I('obd:06'), lt = I('obd:07');
    if (st && lt && running) {
      const ti = st.avg + lt.avg;
      const sr = R('obd:06'), lr = R('obd:07');
      const tr = sr && lr ? sr.avg + lr.avg : null;
      const a = Math.abs(ti);
      const lvl = a <= 8 ? 'ok' : a <= 15 ? 'warn' : 'bad';
      let text = 'Rölantide toplam düzeltme ' + sgn(ti) + '% (kısa ' + sgn(st.avg) + ', uzun ' + sgn(lt.avg) + ')' + (tr != null ? ', 2500 devirde ' + sgn(tr) + '%' : '') + '. ';
      if (lvl === 'ok') text += 'Hava/yakıt karışımı dengeli.';
      else if (ti > 0) {
        text += 'Beyin fazladan yakıt ekliyor (karışım fakir). Olası nedenler: emme hava kaçağı (turbo hortumları, külbütör kapağındaki PCV diyaframı), düşük yakıt basıncı, MAP sensörü.';
        if (tr != null) text += tr < ti - 5 ? ' Devir yükselince düzeliyor: hava kaçağı ihtimali yüksek.' : ' Devirle düzelmiyor: yakıt besleme / enjektör tarafı daha olası.';
      } else text += 'Beyin yakıtı azaltıyor (karışım zengin). Olası nedenler: sızdıran enjektör, açık kalan kanister valfi, yağa karışmış yakıt (kısa mesafe kullanım), ön oksijen sensörü.';
      add(lvl, lvl === 'ok' ? 'Yakıt düzeltmeleri normal' : ti > 0 ? 'Karışım fakir' : 'Karışım zengin', text);
    }

    if (running) {
      if (rpm.sd > 40) add('warn', 'Rölanti dalgalı', 'Devir ±' + Math.round(rpm.sd) + ' dev/dk oynuyor (ortalama ' + Math.round(rpm.avg) + '). Buji / bobin, emme kaçağı, gaz kelebeği kirliliği veya motor takozları kontrol edilebilir.');
      else add('ok', 'Rölanti kararlı', 'Ortalama ' + Math.round(rpm.avg) + ' dev/dk, sapma ±' + Math.round(rpm.sd) + '.');
      if (rpm.avg < 600) add('warn', 'Rölanti düşük', 'Ortalama ' + Math.round(rpm.avg) + ' dev/dk. Gaz kelebeği kirliliği veya emme kaçağı kontrol edilebilir.');
      else if (ect && ect.avg >= 80 && rpm.avg > 1000) add('info', 'Rölanti yüksek', 'Sıcak motorda rölanti ' + Math.round(rpm.avg) + ' dev/dk. Klima veya yüksek elektrik yükü açıksa normaldir.');
    }

    const vb = I('obd:42') || stats(inp.atrv);
    if (vb && running) {
      const c = chargeVerdict(vb.avg);
      add(c.lvl, c.title, 'Motor çalışırken ortalama ' + f2(vb.avg) + ' V. ' + c.text);
    }

    const fr = I('obd:23') || I('obd:59');
    if (fr && running) {
      if (fr.avg < 30) add('warn', 'Yakıt rayı basıncı düşük', 'Rölantide ' + f1(fr.avg) + ' bar. Yüksek basınç pompası, dozaj valfi veya depo pompası kontrol edilmeli (P0087 ile ilişkili).');
      else add('ok', 'Yakıt rayı basıncı normal', 'Rölantide ortalama ' + f1(fr.avg) + ' bar (' + f1(fr.min) + '–' + f1(fr.max) + ').');
    }

    const useRev = rev && rev['obd:14'] && rev['obd:14'].length >= 10;
    const o2f = useRev ? rev['obd:14'] : idle['obd:14'];
    const o2r = useRev ? rev['obd:15'] : idle['obd:15'];
    const where = useRev ? '2500 devirde' : 'Rölantide';
    if (running && o2f && o2f.length >= 10) {
      const s = stats(o2f), cf = crossings(o2f, 0.45);
      if (s.max - s.min < 0.2) add('warn', 'Ön oksijen sensörü hareketsiz', where + ' sinyal ' + f2(s.min) + '–' + f2(s.max) + ' V arasında kaldı. Sensör yaşlanmış olabilir ya da motor henüz açık döngüde (soğuk).');
      else add('ok', 'Ön oksijen sensörü çalışıyor', where + ' ' + cf + ' kez zengin/fakir geçişi yaptı (' + f2(s.min) + '–' + f2(s.max) + ' V).');
      if (o2r && o2r.length >= 10) {
        const sr = stats(o2r), cr = crossings(o2r, 0.45);
        if (cf >= 6 && cr >= cf * 0.7) add('warn', 'Katalizör verimi şüpheli', 'Arka sensör ön sensörü takip ediyor (' + cr + '/' + cf + ' geçiş). Katalizörün oksijen depolaması zayıflamış olabilir (P0420 riski).');
        else if (sr.avg >= 0.45 && sr.sd < 0.12) add('ok', 'Katalizör normal görünüyor', 'Arka sensör sabit (ortalama ' + f2(sr.avg) + ' V): katalizör oksijen depoluyor.');
      }
    }

    const map = I('obd:0B');
    if (map && running && rpm.avg < 1100 && ect && ect.avg >= 70 && map.avg > 60) {
      add('info', 'Rölantide manifold basıncı yüksek', 'Rölantide ' + Math.round(map.avg) + ' kPa. Emme kaçağı, egzoz tıkanıklığı veya zamanlama / kompresyon kaynaklı olabilir; tek başına kesin değildir.');
    }

    const iat = I('obd:0F'), amb = I('obd:46');
    if (iat && amb && iat.avg - amb.avg > 35) add('info', 'Emme havası sıcak', 'Emme havası dış havadan ' + Math.round(iat.avg - amb.avg) + ' °C sıcak. Rölantide ısı birikmesi normaldir; sürüşte de yüksekse intercooler ve hava girişi kontrol edilebilir.');

    const mf = inp.misfire;
    if (mf && mf.ok && mf.misfire && mf.misfire.cylinders.length) {
      const now = mf.misfire.cylinders.filter(c => (c.cur || 0) > 0);
      const hist = mf.misfire.cylinders.filter(c => (c.avg10 || 0) > 0);
      if (now.length) add('warn', 'Tekleme sayıldı', now.map(c => 'Silindir ' + c.cyl + ': ' + c.cur).join(', ') + ' (son / şimdiki sürüş). Buji, bobin ve enjektör kontrol edilmeli.');
      else if (hist.length) add('info', 'Geçmiş tekleme kaydı', 'Son 10 sürüş ortalamasında ' + hist.map(c => 'silindir ' + c.cyl + ': ' + c.avg10).join(', ') + '.');
      else add('ok', 'Tekleme sayaçları temiz', 'Silindir bazında tekleme sayılmamış (mod 06).');
    }

    const order = { bad: 0, warn: 1, info: 2, ok: 3 };
    F.sort((a, b) => order[a.lvl] - order[b.lvl]);
    const counts = { bad: 0, warn: 0, info: 0, ok: 0 };
    F.forEach(f => { counts[f.lvl]++; });
    return { findings: F, counts };
  }

  Object.assign(P, {
    fuelDeps, fuelLh, newTrip, tripStep, tripSummary, PerfRun, perfInterp: interp,
    batterySoc, restVerdict, crankVerdict, chargeVerdict, crankAnalyze, oilConsumption, parseTrDate,
    stats, crossings, analyzeHealth
  });
  if (typeof module !== 'undefined' && module.exports) module.exports = P;
})(typeof window !== 'undefined' ? window : globalThis);
