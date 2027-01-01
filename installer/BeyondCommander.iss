; 出海指挥舱 安装包（Inno Setup 6）
; 编译：.github/workflows/build.yml 把要装的文件放进 stage\（主程序 + payload 分支），再用 ISCC 编这个脚本。
; 装：完整向导、默认当前用户目录（可改）、不要管理员权限、桌面 / 开始菜单快捷方式、登记到“应用和功能”。
; 卸：开始菜单“卸载出海指挥舱”或“应用和功能”。默认留着你的资料（设置、分身、客户跟进），问过你才删。

#define AppName "出海指挥舱"
#define ExeName "出海指挥舱.exe"
#define AppVersion GetEnv("APP_VERSION")
#if AppVersion == ""
  #define AppVersion "67.0.0"
#endif
#define PayloadDir GetEnv("PAYLOAD_DIR")
#if PayloadDir == ""
  #define PayloadDir "..\stage"
#endif
#define MinimumWebView2Version "120.0.2210.55"
#define WebView2Installer "MicrosoftEdgeWebView2RuntimeInstallerX64.exe"
#define WebView2Url "https://go.microsoft.com/fwlink/p/?LinkId=2124701"

[Setup]
AppId={{43C1B5CC-4059-4BCC-AEEC-FFD299DAE0E9}
AppName={#AppName}
AppVersion={#AppVersion}
AppVerName={#AppName} {#AppVersion}
AppPublisher=Beyond
VersionInfoVersion={#AppVersion}
VersionInfoProductName={#AppName}
VersionInfoDescription={#AppName} 安装程序
DefaultDirName={localappdata}\Programs\BeyondCommander
DefaultGroupName={#AppName}
DisableProgramGroupPage=yes
DirExistsWarning=no
UsePreviousAppDir=yes
PrivilegesRequired=lowest
SetupMutex=Local\BeyondCommanderSetup
CloseApplications=no
RestartApplications=no
ArchitecturesAllowed=x64
ArchitecturesInstallIn64BitMode=x64
MinVersion=10.0
OutputDir=..\out
OutputBaseFilename=BeyondCommander-Setup
SetupIconFile=..\app.ico
UninstallDisplayIcon={app}\{#ExeName}
UninstallDisplayName={#AppName}
UninstallFilesDir={app}\uninstall
Compression=lzma2/max
SolidCompression=yes
LZMAUseSeparateProcess=yes
WizardStyle=modern
WizardSizePercent=132,144
WizardResizable=no
DisableDirPage=no
DisableReadyPage=no
WizardSmallImageFile=WizardMark.bmp
WizardImageFile=WizardSea.bmp
WizardImageStretch=yes
SetupLogging=yes

[Languages]
Name: "chs"; MessagesFile: "compiler:Default.isl,ChineseSimplified.isl"

[Messages]
BeveledLabel=

[Tasks]
Name: "desktopicon"; Description: "在桌面创建快捷方式"; GroupDescription: "快捷方式："

[Files]
Source: "Restore-Previous.ps1"; DestDir: "{app}\uninstall"; Flags: ignoreversion
Source: "WizardCard.bmp"; Flags: dontcopy
Source: "Verify-WebView2.ps1"; Flags: dontcopy
Source: "Close-CommanderForSetup.ps1"; Flags: dontcopy
Source: "Check-NativeSignalUpgrade.ps1"; Flags: dontcopy
Source: "Save-UpgradeFiles.ps1"; Flags: dontcopy
Source: "Update-RunningBridge.ps1"; Flags: dontcopy
; 卸载时用（见 [UninstallRun]）
Source: "Update-RunningBridge.ps1"; DestDir: "{app}\uninstall"; Flags: ignoreversion
; Signal 网页桥已原生化为 C#（--signal-bridge），不再打包 bundled\node 和 bundled\repair（省 ~166 MB）
; bundled\prerequisites（微软 VC++ x64 安装器，26 MB）不再装：缺运行库时指挥舱 / install-voice-runtime.ps1 从微软下载并核对签名
; install-voice-runtime.ps1 用 installer\ 里的新版（下一行），不用 payload 里的旧版（旧版只认自带的安装器）
Source: "{#PayloadDir}\*"; Excludes: "\Signal-web\update-and-check.ps1,\Signal-web\更新并检查.bat,\Signal-web\precompiled\*,\Signal-web\bundled\node\*,\Signal-web\bundled\repair\*,\Signal-web\bundled\prerequisites,\Signal-web\install-voice-runtime.ps1"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "install-voice-runtime.ps1"; DestDir: "{app}\Signal-web"; Flags: ignoreversion
; 预编译的 DLL：文件名带源码指纹，同名就是同一份。已经有就不覆盖（升级时正在运行的 Signal 面板锁着它也不会装不上）
Source: "{#PayloadDir}\Signal-web\precompiled\*"; DestDir: "{app}\Signal-web\precompiled"; Flags: onlyifdoesntexist skipifsourcedoesntexist

[Icons]
Name: "{group}\轻量启动"; Filename: "{app}\{#ExeName}"; Parameters: "--light-start"; WorkingDir: "{app}"
Name: "{group}\回退到 67.0.401"; Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy RemoteSigned -File ""{app}\uninstall\Restore-Previous.ps1"""; IconFilename: "{app}\{#ExeName}"
Name: "{group}\{#AppName}"; Filename: "{app}\{#ExeName}"; WorkingDir: "{app}"
Name: "{group}\卸载{#AppName}"; Filename: "{uninstallexe}"
Name: "{autodesktop}\{#AppName}"; Filename: "{app}\{#ExeName}"; WorkingDir: "{app}"; Tasks: desktopicon

[Registry]
Root: HKCU; Subkey: "Software\Classes\beyond-commander-signal"; Flags: deletekey
Root: HKCU; Subkey: "Software\Classes\AppUserModelId\com.beyondcommander.signalpreview"; Flags: deletekey

[InstallDelete]
; 仅清理安装目录中的内置文件，用户的旧版个性化数据留在原处。
Type: files; Name: "{app}\resources\app\ui\pet-bunny.webp"
Type: files; Name: "{app}\resources\app\ui\pet-cat.webp"
Type: files; Name: "{app}\resources\app\ui\pet-dog.webp"
Type: files; Name: "{app}\resources\app\ui\pet-editor.js"
Type: files; Name: "{app}\resources\app\ui\pet-library.js"
Type: files; Name: "{app}\resources\app\ui\fflate.js"
Type: files; Name: "{app}\resources\app\ui\fflate.js.LICENSE"
; 升级时删掉旧版 Electron 留下、现在不再随安装包提供的文件（C# 版从不加载；其中两个 PowerShell 脚本容易被杀毒软件误报）
Type: files; Name: "{app}\resources\app\app-lock.js"
Type: files; Name: "{app}\resources\app\background-saver.js"
Type: files; Name: "{app}\resources\app\bit-browser.js"
Type: files; Name: "{app}\resources\app\bounded-map.js"
Type: files; Name: "{app}\resources\app\caption-pixel-reader.js"
Type: files; Name: "{app}\resources\app\chrome-profiles.js"
Type: files; Name: "{app}\resources\app\health.js"
Type: files; Name: "{app}\resources\app\idle-config-save.js"
Type: files; Name: "{app}\resources\app\launch-hidden.ps1"
Type: files; Name: "{app}\resources\app\lock-browser-drag.ps1"
Type: files; Name: "{app}\resources\app\maintenance.js"
Type: files; Name: "{app}\resources\app\menu-preload.js"
Type: files; Name: "{app}\resources\app\patch-health.js"
Type: files; Name: "{app}\resources\app\pinned-tabs.js"
Type: files; Name: "{app}\resources\app\preload.js"
Type: files; Name: "{app}\resources\app\signal-health.js"
Type: files; Name: "{app}\resources\app\task-limiter.js"
Type: files; Name: "{app}\resources\app\theme-coordinator.js"
Type: files; Name: "{app}\resources\app\theme-curtain.js"
Type: files; Name: "{app}\resources\app\window-group.js"
Type: files; Name: "{app}\resources\app\workspace-tray.js"
Type: files; Name: "{app}\resources\app\package.json"
Type: filesandordirs; Name: "{app}\resources\app\node_modules"
Type: files; Name: "{app}\Signal-web\自定义桌面图标.cmd"
Type: filesandordirs; Name: "{app}\NativeSignal"
Type: files; Name: "{app}\resources\app\device-guard.cjs"
Type: files; Name: "{app}\resources\app\device-policy.json"
Type: files; Name: "{app}\Signal-web\test-device-policy.ps1"
Type: files; Name: "{app}\Signal-web\device-policy.json"
; 以前多装的一份 Signal 网页桥 .7z 包（和 zip 内容相同，没有地方用到）
Type: files; Name: "{app}\Signal-web\signalwebapp-main.7z"
; 以前自带的微软 VC++ x64 安装器（26 MB）：现在缺运行库时才从微软下载
Type: filesandordirs; Name: "{app}\Signal-web\bundled\prerequisites"

[Run]
Filename: "{app}\{#ExeName}"; Description: "完成后打开出海指挥舱"; WorkingDir: "{app}"; Flags: nowait postinstall skipifsilent; Check: CanOpenCommander

[UninstallRun]
; 删文件之前先停掉这个文件夹里的 Signal 账号面板和 Signal 网页端：以前卸载后它们还在后台跑，
; bundled\node\node.exe 删不掉，重装时卡在“DeleteFile failed; code 5 拒绝访问”
Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoLogo -NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -File ""{app}\uninstall\Update-RunningBridge.ps1"" -Phase Stop -Directory ""{app}\Signal-web"" -ErrorFile ""{tmp}\bridge-stop-error.txt"""; Flags: runhidden waituntilterminated; RunOnceId: "StopSignalWeb"

[UninstallDelete]
; 界面组件（WebView2）的缓存，不是你的资料。
; 注意：{localappdata}\BeyondCommander 里还有界面设置（名称、侧栏、关闭方式）、自定义图标、连接规则，
; 这些算你的资料：只有卸载时选了“连资料一起删”才删（见 DeleteData）
Type: filesandordirs; Name: "{localappdata}\BeyondCommander\WebView2\EBWebView\Default\Cache"
Type: filesandordirs; Name: "{localappdata}\BeyondCommander\WebView2\EBWebView\Default\Code Cache"
Type: filesandordirs; Name: "{localappdata}\BeyondCommander\WebView2\EBWebView\Default\GPUCache"
Type: filesandordirs; Name: "{localappdata}\BeyondCommander\WebView2\EBWebView\Default\DawnGraphiteCache"
Type: filesandordirs; Name: "{localappdata}\BeyondCommander\WebView2\EBWebView\Default\DawnWebGPUCache"
Type: filesandordirs; Name: "{localappdata}\BeyondCommander\WebView2\EBWebView\GrShaderCache"
Type: filesandordirs; Name: "{localappdata}\BeyondCommander\WebView2\EBWebView\GraphiteDawnCache"
Type: filesandordirs; Name: "{localappdata}\BeyondCommander\WebView2\EBWebView\ShaderCache"
; 指挥舱开着时的标记（用来发现“上次没正常退出”），不是你的资料
Type: files; Name: "{app}\commander.running"
Type: files; Name: "{app}\uninstall\update-ready.txt"
; 装完时复制出来的 Node.js 修复副本（不在 [Files] 里，卸载程序不会自己删）
Type: files; Name: "{app}\Signal-web\bundled\repair\node.bin"
Type: dirifempty; Name: "{app}\Signal-web\bundled\repair"

[Code]
var
  OldDir: String;
  NoteLabel, StageText: TNewStaticText;
  NextArt: TBitmap;
  DeleteUserData: Boolean;
  WebViewDownload: TDownloadWizardPage;
  FilesSaved, BridgePrepared, BridgeResumed, BridgeFailed, AppFilesInstalled: Boolean;
  InAppUpdate, UpgradingCommander: Boolean;

function IsVersionUpgrade(): Boolean;
var Previous: String; OldVersion, NewVersion: Int64;
begin
  Result := False;
  if not FileExists(ExpandConstant('{app}\{#ExeName}')) then Exit;
  if not RegQueryStringValue(HKCU64, 'Software\Microsoft\Windows\CurrentVersion\Uninstall\{43C1B5CC-4059-4BCC-AEEC-FFD299DAE0E9}_is1', 'DisplayVersion', Previous) then Exit;
  if StrToVersion(Previous, OldVersion) and StrToVersion('{#AppVersion}', NewVersion) then
    Result := NewVersion > OldVersion;
end;

function RuntimeMeetsMinimum(const Root: Integer; const MinimumValue: Int64): Boolean;
var
  Version: String;
  VersionValue: Int64;
begin
  Result := False;
  if RegQueryStringValue(Root, 'Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}', 'pv', Version) then
    if StrToVersion(Trim(Version), VersionValue) then
      Result := VersionValue >= MinimumValue;
end;

function HasWebView2(): Boolean;
var
  MinimumValue: Int64;
begin
  Result := False;
  if not StrToVersion('{#MinimumWebView2Version}', MinimumValue) then Exit;
  Result := RuntimeMeetsMinimum(HKLM32, MinimumValue) or RuntimeMeetsMinimum(HKCU, MinimumValue);
end;

function EnsureWebView2(var NeedsRestart: Boolean): String;
var
  Code, Attempt: Integer;
  InstallerPath: String;
begin
  Result := '';
  if HasWebView2() then begin
    Log('WebView2 Runtime already registered');
    Exit;
  end;
  if not WizardSilent then
    if MsgBox('指挥舱需要 Microsoft Edge WebView2。此电脑尚未安装，或版本过低。现在从微软下载并安装吗？',
              mbConfirmation, MB_YESNO) <> IDYES then begin
      Result := '需要 WebView2 才能继续。联网后可以重试，也可以先自行安装 Microsoft Edge WebView2 Runtime。';
      Exit;
    end;
  InstallerPath := ExpandConstant('{tmp}\{#WebView2Installer}');
  try
    WebViewDownload.Clear;
    WebViewDownload.Add('{#WebView2Url}', '{#WebView2Installer}', '');
    WebViewDownload.Show;
    try
      WebViewDownload.Download;
    finally
      WebViewDownload.Hide;
    end;
    WizardForm.PreparingLabel.Caption := '正在验证微软签名并安装 WebView2…';
    ExtractTemporaryFile('Verify-WebView2.ps1');
    if not Exec(ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe'),
                '-NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -File "' +
                ExpandConstant('{tmp}\Verify-WebView2.ps1') + '"', '', SW_HIDE, ewWaitUntilTerminated, Code) or
       ((Code <> 0) and (Code <> 3010) and (Code <> 1641)) then begin
      DeleteFile(InstallerPath);
      Result := 'WebView2 签名验证或安装失败。请检查网络和系统证书后重试。';
      Exit;
    end;
    begin
      Log('WebView2 installer exit code: ' + IntToStr(Code));
      if (Code = 3010) or (Code = 1641) then begin
        NeedsRestart := True;
        Result := 'WebView2 安装需要重启。请重启 Windows 后再次打开指挥舱安装包。';
        Exit;
      end;
      for Attempt := 1 to 15 do begin
        if HasWebView2() then Exit;
        Sleep(1000);
      end;
      Result := '未检测到可用的 WebView2 Runtime（返回码 ' + IntToStr(Code) +
        '）。请检查系统安装策略或手动安装微软 WebView2 x64 运行时，然后重试。';
    end;
  except
    DeleteFile(InstallerPath);
    Result := 'WebView2 下载或安装未完成：' + GetExceptionMessage + '。请检查网络后重试。';
  end;
end;

function SetupScript(const Name, Args: String): Boolean;
var Code: Integer;
begin
  ExtractTemporaryFile(Name);
  Result := Exec(ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe'),
    '-NoLogo -NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -File "' + ExpandConstant('{tmp}\') + Name + '" ' + Args,
    '', SW_HIDE, ewWaitUntilTerminated, Code) and (Code = 0);
  Log(Name + ' exit status ' + IntToStr(Code));
end;

function BridgeStep(const Phase: String): String;
var ErrorFile: String; Detail: AnsiString;
begin
  ErrorFile := ExpandConstant('{tmp}\bridge-upgrade-error.txt');
  DeleteFile(ErrorFile);
  Result := '';
  if not SetupScript('Update-RunningBridge.ps1', '-Phase ' + Phase +
      ' -Directory "' + ExpandConstant('{app}\Signal-web') + '" -ErrorFile "' + ErrorFile + '"') then begin
    Result := 'Signal 网页端没能更新完成。';
    if LoadStringFromFile(ErrorFile, Detail) then Result := Result + UTF8Decode(Detail);
    Log(Result);
  end;
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var Running, Approved: Boolean; I: Integer;
begin
  UpgradingCommander := IsVersionUpgrade();
  Result := EnsureWebView2(NeedsRestart);
  if Result <> '' then Exit;
  if DirExists(ExpandConstant('{app}\NativeSignal')) then begin
    if not SetupScript('Check-NativeSignalUpgrade.ps1', '-Directory "' + ExpandConstant('{app}\NativeSignal') + '"') then begin
      Result := '本地 Signal 文件正在使用，或当前用户没有替换权限。请在系统托盘退出 Beyond Signal Preview 的所有账号，然后重试。若已退出，请检查安装目录的修改权限。';
      Exit;
    end;
  end;
  Running := CheckForMutexes('Local\BeyondCommanderShell');
  if Running then begin
    Approved := False;
    if WizardSilent then begin
      for I := 1 to ParamCount do
        if CompareText(ParamStr(I), '/CLOSEAPPLICATIONS') = 0 then Approved := True;
    end else Approved := MsgBox('指挥舱正在运行，是否关闭并继续安装？' + #13#10 +
      '会先保存并退出指挥舱、关掉它打开的浏览器窗口；装好后会重新打开原来在运行的 Signal 账号。',
      mbConfirmation, MB_YESNO or MB_DEFBUTTON2) = IDYES;
    if not Approved then begin
      Result := '你已保留正在运行的指挥舱。';
      Exit;
    end;
  end;
  // 这个文件夹里有 Signal-web 就做（脚本里没有要接管的就什么也不做）。以前要有 SignalPanel.ps1 才做：
  // 卸载后 Signal 网页端还在后台跑着（文件删了、它占着的 node.exe 删不掉），重装就卡在“DeleteFile failed; code 5”
  if DirExists(ExpandConstant('{app}\Signal-web')) then begin
    WizardForm.PreparingLabel.Caption := '正在准备更新 Signal 网页端…';
    Result := BridgeStep('Prepare');
    if Result <> '' then Exit;
    BridgePrepared := True;
  end;
  if Running then begin
    WizardForm.PreparingLabel.Caption := '正在保存打开的窗口并退出指挥舱…';
    if not SetupScript('Close-CommanderForSetup.ps1', '-Executable "' + ExpandConstant('{app}\{#ExeName}') + '"') or
       CheckForMutexes('Local\BeyondCommanderShell') then
      Result := '指挥舱尚未完成退出，请稍后重试。如果运行的是另一安装目录的指挥舱，请先退出那个版本。';
  end;
  // A repair install can still replace the host even if the Signal directory was removed.
  if (Result = '') and (BridgePrepared or FileExists(ExpandConstant('{app}\{#ExeName}')) or
      FileExists(ExpandConstant('{app}\BeyondGuard.dll')) or DirExists(ExpandConstant('{app}\resources\app'))) then begin
    FilesSaved := SetupScript('Save-UpgradeFiles.ps1', '-App "' + ExpandConstant('{app}') + '"');
    if not FilesSaved then Result := '无法备份旧版程序，已停止更新。请检查磁盘空间和文件权限。';
  end;
end;

function GetCustomSetupExitCode(): Integer;
begin
  if BridgeFailed then Result := 1 else Result := 0;
end;

function CanOpenCommander(): Boolean;
begin
  Result := not BridgeFailed;
end;

// ---- 找电脑上原来的指挥舱（旧版不是用这个安装包装的）：桌面 / 开始菜单快捷方式指向的、文件夹里有 resources\app\ui 的
function IsCommanderDir(const Dir: String): Boolean;
begin
  Result := (Dir <> '') and DirExists(AddBackslash(Dir) + 'resources\app\ui');
end;

function ShortcutTarget(const Lnk: String): String;
var
  Shell, Link: Variant;
begin
  Result := '';
  try
    Shell := CreateOleObject('WScript.Shell');
    Link := Shell.CreateShortcut(Lnk);
    Result := Link.TargetPath;
  except
    Result := '';
  end;
end;

function ScanLinks(const Folder: String): String;
var
  F: TFindRec;
  Target: String;
begin
  Result := '';
  if not DirExists(Folder) then Exit;
  if FindFirst(AddBackslash(Folder) + '*.lnk', F) then
  begin
    try
      repeat
        Target := ShortcutTarget(AddBackslash(Folder) + F.Name);
        if (Target <> '') and (CompareText(ExtractFileExt(Target), '.exe') = 0) and FileExists(Target) and IsCommanderDir(ExtractFileDir(Target)) then
          Result := ExtractFileDir(Target);
      until (Result <> '') or (not FindNext(F));
    finally
      FindClose(F);
    end;
  end;
end;

function ScanFolderTree(const Folder: String): String;
var
  F: TFindRec;
begin
  Result := ScanLinks(Folder);
  if (Result <> '') or (not DirExists(Folder)) then Exit;
  if FindFirst(AddBackslash(Folder) + '*', F) then
  begin
    try
      repeat
        if ((F.Attributes and FILE_ATTRIBUTE_DIRECTORY) <> 0) and (F.Name <> '.') and (F.Name <> '..') then
          Result := ScanLinks(AddBackslash(Folder) + F.Name);
      until (Result <> '') or (not FindNext(F));
    finally
      FindClose(F);
    end;
  end;
end;

function FindOldCommander(): String;
begin
  Result := ScanLinks(ExpandConstant('{userdesktop}'));
  if Result = '' then Result := ScanLinks(ExpandConstant('{commondesktop}'));
  if Result = '' then Result := ScanFolderTree(ExpandConstant('{userprograms}'));
  if Result = '' then Result := ScanFolderTree(ExpandConstant('{commonprograms}'));
end;

procedure UpdateNote();
var
  Dir: String;
begin
  Dir := RemoveBackslashUnlessRoot(Trim(WizardForm.DirEdit.Text));
  if (Dir <> '') and (FileExists(AddBackslash(Dir) + 'config.json') or DirExists(AddBackslash(Dir) + 'chrome_profiles')) then
  begin
    if FileExists(AddBackslash(Dir) + 'icudtl.dat') then
      NoteLabel.Caption := '这里是你原来的指挥舱：设置、分身、客户跟进都会保留，只换程序。旧版的主程序会改名成“出海指挥舱-旧版.exe”留作备用。'
    else
      NoteLabel.Caption := '这个文件夹里有指挥舱的资料（设置、分身、客户跟进），都会保留，只更新程序。';
  end
  else if (OldDir <> '') and (CompareText(Dir, RemoveBackslashUnlessRoot(OldDir)) = 0) then
    NoteLabel.Caption := '将在原位置更新出海指挥舱，保留现有资料。'
  else if OldDir <> '' then
    NoteLabel.Caption := '你电脑上原来的指挥舱在 ' + OldDir + '。装到别的位置是全新安装，原来的设置和分身不会带过来。'
  else
    NoteLabel.Caption := '仅为当前 Windows 用户安装，无需管理员权限。';
end;

procedure DirChanged(Sender: TObject);
begin
  UpdateNote();
end;

function GetButtonStyle(W: HWND; Index: Integer): Integer;
  external 'GetWindowLongW@user32.dll stdcall';
function SetButtonStyle(W: HWND; Index, Value: Integer): Integer;
  external 'SetWindowLongW@user32.dll stdcall';

procedure PaintNext(const Title: String);
var
  W, H: Integer;
  B: TNewButton;
begin
  B := WizardForm.NextButton;
  W := B.Width - ScaleX(8);
  H := B.Height - ScaleY(8);
  if NextArt = nil then begin
    NextArt := TBitmap.Create;
    NextArt.Width := W;
    NextArt.Height := H;
  end;
  with NextArt.Canvas do begin
    Brush.Color := $E96916;
    Pen.Color := Brush.Color;
    Rectangle(0, 0, W, H);
    Font.Name := 'Microsoft YaHei UI';
    Font.Size := 11;
    Font.Style := [fsBold];
    Font.Color := clWhite;
    TextOut((W - TextWidth(Title)) div 2, (H - TextHeight(Title)) div 2, Title);
  end;
  B.Caption := Title;
  SetButtonStyle(B.Handle, -16, GetButtonStyle(B.Handle, -16) or $80);
  SendMessage(B.Handle, $F7, 0, NextArt.Handle);
end;

function BrandText(Host: TWinControl; X, Y, W, H, Size: Integer; Ink, Paper: TColor; Value: String): TNewStaticText;
begin
  Result := TNewStaticText.Create(WizardForm);
  Result.Parent := Host;
  Result.AutoSize := False;
  Result.ShowAccelChar := False;
  Result.SetBounds(X,Y,W,H);
  Result.Color := Paper;
  Result.Font.Name := 'Microsoft YaHei UI';
  Result.Font.Size := Size;
  Result.Font.Color := Ink;
  Result.Caption := Value;
end;

procedure BuildNotice();
var
  Banner, Card: TPanel;
  Mark, Waves: TBitmapImage;
  Heading, Detail, Brand: TNewStaticText;
  Pad, W, Bottom, HeaderH, CardH, FootH: Integer;
begin
  Pad := ScaleX(30);
  W := WizardForm.OuterNotebook.Width;
  HeaderH := ScaleY(76);
  CardH := ScaleY(120);
  FootH := ScaleY(62);
  WizardForm.Color := $FFFAF6;
  WizardForm.Bevel.Visible := False;
  WizardForm.BeveledLabel.Visible := False;
  Banner := TPanel.Create(WizardForm);
  Banner.Parent := WizardForm;
  Banner.Caption := '';
  Banner.BevelOuter := bvNone;
  Banner.Color := $FFFAF6;
  Banner.SetBounds(0,0,W,HeaderH);
  Mark := TBitmapImage.Create(WizardForm);
  Mark.Parent := Banner;
  Mark.Stretch := True;
  Mark.SetBounds(Pad,ScaleY(15),ScaleX(46),ScaleY(46));
  Mark.Bitmap.Assign(WizardForm.WizardSmallBitmapImage.Bitmap);
  Brand := BrandText(Banner,Pad+ScaleX(58),ScaleY(10),ScaleX(115),ScaleY(32),15,$422510,Banner.Color,'出海指挥舱');
  Brand.Font.Style := [fsBold];
  BrandText(Banner,Pad+ScaleX(178),ScaleY(18),ScaleX(180),ScaleY(26),10,$805638,Banner.Color,'v{#AppVersion}');
  BrandText(Banner,Pad+ScaleX(58),ScaleY(42),ScaleX(200),ScaleY(24),10,$805638,Banner.Color,'安装向导');
  StageText := BrandText(Banner,W-Pad-ScaleX(105),ScaleY(26),ScaleX(105),ScaleY(26),10,$805638,Banner.Color,'01 / 05');
  StageText.Alignment := taRightJustify;
  Bottom := WizardForm.ClientHeight - FootH;
  Card := TPanel.Create(WizardForm);
  Card.Parent := WizardForm;
  Card.Caption := '';
  Card.BevelOuter := bvNone;
  Card.Color := $FFF6EC;
  Card.SetBounds(Pad,Bottom-CardH-ScaleY(15),W-2*Pad,CardH);
  Waves := TBitmapImage.Create(WizardForm);
  Waves.Parent := Card;
  Waves.Stretch := True;
  Waves.SetBounds(0,0,Card.Width,Card.Height);
  ExtractTemporaryFile('WizardCard.bmp');
  Waves.Bitmap.LoadFromFile(ExpandConstant('{tmp}\WizardCard.bmp'));
  Heading := BrandText(Card,ScaleX(52),ScaleY(17),Card.Width-ScaleX(100),ScaleY(32),14,$D25C08,Card.Color,'完全免费，不收取任何费用');
  Heading.Font.Style := [fsBold];
  Detail := BrandText(Card,ScaleX(22),ScaleY(55),Card.Width-ScaleX(130),ScaleY(26),10,$563314,Card.Color,'出海指挥舱由「超越3」独立制作。');
  Detail.Font.Style := [fsBold];
  BrandText(Card,ScaleX(22),ScaleY(82),Card.Width-ScaleX(150),ScaleY(26),10,$563314,Card.Color,'欢迎反馈使用中遇到的问题，恕不提供售后服务。');
  WizardForm.OuterNotebook.SetBounds(0,HeaderH,W,Card.Top-HeaderH-ScaleY(5));
  WizardForm.WizardSmallBitmapImage.Visible := False;
  WizardForm.Bevel1.Visible := False;
  WizardForm.MainPanel.Height := ScaleY(88);
  WizardForm.PageNameLabel.SetBounds(Pad,ScaleY(14),W-2*Pad,ScaleY(34));
  WizardForm.PageNameLabel.Font.Name := 'Microsoft YaHei UI';
  WizardForm.PageNameLabel.Font.Size := 16;
  WizardForm.PageNameLabel.Font.Style := [fsBold];
  WizardForm.PageNameLabel.Font.Color := $422510;
  WizardForm.PageDescriptionLabel.SetBounds(Pad,ScaleY(54),W-2*Pad,ScaleY(32));
  WizardForm.PageDescriptionLabel.Font.Size := 10;
  WizardForm.PageDescriptionLabel.Font.Color := $805638;
  WizardForm.InnerNotebook.SetBounds(Pad,ScaleY(88),W-2*Pad,WizardForm.OuterNotebook.Height-ScaleY(92));
  WizardForm.SelectTasksLabel.Visible := False;
  WizardForm.TasksList.SetBounds(0,ScaleY(5),W-2*Pad,WizardForm.InnerNotebook.Height-ScaleY(10));
  WizardForm.TasksList.Font.Size := 10;
  WizardForm.ReadyLabel.Visible := False;
  WizardForm.ReadyMemo.SetBounds(0,ScaleY(3),W-2*Pad,WizardForm.InnerNotebook.Height-ScaleY(6));
  WizardForm.ReadyMemo.Color := $FFFAF6;
  WizardForm.ReadyMemo.ScrollBars := ssVertical;
  WizardForm.ReadyMemo.WordWrap := True;
  WizardForm.SelectDirBitmapImage.Visible := False;
  WizardForm.SelectDirLabel.Visible := False;
  WizardForm.SelectDirBrowseLabel.Visible := False;
  WizardForm.DiskSpaceLabel.Visible := False;
  WizardForm.DirEdit.Font.Size := 10;
  WizardForm.DirEdit.SetBounds(0,ScaleY(5),W-2*Pad-ScaleX(104),ScaleY(32));
  WizardForm.DirBrowseButton.SetBounds(W-2*Pad-ScaleX(94),0,ScaleX(94),ScaleY(36));
  WizardForm.NextButton.SetBounds(W-Pad-ScaleX(116),Bottom+ScaleY(10),ScaleX(116),ScaleY(40));
  WizardForm.CancelButton.SetBounds(W-Pad-ScaleX(212),Bottom+ScaleY(10),ScaleX(86),ScaleY(40));
  WizardForm.BackButton.SetBounds(Pad,Bottom+ScaleY(10),ScaleX(94),ScaleY(40));
  WizardForm.PreparingLabel.Font.Color := $9C480E;
  WizardForm.StatusLabel.Font.Color := $9C480E;
  WizardForm.FinishedHeadingLabel.Font.Color := $AC500C;
end;

procedure StepHeader(Stage, Title, Description: String);
begin
  StageText.Caption := Stage;
  WizardForm.PageNameLabel.Caption := Title;
  WizardForm.PageDescriptionLabel.Caption := Description;
end;

procedure InitializeWizard();
var I: Integer;
begin
  InAppUpdate := False;
  if WizardSilent then
    for I := 1 to ParamCount do
      if CompareText(ParamStr(I), '/BTUPDATE') = 0 then InAppUpdate := True;
  BuildNotice();
  WebViewDownload := CreateDownloadPage('下载 Microsoft Edge WebView2', '正在从微软下载指挥舱所需的界面组件。', nil);
  OldDir := WizardForm.PrevAppDir;
  // 原地升级沿用上次目录，首次使用此安装包时查找旧版。
  if (WizardForm.PrevAppDir = '') and (not InAppUpdate) then
  begin
    OldDir := FindOldCommander();
    if OldDir <> '' then WizardForm.DirEdit.Text := OldDir;
  end;
  NoteLabel := TNewStaticText.Create(WizardForm);
  NoteLabel.Parent := WizardForm.SelectDirPage;
  NoteLabel.AutoSize := False;
  NoteLabel.WordWrap := True;
  NoteLabel.Left := WizardForm.DirEdit.Left;
  NoteLabel.Top := WizardForm.DirEdit.Top + WizardForm.DirEdit.Height + ScaleY(14);
  NoteLabel.Width := WizardForm.DirBrowseButton.Left + WizardForm.DirBrowseButton.Width - WizardForm.DirEdit.Left;
  NoteLabel.Height := ScaleY(64);
  NoteLabel.Font.Color := $886444;
  NoteLabel.ShowAccelChar := False;
  WizardForm.DirEdit.OnChange := @DirChanged;
  UpdateNote();
end;

procedure CurPageChanged(CurPageID: Integer);
begin
  WizardForm.BeveledLabel.Visible := False;
  if CurPageID = wpReady then PaintNext('安装')
  else if CurPageID = wpFinished then PaintNext('完成')
  else PaintNext('下一步');
  case CurPageID of
    wpSelectDir: begin
      UpdateNote();
      StepHeader('01 / 05', '选择安装位置', '建议使用默认位置。如需更改，请点击“浏览”。');
    end;
    wpSelectTasks: StepHeader('02 / 05', '设置快捷方式', '可以从开始菜单打开出海指挥舱，也可以添加桌面入口。');
    wpReady: StepHeader('03 / 05', '确认安装设置', '请核对安装位置和快捷方式。需要调整时，点击“上一步”。');
    wpPreparing: StepHeader('04 / 05', '准备安装出海指挥舱', '正在检查运行环境并准备安装文件，请保持窗口开启。');
    wpInstalling: StepHeader('04 / 05', '正在安装出海指挥舱', '正在写入程序文件，完成后将自动进入下一步。');
    wpFinished: begin
      StageText.Caption := '05 / 05';
      WizardForm.WizardBitmapImage2.Visible := False;
      WizardForm.FinishedHeadingLabel.SetBounds(ScaleX(30),ScaleY(21),WizardForm.OuterNotebook.Width-ScaleX(60),ScaleY(38));
      WizardForm.FinishedHeadingLabel.Font.Name := 'Microsoft YaHei UI';
      WizardForm.FinishedHeadingLabel.Font.Size := 16;
      WizardForm.FinishedHeadingLabel.Caption := '安装完成';
      WizardForm.FinishedLabel.SetBounds(ScaleX(30),ScaleY(68),WizardForm.OuterNotebook.Width-ScaleX(60),ScaleY(66));
      WizardForm.FinishedLabel.Font.Size := 10;
      WizardForm.RunList.SetBounds(ScaleX(30),ScaleY(140),WizardForm.OuterNotebook.Width-ScaleX(60),ScaleY(64));
    end;
  end;
end;

procedure RestoreSignalHandler(const Scheme: String);
var Key, Command, Expected, Official: String;
begin
  Key := 'Software\Classes\' + Scheme + '\shell\open\command';
  Expected := '"' + ExpandConstant('{app}\NativeSignal\Beyond Signal Preview.exe') + '"';
  Official := ExpandConstant('{localappdata}\Programs\signal-desktop\Signal.exe');
  if FileExists(Official) and RegQueryStringValue(HKCU, Key, '', Command) and
     ((CompareText(Trim(Command), Expected + ' "%1"') = 0) or
      (CompareText(Trim(Command), Expected + ' -- "%1"') = 0)) then
    RegWriteStringValue(HKCU, Key, '', '"' + Official + '" "%1"');
end;

// ---- 快捷方式：指挥舱里改了名字以后，桌面上的“出海指挥舱.lnk”会被改成新名字（ShortcutAppearance.ps1 -RenameOnly）。
// 安装包只认原名，所以：覆盖安装时会再建一个原名的（桌面出现两个），卸载时改过名的那个删不掉（点了找不到程序）。
// 主快捷方式 = 指向本目录主程序、没有参数（Signal 账号快捷方式带参数，不算）
// 用 Shell.Application 读：WScript.Shell 按系统 ANSI 代码页读路径，英文系统上“出海指挥舱.exe”这样的目标会读成空
function IsMainShortcut(const Lnk, Exe: String): Boolean;
var
  Shell, Folder, Item, Link: Variant;
  Target, Args: String;
begin
  Result := False;
  try
    Shell := CreateOleObject('Shell.Application');
    Folder := Shell.NameSpace(ExtractFileDir(Lnk));
    Item := Folder.ParseName(ExtractFileName(Lnk));
    if not Item.IsLink then Exit;
    Link := Item.GetLink;
    Target := Link.Path;
    Args := Link.Arguments;
    Result := (CompareText(Target, Exe) = 0) and (Trim(Args) = '');
  except
    Result := False;
  end;
end;

// 删掉 Folder 里指向本程序、但名字不是 KeepName 的主快捷方式；KeepName 为空就全删。返回删了几个
function RemoveMainShortcuts(const Folder, Exe, KeepName: String): Integer;
var
  F: TFindRec;
  Names: TArrayOfString;
  I: Integer;
begin
  Result := 0;
  if not DirExists(Folder) then Exit;
  SetArrayLength(Names, 0);
  if FindFirst(AddBackslash(Folder) + '*.lnk', F) then
  begin
    try
      repeat
        if (CompareText(F.Name, KeepName) <> 0) and IsMainShortcut(AddBackslash(Folder) + F.Name, Exe) then
        begin
          SetArrayLength(Names, GetArrayLength(Names) + 1);
          Names[GetArrayLength(Names) - 1] := AddBackslash(Folder) + F.Name;
        end;
      until not FindNext(F);
    finally
      FindClose(F);
    end;
  end;
  for I := 0 to GetArrayLength(Names) - 1 do
    if DeleteFile(Names[I]) then Result := Result + 1;
end;

// 覆盖安装：桌面上已经有改过名的主快捷方式时，把这次新建的原名快捷方式删掉，只留客户改好名的那个
procedure DropDuplicateDesktopLink(const Folder, Exe: String);
var
  DefaultLink: String;
  F: TFindRec;
  Renamed: Boolean;
begin
  DefaultLink := AddBackslash(Folder) + '{#AppName}.lnk';
  if (not FileExists(DefaultLink)) or (not IsMainShortcut(DefaultLink, Exe)) then Exit;
  Renamed := False;
  if FindFirst(AddBackslash(Folder) + '*.lnk', F) then
  begin
    try
      repeat
        Renamed := (CompareText(F.Name, '{#AppName}.lnk') <> 0) and IsMainShortcut(AddBackslash(Folder) + F.Name, Exe);
      until Renamed or (not FindNext(F));
    finally
      FindClose(F);
    end;
  end;
  if Renamed then DeleteFile(DefaultLink);
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  App, Problem: String;
  ExitCode: Integer;
begin
  if CurStep = ssInstall then
  begin
    App := ExpandConstant('{app}');
    // 新版安装包与旧 Electron 目录共存时，先保存旧程序；如果安装器中途失败，Inno 会保留旧版备份供人工回退
    if FileExists(App + '\icudtl.dat') and FileExists(App + '\出海指挥舱.exe') and (not FileExists(App + '\出海指挥舱-旧版.exe')) then
      RenameFile(App + '\出海指挥舱.exe', App + '\出海指挥舱-旧版.exe');
  end else if CurStep = ssPostInstall then begin

    DropDuplicateDesktopLink(ExpandConstant('{userdesktop}'), ExpandConstant('{app}\{#ExeName}'));
    DropDuplicateDesktopLink(ExpandConstant('{commondesktop}'), ExpandConstant('{app}\{#ExeName}'));
    RestoreSignalHandler('sgnl');
    RestoreSignalHandler('signalcaptcha');
    AppFilesInstalled := True;
    if BridgePrepared then begin
      repeat
        Problem := BridgeStep('Resume');
        BridgeResumed := Problem = '';
        BridgeFailed := not BridgeResumed;
        if BridgeResumed or WizardSilent then Break;
      until MsgBox(Problem + #13#10 + '指挥舱已经更新好了。要再试一次重新打开 Signal 账号吗？', mbError, MB_YESNO) <> IDYES;
    end;
    if not BridgeFailed then begin
      DeleteFile(ExpandConstant('{app}\Signal-web\bundled\node\node.exe'));
      DeleteFile(ExpandConstant('{app}\Signal-web\bundled\repair\node.bin'));
      DeleteFile(ExpandConstant('{app}\Signal-web\update-and-check.ps1'));
      DeleteFile(ExpandConstant('{app}\Signal-web\更新并检查.bat'));
    end;
    if (not BridgeFailed) and (InAppUpdate or UpgradingCommander) then
      SaveStringToFile(ExpandConstant('{app}\uninstall\update-ready.txt'), '{#AppVersion}', False);
    if BridgeFailed and InAppUpdate then
      MsgBox('程序文件已更新，但 Signal 账号未能恢复。请重新打开指挥舱检查账号状态。', mbError, MB_OK);
  end else if (CurStep = ssDone) and InAppUpdate and AppFilesInstalled and (not BridgeFailed) then begin
    if not Exec(ExpandConstant('{app}\{#ExeName}'), '', ExpandConstant('{app}'), SW_SHOWNORMAL, ewNoWait, ExitCode) then
      MsgBox('已完成更新，请从桌面重新打开出海指挥舱。', mbInformation, MB_OK);
  end;
end;

procedure DeinitializeSetup();
var Problem: String;
begin
  if (FilesSaved or BridgePrepared) and (not AppFilesInstalled) then begin
    if FilesSaved and (not SetupScript('Save-UpgradeFiles.ps1', '-Restore -App "' + ExpandConstant('{app}') + '"')) then
      Problem := '旧版文件恢复失败，请保留账号数据并重新安装。';
    if BridgePrepared then Problem := Problem + BridgeStep('Rollback');
    if (Problem <> '') and (not WizardSilent) then MsgBox(Problem, mbError, MB_OK);
  end;
end;

function InitializeUninstall(): Boolean;
begin
  Result := not CheckForMutexes('Local\BeyondCommanderShell');
  if (not Result) and (not UninstallSilent()) then MsgBox('卸载前请先退出指挥舱。', mbInformation, MB_OK);
end;

// ---- 卸载：程序文件照常删；你的资料默认留着，问过你才删（只删指挥舱自己的那几样，不会整个文件夹乱删）
// 仅清理由本程序生成、且直接指向本次卸载目录下分身的链接。
function IsProfileShortcut(const Lnk, Profiles: String): Boolean;
var
  Shell, Folder, Item, Link: Variant;
  Target, Args, Description, Profile, Prefix: String;
begin
  Result := False;
  try
    Shell := CreateOleObject('Shell.Application');
    Folder := Shell.NameSpace(ExtractFileDir(Lnk));
    Item := Folder.ParseName(ExtractFileName(Lnk));
    if not Item.IsLink then Exit;
    Link := Item.GetLink;
    Target := Link.Path;
    Args := Link.Arguments;
    Description := Link.Description;
    Prefix := '--user-data-dir="';
    if CompareText(ExtractFileName(Target), 'chrome.exe') <> 0 then Exit;
    if Pos('用 Chrome 打开谷歌分身「', Description) <> 1 then Exit;
    if Pos('」（出海指挥舱）', Description) = 0 then Exit;
    if (Pos(Prefix, Args) <> 1) or (Copy(Args, Length(Args), 1) <> '"') then Exit;
    Profile := Copy(Args, Length(Prefix) + 1, Length(Args) - Length(Prefix) - 1);
    if (Pos('"', Profile) > 0) or (ExtractFileName(Profile) = '') then Exit;
    Result := (CompareText(ExtractFileDir(Profile), Profiles) = 0) and DirExists(Profile);
  except
    Result := False;
  end;
end;

procedure RemoveProfileShortcuts(const Profiles: String);
var
  Desktop, Lnk: String;
  F: TFindRec;
begin
  Desktop := AddBackslash(ExpandConstant('{userdesktop}'));
  if FindFirst(Desktop + '* - 谷歌分身.lnk', F) then
  begin
    try
      repeat
        Lnk := Desktop + F.Name;
        if IsProfileShortcut(Lnk, Profiles) then DeleteFile(Lnk);
      until not FindNext(F);
    finally
      FindClose(F);
    end;
  end;
end;

procedure DeleteData(const App: String);
begin
  DeleteFile(App + '\config.json');
  DeleteFile(App + '\config.json.bak');
  DeleteFile(App + '\config.json.tmp');
  DeleteFile(App + '\lock.json');
  DeleteFile(App + '\crm-hub.json');
  DeleteFile(App + '\crm-hub.json.bak');
  DeleteFile(App + '\shared-replies.dat');
  DeleteFile(App + '\shared-replies.dat.bak');
  DeleteFile(App + '\ai-keys.json');
  DeleteFile(App + '\ai-keys.json.bak');
  DeleteFile(App + '\ai-keys-signal.json');
  DeleteFile(App + '\commander.log');
  DeleteFile(App + '\commander.1.log');
  DeleteFile(App + '\Signal-web\signal-update-report.txt');
  RemoveProfileShortcuts(App + '\chrome_profiles');
  DelTree(App + '\chrome_profiles', True, True, True);
  DelTree(App + '\backups', True, True, True);
  DelTree(App + '\patch-data', True, True, True);
  DelTree(App + '\LocalHY', True, True, True);
  // 界面设置、自定义图标、连接规则（和 WebView2 的其余数据）
  DelTree(ExpandConstant('{localappdata}\BeyondCommander'), True, True, True);
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
var
  App: String;
  Removed: Integer;
begin
  App := ExpandConstant('{app}');
  if CurUninstallStep = usUninstall then
  begin
    DeleteUserData := False;
    if not UninstallSilent() then
      DeleteUserData := MsgBox('要不要连你的资料一起删掉？' + #13#10 +
        '（设置、谷歌分身的登录状态和网页数据、客户跟进、备份、日志、自定义名称和图标）' + #13#10#13#10 +
        '点“否”会留在 ' + App + ' 里，以后重新安装还能接着用；' + #13#10 +
        '在指挥舱里给谷歌分身建的桌面快捷方式也照样能直接用 Chrome 打开分身。',
        mbConfirmation, MB_YESNO or MB_DEFBUTTON2) = IDYES;
  end
  else if CurUninstallStep = usPostUninstall then
  begin
    // 改过名的桌面快捷方式（原名的那个 Inno 自己会删）
    Removed := RemoveMainShortcuts(ExpandConstant('{userdesktop}'), App + '\{#ExeName}', '');
    Removed := Removed + RemoveMainShortcuts(ExpandConstant('{commondesktop}'), App + '\{#ExeName}', '');
    if Removed > 0 then Log('removed renamed desktop shortcuts: ' + IntToStr(Removed));
    // 快捷方式没了，下次装回来要按指挥舱里的名字重新改一次：清掉“已经改过名”的记号
    DeleteFile(ExpandConstant('{localappdata}\BeyondCommander\Appearance\shortcut-name.txt'));
    if DeleteUserData then DeleteData(App);
    RemoveDir(App + '\Signal-web');
    RemoveDir(App);
  end;
end;

