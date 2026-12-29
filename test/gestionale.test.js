"use strict";
const { test, beforeEach, afterEach } = require("node:test"), A = require("node:assert/strict");
const net = require("node:net"), fs = require("node:fs"), os = require("node:os"), path = require("node:path"), http = require("node:http");
const { crea } = require("../server"), { backup } = require("../db"), { escpos, ascii } = require("../stampa");
let app, dir, base, st, fogli, finta;
const avvia = async () => { app = crea(dir, { attesaMs: 60 }); await new Promise(r => app.server.listen(0, "127.0.0.1", r)); base = "http://127.0.0.1:" + app.server.address().port; st = await get("stato"); };
const get = async p => (await fetch(base + "/api/" + p)).json();
const post = async (p, b = {}) => { const r = await fetch(base + "/api/" + p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) }), j = await r.json(); if (r.ok) st = j.stato; return { ...j, http: r.status }; };
const si = async (p, b) => { const r = await post(p, b); A.equal(r.http, 200, p + ": " + r.errore); return r; };
const piatto = n => st.piatti.find(p => p.nome === n).id, variante = n => st.varianti.find(p => p.nome === n).id, reparto = n => st.reparti.find(p => p.nome === n).id;
const o = id => st.ordini.find(x => x.id === id);
const finche = async f => { for (let i = 0; i < 100; i++) { if (await f()) return; await new Promise(r => setTimeout(r, 30)); } A.fail("tempo scaduto"); };
const stampanteFinta = (porta = 0) => new Promise(ok => { const s = net.createServer(c => { const b = []; c.on("data", x => b.push(x)); c.on("end", () => fogli.push(Buffer.concat(b).toString("latin1"))); }); s.listen(porta, "127.0.0.1", () => ok(s)); });
const collega = async porta => { for (const r of st.reparti) await si("reparto/salva", { id: r.id, nome: r.nome, tipo: "rete", indirizzo: "127.0.0.1", porta }); };
beforeEach(async () => { fogli = []; dir = fs.mkdtempSync(path.join(os.tmpdir(), "gest-")); await avvia(); });
afterEach(() => { app.chiudi(); finta?.close(); finta = null; fs.rmSync(dir, { recursive: true, force: true }); });

test("l'ordine della foto fa 45,00 e stampa 7 pezzi in pizzeria", async () => {
  finta = await stampanteFinta(); await collega(finta.address().port);
  const id = (await si("ordine/nuovo", { tipo: "asporto", ora: "20:30", nome: "Prova", tel: "" })).ordine;
  const agg = async (n, ...vv) => { const r = (await si("riga/aggiungi", { ordine: id, piatto: piatto(n), uscita: 1 })).riga; for (const v of vv) await si("riga/variante", { riga: r, variante: variante(v) }); return r; };
  await agg("Diavola"); await agg("Diavola", "A ruota di carro"); await agg("Diavola", "Gorgonzola", "A ruota di carro"); await agg("Margherita", "A ruota di carro"); await agg("Margherita", "Crocchè", "A ruota di carro"); await agg("Patatine"); await agg("Patatine");
  A.equal(o(id).totale, 4500);
  await si("ordine/invia", { ordine: id }); await finche(() => fogli.length === 1);
  A.match(fogli[0], /Pezzi: 7/); A.match(fogli[0], /2 DIAVOLA/); A.match(fogli[0], /\+ Crocche'/); A.match(fogli[0], /RITIRO 20:30/);
  A.equal((await post("ordine/invia", { ordine: id })).http, 400, "non deve ristampare le righe gia' inviate");
});
test("ogni reparto riceve solo i suoi piatti", async () => {
  finta = await stampanteFinta(); await collega(finta.address().port);
  const id = (await si("ordine/nuovo", { tipo: "sala", tavolo: st.tavoli[0].id, coperti: 2 })).ordine;
  for (const n of ["Praga", "Tagliata di scottona", "Fanta", "Cheesecake"]) await si("riga/aggiungi", { ordine: id, piatto: piatto(n), uscita: 1 });
  A.equal((await si("ordine/invia", { ordine: id })).stampe.map(s => s.reparto).sort().join(), "Bar,Brace,Cucina,Pizzeria");
  await finche(() => fogli.length === 4); const b = fogli.find(f => f.includes("Stampante: BRACE")); A.match(b, /TAGLIATA/); A.doesNotMatch(b, /PRAGA|COPERTO/);
});
test("stampante spenta: avvisa, poi stampa una volta sola quando torna", async () => {
  const s = await stampanteFinta(), porta = s.address().port; await new Promise(r => s.close(r)); await collega(porta);
  const id = (await si("ordine/nuovo", { tipo: "banco" })).ordine; await si("riga/aggiungi", { ordine: id, piatto: piatto("Fanta") }); await si("ordine/invia", { ordine: id });
  await finche(async () => (await get("problemi")).length === 1);
  finta = await stampanteFinta(porta); await finche(() => fogli.length === 1); await new Promise(r => setTimeout(r, 250));
  A.equal(fogli.length, 1); A.equal((await get("problemi")).length, 0);
});
test("reparto senza stampante: la comanda resta segnalata e si puo' ristampare", async () => {
  const id = (await si("ordine/nuovo", { tipo: "banco" })).ordine; await si("riga/aggiungi", { ordine: id, piatto: piatto("Fanta") });
  A.equal((await si("ordine/invia", { ordine: id })).stampe[0].configurata, false);
  const [p] = await get("problemi"); finta = await stampanteFinta(); await collega(finta.address().port);
  await si("stampa/ripeti", { id: p.id }); await finche(() => fogli.length === 1); A.match(fogli[0], /RISTAMPA/); A.equal((await get("problemi")).length, 0);
});
test("incasso, statistiche e protezioni sul conto", async () => {
  const t = st.tavoli[0].id, id = (await si("ordine/nuovo", { tipo: "sala", tavolo: t, coperti: 2 })).ordine;
  A.equal((await post("ordine/nuovo", { tipo: "sala", tavolo: t, coperti: 2 })).errore, "Il tavolo è occupato");
  const r = (await si("riga/aggiungi", { ordine: id, piatto: piatto("Praga"), uscita: 1 })).riga; const altra = (await si("riga/aggiungi", { ordine: id, piatto: piatto("Regina"), uscita: 2 })).riga;
  A.equal((await post("ordine/incassa", { ordine: id, pagamento: "Carta", atteso: 2000 })).http, 400, "righe da inviare");
  await si("ordine/invia", { ordine: id }); A.equal((await post("riga/variante", { riga: r, variante: variante("Pepe") })).http, 400);
  A.match(JSON.stringify((await si("riga/togli", { riga: altra })).stampe), /ANNULLO/);
  await si("ordine/preconto", { ordine: id }); A.equal(o(id).stato, "conto");
  A.equal((await post("ordine/incassa", { ordine: id, pagamento: "Carta", atteso: 1 })).http, 400);
  await si("ordine/incassa", { ordine: id, pagamento: "Carta", atteso: 1300 }); A.equal((await post("ordine/incassa", { ordine: id, pagamento: "Carta", atteso: 1300 })).http, 400, "doppio incasso");
  const x = await get(`statistiche?da=${st.giorno}&a=${st.giorno}`); A.equal(x.totale.tot, 1300); A.equal(x.totale.cop, 2); A.deepEqual(x.piatti.map(p => [p.k, p.n]), [["Praga", 1]]);
  await si("ordine/nuovo", { tipo: "sala", tavolo: t, coperti: 1 });
});
test("cambiare un prezzo non tocca gli ordini gia' presi; separa e note", async () => {
  const id = (await si("ordine/nuovo", { tipo: "banco" })).ordine; let r = (await si("riga/aggiungi", { ordine: id, piatto: piatto("Regina") })).riga; await si("riga/qta", { riga: r, delta: 1 });
  const p = st.piatti.find(p => p.nome === "Regina"); await si("piatto/salva", { id: p.id, nome: p.nome, prezzo: 999, categoria: p.categoria_id }); A.equal(o(id).totale, 1400);
  r = (await si("riga/separa", { riga: r })).riga; await si("riga/nota", { riga: r, testo: "ben cotta" }); A.deepEqual(o(id).righe.map(x => [x.qta, x.varianti.length]), [[1, 0], [1, 1]]);
});
test("i dati restano dopo il riavvio e il backup si apre", async () => {
  const id = (await si("ordine/nuovo", { tipo: "asporto", ora: "21:00", nome: "Prova", tel: "1" })).ordine; await si("riga/aggiungi", { ordine: id, piatto: piatto("Regina") });
  const f = backup(app.db, dir); app.chiudi(); await avvia(); A.equal(o(id).totale, 700); A.equal(st.piatti.length, 81);
  const { DatabaseSync } = require("node:sqlite"), b = new DatabaseSync(f); A.equal(b.prepare("SELECT COUNT(*) n FROM righe").get().n, 1); b.close();
});
test("eliminare un cliente non cancella gli incassi", async () => {
  const id = (await si("ordine/nuovo", { tipo: "asporto", ora: "21:00", nome: "Prova", tel: "1" })).ordine; await si("riga/aggiungi", { ordine: id, piatto: piatto("Regina") }); const [c] = await get("clienti?cerca=pro");
  A.equal((await post("cliente/elimina", { id: c.id })).http, 400); await si("ordine/invia", { ordine: id }); await si("ordine/incassa", { ordine: id, pagamento: "Contanti", atteso: 700 }); await si("cliente/elimina", { id: c.id });
  A.equal((await get("clienti")).length, 0); A.equal((await get(`statistiche?da=${st.giorno}&a=${st.giorno}`)).totale.tot, 700);
});
test("accetta solo richieste dal PC principale", async () => {
  const codice = await new Promise(r => http.get(base + "/api/stato", { headers: { host: "altro.sito" } }, x => { x.resume(); r(x.statusCode); })); A.equal(codice, 403);
  A.equal((await fetch(base + "/api/ordine/nuovo", { method: "POST", headers: { "content-type": "text/plain" }, body: "{}" })).status, 415);
});
test("testo per la stampante solo ASCII e a capo entro 48 colonne", () => {
  A.equal(ascii("Crocchè, menù, Picaña 5€"), "Crocche', menu', Picana 5EUR");
  escpos([["parola ".repeat(20)]]).toString("latin1").replace(/\x1d!.|\x1bE.|\x1b@|\x1dVB\x00/gs, "").split("\n").forEach(r => A.ok(r.length <= 48, r));
});
test("USB: spenta riprova e stampa una volta, bloccata avvisa senza doppioni, elenco stampanti", { skip: process.platform === "win32" }, async () => {
  // finto PowerShell: legge da un file come si comporta la stampante e registra le stampe riuscite
  const ps = path.join(dir, "ps.sh"), modo = path.join(dir, "modo"), log = path.join(dir, "log");
  fs.writeFileSync(ps, `#!/bin/sh\nM=$(cat ${modo})\ncase "$*" in *-Elenco*) echo '["Pizza & \\"Uno\\""]'; exit 0;; esac\necho "$M $7" >> ${log}\n[ $M = 0 ] || { echo "motivo $M" >&2; exit $M; }\n`, { mode: 0o755 });
  process.env.GESTIONALE_PS = ps; const righe = m => fs.existsSync(log) ? fs.readFileSync(log, "utf8").split("\n").filter(r => r.startsWith(m)) : [];
  try {
    A.deepEqual(await get("stampanti-windows"), ['Pizza & "Uno"']);
    await si("reparto/salva", { id: reparto("Bar"), nome: "Bar", tipo: "windows", indirizzo: "Termica Bar", porta: 9100 });
    const id = (await si("ordine/nuovo", { tipo: "banco" })).ordine, manda = async () => { await si("riga/aggiungi", { ordine: id, piatto: piatto("Fanta") }); await si("ordine/invia", { ordine: id }); };
    fs.writeFileSync(modo, "2"); await manda(); await finche(async () => (await get("problemi")).length === 1 && righe("2").length > 1);
    fs.writeFileSync(modo, "0"); await finche(async () => (await get("problemi")).length === 0); await new Promise(r => setTimeout(r, 200)); A.deepEqual(righe("0"), ["0 Termica Bar"]);
    fs.writeFileSync(modo, "1"); await manda(); await finche(async () => (await get("problemi"))[0]?.stato === "errore"); await new Promise(r => setTimeout(r, 200)); A.equal(righe("1").length, 1);
  } finally { delete process.env.GESTIONALE_PS; }
});
test("ogni comanda riporta in piccolo le voci degli altri reparti", async () => {
  const id = (await si("ordine/nuovo", { tipo: "sala", tavolo: st.tavoli[0].id, coperti: 2 })).ordine, agg = (n, u) => si("riga/aggiungi", { ordine: id, piatto: piatto(n), uscita: u });
  await agg("Praga", 1); const r = (await agg("Praga", 1)).riga; await si("riga/separa", { riga: r }); await agg("Tagliata di scottona", 2);
  let s = (await si("ordine/invia", { ordine: id })).stampe; const di = n => s.find(x => x.reparto === n).contenuto;
  A.ok(di("Brace").some(([t, g]) => t === "1 TAGLIATA DI SCOTTONA" && g === 1)); A.ok(di("Brace").some(([t, g]) => t === "  2 Praga, uscita 1" && !g));
  A.ok(di("Pizzeria").some(([t, g]) => t === "  1 Tagliata di scottona, uscita 2" && !g)); A.ok(di("Pizzeria").some(([t]) => t === "Pezzi: 2")); A.doesNotMatch(JSON.stringify(s), /Coperto"/);
  // aggiunta successiva: gli altri piatti risultano gia' inviati; l'annullo non riporta altro
  const c = (await agg("Cheesecake", 3)).riga; s = (await si("ordine/invia", { ordine: id })).stampe; A.equal(s.length, 1); A.ok(di("Cucina").some(([t]) => t === "  2 Praga, uscita 1 (gia' inviato)"));
  A.doesNotMatch(JSON.stringify((await si("riga/togli", { riga: c })).stampe), /ALTRI REPARTI/);
});
test("un solo reparto: nessuna sezione altri reparti", async () => {
  const id = (await si("ordine/nuovo", { tipo: "banco" })).ordine; await si("riga/aggiungi", { ordine: id, piatto: piatto("Regina") }); A.doesNotMatch(JSON.stringify((await si("ordine/invia", { ordine: id })).stampe), /ALTRI/);
});
