# Runs as the signed-in user only after the native confirmation. Pin every
# path component against replacement while applying the verified root's DACL.
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.IO;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;
public static class WorktreeDirectory {
  [StructLayout(LayoutKind.Sequential)] struct Info {
    public uint attrs; public System.Runtime.InteropServices.ComTypes.FILETIME ct, at, wt;
    public uint volume, sizeHigh, sizeLow, links, indexHigh, indexLow;
  }
  [DllImport("kernel32", CharSet=CharSet.Unicode, SetLastError=true)] static extern SafeFileHandle CreateFileW(
    string path, uint access, uint share, IntPtr sa, uint creation, uint flags, IntPtr template);
  [DllImport("kernel32", SetLastError=true)] static extern bool GetFileInformationByHandle(SafeFileHandle h, out Info info);
  public static SafeFileHandle Pin(string path, string expected) {
    var h = CreateFileW(path, 128, 3, IntPtr.Zero, 3, 0x02200000, IntPtr.Zero);
    Info i;
    if (!h.IsInvalid && GetFileInformationByHandle(h, out i) && (i.attrs & 1040) == 16 &&
        (expected == "" || expected == i.volume + ":" + (((ulong)i.indexHigh << 32) | i.indexLow))) return h;
    h.Dispose(); throw new IOException("Project directory changed or could not be locked");
  }
}
'@
$root = [IO.DirectoryInfo]::new($env:DSH_WORKTREE_GRANT_ROOT)
$identity = $env:DSH_WORKTREE_GRANT_ID.Split('/')
$parents = [Collections.Generic.Stack[IO.DirectoryInfo]]::new()
for ($d = $root.Parent; $d -and $d.Parent; $d = $d.Parent) { $parents.Push($d) }
$pins = [Collections.Generic.Stack[IDisposable]]::new()
try {
  while ($parents.Count) { $pins.Push([WorktreeDirectory]::Pin($parents.Pop().FullName, '')) }
  $pins.Push([WorktreeDirectory]::Pin($root.FullName, $identity[0]))
  $pins.Push([WorktreeDirectory]::Pin([IO.Path]::Combine($root.FullName, '.git'), $identity[1]))
  $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User
  # FileSystemAccessRule would add Synchronize to the requested access mask.
  # icacls grants exactly WRITE_OWNER, without replacing the user's other ACEs.
  $right = [Security.AccessControl.FileSystemRights]::TakeOwnership
  & ([IO.Path]::Combine([Environment]::SystemDirectory, 'icacls.exe')) $root.FullName /grant ('*' + $sid.Value + ':(OI)(CI)(WO)') | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'Windows permission grant failed' }
  $verified = $root.GetAccessControl().GetAccessRules($true, $false, [Security.Principal.SecurityIdentifier]) | Where-Object {
    $_.IdentityReference -eq $sid -and $_.AccessControlType -eq 'Allow' -and
    ($_.FileSystemRights -band $right) -eq $right -and
    ($_.InheritanceFlags -band 3) -eq 3 -and $_.PropagationFlags -eq 0
  }
  if (!$verified) { throw 'Windows permission verification failed' }
} finally { while ($pins.Count) { $pins.Pop().Dispose() } }
