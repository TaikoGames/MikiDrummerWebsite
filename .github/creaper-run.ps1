# Runs work/Creaper.cmd and answers "No" when a new REAPER asks about the audio
# device, which is what a person in a hurry does. Used by creaper-test.yml.
param([string]$Out)
Add-Type @'
using System; using System.Runtime.InteropServices;
public class Win {
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr FindWindow(string cls, string title);
  [DllImport("user32.dll")] public static extern IntPtr GetDlgItem(IntPtr dlg, int id);
  [DllImport("user32.dll")] public static extern IntPtr PostMessage(IntPtr h, uint msg, IntPtr w, IntPtr l);
}
'@
$p = Start-Process cmd.exe -ArgumentList '/c', "Creaper.cmd <NUL >$Out 2>&1" -WorkingDirectory work -PassThru -WindowStyle Hidden
$t = [Diagnostics.Stopwatch]::StartNew()
while (-not $p.HasExited -and $t.Elapsed.TotalSeconds -lt 200) {
  Start-Sleep 2
  $dlg = [Win]::FindWindow('#32770', 'REAPER')
  if ($dlg -ne [IntPtr]::Zero) {
    $no = [Win]::GetDlgItem($dlg, 7)
    if ($no -ne [IntPtr]::Zero) { "REAPER asked something; clicking No"; [void][Win]::PostMessage($no, 0xF5, [IntPtr]::Zero, [IntPtr]::Zero); Start-Sleep 2 }
  }
}
Get-Content "work/$Out"
"finished: $($p.HasExited), after $([int]$t.Elapsed.TotalSeconds) seconds"
