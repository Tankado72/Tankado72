<?php
/* Collegamento con il gestionale del ristorante (PC di cassa). Da caricare nella cartella principale del sito.
   Risponde solo a chi presenta la chiave creata in admin/gestionale.php. Sul sito resta solo l'impronta della chiave.
   GET  = menu, aggiunte dell'asporto e ordini da asporto da ieri in poi.
   POST = cambia lo stato di un ordine da asporto (confermata, annullata) e, se serve, l'orario di ritiro. */
header('Cache-Control: no-store'); header('X-Robots-Tag: noindex'); header('Content-Type: application/json; charset=utf-8');
date_default_timezone_set('Europe/Rome');
require_once __DIR__.'/richieste_lib.php';

function gest_esci(int $codice, array $d): void {
  http_response_code($codice); echo json_encode($d, JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE); exit;
}
$conf = tess_leggi_file(TESSERE_DIR.'/gestionale.php', []);
$chiave = (string)($_SERVER['HTTP_X_GESTIONALE_CHIAVE'] ?? '');
if (empty($conf['impronta']) || strlen($chiave) !== 48 || !hash_equals((string)$conf['impronta'], hash('sha256', $chiave))) gest_esci(403, ['errore' => 'chiave']);

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
  $in = json_decode((string)file_get_contents('php://input', false, null, 0, 4000), true);
  $id = (string)($in['id'] ?? ''); $giorno = (string)($in['giorno'] ?? ''); $st = (string)($in['stato'] ?? ''); $ora = (string)($in['ora'] ?? '');
  if (!preg_match('/^[0-9a-f\-]{8,24}$/', $id) || !preg_match('/^\d{4}-\d{2}-\d{2}$/', $giorno) || !in_array($st, ['confermata', 'annullata'], true)) gest_esci(400, ['errore' => 'dati']);
  $esito = 'assente';
  $scritto = rich_modifica(substr($giorno, 0, 7), function (&$a) use ($id, $st, $ora, $in, &$esito) {
    foreach ($a as $i => $x) {
      if (($x['id'] ?? '') !== $id || ($x['tipo'] ?? '') !== 'asporto') continue;
      if ($st === 'confermata') {
        /* il cliente ha rimandato l'ordine modificato, oppure e' stato annullato dall'admin: non si conferma alla cieca */
        if (($x['creata'] ?? '') !== (string)($in['creata'] ?? '') || !in_array($x['stato'] ?? '', ['nuova', 'confermata'], true)) { $esito = 'cambiata'; return false; }
        if (preg_match('/^([01]\d|2[0-3]):[0-5]\d$/', $ora)) $a[$i]['ora'] = $ora;
      }
      $a[$i]['stato'] = $st; $a[$i]['agg'] = date('c'); $esito = 'ok'; return true;
    }
    return false;
  });
  if ($esito === 'assente') gest_esci(404, ['errore' => 'assente']);
  if ($esito === 'cambiata') gest_esci(409, ['errore' => 'cambiata']);
  if (!$scritto) gest_esci(500, ['errore' => 'scrittura']);
  gest_esci(200, ['ok' => true]);
}
if ($_SERVER['REQUEST_METHOD'] !== 'GET') gest_esci(405, ['errore' => 'metodo']);

require_once __DIR__.'/menu_lib.php'; require_once __DIR__.'/asporto_lib.php';
$menu = [];
foreach (load_menu() as $cat => $piatti) foreach ((array)$piatti as $p) {
  $nome = trim((string)($p['name'] ?? '')); $prezzo = asp_prezzo($p['price'] ?? ''); if ($nome === '' || $prezzo === null) continue;
  $menu[] = ['categoria' => (string)$cat, 'sezione' => (string)($p['section'] ?? ''), 'nome' => $nome, 'prezzo' => (int)round($prezzo * 100),
    'online' => !empty($p['available']) && (!fuori_menu($p) || in_evidenza($p))];
}
$aggiunte = [];
foreach (asp_aggiunte(asp_config()) as $a) $aggiunte[] = ['nome' => $a['n'], 'prezzo' => (int)round($a['p'] * 100)];
$ordini = [];
foreach (rich_intervallo(date('Y-m-d', strtotime('-1 day')), date('Y-m-d', strtotime('+400 days'))) as $x) {
  if (($x['tipo'] ?? '') !== 'asporto') continue;
  $o = []; foreach (['id', 'creata', 'giorno', 'ora', 'nome', 'tel', 'note', 'lingua', 'stato', 'righe', 'totale'] as $k) $o[$k] = $x[$k] ?? '';
  $o['prova'] = !empty($x['admin']); $ordini[] = $o;
}
gest_esci(200, ['versione' => 1, 'menu' => $menu, 'aggiunte' => $aggiunte, 'ordini' => $ordini]);
