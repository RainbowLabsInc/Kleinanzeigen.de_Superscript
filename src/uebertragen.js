/*
 * Modul: Export & Import
 * ----------------------
 * Speichert Preisverlauf, gespeicherte Suchen und Stichwörter als JSON-Datei und liest sie auf
 * einem anderen Rechner wieder ein. Beim Import wird jeder Eintrag geprüft und mit dem
 * vorhandenen Stand zusammengeführt; nichts wird gelöscht oder ersetzt. Es werden keine
 * Anfragen gestellt, die Datei bleibt auf deinem Rechner.
 *
 * Was übertragen wird, melden die Module selbst über KS.addTransfer an:
 *   label          Name in der Anzeige
 *   export()       -> { count, data }
 *   plan(data)     -> null (nicht lesbar) oder { added, existing, invalid, full, apply() };
 *                     plan() ändert nichts, apply() speichert und meldet, ob es geklappt hat
 *
 * Aufbau der Datei: { format, formatVersion, version, exported, data: { <Modul-ID>: … } }
 */

(function () {
    'use strict';

    const FORMAT = 'kleinanzeigen-superscript';
    const FORMAT_VERSION = 1;
    // 20.000 Anzeigen mit vollem Verlauf bleiben darunter
    const MAX_BYTES = 30 * 1024 * 1024;

    const { el, isObj } = KS;
    const fmt = (n) => n.toLocaleString('de-DE');

    // ------------------------------------------------------------------
    // Export
    // ------------------------------------------------------------------

    function buildExport() {
        const data = {};
        const counts = [];
        Object.entries(KS.transfers).forEach(([id, t]) => {
            const part = t.export();
            data[id] = part.data;
            counts.push(`${t.label}: ${fmt(part.count)}`);
        });
        const file = { format: FORMAT, formatVersion: FORMAT_VERSION, version: KS.VERSION, exported: new Date().toISOString(), data };
        return { text: JSON.stringify(file), counts };
    }

    function download(filename, text) {
        const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
        const a = el('a', { href: url, download: filename, style: 'display:none' });
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 2000);
    }

    // Datum im Dateinamen nach Ortszeit
    function fileName() {
        const d = new Date();
        const two = (n) => String(n).padStart(2, '0');
        return `superscript-daten-${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}.json`;
    }

    // ------------------------------------------------------------------
    // Import
    // ------------------------------------------------------------------

    // Prüft die Datei und plant das Zusammenführen, ohne etwas zu ändern. Wirft bei unlesbaren Dateien.
    function planImport(text) {
        let file;
        try { file = JSON.parse(text.replace(/^\uFEFF/, '')); } catch (e) { throw new Error('Die Datei ist kein gültiges JSON.'); }
        if (isObj(file) && file.format === 'kleinanzeigen-blockliste') {
            throw new Error('Das ist eine Blockliste. Die importierst du über den Button „Blockliste“ unten links.');
        }
        if (!isObj(file) || file.format !== FORMAT || !isObj(file.data)) throw new Error('Das ist keine Export-Datei des Superscripts.');
        if (!Number.isInteger(file.formatVersion) || file.formatVersion < 1) throw new Error('Die Export-Datei ist beschädigt.');
        if (file.formatVersion > FORMAT_VERSION) throw new Error('Die Datei stammt aus einer neueren Version. Bitte zuerst das Superscript aktualisieren.');

        const parts = [];
        const notes = [];
        Object.entries(KS.transfers).forEach(([id, t]) => {
            if (!Object.hasOwn(file.data, id)) return;
            const plan = t.plan(file.data[id]);
            if (plan) parts.push({ label: t.label, ...plan });
            else notes.push(`${t.label}: nicht lesbar, wird übersprungen.`);
        });
        if (Object.keys(file.data).some(id => !Object.hasOwn(KS.transfers, id))) {
            notes.push('Die Datei enthält Daten von Modulen, die hier ausgeschaltet oder nicht vorhanden sind. Sie werden übersprungen.');
        }
        const when = new Date(typeof file.exported === 'string' ? file.exported : NaN);
        return { parts, notes, date: Number.isNaN(when.getTime()) ? '' : when.toLocaleDateString('de-DE') };
    }

    function partText(p) {
        return `${p.label}: ` + [
            `${fmt(p.added)} neu`,
            `${fmt(p.existing)} schon vorhanden`,
            p.invalid ? `${fmt(p.invalid)} ungültig (übersprungen)` : '',
            p.full ? `${fmt(p.full)} über der Höchstzahl (entfallen)` : '',
        ].filter(Boolean).join(', ');
    }

    // ------------------------------------------------------------------
    // Einstellungen (im Superscript-Dialog)
    // ------------------------------------------------------------------

    KS.addSettings('uebertragen', () => {
        const out = el('div', { role: 'status' });
        const note = (kind, ...children) => out.replaceChildren(el('div', { className: 'ks-note', dataset: { kind } }, children.flat()));
        const line = (text) => el('div', {}, text);

        const file = el('input', { type: 'file', accept: '.json,application/json', hidden: true, 'aria-label': 'Export-Datei' });
        file.addEventListener('change', async () => {
            const f = file.files[0];
            file.value = ''; // dieselbe Datei lässt sich danach erneut wählen
            if (!f) return;
            try {
                if (f.size > MAX_BYTES) throw new Error('Die Datei ist zu groß für einen Export des Superscripts.');
                const plan = planImport(await f.text());
                if (!plan.parts.length) {
                    note('error', line('In der Datei ist nichts, was sich importieren lässt.'), plan.notes.map(line));
                    return;
                }
                const apply = () => {
                    const failed = plan.parts.filter(p => !p.apply()).map(p => p.label);
                    if (failed.length) note('error', line(`Speichern hat nicht geklappt: ${failed.join(', ')}. Dort ist alles wie vorher.`));
                    else note('ok', line('Zusammengeführt.'), plan.parts.map(p => line(partText(p))));
                };
                note('info',
                    line(`${f.name}${plan.date ? ` vom ${plan.date}` : ''}:`),
                    plan.parts.map(p => line(partText(p))),
                    plan.notes.map(line),
                    el('div', { className: 'ks-row', style: 'margin-top:8px' },
                        el('button', { type: 'button', className: 'ks-action', onclick: apply }, 'Zusammenführen'),
                        el('button', { type: 'button', className: 'ks-action', onclick: () => out.replaceChildren() }, 'Abbrechen')));
            } catch (e) {
                note('error', line(e.message || 'Die Datei lässt sich nicht lesen.'));
            }
        });

        const labels = Object.values(KS.transfers).map(t => t.label);
        return [
            el('h3', {}, 'Export & Import'),
            el('div', { className: 'ks-row' },
                el('button', { type: 'button', className: 'ks-action', disabled: !labels.length, onclick: () => {
                    const { text, counts } = buildExport();
                    const name = fileName();
                    download(name, text);
                    note('ok', line(`${name} wird heruntergeladen.`), line(counts.join(', ')));
                } }, 'Als Datei exportieren'),
                el('button', { type: 'button', className: 'ks-action', disabled: !labels.length, onclick: () => file.click() }, 'Datei importieren …'),
                file),
            out,
            el('p', { className: 'ks-hint' }, (labels.length ? `Enthält: ${labels.join(', ')}. ` : 'Die Module mit übertragbaren Daten sind ausgeschaltet. ')
                + 'Beim Import wird zusammengeführt, vorhandene Einträge bleiben. Die Blockliste hat ihren eigenen Export. '
                + 'Die Datei zeigt, was du gesucht und angesehen hast; gib sie nicht weiter.'),
        ];
    });
})();
