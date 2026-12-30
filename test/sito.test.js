"use strict";
const { test, beforeEach, afterEach } = require("node:test"), A = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path"), http = require("node:http");
const { crea } = require("../server"), { giornata } = require("../db");
const CHIAVE = "ab".repeat(24), OGGI = giornata(), DOMANI = new Date(new Date(OGGI + "T12:00Z").getTime() + 864e5).toISOString().slice(0, 10);
let app, dir, base, st, sito, web, spento;
const get = async p => (await fetch(base + "/api/" + p)).json();
const post = async (p, b = {}) => { const r = await fetch(base + "/api/" + p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) }), j = await r.json(); if (r.ok) st = j.stato; return { ...j, http: r.status }; };
const si = async (p, b) => { const r = await post(p, b); A.equal(r.http, 200, p + ": " + r.errore); return r; };
const piatto = n => st.piatti.find(p => p.nome === n);
const m = (categoria, sezione, nome, prezzo, online = true) => ({ categoria, sezione, nome, prezzo, online });
const rich = (x = {}) => ({ id: "261229200000-ab12", creata: "c1", giorno: OGGI, ora: "20:10", nome: "Cliente Finto", tel: "3330000001", note: "", lingua: "it", stato: "nuova", totale: 0, righe: [], ...x });
const avvia = async () => { app = crea(dir, { attesaMs: 60, sitoMs: 1e6 }); await new Promise(r => app.server.listen(0, "127.0.0.1", r)); base = "http://127.0.0.1:" + app.server.address().port; st = await get("stato"); };
beforeEach(async () => {
  spento = false; sito = { menu: [m("pizza", "Le classiche", "Regina classica", 700), m("pizza", "Le classiche", "Regina “a ruota di carro”", 800), m("pizza", "Per iniziare", "Pizza fritta con la mortadella Bologna IGP", 600), m("bevande", "Vino della casa", "Brocca da 1/4 di litro", 300), m("brace", "Secondi di carne alla brace", "Tagliata di scottona locale", 1800), m("pizza", "Le nostre selezioni", "Boscaiola", 1000, false)], aggiunte: [{ nome: "Provola affumicata", prezzo: 100 }], ordini: [] };
  // sito finto: stesse risposte di sito-web/gestionale.php
  web = http.createServer(async (q, r) => {
    const esci = (c, o) => { r.writeHead(c, { "content-type": "application/json" }); r.end(JSON.stringify(o)); };
    if (spento) return q.socket.destroy(); if (q.headers["x-gestionale-chiave"] !== CHIAVE) return esci(403, { errore: "chiave" });
    if (q.method === "GET") return esci(200, { versione: 1, ...sito });
    let b = ""; for await (const c of q) b += c; b = JSON.parse(b); const o = sito.ordini.find(o => o.id === b.id);
    if (!o) return esci(404, { errore: "assente" }); if (b.stato === "confermata" && o.creata !== b.creata) return esci(409, { errore: "cambiata" });
    o.stato = b.stato; if (b.ora) o.ora = b.ora; esci(200, { ok: true });
  });
  await new Promise(r => web.listen(0, "127.0.0.1", r)); dir = fs.mkdtempSync(path.join(os.tmpdir(), "sito-")); await avvia();
});
afterEach(() => { app.chiudi(); web.closeAllConnections(); web.close(); fs.rmSync(dir, { recursive: true, force: true }); });
const configura = (chiave = CHIAVE) => post("sito/configura", { url: `http://127.0.0.1:${web.address().port}/`, chiave });
const collega = async () => { A.equal((await configura()).http, 200); await si("sito/collega", { scelte: Object.fromEntries((await get("sito/piatti")).map(p => [p.chiave, p.scelta])) }); };

test("chiave sbagliata rifiutata; quella giusta non arriva mai al browser", async () => {
  A.match((await configura("cd".repeat(24))).errore, /chiave/); await collega(); A.ok(!JSON.stringify([st, await get("sito")]).includes(CHIAVE));
});
test("riconosce i nomi lunghi del sito e la ruota di carro", async () => {
  await configura(); const l = await get("sito/piatti");
  A.deepEqual(l.map(p => p.piatto), ["Regina", "Pizza fritta mortadella", "Vino 1/4", "Tagliata di scottona"]);
});
test("dal sito: prezzo, spento, riacceso, nuovo; i piatti solo locali non si toccano", async () => {
  await collega(); const n = st.piatti.length;
  sito.menu[0].prezzo = 750; sito.menu[4].online = false; sito.menu[5].online = true; await si("sito/aggiorna");
  A.equal(piatto("Regina").prezzo, 750); A.equal(piatto("Tagliata di scottona"), undefined); A.equal(piatto("Boscaiola").prezzo, 1000); A.equal(st.piatti.length, n); A.ok(piatto("Capricciosa"));
  sito.menu[4].online = true; await si("sito/aggiorna"); A.ok(piatto("Tagliata di scottona"));
  await si("piatto/salva", { id: piatto("Regina").id, nome: "Regina", prezzo: 800, categoria: piatto("Regina").categoria_id }); await si("sito/aggiorna"); A.equal(piatto("Regina").prezzo, 800, "la modifica locale resta finche' il sito non cambia");
  sito.menu = []; A.match((await post("sito/aggiorna")).errore, /incompleto/); st = await get("stato"); A.equal(st.piatti.length, n + 1);
});
test("ordine dal sito: si accetta, entra con prezzi del menu e note, mai due volte", async () => {
  await collega();
  sito.ordini = [rich({ note: "allergia alle noci", totale: 20, righe: [{ q: 2, n: "Regina “a ruota di carro”", ag: ["Provola affumicata"], nt: "ben cotta", p: 18, pizza: true }, { q: 1, n: "Brocca da 1/4 di litro", ag: [], nt: "", p: 0.01, pizza: false }] })];
  await si("sito/aggiorna"); const [r] = st.sito.nuove; A.equal(st.ordini.length, 0, "niente ordini prima della conferma"); A.equal(r.calcolato, 2100); A.equal(r.totale, 2000);
  const { ordine } = await si("sito/accetta", { id: r.id, creata: r.creata, ora: "20:30" }), o = st.ordini.find(x => x.id === ordine);
  A.equal(o.totale, 2100); A.equal(o.ora, "20:30"); A.deepEqual(o.righe.map(x => [x.nome, x.qta, x.inviata]), [["Regina", 2, 0], ["Vino 1/4", 1, 0]]); A.deepEqual(o.righe[0].varianti.map(v => v.t), ["A RUOTA DI CARRO", "+ Provola affumicata", "* ben cotta"]);
  A.equal(sito.ordini[0].stato, "confermata"); A.equal(sito.ordini[0].ora, "20:30");
  await si("sito/aggiorna"); await si("sito/aggiorna"); A.equal(st.ordini.length, 1); A.equal((await post("sito/accetta", { id: r.id, creata: r.creata, ora: "20:30" })).http, 400);
  const s = await si("ordine/invia", { ordine }); for (const f of s.stampe) A.match(JSON.stringify(f.contenuto), /allergia alle noci/);
  await si("ordine/annulla", { ordine }); await si("sito/aggiorna"); A.equal(sito.ordini[0].stato, "annullata");
});
test("cliente che modifica l'ordine mentre lo si guarda: non si accetta alla cieca", async () => {
  await collega(); const righe = [{ q: 1, n: "Regina classica", ag: [], p: 7, pizza: true }]; sito.ordini = [rich({ righe })]; await si("sito/aggiorna"); const [r] = st.sito.nuove;
  sito.ordini = [rich({ creata: "c2", righe: [{ ...righe[0], q: 3 }] })]; A.match((await post("sito/accetta", { id: r.id, creata: r.creata, ora: r.ora })).errore, /cambiato/);
  st = await get("stato"); A.equal(st.ordini.length, 0); A.equal(st.sito.nuove[0].righe[0].qta, 3);
});
test("senza internet si accetta lo stesso e il sito si aggiorna dopo", async () => {
  await collega(); sito.ordini = [rich({ righe: [{ q: 1, n: "Regina classica", ag: [], p: 7, pizza: true }] })]; await si("sito/aggiorna"); const [r] = st.sito.nuove;
  spento = true; await si("sito/accetta", { id: r.id, creata: r.creata, ora: r.ora }); A.equal(st.ordini.length, 1); A.equal(sito.ordini[0].stato, "nuova");
  app.chiudi(); await avvia(); spento = false; await si("sito/aggiorna"); A.equal(sito.ordini[0].stato, "confermata"); A.equal(st.ordini.length, 1);
});
test("confermato dal telefono in admin entra da solo; per domani aspetta; dati falsi scartati", async () => {
  await collega(); const righe = [{ q: 1, n: "Regina classica", ag: [], p: 7, pizza: true }];
  sito.ordini = [rich({ stato: "confermata", righe }), rich({ id: "261229200000-ab13", giorno: DOMANI, righe }), rich({ id: "261229200000-ab14", ora: "99:99", righe }), rich({ id: "261229200000-ab15", righe: [{ q: 1, n: "Inventato <b>", ag: ["Boh"], p: -5, pizza: true }] })]; await si("sito/aggiorna");
  A.equal(st.ordini.length, 1); A.equal(st.sito.nuove.length, 2); const f = st.sito.nuove.find(r => r.id.endsWith("15")); A.equal(f.calcolato, 0); A.equal(f.righe[0].avvisi.length, 2);
  const d = st.sito.nuove.find(r => r.giorno === DOMANI); A.equal((await si("sito/accetta", { id: d.id, creata: d.creata, ora: d.ora })).ordine, null); A.equal(st.ordini.length, 1); A.equal(st.sito.prossime.length, 1);
  await si("sito/rifiuta", { id: f.id }); A.equal(sito.ordini[3].stato, "annullata");
  sito.ordini[0].stato = "annullata"; await si("sito/aggiorna"); A.deepEqual(st.sito.annullati, [st.ordini[0].id]);
});
test("Giropizza: sul sito il prezzo comprende il coperto, qui no", async () => {
  sito.menu.push(m("brace", "Le nostre proposte", "Menù grigliata", 3000), m("pizza", "Le nostre proposte", "Giropizza", 2500)); await collega(); A.equal(piatto("Menù grigliata").prezzo, 2800); const g = () => st.piatti.filter(p => /giropizza/i.test(p.nome)); A.deepEqual(g().map(p => p.prezzo), [2300]);
  sito.menu.at(-1).prezzo = 2700; await si("sito/aggiorna"); A.deepEqual(g().map(p => p.prezzo), [2500]);
});
