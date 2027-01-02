"use strict";
process.removeAllListeners("warning"); // node:sqlite e' marcato sperimentale: l'avviso non serve a chi usa il programma
const http = require("node:http"), fs = require("node:fs"), path = require("node:path"), os = require("node:os");
const { exec } = require("node:child_process");
const { apri, tx, backup, adesso, giornata } = require("./db");
const leggiBackup = require("./importa"), { chiave } = leggiBackup;
const collegaSito = require("./sito"), coda = require("./stampa"), { COL, colonne, elencoWindows } = coda;

class Errore extends Error {}
const no = m => { throw new Errore(m); };
const intero = (v, min, max, cosa) => Number.isInteger(v) && v >= min && v <= max ? v : no(cosa + " non valido");
const testo = (v, max, cosa, vuoto) => { v = String(v ?? "").replace(/[\x00-\x1f]/g, " ").trim(); if (!v && !vuoto) no(cosa + " mancante"); return v.length > max ? no(cosa + " troppo lungo") : v; };
const orario = v => /^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : no("Orario non valido");
const eur = c => (c / 100).toFixed(2).replace(".", ",");
const APERTI = "stato NOT IN('chiuso','annullato')";

function crea(dir, opz = {}) {
  const db = apri(dir), stampante = coda(db, opz.attesaMs);
  const q1 = (s, ...a) => db.prepare(s).get(...a), qq = (s, ...a) => db.prepare(s).all(...a), run = (s, ...a) => db.prepare(s).run(...a);
  const imp = () => Object.fromEntries(qq("SELECT * FROM impostazioni WHERE chiave NOT LIKE 'sito%'").map(r => [r.chiave, r.valore]));
  // I fogli contengono nomi di clienti: non servono oltre una settimana.
  run("DELETE FROM stampe WHERE creata_ms<?", Date.now() - 7 * 864e5);

  const righe = o => qq("SELECT * FROM righe WHERE ordine_id=? AND annullata=0 ORDER BY uscita,pos", o).map(r => ({ ...r, varianti: JSON.parse(r.varianti) }));
  const totRiga = r => r.qta * (r.prezzo + r.varianti.reduce((s, v) => s + v.p, 0));
  const totale = rs => rs.reduce((s, r) => s + totRiga(r), 0);
  const pagamenti = o => qq("SELECT * FROM pagamenti WHERE ordine_id=? ORDER BY id", o).map(p => ({ ...p, righe: JSON.parse(p.righe) }));
  const pagato = o => q1("SELECT COALESCE(SUM(importo),0) s FROM pagamenti WHERE ordine_id=?", o).s;
  const pagate = (ps, riga) => ps.reduce((s, p) => s + (p.righe.find(r => r.id === riga)?.qta || 0), 0); // pezzi di una riga gia' pagati
  // Conto dell'ordine: gli sconti in percentuale si calcolano sul totale pieno, coperto compreso.
  function conto(id) {
    let resto = totale(righe(id)); const lordo = resto;
    const sconti = JSON.parse(q1("SELECT sconti FROM ordini WHERE id=?", id).sconti).map(s => { const importo = Math.min(resto, s.tipo === "%" ? Math.round(lordo * s.valore / 10000) : s.valore); resto -= importo; return { ...s, importo }; });
    return { lordo, sconti, sconto: lordo - resto, totale: resto };
  }
  const daInviare = rs => rs.filter(r => r.reparto_id && !r.inviata);
  // Una tavolata prende il numero piu' piccolo; qui l'elenco completo, "10+11".
  const ETI = "(SELECT group_concat(n,'+') FROM (SELECT u.numero n FROM tavoli u WHERE u.id=t.id OR u.unito_a=t.id ORDER BY u.numero))";
  const SEL = `SELECT o.*,COALESCE(o.tavolo_n,CAST(t.numero AS TEXT)) tavolo,COALESCE(o.uniti_n,CASE WHEN o.tavolo_n IS NULL AND t.prima<>'' THEN ${ETI} END) tavoli,(SELECT COUNT(*) FROM tavoli u WHERE u.unito_a=o.tavolo_id) uniti,c.nome cliente,c.tel FROM ordini o LEFT JOIN tavoli t ON t.id=o.tavolo_id LEFT JOIN clienti c ON c.id=o.cliente_id`;
  const ordine = id => q1(`${SEL} WHERE o.id=? AND o.${APERTI}`, id) ?? no("Ordine non trovato o già chiuso");
  const riga = id => { const r = q1("SELECT * FROM righe WHERE id=? AND annullata=0", id) ?? no("Riga non trovata"); r.varianti = JSON.parse(r.varianti); r.o = ordine(r.ordine_id); return r; };
  const modificabile = id => { const r = riga(id); if (!r.reparto_id) no("Prima scegli un piatto"); if (r.inviata) no("Riga già inviata: toglila e reinseriscila"); return r; };
  // Dopo un pagamento parziale il conto non puo' scendere sotto quanto gia' incassato.
  const coperto = o => { if (conto(o).totale < pagato(o)) no("Il conto scenderebbe sotto quanto già pagato: prima storna un pagamento"); };
  const salvaVar = r => run("UPDATE righe SET varianti=? WHERE id=?", JSON.stringify(r.varianti), r.id);
  const nuovaPos = o => q1("SELECT COALESCE(MAX(pos),0)+1 p FROM righe WHERE ordine_id=?", o).p;
  const copia = (r, qta, pos) => Number(run("INSERT INTO righe(ordine_id,piatto_id,nome,categoria,reparto_id,prezzo,qta,uscita,varianti,pos) VALUES(?,?,?,?,?,?,?,?,?,?)", r.ordine_id, r.piatto_id, r.nome, r.categoria, r.reparto_id, r.prezzo, qta, r.uscita, JSON.stringify(r.varianti), pos).lastInsertRowid);

  const SEP = ["-".repeat(COL)], dataIt = () => { const [d, h] = adesso().split(" "); return d.split("-").reverse().join("/") + " " + h.slice(0, 5); };
  const nomeOrdine = o => o.tipo === "sala" ? "TAVOLO " + o.tavolo : o.tipo === "asporto" ? "ASPORTO " + o.ora : "BANCO";
  function accoda(reparto_id, titolo, contenuto) {
    const rep = q1("SELECT * FROM reparti WHERE id=?", reparto_id) ?? no("Reparto non trovato"), ok = rep.tipo && rep.indirizzo;
    const id = Number(run("INSERT INTO stampe(reparto_id,titolo,contenuto,stato,errore,creata,creata_ms) VALUES(?,?,?,?,?,?,?)", reparto_id, titolo, JSON.stringify(contenuto), ok ? "attesa" : "errore", ok ? "" : "stampante non configurata", adesso(), Date.now()).lastInsertRowid);
    return { id, reparto: rep.nome, titolo, contenuto, configurata: !!ok };
  }
  // In piccolo su ogni comanda: cosa preparano gli altri reparti per lo stesso ordine, anche se inviato prima.
  function altriReparti(o, rep) {
    const per = Map.groupBy(righe(o.id).filter(r => r.reparto_id && r.reparto_id !== rep), r => r.reparto_id);
    if (!per.size) return [];
    const c = [SEP, ["ALTRI REPARTI, STESSO ORDINE:"]];
    for (const [id, ls] of per) {
      c.push([q1("SELECT nome FROM reparti WHERE id=?", id).nome.toUpperCase()]);
      const voci = Map.groupBy(ls, r => `${r.nome}${o.tipo === "sala" ? `, uscita ${r.uscita}` : ""}${r.inviata ? " (gia' inviato)" : ""}`);
      for (const [t, us] of voci) c.push([`  ${us.reduce((s, r) => s + r.qta, 0)} ${t}`]);
    }
    return c;
  }
  function comande(o, rs, tipo) { // tipo: vuoto, ANNULLO, AGGIUNTA, RISTAMPA
    const annullo = tipo === "ANNULLO";
    return [...Map.groupBy(rs, r => r.reparto_id)].map(([rep, ls]) => {
      const nome = q1("SELECT nome FROM reparti WHERE id=?", rep).nome, c = [];
      if (tipo) c.push([`*** ${tipo} ***`, 2]);
      c.push([nomeOrdine(o), 2], ...(o.nome ? [[o.nome, 1]] : []), [`Numero: ${o.numero}${o.coperti ? "   Coperti: " + o.coperti : ""}   Stampante: ${nome.toUpperCase()}`], ...(o.tavoli ? [["Tavoli uniti: " + o.tavoli]] : []), SEP, [`Pezzi: ${ls.reduce((s, r) => s + r.qta, 0)}`], SEP);
      for (const [u, us] of Map.groupBy(ls, r => r.uscita)) {
        if (o.tipo === "sala") c.push([`--- USCITA ${u} ---`]);
        for (const r of us) c.push([`${r.qta} ${r.nome.toUpperCase()}`, 1], ...r.varianti.map(v => ["   " + v.t, 3]));
      }
      if (o.note && !annullo) c.push(SEP, ["NOTA DEL CLIENTE: " + o.note, 1]);
      if (!annullo) c.push(...altriReparti(o, rep));
      c.push(SEP, [dataIt()]);
      if (o.cliente) c.push([o.cliente, 1]);
      if (o.ora) c.push(["RITIRO " + o.ora, 1]);
      return accoda(rep, ({ ANNULLO: "Annullo ", AGGIUNTA: "Aggiunta ", RISTAMPA: "Ristampa " }[tipo] || "Comanda ") + nomeOrdine(o).toLowerCase(), c);
    });
  }
  function invia(o) {
    const rs = daInviare(righe(o.id));
    if (!rs.length) return [];
    const s = comande(o, rs);
    run("UPDATE righe SET inviata=1 WHERE ordine_id=? AND annullata=0", o.id);
    if (o.stato !== "aperto") run("UPDATE ordini SET stato='aperto' WHERE id=?", o.id);
    return s;
  }
  function cliente(nome, tel) {
    nome = testo(nome, 40, "Nome cliente"); tel = testo(tel, 20, "Telefono", true);
    const c = tel ? q1("SELECT id FROM clienti WHERE tel=? AND nome=? COLLATE NOCASE", tel, nome) : q1("SELECT id FROM clienti WHERE nome=? COLLATE NOCASE AND tel=''", nome);
    return c?.id ?? Number(run("INSERT INTO clienti(nome,tel) VALUES(?,?)", nome, tel).lastInsertRowid);
  }
  function creaOrdine({ tipo, tavolo, coperti = 0, ora, nome, tel, note = "", cliente: scelto, prenotazione = "" }) {
    const g = giornata(), n = Math.max(q1("SELECT COALESCE(MAX(numero),0) n FROM ordini WHERE giorno=?", g).n, imp().ultimo_numero.startsWith(g + ":") ? +imp().ultimo_numero.slice(11) : 0) + 1, asp = tipo === "asporto";
    // Cliente preso dall'elenco: resta lo stesso anche se si corregge o si aggiunge il telefono.
    let c = null;
    if (asp && scelto) { c = esiste("clienti", scelto, "Cliente"); tel = testo(tel, 20, "Telefono", true); if (tel) run("UPDATE clienti SET tel=? WHERE id=?", tel, c); } else if (asp) c = cliente(nome, tel);
    return Number(run("INSERT INTO ordini(giorno,numero,tipo,tavolo_id,coperti,cliente_id,ora,creato,note,nome) VALUES(?,?,?,?,?,?,?,?,?,?)", g, n, tipo, tavolo ?? null, coperti, c, asp ? orario(ora) : null, adesso(), note, prenotazione).lastInsertRowid);
  }
  const sito = collegaSito({ db, q1, qq, run, tx, no, orario, creaOrdine, giornata, adesso, ogni: opz.sitoMs });
  // La parte da pagare: alcuni piatti, oppure un importo.
  function parte(o, scelte, importo) {
    const rs = righe(o.id), ps = pagamenti(o.id), k = conto(o.id), resta = k.totale - pagato(o.id);
    if (!Array.isArray(scelte)) return { importo: intero(importo, 1, resta, "Importo"), righe: [], resta };
    const l = scelte.map(({ id, qta }) => { const r = rs.find(r => r.id === id) ?? no("Riga non trovata"); return { r, qta: intero(qta, 1, r.qta - pagate(ps, id), "Numero di pezzi") }; });
    if (new Set(scelte.map(x => x.id)).size !== l.length) no("Riga ripetuta");
    // Lo sconto si ripartisce in proporzione; chi prende tutto quello che manca salda il resto esatto.
    const lordo = l.reduce((s, x) => s + totRiga(x.r) / x.r.qta * x.qta, 0), tutto = rs.every(r => r.qta - pagate(ps, r.id) === (l.find(x => x.r.id === r.id)?.qta || 0));
    const t = tutto ? resta : Math.round(lordo * k.totale / (k.lordo || 1));
    if (!t) no("Scegli almeno un piatto"); if (t > resta) no(`Questi piatti superano quanto resta da pagare (${eur(resta)}): usa le parti uguali`);
    return { importo: t, righe: l.map(x => ({ id: x.r.id, qta: x.qta })), dettaglio: l, lordo, resta };
  }
  function chiudiOrdine(id, metodo) {
    const k = conto(id), m = new Set(pagamenti(id).map(p => p.metodo)); if (metodo) m.add(metodo);
    run("UPDATE ordini SET stato='chiuso',pagamento=?,totale=?,sconto=?,chiuso=? WHERE id=?", m.size === 1 ? [...m][0] : "Misto", k.totale, k.sconto, adesso(), id);
    const t = fissaTavolo(id); if (t) separa(t); // pagato il conto, la tavolata si scioglie
  }
  const fissaTavolo = id => { run(`UPDATE ordini SET tavolo_n=(SELECT CAST(numero AS TEXT) FROM tavoli t WHERE t.id=ordini.tavolo_id),uniti_n=(SELECT ${ETI} FROM tavoli t WHERE t.id=ordini.tavolo_id AND t.prima<>'') WHERE id=?`, id); return q1("SELECT tavolo_id t FROM ordini WHERE id=?", id).t; };
  function separa(id) {
    const t = q1("SELECT prima FROM tavoli WHERE id=?", id); if (!t.prima) return;
    const p = JSON.parse(t.prima); run("UPDATE tavoli SET x=?,y=?,w=?,h=?,prima='' WHERE id=?", p.x, p.y, p.w, p.h, id); run("UPDATE tavoli SET unito_a=NULL,unito_giorno='' WHERE unito_a=?", id);
  }
  // Le tavolate valgono per la serata, a meno che il conto sia ancora aperto.
  const scadute = () => qq(`SELECT DISTINCT unito_a id FROM tavoli WHERE unito_a IS NOT NULL AND unito_giorno<>? AND NOT EXISTS(SELECT 1 FROM ordini o WHERE o.tavolo_id=unito_a AND o.${APERTI})`, giornata()).forEach(t => separa(t.id));
  const tavolo = id => q1("SELECT * FROM tavoli WHERE id=? AND attivo=1", id) ?? no("Tavolo non trovato");
  // Porta il conto di un tavolo dentro quello di un altro.
  function fondi(a, b) {
    for (const o of [a, b]) { const chi = nomeOrdine(o).toLowerCase(); if (pagato(o.id)) no(`Il ${chi} ha già una parte pagata: non si può unire`); if (JSON.parse(o.sconti).length) no(`Il ${chi} ha uno sconto: toglilo da Cassa, unisci i tavoli e rimettilo`); }
    const cop = o => righe(o.id).find(r => !r.reparto_id), ca = cop(a), cb = cop(b);
    if (ca && cb) {
      if (ca.prezzo !== cb.prezzo) no("I coperti dei tavoli hanno prezzi diversi: rendili uguali con Modifica e riprova");
      run("UPDATE righe SET qta=qta+? WHERE id=?", cb.qta, ca.id); run("DELETE FROM righe WHERE id=?", cb.id);
    }
    run("UPDATE righe SET ordine_id=?,pos=pos+? WHERE ordine_id=?", a.id, nuovaPos(a.id), b.id);
    const insieme = (x, y, max) => [...new Set([x, y].filter(Boolean))].join(", ").slice(0, max);
    run("UPDATE ordini SET stato='aperto',coperti=coperti+?,nome=?,note=?,creato=MIN(creato,?) WHERE id=?", b.coperti, insieme(a.nome, b.nome, 30), insieme(a.note, b.note, 500), b.creato, a.id);
    run("DELETE FROM ordini WHERE id=?", b.id);
    // Il numero sparito non si riusa: e' gia' scritto sulle comande in cucina.
    const u = imp().ultimo_numero; if (b.giorno === giornata() && !(u.startsWith(b.giorno + ":") && +u.slice(11) > b.numero)) run("UPDATE impostazioni SET valore=? WHERE chiave='ultimo_numero'", b.giorno + ":" + b.numero);
  }
  // Prima di incassare i piatti devono essere partiti; al banco partono da soli.
  function inviaPrima(o) { if (!daInviare(righe(o.id)).length) return []; if (o.tipo !== "banco") no("Ci sono piatti non ancora inviati ai reparti"); return invia(o); }
  const libero = t => { if (q1(`SELECT 1 FROM ordini WHERE tavolo_id=? AND ${APERTI}`, t)) no("Il tavolo è occupato"); const x = tavolo(t); if (x.unito_a) no("Il tavolo fa parte di una tavolata"); return x.id; };
  const esiste = (tab, id, cosa) => q1(`SELECT id FROM ${tab} WHERE id=?`, id)?.id ?? no(cosa + " non trovato");

  const giornoOk = g => /^\d{4}-\d\d-\d\d$/.test(g) ? g : no("Data non valida");
  // Riepilogo dei soli ordini di questo programma, per la chiusura.
  function riepilogo(g) {
    const W = "giorno=? AND stato='chiuso'", x = q1(`SELECT COUNT(*) n,COALESCE(SUM(totale),0) tot,COALESCE(SUM(sconto),0) sconti,COALESCE(SUM(coperti),0) cop FROM ordini WHERE ${W}`, g);
    const metodi = { Contanti: 0, Carta: 0 };
    for (const r of [...qq(`SELECT pagamento k,SUM(totale) t FROM ordini o WHERE ${W} AND NOT EXISTS(SELECT 1 FROM pagamenti p WHERE p.ordine_id=o.id) GROUP BY 1`, g), ...qq(`SELECT p.metodo k,SUM(p.importo) t FROM pagamenti p JOIN ordini o ON o.id=p.ordine_id WHERE ${W} GROUP BY 1`, g)]) metodi[r.k] = (metodi[r.k] || 0) + r.t;
    return { giorno: g, ...x, metodi, canali: qq(`SELECT tipo,COUNT(*) n,SUM(totale) tot FROM ordini WHERE ${W} GROUP BY 1 ORDER BY 1`, g), annullati: q1("SELECT COUNT(*) n,COALESCE(SUM(totale),0) tot FROM ordini WHERE giorno=? AND stato='annullato'", g), aperti: q1(`SELECT COUNT(*) n FROM ordini WHERE giorno=? AND ${APERTI}`, g).n };
  }
  function stampaRiepilogo(g, altri) {
    const r = riepilogo(g), i = imp(), riga = (a, b) => [colonne(a, b)];
    return accoda(+i.reparto_conto, "Riepilogo " + g.split("-").reverse().join("/"), [[i.intestazione, 2], ["RIEPILOGO GIORNATA", 1], [g.split("-").reverse().join("/"), 1], ["----- NON FISCALE -----"],
      ...r.canali.map(c => riga(`${c.tipo[0].toUpperCase() + c.tipo.slice(1)} (${c.n})`, eur(c.tot))), SEP, ...Object.entries(r.metodi).map(([k, t]) => riga(k, eur(t))), SEP,
      riga("Conti chiusi", String(r.n)), riga("Coperti", String(r.cop)), riga("Sconti gia' tolti", eur(r.sconti)), riga(`Annullati (${r.annullati.n})`, eur(r.annullati.tot)), ...(r.aperti ? [riga("ANCORA APERTI", String(r.aperti))] : []), ...(altri ? [riga("Incassati ora, di altre giornate", eur(altri))] : []), SEP, [`TOTALE EUR ${eur(r.tot)}`, 2], ["Stampato il " + dataIt()]]);
  }
  function vediGiornata(g) {
    giornoOk(g);
    const chiusi = qq(`${SEL} WHERE o.giorno=? AND o.stato IN('chiuso','annullato') ORDER BY o.numero`, g).map(o => ({ ...o, righe: righe(o.id).map(r => ({ ...r, tot: totRiga(r) })), pagamenti: pagamenti(o.id), sconti: conto(o.id).sconti }));
    const storici = qq("SELECT * FROM storico_conti WHERE giorno=? ORDER BY id", g).map(o => ({ ...o, righe: qq("SELECT nome,qta,tot,piatto FROM storico_righe WHERE conto_id=? ORDER BY rowid", o.id) }));
    return { riepilogo: riepilogo(g), chiusi, storici };
  }

  // Nomi usati dal collegamento con il sito, dal conteggio delle pizze e dai menu con il coperto.
  const FISSE = new Set(["Pizze", "Antipasti", "Primi", "Secondi", "Brace", "Panini", "Dolci", "Bevande", "MENU"]);
  const AZIONI = {
    "ordine/nuovo"({ tipo, tavolo, coperti, ora, nome, tel, cliente, prenotazione }) {
      if (!["sala", "asporto", "banco"].includes(tipo)) no("Tipo non valido");
      const sala = tipo === "sala", cop = sala ? intero(coperti, 1, 99, "Numero di coperti") : 0;
      const id = creaOrdine({ tipo, tavolo: sala ? libero(tavolo) : null, coperti: cop, ora, nome, tel, cliente, prenotazione: sala ? testo(prenotazione, 30, "Nome della prenotazione", true) : "" });
      if (sala) run("UPDATE tavoli SET pren_nome='',pren_giorno='' WHERE id=?", tavolo);
      const p = +imp().coperto;
      if (sala && p) run("INSERT INTO righe(ordine_id,nome,prezzo,qta,uscita,pos) VALUES(?,'Coperto',?,?,0,0)", id, p, cop);
      return { ordine: id };
    },
    "ordine/nome"({ ordine: id, nome }) { ordine(id); run("UPDATE ordini SET nome=? WHERE id=?", testo(nome, 30, "Nome", true), id); return {}; },
    // Prenotazione su un tavolo ancora libero: vale per la giornata in corso.
    "tavolo/prenota"({ id, nome }) { const t = libero(id); nome = testo(nome, 30, "Nome", true); run("UPDATE tavoli SET pren_nome=?,pren_giorno=? WHERE id=?", nome, nome ? giornata() : "", t); return {}; },
    "riga/aggiungi"({ ordine: oid, piatto, uscita }) {
      const o = ordine(oid), u = o.tipo === "sala" ? intero(uscita, 1, 6, "Uscita") : 1;
      const p = q1("SELECT p.*,c.nome categoria,COALESCE(p.reparto_id,c.reparto_id) rep FROM piatti p JOIN categorie c ON c.id=p.categoria_id WHERE p.id=? AND p.attivo=1", piatto) ?? no("Piatto non trovato");
      const l = q1("SELECT * FROM righe WHERE ordine_id=? AND annullata=0 ORDER BY id DESC LIMIT 1", oid);
      if (l && !l.inviata && l.piatto_id === p.id && l.varianti === "[]" && l.uscita === u && l.prezzo === p.prezzo) { run("UPDATE righe SET qta=qta+1 WHERE id=?", l.id); return { riga: l.id }; }
      return { riga: copia({ ordine_id: oid, piatto_id: p.id, nome: p.nome, categoria: p.categoria, reparto_id: p.rep, prezzo: p.prezzo, uscita: u, varianti: [] }, 1, nuovaPos(oid)) };
    },
    "riga/variante"({ riga: id, variante, senza }) {
      const r = modificabile(id), v = q1("SELECT * FROM varianti WHERE id=? AND attivo=1", variante) ?? no("Variante non trovata");
      const t = v.evidenza ? v.nome.toUpperCase() : (senza ? "SENZA " : "+ ") + v.nome, i = r.varianti.findIndex(x => x.t === t);
      i >= 0 ? r.varianti.splice(i, 1) : r.varianti.push({ t, p: senza && !v.evidenza ? 0 : v.prezzo });
      salvaVar(r); return { riga: id };
    },
    "riga/nota"({ riga: id, testo: t }) {
      const r = modificabile(id); r.varianti = r.varianti.filter(v => !v.t.startsWith("* "));
      t = testo(t, 60, "Nota", true); if (t) r.varianti.push({ t: "* " + t, p: 0 });
      salvaVar(r); return { riga: id };
    },
    "riga/qta"({ riga: id, delta }) {
      const r = riga(id); if (delta !== 1 && delta !== -1) no("Quantità non valida");
      if (!r.reparto_id) {
        const n = intero(r.qta + delta, 1, 99, "Numero di coperti"); if (n < pagate(pagamenti(r.ordine_id), id)) no("Coperti già pagati: prima storna il pagamento");
        run("UPDATE righe SET qta=? WHERE id=?", n, id); run("UPDATE ordini SET coperti=? WHERE id=?", n, r.ordine_id); coperto(r.ordine_id); return { riga: id };
      }
      if (r.inviata) { if (delta < 0) no("Riga già inviata: usa Togli"); return { riga: copia(r, 1, nuovaPos(r.ordine_id)) }; }
      run("UPDATE righe SET qta=? WHERE id=?", intero(r.qta + delta, 1, 99, "Quantità"), id); return { riga: id };
    },
    "riga/separa"({ riga: id }) {
      const r = modificabile(id); if (r.qta < 2) no("C'è un solo pezzo");
      run("UPDATE righe SET qta=qta-1 WHERE id=?", id);
      const dopo = q1("SELECT MIN(pos) p FROM righe WHERE ordine_id=? AND pos>?", r.ordine_id, r.pos).p ?? r.pos + 2;
      return { riga: copia(r, 1, (r.pos + dopo) / 2) };
    },
    "riga/togli"({ riga: id }) {
      const r = riga(id); if (pagate(pagamenti(r.ordine_id), id)) no("Riga già pagata: prima storna il pagamento");
      if (!r.inviata || !r.reparto_id) { run("DELETE FROM righe WHERE id=?", id); coperto(r.ordine_id); return {}; }
      run("UPDATE righe SET annullata=1 WHERE id=?", id); coperto(r.ordine_id); return { stampe: comande(r.o, [r], "ANNULLO") };
    },
    // Cambia quantita' e prezzo solo in questo ordine. Se la riga e' gia' partita il reparto riceve la differenza.
    "riga/modifica"({ riga: id, qta, prezzo }) {
      const r = riga(id), gia = pagate(pagamenti(r.ordine_id), id), diff = intero(qta, 1, 99, "Quantità") - r.qta; intero(prezzo, 0, 100000, "Prezzo");
      if (qta < gia) no("Questi pezzi sono già pagati: prima storna il pagamento"); if (gia && prezzo !== r.prezzo) no("Riga già pagata: prima storna il pagamento");
      run("UPDATE righe SET qta=?,prezzo=? WHERE id=?", qta, prezzo, id);
      if (!r.reparto_id) run("UPDATE ordini SET coperti=? WHERE id=?", qta, r.ordine_id);
      coperto(r.ordine_id);
      return { riga: id, stampe: r.reparto_id && r.inviata && diff ? comande(r.o, [{ ...r, qta: Math.abs(diff) }], diff > 0 ? "AGGIUNTA" : "ANNULLO") : [] };
    },
    "riga/libera"({ ordine: oid, nome, prezzo, categoria, uscita }) {
      const o = ordine(oid), c = q1("SELECT * FROM categorie WHERE id=?", categoria) ?? no("Categoria non trovata");
      return { riga: copia({ ordine_id: oid, piatto_id: null, nome: testo(nome, 40, "Nome"), categoria: c.nome, reparto_id: c.reparto_id, prezzo: intero(prezzo, 0, 100000, "Prezzo"), uscita: o.tipo === "sala" ? intero(uscita, 1, 6, "Uscita") : 1, varianti: [] }, 1, nuovaPos(oid)) };
    },
    "ordine/reinvia"({ ordine: id, reparto }) {
      const o = ordine(id), rs = righe(id).filter(r => r.reparto_id && r.inviata && (!reparto || r.reparto_id === reparto));
      return rs.length ? { stampe: comande(o, rs, "RISTAMPA") } : no("Niente di già inviato da ristampare");
    },
    "ordine/sconti"({ ordine: id, sconti }) {
      ordine(id); if (pagato(id)) no("Una parte è già pagata: lo sconto non si può più cambiare. Storna prima i pagamenti");
      if (!Array.isArray(sconti) || sconti.length > 10) no("Sconti non validi");
      const l = sconti.map(s => ({ tipo: s.tipo === "%" || s.tipo === "€" ? s.tipo : no("Tipo di sconto non valido"), valore: intero(s.valore, 1, s.tipo === "%" ? 10000 : 1000000, "Sconto"), nome: testo(s.nome, 30, "Descrizione", true) || "Sconto" }));
      run("UPDATE ordini SET sconti=? WHERE id=?", JSON.stringify(l), id); return {};
    },
    // Chiusura: ogni ordine aperto va incassato o annullato, tutti insieme oppure nessuno.
    "giornata/chiudi"({ scelte = {}, attesi = {}, stampa = true }) {
      const g = giornata(), aperti = qq(`${SEL} WHERE o.${APERTI} ORDER BY o.id`), stampe = []; let altri = 0;
      for (const o of aperti) {
        const come = scelte[o.id], chi = nomeOrdine(o).toLowerCase(), t = conto(o.id).totale - pagato(o.id);
        if (!["Contanti", "Carta", "annulla"].includes(come)) no(`Scegli cosa fare con ${chi}`);
        try {
          const vuoto = !righe(o.id).length, r = come === "annulla" || vuoto ? AZIONI["ordine/annulla"]({ ordine: o.id }) : AZIONI["ordine/incassa"]({ ordine: o.id, pagamento: come, atteso: attesi[o.id] });
          stampe.push(...r.stampe); if (come !== "annulla" && o.giorno !== g) altri += t;
        } catch (e) { if (e instanceof Errore) no(`${chi}: ${e.message}`); throw e; }
      }
      if (!stampa) { stampe.forEach(s => run("UPDATE stampe SET stato='archiviata' WHERE id=?", s.id)); return { riepilogo: riepilogo(g) }; }
      return { stampe: [...stampe, stampaRiepilogo(g, altri)], riepilogo: riepilogo(g) };
    },
    "giornata/stampa"({ giorno }) { return { stampe: [stampaRiepilogo(giornoOk(giorno), 0)] }; },
    "ordine/invia"({ ordine: id, senzaStampa }) {
      const s = invia(ordine(id)); if (!s.length) no("Niente da inviare");
      if (!senzaStampa) return { stampe: s };
      s.forEach(x => run("UPDATE stampe SET stato='archiviata' WHERE id=?", x.id)); return {}; // il foglio resta ristampabile dalla pagina Stampanti
    },
    "ordine/preconto"({ ordine: id, righe: scelte, importo }) {
      const o = ordine(id), rs = righe(id), i = imp(); if (!rs.length) no("L'ordine è vuoto");
      const gia = pagato(id), k = conto(id);
      if (scelte || importo) {
        const p = parte(o, scelte, importo), d = p.dettaglio || [];
        return { stampe: [accoda(+i.reparto_conto, "Parte del conto " + nomeOrdine(o).toLowerCase(), [[i.intestazione, 2], [`${nomeOrdine(o)}   Numero: ${o.numero}`], [dataIt()], ["----- NON FISCALE -----"], ["CONTO DIVISO", 1], ...d.flatMap(({ r, qta }) => [[colonne(`${qta} ${r.nome}`, eur(qta * r.prezzo))], ...r.varianti.map(v => [v.p ? colonne("   " + v.t, eur(qta * v.p)) : "   " + v.t])]), ...(p.dettaglio && p.lordo > p.importo ? [[colonne("Sconto o parte già pagata", "-" + eur(p.lordo - p.importo))]] : []), SEP, [colonne("Totale dell'ordine", eur(k.totale))], [`QUOTA EUR ${eur(p.importo)}`, 2]])] };
      }
      const c = [[i.intestazione, 2], [`${nomeOrdine(o)}   Numero: ${o.numero}`], ...(o.nome ? [[o.nome]] : []), [dataIt()], ["----- NON FISCALE -----"], ...rs.flatMap(r => [[colonne(`${r.qta} ${r.nome}`, eur(r.qta * r.prezzo))], ...r.varianti.map(v => [v.p ? colonne("   " + v.t, eur(r.qta * v.p)) : "   " + v.t])]), SEP, ...(k.sconto ? [[colonne("Subtotale", eur(k.lordo))], ...k.sconti.map(s => [colonne(s.nome + (s.tipo === "%" ? ` ${eur(s.valore).replace(/,?0+$/, "")}%` : ""), "-" + eur(s.importo)), 1])] : []), [`TOTALE EUR ${eur(k.totale)}`, 2], ...(gia ? [[colonne("Già pagato", eur(gia)), 1], [colonne("RESTA DA PAGARE", eur(k.totale - gia)), 1]] : [])];
      if (o.tipo === "sala") run("UPDATE ordini SET stato='conto' WHERE id=?", id);
      return { stampe: [accoda(+i.reparto_conto, "Preconto " + nomeOrdine(o).toLowerCase(), c)] };
    },
    "ordine/incassa"({ ordine: id, pagamento, atteso }) {
      if (!["Contanti", "Carta"].includes(pagamento)) no("Pagamento non valido");
      const o = ordine(id), rs = righe(id), t = conto(id).totale; if (!rs.length) no("L'ordine è vuoto");
      const gia = pagato(id), resta = t - gia; if (atteso !== resta) no("Il totale è cambiato: ricontrolla");
      const s = inviaPrima(o);
      if (gia && resta) run("INSERT INTO pagamenti(ordine_id,importo,metodo,creato) VALUES(?,?,?,?)", id, resta, pagamento, adesso());
      chiudiOrdine(id, gia ? null : pagamento); return { stampe: s, chiuso: t };
    },
    // Una parte del conto. "resta" e' il residuo che l'operatore vedeva: un doppio tocco non incassa due quote.
    "ordine/paga"({ ordine: id, pagamento, righe: scelte, importo, resta }) {
      if (!["Contanti", "Carta"].includes(pagamento)) no("Pagamento non valido");
      const o = ordine(id), p = parte(o, scelte, importo); if (resta !== p.resta || importo !== p.importo) no("Il conto è cambiato: ricontrolla");
      const s = inviaPrima(o);
      run("INSERT INTO pagamenti(ordine_id,importo,metodo,righe,creato) VALUES(?,?,?,?,?)", id, p.importo, pagamento, JSON.stringify(p.righe), adesso());
      const finito = p.importo === p.resta; if (finito) chiudiOrdine(id);
      return { stampe: s, finito };
    },
    "pagamento/storna"({ id }) { const p = q1("SELECT * FROM pagamenti WHERE id=?", id) ?? no("Pagamento non trovato"); ordine(p.ordine_id); run("DELETE FROM pagamenti WHERE id=?", id); return {}; },
    "ordine/annulla"({ ordine: id }) {
      if (pagato(id)) no("Una parte del conto è già pagata: prima storna i pagamenti da Dividi");
      const o = ordine(id), rs = righe(id).filter(r => r.reparto_id && r.inviata);
      run("UPDATE ordini SET stato='annullato',totale=?,chiuso=? WHERE id=?", conto(id).totale, adesso(), id); fissaTavolo(id);
      sito.annullato(id); return { stampe: comande(o, rs, "ANNULLO") };
    },
    "ordine/pronto"({ ordine: id }) { const o = ordine(id); if (o.tipo !== "asporto") no("Solo per l'asporto"); if (daInviare(righe(id)).length) no("Ci sono piatti non ancora inviati ai reparti"); run("UPDATE ordini SET stato='pronto' WHERE id=?", id); return {}; },
    "ordine/sposta"({ ordine: id, tavolo }) { const o = ordine(id); if (o.tipo !== "sala") no("Solo per la sala"); run("UPDATE ordini SET tavolo_id=? WHERE id=?", libero(tavolo), id); separa(o.tavolo_id); return {}; },
    "tavolo/posizione"({ id, x, y, w, h }) {
      const t = tavolo(id); w ??= t.w; h ??= t.h;
      if (![x, y].every(v => Number.isFinite(v) && v >= 0 && v <= 100) || ![w, h].every(v => Number.isFinite(v) && v >= 2 && v <= 100)) no("Posizione non valida");
      run("UPDATE tavoli SET x=?,y=?,w=?,h=? WHERE id=?", x, y, w, h, id); return {};
    },
    // Nuovo tavolo, oppure numero e sala di uno esistente. Con "scambia" i due tavoli si scambiano il numero.
    "tavolo/salva"({ id, numero, sala, x, y, w, h, scambia }) {
      intero(numero, 1, 999, "Numero del tavolo"); sala = testo(sala, 20, "Sala"); sala = q1("SELECT sala FROM tavoli WHERE attivo=1 AND sala=? COLLATE NOCASE", sala)?.sala ?? sala;
      const altro = q1("SELECT * FROM tavoli WHERE numero=? AND id<>?", numero, id || 0), cambia = t => { libero(t.id); if (t.prima) no("Prima separa la tavolata"); };
      if (!id) { if (altro) no(`Il tavolo ${numero} esiste già`); const n = Number(run("INSERT INTO tavoli(numero,sala,x,y,w,h) VALUES(?,?,0,0,10,10)", numero, sala).lastInsertRowid); AZIONI["tavolo/posizione"]({ id: n, x, y, w, h }); return { tavolo: n }; }
      const t = tavolo(id); if (t.numero !== numero || t.sala !== sala) cambia(t);
      if (altro) { if (!scambia) no(`Il tavolo ${numero} esiste già`); cambia(altro); run("UPDATE tavoli SET numero=? WHERE id=?", -id, id); run("UPDATE tavoli SET numero=? WHERE id=?", t.numero, altro.id); }
      run("UPDATE tavoli SET numero=?,sala=? WHERE id=?", numero, sala, id); return {};
    },
    "tavolo/togli"({ id }) {
      libero(id); if (tavolo(id).prima) no("Prima separa la tavolata"); if (q1("SELECT COUNT(*) n FROM tavoli WHERE attivo=1").n < 2) no("Deve restare almeno un tavolo");
      run("UPDATE tavoli SET attivo=0,numero=? WHERE id=?", -id, id); return {}; // resta nel database per i conti passati, il numero torna libero
    },
    "tavolo/unisci"({ tavoli, rapporto }) {
      if (!Array.isArray(tavoli) || new Set(tavoli).size !== tavoli.length || tavoli.length < 2 || tavoli.length > 20) no("Scegli almeno due tavoli");
      const r = Number.isFinite(rapporto) && rapporto > 0.2 && rapporto < 6 ? rapporto : 1.8, aperto = id => q1(`${SEL} WHERE o.tavolo_id=? AND o.${APERTI}`, id), g = giornata();
      const scelti = tavoli.map(tavolo); if (scelti.some(t => t.unito_a)) no("Uno dei tavoli fa già parte di una tavolata"); if (new Set(scelti.map(t => t.sala)).size > 1) no("Si uniscono solo tavoli della stessa sala");
      const nomi = [...new Set(scelti.filter(t => t.pren_giorno === g && t.pren_nome).map(t => t.pren_nome))].join(", ").slice(0, 30), conti = scelti.map(t => aperto(t.id)).filter(Boolean).sort((a, b) => a.tavolo - b.tavolo);
      // Si riparte dai tavoli singoli: il numero piu' piccolo fra tutti diventa quello della tavolata, e il conto va su quel tavolo.
      const ids = scelti.flatMap(t => [t.id, ...qq("SELECT id FROM tavoli WHERE unito_a=?", t.id).map(f => f.id)]); scelti.forEach(t => separa(t.id));
      const tutti = ids.map(tavolo).sort((a, b) => a.numero - b.numero), [capo, ...altri] = tutti, lungo = t => Math.max(t.w * r, t.h);
      // Chi ha gia' in mano un foglio con un altro numero va avvisato.
      const avvisi = new Map(); for (const o of conti) if (+o.tavolo !== capo.numero) for (const rep of new Set(righe(o.id).filter(x => x.reparto_id && x.inviata).map(x => x.reparto_id))) avvisi.set(rep, [...(avvisi.get(rep) || []), o.tavolo]);
      for (const b of conti.slice(1)) fondi(aperto(conti[0].tavolo_id), b);
      if (conti.length) run("UPDATE ordini SET tavolo_id=?,nome=CASE WHEN nome='' THEN ? ELSE nome END WHERE id=?", capo.id, nomi, conti[0].id);
      // Sulla mappa resta un tavolo solo, lungo quanto tutti insieme.
      const tot = tutti.reduce((s, t) => s + lungo(t), 0), oriz = capo.w * r >= capo.h, w = oriz ? Math.min(tot / r, 60) : capo.w, h = oriz ? capo.h : Math.min(tot, 80), o = conti.length > 0;
      run("UPDATE tavoli SET prima=?,x=?,y=?,w=?,h=?,pren_nome=?,pren_giorno=? WHERE id=?", JSON.stringify({ x: capo.x, y: capo.y, w: capo.w, h: capo.h }), Math.max(0, Math.min(capo.x, 100 - w)), Math.max(0, Math.min(capo.y, 100 - h)), w, h, o ? "" : nomi, o || !nomi ? "" : g, capo.id);
      for (const t of altri) run("UPDATE tavoli SET unito_a=?,unito_giorno=?,pren_nome='',pren_giorno='' WHERE id=?", capo.id, g, t.id);
      const lista = tutti.map(t => t.numero).join("+");
      return { tavolo: capo.id, stampe: [...avvisi].map(([rep, nn]) => accoda(rep, "Tavoli uniti " + lista, [["TAVOLI UNITI", 2], ...nn.map(n => [`IL TAVOLO ${n} ORA E' IL TAVOLO ${capo.numero}`, 1]), SEP, ["Tavoli uniti: " + lista], ["I piatti gia' ordinati non cambiano."], [dataIt()]])) };
    },
    // Linee, divisori e zone: solo disegno. Le linee hanno h=0 se orizzontali, w=0 se verticali.
    "sala/elemento"({ id, sala, tipo, x, y, w, h, testo: nome = "" }) {
      if (!["linea", "tratteggio", "divisorio", "zona"].includes(tipo)) no("Tipo non valido"); nome = testo(nome, 30, "Nome", true);
      if (![x, y, w, h].every(v => Number.isFinite(v) && v >= 0 && v <= 100) || (tipo === "zona" ? w < 3 || h < 3 : (w === 0) === (h === 0) || w + h < 2)) no("Posizione non valida");
      if (id) { esiste("elementi", id, "Elemento"); run("UPDATE elementi SET tipo=?,x=?,y=?,w=?,h=?,testo=? WHERE id=?", tipo, x, y, w, h, nome, id); return {}; }
      if (q1("SELECT COUNT(*) n FROM elementi").n >= 300) no("Troppi elementi sulla mappa");
      return { elemento: Number(run("INSERT INTO elementi(sala,tipo,x,y,w,h,testo) VALUES(?,?,?,?,?,?,?)", testo(sala, 20, "Sala"), tipo, x, y, w, h, nome).lastInsertRowid) };
    },
    "sala/togliElemento"({ id }) { run("DELETE FROM elementi WHERE id=?", id); return {}; },
    "tavolo/separa"({ id }) { if (!tavolo(id).prima) no("Questo tavolo non è unito ad altri"); separa(id); return {}; },
    "piatto/categoria"({ id, categoria }) { esiste("piatti", id, "Piatto"); run("UPDATE piatti SET categoria_id=? WHERE id=?", esiste("categorie", categoria, "Categoria"), id); return {}; },
    "categoria/salva"({ id, nome, colore, reparto }) {
      nome = testo(nome, 20, "Nome"); if (!/^#[0-9a-f]{6}$/i.test(colore)) no("Colore non valido"); esiste("reparti", reparto, "Reparto");
      if (qq("SELECT id,nome FROM categorie").some(c => c.id !== id && c.nome.toLowerCase() === nome.toLowerCase())) no("Questa categoria esiste già");
      if (!id) { run("INSERT INTO categorie(nome,colore,reparto_id,ordine) VALUES(?,?,?,(SELECT COALESCE(MAX(ordine),0)+1 FROM categorie))", nome, colore, reparto); return {}; }
      const c = q1("SELECT * FROM categorie WHERE id=?", id) ?? no("Categoria non trovata");
      if (c.nome !== nome) { if (FISSE.has(c.nome)) no(`Il nome "${c.nome}" serve al programma e al sito: non si può cambiare`); run("UPDATE righe SET categoria=? WHERE categoria=?", nome, c.nome); }
      run("UPDATE categorie SET nome=?,colore=?,reparto_id=? WHERE id=?", nome, colore, reparto, id); return {};
    },
    "categoria/sposta"({ id, verso }) {
      const l = qq("SELECT id FROM categorie ORDER BY ordine,id").map(c => c.id), i = l.indexOf(id), j = i + (verso < 0 ? -1 : 1); if (i < 0) no("Categoria non trovata");
      if (j >= 0 && j < l.length) [l[i], l[j]] = [l[j], l[i]]; l.forEach((c, n) => run("UPDATE categorie SET ordine=? WHERE id=?", n, c)); return {};
    },
    "categoria/togli"({ id }) {
      const c = q1("SELECT * FROM categorie WHERE id=?", id) ?? no("Categoria non trovata"); if (FISSE.has(c.nome)) no("Questa categoria serve al programma e al sito: non si può togliere");
      if (q1("SELECT 1 FROM piatti WHERE categoria_id=? AND attivo=1", id)) no("Ci sono ancora piatti in questa categoria: prima spostali");
      run("UPDATE piatti SET categoria_id=(SELECT id FROM categorie WHERE id<>? ORDER BY ordine,id LIMIT 1) WHERE categoria_id=?", id, id); run("DELETE FROM categorie WHERE id=?", id); return {};
    },
    "piatto/salva"({ id, nome, prezzo, categoria, reparto }) {
      const a = [testo(nome, 40, "Nome"), intero(prezzo, 0, 100000, "Prezzo"), esiste("categorie", categoria, "Categoria"), reparto ? esiste("reparti", reparto, "Reparto") : null];
      id ? run("UPDATE piatti SET nome=?,prezzo=?,categoria_id=?,reparto_id=? WHERE id=?", ...a, id) : run("INSERT INTO piatti(nome,prezzo,categoria_id,reparto_id) VALUES(?,?,?,?)", ...a); return {};
    },
    "piatto/togli"({ id }) { run("UPDATE piatti SET attivo=0 WHERE id=?", id); return {}; },
    "variante/salva"({ id, nome, prezzo }) { const a = [testo(nome, 30, "Nome"), intero(prezzo, 0, 100000, "Prezzo")]; id ? run("UPDATE varianti SET nome=?,prezzo=? WHERE id=?", ...a, id) : run("INSERT INTO varianti(nome,prezzo) VALUES(?,?)", ...a); return {}; },
    "variante/togli"({ id }) { run("UPDATE varianti SET attivo=0 WHERE id=?", id); return {}; },
    "categoria/reparto"({ id, reparto }) { run("UPDATE categorie SET reparto_id=? WHERE id=?", esiste("reparti", reparto, "Reparto"), id); return {}; },
    "reparto/salva"({ id, nome, tipo, indirizzo, porta }) {
      nome = testo(nome, 20, "Nome reparto"); if (!["", "rete", "windows"].includes(tipo)) no("Collegamento non valido");
      indirizzo = testo(indirizzo, 120, "Indirizzo", !tipo);
      if (tipo === "rete" && !/^[a-z0-9.-]+$/i.test(indirizzo)) no("Indirizzo di rete non valido");
      if (q1("SELECT 1 FROM reparti WHERE nome=? COLLATE NOCASE AND id<>?", nome, id ?? 0)) no("Esiste già un reparto con questo nome");
      const a = [nome, tipo, indirizzo, intero(porta, 1, 65535, "Numero di porta")];
      id ? run("UPDATE reparti SET nome=?,tipo=?,indirizzo=?,porta=? WHERE id=?", ...a, id) : run("INSERT INTO reparti(nome,tipo,indirizzo,porta) VALUES(?,?,?,?)", ...a); return {};
    },
    "reparto/prova"({ id }) { const r = q1("SELECT * FROM reparti WHERE id=?", id) ?? no("Reparto non trovato"); return { stampe: [accoda(id, "Prova " + r.nome, [["PROVA STAMPA", 2], ["Reparto: " + r.nome, 1], [dataIt()], ["Accenti: crocchè, caffè, menù"], ["1234567890".repeat(5).slice(0, COL)]])] }; },
    "stampa/ripeti"({ id }) { const j = q1("SELECT * FROM stampe WHERE id=?", id) ?? no("Stampa non trovata"); const c = JSON.parse(j.contenuto).filter(r => r[0] !== "*** RISTAMPA ***"); if (j.stato !== "stampata") run("UPDATE stampe SET stato='archiviata' WHERE id=?", id); return { stampe: [accoda(j.reparto_id, j.titolo, [["*** RISTAMPA ***", 1], ...c])] }; },
    "stampa/archivia"({ id }) { run("UPDATE stampe SET stato='archiviata' WHERE id=? AND stato IN('errore','attesa')", id); return {}; },
    "storico/togli"() { run("DELETE FROM storico_righe"); run("DELETE FROM storico_conti"); return {}; },
    "cliente/salva"({ id, nome, tel, note }) { run("UPDATE clienti SET nome=?,tel=?,note=? WHERE id=?", testo(nome, 40, "Nome"), testo(tel, 20, "Telefono", true), testo(note, 200, "Note", true), id); return {}; },
    "cliente/elimina"({ id }) { if (q1(`SELECT 1 FROM ordini WHERE cliente_id=? AND ${APERTI}`, id)) no("Il cliente ha un ordine aperto"); run("DELETE FROM clienti WHERE id=?", id); return {}; },
    "impostazioni/salva"(b) {
      const v = { intestazione: testo(b.intestazione, 24, "Intestazione"), coperto: intero(b.coperto, 0, 10000, "Coperto"), asporto_da: orario(b.asporto_da), asporto_a: orario(b.asporto_a), asporto_passo: intero(b.asporto_passo, 5, 60, "Intervallo"), reparto_conto: esiste("reparti", b.reparto_conto, "Reparto"), anteprima: ["tutto", "comande", "preconto", "no"].includes(b.anteprima ?? "tutto") ? b.anteprima ?? "tutto" : no("Anteprima non valida") };
      if (v.asporto_da >= v.asporto_a) no("L'orario di fine deve essere dopo l'inizio");
      for (const [k, x] of Object.entries(v)) run("UPDATE impostazioni SET valore=? WHERE chiave=?", String(x), k); return {};
    }
  };
  const problemi = () => qq("SELECT s.id,s.titolo,s.stato,s.errore,r.nome reparto FROM stampe s JOIN reparti r ON r.id=s.reparto_id WHERE s.stato='errore' OR (s.stato='attesa' AND s.errore<>'') ORDER BY s.id");
  const stato = () => (scadute(), {
    giorno: giornata(), impostazioni: imp(), cartella: dir, reparti: qq("SELECT * FROM reparti ORDER BY id"), categorie: qq("SELECT * FROM categorie ORDER BY ordine,id").map(c => ({ ...c, fissa: FISSE.has(c.nome) })),
    elementi: qq("SELECT * FROM elementi ORDER BY tipo<>'zona',id"),
    piatti: qq("SELECT * FROM piatti WHERE attivo=1 ORDER BY id"), varianti: qq("SELECT * FROM varianti WHERE attivo=1 ORDER BY id"), tavoli: qq(`SELECT id,numero,${ETI} etichetta,prima<>'' uniti,sala,x,y,w,h,CASE WHEN pren_giorno=? THEN pren_nome ELSE '' END prenotato FROM tavoli t WHERE attivo=1 AND unito_a IS NULL ORDER BY prima='',numero`, giornata()),
    ordini: qq(`${SEL} WHERE o.${APERTI} ORDER BY o.id`).map(o => { const rs = righe(o.id), ps = pagamenti(o.id), gia = pagato(o.id), k = conto(o.id); return { ...o, sconti: k.sconti, sconto: k.sconto, lordo: k.lordo, righe: rs.map(r => ({ ...r, tot: totRiga(r), pagate: pagate(ps, r.id) })), totale: k.totale, pagamenti: ps, pagato: gia, resta: k.totale - gia, daInviare: daInviare(rs).length }; }), problemi: problemi(), sito: sito.stato()
  });
  // Fino all'ultimo giorno importato valgono i conti di QuickConto, dal giorno dopo gli ordini di questo programma: mai entrambi.
  const storicoFino = () => q1("SELECT MAX(giorno) g FROM storico_conti").g || "";
  const storico = () => ({ fino: storicoFino(), anni: qq("SELECT substr(giorno,1,4) k,COUNT(*) n,SUM(totale) tot,SUM(coperti) cop FROM storico_conti GROUP BY 1 ORDER BY 1") });
  function importa(buf) {
    const { conti, clienti } = leggiBackup(buf);
    backup(db, dir);
    let nuovi = 0;
    tx(db, () => {
      run("DELETE FROM storico_righe"); run("DELETE FROM storico_conti");
      const c = db.prepare("INSERT INTO storico_conti(giorno,ora,tipo,coperti,totale,sconto) VALUES(?,?,?,?,?,?)"), r = db.prepare("INSERT INTO storico_righe VALUES(?,?,?,?,?,?)");
      for (const x of conti) { const id = c.run(x.giorno, x.ora, x.tipo, x.coperti, x.totale, x.sconto).lastInsertRowid; for (const y of x.righe) r.run(id, y.piatto, y.nome, y.categoria, y.qta, y.tot); }
      // I clienti si aggiungono soltanto: chi c'e' gia' (stesso nome e telefono) non viene toccato.
      const k = x => chiave(x.nome) + "|" + x.tel.replace(/\D/g, "").replace(/^(00)?39(?=\d{9,10}$)/, ""), gia = new Set(qq("SELECT nome,tel FROM clienti").map(k));
      for (const x of clienti) if (!gia.has(k(x))) { gia.add(k(x)); run("INSERT INTO clienti(nome,tel,note) VALUES(?,?,?)", x.nome, x.tel, x.note); nuovi++; }
    });
    return { ...storico(), clienti: { letti: clienti.length, nuovi } };
  }
  function statistiche(da, a, perData) {
    if (![da, a].every(d => /^\d{4}-\d\d-\d\d$/.test(d))) no("Date non valide");
    const fino = storicoFino(), W = "o.stato='chiuso' AND o.giorno>? AND o.giorno BETWEEN ? AND ?", WS = "giorno BETWEEN ? AND ?";
    const T = "COUNT(*) n,COALESCE(SUM(totale),0) tot,COALESCE(SUM(coperti),0) cop";
    const unisci = (...liste) => { const m = new Map(); for (const r of liste.flat()) { const x = m.get(r.k); if (x) { x.n += r.n; x.tot += r.tot; x.cop += r.cop; } else m.set(r.k, { ...r }); } return [...m.values()].sort((x, y) => String(x.k) < String(y.k) ? -1 : 1); };
    const g = (k, ks = k) => unisci(qq(`SELECT ${k} k,${T} FROM ordini o WHERE ${W} GROUP BY 1`, fino, da, a), qq(`SELECT ${ks} k,${T} FROM storico_conti o WHERE ${WS} GROUP BY 1`, da, a));
    const lungo = (new Date(a) - new Date(da)) / 864e5 > 62, piatti = new Map(), varianti = new Map(), categorie = new Map(), date = new Map();
    const perCat = (k, n, tot) => { k ||= "Senza categoria"; const x = categorie.get(k) || { k, n: 0, tot: 0 }; x.n += n; x.tot += tot; categorie.set(k, x); };
    const inData = (g, nome, cat, n, tot) => { const k = g + "|" + chiave(nome) + "|" + cat, x = date.get(k) || { g, k: nome, cat, n: 0, tot: 0 }; x.n += n; x.tot += tot; date.set(k, x); };
    const taglio = lungo ? 7 : 10;
    const menu = new Map(qq("SELECT p.nome,c.nome cat FROM piatti p JOIN categorie c ON c.id=p.categoria_id WHERE p.attivo=1").map(p => [chiave(p.nome), p]));
    const piu = (m, nome, cat, n, tot) => { const k = chiave(nome), x = m.get(k); if (x) { x.n += n; x.tot += tot; } else m.set(k, { k: nome, cat, n, tot }); };
    for (const r of qq(`SELECT r.*,substr(o.giorno,1,${taglio}) g FROM righe r JOIN ordini o ON o.id=r.ordine_id WHERE ${W} AND r.annullata=0 AND r.reparto_id IS NOT NULL`, fino, da, a)) {
      r.varianti = JSON.parse(r.varianti); piu(piatti, r.nome, r.categoria, r.qta, totRiga(r)); perCat(r.categoria, r.qta, totRiga(r)); if (perData) inData(r.g, r.nome, r.categoria, r.qta, totRiga(r));
      for (const v of r.varianti) if (!v.t.startsWith("* ")) piu(varianti, v.t, null, r.qta, r.qta * v.p);
    }
    for (const r of qq(`SELECT r.piatto,r.nome,r.categoria,SUM(r.qta) n,SUM(r.tot) tot FROM storico_righe r JOIN storico_conti o ON o.id=r.conto_id WHERE ${WS} GROUP BY 1,2,3 ORDER BY n DESC`, da, a)) {
      const p = r.piatto && menu.get(chiave(r.nome)); piu(r.piatto ? piatti : varianti, p ? p.nome : r.nome, p ? p.cat : r.categoria, Math.round(r.n * 10) / 10, r.tot); if (r.piatto) perCat(p ? p.cat : r.categoria, r.n, r.tot);
    }
    if (perData) for (const r of qq(`SELECT substr(o.giorno,1,${taglio}) g,r.nome,r.categoria,SUM(r.qta) n,SUM(r.tot) tot FROM storico_righe r JOIN storico_conti o ON o.id=r.conto_id WHERE ${WS} AND r.piatto=1 GROUP BY 1,2,3`, da, a)) { const p = menu.get(chiave(r.nome)); inData(r.g, p ? p.nome : r.nome, p ? p.cat : r.categoria, r.n, r.tot); }
    const pulite = m => [...m.values()].map(x => ({ ...x, n: Math.round(x.n * 10) / 10 }));
    // I conti divisi contano per quanto pagato con ogni metodo.
    const incassi = unisci(qq(`SELECT pagamento k,${T} FROM ordini o WHERE ${W} AND NOT EXISTS(SELECT 1 FROM pagamenti p WHERE p.ordine_id=o.id) GROUP BY 1`, fino, da, a),
      qq(`SELECT p.metodo k,COUNT(DISTINCT o.id) n,SUM(p.importo) tot,0 cop FROM pagamenti p JOIN ordini o ON o.id=p.ordine_id WHERE ${W} GROUP BY 1`, fino, da, a), qq(`SELECT '' k,${T} FROM storico_conti WHERE ${WS} GROUP BY 1`, da, a));
    const ord = m => [...m.values()].sort((x, y) => y.n - x.n || y.tot - x.tot), canali = g("o.tipo"), tutto = unisci(canali.map(c => ({ ...c, k: "" })))[0] || { n: 0, tot: 0, cop: 0 };
    return {
      fino, totale: { ...tutto, sala: canali.find(c => c.k === "sala")?.tot || 0 }, sconti: q1(`SELECT COALESCE(SUM(sconto),0) s FROM storico_conti WHERE ${WS}`, da, a).s + q1(`SELECT COALESCE(SUM(sconto),0) s FROM ordini o WHERE ${W}`, fino, da, a).s,
      annullati: q1("SELECT COUNT(*) n FROM ordini WHERE stato='annullato' AND giorno>? AND giorno BETWEEN ? AND ?", fino, da, a),
      canali, pagamenti: incassi, perMese: lungo, anni: da.slice(0, 4) === a.slice(0, 4) ? [] : g("substr(o.giorno,1,4)"), giorni: g(lungo ? "substr(o.giorno,1,7)" : "o.giorno"),
      ore: g("substr(COALESCE(o.ora,substr(o.creato,12,5)),1,2)", "COALESCE(substr(o.ora,1,2),'')"), piatti: ord(piatti), varianti: ord(varianti),
      categorie: pulite(categorie).sort((x, y) => y.tot - x.tot), date: perData ? pulite(date).sort((x, y) => x.g < y.g ? 1 : x.g > y.g ? -1 : y.n - x.n || y.tot - x.tot) : undefined
    };
  }
  const LETTURE = {
    avvisi: () => ({ problemi: problemi(), sito: sito.avvisi() }), giornata: p => vediGiornata(p.get("giorno")), sito: () => sito.dettagli(), "sito/piatti": () => sito.proposta(),
    "stampanti-windows": () => elencoWindows(), storico: () => storico(), stato: () => stato(), problemi: () => problemi(), statistiche: p => statistiche(p.get("da"), p.get("a"), p.get("date") === "1"),
    stampe: () => qq("SELECT s.*,r.nome reparto FROM stampe s JOIN reparti r ON r.id=s.reparto_id ORDER BY s.id DESC LIMIT 60").map(s => ({ ...s, contenuto: JSON.parse(s.contenuto) })),
    clienti: p => { const c = `%${(p.get("cerca") || "").replace(/[%_\\]/g, "\\$&")}%`; return qq("SELECT c.*,COUNT(o.id) n,COALESCE(SUM(o.totale),0) tot,MAX(o.giorno) ultimo FROM clienti c LEFT JOIN ordini o ON o.cliente_id=c.id AND o.stato='chiuso' WHERE c.nome LIKE ? ESCAPE '\\' OR c.tel LIKE ? ESCAPE '\\' GROUP BY c.id ORDER BY c.nome COLLATE NOCASE LIMIT 300", c, c); }
  };
  const FILE = { "/": ["index.html", "text/html"], "/app.js": ["app.js", "text/javascript"], "/style.css": ["style.css", "text/css"] };
  const server = http.createServer(async (req, res) => {
    const manda = (c, o) => { res.writeHead(c, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }); res.end(JSON.stringify(o)); };
    try {
      // Solo dal PC principale: rifiuta richieste arrivate con altri nomi o da altri siti.
      if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host || "")) return manda(403, { errore: "Accesso consentito solo dal PC principale" });
      const u = new URL(req.url, "http://localhost"), k = u.pathname.slice(5);
      if (req.method === "GET" && Object.hasOwn(FILE, u.pathname)) {
        const [f, t] = FILE[u.pathname];
        res.writeHead(200, { "content-type": t + "; charset=utf-8", "cache-control": "no-cache", "content-security-policy": "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src data:; frame-ancestors 'none'" });
        return res.end(fs.readFileSync(path.join(__dirname, "public", f)));
      }
      if (!u.pathname.startsWith("/api/")) return manda(404, { errore: "Pagina non trovata" });
      if (req.method === "GET" && Object.hasOwn(LETTURE, k)) return manda(200, await LETTURE[k](u.searchParams));
      if (req.method !== "POST") return manda(404, { errore: "Richiesta non trovata" });
      if (k === "importa") {
        if (req.headers["content-type"] !== "application/zip") return manda(415, { errore: "Formato non valido" });
        const pezzi = []; let n = 0; for await (const c of req) { n += c.length; if (n > 60e6) return manda(413, { errore: "File troppo grande" }); pezzi.push(c); }
        return manda(200, importa(Buffer.concat(pezzi)));
      }
      if (!/^application\/json/.test(req.headers["content-type"] || "")) return manda(415, { errore: "Formato non valido" });
      let b = ""; req.setEncoding("utf8"); for await (const c of req) { b += c; if (b.length > 1e5) return manda(413, { errore: "Richiesta troppo grande" }); }
      const dati = JSON.parse(b || "{}");
      if (k === "backup") return manda(200, { file: backup(db, dir), stato: stato() });
      const s = /^sito\/(configura|collega|scollega|aggiorna|accetta|rifiuta)$/.exec(k);
      if (s) { const r = await sito[s[1]](dati); return manda(200, { ...r, stato: stato() }); }
      if (!Object.hasOwn(AZIONI, k)) return manda(404, { errore: "Azione non trovata" });
      // Anteprima: si esegue tutto per ottenere i fogli esatti, poi si annulla ogni modifica.
      if (dati.anteprima && ["ordine/invia", "ordine/preconto", "ordine/reinvia"].includes(k)) {
        const BASTA = {}; let fogli;
        try { tx(db, () => { fogli = AZIONI[k](dati).stampe; throw BASTA; }); } catch (e) { if (e !== BASTA) throw e; }
        return manda(200, { anteprima: fogli, stato: stato() });
      }
      const r = tx(db, () => AZIONI[k](dati));
      if (r.stampe?.length) stampante.avvia();
      manda(200, { ...r, stato: stato() });
    } catch (e) {
      if (e instanceof Errore || e instanceof leggiBackup.FormatoErrato) return manda(400, { errore: e.message });
      console.error(e); manda(500, { errore: "Errore interno, operazione non salvata" });
    }
  });
  stampante.avvia();
  return { server, db, dir, chiudi() { sito.chiudi(); stampante.chiudi(); server.closeAllConnections(); server.close(); db.close(); } };
}
module.exports = { crea };

if (require.main === module) {
  const porta = +process.env.PORTA || 8080, url = "http://localhost:" + porta;
  const dir = process.env.DATI || (process.platform === "win32" ? path.join(process.env.LOCALAPPDATA || os.homedir(), "GestionaleRistorante") : path.join(__dirname, "dati"));
  const browser = () => { if (process.platform === "win32" && !process.env.SENZA_BROWSER) exec(`start "" msedge --app=${url} || start "" ${url}`); };
  const app = crea(dir);
  app.server.on("error", e => {
    if (e.code === "EADDRINUSE") { console.log("Il gestionale è già aperto."); browser(); setTimeout(() => process.exit(0), 2000); }
    else { console.error(e.message); process.exit(1); }
  });
  app.server.listen(porta, "127.0.0.1", () => {
    try { backup(app.db, dir); } catch (e) { console.error("BACKUP NON RIUSCITO:", e.message); }
    console.log(`Gestionale attivo su ${url}\nDati in: ${dir}\nNon chiudere questa finestra durante il servizio.`); browser();
  });
}
