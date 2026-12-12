// Starts the Home Hub server with no window (Windows Script Host, JScript).
// Restarts it if it crashes; stops when it exits normally (0) or is already running (2).
var sh = WScript.CreateObject("WScript.Shell");
var fso = WScript.CreateObject("Scripting.FileSystemObject");
var dir = fso.GetParentFolderName(fso.GetParentFolderName(WScript.ScriptFullName));
sh.CurrentDirectory = dir;
var cmd = 'node "' + dir + '\\server.js"';
for (var tries = 0; tries < 30; tries++) {
  var code = sh.Run(cmd, 0, true); // 0 = hidden window, true = wait
  if (code === 0 || code === 2) break;
  WScript.Sleep(15000);
}
