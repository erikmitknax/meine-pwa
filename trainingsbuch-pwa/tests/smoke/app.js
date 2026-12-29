// Durchlauf der ganzen App in jsdom (Training anlegen, Speicherfehler, Gewichtsmodus, Sicherung, Restore, Umbenennen, Zurück-Geste).
// Aufruf: node trainingsbuch-pwa/tests/smoke/app.js [ordner-der-app]
const path = require('path'), http = require('http'), fs = require('fs');
const { JSDOM, VirtualConsole } = require('jsdom');
const ROOT = path.resolve(process.argv[2] || path.join(__dirname, '..', '..'));
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.woff2': 'font/woff2' };

let pass = 0, fail = 0; const errors = [];
const ok = (cond, msg) => { if (cond) { pass++; console.log('  ok   ' + msg); } else { fail++; console.log('  FAIL ' + msg); } };
const tick = (ms = 30) => new Promise(r => setTimeout(r, ms));

const server = http.createServer((req, res) => {
  const p = decodeURIComponent(req.url.split('?')[0]); const f = path.join(ROOT, p === '/' ? 'index.html' : p);
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end('nope'); return; }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' }); res.end(fs.readFileSync(f));
});

(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + server.address().port + '/';
  const vc = new VirtualConsole();
  vc.on('jsdomError', e => { if (!/Not implemented/.test(e.message)) errors.push('jsdomError: ' + e.message + (e.detail ? ' ' + e.detail : '')); });
  vc.on('error', (...a) => errors.push('console.error: ' + a.join(' ')));
  const dom = await JSDOM.fromURL(base + 'index.html', {
    runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      w.Element.prototype.scrollIntoView = function () {};
      w.scrollTo = function () {};
      w.addEventListener('error', e => errors.push('window.onerror: ' + e.message));
      w.addEventListener('unhandledrejection', e => errors.push('unhandledrejection: ' + (e.reason && e.reason.message || e.reason)));
    }
  });
  const w = dom.window, d = w.document;
  await tick(300);
  const $ = s => d.querySelector(s), $$ = s => [...d.querySelectorAll(s)];
  const click = s => { const el = typeof s === 'string' ? $(s) : s; if (!el) throw new Error('nicht gefunden: ' + s); el.click(); };
  const type = (el, v) => { el.value = v; el.dispatchEvent(new w.Event('input', { bubbles: true })); };
  const change = (el, v) => { if (v !== undefined) el.value = v; el.dispatchEvent(new w.Event('change', { bubbles: true })); };
  const LS = k => JSON.parse(w.localStorage.getItem(k) || 'null');
  const toast = () => $('#toast') && !$('#toast').hidden ? $('#toast').textContent : '';
  const view = () => $('#view').textContent;

  console.log('Start');
  ok(!!w.TBLogic, 'logic.js geladen (window.TBLogic)');
  ok(view().includes('Training starten'), 'Startseite zeigt "Training starten"');
  ok(!!$('#brandLogo img[src="logo-holz.png"]') && $('link[rel="icon"]').getAttribute('href') === 'logo-holz.png', 'Neues Logo (Holzfigur) steht in der Kopfzeile und im Browser-Tab');
  ok(!d.querySelector('link[href*="googleapis"]'), 'keine Google-Fonts-Verbindung im HTML');
  ok(d.querySelector('title') && d.querySelector('title').parentNode.tagName === 'HEAD', '<title> steht im <head>');

  console.log('Training anlegen, Gewicht "10 kg" wird zu "10"');
  click('[data-act="startUnit"][data-unit="Push"]'); await tick();
  type($('#addEx'), 'Bankdrücken'); click('[data-act="addEx"]'); await tick();
  type($('input[data-ei="0"][data-si="0"][data-f="w"]'), '10 kg');
  type($('input[data-ei="0"][data-si="0"][data-f="r"]'), '8');
  type($('input[data-ei="0"][data-si="1"][data-f="w"]'), '12,5');
  type($('input[data-ei="0"][data-si="1"][data-f="r"]'), '7');
  ok(LS('tb_draft') && LS('tb_draft').exercises[0].sets[0].w === '10 kg', 'Entwurf wird bei jeder Eingabe gespeichert');
  click('[data-act="save"]'); await tick(60);
  const s1 = Object.values(LS('tb_sessions') || {});
  ok(s1.length === 1, 'Training gespeichert (localStorage)');
  ok(s1[0] && s1[0].exercises[0].sets[0].w === '10' && s1[0].exercises[0].sets[1].w === '12,5', 'Einheit "kg" wurde beim Speichern entfernt');
  ok(view().includes('Bankdrücken') || $$('.card').length === 1, 'Verlauf zeigt das Training');

  console.log('Speicher voll: Fehler wird gemeldet, nichts geht verloren');
  click('[data-act="tab"][data-tab="log"]'); await tick();
  click('[data-act="startUnit"][data-unit="Pull"]'); await tick();
  type($('#addEx'), 'Rudern'); click('[data-act="addEx"]'); await tick();
  type($('input[data-ei="0"][data-si="0"][data-f="r"]'), '10');
  const origSet = w.Storage.prototype.setItem;
  w.Storage.prototype.setItem = function () { const e = new Error('quota'); e.name = 'QuotaExceededError'; throw e; };
  click('[data-act="save"]'); await tick(60);
  ok(/Nicht gespeichert.*Speicher voll/.test(toast()), 'Meldung "Nicht gespeichert: Speicher voll." erscheint (war: stilles "Training gespeichert")');
  ok($$('.ex').length === 1, 'Entwurf bleibt offen');
  w.Storage.prototype.setItem = origSet;
  ok(Object.keys(LS('tb_sessions')).length === 1, 'zweites Training wurde nicht halb gespeichert');
  click('[data-act="save"]'); await tick(60);
  ok(Object.keys(LS('tb_sessions')).length === 2, 'danach lässt sich normal speichern');

  console.log('Gewichtsmodus: Text-Gewicht macht Zahlenfeld nicht mehr kaputt');
  // Übung mit Gummiband-Varianten und einem Zahlenwert in der Historie
  const sess = LS('tb_sessions');
  sess['x1'] = { date: '2026-09-01', unit: 'Pull', note: '', exercises: [{ name: 'Klimmzug', weste: false, griffe: false, sets: [{ w: 'Band rot', r: '5' }, { w: '10', r: '5' }] }], updatedAt: 1 };
  sess['x2'] = { date: '2026-09-02', unit: 'Pull', note: '', exercises: [{ name: 'Seilzug', weste: false, griffe: false, sets: [{ w: 'Band rot', r: '5' }, { w: 'Band blau', r: '5' }] }], updatedAt: 1 };
  w.localStorage.setItem('tb_sessions', JSON.stringify(sess));
  const dom2 = await JSDOM.fromURL(base + 'index.html', { runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true, virtualConsole: vc, beforeParse(w2) { w2.Element.prototype.scrollIntoView = function () {}; w2.scrollTo = function () {}; w2.addEventListener('error', e => errors.push('window.onerror: ' + e.message)); w2.localStorage.setItem('tb_sessions', JSON.stringify(sess)); w2.localStorage.setItem('tb_plans', w.localStorage.getItem('tb_plans') || '{}'); } });
  await tick(300);
  const w2 = dom2.window, d2 = w2.document, q2 = s => d2.querySelector(s), c2 = s => q2(s).click();
  const t2 = (el, v) => { el.value = v; el.dispatchEvent(new w2.Event('input', { bubbles: true })); };
  c2('[data-act="startUnit"][data-unit="Pull"]'); await tick();
  t2(q2('#addEx'), 'Klimmzug'); c2('[data-act="addEx"]'); await tick();
  ok(!!q2('input[data-f="w"][data-ei="0"]') && !q2('.cyc'), 'gemischte Übung (Zahl + Band): Zahlenfeld, kein Varianten-Schalter');
  c2('[data-act="exMenu"][data-ei="0"]'); await tick();
  ok(!!q2('[data-act="wmode"]') && /Gewicht wählen/.test(q2('[data-act="wmode"]').textContent), 'Menü bietet "Gewicht wählen" an');
  c2('[data-act="wmode"]'); await tick();
  ok(!!q2('.cyc'), 'nach Umschalten: Varianten-Schalter');
  c2('[data-act="wmode"]'); await tick();
  ok(!q2('.cyc') && !!q2('input[data-f="w"][data-ei="0"]'), 'zurück auf Zahlenfeld');
  t2(q2('#addEx'), 'Seilzug'); c2('[data-act="addEx"]'); await tick();
  ok(d2.querySelectorAll('.cyc').length >= 1, 'reine Varianten-Übung (nur Bänder) zeigt weiter den Varianten-Schalter');
  c2('[data-act="discard"]'); await tick(); c2('[data-act="discardYes"]'); await tick();
  ok(!!q2('[data-act="tab"][data-tab="settings"][data-open="backup"]') && !q2('[data-tab="data"]'), 'Startseite verlinkt "Sicherung & Import" (keinen Daten-Tab mehr)');

  console.log('Komplett-Sicherung: Export, Restore (zusammenführen und ersetzen), Fehlerfälle');
  const wx = w2, dx = d2, lsx = k => JSON.parse(wx.localStorage.getItem(k) || 'null');
  const qx = s => dx.querySelector(s), cx = s => qx(s).click();
  cx('#gearBtn'); await tick();
  ok(dx.querySelectorAll('.acc').length === 8, 'Einstellungen haben 8 Abschnitte');
  ok(dx.querySelectorAll('.acc.open').length === 0 && dx.querySelectorAll('.acc-b').length === 0, 'alle Abschnitte sind eingeklappt');
  ok([...dx.querySelectorAll('.acc-h')].every(h => h.getAttribute('aria-expanded') === 'false'), 'aria-expanded ist überall "false"');
  const titles = [...dx.querySelectorAll('.acc-h')].map(h => h.textContent);
  ok(['Training', 'Design', 'Logo', 'Signal am Pausenende', 'Sicherung & Wiederherstellung', 'Dropbox-Backup', 'CSV importieren', 'Übungen verwalten'].every(t => titles.some(x => x.includes(t))), 'Titel: Training, Design, Logo, Signal, Sicherung, Dropbox, CSV, Übungen');
  cx('[data-act="acc"][data-id="design"]'); await tick();
  ok(dx.querySelectorAll('.acc.open').length === 1 && !!qx('.swatches'), 'Antippen klappt "Design" auf');
  ok(qx('[data-act="acc"][data-id="design"]').getAttribute('aria-expanded') === 'true', 'aria-expanded wird "true"');
  cx('[data-act="acc"][data-id="backup"]'); await tick();
  ok(dx.querySelectorAll('.acc.open').length === 2 && /Sichern/.test(qx('#view').textContent) && /Wiederherstellen/.test(qx('#view').textContent), 'mehrere Abschnitte können offen sein, Sicherung zeigt Sichern und Wiederherstellen');
  cx('[data-act="acc"][data-id="design"]'); await tick();
  ok(dx.querySelectorAll('.acc.open').length === 1 && !qx('.swatches'), 'nochmal Antippen klappt wieder zu');
  cx('[data-act="tab"][data-tab="log"]'); await tick(); cx('#gearBtn'); await tick();
  ok(dx.querySelectorAll('.acc.open').length === 0, 'beim erneuten Öffnen der Einstellungen ist wieder alles zu');
  cx('[data-act="tab"][data-tab="log"]'); await tick(); cx('[data-act="tab"][data-open="backup"]'); await tick();
  ok(dx.querySelectorAll('.acc.open').length === 1 && qx('.acc.open .acc-h').textContent.includes('Sicherung'), 'Link "Sicherung & Import" öffnet die Einstellungen mit aufgeklapptem Abschnitt Sicherung');
  // Pläne und Hinweise für den Rundlauf anlegen
  const plans = { p1: { name: 'Push Gym', unit: 'Push', exercises: ['Bankdrücken'], order: 1 } };
  wx.localStorage.setItem('tb_plans', JSON.stringify(plans)); wx.localStorage.setItem('tb_exinfo', JSON.stringify({ 'Bankdrücken': 'Sitz 5' })); wx.localStorage.setItem('tb_rest', JSON.stringify({ 'Bankdrücken': 120 }));
  const dom3 = await JSDOM.fromURL(base + 'index.html', { runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true, virtualConsole: vc, beforeParse(w3) { w3.Element.prototype.scrollIntoView = function () {}; w3.scrollTo = function () {}; w3.addEventListener('error', e => errors.push('window.onerror: ' + e.message)); for (const k of ['tb_sessions', 'tb_plans', 'tb_exinfo', 'tb_rest']) w3.localStorage.setItem(k, wx.localStorage.getItem(k)); w3.localStorage.setItem('tb_tab', JSON.stringify('data')); } });
  await tick(300);
  const w3 = dom3.window, d3 = w3.document, q = s => d3.querySelector(s), c = s => q(s).click(), L3 = k => JSON.parse(w3.localStorage.getItem(k) || 'null');
  const tp = (el, v) => { el.value = v; el.dispatchEvent(new w3.Event('input', { bubbles: true })); };
  const t3 = () => q('#toast') && !q('#toast').hidden ? q('#toast').textContent : '';
  ok(/Sicherung & Wiederherstellung/.test(q('#view').textContent) && !q('.acc.open'), 'alter gespeicherter Tab "data" öffnet die Einstellungen, alles eingeklappt');
  c('[data-act="acc"][data-id="backup"]'); await tick();
  c('[data-act="exportJSON"]'); await tick(60);
  const exp = q('#expText');
  ok(!!exp, 'JSON-Export fällt ohne Download-Möglichkeit auf Text zum Kopieren zurück');
  const backupText = exp ? exp.value : '{}';
  const parsedBackup = w3.TBLogic.parseBackup(backupText);
  ok(!parsedBackup.error && parsedBackup.counts.sessions === Object.keys(L3('tb_sessions')).length && parsedBackup.counts.plans === 1, 'Export lässt sich wieder einlesen, nichts fehlt');
  const nSess = Object.keys(L3('tb_sessions')).length;

  const pick = async (text, name = 'trainingsbuch-komplett.json') => { const inp = q('#bkIn'); Object.defineProperty(inp, 'files', { value: [{ name, text: () => Promise.resolve(text) }], configurable: true }); inp.dispatchEvent(new w3.Event('change', { bubbles: true })); await tick(60); };
  await pick('das ist kein json');
  ok(/kein gültiges JSON/.test(q('#view').textContent), 'kaputte Datei: verständliche Fehlermeldung');
  c('[data-act="restoreCancel"]'); await tick();
  await pick(JSON.stringify({ app: 'kippen', version: 1 }));
  ok(/keine Trainingsbuch-Sicherung/.test(q('#view').textContent), 'fremde Datei wird abgelehnt');
  c('[data-act="restoreCancel"]'); await tick();

  // Neue Sicherung mit zusätzlichem Training und neuerer Version eines vorhandenen
  const b = JSON.parse(backupText);
  const firstId = Object.keys(b.sessions)[0];
  b.sessions['neu1'] = { date: '2026-08-01', unit: 'Beine', note: 'alt', exercises: [{ name: 'Kniebeuge', weste: false, griffe: false, sets: [{ w: '100', r: '5' }] }], updatedAt: 5 };
  b.sessions[firstId].updatedAt = 9e15; b.sessions[firstId].note = 'aus Sicherung';
  b.plans['p2'] = { name: 'Beine', unit: 'Beine', exercises: ['Kniebeuge'] };
  await pick(JSON.stringify(b));
  ok(/Zusammenführen/.test(q('#view').textContent) && /1 neue Trainings/.test(q('#view').textContent) && /1 werden durch die neuere/.test(q('#view').textContent), 'Vorschau Zusammenführen: 1 neu, 1 aktualisiert');
  ok(Object.keys(L3('tb_sessions')).length === nSess, 'Vorschau ändert noch nichts');
  c('[data-act="restoreRun"]'); await tick(60);
  const after = L3('tb_sessions');
  ok(Object.keys(after).length === nSess + 1 && after['neu1'] && after[firstId].note === 'aus Sicherung', 'Zusammenführen: neues Training da, neuere Fassung übernommen');
  ok(Object.keys(L3('tb_plans')).length === 2, 'Zusammenführen: fehlender Plan ergänzt');
  ok(/Wiederhergestellt: 1 neu, 1 aktualisiert/.test(t3()), 'Meldung nennt das Ergebnis');

  // Ersetzen mit Rückfrage
  const b2 = JSON.parse(backupText);
  await pick(JSON.stringify(b2));
  c('[data-act="restoreMode"][data-v="replace"]'); await tick();
  ok(/entfernt/.test(q('#view').textContent), 'Vorschau Ersetzen nennt, was entfernt wird');
  c('[data-act="restoreAskReplace"]'); await tick();
  ok(/Wirklich ersetzen/.test(q('#view').textContent), 'Ersetzen verlangt eine Bestätigung');
  c('[data-act="restoreRun"]'); await tick(60);
  ok(Object.keys(L3('tb_sessions')).length === nSess && !L3('tb_sessions')['neu1'] && Object.keys(L3('tb_plans')).length === 1, 'Ersetzen: Stand entspricht genau der Sicherung');

  // Speicher voll beim Wiederherstellen: alles oder nichts
  await pick(JSON.stringify(b));
  const before = w3.localStorage.getItem('tb_sessions');
  const orig3 = w3.Storage.prototype.setItem; w3.Storage.prototype.setItem = function () { const e = new Error('q'); e.name = 'QuotaExceededError'; throw e; };
  c('[data-act="restoreRun"]'); await tick(60);
  w3.Storage.prototype.setItem = orig3;
  ok(/Nicht wiederhergestellt/.test(t3()) && w3.localStorage.getItem('tb_sessions') === before, 'Speicher voll beim Restore: Meldung, Daten unverändert');
  c('[data-act="restoreCancel"]'); await tick();

  console.log('Übung umbenennen und zusammenführen');
  c('[data-act="acc"][data-id="manage"]'); await tick();
  const sel = q('#rnFrom');
  ok(!!sel && [...sel.options].some(o => o.textContent === 'Bankdrücken'), 'Auswahl enthält vorhandene Übungen');
  // Tippfehler-Übung anlegen
  const s3 = L3('tb_sessions'); s3['typo'] = { date: '2026-10-05', unit: 'Push', note: '', exercises: [{ name: 'Bankdrucken', weste: false, griffe: false, sets: [{ w: '45', r: '5' }] }], updatedAt: 1 };
  w3.localStorage.setItem('tb_sessions', JSON.stringify(s3));
  const dom4 = await JSDOM.fromURL(base + 'index.html', { runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true, virtualConsole: vc, beforeParse(w4) { w4.Element.prototype.scrollIntoView = function () {}; w4.scrollTo = function () {}; for (const k of ['tb_sessions', 'tb_plans', 'tb_exinfo', 'tb_rest']) w4.localStorage.setItem(k, w3.localStorage.getItem(k)); w4.localStorage.setItem('tb_tab', JSON.stringify('data')); } });
  await tick(300);
  const w4 = dom4.window, d4 = w4.document, q4 = s => d4.querySelector(s), c4 = s => q4(s).click(), L4 = k => JSON.parse(w4.localStorage.getItem(k) || 'null');
  c4('[data-act="acc"][data-id="manage"]'); await tick();
  const s4 = q4('#rnFrom'); s4.value = 'Bankdrucken'; s4.dispatchEvent(new w4.Event('change', { bubbles: true })); await tick();
  const to = q4('#rnTo'); to.value = 'Bankdrücken'; to.dispatchEvent(new w4.Event('input', { bubbles: true }));
  c4('[data-act="rnPrepare"]'); await tick();
  ok(/gibt es schon, beide werden zusammengeführt/.test(q4('#view').textContent) && /1 Trainings/.test(q4('#view').textContent), 'Vorschau: Zusammenführen mit vorhandener Übung, 1 Training betroffen');
  ok(!!q4('#rnTo').readOnly, 'Namensfeld ist während der Bestätigung gesperrt');
  c4('[data-act="rnApply"]'); await tick(60);
  const after4 = L4('tb_sessions');
  ok(!Object.values(after4).some(s => s.exercises.some(e => e.name === 'Bankdrucken')) && after4['typo'].exercises[0].name === 'Bankdrücken', 'alter Name ist überall weg');
  ok(/ist jetzt/.test(q4('#toast').textContent), 'Meldung bestätigt das Umbenennen');
  c4('[data-act="rnPrepare"]'); await tick();
  ok(/Wähle eine Übung/.test(q4('#toast').textContent), 'leere Auswahl: freundlicher Hinweis statt Fehler');

  console.log('Zurück-Geste');
  c4('[data-act="tab"][data-tab="hist"]'); await tick();
  c4('[data-act="tab"][data-tab="prog"]'); await tick();
  ok(w4.document.querySelector('.tab.on') && /Fortschritt/.test(w4.document.querySelector('.tab.on').textContent), 'Fortschritt ist offen');
  w4.history.back(); await tick(100);
  ok(/Verlauf/.test(w4.document.querySelector('.tab.on').textContent), 'Zurück führt zu Verlauf');
  w4.history.back(); await tick(100);
  ok(errors.length === 0, 'zweites Zurück wirft keinen Fehler');

  console.log('Fortschritt rendert');
  c4('[data-act="tab"][data-tab="prog"]'); await tick();
  ok(!!q4('svg.chart') || /Noch keine Daten|Für diese Kennzahl/.test(q4('#view').textContent), 'Diagramm oder Hinweis wird angezeigt');

  console.log('Fortschritt: alle Sätze, Trend, Auswahl, Zeitraum');
  const many = {};
  for (let i = 0; i < 15; i++) {
    const d = new Date(Date.UTC(2026, 8, 1 + i * 2)).toISOString().slice(0, 10);
    many['m' + i] = { date: d, unit: 'Push', note: '', exercises: [{ name: 'Bankdrücken', weste: false, griffe: false, sets: [{ w: String(60 + i), r: '8' }, { w: String(55 + i), r: '10' }, { w: String(50 + i), r: '12' }] }], updatedAt: i + 1 };
  }
  const dom5 = await JSDOM.fromURL(base + 'index.html', { runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true, virtualConsole: vc, beforeParse(w5) { w5.Element.prototype.scrollIntoView = function () {}; w5.scrollTo = function () {}; w5.addEventListener('error', e => errors.push('window.onerror: ' + e.message)); w5.localStorage.setItem('tb_sessions', JSON.stringify(many)); w5.localStorage.setItem('tb_tab', JSON.stringify('prog')); w5.localStorage.setItem('tb_progEx', JSON.stringify('Bankdrücken')); } });
  await tick(300);
  const w5 = dom5.window, q5 = x => w5.document.querySelector(x), qa5 = x => w5.document.querySelectorAll(x), c5 = x => q5(x).dispatchEvent(new w5.MouseEvent('click', { bubbles: true }));
  ok(qa5('svg.chart .hit').length === 12, 'Standard: die letzten 12 Trainings, je eine Tippfläche');
  ok(qa5('svg.chart circle.dot').length === 36, 'jeder Satz ist ein Punkt (12 Trainings × 3 Sätze)');
  ok(qa5('svg.chart circle.pt').length === 12 && !!q5('svg.chart .trend'), 'Top-Sätze und Trendlinie sind eingezeichnet');
  ok(/▲ \+14 kg/.test(q5('.trendline').textContent) || /▲ \+11 kg/.test(q5('.trendline').textContent), 'Entwicklung mit Pfeil: ' + q5('.trendline').textContent.trim());
  ok(/74/.test(q5('.readout').textContent) && /74×8/.test(q5('.setlist').textContent.replace(/\s/g, '')) , 'ausgewählt ist das letzte Training, alle seine Sätze stehen darunter');
  c5('svg.chart .hit[data-i="0"]'); await tick();
  ok(/63/.test(q5('.readout').textContent) && /63×8/.test(q5('.setlist').textContent) && /58×10/.test(q5('.setlist').textContent) && /53×12/.test(q5('.setlist').textContent), 'Tippen auf ein Training zeigt dessen drei Sätze');
  c5('[data-act="range"][data-r="0"]'); await tick();
  ok(qa5('svg.chart .hit').length === 15, '„Alle“ zeigt alle 15 Trainings');
  c5('[data-act="metric"][data-m="vol"]'); await tick();
  ok(qa5('svg.chart circle.dot').length === 0 && qa5('svg.chart circle.pt').length === 15, 'Volumen: nur eine Linie, keine Satzpunkte');
  dom5.window.close();

  console.log('Satz fertig: Haken, automatische Pause, Restzeit, gemessene Dauer');
  const prior = { h1: { date: '2026-10-01', unit: 'Push', note: '', exercises: [{ name: 'Bankdrücken', weste: false, griffe: false, sets: [{ w: '60', r: '8' }, { w: '60', r: '8' }, { w: '55', r: '10' }] }], updatedAt: 1 } };
  const plans6 = { p1: { name: 'Push A', unit: 'Push', exercises: ['Bankdrücken', 'Schulterdrücken'] } };
  const dom6 = await JSDOM.fromURL(base + 'index.html', { runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true, virtualConsole: vc, beforeParse(w6) { w6.Element.prototype.scrollIntoView = function () {}; w6.scrollTo = function () {}; w6.addEventListener('error', e => errors.push('window.onerror: ' + e.message)); w6.localStorage.setItem('tb_sessions', JSON.stringify(prior)); w6.localStorage.setItem('tb_plans', JSON.stringify(plans6)); } });
  await tick(300);
  const w6 = dom6.window, q6 = x => w6.document.querySelector(x), qa6 = x => [...w6.document.querySelectorAll(x)], c6 = x => q6(x).click(), L6 = k => JSON.parse(w6.localStorage.getItem(k) || 'null');
  const t6 = (el, v) => { el.value = v; el.dispatchEvent(new w6.Event('input', { bubbles: true })); };
  c6('[data-act="startPlan"]'); await tick(60);
  ok(qa6('.chk').length === 6, 'jeder Satz hat einen Haken (2 Übungen × 3 Sätze)');
  ok(/ca\. 12 Min/.test(q6('#tbar').textContent) && /geplant/.test(q6('#tbar').textContent), 'vor dem Start: geplante Dauer 6 × 45 s + 5 × 90 s Pause = 12 Min: ' + q6('#tbar').textContent.trim());
  c6('.chk[data-ei="0"][data-si="0"]'); await tick(60);
  const dr = L6('tb_draft');
  ok(dr.exercises[0].sets[0].done === true && dr.exercises[0].sets[0].w === '60' && dr.exercises[0].sets[0].r === '8', 'Haken übernimmt leere Felder vom letzten Training (60 × 8) und merkt sich den Zeitpunkt');
  ok(q6('.set.done') && q6('.chk.on'), 'abgehakter Satz ist markiert');
  ok(!q6('#restbar').hidden && /Pause · Bankdrücken · Satz 1/.test(q6('#restbar').textContent), 'Pause startet automatisch');
  ok(/Noch ca\. 11 Min/.test(q6('#tbar').textContent) && /1 von 6 Sätzen/.test(q6('#tbar').textContent), 'Restzeit: 5 Sätze × 45 s + 4 × 90 s + laufende Pause = 11 Min: ' + q6('#tbar').textContent.trim());
  c6('.chk[data-ei="0"][data-si="0"]'); await tick(30);
  ok(!L6('tb_draft').exercises[0].sets[0].done && /geplant/.test(q6('#tbar').textContent) && q6('#restbar').hidden, 'Haken wieder weg: Satz offen, Pause gestoppt, Anzeige wieder „geplant“');
  c6('.chk[data-ei="1"][data-si="0"]'); await tick(30);
  ok(/Wiederholungen/.test(q6('#toast').textContent) && !L6('tb_draft').exercises[1].sets[0].done, 'ohne Wiederholungen und ohne Vorlage lässt sich kein Satz abhaken');
  for (let j = 0; j < 3; j++) { if (j) c6(`.chk[data-ei="0"][data-si="${j}"]`); else c6('.chk[data-ei="0"][data-si="0"]'); await tick(20); }
  for (let j = 0; j < 3; j++) { t6(q6(`input[data-ei="1"][data-si="${j}"][data-f="r"]`), '10'); c6(`.chk[data-ei="1"][data-si="${j}"]`); await tick(20); }
  ok(/Fertig/.test(q6('#tbar').textContent) && /6 von 6/.test(q6('#tbar').textContent) && q6('#tbar').style.getPropertyValue('--p') === '1', 'alle Sätze abgehakt: Balken voll, „Fertig“');
  ok(q6('#restbar').hidden, 'nach dem letzten Satz startet keine Pause mehr');
  c6('[data-act="save"]'); await tick(80);
  const sv = Object.values(L6('tb_sessions')).find(x => x.exercises.some(e => e.name === 'Schulterdrücken'));
  ok(sv && Number.isFinite(sv.dur) && sv.dur >= 45 && sv.dur <= 60, 'gemessene Dauer gespeichert (Satzdauer 45 s + Zeit zwischen erstem und letztem Haken): ' + (sv && sv.dur) + ' s');
  ok(sv && sv.exercises.every(e => e.sets.every(st => !('done' in st) && !('at' in st))), 'Haken-Daten stehen nicht im gespeicherten Training');
  ok(/Training gespeichert · \d+ s/.test(q6('#toast').textContent) && /\d+ s/.test(q6('.s-meta').textContent), 'Meldung und Verlauf zeigen die Dauer');
  c6('[data-act="edit"]'); await tick(60);
  ok(qa6('.chk').length === 0 && !q6('#tbar'), 'beim Bearbeiten gibt es weder Haken noch Balken');
  c6('[data-act="save"]'); await tick(80);
  ok(Object.values(L6('tb_sessions')).find(x => x.exercises.some(e => e.name === 'Schulterdrücken')).dur === sv.dur, 'Bearbeiten behält die gemessene Dauer');
  c6('#gearBtn'); await tick(); c6('[data-act="acc"][data-id="training"]'); await tick();
  c6('[data-act="setsec"][data-v="60"]'); await tick();
  ok(L6('tb_setsec') === 60 && /Satzdauer 60 s/.test(q6('.acc-h').parentNode.textContent + qa6('.acc-h').map(h => h.textContent).join()), 'Satzdauer lässt sich in den Einstellungen ändern und bleibt gespeichert');
  dom6.window.close();

  console.log('Android-App: Countdown in der Benachrichtigung');
  const rtCalls = [], lnCalls = [];
  const dom7 = await JSDOM.fromURL(base + 'index.html', { runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true, virtualConsole: vc, beforeParse(w7) {
    w7.Element.prototype.scrollIntoView = function () {}; w7.scrollTo = function () {}; w7.addEventListener('error', e => errors.push('window.onerror: ' + e.message));
    w7.localStorage.setItem('tb_sessions', JSON.stringify(prior)); w7.localStorage.setItem('tb_plans', JSON.stringify(plans6));
    const ok7 = async () => ({ display: 'granted' });
    w7.Capacitor = { isNativePlatform: () => true, Plugins: {
      LocalNotifications: { checkPermissions: ok7, requestPermissions: ok7, createChannel: async () => {}, deleteChannel: async () => {}, cancel: async () => {}, schedule: async o => { lnCalls.push(o); }, removeAllDeliveredNotifications: async () => {} },
      RestTimer: { start: async o => { rtCalls.push(['start', o]); }, cancel: async () => { rtCalls.push(['cancel']); } } } };
  } });
  await tick(300);
  const w7 = dom7.window, q7 = x => w7.document.querySelector(x), c7 = x => q7(x).click();
  c7('[data-act="startPlan"]'); await tick(60);
  c7('.chk[data-ei="0"][data-si="0"]'); await tick(80);
  const st7 = rtCalls.filter(c => c[0] === 'start');
  ok(st7.length === 1 && st7[0][1].seconds >= 88 && st7[0][1].seconds <= 90 && st7[0][1].title === 'Pause · Bankdrücken', 'Haken startet den Countdown in der Benachrichtigung (90 s, Übungsname im Titel): ' + JSON.stringify(st7[0] && st7[0][1]));
  ok(lnCalls.length === 1, 'das Signal am Pausenende wird weiter eingeplant');
  rtCalls.length = 0;
  c7('[data-act="stopRest"]'); await tick(40);
  ok(rtCalls.some(c => c[0] === 'cancel'), 'Stopp entfernt den Countdown aus der Benachrichtigung');
  rtCalls.length = 0;
  c7('.chk[data-ei="0"][data-si="1"]'); await tick(80);
  c7('.chk[data-ei="0"][data-si="1"]'); await tick(40);
  ok(rtCalls.filter(c => c[0] === 'start').length === 1 && rtCalls.some(c => c[0] === 'cancel'), 'Haken zurücknehmen entfernt den Countdown wieder');
  dom7.window.close();

  console.log('Logo: Umstellung von der alten Hantel, eigenes Bild bleibt');
  const mkLogoDom = async (settings) => { const dm = await JSDOM.fromURL(base + 'index.html', { runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true, virtualConsole: vc, beforeParse(wl) { wl.Element.prototype.scrollIntoView = function () {}; wl.scrollTo = function () {}; wl.addEventListener('error', e => errors.push('window.onerror: ' + e.message)); wl.localStorage.setItem('tb_settings', JSON.stringify(settings)); } }); await tick(250); return dm; };
  const dA = await mkLogoDom({ theme: 'gold', logo: 'hantel' });
  ok(!!dA.window.document.querySelector('#brandLogo img[src="logo-holz.png"]'), 'altes Standard-Logo (Hantel) wird zum neuen Logo');
  dA.window.document.querySelector('#gearBtn').click(); await tick();
  dA.window.document.querySelector('[data-act="acc"][data-id="logo"]').click(); await tick();
  const lgs = [...dA.window.document.querySelectorAll('.logos .lg')];
  ok(lgs.length === 10 && lgs.some(b => /Holzfigur/.test(b.textContent) && b.querySelector('img')) && lgs.find(b => /Holzfigur/.test(b.textContent)).classList.contains('on'), 'Logo-Auswahl zeigt „Holzfigur“ mit Bild und als gewählt');
  lgs.find(b => /Hantel/.test(b.textContent)).click(); await tick();
  ok(!!dA.window.document.querySelector('#brandLogo svg') && JSON.parse(dA.window.localStorage.getItem('tb_settings')).logo === 'hantel', 'die Hantel lässt sich bewusst wieder wählen');
  dA.window.close();
  const dB = await mkLogoDom({ theme: 'gold', logo: 'custom', logoData: 'data:image/png;base64,iVBORw0KGgo=' });
  ok(!!dB.window.document.querySelector('#brandLogo img[src^="data:image/png"]'), 'ein selbst gewähltes Bild bleibt erhalten');
  dB.window.close();
  const dC = await mkLogoDom({ theme: 'gold', logo: 'blitz' });
  ok(!!dC.window.document.querySelector('#brandLogo svg'), 'eine andere bewusst gewählte Form bleibt erhalten');
  dC.window.close();

  console.log('Übung im Training tauschen');
  const prior9 = { h1: { date: '2026-10-01', unit: 'Push', note: '', exercises: [
    { name: 'Bankdrücken', weste: false, griffe: false, sets: [{ w: '60', r: '8' }, { w: '60', r: '8' }, { w: '55', r: '10' }] },
    { name: 'Dips', weste: true, griffe: false, sets: [{ w: '', r: '12' }, { w: '', r: '10' }] },
    { name: 'Trizepsdrücken', weste: false, griffe: false, sets: [{ w: '20', r: '12' }] }], updatedAt: 1 } };
  const dom9 = await JSDOM.fromURL(base + 'index.html', { runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true, virtualConsole: vc, beforeParse(w9) { w9.Element.prototype.scrollIntoView = function () {}; w9.scrollTo = function () {}; w9.addEventListener('error', e => errors.push('window.onerror: ' + e.message)); w9.localStorage.setItem('tb_sessions', JSON.stringify(prior9)); w9.localStorage.setItem('tb_plans', JSON.stringify(plans6)); } });
  await tick(300);
  const w9 = dom9.window, q9 = x => w9.document.querySelector(x), qa9 = x => [...w9.document.querySelectorAll(x)], c9 = x => q9(x).click(), L9 = k => JSON.parse(w9.localStorage.getItem(k) || 'null');
  const t9 = (el, v) => { el.value = v; el.dispatchEvent(new w9.Event('input', { bubbles: true })); };
  const names9 = () => qa9('.ex-name').map(i => i.value).join(' | ');
  c9('[data-act="startPlan"]'); await tick(60);
  ok(names9() === 'Bankdrücken | Schulterdrücken', 'Start: Plan mit Bankdrücken und Schulterdrücken');
  c9('[data-act="exMenu"][data-ei="0"]'); await tick();
  ok(!!q9('[data-act="swapOpen"][data-ei="0"]'), 'Menü der Übung hat „Übung tauschen“');
  c9('[data-act="swapOpen"][data-ei="0"]'); await tick();
  const chips9 = qa9('.swapbox .chip').map(b => b.textContent);
  ok(chips9.includes('Dips') && chips9.includes('Trizepsdrücken') && !chips9.includes('Bankdrücken') && !chips9.includes('Schulterdrücken'), 'Vorschläge: andere Übungen der Einheit, ohne die schon im Training: ' + chips9.join(', '));
  c9('.swapbox .chip[data-name="Dips"]'); await tick(60);
  ok(names9() === 'Dips | Schulterdrücken', 'Tausch per Vorschlag: gleiche Stelle, Reihenfolge bleibt');
  ok(qa9('.ex')[0].querySelectorAll('.set').length === 3, 'Satzanzahl bleibt erhalten (3)');
  ok(/Zuletzt/.test(qa9('.ex')[0].textContent) && /12/.test(qa9('.ex')[0].querySelector('.last').textContent) && !!qa9('.ex')[0].querySelector('.tag'), 'Zuletzt-Zeile und Weste kommen von der neuen Übung (Dips)');
  ok(L9('tb_draft').exercises[0].name === 'Dips' && !q9('.swapbox') && /Bankdrücken → Dips/.test(q9('#toast').textContent), 'Entwurf gespeichert, Panel zu, Meldung „Bankdrücken → Dips“');
  c9('[data-act="exMenu"][data-ei="1"]'); await tick(); c9('[data-act="swapOpen"][data-ei="1"]'); await tick();
  t9(q9('#swapIn'), 'Dips'); c9('[data-act="swapGo"][data-ei="1"]'); await tick();
  ok(names9() === 'Dips | Schulterdrücken' && /schon im Training/.test(q9('#toast').textContent), 'dieselbe Übung doppelt wird abgelehnt');
  t9(q9('#swapIn'), ''); c9('[data-act="swapGo"][data-ei="1"]'); await tick();
  ok(/Wähle oder tippe/.test(q9('#toast').textContent), 'leeres Feld: freundlicher Hinweis');
  t9(q9('#swapIn'), 'Seitheben'); c9('[data-act="swapGo"][data-ei="1"]'); await tick(60);
  ok(names9() === 'Dips | Seitheben' && /Neue Übung/.test(qa9('.ex')[1].querySelector('.last').textContent), 'freie Eingabe: neue Übung ohne Verlauf wird übernommen');
  // Schon eingetragene Sätze: Rückfrage, laufende Pause stoppt
  t9(q9('input[data-ei="1"][data-si="0"][data-f="r"]'), '12');
  c9('.chk[data-ei="1"][data-si="0"]'); await tick(60);
  ok(!q9('#restbar').hidden, 'Vorbereitung: Pause läuft für Seitheben');
  c9('[data-act="exMenu"][data-ei="1"]'); await tick(); c9('[data-act="swapOpen"][data-ei="1"]'); await tick();
  c9('.swapbox .chip'); await tick();
  ok(/gehen dabei verloren/.test(q9('.swapbox').textContent) && names9() === 'Dips | Seitheben', 'mit eingetragenen Sätzen kommt erst eine Rückfrage');
  c9('[data-act="swapCancel"]'); await tick();
  ok(names9() === 'Dips | Seitheben' && L9('tb_draft').exercises[1].sets[0].r === '12', '„Nein“ ändert nichts');
  c9('[data-act="swapOpen"][data-ei="1"]'); await tick();   // das Menü ist nach „Nein“ noch offen
  c9('.swapbox .chip[data-name="Trizepsdrücken"]'); await tick(); c9('[data-act="swapYes"]'); await tick(60);
  const dr9 = L9('tb_draft');
  ok(dr9.exercises[1].name === 'Trizepsdrücken' && dr9.exercises[1].sets.every(st => !st.r && !st.w && !st.done), '„Ja“ tauscht, die alten Sätze sind weg');
  ok(q9('#restbar').hidden, 'die Pause der getauschten Übung wird gestoppt');

  console.log('Reserve je Satz (RIR)');
  const rb = (e, s) => q9(`.rirb[data-ei="${e}"][data-si="${s}"]`);
  ok(rb(0, 0).textContent.startsWith('–') && !rb(0, 0).classList.contains('on'), 'Knopf je Satz, anfangs leer („–“)');
  c9('.rirb[data-ei="0"][data-si="0"]'); await tick();
  ok(rb(0, 0).querySelector('b').textContent === '0' && rb(0, 0).classList.contains('on'), '1. Tipp: 0');
  c9('.rirb[data-ei="0"][data-si="0"]'); await tick(); c9('.rirb[data-ei="0"][data-si="0"]'); await tick();
  ok(rb(0, 0).querySelector('b').textContent === '2' && rb(0, 1).querySelector('b').textContent === '–', 'jeder Tipp erhöht um 1, andere Sätze bleiben leer');
  rb(0, 0).dispatchEvent(new w9.MouseEvent('pointerdown', { bubbles: true, clientX: 50, clientY: 50 }));
  rb(0, 0).dispatchEvent(new w9.MouseEvent('pointermove', { bubbles: true, clientX: 53, clientY: 52 })); await tick(650);   // leichtes Zittern bricht nicht ab
  rb(0, 0).dispatchEvent(new w9.MouseEvent('pointerup', { bubbles: true })); rb(0, 0).click(); await tick();
  ok(rb(0, 0).querySelector('b').textContent === '–' && !('rir' in L9('tb_draft').exercises[0].sets[0]), 'gedrückt halten löscht (der Klick danach zählt nicht)');
  c9('.rirb[data-ei="0"][data-si="1"]'); await tick(); c9('.rirb[data-ei="0"][data-si="1"]'); await tick();
  c9('.rirb[data-ei="0"][data-si="2"]'); await tick(); rb(0, 2).dispatchEvent(new w9.MouseEvent('contextmenu', { bubbles: true, cancelable: true })); await tick();
  ok(rb(0, 2).querySelector('b').textContent === '–', 'auch das „Kontextmenü“ des Handys beim langen Drücken löscht');
  rb(0, 1).dispatchEvent(new w9.MouseEvent('pointerdown', { bubbles: true, clientX: 5, clientY: 5 }));
  rb(0, 1).dispatchEvent(new w9.MouseEvent('pointermove', { bubbles: true, clientX: 60, clientY: 5 })); await tick(650);
  ok(rb(0, 1).querySelector('b').textContent === '1', 'wer den Finger wegzieht (Scrollen), löscht nichts');
  t9(q9('input[data-ei="0"][data-si="0"][data-f="r"]'), '8'); t9(q9('input[data-ei="0"][data-si="1"][data-f="r"]'), '7'); await tick();
  c9('[data-act="save"]'); await tick(100);
  const saved9 = Object.values(L9('tb_sessions')).find(s => s.date !== '2026-10-01');
  ok(saved9 && saved9.exercises[0].sets[1].rir === 1 && !('rir' in saved9.exercises[0].sets[0]), 'gespeichert: Reserve 1 nur am 2. Satz');
  ok(/Reserve –·1/.test(w9.document.body.textContent), 'im Verlauf steht „Reserve –·1“');
  dom9.window.close();
  dom9.window.close();

  console.log('Verlauf: Kalender mit Trainingstagen');
  const nowC = new Date(), yC = nowC.getFullYear(), mC = nowC.getMonth();
  const dayC = (y, m, d) => `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const pm = new Date(yC, mC - 1, 10);
  const mkS = (date, unit, i) => ({ date, unit, note: '', exercises: [{ name: 'Bankdrücken', weste: false, griffe: false, sets: [{ w: '60', r: '8' }] }], updatedAt: i });
  const seedC = { c1: mkS(dayC(yC, mC, 3), 'Push', 1), c2: mkS(dayC(yC, mC, 3), 'Pull', 2), c3: mkS(dayC(yC, mC, 5), 'Push', 3), c4: mkS(dayC(pm.getFullYear(), pm.getMonth(), 10), 'Beine', 4) };
  const dom10 = await JSDOM.fromURL(base + 'index.html', { runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true, virtualConsole: vc, beforeParse(w10) { w10.Element.prototype.scrollIntoView = function () {}; w10.scrollTo = function () {}; w10.addEventListener('error', e => errors.push('window.onerror: ' + e.message)); w10.localStorage.setItem('tb_sessions', JSON.stringify(seedC)); w10.localStorage.setItem('tb_tab', JSON.stringify('hist')); } });
  await tick(300);
  const w10 = dom10.window, q10 = x => w10.document.querySelector(x), qa10 = x => [...w10.document.querySelectorAll(x)], c10 = x => q10(x).click();
  const has10 = () => qa10('.cal-day.has:not(.out)');
  const stat10 = l => qa10('.cal .stat').find(e => e.textContent.includes(l)).querySelector('b').textContent.replace(/\s/g, '');
  ok(!!q10('.cal') && qa10('.cal-wd').map(e => e.textContent).join('') === 'MoDiMiDoFrSaSo', 'Kalender mit Wochentagen Mo bis So steht im Verlauf');
  ok(/\d{4}/.test(q10('.cal-head b').textContent), 'Monat und Jahr stehen oben: ' + q10('.cal-head b').textContent);
  ok(has10().length === 2, 'zwei Trainingstage sind grün markiert (3. und 5.)');
  const day3 = qa10('.cal-day.has').find(e => e.dataset.date === dayC(yC, mC, 3));
  ok(day3 && day3.querySelector('b').textContent === '2' && day3.querySelector('i').textContent === '3', 'am 3. stehen 2 Trainings (Zahl in der Zelle)');
  ok(qa10('.cal-day.has').find(e => e.dataset.date === dayC(yC, mC, 5)).querySelector('b').textContent === '1', 'am 5. steht 1 Training');
  ok(stat10('Trainings') === '3' && stat10('Trainingstage').startsWith('2/'), 'Monatssummen: 3 Trainings an 2 Tagen');
  ok(qa10('.cal-day.today').length <= 1, 'höchstens der heutige Tag ist hervorgehoben');
  ok(qa10('.list .card').length === 4, 'darunter stehen weiter alle 4 Trainings');
  const cnt10 = u => (qa10('[data-act="histFilter"]').find(b => b.dataset.unit === u) || { querySelector: () => null }).querySelector('.cnt');
  ok(cnt10('Alle').textContent === '4' && cnt10('Push').textContent === '2' && cnt10('Pull').textContent === '1' && cnt10('Beine').textContent === '1' && !cnt10('Bauch'), 'Zähler an den Filtern: Alle 4, Push 2, Pull 1, Beine 1, ohne Bauch (kein Training)');
  ok(/Push: 2 Trainings insgesamt/.test(qa10('[data-act="histFilter"][data-unit="Push"]')[0].getAttribute('aria-label')), 'Zähler hat eine Beschriftung für Screenreader');
  c10('.cal-day.has[data-date="' + dayC(yC, mC, 3) + '"]'); await tick();
  ok(qa10('.list .card').length === 2 && /Nur/.test(q10('.dayfilter').textContent) && q10('.cal-day.sel'), 'Tipp auf den 3.: nur die 2 Trainings dieses Tages, Hinweis „Nur …“');
  c10('.cal-day.has[data-date="' + dayC(yC, mC, 3) + '"]'); await tick();
  ok(qa10('.list .card').length === 4 && !q10('.dayfilter'), 'nochmal tippen: wieder alle');
  c10('[data-act="histFilter"][data-unit="Push"]'); await tick();
  ok(has10().length === 2 && qa10('.cal-day.has').find(e => e.dataset.date === dayC(yC, mC, 3)).querySelector('b').textContent === '1' && stat10('Trainings') === '2', 'Filter „Push“: Kalender zählt nur Push (am 3. nur 1)');
  ok(cnt10('Push').textContent === '2' && cnt10('Alle').textContent === '4', 'die Zähler bleiben beim Filtern die Gesamtzahlen');
  c10('[data-act="histFilter"][data-unit="Alle"]'); await tick();
  const title0 = q10('.cal-head b').textContent;
  c10('[data-act="calPrev"]'); await tick();
  ok(q10('.cal-head b').textContent !== title0 && stat10('Trainings') === '1' && !!q10('[data-act="calToday"]'), 'Vormonat: anderer Titel, 1 Training, Link zum aktuellen Monat');
  c10('[data-act="calToday"]'); await tick();
  ok(q10('.cal-head b').textContent === title0 && !q10('[data-act="calToday"]'), 'zurück zum aktuellen Monat');
  c10('[data-act="calNext"]'); await tick();
  ok(stat10('Trainings') === '0' && qa10('.cal-day.has').length === 0, 'Folgemonat ohne Trainings: nichts grün');
  dom10.window.close();

  console.log('Fehler im Log');
  ok(errors.length === 0, errors.length ? errors.slice(0, 8).join(' | ') : 'keine Fehler in der Konsole');
  console.log(`\n${pass} ok, ${fail} fehlgeschlagen`);
  server.close(); process.exit(fail ? 1 : 0);
})().catch(e => { console.error('ABBRUCH', e); server.close(); process.exit(2); });
