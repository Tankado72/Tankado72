"use strict";
// Dati iniziali, inseriti solo alla prima apertura. Prezzi in euro, convertiti in centesimi.
const REPARTI = ["Pizzeria", "Cucina", "Brace", "Bar", "Cassa"];
const CATEGORIE = [["Pizze", "#c8452f", "Pizzeria"], ["Antipasti", "#c98a1b", "Cucina"], ["Primi", "#b9702a", "Cucina"], ["Secondi", "#8c4a2f", "Cucina"], ["Brace", "#5d3a2e", "Brace"], ["Panini", "#4d7a3a", "Cucina"], ["Dolci", "#9a5aa8", "Cucina"], ["Bevande", "#2f6fb0", "Bar"]];
const MENU = {
  Pizze: "Alifana 8|Bavarese 6|Bianca 5|Boccon Divino 2.0 10|Broccolata 9|Calzone margherita 7|Calzone Masseria Sambuco 7|Capricciosa 8.5|Casertana 9|Cetara 6|Diavola 6.5|Incontro 9|Indiavolata 9|La Matesina 9|Margherita 5|Marinara 4|Mazara 12|Nerano 9|Parmigiana 8|Pizza del Norde 8|Pizza della Masseria 7|Praga 9|4 Formaggi 7|Regina 7|Rustica 8|Selvatica 9|Torn a Surrient 9|Zi Nanninella 8|Pizza fritta mortadella 6|Montanara 6.5|Giropizza 25",
  Antipasti: "Assaggi del territorio 20|Tagliere di salumi 10|Antipasto dell'orto 10|Bruschette al pomodoro 4|Bruschette miste 6|Crostini al forno 5|Cuoppo napoletano 6|Tris di pizzini fritti 9|Patatine bacon e cheddar 5|Patatine 4",
  Primi: "Tortelloni di caciocavallo 12|Caserecce salsiccia e porcini 12",
  Secondi: "Bocconcini di maiale 16|Frittura gamberi e calamari 16|Baccalà fritto 16",
  Brace: "Menù grigliata 30|Grigliata mista 20|Tagliata di scottona 18|Cuberoll di Angus 20|Picaña alla brace 18",
  Panini: "Abbraccio 12|Americano 12|Murge 12|Simple Burger 7|Love Matese Burger 12|Fresco 9|Saporito 10|Porkmodz 10",
  Dolci: "Crostata di frutta 5|Ananas al maraschino 4|Cheesecake 6|Struffoli di nonna 6",
  Bevande: "Acqua naturale 2.5|Acqua Lete 2.5|Coca Cola 2.5|Coca Cola Zero 2.5|Fanta 2.5|Peroni 0,20 3.5|Peroni 0,40 5|Birra Karma 50 cl 8|Vino 1/4 3|Vino 1/2 5|Vino 1 litro 8|Amari 3|Limoncello 3|Grappa bianca 3|Liquori 3.5|Eulizia 3.5|Ruconcello 3.5|Nocillo 3.5"
};
// Eccezioni: piatti che escono in un reparto diverso da quello della categoria.
const ECCEZIONI = { Patatine: "Pizzeria" };
const RUOTA = "A ruota di carro";
const VARIANTI = RUOTA + " 1|Mozzarella 1|Bufala 2|Provola 1|Caciocavallo 1|Parmigiano 1|Gorgonzola 1|Ricotta 1|Salsiccia 1.5|Salame piccante 2|Salame napoletano 2|Nduja 2|Mortadella 2|Cotto 1.5|Crudo 2|Speck 2|Guanciale 1|Pancetta 1.5|Wurstel 1|Bresaola 3|Acciughe 1|Tonno 1.5|Pomodorini 1|Datterini gialli 2|Rucola 1|Insalata 1|Radicchio 1|Scarola 1|Broccoli 1|Carciofi 1|Funghi 1|Porcini 1.5|Melanzane 1|Zucchine 1|Verdure grigliate 3|Patate al forno 1|Patatine 1.5|Cipolla 1|Peperoni 1|Olive 1|Capperi 1|Mais 1|Crocchè 1.5|Pesto pistacchio 1|Tartufo 1|Miele 1|Noci 1.5|Panna 1|Basilico 0.5|Origano 0.5|Olio 0.5|Aglio 0|Pepe 0|Piccante 1";
// Posizioni lette dalla piantina attuale: x, y, larghezza, altezza in pixel dello schermo.
const POS = { 21: [78, 171, 198, 98], 22: [700, 152, 98, 98], 23: [830, 152, 98, 98], 1: [960, 152, 98, 98], 3: [1090, 152, 98, 98], 20: [25, 318, 98, 198], 15: [359, 313, 198, 98], 11: [1070, 321, 98, 98], 8: [1267, 332, 98, 98], 4: [1465, 265, 98, 98], 19: [19, 635, 98, 198], 16: [305, 585, 98, 98], 14: [531, 547, 198, 98], 10: [1069, 532, 98, 198], 7: [1322, 554, 98, 98], 13: [535, 685, 98, 98], 6: [1318, 712, 98, 98], 17: [301, 790, 98, 98], 2: [1548, 780, 98, 198], 12: [536, 841, 198, 98], 9: [1067, 830, 98, 198], 5: [1323, 913, 98, 98], 18: [19, 913, 98, 98] };
const taglia = s => { const i = s.lastIndexOf(" "); return [s.slice(0, i), Math.round(+s.slice(i + 1) * 100)]; };
const r1 = n => Math.round(n * 10) / 10;

module.exports = function seed(db) {
  const rep = {}, id = r => Number(r.lastInsertRowid);
  REPARTI.forEach(n => { rep[n] = id(db.prepare("INSERT INTO reparti(nome) VALUES(?)").run(n)); });
  CATEGORIE.forEach(([n, c, r], i) => {
    const cat = id(db.prepare("INSERT INTO categorie(nome,colore,reparto_id,ordine) VALUES(?,?,?,?)").run(n, c, rep[r], i));
    MENU[n].split("|").map(taglia).forEach(([nome, p]) => db.prepare("INSERT INTO piatti(nome,prezzo,categoria_id,reparto_id) VALUES(?,?,?,?)").run(nome, p, cat, rep[ECCEZIONI[nome]] ?? null));
  });
  VARIANTI.split("|").map(taglia).forEach(([n, p]) => db.prepare("INSERT INTO varianti(nome,prezzo,evidenza) VALUES(?,?,?)").run(n, p, n === RUOTA ? 1 : 0));
  const tav = db.prepare("INSERT INTO tavoli(numero,sala,x,y,w,h) VALUES(?,?,?,?,?,?)");
  for (const [n, [x, y, w, h]] of Object.entries(POS)) tav.run(+n, "Sala interna", r1((x - 5) / 17.17), r1((y - 150) / 8.9), r1(w / 17.17), r1(h / 8.9));
  for (let i = 0; i < 13; i++) tav.run(24 + i, "Sala fuori", 4 + (i % 5) * 19, 5 + Math.floor(i / 5) * 31, 9, 15);
  const imp = { intestazione: "IL BOCCON DIVINO", coperto: "200", asporto_da: "19:00", asporto_a: "23:05", asporto_passo: "5", reparto_conto: String(rep.Cassa) };
  for (const [k, v] of Object.entries(imp)) db.prepare("INSERT INTO impostazioni VALUES(?,?)").run(k, v);
};
