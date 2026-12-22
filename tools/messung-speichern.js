#!/usr/bin/env node
/*
 * Misst, wie lange das Speichern des Preisverlaufs (flush() in src/preisverlauf.js) die Seite blockiert.
 *
 *   node tools/messung-speichern.js                     aktueller Stand
 *   node tools/messung-speichern.js alt.js neu.js       mehrere Fassungen von preisverlauf.js vergleichen
 *
 * Alte Fassung zum Vergleich holen: git show <Commit>:src/preisverlauf.js > /tmp/alt.js
 *
 * Das Modul läuft unverändert mit einem nachgebildeten Browser: Es öffnet eine Anzeigenseite und
 * speichert dabei sofort. Gemessen wird vom Lesen des Bestands bis zum Ende des Schreibens,
 * einschließlich JSON-Umwandlung. Der Userscript-Manager selbst (GM_getValue/GM_setValue) kommt im
 * Browser noch dazu. Ohne Abhängigkeiten, Node 18 oder neuer.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const RUNS = 15;
const FIRST_ID = 3000000000;
const KEY = 'kps-ads';

// Bestand mit 1 bis 3 Preisen je Anzeige, bei jedem Lauf gleich
function makeStore(count) {
    const now = Date.now();
    const ads = {};
    for (let i = 0; i < count; i++) {
        // 7919 ist teilerfremd zu den Bestandsgrößen: Alter und Anzeigen-Nummer hängen nicht zusammen
        const l = now - ((i * 7919) % count) * 60000 - 60000;
        const p = [];
        for (let k = i % 3; k >= 0; k--) p.push([l - k * 86400000, `${50 + (i % 900) + k * 10} € VB`]);
        ads[FIRST_ID + i] = { p, f: p[0][0], l };
        if (i % 5 === 0) ads[FIRST_ID + i].o = l;
    }
    return JSON.stringify(ads);
}

// Öffnet eine Anzeigenseite; liefert Dauer des Speicherns (ms) und Zahl der danach gespeicherten Anzeigen
function run(script, stored, adId) {
    let json = stored;
    let loadStart = 0;
    let duration = null;
    const noop = () => {};
    const node = { isConnected: true, appendChild: noop };
    const document = {
        documentElement: node, head: node, visibilityState: 'visible',
        createElement: () => ({ isConnected: true }), querySelector: () => null, addEventListener: noop,
    };
    const window = { location: { pathname: `/s-anzeige/test/${adId}-1-1`, href: `https://www.kleinanzeigen.de/s-anzeige/test/${adId}-1-1` }, addEventListener: noop };
    const KS = {
        isObj: (v) => !!v && typeof v === 'object' && !Array.isArray(v),
        load: (key, def) => {
            if (key !== KEY) return def;
            loadStart = performance.now();
            return JSON.parse(json);
        },
        save: (key, value) => {
            if (key !== KEY) return true;
            json = JSON.stringify(value);
            duration = performance.now() - loadStart;
            return true;
        },
        el: noop, addSettings: noop, onRemoteChange: noop,
    };
    script.runInNewContext({
        KS, window, document, setTimeout, clearTimeout, console,
        MutationObserver: class { observe() {} }, requestAnimationFrame: noop,
    });
    if (duration === null) throw new Error('Das Modul hat nicht gespeichert.');
    return { duration, count: Object.keys(JSON.parse(json)).length };
}

const SCENARIOS = [
    { label: '20.000 Anzeigen, bekannte Anzeige geöffnet', count: 20000, adId: FIRST_ID + 100 },
    { label: '20.000 Anzeigen, neue Anzeige geöffnet', count: 20000, adId: FIRST_ID + 500000 },
    { label: '21.000 Anzeigen, neue Anzeige geöffnet (Aussortieren fällig)', count: 21000, adId: FIRST_ID + 500000 },
];

const files = process.argv.slice(2);
if (!files.length) files.push(path.join(__dirname, '..', 'src', 'preisverlauf.js'));
const scripts = files.map(file => ({ file, script: new vm.Script(fs.readFileSync(file, 'utf8'), { filename: file }) }));

console.log(`Node ${process.version}, je ${RUNS} Läufe\n`);
for (const s of SCENARIOS) {
    const stored = makeStore(s.count);
    console.log(`${s.label} (${(stored.length / 1e6).toFixed(1)} MB)`);
    const results = scripts.map(() => []);
    // Abwechselnd messen, damit Schwankungen des Rechners alle Fassungen gleich treffen; erste 3 Runden: Aufwärmen
    for (let i = -3; i < RUNS; i++) {
        scripts.forEach(({ script }, n) => {
            const r = run(script, stored, s.adId);
            if (i >= 0) results[n].push(r);
        });
    }
    scripts.forEach(({ file }, n) => {
        const ms = results[n].map(r => r.duration).sort((a, b) => a - b);
        const fmt = (v) => v.toFixed(0).padStart(4);
        console.log(`  Median ${fmt(ms[Math.floor(ms.length / 2)])} ms   min ${fmt(ms[0])}   max ${fmt(ms[ms.length - 1])}   danach ${results[n][0].count} Anzeigen   ${file}`);
    });
    console.log('');
}
