# Nur der Pegel des Standard-Ausgabegeräts (keine Aufnahme): Ist es gerade still? Aufruf: pegel.ps1 <Sekunden>
param([double]$s = 3)
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class Enumerator {}
[Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IEnum { int a(); int GetDefaultAudioEndpoint(int f, int r, out IDevice d); }
[Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IDevice { int Activate(ref Guid i, int c, IntPtr p, [MarshalAs(UnmanagedType.IUnknown)] out object o); }
[Guid("C02216F6-8C67-4B5B-9D00-D008E73E0064"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IMeter { int GetPeakValue(out float p); }
public class Pegel { static IMeter m; public static float Get() { if (m == null) { IDevice d; ((IEnum)(object)new Enumerator()).GetDefaultAudioEndpoint(0, 1, out d); Guid g = typeof(IMeter).GUID; object o; d.Activate(ref g, 23, IntPtr.Zero, out o); m = (IMeter)o; } float p; m.GetPeakValue(out p); return p; } }
'@
$max = 0; $n = 0; $laut = 0; $bis = (Get-Date).AddSeconds($s)
while ((Get-Date) -lt $bis) { $p = [Pegel]::Get(); $n++; if ($p -gt 0.00001) { $laut++ }; if ($p -gt $max) { $max = $p }; Start-Sleep -Milliseconds 20 }
"{0} Messungen, {1} mit Ton, Spitze {2:0.00000}" -f $n, $laut, $max
