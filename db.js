"use strict";
const { DatabaseSync } = require("node:sqlite");
const fs = require("node:fs"), path = require("node:path");

const SCHEMA = `
CREATE TABLE impostazioni(chiave TEXT PRIMARY KEY, valore TEXT NOT NULL);
CREATE TABLE reparti(id INTEGER PRIMARY KEY, nome TEXT NOT NULL UNIQUE, tipo TEXT NOT NULL DEFAULT '' , indirizzo TEXT NOT NULL DEFAULT '', porta INTEGER NOT NULL DEFAULT 9100);
CREATE TABLE categorie(id INTEGER PRIMARY KEY, nome TEXT NOT NULL UNIQUE, colore TEXT NOT NULL, reparto_id INTEGER NOT NULL REFERENCES reparti(id), ordine INTEGER NOT NULL DEFAULT 0);
CREATE TABLE piatti(id INTEGER PRIMARY KEY, nome TEXT NOT NULL, prezzo INTEGER NOT NULL, categoria_id INTEGER NOT NULL REFERENCES categorie(id), reparto_id INTEGER REFERENCES reparti(id), attivo INTEGER NOT NULL DEFAULT 1);
CREATE TABLE varianti(id INTEGER PRIMARY KEY, nome TEXT NOT NULL, prezzo INTEGER NOT NULL, evidenza INTEGER NOT NULL DEFAULT 0, attivo INTEGER NOT NULL DEFAULT 1);
CREATE TABLE tavoli(id INTEGER PRIMARY KEY, numero INTEGER NOT NULL UNIQUE, sala TEXT NOT NULL, x REAL, y REAL, w REAL, h REAL);
CREATE TABLE clienti(id INTEGER PRIMARY KEY, nome TEXT NOT NULL, tel TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '');
CREATE TABLE ordini(id INTEGER PRIMARY KEY, giorno TEXT NOT NULL, numero INTEGER NOT NULL, tipo TEXT NOT NULL CHECK(tipo IN('sala','asporto','banco')),
  tavolo_id INTEGER REFERENCES tavoli(id), coperti INTEGER NOT NULL DEFAULT 0, cliente_id INTEGER REFERENCES clienti(id) ON DELETE SET NULL, ora TEXT,
  stato TEXT NOT NULL DEFAULT 'aperto' CHECK(stato IN('aperto','conto','pronto','chiuso','annullato')), pagamento TEXT, totale INTEGER, creato TEXT NOT NULL, chiuso TEXT, UNIQUE(giorno,numero));
CREATE UNIQUE INDEX un_ordine_per_tavolo ON ordini(tavolo_id) WHERE tavolo_id IS NOT NULL AND stato NOT IN('chiuso','annullato');
CREATE INDEX ordini_stato ON ordini(stato);
CREATE TABLE righe(id INTEGER PRIMARY KEY, ordine_id INTEGER NOT NULL REFERENCES ordini(id), piatto_id INTEGER, nome TEXT NOT NULL, categoria TEXT, reparto_id INTEGER,
  prezzo INTEGER NOT NULL, qta INTEGER NOT NULL, uscita INTEGER NOT NULL, varianti TEXT NOT NULL DEFAULT '[]', pos REAL NOT NULL, inviata INTEGER NOT NULL DEFAULT 0, annullata INTEGER NOT NULL DEFAULT 0);
CREATE INDEX righe_ordine ON righe(ordine_id);
CREATE TABLE stampe(id INTEGER PRIMARY KEY, reparto_id INTEGER NOT NULL, titolo TEXT NOT NULL, contenuto TEXT NOT NULL, stato TEXT NOT NULL, errore TEXT NOT NULL DEFAULT '', creata TEXT NOT NULL, creata_ms INTEGER NOT NULL);
CREATE INDEX stampe_stato ON stampe(stato);
PRAGMA user_version=1;`;
// v2: conti importati dal vecchio programma, tenuti separati dagli ordini veri
const SCHEMA2 = `
CREATE TABLE storico_conti(id INTEGER PRIMARY KEY, giorno TEXT NOT NULL, ora TEXT, tipo TEXT NOT NULL, coperti INTEGER NOT NULL, totale INTEGER NOT NULL, sconto INTEGER NOT NULL);
CREATE INDEX storico_giorno ON storico_conti(giorno);
CREATE TABLE storico_righe(conto_id INTEGER NOT NULL REFERENCES storico_conti(id) ON DELETE CASCADE, piatto INTEGER NOT NULL, nome TEXT NOT NULL, categoria TEXT, qta REAL NOT NULL, tot INTEGER NOT NULL);
CREATE INDEX storico_righe_conto ON storico_righe(conto_id);
PRAGMA user_version=2;`;
// v3: collegamento con il sito
const SCHEMA3 = `
ALTER TABLE ordini ADD COLUMN note TEXT NOT NULL DEFAULT '';
CREATE TABLE sito_piatti(chiave TEXT PRIMARY KEY, nome TEXT NOT NULL, categoria TEXT NOT NULL, sezione TEXT NOT NULL, prezzo INTEGER NOT NULL, online INTEGER NOT NULL, piatto_id INTEGER REFERENCES piatti(id), ruota INTEGER NOT NULL DEFAULT 0);
CREATE TABLE sito_richieste(id TEXT PRIMARY KEY, giorno TEXT NOT NULL, ora TEXT NOT NULL, stato TEXT NOT NULL, dati TEXT NOT NULL, ordine_id INTEGER REFERENCES ordini(id), invio TEXT NOT NULL DEFAULT '');
CREATE TABLE sito_log(id INTEGER PRIMARY KEY, quando TEXT NOT NULL, testo TEXT NOT NULL);
PRAGMA user_version=3;`;
// v4: conto diviso. Un ordine ha righe qui solo se e' stato pagato in piu' volte.
const SCHEMA4 = `
CREATE TABLE pagamenti(id INTEGER PRIMARY KEY, ordine_id INTEGER NOT NULL REFERENCES ordini(id), importo INTEGER NOT NULL, metodo TEXT NOT NULL, righe TEXT NOT NULL DEFAULT '[]', creato TEXT NOT NULL);
CREATE INDEX pagamenti_ordine ON pagamenti(ordine_id);
PRAGMA user_version=4;`;
// v5: sconti sul conto e categoria dei menu a prezzo fisso
const SCHEMA5 = `
ALTER TABLE ordini ADD COLUMN sconti TEXT NOT NULL DEFAULT '[]';
ALTER TABLE ordini ADD COLUMN sconto INTEGER NOT NULL DEFAULT 0;
PRAGMA user_version=5;`;
// Il numero nel nome e' quanto paga il cliente: il prezzo e' piu' basso perche' il coperto si aggiunge all'ordine.
const MENU_FISSI = [["MENÙ 50", 4800], ["MENÙ 45", 4300], ["MENÙ 40", 3800], ["MENÙ 35", 3300], ["MENÙ 30", 2800]];
function menuFissi(db) {
  const rep = n => db.prepare("SELECT id FROM reparti ORDER BY nome=? DESC,id LIMIT 1").get(n).id, pizzeria = rep("Pizzeria");
  db.prepare("INSERT OR IGNORE INTO categorie(nome,colore,reparto_id,ordine) VALUES('MENU','#2f7d7a',?,99)").run(rep("Cucina"));
  const cat = db.prepare("SELECT id FROM categorie WHERE nome='MENU'").get().id;
  const c = db.prepare("SELECT nome FROM piatti WHERE categoria_id=? AND attivo=1").all(cat).map(p => p.nome);
  for (const [n, p] of MENU_FISSI) if (!c.includes(n)) db.prepare("INSERT INTO piatti(nome,prezzo,categoria_id) VALUES(?,?,?)").run(n, p, cat);
  // La Giropizza che c'e' gia' si sposta, cosi' resta abbinata al sito e non ce ne sono due.
  const g = db.prepare("SELECT id FROM piatti WHERE nome='Giropizza' COLLATE NOCASE ORDER BY attivo DESC,id LIMIT 1").get();
  if (g) db.prepare("UPDATE piatti SET nome='GIROPIZZA',prezzo=2300,categoria_id=?,reparto_id=COALESCE(reparto_id,?),attivo=1 WHERE id=?").run(cat, pizzeria, g.id);
  else db.prepare("INSERT INTO piatti(nome,prezzo,categoria_id,reparto_id) VALUES('GIROPIZZA',2300,?,?)").run(cat, pizzeria);
}
// v6: anche il Menu' grigliata e' a prezzo fisso, 30 con il coperto. Continua a stampare in Brace.
function menuGrigliata(db) {
  const cat = db.prepare("SELECT id FROM categorie WHERE nome='MENU'").get().id, brace = db.prepare("SELECT id FROM reparti ORDER BY nome='Brace' DESC,id LIMIT 1").get().id;
  const g = db.prepare("SELECT id FROM piatti WHERE nome='Menù grigliata' COLLATE NOCASE ORDER BY attivo DESC,id LIMIT 1").get();
  if (g) db.prepare("UPDATE piatti SET prezzo=2800,reparto_id=COALESCE(reparto_id,(SELECT reparto_id FROM categorie WHERE id=categoria_id)),categoria_id=? WHERE id=?").run(cat, g.id);
  else db.prepare("INSERT INTO piatti(nome,prezzo,categoria_id,reparto_id) VALUES('Menù grigliata',2800,?,?)").run(cat, brace);
}
// v7: nome della prenotazione (sul tavolo per la serata, poi sull'ordine) e anteprima di stampa
const SCHEMA7 = `
ALTER TABLE ordini ADD COLUMN nome TEXT NOT NULL DEFAULT '';
ALTER TABLE tavoli ADD COLUMN pren_nome TEXT NOT NULL DEFAULT '';
ALTER TABLE tavoli ADD COLUMN pren_giorno TEXT NOT NULL DEFAULT '';
INSERT OR IGNORE INTO impostazioni VALUES('anteprima','tutto');
PRAGMA user_version=7;`;
// v8: categoria Contorni, tavoli modificabili e tavolate. Il conto chiuso conserva il numero che il tavolo aveva quella sera.
const SCHEMA8 = `
ALTER TABLE ordini ADD COLUMN tavolo_n TEXT;
UPDATE ordini SET tavolo_n=(SELECT CAST(numero AS TEXT) FROM tavoli t WHERE t.id=tavolo_id) WHERE stato IN('chiuso','annullato');
ALTER TABLE tavoli ADD COLUMN attivo INTEGER NOT NULL DEFAULT 1;
ALTER TABLE tavoli ADD COLUMN unito_a INTEGER;
ALTER TABLE tavoli ADD COLUMN unito_giorno TEXT NOT NULL DEFAULT '';
ALTER TABLE tavoli ADD COLUMN prima TEXT NOT NULL DEFAULT '';
INSERT OR IGNORE INTO impostazioni VALUES('ultimo_numero','');
PRAGMA user_version=8;`;
function contorni(db) {
  if (db.prepare("SELECT 1 FROM categorie WHERE nome='Contorni' COLLATE NOCASE").get()) return;
  const s = db.prepare("SELECT ordine FROM categorie WHERE nome='Secondi'").get()?.ordine ?? 98, r = db.prepare("SELECT id FROM reparti ORDER BY nome='Cucina' DESC,id LIMIT 1").get().id;
  db.prepare("UPDATE categorie SET ordine=ordine+1 WHERE ordine>?").run(s);
  db.prepare("INSERT INTO categorie(nome,colore,reparto_id,ordine) VALUES('Contorni','#6b8e23',?,?)").run(r, s + 1);
}
// v9: linee e divisori sulla mappa della sala; il conto ricorda quali tavoli erano uniti
const SCHEMA9 = `
ALTER TABLE ordini ADD COLUMN uniti_n TEXT;
CREATE TABLE elementi(id INTEGER PRIMARY KEY, sala TEXT NOT NULL, tipo TEXT NOT NULL, x REAL NOT NULL, y REAL NOT NULL, w REAL NOT NULL, h REAL NOT NULL, testo TEXT NOT NULL DEFAULT '');
PRAGMA user_version=9;`;

const due = n => String(n).padStart(2, "0");
const data = d => `${d.getFullYear()}-${due(d.getMonth() + 1)}-${due(d.getDate())}`;
const adesso = () => { const d = new Date(); return `${data(d)} ${due(d.getHours())}:${due(d.getMinutes())}:${due(d.getSeconds())}`; };
// La serata finisce alle 5: un conto chiuso all'una di notte appartiene al giorno prima.
const giornata = () => { const d = new Date(); d.setHours(d.getHours() - 5); return data(d); };

function apri(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(path.join(dir, "gestionale.db"));
  db.exec("PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=3000;");
  const v = () => db.prepare("PRAGMA user_version").get().user_version;
  if (v() === 0) tx(db, () => { db.exec(SCHEMA); require("./seed")(db); });
  if (v() === 1) tx(db, () => db.exec(SCHEMA2));
  if (v() === 2) tx(db, () => db.exec(SCHEMA3));
  if (v() === 3) tx(db, () => db.exec(SCHEMA4));
  if (v() === 4) tx(db, () => { db.exec(SCHEMA5); menuFissi(db); });
  if (v() === 5) tx(db, () => { menuGrigliata(db); db.exec("PRAGMA user_version=6"); });
  if (v() === 6) tx(db, () => db.exec(SCHEMA7));
  if (v() === 7) tx(db, () => { contorni(db); db.exec(SCHEMA8); });
  if (v() === 8) tx(db, () => db.exec(SCHEMA9));
  return db;
}
function tx(db, f) {
  db.exec("BEGIN IMMEDIATE");
  try { const r = f(); db.exec("COMMIT"); return r; } catch (e) { db.exec("ROLLBACK"); throw e; }
}
function backup(db, dir) {
  const d = path.join(dir, "backup"); fs.mkdirSync(d, { recursive: true });
  const f = path.join(d, "gestionale-" + adesso().replace(" ", "_").replaceAll(":", "") + ".db");
  if (!fs.existsSync(f)) db.prepare("VACUUM INTO ?").run(f);
  fs.readdirSync(d).filter(x => /^gestionale-.*\.db$/.test(x)).sort().slice(0, -60).forEach(x => fs.unlinkSync(path.join(d, x)));
  return f;
}
module.exports = { apri, tx, backup, adesso, giornata };
