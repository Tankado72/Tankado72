"use strict";
let D; // dati dal server
const S = { view: "sala", sala: null, cat: null, usc: 1, sel: null, senza: false, ord: null, mv: "menu", sposta: null, layout: false, cerca: "", da: null, a: null, extra: null, st: "riep", stc: "", stq: "" };
const $ = q => document.querySelector(q);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => "&#" + c.charCodeAt(0) + ";");
const eur = c => ((c || 0) / 100).toFixed(2).replace(".", ",");
const eurM = c => eur(c).replace(/\B(?=(\d{3})+,)/g, "."); // con migliaia, solo per leggere
const cent = s => { const m = /^\s*(\d{1,4})(?:[.,](\d{1,2}))?\s*$/.exec(s); if (!m) throw Error("Scrivi il prezzo così: 8,50"); return +m[1] * 100 + +(m[2] || "0").padEnd(2, "0"); };
const dataIt = g => g ? g.split("-").reverse().join("/") : "-";
const ord = () => D.ordini.find(o => o.id === S.ord);
const riga = () => ord()?.righe.find(r => r.id === S.sel);
const rep = id => D.reparti.find(r => r.id === id)?.nome || "-";
const pizze = o => o.righe.filter(r => r.categoria === "Pizze").reduce((s, r) => s + r.qta, 0);
const colore = o => o.stato === "conto" ? "conto" : o.stato === "pronto" && !o.daInviare ? "pronto" : o.righe.some(r => r.inviata) && !o.daInviare ? "inv" : "occ";
const nome = o => o.tipo === "sala" ? "Tavolo " + o.tavolo + (o.tavoli ? ` (${o.tavoli})` : "") + (o.nome ? " - " + o.nome : "") : o.tipo === "asporto" ? `Asporto ${o.ora} - ${o.cliente}` : "Banco";
let tt;
const dis = c => c ? "" : "disabled";
const toast = m => { const d = $("#dlg"); // con una finestra aperta il messaggio va dentro, altrimenti resta coperto
  if (d.open) { let e = d.querySelector(".err[role]"); if (!e) { e = document.createElement("p"); e.className = "err"; e.setAttribute("role", "alert"); d.append(e); } e.textContent = m; return; }
  $("#toast").textContent = m; clearTimeout(tt); tt = setTimeout(() => $("#toast").textContent = "", 3500); };
const dlg = h => { const d = $("#dlg"); d.innerHTML = h; if (!d.open) d.showModal(); };
const chiudi = () => $("#dlg").close();
async function leggi(p) { const r = await fetch("/api/" + p), j = await r.json(); if (!r.ok) throw Error(j.errore); return j; }
async function api(p, body = {}) {
  const r = await fetch("/api/" + p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), j = await r.json();
  if (!r.ok) throw Error(j.errore);
  D = j.stato; if ("riga" in j) S.sel = j.riga;
  const senza = (j.stampe || []).filter(s => !s.configurata);
  if (senza.length) fogli("Stampante non configurata: avvisa a voce il reparto", senza);
  else if (j.stampe?.length) toast(j.stampe[0].titolo + ": " + j.stampe.map(s => s.reparto).join(", "));
  return j;
}
const foglio = c => `<pre>${c.map(([t, g]) => g ? `<b class="${g === 3 ? "nt" : ""}">${esc(t)}</b>` : esc(/^-+$/.test(t) ? "-".repeat(32) : t.replace(/ {4,}/g, "   "))).join("\n")}</pre>`;
const fogli = (t, ss) => dlg(`<h2>${esc(t)}</h2><div class="papers">${ss.map(s => `<div><b>${esc(s.reparto)}</b>${foglio(s.contenuto)}</div>`).join("")}</div><button class="pri" data-a="chiudi">Chiudi</button>`);
// Anteprima prima della stampa. "dopo" riceve true se il foglio e' partito, false se si e' rinunciato.
async function stampa(azione, corpo, tipo, dopo) {
  if (!["tutto", tipo].includes(D.impostazioni.anteprima)) { if ($("#dlg").open) chiudi(); await api(azione, corpo); if (dopo) dopo(true); return; }
  const ss = (await api(azione, { ...corpo, anteprima: true })).anteprima; S.ant = { azione, corpo, dopo };
  dlg(`<h2>Anteprima: ${ss.length === 1 ? esc(ss[0].titolo) : ss.length + " fogli"}</h2><div class="papers ante">${ss.map(s => `<div><b>${esc(s.reparto)}</b>${s.configurata ? "" : ` <span class="err">stampante non configurata</span>`}<pre class="vera">${s.contenuto.map(([t, g]) => g ? `<b class="${["", "pt", "xl", "nt"][g]}">${esc(t)}</b>` : esc(t)).join("\n")}</pre></div>`).join("")}</div>
    <div class="g g2 big"><button data-a="antNo">Non stampare</button><button class="pri" data-a="antStampa" autofocus>Stampa</button></div>${azione === "ordine/invia" ? `<p class="mut">"Non stampare" torna all'ordine: i piatti restano da inviare. Se i reparti sanno già tutto: <button data-a="antSenza">Segna inviata senza stampare</button></p>` : ""}`);
}
// Larghezza della mappa rispetto all'altezza: serve per girare e allungare i tavoli, che sono misurati in percentuale.
const rapporto = () => { const m = $(".map")?.getBoundingClientRect(); return m ? m.width / m.height : 1.8; };
function dTavolo(id) {
  const t = D.tavoli.find(t => t.id === id), sale = [...new Set(D.tavoli.map(t => t.sala))]; if (t?.uniti) return dlg(`<h2>Tavolata ${esc(t.etichetta)}</h2><p>Per cambiare numero o sala separa prima i tavoli.</p><div class="g g3 big"><button data-a="gira" data-v="${id}">Gira</button><button data-a="separa_t" data-v="${id}">Separa</button><button data-a="chiudi">Chiudi</button></div>`);
  let n = 1; const usati = new Set(D.tavoli.flatMap(t => t.etichetta.split("+").map(Number))); while (usati.has(n)) n++;
  dlg(`<h2>${t ? "Tavolo " + t.numero : "Nuovo tavolo"}</h2><form data-f="tavolo"><input type="hidden" name="id" value="${id ?? ""}"><label>Numero<input name="numero" type="number" min="1" max="999" required value="${t?.numero ?? n}"></label><label>Sala (scegli o scrivi un nome nuovo)<input name="sala" list="sale" required maxlength="20" autocomplete="off" value="${esc(t?.sala ?? S.sala)}"></label><datalist id="sale">${sale.map(s => `<option value="${esc(s)}">`).join("")}</datalist>${btn2(t ? "Salva" : "Crea tavolo")}</form>${t ? `<br><div class="g g2"><button data-a="gira" data-v="${id}">Gira il tavolo</button><button class="del" data-a="togliTavolo" data-v="${id}">Elimina tavolo</button></div>` : ""}`);
}
const NOMI_EL = { linea: "Linea", tratteggio: "Linea tratteggiata", divisorio: "Divisorio", zona: "Zona con nome" };
function dElemento(id) {
  const e = D.elementi.find(e => e.id === id);
  dlg(`<h2>${NOMI_EL[e.tipo]}</h2><form data-f="elemento"><input type="hidden" name="id" value="${id}"><label>${e.tipo === "zona" ? "Nome della zona" : "Scritta accanto (facoltativa)"}<input name="testo" maxlength="30" autocomplete="off" placeholder="es. Bancone, Ingresso" value="${esc(e.testo)}"></label>${btn2("Salva")}</form><br><div class="g g2"><button data-a="giraEl" data-v="${id}">Gira</button><button class="del" data-a="togliEl" data-v="${id}">Elimina</button></div>`);
}
const corpoEl = (e, n) => ({ id: e.id, tipo: e.tipo, x: e.x, y: e.y, w: e.w, h: e.h, testo: e.testo, ...n });
const verso = e => e.tipo === "zona" ? "" : e.h === 0 ? "o" : "v";
// Primo spazio vuoto della mappa, con la misura del tavolo piu' piccolo.
function postoLibero(sala) {
  const l = D.tavoli.filter(t => t.sala.toLowerCase() === sala.toLowerCase()), { w, h } = [...(l.length ? l : D.tavoli)].sort((a, b) => a.w * a.h - b.w * b.h)[0];
  for (let y = 2; y <= 98 - h; y += 3) for (let x = 2; x <= 98 - w; x += 2) if (l.every(t => x + w + 1 < t.x || t.x + t.w + 1 < x || y + h + 1 < t.y || t.y + t.h + 1 < y)) return { x, y, w, h };
  return { x: 45, y: 45, w, h };
}
// Asporto: cliente dall'elenco oppure nuovo.
const clTrovati = () => { const q = ($("#aspc")?.value || "").trim(), l = S.asp.clienti; return `<div class="alto cll">${l.slice(0, 40).map(c => `<button type="button" data-a="aspScegli" data-v="${c.id}"><b>${esc(c.nome)}</b><span>${esc(c.tel) || "senza telefono"}</span></button>`).join("")}</div>${l.length > 40 ? `<p class="mut">Altri ${l.length - 40}: scrivi qualche lettera in più.</p>` : l.length ? "" : `<p class="mut">Nessun cliente trovato${q ? ` con "${esc(q)}"` : ""}.</p>`}`; };
function dAsporto() { dlg(`<h2>Asporto alle ${S.asp.ora}</h2><div class="g g2"><button class="on" data-a="aspLista">Dall'elenco clienti</button><button data-a="aspNuovo">Nuovo cliente</button></div><label>Cerca per nome o telefono<input id="aspc" type="search" autocomplete="off" autofocus></label><div id="asptr">${clTrovati()}</div><button data-a="chiudi">Annulla</button>`); if (S.asp.cerca) cercaAsporto(""); $("#aspc").focus(); }
function dAspNuovo(q) { const tel = /^[+\d][\d ]{3,}$/.test(q); dlg(`<h2>Asporto alle ${S.asp.ora}</h2><div class="g g2"><button data-a="aspLista">Dall'elenco clienti</button><button class="on" data-a="aspNuovo">Nuovo cliente</button></div><form data-f="asporto"><label>Nome<input name="nome" required maxlength="40" autofocus autocomplete="off" value="${tel ? "" : esc(q)}"></label><label>Cognome (facoltativo)<input name="cognome" maxlength="40" autocomplete="off"></label><label>Telefono (facoltativo)<input name="tel" type="tel" maxlength="20" autocomplete="off" value="${tel ? esc(q) : ""}"></label>${btn2("Salva cliente e prendi ordine")}</form>`); $("#dlg [name=nome]").focus(); }
async function cercaAsporto(q) { const a = S.asp; a.cerca = q; const l = await leggi("clienti?cerca=" + encodeURIComponent(q.trim())); if (S.asp === a && a.cerca === q) { a.clienti = l; if ($("#asptr")) $("#asptr").innerHTML = clTrovati(); } }
const apriOrdine = id => { Object.assign(S, { ord: id, sel: null, usc: 1, senza: false, cat: D.categorie[0].id, mv: "menu" }); };
const opz = (xs, v) => xs.map(x => `<option value="${x.id}" ${x.id === v ? "selected" : ""}>${esc(x.nome)}</option>`).join("");
const btn2 = t => `<div class="g g2"><button type="button" data-a="chiudi">Annulla</button><button class="pri">${t}</button></div>`;

function disegna() {
  const pos = [".rows", ".dishes", ".vars", ".cats", "main"].map(q => [q, $(q)?.scrollTop || 0, $(q)?.scrollLeft || 0]);
  if (S.ord && !ord()) S.ord = null;
  $("#nav").innerHTML = [["sala", "Sala"], ["asporto", "Asporto"], ["banco", "Banco"], ["giornata", "Giornata"], ["stat", "Statistiche"], ["piatti", "Piatti"], ["clienti", "Clienti"], ["stampe", "Stampanti"], ["imp", "Impostazioni"]].map(([k, t]) => `<button data-a="vai" data-v="${k}" class="${S.view === k ? "on" : ""}">${t}</button>`).join("") + `<span>${dataIt(D.giorno)}</span>`;
  $("#app").innerHTML = S.ord ? vOrdine() : VISTE[S.view]();
  avviso(); pos.forEach(([q, t, l]) => { const e = $(q); if (e) { e.scrollTop = t; e.scrollLeft = l; } });
}
function avviso() {
  const p = D.problemi, w = D.avvisiSito || { nuove: D.sito.nuove.map(r => r.id), errore: "" }, nn = w.nuove.length;
  const h = (nn ? `<b>${nn === 1 ? "1 ordine dal sito" : nn + " ordini dal sito"} da confermare</b><button data-a="vai" data-v="asporto">Apri</button>` : "") + (w.errore ? `<b>Ordini dal sito non aggiornati:</b> ${esc(w.errore)}. Controlla WhatsApp.<button data-a="vai" data-v="imp">Dettagli</button>` : "") + (p.length ? `<b>${p.length === 1 ? "1 stampa non uscita" : p.length + " stampe non uscite"}:</b> ${esc(p.slice(0, 3).map(x => `${x.titolo} (${x.reparto})`).join(", "))}${p.length > 3 ? "..." : ""}<button data-a="vai" data-v="stampe">Controlla</button>` : "");
  if ($("#avviso").dataset.h !== h) { $("#avviso").innerHTML = h; $("#avviso").dataset.h = h; }
}
// Suono breve all'arrivo di un ordine dal sito.
let audio; const sentiti = new Set();
function suona() { try { audio ??= new AudioContext(); [0, .25, .5].forEach(t => { const o = audio.createOscillator(), g = audio.createGain(); o.frequency.value = 880; g.gain.value = .25; o.connect(g).connect(audio.destination); o.start(audio.currentTime + t); o.stop(audio.currentTime + t + .15); }); } catch { /* senza audio resta l'avviso a schermo */ } }
const quando = r => r.giorno === D.giorno ? "oggi" : dataIt(r.giorno).slice(0, 5);
const cartaSito = r => `<button class="o sito" data-a="richiesta" data-v="${esc(r.id)}"><b>${quando(r)} ${r.ora}, ${esc(r.nome)}</b><br>${r.righe.reduce((s, x) => s + x.qta, 0)} pezzi, ${eur(r.calcolato)} €${r.prova ? "<br>prova dell'admin" : ""}</button>`;
const trovaRich = id => [...D.sito.nuove, ...D.sito.prossime].find(r => r.id === id);
// WhatsApp si apre con il testo pronto: lo invia chi sta alla cassa.
function whatsapp(r, ora) {
  let t = r.tel.replace(/\D/g, ""); if (t.startsWith("00")) t = t.slice(2); else if (t.length <= 10 && t[0] === "3") t = "39" + t;
  const g = new Date(r.giorno + "T12:00").toLocaleDateString(r.en ? "en-GB" : "it-IT", { weekday: "long", day: "numeric", month: "long" }), n = r.nome.split(" ")[0];
  const m = r.en ? `Hello ${n}, your order is *confirmed*.\nCollection: ${g}, at ${ora}\nTotal €${(r.calcolato / 100).toFixed(2)}, to pay on collection.\nThank you, see you soon!` : `Ciao ${n}, il tuo ordine è *confermato*.\nRitiro: ${g}, ore ${ora}\nTotale ${eur(r.calcolato)} €, da pagare al ritiro.\nGrazie e a presto!`;
  return `https://wa.me/${t}` + (ora ? "?text=" + encodeURIComponent(m) : "");
}
const key = (c, t) => `<span class="key"><i class="${c}"></i>${t}</span>`;
const tab = (teste, rr) => `<div class="scroll"><table><tr>${teste.map(([t, n]) => `<th class="${n ? "n" : ""}">${t}</th>`).join("")}</tr>${rr.map(r => `<tr>${r.map((c, i) => `<td class="${teste[i][1] ? "n" : ""}">${c}</td>`).join("")}</tr>`).join("")}</table></div>`;
const VISTE = {
  sala() {
    const sale = [...new Set(D.tavoli.map(t => t.sala))], di = t => D.ordini.find(o => o.tavolo_id === t.id); if (!sale.includes(S.sala)) S.sala = sale[0]; const un = S.unisci;
    return `<div class="bar">${sale.map(s => { const ts = D.tavoli.filter(t => t.sala === s); return `<button data-a="cambiaSala" data-v="${esc(s)}" class="${S.sala === s ? "on" : ""}">${esc(s)} ${ts.filter(di).length}/${ts.length}</button>`; }).join("")}
    ${key("libero", "Libero")}${key("pren", "Prenotato")}${key("occ", "Da inviare")}${key("inv", "Comanda inviata")}${key("conto", "Chiesto conto")}
    ${un ? `<b class="push">${un.length ? "Scelti: " + un.map(i => D.tavoli.find(t => t.id === i).numero).join(", ") : "Tocca i tavoli da unire"}</b><button class="pri" data-a="unisciSi" ${dis(un.length > 1)}>Unisci</button><button data-a="unisciNo">Annulla</button>` : S.layout ? `<button class="push" data-a="nuovoTavolo">Nuovo tavolo</button><button data-a="nuovoEl">Linea o divisorio</button><button class="on" data-a="layout">Fine modifiche</button>` : S.sposta ? `<b class="push">Tocca il tavolo libero di destinazione</b><button data-a="nonSpostare">Annulla</button>` : `<button class="push" data-a="unisci">Unisci tavoli</button><button data-a="layout">Modifica tavoli</button>`}</div>${S.layout ? `<p class="notac">Trascina per spostare: vicino agli altri si allinea da solo. Trascina l'angolo nero per cambiare misura. Tocca per modificare, girare o eliminare.</p>` : ""}
    <div class="mapw"><div class="map ${S.layout ? "muovi" : ""}">${D.elementi.filter(e => e.sala === S.sala).map(e => `<button class="el ${e.tipo} ${verso(e)}" data-a="elemento" data-v="${e.id}" ${S.layout ? "" : `tabindex="-1" aria-hidden="true"`} style="left:${e.x}%;top:${e.y}%;${e.w ? `width:${e.w}%;` : ""}${e.h ? `height:${e.h}%` : ""}" aria-label="${NOMI_EL[e.tipo]} ${esc(e.testo)}"><span>${esc(e.testo)}</span></button>`).join("")}${D.tavoli.filter(t => t.sala === S.sala).map(t => { const o = di(t); return `<button class="tav ${o ? colore(o) : t.prenotato ? "pren" : "libero"}${un?.includes(t.id) ? " scelto-t" : ""}" data-a="tavolo" data-v="${t.id}" style="left:${t.x}%;top:${t.y}%;width:${t.w}%;height:${t.h}%" aria-label="Tavolo ${t.numero}"><b>${t.numero}</b>${t.uniti ? `<small class="un">uniti ${esc(t.etichetta)}</small>` : ""}${o ? `${o.nome ? `<small>${esc(o.nome)}</small>` : ""}${t.w > 9 ? `<small>${o.coperti} cop. ${eur(o.totale)} €</small>` : `<small>${o.coperti} cop.</small><small>${eur(o.totale)} €</small>`}` : t.prenotato ? `<small>${esc(t.prenotato)}</small>` : ""}</button>`; }).join("")}</div></div>`;
  },
  asporto() {
    const as = D.ordini.filter(o => o.tipo === "asporto"), i = D.impostazioni, m = h => +h.slice(0, 2) * 60 + +h.slice(3), sl = new Set(as.map(o => o.ora)), n = as.reduce((s, o) => s + pizze(o), 0);
    for (let x = m(i.asporto_da); x <= m(i.asporto_a); x += +i.asporto_passo) sl.add(String(x / 60 | 0).padStart(2, "0") + ":" + String(x % 60).padStart(2, "0"));
    return `<div class="bar">${key("occ", "Da inviare")}${key("inv", "Comanda inviata")}${key("pronto", "Pronto")}<b class="push">${as.length} ${as.length === 1 ? "ordine aperto" : "ordini aperti"}, ${n} pizze, ${eur(as.reduce((s, o) => s + o.totale, 0))} €</b></div>
    ${D.sito.nuove.length ? `<h2>Dal sito, da confermare</h2><div class="bar">${D.sito.nuove.map(cartaSito).join("")}</div>` : ""}${D.sito.prossime.length ? `<h2>Dal sito, confermati per i prossimi giorni</h2><div class="bar">${D.sito.prossime.map(cartaSito).join("")}</div>` : ""}
    <div class="slots">${[...sl].sort().map(t => { const os = as.filter(o => o.ora === t), p = os.reduce((s, o) => s + pizze(o), 0); return `<div class="slot"><div class="h">${t}${p ? `<small>${p} pz</small>` : ""}<button data-a="nuovoAsporto" data-v="${t}" aria-label="Nuovo ordine alle ${t}">+</button></div>${os.map(o => `<button class="o ${colore(o)}" data-a="apri" data-v="${o.id}"><b>${esc(o.cliente)}</b><br>n. ${o.numero}, ${eur(o.totale)} €${D.sito.annullati.includes(o.id) ? `<br><span class="err">Annullato sul sito</span>` : ""}${o.giorno !== D.giorno ? "<br>del " + dataIt(o.giorno) : ""}</button>`).join("")}</div>`; }).join("")}</div>`;
  },
  banco() { const os = D.ordini.filter(o => o.tipo === "banco"); return `<div class="bar"><button class="pri" data-a="nuovoBanco">Nuova vendita</button></div><p class="mut">${os.length ? "Vendite in sospeso" : "Nessuna vendita in sospeso."}</p><div class="slots">${os.map(o => `<button class="${colore(o)}" data-a="apri" data-v="${o.id}">Vendita n. ${o.numero}<br>${eur(o.totale)} €</button>`).join("")}</div>`; },
  giornata() {
    const x = S.extra; if (!x?.riepilogo) return ""; const r = x.riepilogo, oggi = r.giorno === D.giorno, T = { sala: "Sala", asporto: "Asporto", banco: "Banco" }, ap = oggi ? D.ordini.length : r.aperti;
    return `<div class="bar"><label>Giorno <input type="date" data-c="giorno" value="${r.giorno}" max="${D.giorno}"></label>${oggi ? "" : `<button data-a="oggi">Torna a oggi</button>`}<button data-a="stampaGiornata">Stampa riepilogo</button>${oggi ? `<button class="pri push" data-a="chiusura">Chiusura del giorno</button>` : ""}</div>
    <div class="tiles"><div>Incasso<b>${eurM(r.tot)} €</b></div><div>Contanti<b>${eurM(r.metodi.Contanti)} €</b></div><div>Carta<b>${eurM(r.metodi.Carta)} €</b></div><div>Conti chiusi<b>${r.n}</b></div><div>Coperti<b>${r.cop}</b></div><div>Ancora aperti<b>${ap}</b></div><div>Sconti già tolti<b>${eurM(r.sconti)} €</b></div><div>Annullati<b>${r.annullati.n}</b></div></div>
    ${x.chiusi.length ? tab([["N.", 1], ["Ora", 0], ["Ordine", 0], ["Coperti", 1], ["Pagamento", 0], ["Totale €", 1], ["", 1]], x.chiusi.map(o => [o.numero, (o.chiuso || "").slice(11, 16), esc(nome(o)), o.coperti || "-", o.stato === "annullato" ? `<span class="err">Annullato</span>` : esc(o.pagamento), eur(o.totale), `<button data-a="vediConto" data-v="c${o.id}">Vedi</button>`])) : x.storici.length ? "" : `<p class="mut">Nessun conto chiuso in questa giornata.</p>`}
    ${x.storici.length ? `<h2>Conti di QuickConto: ${x.storici.length}, ${x.storici.reduce((s, o) => s + o.coperti, 0)} coperti, ${eurM(x.storici.reduce((s, o) => s + o.totale, 0))} €</h2>${tab([["Ora", 0], ["Ordine", 0], ["Coperti", 1], ["Totale €", 1], ["", 1]], x.storici.map(o => [o.ora || "-", T[o.tipo], o.coperti || "-", eur(o.totale), `<button data-a="vediConto" data-v="s${o.id}">Vedi</button>`]))}` : ""}`;
  },
  stat() {
    const x = S.extra, N = { sala: "Sala", asporto: "Asporto", banco: "Banco" }; if (!x?.totale) return "";
    const t = x.totale, T = [["", 0], ["Conti", 1], ["Incasso €", 1], ["Media €", 1]], r = (xs, f) => xs.map(y => [f(y.k), y.n, eurM(y.tot), eurM(y.tot / y.n)]);
    return `<div class="bar"><button data-a="periodo" data-v="0">Oggi</button><button data-a="periodo" data-v="1">Ieri</button><button data-a="periodo" data-v="7">Ultimi 7 giorni</button><button data-a="periodo" data-v="m">Mese</button><button data-a="periodo" data-v="y">Anno</button><button data-a="periodo" data-v="t">Tutto</button><label>Dal <input type="date" data-c="da" value="${S.da}"></label><label>al <input type="date" data-c="a" value="${S.a}"></label></div>
    <div class="tiles"><div>Incasso<b>${eurM(t.tot)} €</b></div><div>Conti chiusi<b>${t.n}</b></div><div>Coperti<b>${t.cop}</b></div><div>Media per coperto<b>${t.cop ? eurM(t.sala / t.cop) + " €" : "-"}</b></div><div>Ordini annullati<b>${x.annullati.n}</b></div>${x.sconti ? `<div>Sconti già tolti<b>${eurM(x.sconti)} €</b></div>` : ""}</div>
    ${x.fino && S.da <= x.fino ? `<p class="mut">Fino al ${dataIt(x.fino)} i dati vengono da QuickConto; dal giorno dopo da questo programma. Gli ordini annullati e i pagamenti di QuickConto non sono disponibili.</p>` : ""}
    <div class="bar">${[["riep", "Riepilogo"], ["cat", "Incassi per categoria"], ["date", "Piatti venduti per data"]].map(([k, n]) => `<button data-a="stTab" data-v="${k}" class="${S.st === k ? "on" : ""}">${n}</button>`).join("")}</div>
    ${S.st !== "riep" && t.n ? (S.st === "cat" ? vCategorie(x) : vDate(x)) : t.n ? `<div class="stat2"><div><h2>Canale</h2>${tab(T, r(x.canali, k => N[k]))}<h2>Pagamento</h2>${tab(T, r(x.pagamenti, k => esc(k || "Non indicato (QuickConto)")))}<h2>Fascia oraria</h2>${tab(T, r(x.ore, k => k ? k + ":00" : "Non indicata"))}${x.anni.length ? `<h2>Anni</h2>${tab(T, r(x.anni, esc))}` : ""}<h2>${x.perMese ? "Mesi" : "Giorni"}</h2>${tab(T, r(x.giorni, dataIt))}</div>
    <div><h2>Piatti${x.piatti.length > 100 ? ` (primi 100 di ${x.piatti.length})` : ""}</h2>${tab([["Piatto", 0], ["Categoria", 0], ["Venduti", 1], ["Incasso €", 1]], x.piatti.slice(0, 100).map(p => [esc(p.k), esc(p.cat), p.n, eurM(p.tot)]))}<h2>Varianti${x.varianti.length > 50 ? " (prime 50)" : ""}</h2>${tab([["Variante", 0], ["Volte", 1], ["Incasso €", 1]], x.varianti.slice(0, 50).map(p => [esc(p.k), p.n, eurM(p.tot)]))}</div></div>` : `<p class="mut">Nessun conto chiuso in questo periodo.</p>`}`;
  },
  piatti() {
    return `<div class="bar"><button class="pri" data-a="piatto">Nuovo piatto</button><button class="pri" data-a="variante">Nuova variante</button><button class="pri" data-a="categoria">Nuova categoria</button></div>${D.categorie.map((c, i) => { const pp = D.piatti.filter(p => p.categoria_id === c.id); return `<div class="bar cath"><h2><i style="background:${esc(c.colore)}"></i>${esc(c.nome)}</h2><button data-a="categoria" data-v="${c.id}">Modifica categoria</button><button data-a="catSu" data-v="${c.id}" aria-label="Sposta ${esc(c.nome)} in su" ${dis(i)}>↑</button><button data-a="catGiu" data-v="${c.id}" aria-label="Sposta ${esc(c.nome)} in giù" ${dis(i < D.categorie.length - 1)}>↓</button></div>${pp.length ? tab([["Piatto", 0], ["Categoria", 0], ["Stampa in", 0], ["Prezzo €", 1], ["", 1]], pp.map(p => [esc(p.nome), `<select data-c="piattocat" data-v="${p.id}" aria-label="Categoria di ${esc(p.nome)}">${opz(D.categorie, c.id)}</select>`, esc(rep(p.reparto_id || c.reparto_id)), eur(p.prezzo), `<button data-a="piatto" data-v="${p.id}">Modifica</button>`])) : `<p class="mut">Nessun piatto: creane uno con "Nuovo piatto" oppure spostane uno qui cambiando la sua categoria.</p>`}`; }).join("")}
    <h2>Varianti</h2>${tab([["Variante", 0], ["Prezzo €", 1], ["", 1]], D.varianti.map(v => [esc(v.nome), eur(v.prezzo), `<button data-a="variante" data-v="${v.id}">Modifica</button>`]))}`;
  },
  clienti() { const c = Array.isArray(S.extra) ? S.extra : []; return `<div class="bar"><input type="search" data-c="cerca" placeholder="Cerca nome o telefono" aria-label="Cerca cliente" value="${esc(S.cerca)}"></div>${c.length ? tab([["Cliente", 0], ["Telefono", 0], ["Note", 0], ["Ordini", 1], ["Speso €", 1], ["Ultimo", 0], ["", 1]], c.map(x => [esc(x.nome), esc(x.tel), esc(x.note), x.n, eur(x.tot), dataIt(x.ultimo), `<button data-a="cliente" data-v="${x.id}">Modifica</button>`])) : `<p class="mut">Nessun cliente. Si aggiungono da soli con gli ordini d'asporto.</p>`}`; },
  stampe() {
    const st = { stampata: "Inviata alla stampante", attesa: "In coda", errore: "Non uscita", archiviata: "Archiviata" }, l = Array.isArray(S.extra) ? S.extra : [];
    return `<h2>Stampante di ogni reparto</h2>${tab([["Reparto", 0], ["Collegamento", 0], ["", 1]], D.reparti.map(r => [esc(r.nome), r.tipo ? esc(r.tipo === "rete" ? `Rete ${r.indirizzo}:${r.porta}` : `Windows: ${r.indirizzo}`) : `<span class="err">Da configurare</span>`, `<button data-a="provaStampa" data-v="${r.id}" ${r.tipo ? "" : "disabled"}>Stampa di prova</button> <button data-a="reparto" data-v="${r.id}">Configura</button>`]))}<div class="bar"><button data-a="reparto">Aggiungi reparto</button></div>
    <h2>Dove stampa ogni categoria</h2>${tab([["Categoria", 0], ["Reparto", 0]], D.categorie.map(c => [esc(c.nome), `<select data-c="catrep" data-v="${c.id}" aria-label="Reparto di ${esc(c.nome)}">${opz(D.reparti, c.reparto_id)}</select>`]))}
    <h2>Ultime stampe</h2>${l.length ? tab([["Ora", 0], ["Foglio", 0], ["Reparto", 0], ["Stato", 0], ["", 1]], l.map(s => [s.creata.slice(11, 16), esc(s.titolo), esc(s.reparto), `${s.stato === "errore" || s.errore && s.stato === "attesa" ? `<span class="err">${st[s.stato]}</span>` : st[s.stato]}${s.errore && s.stato !== "archiviata" ? "<br>" + esc(s.errore) : ""}`, `<button data-a="vediStampa" data-v="${s.id}">Vedi</button> <button data-a="ristampa" data-v="${s.id}">Ristampa</button>${s.stato === "errore" || s.stato === "attesa" ? ` <button data-a="archivia" data-v="${s.id}">Archivia</button>` : ""}`])) : `<p class="mut">Nessuna stampa.</p>`}`;
  },
  imp() {
    const i = D.impostazioni;
    return `<form data-f="imp"><div class="f2"><label>Intestazione del preconto<input name="intestazione" maxlength="24" required value="${esc(i.intestazione)}"></label><label>Coperto, euro (0 per non applicarlo)<input name="coperto" inputmode="decimal" required value="${eur(+i.coperto)}"></label><label>Asporto dalle<input name="asporto_da" type="time" required value="${i.asporto_da}"></label><label>Asporto fino alle<input name="asporto_a" type="time" required value="${i.asporto_a}"></label><label>Un orario ogni (minuti)<input name="asporto_passo" type="number" min="5" max="60" required value="${i.asporto_passo}"></label><label>Il preconto stampa in<select name="reparto_conto">${opz(D.reparti, +i.reparto_conto)}</select></label><label>Anteprima prima di stampare<select name="anteprima">${[["tutto", "Comande e preconti"], ["comande", "Solo comande"], ["preconto", "Solo preconti"], ["no", "Mai, stampa subito"]].map(([k, t]) => `<option value="${k}" ${i.anteprima === k ? "selected" : ""}>${t}</option>`).join("")}</select></label></div><button class="pri">Salva impostazioni</button></form>
    <h2>Dati e backup</h2><p>I dati sono in: <b>${esc(D.cartella)}</b><br>A ogni avvio viene fatta una copia nella sottocartella <b>backup</b>. Copiala spesso anche su una chiavetta: contiene dati dei clienti.</p><button data-a="backup">Fai un backup adesso</button>
    ${vSito(S.extra?.sito)}<h2>Conti e clienti di QuickConto</h2>${S.extra?.anni?.length ? `<p>Importate fino al <b>${dataIt(S.extra.fino)}</b>. Per quei giorni le statistiche usano solo QuickConto. Importando un backup più recente questi conti vengono sostituiti; i clienti si aggiungono, senza toccare quelli già presenti.</p>${tab([["Anno", 0], ["Conti", 1], ["Coperti", 1], ["Incasso €", 1]], S.extra.anni.map(y => [y.k, y.n, y.cop, eurM(y.tot)]))}` : `<p>Scegli il file ZIP creato dal pulsante Backup di QuickConto. Entrano i conti e l'elenco dei clienti.</p>`}
    <div class="bar"><label>Backup ZIP <input type="file" accept=".zip,.ZIP" data-c="importa"></label>${S.extra?.anni?.length ? `<button class="del" data-a="togliStorico">Togli i dati importati</button>` : ""}</div>`;
  }
};
const perc1 = (a, b) => b ? (a / b * 100).toFixed(1).replace(".", ",") + "%" : "-";
function vCategorie(x) {
  const s = x.categorie.reduce((s, c) => s + c.tot, 0), altro = x.totale.tot + x.sconti - s; // quello che resta e' il coperto: cosi' la somma torna sempre con l'incasso
  return tab([["Categoria", 0], ["Pezzi", 1], ["Incasso €", 1], ["Quota", 1]], [...x.categorie.map(c => [esc(c.k), String(c.n).replace(".", ","), eurM(c.tot), perc1(c.tot, s + altro)]),
    ...(altro ? [["Coperto e altre voci", "", eurM(altro), perc1(altro, s + altro)]] : []), ...(x.sconti ? [["Sconti", "", "−" + eurM(x.sconti), ""]] : []), ["<b>Totale incassato</b>", "", `<b>${eurM(x.totale.tot)}</b>`, ""]]);
}
function vDate(x) {
  const q = (S.stq || "").trim().toLowerCase(), cc = [...new Set((x.date || []).map(r => r.cat || ""))].sort(), l = (x.date || []).filter(r => (!S.stc || r.cat === S.stc) && (!q || r.k.toLowerCase().includes(q)));
  const MAX = 3000, per = Map.groupBy(l.slice(0, MAX), r => r.g);
  return `<div class="bar"><select data-c="stc" aria-label="Categoria"><option value="">Tutte le categorie</option>${cc.filter(Boolean).map(c => `<option ${c === S.stc ? "selected" : ""}>${esc(c)}</option>`).join("")}</select><input type="search" data-c="stq" placeholder="Cerca un piatto" aria-label="Cerca un piatto" value="${esc(S.stq)}"><b class="push">${eurM(l.reduce((s, r) => s + r.tot, 0))} €, ${String(Math.round(l.reduce((s, r) => s + r.n, 0) * 10) / 10).replace(".", ",")} pezzi</b></div>
  ${x.perMese ? `<p class="mut">Periodo lungo: le vendite sono raggruppate per mese. Per vederle giorno per giorno scegli al massimo due mesi.</p>` : ""}${l.length > MAX ? `<p class="mut">Troppi dati: mostro solo i più recenti. Scegli una categoria o un piatto.</p>` : ""}
  ${l.length ? [...per].map(([g, rr]) => `<h2>${dataIt(g)}: ${String(Math.round(rr.reduce((s, r) => s + r.n, 0) * 10) / 10).replace(".", ",")} pezzi, ${eurM(rr.reduce((s, r) => s + r.tot, 0))} €</h2>${tab([["Piatto", 0], ["Categoria", 0], ["Venduti", 1], ["Incasso €", 1]], rr.map(r => [esc(r.k), esc(r.cat), String(r.n).replace(".", ","), eurM(r.tot)]))}`).join("") : `<p class="mut">Nessun piatto venduto con questi filtri.</p>`}`;
}
function vSito(x) {
  if (!x) return "";
  return `<h2>Collegamento al sito</h2>${!x.attivo ? `<p>Porta qui i piatti e gli ordini da asporto del sito. Le istruzioni sono nel file LEGGIMI.</p>` : `<p>${x.errore ? `<span class="err">${esc(x.errore)}</span>` : x.collegato ? "Attivo" : "Il sito risponde: ora controlla l'abbinamento dei piatti"}${x.ultimo ? `. Ultimo aggiornamento alle ${x.ultimo}` : ""}.</p>`}
    <form data-f="sito"><div class="f2"><label>Indirizzo<input name="url" required maxlength="200" value="${esc(x.url)}"></label><label>Chiave${x.attivo ? " (vuota per non cambiarla)" : ""}<input name="chiave" type="password" maxlength="100" autocomplete="off" ${x.attivo ? "" : "required"}></label></div><button class="${x.attivo ? "" : "pri"}">${x.attivo ? "Salva collegamento" : "Collega il sito"}</button></form>
    ${x.attivo ? `<div class="bar"><button class="${x.collegato ? "" : "pri"}" data-a="piattiSito">Abbina i piatti</button><button data-a="aggiornaSito">Aggiorna adesso</button><button class="del" data-a="scollegaSito">Scollega</button></div>` : ""}
    ${x.log.length ? `<details><summary>Ultime modifiche arrivate dal sito</summary>${tab([["Quando", 0], ["Cosa", 0]], x.log.map(l => [dataIt(l.quando.slice(0, 10)) + " " + l.quando.slice(11, 16), esc(l.testo)]))}</details>` : ""}`;
}
const perc = v => (v / 100).toFixed(2).replace(/\.?0+$/, "").replace(".", ",") + "%";
const testoSconto = s => esc(s.nome) + (s.tipo === "%" ? " " + perc(s.valore) : "");
// Finestra "Cassa": sconti e promozioni sul conto intero.
function dCassa() {
  const o = ord(), bl = o.pagato ? "disabled" : "";
  dlg(`<h2>Cassa, ${esc(nome(o))}</h2><div class="sconto">Totale pieno<span>${eur(o.lordo)} €</span></div>
    ${o.sconti.map((s, i) => `<div class="bar">${testoSconto(s)}: −${eur(s.importo)} €<button class="del push" data-a="togliSconto" data-v="${i}" ${bl}>Togli questo sconto</button></div>`).join("")}
    <div class="tot">Totale<span>${eur(o.totale)} €</span></div>${o.pagato ? `<p class="notac">Una parte è già pagata: per cambiare gli sconti storna prima i pagamenti da Dividi conto.</p>` : ""}
    <form data-f="sconto"><div class="f3"><label>Sconto<input name="valore" inputmode="decimal" required autocomplete="off" ${bl}></label><label>In<select name="tipo" ${bl}><option value="%">percentuale</option><option value="€">euro</option></select></label><label>Descrizione (facoltativa)<input name="nome" maxlength="30" placeholder="es. Promo lunedì" autocomplete="off" ${bl}></label></div><button class="pri" ${bl}>Applica sconto</button></form><br>
    <div class="g g3 big"><button data-a="cassaPreconto">Invia preconto</button><button data-a="incassa">Incassa</button><button data-a="chiudi">Chiudi e continua</button></div>`);
}
const scontiPuri = () => ord().sconti.map(({ tipo, valore, nome }) => ({ tipo, valore, nome }));
function vOrdine() {
  const o = ord(), l = riga(), mod = l && l.reparto_id && !l.inviata, us = [...new Set(o.righe.map(r => r.uscita))], ev = D.varianti.filter(v => v.evidenza);
  return `<div class="ord ${S.mv === "menu" ? "menu" : "conto-v"}">
  <div class="mtab"><button data-a="mv" data-v="menu" class="${S.mv === "menu" ? "on" : ""}">Menu</button><button data-a="mv" data-v="conto" class="${S.mv !== "menu" ? "on" : ""}">Comanda ${eur(o.totale)} €</button></div>
  <div class="cats">${D.categorie.map(c => `<button data-a="cat" data-v="${c.id}" class="${S.cat === c.id ? "on" : ""}">${esc(c.nome)}</button>`).join("")}</div>
  <div class="mid"><div class="dishes">${D.piatti.filter(p => p.categoria_id === S.cat).map(p => `<button data-a="piattoIn" data-v="${p.id}" style="--c:${esc(D.categorie.find(c => c.id === S.cat).colore)}">${esc(p.nome)}<small>${eur(p.prezzo)}</small></button>`).join("")}<button class="lib" data-a="libero">+ Piatto libero</button></div>
  <div class="vars"><div class="bar"><button data-a="con" class="${S.senza ? "" : "on"}">+ Con</button><button data-a="senza" class="${S.senza ? "on" : ""}">− Senza</button>${ev.map(v => `<button data-a="var" data-v="${v.id}" ${dis(mod && l.categoria === "Pizze")}>${esc(v.nome)} +${eur(v.prezzo)}</button>`).join("")}<button data-a="nota" ${dis(mod)}>Nota</button><span class="mut">${l ? "su: " + esc(l.nome) : "Tocca una riga per modificarla"}</span></div>
  <div class="vg">${D.varianti.filter(v => !v.evidenza).map(v => `<button data-a="var" data-v="${v.id}">${esc(v.nome)}</button>`).join("")}</div></div></div>
  <section class="tk"><div class="bar" style="margin:0;flex-wrap:nowrap"><button data-a="indietro">Indietro</button><h2 style="margin:0">${esc(nome(o))}</h2></div>
  ${o.tipo === "sala" ? `<div class="bar nomi"><button class="nomet" data-a="nomeTavolo">${o.nome ? "Cambia nome prenotazione" : "+ Nome prenotazione"}</button>${o.uniti ? `<button class="nomet" data-a="separa_t" data-v="${o.tavolo_id}">Separa tavolata</button>` : ""}</div>` : ""}
  ${o.note ? `<p class="notac"><b>Nota del cliente:</b> ${esc(o.note)}</p>` : ""}
  ${o.tipo === "sala" ? `<div class="g g6">${[1, 2, 3, 4, 5, 6].map(u => `<button data-a="usc" data-v="${u}" class="${S.usc === u ? "on" : ""}" aria-label="Uscita ${u}">${u}ª</button>`).join("")}</div>` : ""}
  <div class="rows">${us.map(u => (o.tipo === "sala" && u ? `<div class="usc">Uscita ${u}</div>` : "") + o.righe.filter(r => r.uscita === u).map(r => `<button class="r ${r.id === S.sel ? "sel" : ""}" data-a="sel" data-v="${r.id}"><span class="a"><b>${r.qta}</b><span>${esc(r.nome)}${r.inviata && r.reparto_id ? " ✓" : ""}${r.pagate ? ` (${r.pagate === r.qta ? "pagato" : r.pagate + " pagati"})` : ""}</span><span>${eur(r.tot)}</span></span>${r.varianti.map(v => `<small>${esc(v.t)}${v.p ? " " + eur(v.p) : ""}</small>`).join("")}</button>`).join("")).join("") || `<p class="mut" style="padding:10px">Tocca un piatto per aggiungerlo.</p>`}</div>
  <div class="g g5"><button data-a="qta" data-v="-1" ${dis(l)}>− 1</button><button data-a="qta" data-v="1" ${dis(l)}>+ 1</button><button data-a="modifica" ${dis(l)}>Modifica</button><button data-a="separa" ${dis(mod && l.qta > 1)}>Separa 1</button><button class="del" data-a="togli" ${dis(l)}>Togli</button></div>
  ${o.sconti.map(s => `<div class="sconto">${testoSconto(s)}<span>−${eur(s.importo)} €</span></div>`).join("")}<div class="tot">Totale<span>${eur(o.totale)} €</span></div>${o.pagato ? `<p class="notac"><b>Già pagati ${eur(o.pagato)} €, restano ${eur(o.resta)} €</b></p>` : ""}
  <div class="g g3 big"><button class="pri" data-a="invia" ${dis(o.daInviare)}>Invia comanda</button><button data-a="cassa" ${dis(o.righe.length)}>Cassa</button><button data-a="incassa" ${dis(o.righe.length)}>Incassa</button></div>
  <div class="g g3"><button data-a="preconto" ${dis(o.righe.length)}>Preconto</button><button data-a="reinvia" ${dis(o.righe.some(r => r.inviata && r.reparto_id))}>Reinvia comanda</button>${o.tipo === "sala" ? `<button data-a="spostaTavolo">Sposta tavolo</button>` : o.tipo === "asporto" ? `<button data-a="pronto" ${dis(o.righe.some(r => r.inviata) && !o.daInviare)}>Ordine pronto</button>` : ""}<button data-a="dividi" ${dis(o.righe.length)}>Dividi conto</button><button class="del" data-a="annulla">${o.tipo === "sala" ? "Annulla tavolo" : "Annulla ordine"}</button></div></section></div>`;
}
async function carica() {
  const v = S.view;
  if (v === "stat") { S.da ??= D.giorno; S.a ??= D.giorno; S.extra = await leggi(`statistiche?da=${S.da}&a=${S.a}${S.st === "date" ? "&date=1" : ""}`); }
  else if (v === "giornata") S.extra = await leggi("giornata?giorno=" + (S.gg || D.giorno));
  else if (v === "clienti") S.extra = await leggi("clienti?cerca=" + encodeURIComponent(S.cerca));
  else if (v === "imp") S.extra = { ...await leggi("storico"), sito: await leggi("sito") };
  else if (v === "stampe") S.extra = await leggi("stampe");
}
const menoGiorni = n => { const d = new Date(D.giorno + "T12:00"); d.setDate(d.getDate() - n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const conSel = f => { if (!riga()) { toast("Prima scegli un piatto"); return; } return f(S.sel); };
const A = {
  async vai(v) { D = await leggi("stato"); Object.assign(S, { view: v, ord: null, gg: null, unisci: null, layout: false, sposta: null, layout: false, extra: null }); await carica(); },
  cambiaSala(v) { S.sala = v; if (S.unisci) S.unisci = []; }, cat(v) { S.cat = +v; }, usc(v) { S.usc = +v; }, con() { S.senza = false; }, senza() { S.senza = true; }, mv(v) { S.mv = v; }, sel(v) { S.sel = +v; }, indietro() { S.ord = null; }, chiudi, nonSpostare() { S.sposta = null; }, layout() { S.layout = !S.layout; }, apri(v) { apriOrdine(+v); },
  async tavolo(v) {
    if (S.layout) { if (S.mosso) { S.mosso = false; return; } return dTavolo(+v); }
    if (S.unisci) { const i = S.unisci.indexOf(+v); i < 0 ? S.unisci.push(+v) : S.unisci.splice(i, 1); return; }
    const o = D.ordini.find(o => o.tavolo_id === +v);
    if (S.sposta) { await api("ordine/sposta", { ordine: S.sposta, tavolo: +v }); S.sposta = null; return toast("Tavolo spostato"); }
    if (o) return apriOrdine(o.id);
    const tv = D.tavoli.find(t => t.id === +v);
    dlg(`<h2>Tavolo ${tv.numero}${tv.uniti ? ` (uniti ${esc(tv.etichetta)})` : ""}: quanti coperti?</h2><div class="prenr"><label>Nome della prenotazione (facoltativo)<input id="pren" maxlength="30" autocomplete="off" value="${esc(D.tavoli.find(t => t.id === +v).prenotato)}"></label><button data-a="prenota" data-v="${v}">Salva nome e lascia libero</button></div><div class="g g6 big">${Array.from({ length: 30 }, (_, i) => `<button data-a="coperti" data-v="${v}:${i + 1}">${i + 1}</button>`).join("")}</div><br><button data-a="chiudi">Annulla</button>${tv.uniti ? ` <button data-a="separa_t" data-v="${v}">Separa la tavolata</button>` : ""}`);
  },
  unisci() { S.unisci = []; }, unisciNo() { S.unisci = null; },
  async unisciSi() { const r = await api("tavolo/unisci", { tavoli: S.unisci, rapporto: rapporto() }); S.unisci = null; const t = D.tavoli.find(t => t.id === r.tavolo); if (!$("#dlg").open) toast(`Tavoli ${t.etichetta} uniti: ora è il tavolo ${t.numero}${r.stampe.length ? ". Avviso stampato ai reparti" : ""}`); },
  nuovoEl() { dlg(`<h2>Cosa vuoi aggiungere?</h2><div class="g g2 big">${Object.entries(NOMI_EL).map(([k, n]) => `<button data-a="creaEl" data-v="${k}">${n}</button>`).join("")}</div><br><button data-a="chiudi">Annulla</button>`); },
  async creaEl(tipo) { const r = await api("sala/elemento", { sala: S.sala, tipo, x: 40, y: 45, w: 20, h: tipo === "zona" ? 20 : 0 }); chiudi(); if (tipo === "zona") dElemento(r.elemento); else toast("Aggiunto al centro della mappa: trascinalo dove serve"); },
  elemento(v) { if (!S.layout) return; if (S.mosso) { S.mosso = false; return; } dElemento(+v); },
  async giraEl(v) { const e = D.elementi.find(e => e.id === +v), r = rapporto(), w = Math.min(e.h / r, 100), h = Math.min(e.w * r, 100), c = (p, m) => Math.round(Math.min(Math.max(p, 0), 100 - m) * 10) / 10; await api("sala/elemento", corpoEl(e, { w, h, x: c(e.x + (e.w - w) / 2, w), y: c(e.y + (e.h - h) / 2, h) })); chiudi(); },
  async togliEl(v) { await api("sala/togliElemento", { id: +v }); chiudi(); },
  async separa_t(v) { await api("tavolo/separa", { id: +v }); if ($("#dlg").open) chiudi(); toast("Tavoli separati"); },
  nuovoTavolo: () => dTavolo(null),
  async gira(v) { const t = D.tavoli.find(t => t.id === +v), r = rapporto(), w = Math.min(t.h / r, 100), h = Math.min(t.w * r, 100), c = (p, m) => Math.round(Math.min(Math.max(p, 0), 100 - m) * 10) / 10; await api("tavolo/posizione", { id: t.id, w, h, x: c(t.x + (t.w - w) / 2, w), y: c(t.y + (t.h - h) / 2, h) }); chiudi(); },
  togliTavolo(v) { const t = D.tavoli.find(t => t.id === +v); dlg(`<h2>Eliminare il tavolo ${t.numero}?</h2><p>Sparisce dalla mappa. I conti passati restano nelle statistiche.</p><div class="g g2"><button data-a="chiudi">No, lascialo</button><button class="del" data-a="togliTavoloSi" data-v="${v}">Elimina tavolo</button></div>`); },
  async togliTavoloSi(v) { await api("tavolo/togli", { id: +v }); chiudi(); },
  async scambia() { await api("tavolo/salva", { ...S.scambio, scambia: true }); chiudi(); toast("Numeri scambiati"); },
  categoria(v) { const c = D.categorie.find(c => c.id === +v); dlg(`<h2>${c ? "Modifica categoria" : "Nuova categoria"}</h2><form data-f="categoria"><input type="hidden" name="id" value="${c?.id ?? ""}"><label>Nome<input name="nome" required maxlength="20" autocomplete="off" value="${esc(c?.nome)}" ${c?.fissa ? "readonly" : ""}></label>${c?.fissa ? `<p class="mut">Il nome non si cambia: lo usano il programma e il collegamento con il sito.</p>` : ""}<label>Stampa in<select name="reparto">${opz(D.reparti, c?.reparto_id ?? D.reparti.find(r => r.nome === "Cucina")?.id)}</select></label><label>Colore<input type="color" name="colore" value="${esc(c?.colore || "#4a6fa5")}"></label>${btn2("Salva categoria")}</form>${c && !c.fissa ? `<br><button class="del" data-a="togliCategoria" data-v="${c.id}">Elimina categoria</button>` : ""}`); },
  async togliCategoria(v) { await api("categoria/togli", { id: +v }); chiudi(); },
  catSu: v => api("categoria/sposta", { id: +v, verso: -1 }), catGiu: v => api("categoria/sposta", { id: +v, verso: 1 }),
  async coperti(v) { const [t, c] = v.split(":").map(Number), r = await api("ordine/nuovo", { tipo: "sala", tavolo: t, coperti: c, prenotazione: $("#pren").value }); chiudi(); apriOrdine(r.ordine); },
  async prenota(v) { const n = $("#pren").value.trim(); await api("tavolo/prenota", { id: +v, nome: n }); chiudi(); toast(n ? "Tavolo prenotato: " + n : "Prenotazione tolta"); },
  nomeTavolo() { dlg(`<h2>Nome della prenotazione</h2><form data-f="nomeTavolo"><label>Nome (vuoto per toglierlo)<input name="nome" maxlength="30" autofocus autocomplete="off" value="${esc(ord().nome)}"></label>${btn2("Salva nome")}</form>`); },
  async nuovoAsporto(v) { S.asp = { ora: v, clienti: await leggi("clienti") }; dAsporto(); },
  aspLista: () => dAsporto(), aspNuovo: () => dAspNuovo($("#aspc")?.value.trim() || ""),
  aspScegli(v) {
    const c = S.asp.clienti.find(c => c.id === +v);
    dlg(`<h2>Asporto alle ${S.asp.ora}</h2><form data-f="asporto"><input type="hidden" name="cliente" value="${c.id}"><p class="scelto"><b>${esc(c.nome)}</b>${c.note ? `<br><span class="mut">${esc(c.note)}</span>` : ""}</p><label>Telefono${c.tel ? "" : " (manca: se lo scrivi resta salvato)"}<input name="tel" type="tel" maxlength="20" autocomplete="off" value="${esc(c.tel)}"></label><div class="g g3 big"><button type="button" data-a="chiudi">Annulla</button><button type="button" data-a="aspLista">Cambia cliente</button><button class="pri">Prendi ordine</button></div></form>`);
  },
  async nuovoBanco() { apriOrdine((await api("ordine/nuovo", { tipo: "banco" })).ordine); },
  async piattoIn(v) { S.senza = false; await api("riga/aggiungi", { ordine: S.ord, piatto: +v, uscita: S.usc }); },
  var: v => conSel(r => api("riga/variante", { riga: r, variante: +v, senza: S.senza })),
  nota() { const n = riga()?.varianti.find(v => v.t.startsWith("* "))?.t.slice(2); dlg(`<h2>Nota per il reparto</h2><form data-f="nota"><label>Testo (vuoto per toglierla)<input name="testo" maxlength="60" autofocus autocomplete="off" value="${esc(n)}"></label>${btn2("Salva nota")}</form>`); },
  qta: v => conSel(r => api("riga/qta", { riga: r, delta: +v })), separa: () => conSel(r => api("riga/separa", { riga: r })),
  togli: () => conSel(async r => { await api("riga/togli", { riga: r }); S.sel = null; }),
  invia: () => stampa("ordine/invia", { ordine: S.ord }, "comande", ok => { if (ok) S.sel = null; }), preconto: () => stampa("ordine/preconto", { ordine: S.ord }, "preconto"),
  incassa() { const o = ord(); if (o.tipo !== "banco" && o.daInviare) { return toast("Ci sono piatti non ancora inviati ai reparti"); } dlg(`<h2>Incassa ${eur(o.resta)} €</h2>${o.pagato ? `<p>Totale ${eur(o.totale)} €, già pagati ${eur(o.pagato)} €.</p>` : ""}<p>Ricorda lo scontrino sulla cassa Olivetti: il gestionale non lo emette.</p><div class="g g2 big"><button class="pri" data-a="pagato" data-v="Contanti">Contanti</button><button class="pri" data-a="pagato" data-v="Carta">Carta</button></div><br><button data-a="chiudi">Annulla</button>`); },
  async pagato(v) { const t = ord().resta; chiudi(); await api("ordine/incassa", { ordine: S.ord, pagamento: v, atteso: t }); S.ord = null; toast("Incassato " + eur(t) + " €"); },
  cassa: () => dCassa(),
  async togliSconto(v) { const l = scontiPuri(); l.splice(+v, 1); await api("ordine/sconti", { ordine: S.ord, sconti: l }); dCassa(); },
  cassaPreconto: () => stampa("ordine/preconto", { ordine: S.ord }, "preconto", ok => { if (!ok) dCassa(); }),
  async antStampa() { const a = S.ant; chiudi(); await api(a.azione, a.corpo); if (a.dopo) a.dopo(true); },
  antNo() { const a = S.ant; chiudi(); if (a.dopo) a.dopo(false); },
  async antSenza() { const a = S.ant; chiudi(); await api(a.azione, { ...a.corpo, senzaStampa: true }); S.sel = null; toast("Segnata come inviata, senza stampa: avvisa a voce i reparti"); },
  reinvia() { const o = ord(), rr = [...new Set(o.righe.filter(r => r.inviata && r.reparto_id).map(r => r.reparto_id))]; dlg(`<h2>Reinvia la comanda</h2><p>Esce un foglio con scritto RISTAMPA, solo con i piatti già inviati.</p><div class="g g3 big">${rr.map(r => `<button data-a="reinviaSi" data-v="${r}">${esc(rep(r))}</button>`).join("")}${rr.length > 1 ? `<button class="pri" data-a="reinviaSi" data-v="0">Tutti</button>` : ""}</div><br><button data-a="chiudi">Annulla</button>`); },
  reinviaSi(v) { chiudi(); return stampa("ordine/reinvia", { ordine: S.ord, reparto: +v || null }, "comande"); },
  modifica: () => conSel(() => { const r = riga(); dlg(`<h2>Modifica ${esc(r.nome)}</h2><form data-f="modifica"><label>Quantità<input name="qta" type="number" min="1" max="99" required value="${r.qta}"></label><label>Prezzo di un pezzo${r.varianti.some(v => v.p) ? ", varianti escluse" : ""}<input name="prezzo" inputmode="decimal" required value="${eur(r.prezzo)}"></label><p class="mut">Vale solo per questo ordine: il menu non cambia.${r.inviata && r.reparto_id ? " Se cambi la quantità, il reparto riceve un foglio con la differenza." : ""}</p>${btn2("Salva")}</form>`); }),
  libero() { dlg(`<h2>Piatto libero</h2><form data-f="libero"><label>Nome<input name="nome" required maxlength="40" autofocus autocomplete="off"></label><label>Prezzo in euro<input name="prezzo" inputmode="decimal" required autocomplete="off"></label><label>Categoria<select name="categoria">${opz(D.categorie, S.cat)}</select></label><p class="mut">Si stampa nel reparto della categoria. Non entra nel menu.</p>${btn2("Aggiungi all'ordine")}</form>`); },
  async oggi() { S.gg = null; await carica(); },
  async stampaGiornata() { await api("giornata/stampa", { giorno: S.extra.riepilogo.giorno }); },
  vediConto(v) {
    const st = v[0] === "s", o = S.extra[st ? "storici" : "chiusi"].find(o => o.id === +v.slice(1));
    dlg(`<h2>${st ? "Conto di QuickConto" : esc(nome(o)) + ", n. " + o.numero}${o.stato === "annullato" ? " (annullato)" : ""}</h2><p class="mut">${st ? o.ora || "" : `Aperto alle ${o.creato.slice(11, 16)}, chiuso alle ${o.chiuso.slice(11, 16)}`}${o.coperti ? `, ${o.coperti} coperti` : ""}</p>
    <div class="alto">${tab([["Pezzi", 1], ["Voce", 0], ["€", 1]], o.righe.map(r => st ? [r.piatto ? r.qta : "", esc(r.nome), r.piatto ? eur(r.tot) : ""] : [r.qta, esc(r.nome) + r.varianti.map(x => "<br><small>" + esc(x.t) + "</small>").join(""), eur(r.tot)]))}</div>
    ${st ? (o.sconto ? `<div class="sconto">Sconto<span>−${eur(o.sconto)} €</span></div>` : "") : o.sconti.map(s => `<div class="sconto">${testoSconto(s)}<span>−${eur(s.importo)} €</span></div>`).join("")}<div class="tot">Totale<span>${eur(o.totale)} €</span></div>
    ${st || o.stato === "annullato" ? "" : `<p>${o.pagamenti.length ? "Diviso: " + o.pagamenti.map(p => `${eur(p.importo)} € ${esc(p.metodo)}`).join(", ") : esc(o.pagamento)}</p>`}<button data-a="chiudi">Chiudi</button>`);
  },
  async chiusura() {
    D = await leggi("stato"); const os = D.ordini;
    dlg(`<h2>Chiusura del ${dataIt(D.giorno)}</h2>${os.length ? `<p class="notac"><b>Attenzione: ${os.length === 1 ? "1 ordine è ancora aperto" : os.length + " ordini sono ancora aperti"}.</b> Scegli per ognuno come chiuderlo. Dopo non si può tornare indietro.</p>` : `<p>Tutti gli ordini sono chiusi.</p>`}
    <form data-f="chiusura"><div class="alto">${os.length ? `<table><tr><th>Ordine</th><th class="n">Da pagare €</th><th>Come si chiude</th></tr>${os.map(o => `<tr><td>${esc(nome(o))}${o.giorno !== D.giorno ? "<br>del " + dataIt(o.giorno) : ""}${o.daInviare && o.tipo !== "banco" ? `<br><span class="err">piatti non inviati</span>` : ""}</td><td class="n">${eur(o.resta)}<input type="hidden" name="a${o.id}" value="${o.resta}"></td><td><select name="s${o.id}" required aria-label="Chiusura di ${esc(nome(o))}"><option value="">Scegli...</option><option value="Contanti">Pagato in contanti</option><option value="Carta">Pagato con carta</option><option value="annulla">Annulla, non pagato</option></select></td></tr>`).join("")}</table>` : ""}</div><p class="mut">"Senza stampare": non esce nessun foglio, nemmeno gli annulli ai reparti. Il riepilogo si può stampare anche dopo.<br>La chiusura fiscale si fa a parte, sulla cassa Olivetti.</p><div class="g g3 big"><button type="button" data-a="chiudi">Annulla</button><button name="stampa" value="no">Chiudi senza stampare</button><button class="pri" name="stampa" value="si">Chiudi e stampa</button></div></form>`);
  },
  dividi() { const o = ord(); if (o.tipo !== "banco" && o.daInviare) return toast("Ci sono piatti non ancora inviati ai reparti"); S.div = { modo: "piatti", n: Math.max(2, o.coperti - o.pagamenti.length), sel: {} }; dDividi(); },
  divModo(v) { S.div.modo = v; dDividi(); },
  divN(v) { S.div.n = Math.min(99, Math.max(1, S.div.n + +v)); dDividi(); },
  divPiu(v) { const r = ord().righe.find(r => r.id === +v), q = S.div.sel[v] || 0; if (q < r.qta - r.pagate) S.div.sel[v] = q + 1; dDividi(); },
  divMeno(v) { if (S.div.sel[v] > 1) S.div.sel[v]--; else delete S.div.sel[v]; dDividi(); },
  divStampa() { const p = parteScelta(); return stampa("ordine/preconto", { ordine: S.ord, ...(p.righe ? { righe: p.righe } : { importo: p.importo }) }, "preconto", () => { if (!$("#dlg").open) dDividi(); }); },
  async divPaga(v) {
    const [m, resta, importo] = v.split("|"), p = parteScelta(), r = await api("ordine/paga", { ordine: S.ord, pagamento: m, ...p, importo: +importo, resta: +resta });
    if (r.finito) { chiudi(); S.ord = null; return toast("Conto diviso saldato"); }
    S.div.sel = {}; S.div.n = Math.max(1, S.div.n - 1); dDividi();
  },
  async storna(v) { await api("pagamento/storna", { id: +v }); if (S.div.modo === "uguali") S.div.n++; dDividi(); },
  async pronto() { await api("ordine/pronto", { ordine: S.ord }); S.ord = null; }, spostaTavolo() { S.sposta = S.ord; S.ord = null; S.view = "sala"; },
  annulla() { const o = ord(); dlg(`<h2>${o.tipo === "sala" ? "Annullare il tavolo?" : "Annullare l'ordine?"}</h2><p>${esc(nome(o))}, ${eur(o.totale)} €. I reparti ricevono un foglio di annullo.</p><div class="g g2"><button data-a="chiudi">No, torna all'ordine</button><button class="del" data-a="annullaSi">Annulla l'ordine</button></div>`); },
  async annullaSi() { chiudi(); await api("ordine/annulla", { ordine: S.ord }); S.ord = null; },
  async stTab(v) { S.st = v; await carica(); },
  async periodo(v) { S.a = v === "1" ? menoGiorni(1) : D.giorno; S.da = v === "t" ? "2000-01-01" : v === "y" ? D.giorno.slice(0, 5) + "01-01" : v === "m" ? D.giorno.slice(0, 8) + "01" : v === "7" ? menoGiorni(6) : S.a; await carica(); },
  piatto(v) { const p = D.piatti.find(p => p.id === +v); dlg(`<h2>${p ? "Modifica piatto" : "Nuovo piatto"}</h2><form data-f="piatto"><input type="hidden" name="id" value="${p?.id ?? ""}"><label>Nome<input name="nome" required maxlength="40" value="${esc(p?.nome)}"></label><label>Prezzo in euro<input name="prezzo" required inputmode="decimal" value="${p ? eur(p.prezzo) : ""}"></label><label>Categoria<select name="categoria">${opz(D.categorie, p?.categoria_id)}</select></label><label>Stampa in<select name="reparto"><option value="">Come la categoria</option>${opz(D.reparti, p?.reparto_id)}</select></label>${btn2("Salva piatto")}</form>${p ? `<br><button class="del" data-a="togliPiatto" data-v="${p.id}">Togli dal menu</button>` : ""}`); },
  async togliPiatto(v) { await api("piatto/togli", { id: +v }); chiudi(); },
  variante(v) { const p = D.varianti.find(p => p.id === +v); dlg(`<h2>${p ? "Modifica variante" : "Nuova variante"}</h2><form data-f="variante"><input type="hidden" name="id" value="${p?.id ?? ""}"><label>Nome<input name="nome" required maxlength="30" value="${esc(p?.nome)}"></label><label>Prezzo in euro<input name="prezzo" required inputmode="decimal" value="${p ? eur(p.prezzo) : ""}"></label>${btn2("Salva variante")}</form>${p ? `<br><button class="del" data-a="togliVariante" data-v="${p.id}">Togli dall'elenco</button>` : ""}`); },
  async togliVariante(v) { await api("variante/togli", { id: +v }); chiudi(); },
  reparto(v) { const r = D.reparti.find(r => r.id === +v); dlg(`<h2>${r ? "Stampante " + esc(r.nome) : "Nuovo reparto"}</h2><form data-f="reparto"><input type="hidden" name="id" value="${r?.id ?? ""}"><label>Reparto<input name="nome" required maxlength="20" value="${esc(r?.nome)}"></label><label>Collegamento<select name="tipo">${[["", "Nessuna stampante"], ["rete", "Rete (cavo LAN o Wi-Fi)"], ["windows", "USB (stampante installata in Windows)"]].map(([k, t]) => `<option value="${k}" ${r?.tipo === k ? "selected" : ""}>${t}</option>`).join("")}</select></label><div id="trovate" class="bar"><span class="mut">Cerco le stampanti installate...</span></div><label>Nome della stampante in Windows, oppure indirizzo IP<input name="indirizzo" maxlength="120" autocomplete="off" value="${esc(r?.indirizzo)}"></label><label>Porta di rete (di solito 9100)<input name="porta" type="number" min="1" max="65535" required value="${r?.porta ?? 9100}"></label>${btn2("Salva stampante")}</form>`);
    const t = $("#trovate"); // arriva dopo, senza bloccare la finestra
    leggi("stampanti-windows").catch(() => []).then(l => { if (t.isConnected) t.innerHTML = l.length ? `<span class="mut">Trovate su questo PC, tocca quella giusta:</span>` + l.map(n => `<button type="button" data-a="scegliStampante" data-v="${esc(n)}">${esc(n)}</button>`).join("") : `<span class="mut">Nessuna stampante trovata in Windows.</span>`; });
  },
  scegliStampante(v) { const f = $("#dlg form"); f.elements.tipo.value = "windows"; f.elements.indirizzo.value = v; },
  async provaStampa(v) { await api("reparto/prova", { id: +v }); setTimeout(() => passo(async () => { if (S.view === "stampe") { D = await leggi("stato"); await carica(); } }), 1500); },
  vediStampa(v) { const s = S.extra.find(s => s.id === +v); fogli(s.titolo, [s]); },
  async ristampa(v) { await api("stampa/ripeti", { id: +v }); await carica(); }, async archivia(v) { await api("stampa/archivia", { id: +v }); await carica(); },
  cliente(v) { const c = S.extra.find(c => c.id === +v); dlg(`<h2>Cliente</h2><form data-f="cliente"><input type="hidden" name="id" value="${c.id}"><label>Nome<input name="nome" required maxlength="40" value="${esc(c.nome)}"></label><label>Telefono<input name="tel" maxlength="20" value="${esc(c.tel)}"></label><label>Note<input name="note" maxlength="200" value="${esc(c.note)}"></label>${btn2("Salva cliente")}</form><br><button class="del" data-a="eliminaCliente" data-v="${c.id}">Elimina i dati del cliente</button>`); },
  async eliminaCliente(v) { await api("cliente/elimina", { id: +v }); chiudi(); await carica(); },
  togliStorico() { dlg(`<h2>Togliere le statistiche importate?</h2><p>Gli ordini di questo programma restano. Potrai importare di nuovo il backup.</p><div class="g g2"><button data-a="chiudi">Annulla</button><button class="del" data-a="togliStoricoSi">Togli i dati</button></div>`); },
  async togliStoricoSi() { await api("storico/togli"); chiudi(); await carica(); },
  richiesta(v) {
    const r = trovaRich(v); if (!r) return toast("La richiesta non c'è più"); const nuova = D.sito.nuove.includes(r), oggi = r.giorno === D.giorno;
    dlg(`<h2>${esc(r.nome)}, ${quando(r)} alle ${r.ora}</h2><p>${r.tel ? `Tel. ${esc(r.tel)}. <a href="${esc(whatsapp(r))}" target="_blank" rel="noopener">Apri la chat WhatsApp</a>` : ""}</p>${r.prova ? `<p class="mut">Ordine di prova fatto da chi è entrato nell'admin.</p>` : ""}
    <ul class="voci">${r.righe.map(x => `<li><b>${x.qta} ${esc(x.nome)}</b> ${eur(x.qta * (x.prezzo + x.varianti.reduce((s, y) => s + y.p, 0)))} €${x.varianti.map(y => `<br>${esc(y.t)}`).join("")}${x.avvisi.map(y => `<br><span class="err">${esc(y)}</span>`).join("")}</li>`).join("")}</ul>${r.note ? `<p class="notac"><b>Nota del cliente:</b> ${esc(r.note)}</p>` : ""}
    <p><b>Totale ${eur(r.calcolato)} €</b>${r.calcolato !== r.totale ? `. <span class="err">Sul sito il cliente ha visto ${eur(r.totale)} €</span>` : ""}</p>
    ${nuova ? `<p class="mut">Accetta solo dopo aver visto il messaggio su WhatsApp: il sito non sa se il cliente l'ha inviato davvero.</p><form data-f="accetta"><input type="hidden" name="id" value="${esc(r.id)}"><input type="hidden" name="creata" value="${esc(r.creata)}"><label>Orario di ritiro<input name="ora" type="time" required value="${r.ora}"></label><button class="pri">${oggi ? "Accetta e apri l'ordine" : "Accetta per il " + dataIt(r.giorno).slice(0, 5)}</button></form><br>` : `<p class="mut">Entrerà da solo nell'asporto il giorno del ritiro.</p>`}
    <div class="g g2"><button data-a="chiudi">Chiudi</button><button class="del" data-a="rifiuta" data-v="${esc(r.id)}">${nuova ? "Rifiuta" : "Annulla l'ordine"}</button></div>`);
  },
  async rifiuta(v) { await api("sito/rifiuta", { id: v }); dlg(`<h2>Ordine tolto</h2><p>Sul sito risulta annullato. Il cliente non riceve nessun avviso: scrivigli tu su WhatsApp.</p><button class="pri" data-a="chiudi">Ho capito</button>`); },
  async piattiSito() {
    const l = await leggi("sito/piatti"), pp = [...D.piatti].sort((a, b) => a.nome.localeCompare(b.nome)), nuovi = l.filter(m => m.scelta === "nuovo").length;
    const riga = m => `<tr><td>${esc(m.nome)}${m.online ? "" : `<br><span class="mut">spento sul sito: sparisce anche qui</span>`}</td><td class="n">${eur(m.prezzo)}${m.prima !== null && m.prima !== m.prezzo ? `<br><span class="err">qui era ${eur(m.prima)}</span>` : ""}</td><td><select name="${esc(m.chiave)}" aria-label="Piatto per ${esc(m.nome)}"><option value="nuovo" ${m.scelta === "nuovo" ? "selected" : ""}>+ Aggiungi come nuovo</option><option value="no" ${m.scelta === "no" ? "selected" : ""}>Non usare</option>${m.piatto && !pp.some(p => String(p.id) === m.scelta) ? `<option value="${m.scelta}" selected>${esc(m.piatto)} (spento)</option>` : ""}${pp.map(p => `<option value="${p.id}" ${String(p.id) === m.scelta ? "selected" : ""}>${esc(p.nome)}</option>`).join("")}</select></td></tr>`;
    dlg(`<h2>Abbina i piatti del sito</h2><p>${l.length - nuovi} piatti riconosciuti, ${nuovi} da controllare (in alto). Il prezzo del sito sostituisce quello del programma; nome breve e reparto di stampa restano i tuoi. I piatti che esistono solo nel programma non vengono toccati.</p><form data-f="piattiSito"><div class="scroll alto"><table><tr><th>Sul sito</th><th class="n">Prezzo €</th><th>Nel programma</th></tr>${[...l].sort((a, b) => (b.scelta === "nuovo") - (a.scelta === "nuovo")).map(riga).join("")}</table></div>${btn2("Conferma abbinamento")}</form>`);
  },
  async aggiornaSito() { try { await api("sito/aggiorna"); toast("Aggiornato dal sito"); } finally { await carica(); } },
  scollegaSito() { dlg(`<h2>Scollegare il sito?</h2><p>I piatti restano come sono adesso. Gli ordini del sito non arrivano più qui: per riprendere servono di nuovo la chiave e l'abbinamento.</p><div class="g g2"><button data-a="chiudi">Annulla</button><button class="del" data-a="scollegaSitoSi">Scollega</button></div>`); },
  async scollegaSitoSi() { await api("sito/scollega"); chiudi(); await carica(); },
  async backup() { const r = await api("backup"); toast("Backup salvato: " + r.file); }
};
// Finestra "Dividi conto": una parte alla volta, finche' non resta nulla da pagare.
function parteScelta() {
  const o = ord(), d = S.div;
  if (d.modo === "uguali") return { importo: Math.round(o.resta / d.n) };
  const righe = Object.entries(d.sel).map(([id, qta]) => ({ id: +id, qta }));
  const lordo = righe.reduce((s, x) => { const r = o.righe.find(r => r.id === x.id); return s + r.tot / r.qta * x.qta; }, 0);
  const tutto = o.righe.every(r => r.qta - r.pagate === (d.sel[r.id] || 0)); // stessa regola del server: chi prende tutto salda il resto
  return { righe, importo: !righe.length ? 0 : tutto ? o.resta : Math.round(lordo * o.totale / (o.lordo || 1)) };
}
function dDividi() {
  const o = ord(), d = S.div, p = parteScelta(), su = $("#dlg .alto")?.scrollTop || 0, dis = p.importo > 0 ? "" : "disabled", v = m => `${m}|${o.resta}|${p.importo}`;
  dlg(`<h2>Dividi ${esc(nome(o))}: restano ${eur(o.resta)} €${o.pagato ? ` di ${eur(o.totale)} €` : ""}</h2>
    <div class="g g2"><button data-a="divModo" data-v="piatti" class="${d.modo === "piatti" ? "on" : ""}">Per piatti</button><button data-a="divModo" data-v="uguali" class="${d.modo === "uguali" ? "on" : ""}">Parti uguali</button></div>
    ${d.modo === "piatti" ? `<p class="mut">Tocca i piatti che paga questa persona, un tocco per pezzo.</p><div class="alto divl">${o.righe.filter(r => r.qta > r.pagate).map(r => { const q = d.sel[r.id] || 0; return `<div class="${q ? "scelta" : ""}"><button data-a="divPiu" data-v="${r.id}"><b>${q} di ${r.qta - r.pagate}</b><span>${esc(r.nome)}${r.varianti.length ? `<small>${esc(r.varianti.map(x => x.t).join(", "))}</small>` : ""}</span><span>${eur(r.tot / r.qta)}</span></button><button data-a="divMeno" data-v="${r.id}" aria-label="Togli un pezzo di ${esc(r.nome)}" ${q ? "" : "disabled"}>−</button></div>`; }).join("")}</div>`
      : `<p class="mut">Quante persone devono ancora pagare?</p><div class="g g3 big"><button data-a="divN" data-v="-1" aria-label="Una persona in meno">−</button><b class="divn">${d.n}</b><button data-a="divN" data-v="1" aria-label="Una persona in più">+</button></div>`}
    <div class="tot">Questa parte<span>${eur(p.importo)} €</span></div>${o.sconto ? `<p class="mut">Lo sconto è già ripartito sulle parti.</p>` : ""}
    <div class="g g3 big"><button data-a="divStampa" ${dis}>Stampa parte</button><button class="pri" data-a="divPaga" data-v="${v("Contanti")}" ${dis}>Contanti</button><button class="pri" data-a="divPaga" data-v="${v("Carta")}" ${dis}>Carta</button></div>
    ${o.pagamenti.length ? `<h3>Già pagati</h3>${o.pagamenti.map(x => `<div class="bar">${eur(x.importo)} € ${esc(x.metodo)}, ore ${x.creato.slice(11, 16)}<button class="del push" data-a="storna" data-v="${x.id}">Storna</button></div>`).join("")}` : ""}
    <p class="mut">Lo scontrino di ogni parte va fatto sulla cassa Olivetti.</p><button data-a="chiudi">Chiudi</button>`);
  const l = $("#dlg .alto"); if (l) l.scrollTop = su;
}
const F = {
  async asporto(x) {
    const nome = [x.nome, x.cognome].map(s => (s || "").trim()).filter(Boolean).join(" ");
    const r = await api("ordine/nuovo", { tipo: "asporto", ora: S.asp.ora, tel: x.tel, ...(x.cliente ? { cliente: +x.cliente } : { nome }) }); chiudi(); apriOrdine(r.ordine);
  },
  async tavolo(x) {
    const id = +x.id || null, b = { id, numero: +x.numero, sala: x.sala.trim() }, t = D.tavoli.find(t => t.id === id), altro = D.tavoli.find(t => t.numero === b.numero && t.id !== id);
    if (t && altro && !altro.uniti) { S.scambio = b; return dlg(`<h2>Il tavolo ${b.numero} esiste già</h2><p>Vuoi scambiare i numeri? Questo diventa il ${b.numero} e l'altro diventa il ${t.numero}.</p><div class="g g2"><button data-a="chiudi">Annulla</button><button class="pri" data-a="scambia">Scambia i numeri</button></div>`); }
    await api("tavolo/salva", { ...b, ...(t ? {} : postoLibero(b.sala)) }); S.sala = D.tavoli.find(t => t.numero === b.numero).sala; chiudi();
  },
  async elemento(x) { const e = D.elementi.find(e => e.id === +x.id); await api("sala/elemento", corpoEl(e, { testo: x.testo })); chiudi(); },
  async categoria(x) { await api("categoria/salva", { id: +x.id || null, nome: x.nome, colore: x.colore, reparto: +x.reparto }); chiudi(); },
  async nomeTavolo(x) { await api("ordine/nome", { ordine: S.ord, nome: x.nome }); chiudi(); },
  async sconto(x) { await api("ordine/sconti", { ordine: S.ord, sconti: [...scontiPuri(), { tipo: x.tipo, valore: cent(x.valore), nome: x.nome }] }); dCassa(); },
  async modifica(x) { await api("riga/modifica", { riga: S.sel, qta: +x.qta, prezzo: cent(x.prezzo) }); if (!$("#dlg .papers")) chiudi(); },
  async libero(x) { await api("riga/libera", { ordine: S.ord, nome: x.nome, prezzo: cent(x.prezzo), categoria: +x.categoria, uscita: S.usc }); chiudi(); },
  async chiusura({ stampa: come, ...x }) {
    const scelte = {}, attesi = {}; for (const [k, v] of Object.entries(x)) (k[0] === "s" ? scelte : attesi)[k.slice(1)] = k[0] === "s" ? v : +v;
    const r = (await api("giornata/chiudi", { scelte, attesi, stampa: come !== "no" })).riepilogo; await carica();
    dlg(`<h2>Giornata chiusa</h2><div class="tot">Incasso<span>${eurM(r.tot)} €</span></div><p>Contanti ${eurM(r.metodi.Contanti)} €, carta ${eurM(r.metodi.Carta)} €. Conti ${r.n}, coperti ${r.cop}, annullati ${r.annullati.n}, sconti ${eurM(r.sconti)} €.</p><p class="mut">${come === "no" ? "Non è stato stampato nulla. Il riepilogo si stampa" : "Il riepilogo si ristampa"} quando vuoi dalla pagina Giornata.</p><button class="pri" data-a="chiudi">Ho finito</button>`);
  },
  async nota(x) { await api("riga/nota", { riga: S.sel, testo: x.testo }); chiudi(); },
  async piatto(x) { await api("piatto/salva", { id: +x.id || null, nome: x.nome, prezzo: cent(x.prezzo), categoria: +x.categoria, reparto: +x.reparto || null }); chiudi(); },
  async variante(x) { await api("variante/salva", { id: +x.id || null, nome: x.nome, prezzo: cent(x.prezzo) }); chiudi(); },
  async reparto(x) { await api("reparto/salva", { ...x, id: +x.id || null, porta: +x.porta }); chiudi(); },
  async cliente(x) { await api("cliente/salva", { ...x, id: +x.id }); chiudi(); await carica(); },
  async sito(x) { await api("sito/configura", x); await carica(); if (!S.extra.sito.collegato) await A.piattiSito(); else toast("Collegamento salvato"); },
  async piattiSito(x) { await api("sito/collega", { scelte: x }); chiudi(); await carica(); toast("Piatti abbinati"); },
  async accetta(x) {
    const r = trovaRich(x.id), y = await api("sito/accetta", x); if (y.ordine) apriOrdine(y.ordine); if (!r) return chiudi();
    dlg(`<h2>Ordine accettato</h2><p>${y.ordine ? "Controllalo e tocca <b>Invia comanda</b>: ai reparti non è ancora stato stampato nulla." : "Entrerà da solo nell'asporto il giorno del ritiro."}</p><p>Il cliente aspetta la conferma:</p><div class="g g2 big"><button data-a="chiudi">Chiudi</button><a class="btn pri" data-a="chiudi" href="${esc(whatsapp(r, x.ora))}" target="_blank" rel="noopener">Conferma su WhatsApp</a></div>`);
  },
  async imp(x) { await api("impostazioni/salva", { ...x, coperto: cent(x.coperto), asporto_passo: +x.asporto_passo, reparto_conto: +x.reparto_conto }); toast("Impostazioni salvate"); }
};
const C = {
  async piattocat(v, e) { await api("piatto/categoria", { id: +e.dataset.v, categoria: +v }); const p = D.piatti.find(p => p.id === +e.dataset.v), c = D.categorie.find(c => c.id === +v); toast(`${p.nome}: ora in ${c.nome}, stampa in ${rep(p.reparto_id || c.reparto_id)}`); },
  stc(v) { S.stc = v; }, stq(v) { S.stq = v; },
  async giorno(v) { if (v) { S.gg = v; await carica(); } },
  async da(v) { if (v) { S.da = v; await carica(); } }, async a(v) { if (v) { S.a = v; await carica(); } }, async cerca(v) { S.cerca = v; await carica(); },
  async importa(v, e) {
    const f = e.files[0]; if (!f) return; toast("Leggo il backup...");
    const r = await fetch("/api/importa", { method: "POST", headers: { "content-type": "application/zip" }, body: f }), j = await r.json(); if (!r.ok) throw Error(j.errore);
    await carica(); toast(`Importati ${j.anni.reduce((s, y) => s + y.n, 0)} conti. Clienti: ${j.clienti.nuovi} nuovi su ${j.clienti.letti}`);
  },
  catrep: (v, e) => api("categoria/reparto", { id: +e.dataset.v, reparto: +v })
};
// Un'azione alla volta, nell'ordine dei tocchi: battendo veloce non si perde nulla.
let catena = Promise.resolve();
function passo(f) { catena = catena.then(async () => { try { await f(); } catch (e) { toast(e instanceof TypeError ? "Il gestionale non risponde: controlla la finestra nera" : e.message); if (e instanceof TypeError) console.error(e); } if (D) disegna(); }); return catena; }
document.addEventListener("click", e => { const b = e.target.closest("[data-a]"); if (!b || b.disabled) return; $("#toast").textContent = ""; passo(() => A[b.dataset.a](b.dataset.v)); });
document.addEventListener("submit", e => { e.preventDefault(); const x = Object.fromEntries(new FormData(e.target, e.submitter)); passo(() => F[e.target.dataset.f](x)); });
document.addEventListener("input", e => { if (e.target.id === "aspc") cercaAsporto(e.target.value).catch(() => {}); });
document.addEventListener("change", e => { const k = e.target.dataset.c; if (k) passo(() => C[k](e.target.value, e.target)); });
document.addEventListener("pointerdown", e => {
  const b = S.layout && e.target.closest(".tav,.el"); if (!b) return; e.preventDefault(); b.setPointerCapture(e.pointerId);
  const el = b.classList.contains("el"), m = $(".map").getBoundingClientRect(), t = (el ? D.elementi : D.tavoli).find(t => t.id === +b.dataset.v), dx = e.clientX, dy = e.clientY, q = b.getBoundingClientRect(), vs = el ? verso(t) : "";
  const ang = (vs === "v" || q.right - dx < 22) && (vs === "o" || q.bottom - dy < 22), minW = el ? 2 : 3, minH = el ? 2 : 5; let x = t.x, y = t.y, w = t.w, h = t.h; S.mosso = false;
  const lim = (v, max) => Math.round(Math.min(Math.max(v, 0), Math.max(max, 0)) * 10) / 10;
  // Calamita: bordi e centro si agganciano a quelli degli altri elementi entro 6 pixel.
  const vicini = [...D.tavoli, ...D.elementi].filter(o => o !== t && o.sala === t.sala);
  const aggancia = (p, mis, k, km, px) => { let m = 6 / px * 100, r = p; for (const o of vicini) for (const a of [o[k], o[k] + o[km] / 2, o[k] + o[km]]) for (const f of [0, mis / 2, mis]) { const d = Math.abs(a - p - f); if (d < m) { m = d; r = a - f; } } return r; };
  b.onpointermove = v => { if (!S.mosso && Math.hypot(v.clientX - dx, v.clientY - dy) < 5) return; S.mosso = true;
    const sx = (v.clientX - dx) / m.width * 100, sy = (v.clientY - dy) / m.height * 100;
    if (ang) { if (vs !== "v") { w = Math.max(lim(t.w + sx, 100 - t.x), minW); b.style.width = w + "%"; } if (vs !== "o") { h = Math.max(lim(t.h + sy, 100 - t.y), minH); b.style.height = h + "%"; } return; }
    x = lim(aggancia(t.x + sx, t.w, "x", "w", m.width), 100 - t.w); y = lim(aggancia(t.y + sy, t.h, "y", "h", m.height), 100 - t.h); b.style.left = x + "%"; b.style.top = y + "%"; };
  b.onpointerup = () => { b.onpointermove = b.onpointerup = null; if (S.mosso) passo(() => el ? api("sala/elemento", corpoEl(t, { x, y, w, h })) : api("tavolo/posizione", { id: t.id, x, y, w, h })); };
});
setInterval(async () => { try {
    const v = await leggi("avvisi"); if (!D) return; D.problemi = v.problemi; D.avvisiSito = v.sito;
    if (v.sito.nuove.some(id => !sentiti.has(id))) suona(); v.sito.nuove.forEach(id => sentiti.add(id)); avviso();
    // Ridisegna solo dove non si sta scrivendo in un modulo.
    if (v.sito.versione !== D.sito.versione && !$("#dlg").open && (S.ord || ["sala", "asporto", "banco"].includes(S.view))) passo(async () => { D = await leggi("stato"); });
  } catch { $("#avviso").textContent = "Il gestionale non risponde: controlla la finestra nera"; $("#avviso").dataset.h = "?"; } }, 5000);
passo(async () => { D = await leggi("stato"); });
