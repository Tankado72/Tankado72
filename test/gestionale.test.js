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
  const f = backup(app.db, dir); app.chiudi(); await avvia(); A.equal(o(id).totale, 700); A.equal(st.piatti.length, 86);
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
  escpos([["parola ".repeat(20)]]).toString("latin1").replace(/\x1d!.|\x1b[EMG].|\x1b@|\x1dVB\x00/gs, "").split("\n").forEach(r => A.ok(r.length <= 48, r));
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
// backup finto con la stessa struttura di QuickConto: nessun dato reale nel repository
function backupFinto(conti, comande = [], clienti) {
  const zlib = require("node:zlib"), C = (n, l) => ({ n, l }), arti = Array.from({ length: 15 }, (_, i) => C("ARTI" + String(i + 1).padStart(2, "0"), 100));
  const dbf = (campi, rr) => { const l = 1 + campi.reduce((s, c) => s + c.l, 0), h = Buffer.alloc(32 + campi.length * 32 + 1); h[0] = 3; h.writeUInt32LE(rr.length, 4); h.writeUInt16LE(h.length, 8); h.writeUInt16LE(l, 10); campi.forEach((c, i) => { h.write(c.n, 32 + i * 32); h[32 + i * 32 + 11] = 67; h[32 + i * 32 + 16] = c.l; }); h[h.length - 1] = 13; return Buffer.concat([h, ...rr.map(r => Buffer.from((r.canc ? "*" : " ") + campi.map(c => String(r[c.n] ?? "").padEnd(c.l)).join(""), "latin1"))]); };
  const file = { "POS1.POS\\POSPC25.DBF": dbf([C("IDCONTO", 7), C("SUBNUM", 2), C("DATADOC", 10), C("ORADOC", 4), C("TIPODOC", 2), ...arti, C("TOTALE", 16), C("COPERTI", 3), C("IDCOMANDA", 7)], conti), "POS1.POS/POS0025.DBF": dbf([C("IDCOMANDA", 7), C("TIPODOC", 2), C("ORADELIV", 4)], comande) };
  if (clienti) file["POS1.POS/FORCL25.DBF"] = dbf([C("F1", 45), C("ADDRESS", 45), C("NUMCIVICO", 10), C("ZIPCODE", 8), C("CITY", 40), C("PROV", 2), C("TYPE", 1), C("CELLULARE", 20), C("TELEFONO", 20), C("EMAILPEC", 50), C("ANNOTA1", 50)], clienti);
  const loc = [], cen = []; let off = 0;
  for (const [n, d] of Object.entries(file)) { const z = zlib.deflateRawSync(d), l = Buffer.alloc(30), c = Buffer.alloc(46); l.writeUInt32LE(0x04034b50); l.writeUInt16LE(n.length, 26); c.writeUInt32LE(0x02014b50); c.writeUInt16LE(8, 10); c.writeUInt32LE(zlib.crc32(d), 16); c.writeUInt32LE(z.length, 20); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(off, 42); loc.push(l, Buffer.from(n), z); cen.push(c, Buffer.from(n)); off += 30 + n.length + z.length; }
  const cd = Buffer.concat(cen), e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50); e.writeUInt16LE(cen.length / 2, 10); e.writeUInt32LE(off, 16); return Buffer.concat([...loc, cd, e]);
}
const art = (cat, cod, nome, tot, qta) => cat + cod.padEnd(11) + nome.padEnd(40) + tot.padEnd(13) + "10".padEnd(6) + String(qta).padEnd(6);
const importa = async b => { const r = await fetch(base + "/api/importa", { method: "POST", headers: { "content-type": "application/zip" }, body: b }); return { http: r.status, ...(await r.json()) }; };
test("importa da QuickConto: conti su piu' record, sconti, mezzanotte, varianti, nessun doppio conteggio", async () => {
  const b = backupFinto([
    { IDCONTO: "1", DATADOC: "10/05/2025", ORADOC: "0030", TIPODOC: "PC", COPERTI: "2", TOTALE: "17.00", ARTI01: art("06", "##COPERTO##".slice(0, 11), "COPERTO", "4.00", "2.0"), ARTI02: art("01", "PIZZ00034", "MARGHERITA", "10.00", "2.0"), ARTI03: art("01", "####VAR####", "a ruota di carro!", "2.00", "2.0") },
    { IDCONTO: "1", DATADOC: "10/05/2025", ORADOC: "0030", TIPODOC: "PC", COPERTI: "2", TOTALE: "17.00", ARTI01: art("05", "0001", "TIRAMISU'", "3.00", "1.0"), ARTI02: art("99", "##########", "SCONTO", "-2.00", "1.0") },
    { IDCONTO: "2", DATADOC: "11/05/2025", ORADOC: "2100", TIPODOC: "TK", IDCOMANDA: "7", TOTALE: "5.00", ARTI01: art("01", "PIZZ00034", "MARGHERITA", "5.00", "1.0") },
    { IDCONTO: "3", DATADOC: "11/05/2025", ORADOC: "2100", TIPODOC: "TK", TOTALE: "99.00", canc: true, ARTI01: art("01", "X", "X", "99.00", "1.0") }], [{ IDCOMANDA: "7", TIPODOC: "TK", ORADELIV: "2030" }]);
  for (let i = 0; i < 2; i++) { const r = await importa(b); A.equal(r.http, 200, r.errore); A.deepEqual(r.anni, [{ k: "2025", n: 2, tot: 2200, cop: 2 }]); }
  const x = await get("statistiche?da=2025-01-01&a=2025-12-31");
  A.equal(x.totale.tot, 2200); A.equal(x.sconti, 200); A.deepEqual(x.ore.map(o => o.k), ["00", "20"]);
  A.deepEqual(x.piatti.map(p => [p.k, p.cat, p.n, p.tot]), [["Margherita", "Pizze", 3, 1700], ["Tiramisù", "Dolci", 1, 300]]); A.deepEqual(x.varianti.map(v => [v.k, v.n]), [["A RUOTA DI CARRO", 2]]);
  A.deepEqual((await get("statistiche?da=2025-05-01&a=2025-05-31")).giorni.map(g => g.k), ["2025-05-10", "2025-05-11"]);
  // un ordine del programma nuovo, successivo all'ultimo giorno importato, si somma
  const id = (await si("ordine/nuovo", { tipo: "banco" })).ordine; await si("riga/aggiungi", { ordine: id, piatto: piatto("Margherita") }); await si("ordine/incassa", { ordine: id, pagamento: "Carta", atteso: 500 });
  const y = await get("statistiche?da=2000-01-01&a=" + st.giorno); A.equal(y.totale.tot, 2700); A.equal(y.piatti[0].n, 4);
  // se QuickConto copre gia' quel giorno, l'ordine nuovo non si conta due volte
  const [a, m, g] = st.giorno.split("-"); A.equal((await importa(backupFinto([{ IDCONTO: "1", DATADOC: `${g}/${m}/${a}`, ORADOC: "2000", TIPODOC: "PC", TOTALE: "5.00", ARTI01: art("01", "P", "MARGHERITA", "5.00", "1.0") }]))).http, 200);
  A.equal((await get(`statistiche?da=${st.giorno}&a=${st.giorno}`)).totale.tot, 500);
  await si("storico/togli"); A.equal((await get("storico")).anni.length, 0);
});
test("importa: dopo mezzanotte il conto resta nella sua serata", async () => {
  const c = (id, d, h) => ({ IDCONTO: id, DATADOC: d, ORADOC: h, TIPODOC: "PC", TOTALE: "5.00", ARTI01: art("01", "P", "MARGHERITA", "5.00", "1.0") });
  await importa(backupFinto([c("1", "10/05/2025", "2330"), c("2", "10/05/2025", "0010"), c("3", "11/05/2025", "0040"), c("4", "11/05/2025", "0110"), c("5", "11/05/2025", "2000")]));
  A.deepEqual((await get("statistiche?da=2025-05-01&a=2025-05-31")).giorni.map(g => [g.k, g.n]), [["2025-05-10", 4], ["2025-05-11", 1]]);
});
test("un file sbagliato non cancella i dati importati", async () => {
  await importa(backupFinto([{ IDCONTO: "1", DATADOC: "11/05/2025", ORADOC: "2000", TIPODOC: "PC", TOTALE: "5.00", ARTI01: art("01", "P", "MARGHERITA", "5.00", "1.0") }]));
  A.equal((await importa(Buffer.from("non sono uno zip, sono testo qualunque"))).http, 400); A.equal((await get("storico")).anni[0].n, 1);
});
test("un database della versione precedente si aggiorna senza perdere ordini", async () => {
  await si("ordine/nuovo", { tipo: "banco" }); app.db.exec("DROP TABLE pagamenti; DROP TABLE sito_piatti; DROP TABLE sito_richieste; DROP TABLE sito_log; DROP TABLE elementi; ALTER TABLE ordini DROP COLUMN uniti_n; ALTER TABLE ordini DROP COLUMN tavolo_n; ALTER TABLE tavoli DROP COLUMN attivo; ALTER TABLE tavoli DROP COLUMN unito_a; ALTER TABLE tavoli DROP COLUMN unito_giorno; ALTER TABLE tavoli DROP COLUMN prima; ALTER TABLE ordini DROP COLUMN nome; ALTER TABLE tavoli DROP COLUMN pren_nome; ALTER TABLE tavoli DROP COLUMN pren_giorno; ALTER TABLE ordini DROP COLUMN sconti; ALTER TABLE ordini DROP COLUMN sconto; ALTER TABLE ordini DROP COLUMN note; DROP TABLE storico_righe; DROP TABLE storico_conti; PRAGMA user_version=1;"); app.chiudi(); await avvia();
  A.equal(st.ordini.length, 1); A.deepEqual((await get("storico")).anni, []);
});
test("importa i clienti di QuickConto senza doppioni e senza toccare quelli esistenti", async () => {
  const b = backupFinto([{ IDCONTO: "1", DATADOC: "11/05/2025", ORADOC: "2000", TIPODOC: "PC", TOTALE: "5.00", ARTI01: art("01", "P", "MARGHERITA", "5.00", "1.0") }], [], [
    { F1: "PROVA UNO", TYPE: "1", TELEFONO: "3330000001", ADDRESS: "VIA FINTA", NUMCIVICO: "1", CITY: "PAESE" }, { F1: "PROVA UNO", TYPE: "1", CELLULARE: "3330000001" },
    { F1: "PROVA DUE", TYPE: "1", TELEFONO: "0823000000", CELLULARE: "3330000002" }, { F1: "FORNITORE FINTO", TYPE: "4", TELEFONO: "1" }]);
  await si("ordine/nuovo", { tipo: "asporto", ora: "20:00", nome: "Prova due", tel: "+393330000002" });
  A.deepEqual((await importa(b)).clienti, { letti: 3, nuovi: 1 }); A.deepEqual((await importa(b)).clienti, { letti: 3, nuovi: 0 });
  A.deepEqual((await get("clienti")).map(c => [c.nome, c.tel, c.note]), [["Prova due", "+393330000002", ""], ["PROVA UNO", "3330000001", "VIA FINTA 1, PAESE"]]);
});
test("conto diviso: per piatti e parti uguali, protezioni e statistiche per metodo", async () => {
  const id = (await si("ordine/nuovo", { tipo: "sala", tavolo: st.tavoli[0].id, coperti: 3 })).ordine; for (const n of ["Praga", "Praga", "Regina"]) await si("riga/aggiungi", { ordine: id, piatto: piatto(n), uscita: 1 });
  const paga = (x, pagamento = "Contanti") => post("ordine/paga", { ordine: id, pagamento, resta: o(id).resta, ...x }), [cop, praga, regina] = o(id).righe.map(r => r.id); // 6,00 + 18,00 + 7,00
  A.match((await paga({ importo: 100 })).errore, /non ancora inviati/); await si("ordine/invia", { ordine: id });
  const una = { righe: [{ id: cop, qta: 1 }, { id: praga, qta: 1 }], importo: 1100 };
  A.match(JSON.stringify((await si("ordine/preconto", { ordine: id, righe: una.righe })).stampe), /QUOTA EUR 11,00/); A.equal(o(id).pagato, 0);
  A.equal((await paga(una)).http, 200); A.equal(o(id).resta, 2000); A.equal(o(id).righe[1].pagate, 1);
  A.equal((await paga({ ...una, resta: 3100 })).http, 400, "doppio tocco"); A.equal((await paga({ righe: [{ id: praga, qta: 2 }], importo: 1800 })).http, 400, "gia' pagato"); A.equal((await paga({ importo: 2001 })).http, 400); A.equal((await paga({ importo: -5 })).http, 400);
  A.equal((await post("riga/togli", { riga: praga })).http, 400); A.match((await post("ordine/annulla", { ordine: id })).errore, /storna/);
  A.equal((await paga({ importo: 1500 }, "Carta")).http, 200); A.match((await post("riga/togli", { riga: regina })).errore, /sotto quanto/); A.equal(o(id).righe.length, 3, "nulla salvato a meta'");
  await si("pagamento/storna", { id: o(id).pagamenti[1].id }); A.equal(o(id).resta, 2000);
  await si("ordine/preconto", { ordine: id }); for (const importo of [667, 667]) A.equal((await paga({ importo }, "Carta")).http, 200);
  A.equal((await paga({ importo: 666 }, "Carta")).finito, true); A.equal(o(id), undefined);
  const b = (await si("ordine/nuovo", { tipo: "banco" })).ordine; await si("riga/aggiungi", { ordine: b, piatto: piatto("Regina") }); await si("ordine/paga", { ordine: b, pagamento: "Carta", importo: 300, resta: 700 }); await si("ordine/incassa", { ordine: b, pagamento: "Contanti", atteso: 400 });
  const x = await get(`statistiche?da=${st.giorno}&a=${st.giorno}`); A.equal(x.totale.tot, 3800); A.equal(x.totale.n, 2); A.deepEqual(x.pagamenti.map(p => [p.k, p.n, p.tot]), [["Carta", 2, 2300], ["Contanti", 2, 1500]]);
});
test("categoria MENU: prezzi senza coperto e una sola Giropizza", async () => {
  const cat = st.categorie.find(c => c.nome === "MENU").id; A.deepEqual(st.piatti.filter(p => p.categoria_id === cat).map(p => [p.nome, p.prezzo]).sort(), [["GIROPIZZA", 2300], ["MENÙ 30", 2800], ["MENÙ 35", 3300], ["MENÙ 40", 3800], ["MENÙ 45", 4300], ["MENÙ 50", 4800], ["Menù grigliata", 2800]]);
  const g = st.piatti.filter(p => /grigliata/i.test(p.nome) && /men/i.test(p.nome)); A.equal(g.length, 1); A.equal(g[0].reparto_id, reparto("Brace"));
  A.equal(st.piatti.filter(p => /giropizza/i.test(p.nome)).length, 1);
  const id = (await si("ordine/nuovo", { tipo: "sala", tavolo: st.tavoli[0].id, coperti: 1 })).ordine; await si("riga/aggiungi", { ordine: id, piatto: piatto("MENÙ 40"), uscita: 1 }); A.equal(o(id).totale, 4000);
});
test("sconti: sul conto intero, nel preconto, divisi, nelle statistiche, bloccati dopo un pagamento", async () => {
  const id = (await si("ordine/nuovo", { tipo: "sala", tavolo: st.tavoli[0].id, coperti: 2 })).ordine; for (const n of ["Praga", "Regina"]) await si("riga/aggiungi", { ordine: id, piatto: piatto(n), uscita: 1 }); // 4 + 9 + 7 = 20
  await si("ordine/invia", { ordine: id }); const S = sconti => post("ordine/sconti", { ordine: id, sconti }), dieci = { tipo: "%", valore: 1000, nome: "Promo" };
  for (const x of [{ tipo: "%", valore: 10001 }, { tipo: "€", valore: -1 }, { tipo: "x", valore: 1 }]) A.equal((await S([x])).http, 400);
  await S([{ tipo: "€", valore: 9999, nome: "" }]); A.equal(o(id).totale, 0); await S([dieci, { tipo: "€", valore: 100, nome: "" }]); A.equal(o(id).totale, 1700);
  A.match(JSON.stringify((await si("ordine/preconto", { ordine: id })).stampe), /Subtotale .*20,00.*Promo 10%.*-2,00.*Sconto .*-1,00.*TOTALE EUR 17,00/);
  const [c, p, r] = o(id).righe.map(r => r.id), paga = (righe, importo) => post("ordine/paga", { ordine: id, pagamento: "Carta", righe, importo, resta: o(id).resta });
  A.equal((await paga([{ id: c, qta: 1 }, { id: p, qta: 1 }], 935)).http, 200); A.match((await S([])).errore, /già pagata/);
  A.equal((await paga([{ id: c, qta: 1 }, { id: r, qta: 1 }], 765)).finito, true);
  const x = await get(`statistiche?da=${st.giorno}&a=${st.giorno}`); A.equal(x.totale.tot, 1700); A.equal(x.sconti, 300);
});
test("modifica riga, piatto libero e reinvio della comanda", async () => {
  const id = (await si("ordine/nuovo", { tipo: "sala", tavolo: st.tavoli[0].id, coperti: 2 })).ordine; const r = (await si("riga/aggiungi", { ordine: id, piatto: piatto("Praga"), uscita: 1 })).riga;
  await si("riga/libera", { ordine: id, nome: "Fuori menu", prezzo: 1500, categoria: st.categorie.find(c => c.nome === "Brace").id, uscita: 1 }); A.equal((await post("ordine/reinvia", { ordine: id })).http, 400);
  A.deepEqual((await si("ordine/invia", { ordine: id })).stampe.map(s => s.reparto).sort(), ["Brace", "Pizzeria"]);
  let s = (await si("riga/modifica", { riga: r, qta: 3, prezzo: 800 })).stampe; A.match(JSON.stringify(s), /AGGIUNTA.*"2 PRAGA"/); A.equal(o(id).totale, 400 + 2400 + 1500); A.equal(st.piatti.find(p => p.nome === "Praga").prezzo, 900);
  s = (await si("riga/modifica", { riga: r, qta: 1, prezzo: 800 })).stampe; A.match(JSON.stringify(s), /ANNULLO.*"2 PRAGA"/); A.equal((await si("riga/modifica", { riga: r, qta: 1, prezzo: 700 })).stampe.length, 0);
  s = (await si("ordine/reinvia", { ordine: id, reparto: reparto("Pizzeria") })).stampe; A.equal(s.length, 1); A.match(JSON.stringify(s), /RISTAMPA.*"1 PRAGA"/); A.equal((await si("ordine/reinvia", { ordine: id })).stampe.length, 2);
  await si("riga/modifica", { riga: o(id).righe[0].id, qta: 4, prezzo: 200 }); A.equal(o(id).coperti, 4);
});
test("chiusura del giorno: tutto o niente, riepilogo e conti rivedibili", async () => {
  const nuovo = async (t, inv = true) => { const id = (await si("ordine/nuovo", { tipo: "sala", tavolo: st.tavoli[t].id, coperti: 1 })).ordine; await si("riga/aggiungi", { ordine: id, piatto: piatto("Regina"), uscita: 1 }); if (inv) await si("ordine/invia", { ordine: id }); return id; };
  const a = await nuovo(0), b = await nuovo(1), c = await nuovo(2, false), attesi = { [a]: 900, [b]: 900, [c]: 900 };
  A.match((await post("giornata/chiudi", { scelte: { [a]: "Carta", [b]: "Contanti" }, attesi })).errore, /Scegli/); A.match((await post("giornata/chiudi", { scelte: { [a]: "Carta", [b]: "Contanti", [c]: "Carta" }, attesi })).errore, /non ancora inviati/);
  st = await get("stato"); A.equal(st.ordini.length, 3, "nessuna chiusura a meta'");
  const x = await si("giornata/chiudi", { scelte: { [a]: "Carta", [b]: "Contanti", [c]: "annulla" }, attesi }); A.equal(st.ordini.length, 0); A.deepEqual(x.riepilogo.metodi, { Contanti: 900, Carta: 900 }); A.equal(x.riepilogo.annullati.n, 1); A.match(JSON.stringify(x.stampe.at(-1).contenuto), /TOTALE EUR 18,00/);
  const g = await get("giornata?giorno=" + st.giorno); A.deepEqual(g.chiusi.map(o => o.stato), ["chiuso", "chiuso", "annullato"]); A.equal(g.chiusi[0].righe.length, 2); await si("giornata/chiudi", {});
});
test("anteprima: mostra i fogli esatti e non cambia nulla; invio senza stampa", async () => {
  finta = await stampanteFinta(); await collega(finta.address().port);
  const id = (await si("ordine/nuovo", { tipo: "sala", tavolo: st.tavoli[0].id, coperti: 2, prenotazione: "Famiglia Finta" })).ordine; await si("riga/aggiungi", { ordine: id, piatto: piatto("Praga"), uscita: 1 });
  const a = await si("ordine/invia", { ordine: id, anteprima: true }); A.match(JSON.stringify(a.anteprima), /Famiglia Finta.*PRAGA/); A.equal(o(id).daInviare, 1); A.equal((await get("stampe")).length, 0);
  await si("ordine/preconto", { ordine: id, anteprima: true }); A.equal(o(id).stato, "aperto"); await new Promise(r => setTimeout(r, 150)); A.equal(fogli.length, 0);
  A.equal((await si("ordine/invia", { ordine: id, senzaStampa: true })).stampe, undefined); A.equal(o(id).daInviare, 0); A.equal((await get("stampe"))[0].stato, "archiviata"); A.equal((await get("problemi")).length, 0);
  const [p] = (await si("ordine/preconto", { ordine: id })).stampe; await finche(() => fogli.length === 1); A.match(fogli[0], /Famiglia Finta/); A.ok(p.id);
});
test("prenotazione sul tavolo libero: passa all'ordine e vale solo per la serata", async () => {
  const t = st.tavoli[0].id, pren = () => st.tavoli.find(x => x.id === t).prenotato; await si("tavolo/prenota", { id: t, nome: "Rossi" }); A.equal(pren(), "Rossi");
  app.db.prepare("UPDATE tavoli SET pren_giorno='2020-01-01' WHERE id=?").run(t); st = await get("stato"); A.equal(pren(), ""); await si("tavolo/prenota", { id: t, nome: "Rossi" });
  const id = (await si("ordine/nuovo", { tipo: "sala", tavolo: t, coperti: 2, prenotazione: "Rossi" })).ordine; A.equal(o(id).nome, "Rossi"); A.equal(pren(), ""); A.equal((await post("tavolo/prenota", { id: t, nome: "X" })).http, 400);
  await si("ordine/nome", { ordine: id, nome: "" }); A.equal(o(id).nome, "");
});
test("asporto dall'elenco clienti: stesso cliente, telefono aggiunto se mancava", async () => {
  app.db.exec("INSERT INTO clienti(id,nome) VALUES(50,'Prova Elenco')"); const id = (await si("ordine/nuovo", { tipo: "asporto", ora: "20:00", cliente: 50, tel: "3330000009" })).ordine; A.equal(o(id).cliente, "Prova Elenco"); A.equal(o(id).tel, "3330000009");
  await si("ordine/nuovo", { tipo: "asporto", ora: "20:00", cliente: 50, tel: "" }); const c = await get("clienti"); A.equal(c.length, 1); A.equal(c[0].tel, "3330000009"); A.equal((await post("ordine/nuovo", { tipo: "asporto", ora: "20:00", cliente: 99, tel: "" })).http, 400);
});
test("statistiche: categorie e piatti per data, anche da QuickConto", async () => {
  await importa(backupFinto([{ IDCONTO: "1", DATADOC: "10/05/2025", ORADOC: "2000", TIPODOC: "PC", COPERTI: "2", TOTALE: "14.00", ARTI01: art("06", "##COPERTO##".slice(0, 11), "COPERTO", "4.00", "2.0"), ARTI02: art("01", "P", "MARGHERITA", "10.00", "2.0") }, { IDCONTO: "2", DATADOC: "11/05/2025", ORADOC: "2000", TIPODOC: "PC", TOTALE: "5.00", ARTI01: art("01", "P", "MARGHERITA", "5.00", "1.0") }]));
  const id = (await si("ordine/nuovo", { tipo: "banco" })).ordine; for (const n of ["Margherita", "Fanta"]) await si("riga/aggiungi", { ordine: id, piatto: piatto(n) }); await si("ordine/incassa", { ordine: id, pagamento: "Carta", atteso: 750 });
  const x = await get("statistiche?da=2025-05-01&a=2025-05-31&date=1"); A.deepEqual(x.categorie, [{ k: "Pizze", n: 3, tot: 1500 }]); A.equal(x.totale.tot, 1900); A.deepEqual(x.date.map(r => [r.g, r.k, r.n, r.tot]), [["2025-05-11", "Margherita", 1, 500], ["2025-05-10", "Margherita", 2, 1000]]);
  const y = await get(`statistiche?da=${st.giorno}&a=${st.giorno}&date=1`); A.deepEqual(y.date.map(r => [r.g, r.k, r.cat]), [[st.giorno, "Margherita", "Pizze"], [st.giorno, "Fanta", "Bevande"]]); A.equal((await get("statistiche?da=2025-05-01&a=2025-05-31")).date, undefined);
});
test("categorie: Contorni, nuove, rinomina, ordine, spostamento dei piatti", async () => {
  const cat = n => st.categorie.find(c => c.nome === n), nomi = () => st.categorie.map(c => c.nome); A.equal(nomi().indexOf("Contorni"), nomi().indexOf("Secondi") + 1);
  const nuova = { nome: "Fritti", colore: "#112233", reparto: reparto("Pizzeria") }; await si("categoria/salva", nuova); A.equal((await post("categoria/salva", { ...nuova, nome: "fritti" })).http, 400); A.equal((await post("categoria/salva", { ...nuova, nome: "X", colore: "red;" })).http, 400);
  await si("piatto/categoria", { id: piatto("Bocconcini di maiale"), categoria: cat("Fritti").id }); const id = (await si("ordine/nuovo", { tipo: "banco" })).ordine; await si("riga/aggiungi", { ordine: id, piatto: piatto("Bocconcini di maiale") }); A.equal(o(id).righe[0].reparto_id, reparto("Pizzeria"));
  A.match((await post("categoria/togli", { id: cat("Fritti").id })).errore, /spostali/); await si("categoria/salva", { ...nuova, id: cat("Fritti").id, nome: "Fritture" }); A.equal(o(id).righe[0].categoria, "Fritture");
  A.equal((await post("categoria/salva", { ...nuova, id: cat("Pizze").id, nome: "Pizza" })).http, 400); A.equal((await post("categoria/togli", { id: cat("MENU").id })).http, 400);
  await si("categoria/sposta", { id: cat("Fritture").id, verso: -1 }); A.equal(nomi().at(-2), "Fritture"); await si("piatto/categoria", { id: piatto("Bocconcini di maiale"), categoria: cat("Secondi").id }); await si("categoria/togli", { id: cat("Fritture").id }); A.equal(cat("Fritture"), undefined);
});
test("tavoli: nuovo, numero, scambio, misura, eliminazione; i conti passati non cambiano", async () => {
  const t = n => st.tavoli.find(t => t.numero === n), a = t(1), b = t(2), sala = a.sala, vecchio = (await si("ordine/nuovo", { tipo: "sala", tavolo: a.id, coperti: 1 })).ordine;
  A.match((await post("tavolo/salva", { id: a.id, numero: 500, sala })).errore, /occupato/); A.equal((await post("tavolo/togli", { id: a.id })).http, 400);
  await si("ordine/incassa", { ordine: vecchio, pagamento: "Carta", atteso: 200 });
  A.equal((await post("tavolo/salva", { id: a.id, numero: 2, sala })).http, 400); await si("tavolo/salva", { id: a.id, numero: 2, sala, scambia: true }); A.equal(t(2).id, a.id); A.equal(t(1).id, b.id);
  await si("tavolo/salva", { numero: 500, sala: "Giardino", x: 5, y: 5, w: 8, h: 10 }); A.equal(t(500).sala, "Giardino"); A.equal((await post("tavolo/salva", { numero: 500, sala, x: 5, y: 5, w: 8, h: 10 })).http, 400);
  await si("tavolo/posizione", { id: t(500).id, x: 1, y: 2, w: 20, h: 6 }); A.equal(t(500).w, 20); A.equal((await post("tavolo/posizione", { id: t(500).id, x: 1, y: 2, w: 0, h: 6 })).http, 400);
  await si("tavolo/togli", { id: a.id }); A.equal(t(2), undefined); await si("tavolo/salva", { numero: 2, sala, x: 5, y: 5, w: 8, h: 10 });
  A.equal((await get("giornata?giorno=" + st.giorno)).chiusi[0].tavolo, "1");
});
test("tavolata: numero piu' piccolo, conti uniti, avviso ai reparti, separazione", async () => {
  const t = n => st.tavoli.find(t => t.numero === n), [a, b, c] = [1, 3, 22].map(t), geo = x => [x.x, x.y, x.w, x.h], nuovo = async (x, cop, p) => { const id = (await si("ordine/nuovo", { tipo: "sala", tavolo: x.id, coperti: cop })).ordine; await si("riga/aggiungi", { ordine: id, piatto: piatto(p), uscita: 1 }); return id; };
  const ob = await nuovo(b, 2, "Praga"), oc = await nuovo(c, 3, "Regina"); await si("ordine/invia", { ordine: ob }); await si("ordine/sconti", { ordine: oc, sconti: [{ tipo: "%", valore: 1000, nome: "" }] });
  const un = (...x) => ({ tavoli: x.map(t => t.id), rapporto: 1.8 }); A.match((await post("tavolo/unisci", un(c, b, a))).errore, /sconto/); st = await get("stato"); A.ok(t(1) && t(22)); A.equal(o(ob).tavolo, "3"); await si("ordine/sconti", { ordine: oc, sconti: [] });
  const u = await si("tavolo/unisci", un(c, b, a)); A.equal(u.tavolo, a.id); A.equal(u.stampe.length, 1); A.match(JSON.stringify(u.stampe), /IL TAVOLO 3 ORA E' IL TAVOLO 1"/); A.doesNotMatch(JSON.stringify(u.stampe), /TAVOLO 22 ORA/);
  A.equal(st.ordini.length, 1); A.equal(o(ob).tavolo, "1"); A.equal(o(ob).tavoli, "1+3+22"); A.equal(o(ob).tavolo_id, a.id); A.equal(o(ob).coperti, 5); A.equal(o(ob).totale, 1000 + 900 + 700); A.equal(o(ob).daInviare, 1); A.equal(t(3), undefined); A.ok(t(1).w * t(1).h > a.w * a.h);
  A.match((await post("ordine/nuovo", { tipo: "sala", tavolo: b.id, coperti: 1 })).errore, /tavolata/); A.match(JSON.stringify((await si("ordine/invia", { ordine: ob })).stampe), /"TAVOLO 1",2.*Tavoli uniti: 1\+3\+22/);
  const nn = (await si("ordine/nuovo", { tipo: "banco" })).ordine; A.equal(o(nn).numero, 3, "il numero gia' stampato non si riusa");
  await si("ordine/incassa", { ordine: ob, pagamento: "Carta", atteso: 2600 }); A.deepEqual(geo(t(1)), geo(a)); A.ok(t(3) && t(22)); const g = (await get("giornata?giorno=" + st.giorno)).chiusi[0]; A.equal(g.tavolo, "1"); A.equal(g.tavoli, "1+3+22");
  await si("tavolo/prenota", { id: c.id, nome: "Rossi" }); A.equal((await si("tavolo/unisci", un(b, c))).stampe.length, 0); A.equal(t(3).prenotato, "Rossi"); const od = await nuovo(b, 2, "Praga"); await si("ordine/invia", { ordine: od });
  A.match(JSON.stringify((await si("tavolo/unisci", un(b, a))).stampe), /IL TAVOLO 3 ORA E' IL TAVOLO 1"/); A.equal(t(1).etichetta, "1+3+22"); await si("tavolo/separa", { id: a.id }); A.equal(o(od).tavolo, "1", "separando il numero non cambia"); A.equal(o(od).tavoli, null); for (const [n, x] of [[1, a], [3, b], [22, c]]) A.deepEqual(geo(t(n)), geo(x));
  await si("ordine/annulla", { ordine: od }); await si("tavolo/unisci", un(a, c)); app.db.exec("UPDATE tavoli SET unito_giorno='2020-01-01' WHERE unito_a IS NOT NULL"); st = await get("stato"); A.ok(t(22)); A.deepEqual(geo(t(1)), geo(a));
});
test("comanda: piatto in grassetto, varianti e note piu' piccole e senza grassetto", async () => {
  const { escpos } = require("../stampa"); const s = escpos([["1 PRAGA", 1], ["   + Olive", 3], ["fine"]]).toString("latin1");
  A.ok(s.includes("\x1bM\x00\x1d!\x01\x1bE\x01\x1bG\x011 PRAGA")); A.ok(s.includes("\x1bM\x01\x1d!\x01\x1bE\x00\x1bG\x00   + Olive")); A.ok(s.includes("\x1bM\x00\x1d!\x00\x1bE\x00\x1bG\x00fine"));
  const id = (await si("ordine/nuovo", { tipo: "asporto", ora: "20:00", nome: "Prova", tel: "" })).ordine, r = (await si("riga/aggiungi", { ordine: id, piatto: piatto("Praga") })).riga; await si("riga/nota", { riga: r, testo: "ben cotta" });
  const c = (await si("ordine/invia", { ordine: id })).stampe[0].contenuto; A.equal(c.find(x => x[0] === "1 PRAGA")[1], 1); A.equal(c.find(x => /ben cotta/.test(x[0]))[1], 3);
});
test("chiusura senza stampa: nessun foglio in coda", async () => {
  finta = await stampanteFinta(); await collega(finta.address().port); const id = (await si("ordine/nuovo", { tipo: "sala", tavolo: st.tavoli[0].id, coperti: 1 })).ordine; await si("riga/aggiungi", { ordine: id, piatto: piatto("Regina"), uscita: 1 }); await si("ordine/invia", { ordine: id }); await finche(() => fogli.length === 1);
  const x = await si("giornata/chiudi", { scelte: { [id]: "annulla" }, stampa: false }); A.equal(x.stampe, undefined); A.equal(x.riepilogo.annullati.n, 1); await new Promise(r => setTimeout(r, 200)); A.equal(fogli.length, 1); A.equal((await get("problemi")).length, 0);
});
test("linee, divisori e zone sulla mappa", async () => {
  const sala = st.tavoli[0].sala, e = { sala, tipo: "linea", x: 10, y: 10, w: 20, h: 0 }, id = (await si("sala/elemento", e)).elemento; await si("sala/elemento", { ...e, id, w: 0, h: 30, testo: "Ingresso" }); A.deepEqual(st.elementi.map(x => [x.h, x.testo]), [[30, "Ingresso"]]);
  for (const k of [{ tipo: "x" }, { w: 0 }, { h: 5 }, { x: -1 }, { tipo: "zona" }]) A.equal((await post("sala/elemento", { ...e, ...k })).http, 400); await si("sala/togliElemento", { id }); A.equal(st.elementi.length, 0);
});
