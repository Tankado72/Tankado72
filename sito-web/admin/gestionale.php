<?php
/* Admin → chiave del gestionale. Da caricare nella cartella admin del sito.
   La chiave si vede una volta sola, quando si crea; crearne una nuova annulla la precedente. */
session_start(); require_once __DIR__.'/../menu_lib.php'; require_admin();
require_once __DIR__.'/../tessere_lib.php';
header('Cache-Control: no-store'); header('X-Robots-Tag: noindex'); header('X-Frame-Options: DENY');
$file = TESSERE_DIR.'/gestionale.php'; $nuova = ''; $msg = '';
if ($_SERVER['REQUEST_METHOD'] === 'POST') {
  if (empty($_SESSION['gest_csrf']) || !hash_equals($_SESSION['gest_csrf'], (string)($_POST['csrf'] ?? ''))) { http_response_code(403); exit('Richiesta non valida: torna indietro e ricarica la pagina.'); }
  if (($_POST['act'] ?? '') === 'crea') {
    $k = bin2hex(random_bytes(24));
    if (tess_scrivi_file($file, ['impronta' => hash('sha256', $k), 'creata' => date('Y-m-d H:i')])) $nuova = $k; else $msg = 'Non riesco a salvare: controlla i permessi della cartella tessere.';
  } elseif (($_POST['act'] ?? '') === 'togli') $msg = tess_scrivi_file($file, []) ? 'Collegamento spento: il gestionale non può più leggere il sito.' : 'Non riesco a salvare: controlla i permessi della cartella tessere.';
}
if (empty($_SESSION['gest_csrf'])) $_SESSION['gest_csrf'] = bin2hex(random_bytes(16));
$c = tess_leggi_file($file, []); $csrf = '<input type="hidden" name="csrf" value="'.h($_SESSION['gest_csrf']).'">';
?><!doctype html><html lang="it"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Gestionale · Il Boccon Divino</title>
<style>body{margin:0;background:#f2eee7;color:#181614;font:16px/1.5 Arial,sans-serif}.top{background:#171513;color:#fff;padding:16px 20px}.top a{color:#d6b451;margin-left:16px}.wrap{max-width:640px;margin:auto;padding:24px 18px}.panel{background:#fff;padding:20px;margin:0 0 18px}h1{font:400 32px Georgia,serif}button{background:#d6b451;border:0;padding:12px 18px;font:700 15px Arial;cursor:pointer}button.del{background:#fff;color:#8b1f1f;border:1px solid #d9b3b3}code{display:block;background:#faf7f2;padding:14px;font-size:17px;word-break:break-all;user-select:all}</style></head><body>
<div class="top"><strong>Il Boccon Divino</strong><a href="index.php">Torna all'admin</a></div><div class="wrap"><h1>Collegamento al gestionale</h1>
<?php if ($msg): ?><div class="panel"><b><?= h($msg) ?></b></div><?php endif; ?>
<?php if ($nuova): ?><div class="panel"><p><b>Chiave creata.</b> Copiala adesso nel gestionale (Impostazioni → Collegamento al sito): non si potrà rivedere.</p><code><?= h($nuova) ?></code><p>Chi ha questa chiave legge gli ordini da asporto con nomi e telefoni: non inviarla a nessuno.</p></div><?php endif; ?>
<div class="panel"><p><?= !empty($c['impronta']) ? 'Collegamento attivo. Chiave creata il '.h($c['creata'] ?? '').'.' : 'Nessuna chiave: il gestionale non è collegato.' ?></p>
<form method="post" <?= !empty($c['impronta']) ? 'onsubmit="return confirm(\'La chiave attuale smette di funzionare. Continuare?\')"' : '' ?>><?= $csrf ?><input type="hidden" name="act" value="crea"><button><?= !empty($c['impronta']) ? 'Crea una chiave nuova' : 'Crea la chiave' ?></button></form>
<?php if (!empty($c['impronta'])): ?><form method="post" style="margin-top:12px"><?= $csrf ?><input type="hidden" name="act" value="togli"><button class="del">Spegni il collegamento</button></form><?php endif; ?></div></div></body></html>
