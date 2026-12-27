'use strict';
/* Protokol testleri: sahte ELM327 + PSA aracı ile uçtan uca. Çalıştır: node test/run.js */
const path = require('path');
const A = p => path.join(__dirname, '..', 'app', 'src', 'main', 'assets', p);
['elm.js', 'dtc.js', 'pids.js', 'diag.js', 'modes.js', 'calc.js', 'sim.js'].forEach(f => require(A(f)));
const P = globalThis.PSA;

let fail = 0, pass = 0;
function ok(cond, msg) { if (cond) pass++; else { fail++; console.log('  HATA:', msg); } }
const ecu = id => P.ECUS.find(e => e.id === id);

function mkPair(opt) {
  const log = [];
  let elm;
  const sim = new P.SimElm(t => elm.onData(t), opt);
  elm = new P.Elm(c => sim.send(c), (d, t) => log.push(d + ' ' + t));
  return { elm, sim, log };
}

async function unit() {
  console.log('Birim: ISO-TP çözücü');
  let r = P.parseResponse('688 10 0F 59 02 FF 05 24 00\r688 21 28 00 16 64 2C 01 35\r688 22 00 50 55 55 55 55 55\r\r', { rx: '688' });
  ok(r.msgs.length === 1 && r.msgs[0].d.length === 15, 'çok çerçeveli birleştirme');
  ok(P.toHex(r.msgs[0].d) === '59 02 FF 05 24 00 28 00 16 64 2C 01 35 00 50', 'veri sırası: ' + P.toHex(r.msgs[0].d));
  r = P.parseResponse('688 03 7F 19 78\r688 03 59 02 FF\r', { rx: '688' });
  const ev = P.evalDiag(r, 0x19);
  ok(ev.pos && !ev.pending, '0x78 sonrası pozitif cevap');
  r = P.parseResponse('NO DATA', { rx: '688' });
  ok(r.err === 'NO DATA' && !r.msgs.length, 'NO DATA');
  r = P.parseResponse('00F\r0: 59 02 FF 05 24 00\r1: 28 00 16 64 2C 01 35\r2: 00 50 00 00 00 00 00', { headers: false });
  ok(r.msgs.length === 1 && r.msgs[0].d.length === 15, 'başlıksız mod');
  r = P.parseResponse('68810 0F 59 02 FF 05 24 00', { rx: '688' });
  ok(r.msgs[0] && r.msgs[0].partial, 'eksik çok çerçeve işaretlenir');
  r = P.parseResponse('7E8 06 41 00 BE 3F B8 13\r7E9 06 41 00 80 00 00 01\r6A8 02 10 03', { rxFilter: P.isObdRx });
  ok(r.msgs.length === 2, 'OBD başlık filtresi');

  console.log('Birim: DTC çözümü');
  ok(P.decode2(0x05, 0x24) === 'P0524', 'P0524');
  ok(P.decode2(0xC1, 0x55) === 'U0155', 'U0155');
  ok(P.decode2(0x41, 0x23) === 'C0123', 'C0123');
  ok(P.decode2(0x92, 0x10) === 'B1210', 'B1210');
  ok(P.udsStatus(0x28).label.startsWith('GEÇMİŞ'), 'UDS 0x28 geçmiş');
  ok(P.udsStatus(0x09).label === 'AKTİF', 'UDS 0x09 aktif');
  ok(P.kwpStatus(0x20).label.startsWith('GEÇMİŞ'), 'KWP 0x20 geçmiş');
  ok(P.kwpStatus(0x60).label === 'AKTİF', 'KWP 0x60 aktif');
  ok(/Üreticiye özel/.test(P.describe('P1336')), 'üretici kodu');
  ok(P.describe('P0524') === 'Motor yağ basıncı çok düşük', 'P0524 açıklama');
}

async function e2e(opt, label) {
  console.log('Uçtan uca: ' + label);
  const { elm, log } = mkPair(opt);
  const init = await elm.init();
  ok(init.ok && init.carOk, 'init + araç: ' + init.msg);
  ok(/ELM327 v1.5/.test(init.version), 'sürüm');
  ok(init.voltage === '12.6V', 'voltaj ' + init.voltage);
  ok(init.fcOk === (opt.fcSupported !== false), 'akış kontrolü tespiti');

  const res = {};
  for (const e of P.ECUS) res[e.id] = await P.readEcu(elm, e);

  const m = res.motor;
  if (opt.fcSupported === false) {
    ok(m.present && m.partial, 'akış kontrolü yokken motor cevabı eksik işaretlenir');
  } else {
    ok(m.present && m.read && m.proto === 'UDS', 'motor UDS okundu');
    ok(m.dtcs.length === 2, 'motor 2 kod (0x50 süzüldü): ' + m.dtcs.map(d => d.full).join(','));
    ok(m.dtcs[0].full === 'P0524-00' && m.dtcs[0].label.startsWith('GEÇMİŞ'), 'P0524 geçmiş');
    ok(m.dtcs[1].full === 'P0016-64', 'P0016-64');
    ok(res.bsi.dtcs.length === 1 && res.bsi.dtcs[0].code === 'U0155', 'BSI U0155');
  }
  const g = res.sanziman;
  ok(g.present && g.read && g.proto === 'KWP' && g.dtcs.length === 1 && g.dtcs[0].code === 'P0715', 'şanzıman KWP P0715');
  ok(res.abs.read && res.abs.dtcs.length === 0, 'ABS temiz');
  ok(res.airbag.read && res.airbag.dtcs.length === 0, 'airbag maske yedeği (2F)');
  ok(!res.radyo.present && res.radyo.error === 'Cevap yok', 'radyo cevap yok');

  const obd = await P.readObdCodes(elm);
  ok(obd.kayitliOk && obd.kayitli.length === 0 && obd.bekleyenOk, 'OBD mod 03/07');
  const vin = await P.readVin(elm);
  ok(vin === 'VF7NC5GZTFY000000', 'VIN ' + vin);
  const mil = await P.readMil(elm);
  ok(mil && mil.mil === false, 'MIL');

  if (opt.fcSupported !== false) {
    const c = await P.clearEcu(elm, ecu('motor'), 'UDS');
    ok(c.ok, 'motor silme (0x78 bekleme ile)');
    const again = await P.readEcu(elm, ecu('motor'));
    ok(again.read && again.dtcs.length === 0, 'silme sonrası motor temiz');
    const c2 = await P.clearEcu(elm, ecu('sanziman'), 'KWP');
    ok(c2.ok, 'şanzıman KWP silme');
  }

  const sup = await P.supportedPids(elm);
  ok(sup.has(0x0C) && sup.has(0x5C) && !sup.has(0x23), 'desteklenen PID listesi');
  const rpm = await P.readPid(elm, P.PIDS.find(p => p.pid === '0C'));
  ok(rpm > 700 && rpm < 950, 'devir ' + rpm);
  const vbat = await P.readPid(elm, P.PIDS.find(p => p.pid === '42'));
  ok(Math.abs(vbat - 14.22) < 0.01, 'voltaj ' + vbat);
  ok(elm.countOk === true, 'cevap sayısı eki destekleniyor');
  ok(!log.some(l => l.includes('geç gelen')), 'geç cevap karışması yok');
}

async function psaValues() {
  console.log('Uçtan uca: PSA özel değer tarayıcı + yeni PID tablosu');
  const { elm } = mkPair({});
  await elm.init();
  const m = await P.scanDids(elm, ecu('motor'), [[0xD400, 0xD4FF], [0xF190, 0xF190]]);
  ok(m.proto === 'UDS' && !m.error, 'motor UDS tespiti');
  ok(m.found.map(f => f.hex).join(',') === 'D40A,D40B,D412,F190', 'bulunan DID listesi: ' + m.found.map(f => f.hex).join(','));
  const op = P.rawNumber(m.found[0].data);
  ok(op > 2300 && op < 2900, 'yağ basıncı (demo) ham değer ' + op);
  ok(P.rawNumber(m.found[3].data) === null, '4 bayttan uzun veri sayıya çevrilmez');
  const g = await P.scanDids(elm, ecu('sanziman'), [[0xD400, 0xD4FF]]);
  ok(g.proto === 'KWP' && g.found.length === 1 && g.found[0].hex === '05', 'şanzıman KWP 21xx taraması');
  const r = await P.readDid(elm, ecu('motor'), 0xD40B, 'UDS');
  ok(r.ok && P.rawNumber(r.data) === 3000, 'tek DID okuma');
  let stopped = false, n = 0;
  const s2 = await P.scanDids(elm, ecu('motor'), [[0xD000, 0xD0FF]], { stop: () => n >= 10, onProgress: () => { n++; } });
  ok(s2.stopped && n === 10, 'tarama durdurma');
  const { elm: e2 } = mkPair({ psaBlocked: true });
  await e2.init();
  const b = await P.scanDids(e2, ecu('motor'), [[0xD400, 0xD40F]]);
  ok(b.error === 'Beyin cevap vermedi', 'kablo yokken anlaşılır hata');
  // PID formülleri
  const F = pid => P.PIDS.find(d => d.pid === pid).f;
  ok(F('23')([0x03, 0xAB]) === 93.9, 'yakıt rayı 93,9 bar (gerçek logdaki değer)');
  ok(F('42')([0x36, 0xBA]) === 14.01, 'voltaj 14,01 V (gerçek log)');
  ok(F('0C')([0x0D, 0x98]) === 870, 'devir 870 (gerçek log)');
  ok(F('A6')([0x00, 0x1B, 0x77, 0x40]) === 180000, 'kilometre');
  ok(F('03')([2]) === 'Kapalı döngü (normal)', 'yakıt sistemi metni');
  ok(new Set(P.PIDS.map(d => d.pid)).size === P.PIDS.length, 'PID tablosunda tekrar yok');
  ok(P.DEFAULT_LIVE.every(k => P.PIDS.some(d => d.key === k)), 'varsayılan seçim tabloda');
  ok(P.C4_PRESETS.every(pr => pr.keys.every(k => P.PIDS.some(d => d.key === k) || P.calcByKey(k))), 'C4 B7 hazır tabloları geçerli');
  const vPt = P.decodeVin('VF7NCHNYTFY123456');
  ok(vPt && vPt.isB7 && /PureTech 130/.test(vPt.engine), 'VIN çözücü C4 B7 PureTech');
  ok(P.scaleDid([0x0A, 0x28], { scale: 0.001, dec: 2 }) === 2.6, 'DID formül ölçekleme (mbar -> bar)');
  ok(P.scaleDid([0x76], { offset: -40 }) === 78, 'DID ofset ölçekleme (sıcaklık)');
  ok(P.makeRawPid(0x99).f([0x01, 0x2C]) === '300  [01 2C]', 'bilinmeyen ham OBD PID okuyucu');
  ok(/PureTech/.test(P.mkDtc(0x15, 0xA1, 0x00, 0x09, 'UDS').hint), 'PureTech P15A1 ipucu');
  const rObdM = await P.scanDids(elm, P.findAnyEcu('obd_motor'), [[0xD40A, 0xD40B]]);
  ok(rObdM.proto === 'UDS' && rObdM.found.length === 2, 'OBD 7E0 UDS DID tarama');
  const rObdE = await P.scanDids(elm, P.findAnyEcu('obd_eat6'), [[0xD401, 0xD402]]);
  ok(rObdE.proto === 'UDS' && rObdE.found.length === 2, 'EAT6 7E1 UDS DID tarama');
}

async function realCar() {
  console.log('Uçtan uca: Hüseyin\'in aracı (pin 3/8 + bozuk FC mod 1)');
  const { elm } = mkPair({ psaBlocked: true, fcUserBroken: true });
  const init = await elm.init();
  ok(init.carOk, 'araç bağlı');
  const vin = await P.readVin(elm);
  ok(vin === 'VF7NC5GZTFY000000', 'VIN bozuk FC mod 1 ile de okunur: ' + vin);
  const scan = { ecus: [], obd: await P.readObdCodes(elm) };
  for (const e of P.ECUS) scan.ecus.push(await P.readEcu(elm, e));
  ok(P.psaBlocked(scan), 'pin 3/8 durumu tespit edildi');
  const sup = await P.supportedPids(elm);
  ok(sup.has(0x0C), 'canlı veri PSA taramasından sonra çalışır');
}

async function obdModes() {
  console.log('Birim: hazırlık / mod 06 / çoklu PID / sözlük');
  const rd = P.decodeReadiness([0x81, 0x07, 0xE5, 0x24]);
  ok(rd.mil && rd.count === 1 && !rd.diesel, 'PID 01: lamba + kod sayısı');
  ok(rd.supported === 8 && rd.incomplete === 2, 'PID 01: 8 monitör, 2 eksik (' + rd.supported + '/' + rd.incomplete + ')');
  ok(rd.monitors.find(m => m.name.includes('EVAP')).done === false && rd.monitors.find(m => m.id === 'm0').done, 'EVAP eksik, katalizör tamam');
  ok(P.uasValue(0x16, 1200).v === 80 && P.uasValue(0x16, 1200).unit === '°C', 'UAS 0x16 sıcaklık ölçeği');
  ok(P.uasValue(0x81, 0xFFFF).v === -1, 'UAS işaretli değer');
  ok(Math.abs(P.uasValue(0x0B, 700).v - 0.7) < 1e-9, 'UAS 0x0B volt');
  const t6 = P.parseMode06([0x46, 0xA2, 0x0C, 0x24, 0, 3, 0, 0, 0xFF, 0xFF, 0x01, 0x81, 0x81, 0xFF, 0xFE, 0xFF, 0xF0, 0x00, 0x10, 0x21, 0x84, 0x01, 0x02, 0x00, 0x00, 0x00, 0x01, 0x90]);
  ok(t6.length === 3 && t6[0].tidName.includes('şimdiki') && t6[0].value === 3 && t6[0].pass, 'mod 06 tekleme kaydı');
  ok(t6[1].value === -2 && t6[1].pass, 'mod 06 işaretli test geçti');
  ok(t6[2].value === 512 && !t6[2].pass, 'mod 06 sınır dışı test (512 > 400)');
  const mf = P.misfireSummary(t6);
  ok(mf.cylinders.length === 1 && mf.cylinders[0].cyl === 1 && mf.cylinders[0].cur === 3 && mf.any, 'tekleme özeti');
  const sp = P.splitMulti([0x41, 0x0C, 0x0D, 0x98, 0x05, 0x7B], new Set([0x0C, 0x05]));
  ok(sp && P.toHex(sp[0x0C]) === '0D 98' && sp[0x05][0] === 0x7B, 'çoklu PID cevabı bölme');
  ok(P.splitMulti([0x41, 0x0C, 0x0D, 0x98, 0x05], new Set([0x0C, 0x05])) === null, 'eksik çoklu cevap reddedilir');
  ok(P.splitMulti([0x41, 0x0C, 0x0D, 0x98, 0x99, 0x01], new Set([0x0C, 0x05])) === null, 'bilinmeyen PID reddedilir');
  const ipt = P.decodeIpt([312, 1250, 140, 300, 0, 0, 210, 300]);
  ok(ipt.igncntr === 1250 && ipt.ratios.length === 2 && ipt.ratios[0].ratio === 0.467, 'IPT oranları');
  // Sözlük
  ok(Object.keys(P.DTC_DESC).length > 400, 'sözlükte ' + Object.keys(P.DTC_DESC).length + ' kod');
  const ex = P.searchDtc('p0016-64').exact;
  ok(ex && ex.full === 'P0016-64' && /makullük/.test(ex.ftbText) && /triger/.test(ex.hint), 'kod + hata tipi araması');
  const kw = P.searchDtc('yağ basıncı').list.map(x => x.code);
  ok(kw.includes('P0524') && kw.includes('P15A1'), 'kelime araması: ' + kw.slice(0, 6).join(','));
  ok(/Ateşleme sistemi/.test(P.describe('P0399')), 'listede olmayan kod için aile açıklaması');
  ok(/iletişim kaybı/.test(P.describe('U0199')) && /Modül ile iletişim/.test(P.describe('U0177')), 'U kodları');
  ok(P.hintFor('P0557').includes('vakum'), 'PureTech vakum pompası ipucu');
}

async function obdModesE2E() {
  console.log('Uçtan uca: donmuş kare, hazırlık, mod 06, mod 09, hızlı okuma');
  const { elm, log } = mkPair({ obdDtc: true });
  await elm.init();
  const sup = await P.supportedPids(elm);
  const rd = await P.readReadiness(elm, sup);
  ok(rd.ok && rd.mil && rd.count === 1, 'hazırlık: lamba yanık, 1 kod');
  ok(rd.cycle && rd.cycle.incomplete === 2, 'bu sürüş monitörleri (PID 41)');
  ok(rd.counters.distClr === 320 && rd.counters.warmups === 12, 'silme sonrası sayaçlar');
  const obd = await P.readObdCodes(elm);
  ok(obd.kayitli.length === 1 && obd.kayitli[0].code === 'P0524' && obd.kayitli[0].hint, 'OBD P0524 + ipucu');
  const ff = await P.readFreezeFrame(elm);
  const fv = k => (ff.items.find(i => i.key === k) || {}).value;
  ok(ff.ok && ff.dtc === 'P0524', 'donmuş kare kodu ' + ff.dtc);
  ok(fv('obd:0C') === 4350 && fv('obd:05') === 97 && fv('obd:04') === 82 && fv('obd:5C') === 112 && fv('obd:0D') === 92, 'donmuş kare değerleri');
  ok(fv('obd:03') === 'Açık döngü (yük / yakıt kesme)', 'donmuş kare yakıt sistemi metni');
  const m6 = await P.readMode06(elm, {});
  ok(m6.ok && m6.mids.join(',') === [1, 2, 0x21, 0xA1, 0xA2, 0xA3, 0xA4].join(','), 'mod 06 desteklenen MID listesi');
  ok(m6.tests.length === 12 && m6.failed === 0, 'mod 06: 12 test, hepsi geçti (' + m6.tests.length + ')');
  const c2 = m6.misfire.cylinders.find(c => c.cyl === 2);
  ok(m6.misfire.cylinders.length === 3 && c2.cur === 5 && c2.avg10 === 2, 'silindir 2 tekleme sayacı');
  const m6f = await P.readMode06(elm, { onlyMisfire: true });
  ok(m6f.tests.length === 8, 'sadece tekleme MID\'leri');
  const vi = await P.readVehicleInfo(elm);
  ok(vi.ok && vi.ecus.length === 2, 'mod 09: motor + EAT6');
  const e = vi.ecus[0];
  ok(vi.vin === 'VF7NC5GZTFY000000' && e.calid[0] === 'DEMO-VD46-C4B7' && e.cvn[0] === '1A2B3C4D', 'VIN / CALID / CVN');
  ok(e.name === 'ECM - EngineControl' && vi.ecus[1].name === 'TCM - TransmissionCtl', 'beyin adları');
  ok(e.ipt && e.ipt.igncntr === 1250 && e.ipt.ratios.some(r => r.name.includes('Katalizör') && r.comp === 140), 'IPT sayaçları');
  const mil = await P.readMilFast(elm);
  ok(mil && mil.mil && mil.count === 1, 'kara kutu: hızlı lamba okuma');
  const pend = await P.readPendingFast(elm);
  ok(Array.isArray(pend) && pend.length === 0, 'kara kutu: bekleyen kod yok');
  // Çoklu PID: tek tek okumayla aynı sonuç
  const keys = ['0C', '05', '0D', '04', '0B', '42', '5C', '06', '07', '11'];
  const defs = keys.map(k => P.PIDS.find(d => d.pid === k));
  await P.selectEngineObd(elm);
  const fast = await P.readPidsFast(elm, defs, {});
  ok(elm.multiOk === true, 'çoklu PID destekleniyor');
  ok(keys.every(k => fast['obd:' + k] != null), 'çoklu PID: tüm değerler geldi');
  ok(fast['obd:42'] === 14.22 && fast['obd:5C'] > 85 && fast['obd:0C'] > 700, 'çoklu PID değerleri doğru');
  ok(!log.some(l => l.includes('geç gelen')), 'geç cevap karışması yok');

  const { elm: e2 } = mkPair({ multi: false });
  await e2.init();
  await P.selectEngineObd(e2);
  const f2 = await P.readPidsFast(e2, defs, {});
  ok(e2.multiOk === false && keys.every(k => f2['obd:' + k] != null), 'çoklu PID desteklemeyen araçta tek tek okumaya döner');

  const { elm: e3 } = mkPair({});
  await e3.init();
  const ff0 = await P.readFreezeFrame(e3);
  ok(ff0.ok && !ff0.dtc && !ff0.items.length, 'kayıtlı kod yokken donmuş kare boş');
}

function calcTests() {
  console.log('Birim: hesaplanan değerler, yolculuk, performans, akü, yağ');
  const C = k => P.calcByKey(k);
  ok(C('calc:boost').f({ 'obd:0B': 180, 'obd:33': 100 }) === 0.8, 'turbo basıncı 0,8 bar');
  ok(C('calc:boost').f({ 'obd:0B': 34, 'obd:33': 101 }) === -0.67, 'rölanti vakumu');
  ok(C('calc:torque').f({ 'obd:62': 90, 'obd:63': 230 }) === 207, 'tork 207 Nm');
  ok(C('calc:power').f({ 'obd:62': 90, 'obd:63': 230, 'obd:0C': 5000 }) === 147, 'güç 147 PS');
  ok(C('calc:trim').f({ 'obd:06': 2.3, 'obd:07': -3.1 }) === -0.8, 'toplam trim');
  ok(C('calc:fuelLh').f({ 'obd:10': 4, 'obd:44': 1 }) === 1.31, 'MAF ile L/sa');
  ok(C('calc:fuelLh').f({ 'obd:5E': 2.5 }) === 2.5, 'PID 5E öncelikli');
  const sd = C('calc:fuelLh').f({ 'obd:0B': 34, 'obd:0C': 820, 'obd:0F': 24 });
  ok(sd > 0.8 && sd < 1.0, 'MAP ile tahmini rölanti tüketimi ' + sd);
  ok(C('calc:l100').f({ 'obd:5E': 4, 'obd:0D': 80 }) === 5, 'L/100 km');
  ok(C('calc:l100').f({ 'obd:5E': 1, 'obd:0D': 0 }) === null, 'dururken L/100 yok');
  ok(C('calc:kmh1000').f({ 'obd:0C': 2520, 'obd:0D': 120 }) === 47.6, '1000 devirde hız');
  const sup = new Set([0x0B, 0x0C, 0x0D, 0x0F]);
  ok(P.fuelDeps(sup).join() === 'obd:0B,obd:0C,obd:0F' && C('calc:torque').deps(sup) === null, 'bağımlılık seçimi');
  ok(C('calc:trim').warn(16) && !C('calc:trim').warn(5), 'trim uyarısı');
  // Yolculuk
  const T = P.newTrip();
  for (let i = 0; i < 720; i++) P.tripStep(T, { 'obd:0D': 60, 'obd:5E': 5 }, 5);
  const ts = P.tripSummary(T, '45,50');
  ok(ts.dist === 60 && ts.fuel === 5 && ts.l100 === 8.3 && ts.avgSpeed === 60 && ts.cost === 227.5, 'yolculuk özeti ' + JSON.stringify(ts));
  ok(P.tripStep(P.newTrip(), { 'obd:0D': 100 }, 60).dist < 0.15, 'uzun aralık sınırlandı');
  // Performans
  const run = (id, fn, t1, dt) => { const r = new P.PerfRun(P.PERF_TESTS.find(x => x.id === id)); for (let t = 0; t <= t1 && r.state !== 'done' && r.state !== 'abort'; t = +(t + (dt || 0.1)).toFixed(3)) r.push(t, fn(t)); return r; };
  const a = run('0-100', t => (t < 1 ? 0 : Math.round(10 * (t - 1))), 20);
  ok(a.state === 'done' && Math.abs(a.result.time - 9.95) < 0.06, '0-100: ' + (a.result && a.result.time) + ' sn');
  const q = run('402m', t => (t < 1 ? 0 : Math.round(10 * (t - 1))), 30);
  ok(q.state === 'done' && Math.abs(q.result.time - 17.0) < 0.2 && q.result.speed >= 165, '402 m: ' + (q.result && q.result.time) + ' sn, ' + (q.result && q.result.speed) + ' km/s');
  const b = run('100-0', t => Math.max(0, Math.round(110 - 10 * t)), 20);
  ok(b.state === 'done' && Math.abs(b.result.time - 9.95) < 0.1 && Math.abs(b.result.dist - 138) < 5, '100-0: ' + (b.result && b.result.time) + ' sn, ' + (b.result && b.result.dist) + ' m');
  const m = run('80-120', t => (t < 2 ? 70 : Math.round(70 + 8 * (t - 2))), 20);
  ok(m.state === 'done' && Math.abs(m.result.time - 5) < 0.06, '80-120: ' + (m.result && m.result.time));
  const ab = run('0-100', t => (t < 1 ? 0 : t < 5 ? Math.round(10 * (t - 1)) : 20), 20);
  ok(ab.state === 'abort', 'gaz bırakılınca iptal');
  const nr = run('0-100', () => 30, 5);
  ok(nr.state === 'arm', 'durmadan 0-100 başlamaz');
  // Akü
  ok(P.batterySoc(12.65) === 100 && P.batterySoc(12.24) === 50 && P.batterySoc(11.5) === 0, 'doluluk tablosu');
  const ca = P.crankAnalyze([[0, 12.5], [0.1, 12.5], [0.2, 12.4], [0.3, 10.1], [0.4, 10.4], [0.6, 13.9]]);
  ok(ca.crank && ca.min === 10.1 && P.crankVerdict(ca.min).lvl === 'ok', 'marş analizi');
  ok(P.crankVerdict(9.8).lvl === 'warn' && P.crankVerdict(9.2).lvl === 'bad', 'marş eşikleri');
  ok(P.crankAnalyze([[0, 12.5], [1, 12.5], [2, 12.4]]).min === null, 'marş yoksa en düşük değer yok');
  ok(P.chargeVerdict(14.1).lvl === 'ok' && P.chargeVerdict(12.9).lvl === 'warn' && P.chargeVerdict(12.4).lvl === 'bad' && P.chargeVerdict(15.4).lvl === 'bad', 'şarj eşikleri');
  // Yağ tüketimi ve tarih
  const oc = P.oilConsumption([{ km: '174.000', liters: '0,5' }, { km: '170.000', liters: '0' }, { km: '172000', liters: '0.4' }]);
  ok(oc.seg.length === 2 && oc.seg[0].rate === 0.2 && oc.seg[1].rate === 0.25 && oc.rate === 0.23 && oc.totalKm === 4000, 'yağ tüketimi ' + JSON.stringify(oc));
  ok(P.parseTrDate('20.12.2026') === new Date(2026, 11, 20).getTime() && P.parseTrDate('2026-12-20') === new Date(2026, 11, 20).getTime(), 'tarih çözümü');
  ok(P.parseTrDate('11.2026') === new Date(2026, 10, 15).getTime() && P.parseTrDate('dün') === null, 'ay.yıl tarihi');
}

function healthTests() {
  console.log('Birim: motor sağlık analizi kuralları');
  const rep = (v, n) => Array.from({ length: n || 40 }, (_, i) => (typeof v === 'function' ? v(i) : v));
  const idle = {
    'obd:0C': rep(i => 800 + (i % 2 ? 10 : -10)), 'obd:05': rep(90), 'obd:5C': rep(95), 'obd:06': rep(8), 'obd:07': rep(10),
    'obd:42': rep(14.1), 'obd:23': rep(60), 'obd:14': rep(i => (i % 4 < 2 ? 0.15 : 0.8)), 'obd:15': rep(0.7), 'obd:0B': rep(34)
  };
  const rev = { 'obd:0C': rep(2500, 25), 'obd:06': rep(1, 25), 'obd:07': rep(2, 25), 'obd:14': rep(i => (i % 4 < 2 ? 0.15 : 0.8), 25), 'obd:15': rep(0.7, 25) };
  const r = P.analyzeHealth({ idle, rev, readiness: { ok: true, mil: true, count: 1, incomplete: 0 }, codes: { kayitli: [{ code: 'P0524', desc: 'x' }], bekleyen: [], kayitliOk: true },
    misfire: { ok: true, misfire: { cylinders: [{ cyl: 1, cur: 0, avg10: 0 }, { cyl: 2, cur: 4, avg10: 1 }, { cyl: 3, cur: 0, avg10: 0 }] } } });
  const t = x => r.findings.find(f => f.title === x);
  ok(r.findings[0].lvl === 'bad', 'en ciddi bulgu başta');
  ok(t('Arıza lambası yanıyor') && t('Karışım fakir') && t('Karışım fakir').lvl === 'bad', 'fakir karışım (+18%) sorun');
  ok(/hava kaçağı/.test(t('Karışım fakir').text), 'devirle düzelen fakirlik = hava kaçağı');
  ok(t('Rölanti kararlı') && t('Şarj normal') && t('Yakıt rayı basıncı normal') && t('Soğutma suyu normal'), 'normal bulgular');
  ok(t('Ön oksijen sensörü çalışıyor') && t('Katalizör normal görünüyor'), 'oksijen sensörü ve katalizör');
  ok(t('Tekleme sayıldı') && /Silindir 2: 4/.test(t('Tekleme sayıldı').text), 'tekleme bulgusu');
  const r2 = P.analyzeHealth({ idle: { 'obd:0C': rep(i => 800 + (i % 2 ? 90 : -90)), 'obd:05': rep(50), 'obd:1F': rep(1200), 'obd:06': rep(-6), 'obd:07': rep(-9),
    'obd:14': rep(0.45), 'obd:42': rep(12.5) } });
  const t2 = x => r2.findings.find(f => f.title === x);
  ok(t2('Rölanti dalgalı') && t2('Motor ısınmıyor') && t2('Karışım zengin') && t2('Şarj etmiyor') && t2('Ön oksijen sensörü hareketsiz'), 'arıza senaryosu bulguları: ' + r2.findings.map(f => f.title).join(' | '));
  const r3 = P.analyzeHealth({ idle: { 'obd:0C': rep(0), 'obd:06': rep(0), 'obd:07': rep(0) } });
  ok(r3.findings.some(f => f.title === 'Motor çalışmıyor') && !r3.findings.some(f => /Karışım/.test(f.title)), 'motor kapalıyken karışım değerlendirilmez');
  // Sürüş döngüsü (demo)
  const sim = new P.SimElm(() => {}, { drive: true });
  const st = sim.state(25 + 9.53);
  ok(Math.abs(st.spd - 100) <= 1 && st.rpm > 2000, 'demo sürüş döngüsü 0-100 ≈ 9,5 sn');
  ok(sim.state(50).spd >= 119 && sim.state(50).rpm === sim.state(50).spd * 21, 'demo seyir 120 km/s');
}

async function newFixesAndFeaturesTests() {
  console.log('Birim & uçtan uca: ISO-TP sn, PID_LEN, EAT6, LSPI, termostat, DID şablonları');
  // 1) ISO-TP sıra numarası doğrulama ve 0x0F -> 0x00 sarmalama
  let r = P.parseResponse('688 10 0F 59 02 FF 05 24 00\r688 21 28 00 16 64 2C 01 35\r688 23 00 50 55 55 55 55 55', { rx: '688' });
  ok(r.msgs.length === 1 && r.msgs[0].partial && r.msgs[0].seqErr === true, 'ISO-TP başlıkta sıra atlama yakalanır');
  r = P.parseResponse('00F\r0: 59 02 FF 05 24 00\r2: 28 00 16 64 2C 01 35', { headers: false });
  ok(r.msgs.length === 1 && r.msgs[0].partial && r.msgs[0].seqErr === true, 'ISO-TP başlıksız modda sıra atlama yakalanır');
  // 16 çerçevelik sarmalama (sn: 1..F, 0, 1)
  const totalBytes = 6 + 17 * 7; // 125 bayt
  const lines = ['688 10 ' + P.h2(totalBytes) + ' 62 D4 0A 01 02 03'];
  let sn = 1;
  for (let i = 0; i < 17; i++) {
    lines.push('688 ' + P.h2(0x20 | (sn & 0x0F)) + ' 01 02 03 04 05 06 07');
    sn = (sn + 1) & 0x0F;
  }
  r = P.parseResponse(lines.join('\r'), { rx: '688' });
  ok(r.msgs.length === 1 && !r.msgs[0].partial && !r.msgs[0].seqErr && r.msgs[0].d.length === totalBytes, 'ISO-TP 0x0F->0x00 sıra sarmalama');

  // 2) readVin: NODI baytsız ham 17 bayt ve fiziksel 7E0 okuma
  const rawVin = 'VF7NCHNYTFY123456'.split('').map(c => c.charCodeAt(0));
  ok(P.parseVinMsgs([{ d: [0x49, 0x02, ...rawVin] }]) === 'VF7NCHNYTFY123456', 'VIN NODI baytsız çözüm');
  ok(P.parseVinMsgs([{ d: [0x49, 0x02, 0x01, ...rawVin] }]) === 'VF7NCHNYTFY123456', 'VIN NODI baytlı çözüm');
  ok(P.parseVinMsgs([{ d: [0x49, 0x02, 0x01, ...rawVin], partial: true }]) === '', 'eksik VIN reddedilir');

  // 3) PID_LEN genişletme
  ok(P.PID_LEN[0x8D] === 1 && P.PID_LEN[0x8E] === 1 && P.PID_LEN[0xA2] === 2 && P.PID_LEN[0x9D] === 4 && P.PID_LEN[0xA4] === 4 && P.PID_LEN[0xA6] === 4, 'PID_LEN yeni sabit PID uzunlukları');
  const spNew = P.splitMulti([0x41, 0x8E, 0x85, 0xA6, 0x00, 0x1B, 0x77, 0x40], new Set([0x8E, 0xA6]));
  ok(spNew && spNew[0x8E][0] === 0x85 && P.toHex(spNew[0xA6]) === '00 1B 77 40', 'splitMulti 8E ve A6 bölme');

  // 4) readPendingFast: EAT6 (7E9) bekleyen kodu yakalama
  const { elm: eTcu } = mkPair({ tcuPending: [0x07, 0x41] });
  await eTcu.init();
  const pendTcu = await P.readPendingFast(eTcu);
  ok(pendTcu.length === 1 && pendTcu[0] === 'P0741', 'kara kutu EAT6 7E9 bekleyen kod: ' + pendTcu.join(','));

  // 5) scaleDid işaretli negatif sayı
  ok(P.scaleDid([0xFF, 0xEC], { signed: true, scale: 0.1, dec: 1 }) === -2, 'scaleDid 2 bayt işaretli negatif');
  ok(P.scaleDid([0xFA], { signed: true, scale: 1, dec: 0 }) === -6, 'scaleDid 1 bayt işaretli negatif');

  // 6) PSA_DID_LIB şablonları bütünlük ve uçtan uca deneme
  ok(Array.isArray(P.PSA_DID_LIB) && P.PSA_DID_LIB.length >= 6, 'PSA_DID_LIB şablon sayısı');
  ok(P.PSA_DID_LIB.every(t => P.findAnyEcu(t.ecu) && /^[0-9A-F]{4}$/.test(t.hex) && t.name), 'PSA_DID_LIB geçerli şablonlar');
  const { elm: eLib } = mkPair({});
  await eLib.init();
  const rOil = await P.readDid(eLib, P.findAnyEcu('obd_motor'), 0xD40A, 'UDS');
  const vOil = P.scaleDid(rOil.data, P.PSA_DID_LIB.find(t => t.id === 'pt_oil_p'));
  ok(rOil.ok && vOil > 2 && vOil < 3.2, 'PSA şablonu motor yağ basıncı: ' + vOil);
  const rAtf = await P.readDid(eLib, P.findAnyEcu('obd_eat6'), 0xD401, 'UDS');
  const vAtf = P.scaleDid(rAtf.data, P.PSA_DID_LIB.find(t => t.id === 'eat6_atf'));
  ok(rAtf.ok && vAtf >= 70 && vAtf <= 85, 'PSA şablonu EAT6 yağ sıcaklığı: ' + vAtf);
  const rBsi = await P.readDid(eLib, P.findAnyEcu('bsi'), 0xD410, 'UDS');
  ok(rBsi.ok && P.scaleDid(rBsi.data, P.PSA_DID_LIB.find(t => t.id === 'bsi_soc')) === 84, 'PSA şablonu BSI IBS SOC');

  // 7) EAT6 vites & tork konvertörü kilidi
  ok(P.eat6Analyze({ 'obd:0C': 0, 'obd:0D': 0 }).gear === 0, 'EAT6 motor kapalı');
  ok(P.eat6Analyze({ 'obd:0C': 800, 'obd:0D': 0 }).label === 'Duruyor', 'EAT6 duruyor');
  const g1 = P.eat6Analyze({ 'obd:0C': 2300, 'obd:0D': 15 });
  ok(g1 && g1.gear === 1 && g1.lockCode === 'open', 'EAT6 D1 kalkış açık: ' + JSON.stringify(g1));
  const g4 = P.eat6Analyze({ 'obd:0C': 2250, 'obd:0D': 60 });
  ok(g4 && g4.gear === 4 && g4.lockCode === 'slip', 'EAT6 D4 kayıyor: ' + JSON.stringify(g4));
  const g6 = P.eat6Analyze({ 'obd:0C': 2520, 'obd:0D': 120 });
  ok(g6 && g6.gear === 6 && g6.lockCode === 'lock' && g6.slip === 0, 'EAT6 D6 kilitli: ' + JSON.stringify(g6));
  const gA4 = P.eat6Analyze({ 'obd:0C': 2500, 'obd:0D': 55, 'obd:A4': 1.56 });
  ok(gA4 && gA4.gear === 3, 'EAT6 PID A4 önceliği: ' + JSON.stringify(gA4));
  ok(P.calcByKey('calc:gear').f({ 'obd:0C': 2520, 'obd:0D': 120 }) === 'D6 · Kilitli', 'calc:gear etiketi');

  // 8) 1.2 PureTech LSPI yük riski
  ok(P.lspiRisk({ 'obd:0C': 820, 'obd:04': 24 }) === 0, 'LSPI rölanti 0');
  ok(P.lspiRisk({ 'obd:0C': 4500, 'obd:04': 95 }) === 0, 'LSPI yüksek devir 0');
  const lspiHi = P.lspiRisk({ 'obd:0C': 1550, 'obd:04': 92, 'obd:0B': 185, 'obd:0E': -1 });
  ok(lspiHi >= 80 && P.calcByKey('calc:lspi').warn(lspiHi), 'LSPI yüksek yük uyarısı: ' + lspiHi);

  // 9) Termostat & ısınma eğrisi analizi + demo warmup
  const wuOk = P.analyzeWarmup([[0, 30], [60, 48], [120, 68], [180, 84], [210, 95], [220, 92], [240, 91]]);
  ok(wuOk.ok && wuOk.lvl === 'ok' && wuOk.openTemp === 95, 'termostat normal açılma tespiti: ' + JSON.stringify(wuOk));
  const wuCold = P.analyzeWarmup([[0, 32], [120, 46], [240, 56], [360, 61], [540, 66]]);
  ok(wuCold.ok && wuCold.lvl === 'warn' && /P0128/.test(wuCold.text), 'termostat açık takılma uyarısı');
  const wuHot = P.analyzeWarmup([[0, 80], [60, 98], [120, 112]]);
  ok(wuHot.ok && wuHot.lvl === 'bad', 'termostat aşırı ısınma uyarısı');

  const { elm: eWu, sim: sWu } = mkPair({ drive: true });
  await eWu.init();
  sWu.startWarmup();
  const ect0 = await P.readPid(eWu, P.PIDS.find(d => d.pid === '05'));
  ok(ect0 >= 30 && ect0 < 45, 'demo warmup soğuk başlangıç: ' + ect0);
  sWu.stopWarmup();
}

(async () => {
  await unit();
  await e2e({}, 'normal adaptör');
  await e2e({ fcSupported: false }, 'akış kontrolü desteklemeyen klon');
  await realCar();
  await psaValues();
  await obdModes();
  await obdModesE2E();
  calcTests();
  healthTests();
  await newFixesAndFeaturesTests();
  { const { elm } = mkPair({}); await elm.init(); const sc = { ecus: [], obd: await P.readObdCodes(elm) };
    for (const e of P.ECUS) sc.ecus.push(await P.readEcu(elm, e));
    ok(!P.psaBlocked(sc), 'normal araçta pin uyarısı çıkmaz'); }
  console.log(`\n${pass} geçti, ${fail} hata`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
