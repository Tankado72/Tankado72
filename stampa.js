"use strict";
// Coda di stampa: ogni comanda resta nel database finche' la stampante non l'ha ricevuta.
const net = require("node:net"), fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const { execFile } = require("node:child_process");
const COL = 48; // caratteri per riga su carta 80 mm
const RIPROVA_PER_MS = 5 * 60e3;

// Solo ASCII: gli accenti dipendono dalla tabella caratteri della singola stampante.
const ascii = s => String(s).replace(/€/g, "EUR").replace(/([àèéìòù])(?![a-zàèéìòù])/gi, "$1'").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[^\x20-\x7e]/g, "?");
function acapo(s, n) {
  const rientro = s.match(/^ */)[0], out = [];
  while (s.length > n) { let i = s.lastIndexOf(" ", n); if (i <= rientro.length) i = n; out.push(s.slice(0, i)); s = rientro + s.slice(i).trimStart(); }
  out.push(s); return out;
}
const colonne = (a, b) => { a = ascii(a); return a.length + b.length + 1 > COL ? a.slice(0, COL - b.length - 1) + " " + b : a + " ".repeat(COL - a.length - b.length) + b; };
// Riga: [testo, dimensione] con 0 normale, 1 alta e grassetto (piatti), 2 doppia, 3 alta ma piu' piccola e senza grassetto (varianti e note)
function escpos(righe) {
  let s = "\x1b@";
  for (const [t, g = 0] of righe) for (const r of acapo(ascii(t), g === 2 ? COL / 2 : COL)) s += `\x1bM${g === 3 ? "\x01" : "\x00"}\x1d!${["\x00", "\x01", "\x11", "\x01"][g]}\x1bE${g === 1 || g === 2 ? "\x01" : "\x00"}\x1bG${g === 1 ? "\x01" : "\x00"}${r}\n`;
  return Buffer.from(s + "\x1bM\x00\x1d!\x00\x1bE\x00\x1bG\x00\n\n\n\x1dVB\x00", "latin1");
}
function viaRete(host, porta, buf) {
  return new Promise((ok, ko) => {
    let connessa = false;
    const s = net.connect({ host, port: porta });
    s.setTimeout(4000, () => s.destroy(new Error("la stampante non risponde")));
    s.on("connect", () => { connessa = true; s.end(buf); });
    s.resume();
    s.on("error", e => { e.parziale = connessa; ko(e); });
    s.on("close", err => { if (!err) ok(); });
  });
}
function powershell(args, timeout) {
  // GESTIONALE_PS serve solo ai test, per simulare Windows.
  const ps = process.env.GESTIONALE_PS || (process.platform === "win32" ? "powershell.exe" : null);
  if (!ps) return Promise.reject(Object.assign(new Error("stampanti USB disponibili solo su Windows"), { parziale: true }));
  return new Promise((ok, ko) => execFile(ps, ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(__dirname, "stampa-windows.ps1"), ...args], { timeout, windowsHide: true }, (e, out, err) =>
    // codice 2: stampante spenta, nulla e' stato inviato e si puo' riprovare
    e ? ko(Object.assign(new Error((err || "Windows non risponde").trim().split("\n")[0].trim().slice(0, 200)), { parziale: e.code !== 2 })) : ok(out)));
}
let n = 0;
async function viaWindows(nome, buf) {
  const f = path.join(os.tmpdir(), `comanda-${process.pid}-${++n}.bin`);
  fs.writeFileSync(f, buf);
  try { await powershell(["-Stampante", nome, "-File", f], 30000); } finally { fs.rmSync(f, { force: true }); }
}
const elencoWindows = async () => { try { return JSON.parse(await powershell(["-Elenco"], 15000)); } catch { return []; } };
module.exports = function coda(db, attesaMs = 10000) {
  let gira = false, ancora = false, chiusa = false;
  const segna = (id, stato, errore = "") => db.prepare("UPDATE stampe SET stato=?,errore=? WHERE id=?").run(stato, errore, id);
  async function una(j) {
    const r = db.prepare("SELECT * FROM reparti WHERE id=?").get(j.reparto_id);
    if (!r?.tipo || !r.indirizzo) return segna(j.id, "errore", "stampante non configurata");
    try {
      const b = escpos(JSON.parse(j.contenuto));
      await (r.tipo === "rete" ? viaRete(r.indirizzo, r.porta, b) : viaWindows(r.indirizzo, b));
      if (!chiusa) segna(j.id, "stampata");
      return;
    } catch (e) {
      if (chiusa) return;
      // Se la connessione c'era gia', il foglio puo' essere uscito a meta': decide la persona, niente doppioni automatici.
      if (e.parziale) segna(j.id, "errore", "da controllare: " + e.message);
      else if (Date.now() - j.creata_ms > RIPROVA_PER_MS) segna(j.id, "errore", "stampante non raggiungibile");
      else segna(j.id, "attesa", "stampante non raggiungibile, riprovo");
      return "ferma";
    }
  }
  async function avvia() {
    if (chiusa) return;
    if (gira) { ancora = true; return; }
    gira = true;
    try {
      do {
        ancora = false;
        const per = Map.groupBy(db.prepare("SELECT * FROM stampe WHERE stato='attesa' ORDER BY id").all(), j => j.reparto_id);
        // reparti in parallelo, fogli dello stesso reparto in ordine
        await Promise.all([...per.values()].map(async js => { for (const j of js) if (await una(j) === "ferma") break; }));
      } while (ancora && !chiusa);
    } finally { gira = false; }
  }
  const t = setInterval(() => avvia().catch(console.error), attesaMs);
  return { avvia: () => avvia().catch(console.error), chiudi() { chiusa = true; clearInterval(t); } };
};
Object.assign(module.exports, { COL, colonne, escpos, ascii, elencoWindows });
