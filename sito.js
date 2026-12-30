"use strict";
// Collegamento con il sito: il PC chiede ogni 30 secondi menu e ordini da asporto a gestionale.php. Il sito non puo' chiamare il PC.
const { chiave: norma } = require("./importa");
const URL_SITO = "https://www.ilboccondivino.it/gestionale.php";
const VUOTE = new Set("DI A DA IN CON SU PER E IL LA LO I GLI LE DEL DELLA AL ALLA".split(" "));
const pulito = (s, max) => String(s ?? "").replace(/[\x00-\x1f\x7f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
const parole = s => new Set(norma(s.replace(/[“”"«»()]|,(?!\d)/g, " ")).split(" ").filter(p => p && !VUOTE.has(p)));
// "Regina classica" e "Regina a ruota di carro" sul sito sono due piatti, qui uno solo con la variante.
function spezza(nome) { const n = pulito(nome.replace(/[“”"«»]/g, " "), 200), ruota = /\sa ruota di carro$/i.test(n); return { base: n.replace(/\s+(a ruota di carro|classica)$/i, ""), ruota }; }
function categoria(p) {
  const s = p.sezione.toLowerCase();
  if (p.categoria === "pizza") return s === "per iniziare" ? "Antipasti" : "Pizze";
  if (p.categoria === "cucina") return s.startsWith("antipast") ? "Antipasti" : s.startsWith("second") ? "Secondi" : "Primi";
  return { brace: "Brace", panini: "Panini", dessert: "Dolci", bevande: "Bevande" }[p.categoria] || "Primi";
}
// Abbina i piatti del sito a quelli del programma: tutte le parole del nome breve devono stare nel nome del sito.
function abbina(menu, piatti) {
  const coppie = [];
  for (const m of menu) {
    const { base, ruota } = spezza(m.nome); if (ruota) continue;
    const nome = parole(base), tutte = new Set([...nome, ...parole(m.sezione)]), cat = categoria(m);
    for (const p of piatti) {
      const w = parole(p.nome); if (!w.size || ![...w].every(x => tutte.has(x))) continue;
      const stessa = p.categoria === cat; if (!stessa && (p.prezzo !== m.prezzo || (cat === "Bevande") !== (p.categoria === "Bevande"))) continue;
      const comuni = [...w].filter(x => nome.has(x)).length;
      coppie.push({ k: m.chiave, id: p.id, v: (norma(p.nome) === norma(base) ? 10 : 0) + (m.online ? 2 : 0) + (stessa ? 1 : 0) + comuni / new Set([...nome, ...w]).size });
    }
  }
  const r = new Map(), usati = new Set();
  for (const c of coppie.sort((a, b) => b.v - a.v)) if (!r.has(c.k) && !usati.has(c.id)) { r.set(c.k, c.id); usati.add(c.id); }
  return r;
}

module.exports = function sito({ db, q1, qq, run, tx, no, orario, creaOrdine, giornata, adesso, ogni = 30000 }) {
  let menu = null, errore = "", ultimo = 0, versione = 1, chiuso = false, coda = Promise.resolve();
  const APERTO = Date.now(), leggi = k => q1("SELECT valore FROM impostazioni WHERE chiave=?", k)?.valore || "";
  const scrivi = (k, v) => run("INSERT INTO impostazioni VALUES(?,?) ON CONFLICT(chiave) DO UPDATE SET valore=excluded.valore", k, String(v));
  const log = t => run("INSERT INTO sito_log(quando,testo) VALUES(?,?)", adesso(), t);
  const eur = c => (c / 100).toFixed(2).replace(".", ",");
  const inFila = f => { const p = coda.then(() => chiuso ? undefined : f()); coda = p.catch(() => {}); return p; };
  run("DELETE FROM sito_richieste WHERE giorno<?", new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10)); // dati personali: non servono oltre un mese
  run("DELETE FROM sito_log WHERE id<=(SELECT MAX(id)-200 FROM sito_log)");

  async function chiama(corpo, url = leggi("sito_url"), chiave = leggi("sito_chiave")) {
    let r;
    try { r = await fetch(url, { method: corpo ? "POST" : "GET", headers: { "x-gestionale-chiave": chiave, ...(corpo ? { "content-type": "application/json" } : {}) }, body: corpo ? JSON.stringify(corpo) : undefined, redirect: "manual", signal: AbortSignal.timeout(10000) }); }
    catch { throw Object.assign(Error("Il sito non risponde: controlla internet"), { rete: true }); }
    const d = await r.json().catch(() => null);
    if (r.status === 403) throw Error(d?.errore === "chiave" ? "Il sito non accetta la chiave: creane una nuova in admin" : "Il sito ha bloccato il collegamento (403)");
    if (r.status === 404 && !d) throw Error("Sul sito manca il file gestionale.php");
    if (r.status >= 300 && r.status < 400) throw Error("L'indirizzo del sito rimanda altrove: usa quello con www");
    if (corpo && [200, 404, 409].includes(r.status) && d) return { http: r.status };
    if (!r.ok || !Array.isArray(d?.menu) || !Array.isArray(d.ordini)) throw Object.assign(Error(`Risposta del sito non valida (${r.status})`), { rete: r.status >= 500 });
    return d;
  }
  function pulisci(d) {
    const m = new Map();
    for (const p of d.menu) {
      const x = { categoria: pulito(p.categoria, 30), sezione: pulito(p.sezione, 60), nome: pulito(p.nome, 120), prezzo: p.prezzo, online: p.online === true }; x.chiave = x.categoria + "|" + x.nome;
      if (x.nome && Number.isInteger(x.prezzo) && x.prezzo >= 0 && x.prezzo <= 100000 && !(m.has(x.chiave) && !x.online)) m.set(x.chiave, x);
    }
    return [...m.values()];
  }
  // Sul sito il prezzo dei menu fissi comprende il coperto, qui no.
  const incluso = categoria => categoria === "MENU" ? +leggi("coperto") || 0 : 0;
  const prezzoQui = (m, id) => Math.max(0, m.prezzo - incluso(q1("SELECT c.nome n FROM piatti p JOIN categorie c ON c.id=p.categoria_id WHERE p.id=?", id)?.n));
  const attivi = () => qq("SELECT p.*,c.nome categoria FROM piatti p JOIN categorie c ON c.id=p.categoria_id WHERE p.attivo=1 ORDER BY p.id").map(p => ({ ...p, prezzo: p.prezzo + incluso(p.categoria) }));
  const collegato = () => leggi("sito_collegato") === "1";
  const registra = (m, piatto, ruota) => run("INSERT INTO sito_piatti(chiave,nome,categoria,sezione,prezzo,online,piatto_id,ruota) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(chiave) DO UPDATE SET prezzo=excluded.prezzo,online=excluded.online,sezione=excluded.sezione,piatto_id=excluded.piatto_id,ruota=excluded.ruota", m.chiave, m.nome, m.categoria, m.sezione, m.prezzo, +m.online, piatto, +ruota);
  function crea(m) {
    const cat = q1("SELECT id FROM categorie WHERE nome=?", categoria(m)) ?? q1("SELECT id FROM categorie ORDER BY ordine LIMIT 1");
    let n = spezza(m.nome).base; if (n.length > 40) n = n.slice(0, 41).replace(/\s+\S*$/, "").slice(0, 40);
    return Number(run("INSERT INTO piatti(nome,prezzo,categoria_id) VALUES(?,?,?)", n, m.prezzo, cat.id).lastInsertRowid);
  }
  const rigaRuota = m => { const b = norma(spezza(m.nome).base); return qq("SELECT * FROM sito_piatti WHERE categoria=? AND ruota=0 AND piatto_id IS NOT NULL", m.categoria).find(x => norma(spezza(x.nome).base) === b)?.piatto_id; };
  const nome = id => q1("SELECT nome FROM piatti WHERE id=?", id)?.nome || "?";

  function aggiornaMenu() {
    const noti = new Map(qq("SELECT * FROM sito_piatti").map(r => [r.chiave, r])), visti = new Set(menu.map(m => m.chiave));
    let n = 0; const fatto = t => { log(t); n++; };
    const spegni = r => { if (r.piatto_id && !r.ruota && run("UPDATE piatti SET attivo=0 WHERE id=? AND attivo=1", r.piatto_id).changes) fatto(`${nome(r.piatto_id)}: tolto dal menu`); };
    for (const m of [...menu].sort((a, b) => spezza(a.nome).ruota - spezza(b.nome).ruota)) {
      const r = noti.get(m.chiave);
      if (!r) {
        if (!m.online) continue;
        const { base, ruota } = spezza(m.nome), daRuota = ruota && rigaRuota(m);
        if (daRuota) { registra(m, daRuota, true); continue; }
        const uguale = attivi().find(p => norma(p.nome) === norma(base) && !q1("SELECT 1 FROM sito_piatti WHERE piatto_id=? AND ruota=0", p.id));
        const id = uguale?.id ?? crea(m); if (uguale) run("UPDATE piatti SET prezzo=? WHERE id=?", prezzoQui(m, id), id);
        registra(m, id, false); fatto(`${nome(id)}: ${uguale ? "collegato" : "aggiunto"}, ${eur(m.prezzo)}`); continue;
      }
      if (r.prezzo === m.prezzo && r.online === +m.online) continue;
      if (r.piatto_id && !r.ruota) {
        if (r.prezzo !== m.prezzo && run("UPDATE piatti SET prezzo=? WHERE id=?", prezzoQui(m, r.piatto_id), r.piatto_id).changes) fatto(`${nome(r.piatto_id)}: prezzo da ${eur(r.prezzo)} a ${eur(m.prezzo)}`);
        if (r.online && !m.online) spegni(r);
        if (!r.online && m.online && run("UPDATE piatti SET attivo=1 WHERE id=? AND attivo=0", r.piatto_id).changes) fatto(`${nome(r.piatto_id)}: rimesso nel menu`);
      }
      run("UPDATE sito_piatti SET prezzo=?,online=? WHERE chiave=?", m.prezzo, +m.online, m.chiave);
    }
    for (const r of noti.values()) if (!visti.has(r.chiave) && r.online) { spegni(r); run("UPDATE sito_piatti SET online=0 WHERE chiave=?", r.chiave); }
    return n;
  }

  // Righe dell'ordine del sito tradotte nei piatti del programma. Il prezzo e' quello del menu, non quello scritto dal browser del cliente.
  function righe(d) {
    const agg = new Map(JSON.parse(leggi("sito_aggiunte") || "[]").map(a => [a.nome, a.prezzo])), ruota = q1("SELECT * FROM varianti WHERE evidenza=1 ORDER BY attivo DESC,id LIMIT 1");
    return d.righe.map(x => {
      const r = qq("SELECT * FROM sito_piatti WHERE nome=? ORDER BY (categoria='pizza')=? DESC,online DESC", x.nome, +x.pizza)[0], varianti = [], avvisi = [];
      for (const a of x.aggiunte) { if (!agg.has(a)) avvisi.push(`prezzo di "${a}" sconosciuto`); varianti.push({ t: "+ " + a, p: agg.get(a) ?? 0 }); }
      const p = r?.piatto_id && q1("SELECT p.*,c.nome categoria,COALESCE(p.reparto_id,c.reparto_id) rep FROM piatti p JOIN categorie c ON c.id=p.categoria_id WHERE p.id=?", r.piatto_id);
      let prezzo = r ? r.prezzo : Math.min(100000, Math.max(0, x.unitario - varianti.reduce((s, v) => s + v.p, 0)));
      if (p && r.ruota && ruota) { const v = Math.min(ruota.prezzo, prezzo); prezzo -= v; varianti.unshift({ t: ruota.nome.toUpperCase(), p: v }); }
      if (x.nota) varianti.push({ t: "* " + x.nota, p: 0 });
      if (p) return { piatto_id: p.id, nome: p.nome, categoria: p.categoria, reparto_id: p.rep, prezzo, qta: x.qta, varianti, avvisi };
      const cat = x.pizza ? "Pizze" : r ? categoria(r) : "Primi", c = q1("SELECT * FROM categorie WHERE nome=?", cat) ?? q1("SELECT * FROM categorie ORDER BY ordine LIMIT 1");
      avvisi.push(`piatto non collegato, esce in ${q1("SELECT nome FROM reparti WHERE id=?", c.reparto_id).nome}`);
      return { piatto_id: null, nome: x.nome, categoria: c.nome, reparto_id: c.reparto_id, prezzo, qta: x.qta, varianti, avvisi };
    });
  }
  function ordineValido(o) {
    const int = (v, a, b) => Math.min(b, Math.max(a, Math.round(Number(v)) || a));
    if (!/^[0-9a-f-]{8,24}$/.test(o?.id) || !/^\d{4}-\d\d-\d\d$/.test(o.giorno) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(o.ora) || !["nuova", "confermata", "annullata", "noshow"].includes(o.stato) || !Array.isArray(o.righe)) return null;
    const rr = o.righe.slice(0, 60).map(r => { const qta = int(r?.q, 1, 99); return { nome: pulito(r?.n, 120), qta, pizza: !!r?.pizza, aggiunte: (Array.isArray(r?.ag) ? r.ag : []).slice(0, 25).map(a => pulito(a, 60)).filter(Boolean), nota: pulito(r?.nt, 200), unitario: int(Number(r?.p) * 100 / qta, 0, 100000) }; }).filter(r => r.nome);
    return rr.length ? { id: o.id, giorno: o.giorno, ora: o.ora, stato: o.stato, dati: { creata: String(o.creata), nome: pulito(o.nome, 40) || "Senza nome", tel: pulito(o.tel, 20), note: pulito(o.note, 500), en: o.lingua === "en", prova: !!o.prova, totale: int(Number(o.totale) * 100, 0, 1e7), righe: rr } } : null;
  }
  const richiesta = id => { const r = q1("SELECT * FROM sito_richieste WHERE id=?", id); return r && { ...r, dati: JSON.parse(r.dati) }; };
  function prendi(r) { // la richiesta confermata diventa un ordine d'asporto, ancora da inviare ai reparti
    const id = creaOrdine({ tipo: "asporto", ora: r.ora, nome: r.dati.nome, tel: r.dati.tel, note: r.dati.note });
    righe(r.dati).forEach((x, i) => run("INSERT INTO righe(ordine_id,piatto_id,nome,categoria,reparto_id,prezzo,qta,uscita,varianti,pos) VALUES(?,?,?,?,?,?,?,1,?,?)", id, x.piatto_id, x.nome, x.categoria, x.reparto_id, x.prezzo, x.qta, JSON.stringify(x.varianti), i + 1));
    run("UPDATE sito_richieste SET ordine_id=? WHERE id=?", id, r.id); return id;
  }
  function aggiornaOrdini(lista) {
    let n = 0; const arrivati = new Set();
    for (const g of lista) {
      const o = ordineValido(g); if (!o) continue; arrivati.add(o.id);
      const r = richiesta(o.id), dati = JSON.stringify(o.dati);
      if (!r) { run("INSERT INTO sito_richieste(id,giorno,ora,stato,dati) VALUES(?,?,?,?,?)", o.id, o.giorno, o.ora, o.stato, dati); n++; }
      else if (!r.invio && (r.stato !== o.stato || r.ora !== o.ora || JSON.stringify(r.dati) !== dati)) {
        run("UPDATE sito_richieste SET giorno=?,ora=?,stato=?,dati=? WHERE id=?", o.giorno, o.ora, o.stato, dati, o.id); n++;
        if (r.ordine_id && r.stato === "confermata" && o.stato !== "confermata" && q1("SELECT 1 FROM ordini WHERE id=? AND stato NOT IN('chiuso','annullato')", r.ordine_id)) log(`ATTENZIONE: l'ordine di ${o.dati.nome} delle ${o.ora} è stato annullato sul sito ma qui è ancora aperto`);
      }
    }
    for (const r of qq("SELECT id FROM sito_richieste WHERE ordine_id IS NULL AND invio='' AND giorno>=?", giornata())) if (!arrivati.has(r.id)) { run("DELETE FROM sito_richieste WHERE id=?", r.id); n++; }
    return n + delGiorno();
  }
  const delGiorno = () => { const l = qq("SELECT id FROM sito_richieste WHERE stato='confermata' AND ordine_id IS NULL AND giorno=?", giornata()); l.forEach(r => prendi(richiesta(r.id))); return l.length; };
  const corpo = r => ({ id: r.id, giorno: r.giorno, stato: r.stato, ora: r.ora, creata: r.dati.creata });

  async function giro() {
    if (!leggi("sito_chiave")) return;
    try {
      for (const { id } of qq("SELECT id FROM sito_richieste WHERE invio<>''")) {
        const r = richiesta(id), x = await chiama(corpo(r)); if (chiuso) return;
        run("UPDATE sito_richieste SET invio='' WHERE id=?", id);
        if (x.http === 409) log(`L'ordine di ${r.dati.nome} delle ${r.ora} è cambiato sul sito dopo la conferma: controlla in admin`);
      }
      const d = await chiama(); if (chiuso) return;
      menu = pulisci(d);
      if (collegato()) {
        let avviso = "";
        const n = tx(db, () => { scrivi("sito_aggiunte", JSON.stringify((d.aggiunte || []).map(a => ({ nome: pulito(a.nome, 60), prezzo: Math.max(0, Math.round(a.prezzo) || 0) })))); let m = 0; if (menuSano()) m = aggiornaMenu(); else avviso = "Il menu ricevuto dal sito è incompleto: piatti non aggiornati"; return m + aggiornaOrdini(d.ordini); });
        if (n) versione++;
        if (errore !== avviso) versione++;
        errore = avviso;
      } else errore = "";
      ultimo = Date.now();
    } catch (e) {
      if (chiuso) return;
      if (errore !== e.message) versione++; errore = e.message;
      if (!e.rete && !/sito/i.test(e.message)) console.error(e);
      if (collegato() && tx(db, delGiorno)) versione++; // gli ordini gia' confermati per oggi entrano anche senza internet
    }
  }
  // Un menu vuoto o dimezzato e' piu' probabilmente un guasto del sito che una scelta: non si tocca nulla.
  const menuSano = () => { const noti = qq("SELECT chiave FROM sito_piatti"), v = new Set(menu.map(m => m.chiave)); return menu.length > 0 && !(noti.length > 10 && noti.filter(r => v.has(r.chiave)).length < noti.length / 2); };
  const timer = setInterval(() => inFila(giro), ogni); inFila(giro);

  const vista = r => { const l = righe(r.dati), t = l.reduce((s, x) => s + x.qta * (x.prezzo + x.varianti.reduce((a, v) => a + v.p, 0)), 0); return { id: r.id, giorno: r.giorno, ora: r.ora, ...r.dati, righe: l, calcolato: t }; };
  const elenco = st => qq("SELECT id FROM sito_richieste WHERE stato=? AND ordine_id IS NULL AND giorno>=? ORDER BY giorno,ora", st, giornata()).map(r => vista(richiesta(r.id)));
  const fermo = () => leggi("sito_chiave") && errore && Date.now() - (ultimo || APERTO) > 120000 ? errore : "";
  const S = {
    stato: () => leggi("sito_chiave") ? { versione, collegato: collegato(), nuove: collegato() ? elenco("nuova") : [], prossime: collegato() ? elenco("confermata") : [], annullati: qq("SELECT s.ordine_id id FROM sito_richieste s JOIN ordini o ON o.id=s.ordine_id WHERE s.stato IN('annullata','noshow') AND o.stato NOT IN('chiuso','annullato')").map(r => r.id) } : { versione, nuove: [], prossime: [], annullati: [] },
    avvisi: () => ({ versione, nuove: collegato() ? qq("SELECT id FROM sito_richieste WHERE stato='nuova' AND giorno>=?", giornata()).map(r => r.id) : [], errore: fermo() }),
    dettagli: () => ({ url: leggi("sito_url") || URL_SITO, attivo: !!leggi("sito_chiave"), collegato: collegato(), errore, ultimo: ultimo ? new Date(ultimo).toTimeString().slice(0, 5) : "", log: qq("SELECT quando,testo FROM sito_log ORDER BY id DESC LIMIT 40") }),
    proposta() {
      if (!menu) no(errore || "Non ho ancora letto il menu del sito: riprova tra poco");
      const noti = new Map(qq("SELECT * FROM sito_piatti").map(r => [r.chiave, r])), pp = attivi(), usati = new Set([...noti.values()].filter(r => !r.ruota).map(r => r.piatto_id));
      const ab = abbina(menu.filter(m => !noti.has(m.chiave)), pp.filter(p => !usati.has(p.id)));
      return menu.filter(m => !spezza(m.nome).ruota || noti.get(m.chiave)?.ruota === 0).map(m => { const r = noti.get(m.chiave), id = r ? r.piatto_id : ab.get(m.chiave), p = id && q1("SELECT p.nome,p.prezzo,c.nome cat FROM piatti p JOIN categorie c ON c.id=p.categoria_id WHERE p.id=?", id); return { ...m, scelta: id ? String(id) : r ? "no" : "nuovo", piatto: p?.nome || "", prima: p ? p.prezzo + incluso(p.cat) : null }; }).filter(m => m.online || m.piatto);
    },
    configura: ({ url, chiave }) => inFila(async () => {
      url = pulito(url, 200); chiave = pulito(chiave, 100) || leggi("sito_chiave");
      if (!/^https:\/\/[a-z0-9.-]+\/[\w./-]+$/i.test(url) && !/^http:\/\/127\.0\.0\.1:\d+\/[\w./-]*$/.test(url)) no("L'indirizzo deve cominciare con https://");
      if (!/^[0-9a-f]{48}$/.test(chiave)) no("La chiave non è completa: ricopiala dall'admin del sito");
      let d; try { d = await chiama(null, url, chiave); } catch (e) { no(e.message); }
      menu = pulisci(d); errore = ""; ultimo = Date.now(); versione++;
      tx(db, () => { scrivi("sito_url", url); scrivi("sito_chiave", chiave); }); return {};
    }),
    collega: ({ scelte }) => inFila(async () => {
      if (!menu || !scelte || typeof scelte !== "object") no("Prima collega il sito");
      const presi = new Map();
      tx(db, () => {
        const ruote = [];
        for (const m of menu) {
          const s = scelte[m.chiave];
          if (s === undefined) { if (spezza(m.nome).ruota) ruote.push(m); continue; }
          if (s === "no") { registra(m, null, false); continue; }
          let id = s === "nuovo" ? null : Number(s);
          if (id !== null) {
            if (!q1("SELECT 1 FROM piatti WHERE id=?", id)) no("Piatto non trovato");
            if (presi.has(id)) no(`"${nome(id)}" è scelto due volte: per "${presi.get(id)}" e per "${m.nome}"`); presi.set(id, m.nome);
            run("UPDATE piatti SET prezzo=? WHERE id=?", prezzoQui(m, id), id); if (!m.online) run("UPDATE piatti SET attivo=0 WHERE id=?", id);
          } else if (m.online) id = crea(m); else continue;
          registra(m, id, false);
        }
        for (const m of ruote) { const id = rigaRuota(m); if (id) registra(m, id, true); }
        if (!collegato()) log("Piatti collegati al sito"); scrivi("sito_collegato", 1);
      });
      versione++; await giro(); return {};
    }),
    scollega: () => inFila(async () => { tx(db, () => { run("DELETE FROM impostazioni WHERE chiave IN('sito_chiave','sito_collegato')"); run("DELETE FROM sito_piatti"); run("DELETE FROM sito_richieste WHERE ordine_id IS NULL"); }); menu = null; errore = ""; versione++; return {}; }),
    aggiorna: () => inFila(async () => { await giro(); if (errore) no(errore); return {}; }),
    accetta: ({ id, ora, creata }) => inFila(async () => {
      const r = richiesta(id); if (!r || r.stato !== "nuova" || r.ordine_id) no("La richiesta è già stata gestita");
      if (creata !== r.dati.creata) no("Il cliente ha modificato l'ordine: ricontrollalo");
      r.ora = orario(ora); r.stato = "confermata"; let invio = "";
      try { const x = await chiama(corpo(r)); if (x.http !== 200) { await giro(); no("L'ordine è cambiato sul sito: ricontrollalo"); } }
      catch (e) { if (!e.rete) no(e.message); invio = "si"; } // senza internet si lavora lo stesso, il sito si aggiorna dopo
      versione++;
      return tx(db, () => { run("UPDATE sito_richieste SET stato='confermata',ora=?,invio=? WHERE id=?", r.ora, invio, id); return { ordine: r.giorno === giornata() ? prendi(r) : null }; });
    }),
    rifiuta: ({ id }) => inFila(async () => {
      const r = richiesta(id); if (!r || r.ordine_id || !["nuova", "confermata"].includes(r.stato)) no("La richiesta è già stata gestita");
      run("UPDATE sito_richieste SET stato='annullata',invio='si' WHERE id=?", id); versione++; await giro(); return {};
    }),
    // chiamata quando l'ordine viene annullato nel programma
    annullato(ordine) { if (run("UPDATE sito_richieste SET stato='annullata',invio='si' WHERE ordine_id=? AND stato='confermata'", ordine).changes) setImmediate(() => inFila(giro)); },
    chiudi() { chiuso = true; clearInterval(timer); }
  };
  return S;
};
Object.assign(module.exports, { abbina, spezza });
