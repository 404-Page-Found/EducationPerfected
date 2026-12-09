; Per-user EducationPerfected installer for Windows. No administrator rights.
; Compiled by the Publish candidate lane with /DAppVersion, /DSourceExe and /DAppPayload (installer-compile-check compiles it with a stub on PRs).
; Disclaimer acceptance: LicenseFile=disclaimer.txt shows the acceptance page on
; interactive installs, which then write disclaimer-accepted.txt. Silent runs
; (/SILENT, used by the in-app updater) skip wizard pages by Inno Setup design, so
; InitializeSetup refuses them unless that record exists. Builds from before the
; acceptance page have no record: their first update must be run interactively.
; See docs/install-and-update.md.
[Setup]
AppId={{5C0EDD47-9C42-5901-AF48-2393F39A36CD}
AppName=EducationPerfected
AppVersion={#AppVersion}
AppPublisher=404-Page-Found
DefaultDirName={localappdata}\Programs\EducationPerfected
DefaultGroupName=EducationPerfected
PrivilegesRequired=lowest
OutputDir={#OutputDir}
OutputBaseFilename=educationperfected-windows-x64-setup
Compression=lzma2/ultra64
SolidCompression=yes
WizardStyle=modern
DisableDirPage=yes
DisableProgramGroupPage=yes
UninstallDisplayName=EducationPerfected
LicenseFile=disclaimer.txt
SetupIconFile=..\branding\educationperfected.ico
WizardImageFile=wizard-image.bmp
WizardSmallImageFile=wizard-small.bmp
UninstallDisplayIcon={app}\educationperfected.exe
ChangesEnvironment=yes

[Files]
Source: "{#SourceExe}"; DestDir: "{app}"; DestName: "educationperfected.exe"; Flags: ignoreversion
; The desktop app payload (built by packaging/build-app.js on the native runner).
Source: "{#AppPayload}\*"; DestDir: "{app}\app"; Flags: ignoreversion recursesubdirs createallsubdirs

[Tasks]
Name: "addtopath"; Description: "Add EducationPerfected to your PATH"; GroupDescription: "Extra options:"

[Icons]
; The Start menu gets the one app launcher and nothing else. Uninstall stays in
; Settings > Apps (UninstallDisplayName) and in the app itself; no separate
; uninstaller shortcut is created here.
Name: "{group}\EducationPerfected"; Filename: "{app}\app\EducationPerfected.exe"

; The app payload includes Electron's Chromium. [Files] installs the browser
; before the finish page. Do not launch the terminal CLI's separate download.

[InstallDelete]
; Remove the previous separate app launcher on upgrade. The remaining shortcut
; is replaced by [Icons] to launch the desktop app, not the terminal CLI.
Type: files; Name: "{group}\EducationPerfected App.lnk"
; Up to v2026.11.22 the installer added a "Uninstall EducationPerfected"
; Start-menu shortcut; remove it from existing installs on upgrade.
Type: files; Name: "{group}\Uninstall EducationPerfected.lnk"

[UninstallDelete]
Type: files; Name: "{app}\educationperfected-install.json"
Type: files; Name: "{app}\disclaimer-accepted.txt"
Type: files; Name: "{app}\educationperfected.exe.backup"
Type: files; Name: "{app}\educationperfected.exe.update-result"
Type: files; Name: "{app}\educationperfected.exe.update.lock"
Type: filesandordirs; Name: "{app}\.update-*"
; Silent installs need disclaimer-accepted.txt before Inno creates {app}, so the
; folder can pre-exist and Inno would not remove it. Remove it explicitly.
Type: filesandordirs; Name: "{app}"

[Code]
const
  EnvironmentKey = 'Environment';
  InnoRecordKey = 'Software\Microsoft\Windows\CurrentVersion\Uninstall\{5C0EDD47-9C42-5901-AF48-2393F39A36CD}_is1';

procedure AddAppToPath;
var
  CurrentPath, Entry, Rest: string;
  P: Integer;
begin
  if not RegQueryStringValue(HKCU, EnvironmentKey, 'Path', CurrentPath) then
    CurrentPath := '';
  Rest := CurrentPath;
  while True do
  begin
    P := Pos(';', Rest);
    if P = 0 then
      Entry := Rest
    else
    begin
      Entry := Copy(Rest, 1, P - 1);
      Rest := Copy(Rest, P + 1, Length(Rest));
    end;
    if CompareText(Entry, ExpandConstant('{app}')) = 0 then
      Exit;
    if P = 0 then
      Break;
  end;
  if CurrentPath = '' then
    RegWriteExpandStringValue(HKCU, EnvironmentKey, 'Path', ExpandConstant('{app}'))
  else
    RegWriteExpandStringValue(HKCU, EnvironmentKey, 'Path', CurrentPath + ';' + ExpandConstant('{app}'));
end;

procedure RemoveAppFromPath;
var
  CurrentPath, Entry, Rest, Cleaned: string;
  P: Integer;
begin
  if not RegQueryStringValue(HKCU, EnvironmentKey, 'Path', CurrentPath) then
    Exit;
  Rest := CurrentPath;
  Cleaned := '';
  while True do
  begin
    P := Pos(';', Rest);
    if P = 0 then
      Entry := Rest
    else
    begin
      Entry := Copy(Rest, 1, P - 1);
      Rest := Copy(Rest, P + 1, Length(Rest));
    end;
    if CompareText(Entry, ExpandConstant('{app}')) <> 0 then
    begin
      if Cleaned = '' then
        Cleaned := Entry
      else
        Cleaned := Cleaned + ';' + Entry;
    end;
    if P = 0 then
      Break;
  end;
  if Cleaned <> CurrentPath then
    RegWriteExpandStringValue(HKCU, EnvironmentKey, 'Path', Cleaned);
end;

function Hex4(N: Integer): string;
var
  Digits: string;
  K: Integer;
begin
  Digits := '0123456789abcdef';
  Result := '';
  for K := 1 to 4 do
  begin
    Result := Digits[(N and $F) + 1] + Result;
    N := N shr 4;
  end;
end;

function JsonEscape(S: string): string;
var
  I: Integer;
begin
  { The record is written ANSI (SaveStringToFile has no UTF-8 mode) but read
    back as UTF-8 by the CLI, so anything above ASCII must travel as a JSON
    unicode escape: pure-ASCII bytes survive every codepage, and a stray byte
    can never mangle an install path (a non-ASCII Windows username puts one
    in the default install location). Surrogate pairs escape per unit, which
    is exactly how JSON spells astral characters. }
  Result := '';
  for I := 1 to Length(S) do
    if S[I] = '\' then
      Result := Result + '\\'
    else if Ord(S[I]) < 128 then
      Result := Result + S[I]
    else
      Result := Result + '\u' + Hex4(Ord(S[I]));
end;

{ Install record: the CLI uninstall reads this to learn the install method and
  what this install created (program files, shortcuts, PATH entry, uninstaller). }
procedure WriteInstallRecord;
var
  Json, PathPart: string;
begin
  PathPart := '';
  if WizardIsTaskSelected('addtopath') then
    PathPart := ',"pathEntries":["' + JsonEscape(ExpandConstant('{app}')) + '"]';
  Json := '{"version":1,"method":"setup-exe"'
    + ',"files":["' + JsonEscape(ExpandConstant('{app}\educationperfected.exe')) + '","' + JsonEscape(ExpandConstant('{app}\educationperfected-install.json')) + '"]'
    + ',"directories":["' + JsonEscape(ExpandConstant('{app}\app')) + '"]'
    + ',"shortcuts":["' + JsonEscape(ExpandConstant('{group}\EducationPerfected.lnk')) + '"]'
    + ',"uninstaller":"' + JsonEscape(ExpandConstant('{app}\unins000.exe')) + '"'
    + PathPart + '}';
  SaveStringToFile(ExpandConstant('{app}\educationperfected-install.json'), Json, False);
end;

procedure CurStepChanged(CurStep: TSetupStep);
begin
  if CurStep = ssPostInstall then
  begin
    if WizardIsTaskSelected('addtopath') then
      AddAppToPath;
    WriteInstallRecord;
    { Only an interactive run shows the acceptance page, so only it can write the record. }
    if not WizardSilent then
      SaveStringToFile(ExpandConstant('{app}\disclaimer-accepted.txt'), 'Disclaimer accepted (Last updated: 29 November 2026).' + #13#10, False);
  end;
end;

// Returns the value of one whole command-line argument (Name includes the '=').
// Arguments split on spaces outside double quotes, so a quoted path with spaces
// is read in full and a '/DIR=' inside another argument is never matched.
function CommandLineArgument(Tail, Name: String): String;
var
  I: Integer;
  Ch: Char;
  Arg: String;
  InQuote: Boolean;
begin
  Result := '';
  Arg := '';
  InQuote := False;
  for I := 1 to Length(Tail) + 1 do
  begin
    if I <= Length(Tail) then
      Ch := Tail[I]
    else
      Ch := #0;
    if Ch = '"' then
      InQuote := not InQuote
    else if ((Ch = ' ') or (Ch = #0)) and not InQuote then
    begin
      if (Arg <> '') and (Uppercase(Copy(Arg, 1, Length(Name))) = Name) then
      begin
        Result := Copy(Arg, Length(Name) + 1, Length(Arg));
        Exit;
      end;
      Arg := '';
    end
    else
      Arg := Arg + Ch;
  end;
end;

// InitializeSetup runs before {app} is resolved. An explicit /DIR= wins; a silent
// update without one uses the directory Inno recorded for this install.
function InstallDirFromCommandLine(): String;
var
  Dir: String;
begin
  Dir := CommandLineArgument(GetCmdTail, '/DIR=');
  if (Dir = '') and not RegQueryStringValue(HKCU, InnoRecordKey, 'Inno Setup: App Path', Dir) then
    Dir := '';
  if Dir = '' then
    Dir := ExpandConstant('{localappdata}\Programs\EducationPerfected')
  else if Uppercase(Copy(Dir, 1, 7)) = 'EXPAND:' then
    Dir := ExpandConstant(Copy(Dir, 8, Length(Dir)));
  Result := Dir;
end;

function InitializeSetup(): Boolean;
var
  InstallDir: String;
begin
  Result := True;
  if WizardSilent then
  begin
    InstallDir := InstallDirFromCommandLine();
    if not FileExists(InstallDir + '\disclaimer-accepted.txt') then
    begin
      { No MsgBox: unattended runs must fail without waiting for acknowledgement. The reason goes to the /LOG file. }
      Log('EducationPerfected refused: no disclaimer acceptance record in ' + InstallDir + '. Run the installer without /SILENT once to accept the disclaimer, then update again.');
      Result := False;
    end;
  end;
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
var
  AppData: string;
  ResultCode: Integer;
begin
  if CurUninstallStep = usUninstall then
  begin
    { Scripted MsgBox calls are NOT suppressed by /SUPPRESSMSGBOXES: without
      this guard a silent uninstall (/VERYSILENT) hangs on these prompts
      forever. Silent uninstalls skip optional data removal and keep it. }
    if not UninstallSilent then
    begin
      if MsgBox('Also remove the saved EducationPerfected login from the Windows credential store?', mbConfirmation, MB_YESNO or MB_DEFBUTTON2) = idYes then
        if not Exec(ExpandConstant('{app}\educationperfected.exe'), 'forget-credentials', '', SW_HIDE, ewWaitUntilTerminated, ResultCode) or (ResultCode <> 0) then
          MsgBox('The saved login could not be removed automatically. Run: educationperfected.exe forget-credentials', mbInformation, MB_OK);
      AppData := ExpandConstant('{%USERPROFILE}\.educationperfected');
      if DirExists(AppData) and (MsgBox('Also remove EducationPerfected app data, saved sessions and downloaded browsers (' + AppData + ')?', mbConfirmation, MB_YESNO or MB_DEFBUTTON2) = idYes) then
        DelTree(AppData, True, True, True);
      { Builds before the move under %USERPROFILE%\.educationperfected kept the desktop
        app's Electron data in the OS default location; remove it with its own prompt. }
      AppData := ExpandConstant('{%APPDATA}\EducationPerfected');
      if DirExists(AppData) and (MsgBox('Also remove the old desktop app data left by earlier builds (' + AppData + ')?', mbConfirmation, MB_YESNO or MB_DEFBUTTON2) = idYes) then
        DelTree(AppData, True, True, True);
    end;
  end;
  if CurUninstallStep = usPostUninstall then
    RemoveAppFromPath;
end;
