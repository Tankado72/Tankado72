param([string]$Stampante, [string]$File)
$ErrorActionPreference = "Stop"
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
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
  public static void Invia(string stampante, byte[] dati) {
    IntPtr h; int scritti;
    if (!OpenPrinterW(stampante, out h, IntPtr.Zero)) throw new Exception("stampante non trovata in Windows");
    try {
      DOC d = new DOC(); d.nome = "Comanda"; d.tipo = "RAW";
      if (StartDocPrinterW(h, 1, ref d) == 0) throw new Exception("Windows non accetta la stampa");
      try {
        StartPagePrinter(h);
        if (!WritePrinter(h, dati, dati.Length, out scritti) || scritti != dati.Length) throw new Exception("stampa incompleta");
        EndPagePrinter(h);
      } finally { EndDocPrinter(h); }
    } finally { ClosePrinter(h); }
  }
}
"@
try { [Grezza]::Invia($Stampante, [IO.File]::ReadAllBytes($File)) }
catch { [Console]::Error.WriteLine($_.Exception.GetBaseException().Message); exit 1 }
