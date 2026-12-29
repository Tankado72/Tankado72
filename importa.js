"use strict";
// Legge conti e clienti da un backup di QuickConto (zip con archivi dBase). Non scrive nulla.
const zlib = require("node:zlib");
const MAX = 80e6;
const dec = new TextDecoder("windows-1252");
class FormatoErrato extends Error {}
const errato = m => { throw new FormatoErrato(m); };

function zip(b) {
  let i = b.length - 22; const min = Math.max(0, i - 65535);
  while (i >= min && b.readUInt32LE(i) !== 0x06054b50) i--;
  if (i < min) errato("Il file non è un backup ZIP di QuickConto");
  const file = new Map(); let p = b.readUInt32LE(i + 16);
  for (let n = b.readUInt16LE(i + 10); n > 0; n--) {
    if (b.readUInt32LE(p) !== 0x02014b50) errato("Backup danneggiato");
    const metodo = b.readUInt16LE(p + 10), crc = b.readUInt32LE(p + 16), lung = b.readUInt32LE(p + 20), ln = b.readUInt16LE(p + 28), off = b.readUInt32LE(p + 42);
    const nome = b.toString("latin1", p + 46, p + 46 + ln).split(/[\\/]/).pop().toUpperCase();
    file.set(nome, () => {
      const q = off + 30 + b.readUInt16LE(off + 26) + b.readUInt16LE(off + 28), d = b.subarray(q, q + lung);
      const r = metodo === 0 ? d : metodo === 8 ? zlib.inflateRawSync(d, { maxOutputLength: MAX }) : errato("Backup compresso in modo non supportato");
      if (zlib.crc32(r) !== crc) errato("Backup danneggiato: " + nome);
      return r;
    });
    p += 46 + ln + b.readUInt16LE(p + 30) + b.readUInt16LE(p + 32);
  }
  return file;
}
function* dbf(b) {
  const n = b.readUInt32LE(4), testa = b.readUInt16LE(8), l = b.readUInt16LE(10), campi = {};
  for (let o = 32, pos = 1; b[o] !== 13 && o < testa; o += 32) {
    const nome = b.toString("latin1", o, o + 11).split("\0")[0], len = b[o + 16] + (b[o + 11] === 67 ? b[o + 17] * 256 : 0);
    campi[nome] = [pos, pos + len]; pos += len;
  }
  for (let i = 0; i < n; i++) {
    const r = testa + i * l; if (r + l > b.length) break;
    if (b[r] !== 42) yield (c, grezzo) => { const [x, y] = campi[c] ?? errato("Archivio con campi diversi dal previsto"); const s = dec.decode(b.subarray(r + x, r + y)); return grezzo ? s : s.replace(/\0/g, " ").trim(); };
  }
}
const cent = s => { const n = Math.round(parseFloat(s) * 100); return Number.isFinite(n) ? n : 0; };
const giornoIso = s => { const m = /^(\d\d)\/(\d\d)\/(20\d\d)$/.exec(s); return m ? `${m[3]}-${m[2]}-${m[1]}` : null; };
const ora = s => /^([01]\d|2[0-3])[0-5]\d$/.test(s) ? s.slice(0, 2) + ":" + s.slice(2) : null;
const ieri = g => { const d = new Date(g + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() - 1); return d.toISOString().slice(0, 10); };
const chiave = s => s.normalize("NFD").replace(/[\u0300-\u036f'’!.]/g, "").replace(/\s+/g, " ").trim().toUpperCase();
const frase = s => { s = s.toLowerCase().replace(/([aeiou])'(?=\s|$)/g, (_, v) => ({ a: "à", e: "è", i: "ì", o: "ò", u: "ù" })[v]); return s.charAt(0).toUpperCase() + s.slice(1); };
const CATEGORIE = { "01": "Pizze", "02": "Primi", "03": "Bevande", "04": "Antipasti", "05": "Dolci", "06": "Menù completi", "07": "Panini", "08": "Secondi e contorni", "09": "Vini", 10: "Menù completi", 11: "Eventi e varie", 12: "Eventi e varie" };
const NOTE = new Set(["SEGUE", "MEDIA COTTURA", "COTTURA MEDIA", "BEN COTTA", "BEN COTTO", "AL SANGUE", ""]);
function variante(n, nota) {
  const segno = /^[+-]/.test(n) ? n[0] : "", k = chiave(n.replace(/^[+-]\s*/, ""));
  if (k === "A RUOTA DI CARRO") return "A RUOTA DI CARRO";
  if (segno === "-" || k.startsWith("SENZA ")) return "SENZA " + frase(k.replace(/^SENZA /, "").toLowerCase());
  return (nota && !segno ? "" : "+ ") + frase(n.replace(/^[+]\s*/, "").replace(/!$/, ""));
}
// L'anagrafica e' cumulativa: basta quella dell'anno piu' recente. TYPE 1 = clienti, gli altri sono fornitori e simili.
function leggiClienti(file) {
  const f = [...file.keys()].filter(n => /^FORCL\d\d\.DBF$/.test(n)).sort().pop(); if (!f) return [];
  const r = [];
  for (const c of dbf(file.get(f)())) {
    if (c("TYPE") !== "1") continue;
    const nome = c("F1").replace(/\s+/g, " ").slice(0, 40).trim(); if (!nome) continue;
    const tel = c("TELEFONO"), cel = c("CELLULARE"), via = [c("ADDRESS"), c("NUMCIVICO")].filter(Boolean).join(" "), mail = c("EMAILPEC");
    r.push({ nome, tel: (cel || tel).slice(0, 20), note: [cel && tel && cel !== tel ? "Altro tel. " + tel : "", via, [c("ZIPCODE"), c("CITY"), c("PROV")].filter(Boolean).join(" "), mail.includes("@") ? mail : "", c("ANNOTA1")].filter(Boolean).join(", ").slice(0, 200) });
  }
  return r;
}

module.exports = function leggiBackup(buf) {
  const file = zip(buf), anni = [...file.keys()].map(n => /^POSPC(\d\d)\.DBF$/.exec(n)?.[1]).filter(Boolean).sort();
  if (!anni.length) errato("Nel file non ci sono i conti di QuickConto (POSPC)");
  const conti = [];
  for (const a of anni) {
    const ritiro = new Map();
    if (file.has(`POS00${a}.DBF`)) for (const c of dbf(file.get(`POS00${a}.DBF`)())) if (c("TIPODOC") === "TK") ritiro.set(c("IDCOMANDA"), ora(c("ORADELIV")));
    const per = new Map();
    for (const c of dbf(file.get(`POSPC${a}.DBF`)())) {
      const tipo = c("TIPODOC"), g = giornoIso(c("DATADOC")); if (!tipo || !g) continue;
      const id = c("IDCONTO"), h = ora(c("ORADOC"));
      let x = per.get(id);
      if (!x) {
        x = { giorno: g, chiuso: h, ora: tipo === "TK" ? ritiro.get(c("IDCOMANDA")) || h : h, tipo: tipo === "TK" ? "asporto" : "sala", coperti: Math.min(parseInt(c("COPERTI")) || 0, 999), totale: 0, sconto: 0, righe: [] };
        per.set(id, x); conti.push(x);
      }
      // I conti lunghi occupano piu' record e TOTALE e' ripetuto su ognuno: fa fede la somma delle righe.
      for (let i = 1; i <= 15; i++) {
        const r = c("ARTI" + String(i).padStart(2, "0"), true); if (!r.replace(/\0/g, " ").trim()) continue;
        const cat = r.slice(0, 2), cod = r.slice(2, 13), nome = r.slice(13, 53).replace(/\0/g, " ").trim(), tot = cent(r.slice(53, 66)), qta = parseFloat(r.slice(72, 78)) || 0;
        x.totale += tot;
        if (cat === "99") { x.sconto -= tot; continue; }
        if (cat === "==" || cat === "00" || cod.includes("COPERTO")) continue;
        const prec = x.righe.findLast(y => y.piatto);
        if (cod.includes("#VAR#") || cod.startsWith("-#") || NOTE.has(chiave(nome))) { if (prec) prec.tot += tot; if (/[a-z]/i.test(nome) && !NOTE.has(chiave(nome))) x.righe.push({ piatto: 0, nome: variante(nome, cod.startsWith("-#")), categoria: null, qta, tot }); }
        else x.righe.push({ piatto: 1, nome: frase(nome), categoria: CATEGORIE[cat] || "Eventi e varie", qta, tot });
      }
    }
    // QuickConto di solito tiene la data della serata anche dopo mezzanotte. Solo se e' scattata al giorno
    // dopo rispetto al conto serale precedente, il conto torna alla sua serata.
    let prec = null;
    for (const [, x] of [...per].sort((p, q) => p[0] < q[0] ? -1 : 1)) {
      if (x.chiuso && x.chiuso < "05" && prec && prec.giorno === ieri(x.giorno) && (prec.chiuso >= "18" || prec.chiuso < "05")) x.giorno = prec.giorno;
      prec = x;
    }
  }
  const validi = conti.filter(c => c.righe.length || c.totale);
  return validi.length ? { conti: validi, clienti: leggiClienti(file) } : errato("Nel backup non c'è nessun conto");
};
Object.assign(module.exports, { chiave, FormatoErrato });
