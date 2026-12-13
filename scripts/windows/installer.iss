#ifndef MyAppVersion
  #define MyAppVersion "1.0.2"
#endif

#ifndef HostBinary
  #define HostBinary "..\..\dist\rcdl-host-windows-amd64.exe"
#endif

[Setup]
AppId={{7B6E3A8A-5B4E-4F2C-9E3A-1D4C6E8F90A1}}
AppName=RClickDL Companion Host
AppVersion={#MyAppVersion}
AppVerName=RClickDL Companion Host {#MyAppVersion}
AppPublisher=SecretLUL
AppPublisherURL=https://github.com/SecretLUL/RClickDL
AppSupportURL=https://github.com/SecretLUL/RClickDL/issues
DefaultDirName={localappdata}\RClickDL
DisableProgramGroupPage=yes
DisableDirPage=auto
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
OutputDir=..\..\dist
OutputBaseFilename=RClickDL-Host-Setup
SetupIconFile=rclickdl.ico
UninstallDisplayIcon={app}\rclickdl.ico
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"
Name: "german"; MessagesFile: "compiler:Languages\German.isl"

[Tasks]
Name: "installdeps"; Description: "Install missing yt-dlp and ffmpeg automatically via winget (recommended)"; Flags: checkedonce

[Files]
Source: "{#HostBinary}"; DestDir: "{app}"; DestName: "rcdl-host.exe"; Flags: ignoreversion
Source: "install-deps.ps1"; DestDir: "{app}"; Flags: ignoreversion
Source: "rclickdl.ico"; DestDir: "{app}"; Flags: ignoreversion

[Registry]
Root: HKCU; Subkey: "Software\Mozilla\NativeMessagingHosts\com.rcdl.host"; ValueType: string; ValueName: ""; ValueData: "{app}\com.rcdl.host.json"; Flags: uninsdeletekey

[UninstallDelete]
Type: files; Name: "{app}\com.rcdl.host.json"

[Run]
Filename: "powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -File ""{app}\install-deps.ps1"""; StatusMsg: "Checking and installing yt-dlp & ffmpeg..."; Tasks: installdeps; Flags: waituntilterminated

[Code]
function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  ResultCode: Integer;
begin
  // Stop any running rcdl-host.exe so upgrades succeed cleanly while Firefox is open
  Exec('taskkill.exe', '/F /IM rcdl-host.exe', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
  Sleep(200);
  Result := '';
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  BinPath: String;
  EscapedPath: String;
  ManifestPath: String;
  Json: String;
begin
  if CurStep = ssPostInstall then
  begin
    BinPath := ExpandConstant('{app}\rcdl-host.exe');
    EscapedPath := BinPath;
    StringChangeEx(EscapedPath, '\', '\\', True);
    ManifestPath := ExpandConstant('{app}\com.rcdl.host.json');
    Json :=
      '{' + #10 +
      '  "name": "com.rcdl.host",' + #10 +
      '  "description": "RClickDL (RCDL) local yt-dlp native messaging host",' + #10 +
      '  "path": "' + EscapedPath + '",' + #10 +
      '  "type": "stdio",' + #10 +
      '  "allowed_extensions": [' + #10 +
      '    "rclickdl@rcdl.local"' + #10 +
      '  ]' + #10 +
      '}' + #10;
    SaveStringToFile(ManifestPath, Utf8Encode(Json), False);
  end;
end;
