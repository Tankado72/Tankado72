# Uso: -Elenco                      elenca le stampanti installate (JSON)
#      -Stampante nome -File dati   invia i dati grezzi
# Uscita: 0 stampata, 2 spenta (niente inviato, si puo' riprovare), 1 altro errore
param([string]$Stampante, [string]$File, [switch]$Elenco)
$ErrorActionPreference = "Stop"
if ($Elenco) {
  [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
  ConvertTo-Json -Compress -InputObject @(Get-CimInstance Win32_Printer | ForEach-Object { [string]$_.Name })
  exit 0
}
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Threading;
public class Grezza {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public struct DOC { public string nome; public string uscita; public string tipo; }
  [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool OpenPrinterW(string n, out IntPtr h, IntPtr d);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool ClosePrinter(IntPtr h);
  [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)] static extern int StartDocPrinterW(IntPtr h, int l, ref DOC d);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool EndDocPrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool StartPagePrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool EndPagePrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool WritePrinter(IntPtr h, byte[] b, int n, out int s);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool GetJobW(IntPtr h, int job, int l, IntPtr b, int n, out int serve);
  // Vero se il foglio ha lasciato la coda di Windows entro il tempo dato.
  public static bool Invia(string stampante, byte[] dati, int attesaMs) {
    IntPtr h; int scritti = 0, serve = 0, job;
    if (!OpenPrinterW(stampante, out h, IntPtr.Zero)) throw new Exception("stampante non trovata in Windows");
    try {
      DOC d = new DOC(); d.nome = "Comanda"; d.tipo = "RAW";
      job = StartDocPrinterW(h, 1, ref d);
      if (job == 0) throw new Exception("Windows non accetta la stampa");
      try {
        StartPagePrinter(h);
        if (!WritePrinter(h, dati, dati.Length, out scritti) || scritti != dati.Length) throw new Exception("stampa incompleta");
        EndPagePrinter(h);
      } finally { EndDocPrinter(h); }
      for (int t = 0; t < attesaMs; t += 200) {
        // 122 = buffer troppo piccolo, cioe' il foglio e' ancora in coda
        if (!GetJobW(h, job, 1, IntPtr.Zero, 0, out serve) && Marshal.GetLastWin32Error() != 122) return true;
        Thread.Sleep(200);
      }
      return false;
    } finally { ClosePrinter(h); }
  }
}
"@
try {
  $p = Get-CimInstance Win32_Printer | Where-Object { $_.Name -eq $Stampante } | Select-Object -First 1
  if (-not $p) { throw "stampante non trovata in Windows" }
  if ($p.WorkOffline) { [Console]::Error.WriteLine("stampante spenta o scollegata"); exit 2 }
  if (-not [Grezza]::Invia($Stampante, [IO.File]::ReadAllBytes($File), 8000)) { throw "foglio fermo nella coda di Windows, puo' uscire da solo quando la stampante riparte" }
} catch { [Console]::Error.WriteLine($_.Exception.GetBaseException().Message); exit 1 }
exit 0
