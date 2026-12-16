/* ==================== Konstanter ==================== */
const THRESHOLDS = [
    { min: 3.0, klasse: 'status-sterk',    tekst: 'Sterk' },
    { min: 2.5, klasse: 'status-god',       tekst: 'God' },
    { min: 1.8, klasse: 'status-tilfreds',  tekst: 'Tilfredsstillende' },
    { min: 1.5, klasse: 'status-moderat',   tekst: 'Moderat risiko' },
    { min: 1.0, klasse: 'status-svak',      tekst: 'Svak' },
    { min: -Infinity, klasse: 'status-kritisk', tekst: 'Kritisk' }
];

const STRESS_SCENARIOS = [
    { navn: 'Basis',            pp: 0 },
    { navn: 'Moderat stress',   pp: 2 },
    { navn: 'Alvorlig stress',  pp: 4 },
    { navn: 'Ekstrem stress',   pp: 6 }
];

const BANKRAV = [
    { navn: 'Obligasjonsfinansiering', terskel: 1.8 },
    { navn: 'Bankfinansiering (normalt)', terskel: 2.0 },
    { navn: 'Komfortabelt nivå', terskel: 2.5 },
    { navn: 'Sterkt nivå', terskel: 3.0 }
];

const STORAGE_KEY = 'stresstest_foretak_v1';

/* ==================== Verktøyfunksjoner ==================== */
function formaterNOK(tall) {
    if (tall === null || tall === undefined || isNaN(tall)) return '';
    return Math.round(tall).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '\u00A0');
}

function formaterDesimal(tall, desimaler) {
    if (tall === null || isNaN(tall)) return '';
    return tall.toFixed(desimaler || 2).replace('.', ',');
}

function formaterProsent(tall, desimaler) {
    if (tall === null || isNaN(tall)) return '';
    return tall.toFixed(desimaler || 2).replace('.', ',') + ' %';
}

function parseNorskTall(str) {
    if (!str && str !== 0) return NaN;
    str = String(str);
    const cleaned = str.replace(/[\s\u00A0]/g, '').replace(',', '.').replace('%', '').trim();
    return cleaned === '' ? NaN : parseFloat(cleaned);
}

function getStatus(icr) {
    for (const t of THRESHOLDS) {
        if (icr >= t.min) return t;
    }
    return THRESHOLDS[THRESHOLDS.length - 1];
}

function statusBadge(icr) {
    const s = getStatus(icr);
    const span = document.createElement('span');
    span.className = 'status ' + s.klasse;
    span.textContent = s.tekst;
    return span;
}

function setMetricBox(id, value, color, sub) {
    const box = document.getElementById(id);
    if (!box) return;
    const valueEl = box.querySelector('.value');
    valueEl.textContent = value;
    applyTone(box, color);
    const subEl = box.querySelector('.sub');
    if (!subEl || sub === undefined) return;
    subEl.replaceChildren();
    if (sub instanceof Node) subEl.appendChild(sub);
    else if (sub) subEl.textContent = String(sub);
}

function getVal(id) { return parseNorskTall(document.getElementById(id).value); }
function setVal(id, val) {
    const el = document.getElementById(id);
    if (typeof val === 'number' && !isNaN(val)) {
        if (id.includes('rente') || id.includes('andel') || id === 're-byggerente') {
            el.value = formaterDesimal(val, 2);
        } else if (val >= 1000) {
            el.value = formaterNOK(val);
        } else {
            el.value = formaterDesimal(val, 2);
        }
    } else {
        el.value = '';
    }
}

function clearErrors() {
    document.querySelectorAll('.error').forEach(el => el.classList.remove('error'));
    document.querySelectorAll('.error-msg').forEach(el => el.remove());
}

function showError(id, msg) {
    const el = document.getElementById(id);
    el.classList.add('error');
    const div = document.createElement('div');
    div.className = 'error-msg';
    div.textContent = msg;
    el.parentNode.appendChild(div);
}

function getStatusColor(icr) {
    if (icr >= 3.0) return 'var(--excellent)';
    if (icr >= 2.5) return 'var(--strong)';
    if (icr >= 1.8) return 'var(--adequate)';
    if (icr >= 1.5) return 'var(--moderate)';
    if (icr >= 1.0) return 'var(--weak)';
    return 'var(--critical)';
}

function getStatusColorRaw(icr) {
    if (icr >= 3.0) return '#0d9488';
    if (icr >= 2.5) return '#059669';
    if (icr >= 1.8) return '#16a34a';
    if (icr >= 1.5) return '#ca8a04';
    if (icr >= 1.0) return '#ea580c';
    return '#dc2626';
}

/* ==================== API: Brønnøysundregistrene ==================== */
const TONE_CLASS = {
    '#dc2626': 'tone-critical',
    '#ea580c': 'tone-weak',
    '#ca8a04': 'tone-moderate',
    '#16a34a': 'tone-adequate',
    '#059669': 'tone-strong',
    '#0d9488': 'tone-excellent'
};

function applyTone(box, color) {
    const valueEl = box.querySelector('.value');
    Object.keys(TONE_CLASS).forEach(function (hex) {
        const tone = TONE_CLASS[hex];
        box.classList.remove(tone);
        valueEl.classList.remove(tone);
    });
    if (color && TONE_CLASS[color]) {
        box.classList.add(TONE_CLASS[color]);
        valueEl.classList.add(TONE_CLASS[color]);
    }
}

function gyldigOrgnr(orgNr) {
    if (!/^[0-9]{9}$/.test(orgNr)) return false;
    const weights = [3, 2, 7, 6, 5, 4, 3, 2];
    let total = 0;
    for (let i = 0; i < 8; i += 1) total += Number(orgNr[i]) * weights[i];
    const remainder = total % 11;
    const check = remainder === 0 ? 0 : 11 - remainder;
    if (check === 10) return false;
    return check === Number(orgNr[8]);
}

function tekstFelt(value) {
    if (typeof value === 'string') return value;
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
    return '';
}

function tallFelt(value) {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string' && value.trim() !== '') {
        const parsed = Number(value.replace(/\s/g, '').replace(',', '.'));
        if (Number.isFinite(parsed)) return parsed;
    }
    return 0;
}

function visLaster(container) {
    container.replaceChildren();
    const wrap = document.createElement('div');
    wrap.className = 'company-info';
    const spinner = document.createElement('span');
    spinner.className = 'spinner';
    spinner.setAttribute('aria-hidden', 'true');
    wrap.append(spinner, document.createTextNode(' Henter data fra Brønnøysundregistrene...'));
    container.appendChild(wrap);
}

async function feilFraSvar(response, fallback) {
    try {
        const body = await response.json();
        if (body && typeof body.feil === 'string' && body.feil) return body.feil;
    } catch (err) {
        return fallback;
    }
    return fallback;
}

function visForetak(container, navn, meta, infoText) {
    container.replaceChildren();
    const wrap = document.createElement('div');
    wrap.className = 'company-info';
    const inner = document.createElement('div');
    const name = document.createElement('div');
    name.className = 'name';
    name.textContent = navn;
    const metaEl = document.createElement('div');
    metaEl.className = 'meta';
    metaEl.textContent = meta;
    inner.append(name, metaEl);
    wrap.appendChild(inner);
    container.appendChild(wrap);
    const info = document.createElement('div');
    info.className = 'info-box info-follow';
    info.textContent = infoText;
    container.appendChild(info);
}

const PROXY_BASE = '/api';

const API = {
    async hentForetak() {
        const orgNr = document.getElementById('org-nummer').value.replace(/\s/g, '').trim();
        if (!gyldigOrgnr(orgNr)) {
            this.visResultat('Organisasjonsnummer må være 9 siffer og ha gyldig kontrollsiffer', true);
            return;
        }

        const btn = document.getElementById('btn-hent');
        const resultDiv = document.getElementById('company-result');
        btn.disabled = true;
        visLaster(resultDiv);

        try {
            // Hent firma-info og regnskap parallelt
            const [enhetRes, regnskapRes] = await Promise.all([
                fetch(PROXY_BASE + '/enhet/' + orgNr),
                fetch(PROXY_BASE + '/regnskap/' + orgNr)
            ]);

            if (!enhetRes.ok) {
                throw new Error(await feilFraSvar(enhetRes, 'Fant ikke foretak med org.nr. ' + orgNr));
            }

            const enhet = await enhetRes.json();
            if (!enhet || typeof enhet !== 'object' || Array.isArray(enhet)) {
                throw new Error('Uventet svar fra serveren');
            }
            const firmanavn = tekstFelt(enhet.navn) || 'Ukjent';
            const orgForm = tekstFelt(enhet.organisasjonsform && enhet.organisasjonsform.beskrivelse);
            const bransje = tekstFelt(enhet.naeringskode1 && enhet.naeringskode1.beskrivelse);
            const ansatte = typeof enhet.antallAnsatte === 'number' && Number.isFinite(enhet.antallAnsatte)
                ? String(enhet.antallAnsatte)
                : '';

            if (!regnskapRes.ok) {
                const spesifikk = firmanavn + ' (' + orgNr + ') — Fant ingen regnskapsdata i Regnskapsregisteret. ' +
                    'Selskapet kan være unntatt rapportering, eller data er ikke tilgjengelig.';
                this.visResultat(
                    regnskapRes.status === 404 ? spesifikk : await feilFraSvar(regnskapRes, spesifikk),
                    true
                );
                btn.disabled = false;
                return;
            }

            const regnskapListe = await regnskapRes.json();
            if (!Array.isArray(regnskapListe) || regnskapListe.length === 0) {
                this.visResultat(firmanavn + ' — Ingen årsregnskap funnet', true);
                btn.disabled = false;
                return;
            }

            const regnskap = regnskapListe.find(function (row) {
                return row && row.regnskapstype === 'SELSKAP';
            }) || regnskapListe[0];
            if (!regnskap || typeof regnskap !== 'object') {
                this.visResultat(firmanavn + ' — Ingen årsregnskap funnet', true);
                btn.disabled = false;
                return;
            }
            const periode = regnskap.regnskapsperiode;
            const res = regnskap.resultatregnskapResultat || {};
            const drift = res.driftsresultat || {};
            const finRes = res.finansresultat || {};
            const balanse = regnskap.egenkapitalGjeld || {};

            // Ekstraher tall
            const driftsresultat = tallFelt(drift.driftsresultat);
            const driftsinntekter = tallFelt(drift.driftsinntekter && drift.driftsinntekter.sumDriftsinntekter);
            const finansinntekter = tallFelt(finRes.finansinntekt && finRes.finansinntekt.sumFinansinntekter);
            const finanskostnader = tallFelt(finRes.finanskostnad && finRes.finanskostnad.sumFinanskostnad);
            const sumGjeld = tallFelt(balanse.gjeldOversikt && balanse.gjeldOversikt.sumGjeld);
            const langsiktigGjeld = tallFelt(
                balanse.gjeldOversikt && balanse.gjeldOversikt.langsiktigGjeld
                && balanse.gjeldOversikt.langsiktigGjeld.sumLangsiktigGjeld
            );

            // Beregn gjennomsnittlig rente (estimat)
            const rentebaerendeGjeld = sumGjeld > 0 ? sumGjeld : langsiktigGjeld;
            let estimertRente = 5.0; // standard fallback
            if (finanskostnader > 0 && rentebaerendeGjeld > 0) {
                estimertRente = (finanskostnader / rentebaerendeGjeld) * 100;
                if (estimertRente > 30) estimertRente = 5.0; // urealistisk, bruk fallback
                if (estimertRente < 0.5) estimertRente = 5.0;
            }

            // Fyll inn felter
            setVal('icr-ebit', driftsresultat);
            setVal('icr-finansinntekter', finansinntekter);
            setVal('icr-gjeld', rentebaerendeGjeld);
            setVal('icr-rente', estimertRente);

            // EBITDA = vi har ikke avskrivninger separat i API, bruk driftsresultat som EBIT
            // Clear avskrivninger og EBITDA slik at brukeren kan fylle inn manuelt
            document.getElementById('icr-avskrivninger').value = '';
            document.getElementById('icr-ebitda').value = '';

            const fra = tekstFelt(periode && periode.fraDato);
            const til = tekstFelt(periode && periode.tilDato);
            const metaParts = [];
            if (orgForm) metaParts.push(orgForm);
            if (bransje) metaParts.push(bransje);
            if (ansatte) metaParts.push(ansatte + ' ansatte');
            if (fra || til) metaParts.push('Regnskap: ' + fra + ' til ' + til);
            const infoText = (driftsresultat === 0 && driftsinntekter === 0)
                ? 'Regnskapet inneholder begrenset data. Vennligst kontroller og juster tallene manuelt. Avskrivninger er ikke tilgjengelig i API — fyll inn manuelt for EBITDA-beregning.'
                : 'Data hentet. Avskrivninger og EBITDA er ikke tilgjengelig i API — fyll inn manuelt. Estimert rente (' + formaterDesimal(estimertRente, 2) + ' %) er beregnet fra finanskostnader/gjeld.';
            visForetak(resultDiv, firmanavn, metaParts.join(' — '), infoText);

        } catch (err) {
            const message = err && typeof err.message === 'string' ? err.message : 'Uventet feil';
            if (message.includes('Failed to fetch') || message.includes('NetworkError')) {
                this.visResultat('Kunne ikke koble til serveren. Sjekk internettilkoblingen og prøv igjen.', true);
            } else {
                this.visResultat(message, true);
            }
        }
        btn.disabled = false;
    },

    visResultat(tekst, erFeil) {
        const container = document.getElementById('company-result');
        container.replaceChildren();
        const div = document.createElement('div');
        div.className = 'company-info' + (erFeil ? ' error-info' : '');
        div.textContent = typeof tekst === 'string' ? tekst : 'Uventet feil';
        container.appendChild(div);
    }
};

// Søk med Enter-tast
document.getElementById('org-nummer').addEventListener('keydown', function(e) {
    if (e.key === 'Enter') API.hentForetak();
});

/* ==================== Tab-styring ==================== */
function showTab(name) {
    document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t.dataset.tab === name));
    document.querySelectorAll('.panel').forEach(p => p.classList.toggle('active', p.id === 'panel-' + name));
}

/* ==================== MODUL 1: Rentedekningsgrad ==================== */
const ICR = {
    chart: null,

    beregn() {
        clearErrors();
        const ebit = getVal('icr-ebit');
        const avskr = getVal('icr-avskrivninger');
        let ebitda = getVal('icr-ebitda');
        const finInn = getVal('icr-finansinntekter') || 0;
        const gjeld = getVal('icr-gjeld');
        const rente = getVal('icr-rente');
        const stressPP = parseFloat(document.getElementById('icr-stress-slider').value);

        let ok = true;
        if (isNaN(ebit)) { showError('icr-ebit', 'Påkrevd felt'); ok = false; }
        if (isNaN(gjeld) || gjeld <= 0) { showError('icr-gjeld', 'Må være større enn null'); ok = false; }
        if (isNaN(rente) || rente <= 0) { showError('icr-rente', 'Må være større enn null'); ok = false; }
        if (!ok) return;

        if (isNaN(ebitda)) {
            if (!isNaN(avskr)) {
                ebitda = ebit + avskr;
                setVal('icr-ebitda', ebitda);
            } else {
                ebitda = ebit;
            }
        }

        const baseRentekostnad = gjeld * (rente / 100);
        const baseICR_ebit = (ebit + finInn) / baseRentekostnad;
        const baseICR_ebitda = ebitda / baseRentekostnad;
        const breakevenRente = ((ebit + finInn) / gjeld) * 100;

        // Metric-bokser
        setMetricBox('icr-metric-ebit', formaterDesimal(baseICR_ebit, 2),
            getStatusColorRaw(baseICR_ebit), statusBadge(baseICR_ebit));
        setMetricBox('icr-metric-ebitda', formaterDesimal(baseICR_ebitda, 2),
            getStatusColorRaw(baseICR_ebitda), statusBadge(baseICR_ebitda));
        setMetricBox('icr-metric-breakeven', formaterProsent(breakevenRente, 2),
            breakevenRente <= rente ? '#dc2626' : '#059669', 'Rente der ICR = 1,0');
        setMetricBox('icr-metric-kostnad', formaterNOK(baseRentekostnad) + ' NOK', null, 'Ved nåværende rente');

        // Scenariotabell
        const scenarioer = STRESS_SCENARIOS.map(s => {
            const r = rente + s.pp;
            const rk = gjeld * (r / 100);
            return {
                navn: s.pp === 0 ? s.navn : s.navn + ' (+' + s.pp + ' pp)',
                rente: r,
                rentekostnad: rk,
                icrEbit: (ebit + finInn) / rk,
                icrEbitda: ebitda / rk
            };
        });

        if (stressPP > 0) {
            const r = rente + stressPP;
            const rk = gjeld * (r / 100);
            scenarioer.push({
                navn: 'Egendefinert (+' + formaterDesimal(stressPP, 2) + ' pp)',
                rente: r,
                rentekostnad: rk,
                icrEbit: (ebit + finInn) / rk,
                icrEbitda: ebitda / rk
            });
        }

        const tbody = document.querySelector('#icr-tabell tbody');
        tbody.replaceChildren();
        scenarioer.forEach(function (s) {
            const tr = document.createElement('tr');
            [s.navn, formaterProsent(s.rente, 2), formaterNOK(s.rentekostnad), formaterDesimal(s.icrEbit, 2), formaterDesimal(s.icrEbitda, 2)].forEach(function (text, index) {
                const td = document.createElement('td');
                if (index > 0) td.className = 'right';
                td.textContent = text;
                tr.appendChild(td);
            });
            const statusTd = document.createElement('td');
            statusTd.appendChild(statusBadge(s.icrEbit));
            tr.appendChild(statusTd);
            tbody.appendChild(tr);
        });

        const bankTbody = document.querySelector('#icr-bankrav tbody');
        bankTbody.replaceChildren();
        BANKRAV.forEach(function (krav) {
            const tr = document.createElement('tr');
            const nameTd = document.createElement('td');
            nameTd.textContent = krav.navn;
            const thresholdTd = document.createElement('td');
            thresholdTd.textContent = formaterDesimal(krav.terskel, 1);
            tr.append(nameTd, thresholdTd);
            [0, 2, 4, 6].forEach(function (pp) {
                const r = rente + pp;
                const rk = gjeld * (r / 100);
                const icr = (ebit + finInn) / rk;
                const ok = icr >= krav.terskel;
                const td = document.createElement('td');
                td.className = 'right ' + (ok ? 'val-ok' : 'val-bad');
                td.textContent = formaterDesimal(icr, 2) + (ok ? ' \u2713' : ' \u2717');
                tr.appendChild(td);
            });
            bankTbody.appendChild(tr);
        });

        // Graf
        this.tegnGraf(ebit, finInn, ebitda, gjeld, rente);

        document.getElementById('icr-resultater').classList.remove('is-hidden');
        Lagring.lagre();
    },

    tegnGraf(ebit, finInn, ebitda, gjeld, rente) {
        const startRente = Math.max(0.5, rente - 1);
        const sluttRente = rente + 10;
        const labels = [];
        const ebitData = [];
        const ebitdaData = [];

        for (let r = startRente; r <= sluttRente; r += 0.5) {
            labels.push(formaterDesimal(r, 1) + '%');
            const rk = gjeld * (r / 100);
            ebitData.push(rk > 0 ? (ebit + finInn) / rk : null);
            ebitdaData.push(rk > 0 ? ebitda / rk : null);
        }

        const ctx = document.getElementById('icr-chart').getContext('2d');
        if (this.chart) this.chart.destroy();

        const annotations = {
            kritisk: {
                type: 'line', scaleID: 'y', value: 1.0,
                borderColor: '#dc2626', borderWidth: 2, borderDash: [6, 6],
                label: { content: 'Kritisk (1,0)', display: true, position: 'start', font: { size: 11 }, color: '#dc2626', backgroundColor: 'rgba(255,255,255,0.8)' }
            },
            obligasjon: {
                type: 'line', scaleID: 'y', value: 1.8,
                borderColor: '#ca8a04', borderWidth: 1.5, borderDash: [4, 4],
                label: { content: 'Obligasjon (1,8)', display: true, position: 'start', font: { size: 11 }, color: '#ca8a04', backgroundColor: 'rgba(255,255,255,0.8)' }
            },
            komfortabel: {
                type: 'line', scaleID: 'y', value: 2.5,
                borderColor: '#16a34a', borderWidth: 1.5, borderDash: [4, 4],
                label: { content: 'Komfortabelt (2,5)', display: true, position: 'start', font: { size: 11 }, color: '#16a34a', backgroundColor: 'rgba(255,255,255,0.8)' }
            },
            sterk: {
                type: 'line', scaleID: 'y', value: 3.0,
                borderColor: '#0d9488', borderWidth: 1.5, borderDash: [4, 4],
                label: { content: 'Sterkt (3,0)', display: true, position: 'start', font: { size: 11 }, color: '#0d9488', backgroundColor: 'rgba(255,255,255,0.8)' }
            }
        };

        this.chart = new Chart(ctx, {
            type: 'line',
            data: {
                labels,
                datasets: [
                    {
                        label: 'ICR (EBIT-basert)',
                        data: ebitData,
                        borderColor: '#3b82f6',
                        backgroundColor: 'rgba(59,130,246,0.08)',
                        fill: true,
                        tension: 0.3,
                        pointRadius: 1.5,
                        borderWidth: 2.5
                    },
                    {
                        label: 'ICR (EBITDA-basert)',
                        data: ebitdaData,
                        borderColor: '#8b5cf6',
                        fill: false,
                        tension: 0.3,
                        pointRadius: 1.5,
                        borderWidth: 2,
                        borderDash: [5, 5]
                    }
                ]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    annotation: { annotations },
                    tooltip: {
                        callbacks: {
                            label: ctx => ctx.dataset.label + ': ' + formaterDesimal(ctx.parsed.y, 2)
                        }
                    }
                },
                scales: {
                    x: { title: { display: true, text: 'Rentesats (%)' } },
                    y: { title: { display: true, text: 'Rentedekningsgrad' }, beginAtZero: true,
                        suggestedMax: Math.max(5, Math.ceil(ebitData[0] || 5))
                    }
                }
            }
        });
    },

    nullstill() {
        ['icr-ebit','icr-avskrivninger','icr-ebitda','icr-finansinntekter','icr-gjeld','icr-rente'].forEach(id => {
            document.getElementById(id).value = '';
        });
        document.getElementById('icr-stress-slider').value = 0;
        document.getElementById('icr-stress-value').textContent = '+0,00 pp';
        document.getElementById('icr-resultater').classList.add('is-hidden');
        clearErrors();
    },

    fyllEksempel() {
        setVal('icr-ebit', 15000000);
        setVal('icr-avskrivninger', 5000000);
        setVal('icr-ebitda', 20000000);
        setVal('icr-finansinntekter', 500000);
        setVal('icr-gjeld', 80000000);
        setVal('icr-rente', 5.50);
        document.getElementById('icr-stress-slider').value = 0;
        document.getElementById('icr-stress-value').textContent = '+0,00 pp';
        clearErrors();
    }
};

/* ==================== MODUL 2: Eiendomsutvikling ==================== */
const EIENDOM = {
    waterfallChart: null,
    stressChart: null,

    autoKostnader() {
        const checked = document.getElementById('re-auto-kostnader').checked;
        if (!checked) return;
        const entreprise = getVal('re-entreprise');
        if (isNaN(entreprise) || entreprise <= 0) return;
        setVal('re-prosjektering', entreprise * 0.12);
        setVal('re-finans', entreprise * 0.04);
        setVal('re-salg', entreprise * 0.03);
        setVal('re-avgifter', entreprise * 0.025);
        setVal('re-uforutsett', entreprise * 0.07);
    },

    beregn() {
        clearErrors();
        const prisKvm = getVal('re-pris-kvm');
        const areal = getVal('re-areal');
        const utleie = getVal('re-utleie') || 0;
        const ekAndel = getVal('re-ek-andel');
        const tomt = getVal('re-tomt') || 0;
        const entreprise = getVal('re-entreprise');
        const prosjektering = getVal('re-prosjektering') || 0;
        const finans = getVal('re-finans') || 0;
        const salg = getVal('re-salg') || 0;
        const avgifter = getVal('re-avgifter') || 0;
        const uforutsett = getVal('re-uforutsett') || 0;
        const byggerente = getVal('re-byggerente');

        let ok = true;
        if (isNaN(prisKvm) || prisKvm <= 0) { showError('re-pris-kvm', 'Må være større enn null'); ok = false; }
        if (isNaN(areal) || areal <= 0) { showError('re-areal', 'Må være større enn null'); ok = false; }
        if (isNaN(ekAndel) || ekAndel <= 0 || ekAndel > 100) { showError('re-ek-andel', 'Må være mellom 1 og 100'); ok = false; }
        if (isNaN(entreprise) || entreprise <= 0) { showError('re-entreprise', 'Må være større enn null'); ok = false; }
        if (isNaN(byggerente) || byggerente <= 0) { showError('re-byggerente', 'Må være større enn null'); ok = false; }
        if (!ok) return;

        const totalInntekt = (prisKvm * areal) + utleie;
        const kostnader = {
            tomt, entreprise, prosjektering, finans, salg, avgifter, uforutsett
        };
        const totalKostnad = tomt + entreprise + prosjektering + finans + salg + avgifter + uforutsett;
        const fortjeneste = totalInntekt - totalKostnad;
        const margin = (fortjeneste / totalInntekt) * 100;
        const egenkapital = totalKostnad * (ekAndel / 100);
        const fremmedkapital = totalKostnad - egenkapital;
        const ekAvkastning = (fortjeneste / egenkapital) * 100;
        const ltv = (fremmedkapital / totalInntekt) * 100;
        const breakevenPris = totalKostnad / areal;

        // Metric-bokser
        const marginFarge = margin >= 10 ? '#059669' : margin >= 5 ? '#16a34a' : margin >= 0 ? '#ca8a04' : '#dc2626';
        setMetricBox('re-metric-margin', formaterProsent(margin, 1), marginFarge, margin >= 5 ? 'Akseptabel' : margin >= 0 ? 'Marginal' : 'Tap');
        setMetricBox('re-metric-fortjeneste', formaterNOK(fortjeneste) + ' NOK',
            fortjeneste >= 0 ? '#059669' : '#dc2626', '');
        setMetricBox('re-metric-ek', formaterProsent(ekAvkastning, 1),
            ekAvkastning >= 15 ? '#059669' : ekAvkastning >= 0 ? '#ca8a04' : '#dc2626', '');
        setMetricBox('re-metric-ltv', formaterProsent(ltv, 1),
            ltv <= 70 ? '#059669' : ltv <= 80 ? '#ca8a04' : '#dc2626', '');
        setMetricBox('re-metric-breakeven', formaterNOK(breakevenPris) + ' NOK', null, 'Pris der margin = 0 %');
        setMetricBox('re-metric-total-inntekt', formaterNOK(totalInntekt) + ' NOK');
        setMetricBox('re-metric-total-kostnad', formaterNOK(totalKostnad) + ' NOK');

        // Fossefallsdiagram
        this.tegnVannfall(kostnader, totalKostnad, totalInntekt, fortjeneste);

        // Sensitivitetsmatrise
        this.byggSensitivitetsmatrise(totalInntekt, totalKostnad);

        // Stresstest-graf
        this.tegnStressGraf(totalInntekt, totalKostnad, fremmedkapital, byggerente, finans);

        document.getElementById('re-resultater').classList.remove('is-hidden');
        Lagring.lagre();
    },

    tegnVannfall(kostnader, totalKostnad, totalInntekt, fortjeneste) {
        const labels = ['Tomt', 'Entreprise', 'Prosj.', 'Finans', 'Salg/MF', 'Avgifter', 'Uforutsett', 'Total kost.', 'Inntekt', 'Fortjeneste'];
        const costArr = [kostnader.tomt, kostnader.entreprise, kostnader.prosjektering,
            kostnader.finans, kostnader.salg, kostnader.avgifter, kostnader.uforutsett];

        let running = 0;
        const data = [];
        const colors = [];

        costArr.forEach(c => {
            data.push([running, running + c]);
            colors.push('#3b82f6');
            running += c;
        });

        data.push([0, totalKostnad]);
        colors.push('#1e3a5f');

        data.push([0, totalInntekt]);
        colors.push('#16a34a');

        if (fortjeneste >= 0) {
            data.push([totalKostnad, totalInntekt]);
            colors.push('#059669');
        } else {
            data.push([totalInntekt, totalKostnad]);
            colors.push('#dc2626');
        }

        const ctx = document.getElementById('re-waterfall-chart').getContext('2d');
        if (this.waterfallChart) this.waterfallChart.destroy();

        this.waterfallChart = new Chart(ctx, {
            type: 'bar',
            data: {
                labels,
                datasets: [{
                    data,
                    backgroundColor: colors,
                    borderSkipped: false
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: { display: false },
                    tooltip: {
                        callbacks: {
                            label: ctx => {
                                const v = ctx.raw;
                                if (Array.isArray(v)) {
                                    const diff = Math.abs(v[1] - v[0]);
                                    return formaterNOK(diff) + ' NOK';
                                }
                                return formaterNOK(v) + ' NOK';
                            }
                        }
                    }
                },
                scales: {
                    x: { grid: { display: false } },
                    y: {
                        title: { display: true, text: 'NOK' },
                        ticks: {
                            callback: v => formaterNOK(v)
                        }
                    }
                }
            }
        });
    },

    byggSensitivitetsmatrise(totalInntekt, totalKostnad) {
        const prisEndringer = [0, -5, -10, -15, -20];
        const kostEndringer = [0, 10, 20, 30];
        const table = document.getElementById('re-sensitivitet');
        table.replaceChildren();
        const thead = document.createElement('thead');
        const headRow = document.createElement('tr');
        headRow.appendChild(document.createElement('th'));
        kostEndringer.forEach(function (k) {
            const th = document.createElement('th');
            th.textContent = 'Kostnad ' + (k === 0 ? 'basis' : '+' + k + '%');
            headRow.appendChild(th);
        });
        thead.appendChild(headRow);
        const tbody = document.createElement('tbody');
        prisEndringer.forEach(function (p) {
            const tr = document.createElement('tr');
            const rowHeader = document.createElement('th');
            rowHeader.textContent = 'Pris ' + (p === 0 ? 'basis' : p + '%');
            tr.appendChild(rowHeader);
            kostEndringer.forEach(function (k) {
                const newInntekt = totalInntekt * (1 + p / 100);
                const newKostnad = totalKostnad * (1 + k / 100);
                const margin = ((newInntekt - newKostnad) / newInntekt) * 100;
                let cls;
                if (margin >= 10) cls = 'cell-profit-high';
                else if (margin >= 5) cls = 'cell-profit';
                else if (margin >= 0) cls = 'cell-marginal';
                else if (margin >= -10) cls = 'cell-loss';
                else cls = 'cell-loss-severe';
                const td = document.createElement('td');
                td.className = cls;
                td.textContent = formaterDesimal(margin, 1) + ' %';
                tr.appendChild(td);
            });
            tbody.appendChild(tr);
        });
        table.append(thead, tbody);
    },

    tegnStressGraf(totalInntekt, totalKostnad, fremmedkapital, byggerente, finansKost) {
        const scenarioer = [
            { navn: 'Basis', pris: 0, kost: 0, rente: 0 },
            { navn: 'Kost +10%', pris: 0, kost: 10, rente: 0 },
            { navn: 'Kost +20%', pris: 0, kost: 20, rente: 0 },
            { navn: 'Pris -10%', pris: -10, kost: 0, rente: 0 },
            { navn: 'Pris -15%', pris: -15, kost: 0, rente: 0 },
            { navn: 'Rente +2pp', pris: 0, kost: 0, rente: 2 },
            { navn: 'Rente +4pp', pris: 0, kost: 0, rente: 4 },
            { navn: 'Kost+10%\nPris-10%', pris: -10, kost: 10, rente: 0 },
            { navn: 'Kost+20%\nPris-15%\nRente+2pp', pris: -15, kost: 20, rente: 2 }
        ];

        const labels = scenarioer.map(s => s.navn);
        const margins = scenarioer.map(s => {
            const newInntekt = totalInntekt * (1 + s.pris / 100);
            let newKostnad = totalKostnad * (1 + s.kost / 100);
            if (s.rente > 0) {
                const ekstraFinans = fremmedkapital * (s.rente / 100);
                newKostnad += ekstraFinans;
            }
            return ((newInntekt - newKostnad) / newInntekt) * 100;
        });

        const colors = margins.map(m => m >= 5 ? '#16a34a' : m >= 0 ? '#ca8a04' : '#dc2626');

        const ctx = document.getElementById('re-stress-chart').getContext('2d');
        if (this.stressChart) this.stressChart.destroy();

        this.stressChart = new Chart(ctx, {
            type: 'bar',
            data: {
                labels,
                datasets: [{
                    label: 'Prosjektmargin (%)',
                    data: margins,
                    backgroundColor: colors,
                    borderRadius: 4
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: { display: false },
                    annotation: {
                        annotations: {
                            breakeven: {
                                type: 'line', scaleID: 'y', value: 0,
                                borderColor: '#dc2626', borderWidth: 2, borderDash: [6, 6],
                                label: { content: 'Break-even', display: true, position: 'end', font: { size: 11 }, color: '#dc2626', backgroundColor: 'rgba(255,255,255,0.8)' }
                            }
                        }
                    },
                    tooltip: {
                        callbacks: {
                            label: ctx => 'Margin: ' + formaterDesimal(ctx.parsed.y, 1) + ' %'
                        }
                    }
                },
                scales: {
                    x: { grid: { display: false }, ticks: { maxRotation: 45 } },
                    y: {
                        title: { display: true, text: 'Prosjektmargin (%)' },
                        ticks: { callback: v => formaterDesimal(v, 0) + ' %' }
                    }
                }
            }
        });
    },

    nullstill() {
        ['re-pris-kvm','re-areal','re-utleie','re-ek-andel','re-tomt','re-entreprise',
         're-prosjektering','re-finans','re-salg','re-avgifter','re-uforutsett','re-byggerente'].forEach(id => {
            document.getElementById(id).value = '';
        });
        document.getElementById('re-auto-kostnader').checked = false;
        document.getElementById('re-resultater').classList.add('is-hidden');
        clearErrors();
    },

    fyllEksempel() {
        setVal('re-pris-kvm', 85000);
        setVal('re-areal', 2500);
        setVal('re-utleie', 0);
        setVal('re-ek-andel', 30);
        setVal('re-tomt', 25000000);
        setVal('re-entreprise', 130000000);
        setVal('re-prosjektering', 18000000);
        setVal('re-finans', 8000000);
        setVal('re-salg', 6000000);
        setVal('re-avgifter', 4000000);
        setVal('re-uforutsett', 10000000);
        setVal('re-byggerente', 6.0);
        document.getElementById('re-auto-kostnader').checked = false;
        clearErrors();
    }
};

/* ==================== LocalStorage ==================== */
const Lagring = {
    lagre() {
        try {
            const data = {
                icr: {
                    ebit: getVal('icr-ebit'),
                    avskrivninger: getVal('icr-avskrivninger'),
                    ebitda: getVal('icr-ebitda'),
                    finansinntekter: getVal('icr-finansinntekter'),
                    gjeld: getVal('icr-gjeld'),
                    rente: getVal('icr-rente'),
                    stress: parseFloat(document.getElementById('icr-stress-slider').value)
                },
                eiendom: {
                    prisKvm: getVal('re-pris-kvm'),
                    areal: getVal('re-areal'),
                    utleie: getVal('re-utleie'),
                    ekAndel: getVal('re-ek-andel'),
                    tomt: getVal('re-tomt'),
                    entreprise: getVal('re-entreprise'),
                    prosjektering: getVal('re-prosjektering'),
                    finans: getVal('re-finans'),
                    salg: getVal('re-salg'),
                    avgifter: getVal('re-avgifter'),
                    uforutsett: getVal('re-uforutsett'),
                    byggerente: getVal('re-byggerente')
                },
                sistLagret: new Date().toISOString()
            };
            localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
        } catch (e) { /* localStorage utilgjengelig */ }
    },

    hent() {
        try {
            const raw = localStorage.getItem(STORAGE_KEY);
            if (!raw) return false;
            const d = JSON.parse(raw);

            if (d.icr) {
                if (!isNaN(d.icr.ebit)) setVal('icr-ebit', d.icr.ebit);
                if (!isNaN(d.icr.avskrivninger)) setVal('icr-avskrivninger', d.icr.avskrivninger);
                if (!isNaN(d.icr.ebitda)) setVal('icr-ebitda', d.icr.ebitda);
                if (!isNaN(d.icr.finansinntekter)) setVal('icr-finansinntekter', d.icr.finansinntekter);
                if (!isNaN(d.icr.gjeld)) setVal('icr-gjeld', d.icr.gjeld);
                if (!isNaN(d.icr.rente)) setVal('icr-rente', d.icr.rente);
                if (!isNaN(d.icr.stress)) {
                    document.getElementById('icr-stress-slider').value = d.icr.stress;
                    document.getElementById('icr-stress-value').textContent = '+' + formaterDesimal(d.icr.stress, 2) + ' pp';
                }
            }

            if (d.eiendom) {
                const map = {
                    prisKvm: 're-pris-kvm', areal: 're-areal', utleie: 're-utleie',
                    ekAndel: 're-ek-andel', tomt: 're-tomt', entreprise: 're-entreprise',
                    prosjektering: 're-prosjektering', finans: 're-finans', salg: 're-salg',
                    avgifter: 're-avgifter', uforutsett: 're-uforutsett', byggerente: 're-byggerente'
                };
                Object.entries(map).forEach(([key, id]) => {
                    if (!isNaN(d.eiendom[key])) setVal(id, d.eiendom[key]);
                });
            }

            return true;
        } catch (e) {
            return false;
        }
    }
};

/* ==================== Eksport ==================== */
function eksporterBilde(canvasId, filnavn) {
    const canvas = document.getElementById(canvasId);
    if (!canvas) return;
    const link = document.createElement('a');
    link.download = filnavn || 'diagram.png';
    link.href = canvas.toDataURL('image/png');
    link.click();
}

/* ==================== Initialisering ==================== */
document.getElementById('icr-stress-slider').addEventListener('input', function() {
    document.getElementById('icr-stress-value').textContent = '+' + formaterDesimal(parseFloat(this.value), 2) + ' pp';
});

// EBITDA auto-beregning
['icr-ebit', 'icr-avskrivninger'].forEach(id => {
    document.getElementById(id).addEventListener('input', function() {
        const ebit = getVal('icr-ebit');
        const avskr = getVal('icr-avskrivninger');
        if (!isNaN(ebit) && !isNaN(avskr)) {
            setVal('icr-ebitda', ebit + avskr);
        }
    });
});

// Auto-kostnader ved endring av entreprisekostnad
document.getElementById('re-entreprise').addEventListener('input', function() {
    if (document.getElementById('re-auto-kostnader').checked) {
        EIENDOM.autoKostnader();
    }
});

// Last lagrede verdier
Lagring.hent();

// Sjekk at Chart.js er lastet
if (typeof Chart === 'undefined') {
    document.querySelectorAll('.chart-container').forEach(function (c) {
        c.replaceChildren();
        const box = document.createElement('div');
        box.className = 'info-box chart-fallback';
        box.textContent = 'Kunne ikke laste diagrambiblioteket. Last siden på nytt.';
        c.appendChild(box);
    });
}

document.getElementById('btn-print').addEventListener('click', function () {
    window.print();
});
document.querySelectorAll('.tab').forEach(function (tab) {
    tab.addEventListener('click', function () {
        showTab(tab.dataset.tab);
    });
});
document.getElementById('btn-hent').addEventListener('click', function () {
    API.hentForetak();
});
document.getElementById('btn-icr-beregn').addEventListener('click', function () { ICR.beregn(); });
document.getElementById('btn-icr-nullstill').addEventListener('click', function () { ICR.nullstill(); });
document.getElementById('btn-icr-eksempel').addEventListener('click', function () { ICR.fyllEksempel(); });
document.getElementById('btn-icr-export').addEventListener('click', function () {
    eksporterBilde('icr-chart', 'rentekurve.png');
});
document.getElementById('re-auto-kostnader').addEventListener('change', function () {
    EIENDOM.autoKostnader();
});
document.getElementById('btn-re-beregn').addEventListener('click', function () { EIENDOM.beregn(); });
document.getElementById('btn-re-nullstill').addEventListener('click', function () { EIENDOM.nullstill(); });
document.getElementById('btn-re-eksempel').addEventListener('click', function () { EIENDOM.fyllEksempel(); });
document.getElementById('btn-re-waterfall-export').addEventListener('click', function () {
    eksporterBilde('re-waterfall-chart', 'kostnadsfordeling.png');
});
document.getElementById('btn-re-stress-export').addEventListener('click', function () {
    eksporterBilde('re-stress-chart', 'stresstest.png');
});
