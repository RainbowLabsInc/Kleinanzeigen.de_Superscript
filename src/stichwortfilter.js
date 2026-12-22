/*
 * Modul: Stichwortfilter
 * ----------------------
 * Blendet Anzeigen in Suchergebnissen und Bestandslisten (/s-…) aus, deren Titel oder
 * Kurzbeschreibung eins deiner Stichwörter enthält. Es stellt dafür keine Anfragen, sondern
 * liest nur, was ohnehin in der Liste steht.
 *
 * Schreibweise der Stichwörter (Groß-/Kleinschreibung egal):
 *   defekt     am Wortanfang: „defekt“, „Defekter“, aber nicht „Displaydefekt“
 *   *defekt    überall, auch mitten im Wort: „Displaydefekt“
 *   "rad"      nur als ganzes Wort: „Rad“, aber nicht „Radio“
 *   suche nach mehrere Wörter müssen genau so hintereinander stehen
 *
 * Die Stichwörter verwaltest du in den Superscript-Einstellungen. Auf der Startseite und auf
 * der Anzeigenseite blendet das Modul nichts aus.
 */

(function () {
    'use strict';

    const CONFIG = {
        keys: {
            words: 'ksw-words',         // ['defekt', '*bastler', '"rad"', ...]
            settings: 'ksw-settings',
        },
        defaultSettings: {
            mode: 'collapse',           // 'collapse' = Hinweiszeile, 'hide' = ganz ausblenden
            titleOnly: false,           // nur den Titel prüfen, nicht die Kurzbeschreibung
        },
        max: 200,
        wordMin: 2,                     // ohne * und Anführungszeichen; ein Buchstabe träfe fast alles
        wordMax: 60,
        // Kurzbeschreibung einer Karte (Rückfall: alle Absätze), Stand 10/2026
        descriptionSelectors: ['.aditem-main--middle--description'],
        // Bedienelemente der Module, die nicht zum Text der Anzeige gehören
        foreignUi: '.ksw-ui, .kps-ui, .klm-wrap, .klm-menu, .kua-ui',
    };

    const { el, load, save, isObj } = KS;

    const path = window.location.pathname;
    const isListPage = path.startsWith('/s-') && !path.startsWith('/s-anzeige/');

    // ------------------------------------------------------------------
    // Stichwörter
    // ------------------------------------------------------------------

    const normText = (v) => String(v || '').normalize('NFC').toLowerCase();

    // '"Rad"' -> { core: 'rad', exact: true }, '*rad' -> { core: 'rad', anywhere: true }
    function parseWord(word) {
        const t = normText(word).trim();
        const quoted = t.match(/^["„“”»«](.+)["“”„«»]$/);
        if (quoted) return { core: quoted[1].trim(), exact: true, anywhere: false };
        return { core: t.replace(/^\*+|\*+$/g, '').trim(), exact: false, anywhere: t.startsWith('*') };
    }

    // Einheitliche Schreibweise, sonst null (zu kurz, zu lang, kein Text)
    function cleanWord(raw) {
        if (typeof raw !== 'string') return null;
        const text = raw.normalize('NFC').replace(/\s+/g, ' ').trim();
        const p = parseWord(text);
        if (text.length > CONFIG.wordMax || p.core.length < CONFIG.wordMin || !/[\p{L}\p{N}]/u.test(p.core)) return null;
        const inner = p.exact ? text.slice(1, -1).trim() : text.replace(/^\*+|\*+$/g, '').trim();
        return p.exact ? `"${inner}"` : (p.anywhere ? '*' : '') + inner;
    }

    // Hängt neue Stichwörter an. Vorhandene bleiben, Groß-/Kleinschreibung zählt nicht als Unterschied.
    function mergeWords(current, incoming) {
        const words = current.slice();
        const have = new Set(words.map(normText));
        const out = { words, added: 0, existing: 0, invalid: 0, full: 0 };
        incoming.forEach(raw => {
            const w = cleanWord(raw);
            if (!w) out.invalid++;
            else if (have.has(normText(w))) out.existing++;
            else if (words.length >= CONFIG.max) out.full++;
            else { words.push(w); have.add(normText(w)); out.added++; }
        });
        return out;
    }

    function loadWords() {
        const raw = load(CONFIG.keys.words, []);
        return Array.isArray(raw) ? mergeWords([], raw).words : [];
    }

    function loadSettings() {
        const s = { ...CONFIG.defaultSettings };
        const raw = load(CONFIG.keys.settings, {});
        if (isObj(raw)) {
            if (['collapse', 'hide'].includes(raw.mode)) s.mode = raw.mode;
            if (typeof raw.titleOnly === 'boolean') s.titleOnly = raw.titleOnly;
        }
        return s;
    }

    function matcherOf(word) {
        const p = parseWord(word);
        const core = p.core.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
        return {
            word,
            re: new RegExp((p.anywhere ? '' : '(?<![\\p{L}\\p{N}])') + core + (p.exact ? '(?![\\p{L}\\p{N}])' : ''), 'u'),
        };
    }

    let words = [];
    let matchers = [];
    let settings = loadSettings();

    function useWords(list) {
        words = list;
        matchers = list.map(matcherOf);
    }
    useWords(loadWords());

    // ------------------------------------------------------------------
    // Karten lesen (gleiche Logik wie in "Preisverlauf & Gesehen")
    // ------------------------------------------------------------------

    function getAdIdFromUrl(url) {
        // /s-anzeige/<slug>/<adId>-<kategorie>-<ort>
        const m = String(url || '').match(/\/s-anzeige\/[^/]+\/(\d+)/);
        return m ? m[1] : null;
    }

    const adIdOfLink = (a) => getAdIdFromUrl(a.getAttribute('href'));

    const containsOnlyAd = (node, adId) => Array.from(node.querySelectorAll('a[href*="/s-anzeige/"]')).every(a => adIdOfLink(a) === adId);

    // Alle Karten eines Dokuments: Map Karte -> Anzeigen-Nummer
    function findAdCards(doc) {
        const cards = new Map();
        doc.querySelectorAll('article.aditem[data-adid]').forEach(c => cards.set(c, c.dataset.adid));
        doc.querySelectorAll('a[href*="/s-anzeige/"]').forEach(link => {
            if (link.closest(`${CONFIG.foreignUi}, article.aditem[data-adid]`)) return;
            const adId = adIdOfLink(link);
            if (!adId) return;
            let card = null;
            let node = link.parentElement;
            while (node && node !== doc.body && containsOnlyAd(node, adId)) {
                card = node;
                node = node.parentElement;
            }
            if (card) cards.set(card, adId);
        });
        return cards;
    }

    function readCard(card) {
        const own = (n) => !n.closest(CONFIG.foreignUi);
        const titleEl = Array.from(card.querySelectorAll('h2, h3, .text-module-begin a, .ellipsis')).find(own)
            || Array.from(card.querySelectorAll('a[href*="/s-anzeige/"]')).find(a => own(a) && a.textContent.trim());
        const title = titleEl ? titleEl.textContent.replace(/\s+/g, ' ').trim() : '';
        let parts = [];
        for (const sel of CONFIG.descriptionSelectors) {
            parts = Array.from(card.querySelectorAll(sel));
            if (parts.length) break;
        }
        if (!parts.length) parts = Array.from(card.querySelectorAll('p')).filter(own);
        return { title, description: parts.map(p => p.textContent).join('\n') };
    }

    // Erstes passendes Stichwort einer Karte oder null
    function matchCard(info) {
        // Trennzeichen dazwischen: Titelende und Textanfang sind keine Wortgruppe
        const text = normText(settings.titleOnly ? info.title : `${info.title}\n|\n${info.description}`);
        const hit = matchers.find(m => m.re.test(text));
        return hit ? hit.word : null;
    }

    // Für den Zähler der gespeicherten Suchen: Anzeigen-Nummern, die der Filter ausblenden würde
    KS.filteredAdIds = (doc) => {
        const out = new Set();
        if (matchers.length) findAdCards(doc).forEach((adId, card) => { if (matchCard(readCard(card))) out.add(adId); });
        return out;
    };

    // ------------------------------------------------------------------
    // Styles
    // ------------------------------------------------------------------

    // Klappt auch die Blockliste die Karte ein, gilt deren Hinweiszeile; sonst wäre die Karte leer
    const styleEl = document.createElement('style');
    styleEl.textContent = `
        [data-ksw-hidden] { display: none !important; }
        [data-ksw-state="collapsed"]:not([data-kua-state="collapsed"]) > :not(.ksw-note) { display: none !important; }
        [data-ksw-state="collapsed"] { min-height: 0 !important; height: auto !important; }
        .ksw-note {
            display: flex; align-items: center; flex-wrap: wrap; gap: 6px 10px;
            padding: 8px 12px; margin: 0; border: 1px dashed #c9c7c2; border-radius: 8px;
            background: #f7f6f3; color: #555; font-size: 13px; line-height: 1.4; text-align: left;
        }
        .ksw-note[data-kind="revealed"] { border-style: solid; margin-bottom: 6px; }
        .ksw-note-text { flex: 1 1 200px; min-width: 0; }
        .ksw-note button {
            padding: 2px 10px; border-radius: 999px; border: 1px solid #c9c7c2; background: #fff;
            color: #1e1e1e; font: inherit; font-size: 12px; font-weight: 600; cursor: pointer;
        }
        .ksw-note button:hover, .ksw-note button:focus-visible { border-color: #1e1e1e; outline: none; }
        /* Unten links über dem Button „Blockliste“ */
        .ksw-pill {
            position: fixed; left: 16px; bottom: 56px; z-index: 2147482500;
            padding: 6px 12px; border-radius: 999px; border: 1px solid #d0d0cc;
            background: #fff; color: #1e1e1e; font: inherit; font-size: 13px; font-weight: 600;
            box-shadow: 0 4px 14px rgba(0,0,0,.15); cursor: pointer;
        }
        .ksw-pill:hover, .ksw-pill:focus-visible { border-color: #1e1e1e; outline: none; }

        .ksw-manage { display: grid; gap: 8px; }
        .ksw-input { flex: 1; min-width: 0; padding: 6px 10px; border: 1px solid #c9c7c2; border-radius: 8px; background: #fff; }
        .ksw-input:focus { outline: 2px solid #1e1e1e; outline-offset: -1px; }
        .ksw-words { display: flex; flex-wrap: wrap; gap: 6px; margin: 0; padding: 0; list-style: none; }
        .ksw-word {
            display: inline-flex; align-items: center; gap: 2px; max-width: 100%; padding: 2px 2px 2px 10px;
            border: 1px solid #d0d0cc; border-radius: 999px; background: #f7f6f3; font-size: 13px;
        }
        .ksw-word span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .ksw-word button {
            flex: none; width: 24px; height: 24px; padding: 0; border: 0; border-radius: 999px;
            background: transparent; cursor: pointer; line-height: 1;
        }
        .ksw-word button:hover, .ksw-word button:focus-visible { background: #e3e1dc; outline: none; }
    `;
    const ensureStyles = () => { if (!styleEl.isConnected) (document.head || document.documentElement).appendChild(styleEl); };

    // ------------------------------------------------------------------
    // Liste filtern
    // ------------------------------------------------------------------

    const revealed = new Set(); // in diesem Seitenaufruf vorübergehend eingeblendete Anzeigen
    let hiddenCount = 0;
    let pill = null;

    // Beim Ganz-Ausblenden auch das umgebende <li> ausblenden, sonst bleiben Lücken
    function hideTarget(card, adId) {
        const li = card.parentElement && card.parentElement.closest('li');
        return li && containsOnlyAd(li, adId) ? li : card;
    }

    // Klicks in komplett verlinkten Karten dürfen nicht zur Anzeige navigieren
    function noteBar(kind, text, actions) {
        const bar = el('div', { className: 'ksw-ui ksw-note', dataset: { kind } },
            el('span', { className: 'ksw-note-text' }, text),
            actions.map(([label, onclick]) => el('button', { type: 'button', onclick }, label)));
        ['mousedown', 'mouseup', 'pointerdown', 'pointerup'].forEach(t => bar.addEventListener(t, e => e.stopPropagation()));
        bar.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); });
        return bar;
    }

    const openWords = () => KS.openSettings('stichwort');

    function applyCard(card, adId) {
        const info = readCard(card);
        const word = matchCard(info);
        const mode = !word ? 'visible' : revealed.has(adId) ? 'revealed' : settings.mode === 'hide' ? 'hidden' : 'collapsed';
        const barText = mode === 'collapsed' ? `Ausgeblendet (Stichwort ${quote(word)}): ${info.title || 'Anzeige ' + adId}`
            : mode === 'revealed' ? `Enthält dein Stichwort ${quote(word)}` : '';
        const bar = card.querySelector(':scope > .ksw-note');
        const target = hideTarget(card, adId);

        // Nur eingreifen, wenn sich etwas geändert hat oder die Seite unsere Änderungen entfernt hat
        if ((card.dataset.kswState || '') !== (barText ? mode : '')) {
            if (barText) card.dataset.kswState = mode; else delete card.dataset.kswState;
        }
        if (target.hasAttribute('data-ksw-hidden') !== (mode === 'hidden')) target.toggleAttribute('data-ksw-hidden', mode === 'hidden');
        if ((bar ? bar.dataset.kind + bar.firstChild.textContent : '') !== (barText ? mode + barText : '')) {
            if (bar) bar.remove();
            if (barText) {
                card.prepend(noteBar(mode, barText, [
                    mode === 'collapsed'
                        ? ['Kurz zeigen', () => { revealed.add(adId); apply(); }]
                        : ['Wieder einklappen', () => { revealed.delete(adId); apply(); }],
                    ['Stichwörter …', openWords],
                ]));
            }
        }
        return mode === 'hidden' || mode === 'collapsed';
    }

    // Stichwort für Hinweise: ohne doppelte Anführungszeichen
    const quote = (word) => `„${word.replace(/"/g, '')}“`;

    function updatePill() {
        if (!hiddenCount) {
            if (pill) pill.remove();
            return;
        }
        if (!pill) pill = el('button', { type: 'button', className: 'ksw-ui ksw-pill', title: 'Stichwörter verwalten', onclick: openWords });
        const text = `${hiddenCount} durch Stichwort ausgeblendet`;
        if (pill.textContent !== text) pill.textContent = text;
        if (!pill.isConnected) document.body.appendChild(pill);
    }

    function apply() {
        if (!isListPage) return;
        ensureStyles();
        const hidden = new Set();
        findAdCards(document).forEach((adId, card) => { if (applyCard(card, adId)) hidden.add(adId); });
        hiddenCount = hidden.size;
        updatePill();
    }

    // ------------------------------------------------------------------
    // Einstellungen (im Superscript-Dialog)
    // ------------------------------------------------------------------

    // Ändern immer auf dem frisch geladenen Stand, damit parallel offene Tabs nichts überschreiben
    function storeWords(list) {
        const ok = save(CONFIG.keys.words, list);
        useWords(loadWords());
        apply();
        return ok;
    }

    function setSetting(key, value) {
        settings = { ...loadSettings(), [key]: value };
        save(CONFIG.keys.settings, settings);
        apply();
        if (redraw) redraw();
    }

    let redraw = null; // zeichnet die Verwaltung im offenen Dialog neu

    const plural = (n) => `${n} Stichw${n === 1 ? 'ort' : 'örter'}`;

    function addReport(r) {
        return [
            r.added ? `${plural(r.added)} hinzugefügt` : '',
            r.existing ? `${r.existing} schon vorhanden` : '',
            r.invalid ? `${r.invalid} nicht übernommen (${CONFIG.wordMin} bis ${CONFIG.wordMax} Zeichen)` : '',
            r.full ? `${r.full} nicht übernommen (höchstens ${CONFIG.max})` : '',
        ].filter(Boolean).join(', ') + '.';
    }

    function manageBox() {
        const list = el('ul', { className: 'ksw-words', 'aria-label': 'Stichwörter' });
        const status = el('p', { className: 'ks-hint', role: 'status' });
        const input = el('input', { className: 'ksw-input', type: 'text', placeholder: 'z. B. defekt, Bastler, "suche"',
            'aria-label': 'Neue Stichwörter, mit Komma getrennt' });

        const draw = (message) => {
            list.replaceChildren(...words.map(w => el('li', { className: 'ksw-word' },
                el('span', { title: w }, w),
                el('button', { type: 'button', title: 'Entfernen', 'aria-label': `${w} entfernen`, onclick: () => {
                    storeWords(loadWords().filter(x => normText(x) !== normText(w)));
                    draw(`${quote(w)} entfernt.`);
                    input.focus();
                } }, '×'))));
            status.textContent = [message || '',
                !words.length ? 'Noch keine Stichwörter.' : isListPage ? `Auf dieser Seite ausgeblendet: ${hiddenCount}.` : ''].filter(Boolean).join(' ');
        };
        const add = () => {
            const parts = input.value.split(/[,;\n]/).filter(s => s.trim());
            if (!parts.length) return;
            const r = mergeWords(loadWords(), parts);
            const ok = storeWords(r.words);
            if (ok && !r.invalid && !r.full) input.value = '';
            draw(ok ? addReport(r) : 'Speichern hat nicht geklappt.');
            input.focus();
        };
        input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); add(); } });
        redraw = () => draw();
        draw();
        return el('div', { className: 'ksw-manage' },
            el('div', { className: 'ks-row' }, input, el('button', { type: 'button', className: 'ks-action', onclick: add }, 'Hinzufügen')),
            list, status);
    }

    KS.addSettings('stichwort', () => {
        ensureStyles();
        return [
            el('h3', {}, 'Stichwortfilter'),
            manageBox(),
            KS.radio('ksw-mode', 'Treffer als Hinweiszeile einklappen („Kurz zeigen“ möglich)', settings.mode === 'collapse', () => setSetting('mode', 'collapse')),
            KS.radio('ksw-mode', 'Treffer ganz ausblenden', settings.mode === 'hide', () => setSetting('mode', 'hide')),
            KS.checkbox('Nur den Titel prüfen, nicht die Kurzbeschreibung', settings.titleOnly, v => setSetting('titleOnly', v)),
            el('p', { className: 'ks-hint' }, 'Ein Stichwort trifft am Wortanfang: „defekt“ findet auch „defekter“. '
                + 'Mit * davor trifft es auch mitten im Wort (*defekt findet „Displaydefekt“), in Anführungszeichen nur das ganze Wort ("rad"). '
                + 'Geprüft wird nur der Text in der Ergebnisliste, nicht die ganze Beschreibung.'),
        ];
    });

    // ------------------------------------------------------------------
    // Export und Import
    // ------------------------------------------------------------------

    KS.addTransfer('stichwort', {
        label: 'Stichwörter',
        export: () => ({ count: loadWords().length, data: { words: loadWords() } }),
        plan: (data) => {
            const incoming = isObj(data) && Array.isArray(data.words) ? data.words.slice(0, 5000) : null;
            if (!incoming) return null;
            const merge = () => mergeWords(loadWords(), incoming);
            const { added, existing, invalid, full } = merge();
            return { added, existing, invalid, full, apply: () => storeWords(merge().words) };
        },
    });

    // ------------------------------------------------------------------
    // Start
    // ------------------------------------------------------------------

    const reload = () => {
        useWords(loadWords());
        settings = loadSettings();
        apply();
        if (redraw) redraw();
    };
    KS.onRemoteChange(CONFIG.keys.words, reload);
    KS.onRemoteChange(CONFIG.keys.settings, reload);
    window.addEventListener('pageshow', (e) => { if (e.persisted) reload(); });

    apply();
    if (isListPage) {
        // Nachgeladene Ergebnisse und neu aufgebaute Karten, gebündelt einmal pro Frame
        let scheduled = false;
        new MutationObserver(() => {
            if (scheduled) return;
            scheduled = true;
            requestAnimationFrame(() => { scheduled = false; apply(); });
        }).observe(document.documentElement, { childList: true, subtree: true });
    }
})();
