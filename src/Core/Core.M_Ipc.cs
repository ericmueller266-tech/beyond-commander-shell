using System.Diagnostics;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Text.Json.Nodes;

namespace BeyondShell;

// main.js 第 3970~4155 行：界面调过来的请求（第一批）
internal static partial class Core
{
    // R24：锁着时只认这几件事（界面报位置、未读角标、窗口按钮、解锁）
    static readonly HashSet<string> LOCK_OK = new() { "state", "hostRect", "overlay", "setBadge", "themePainted", "win", "quit", "unlock", "lockNow", "refresh" };
    static void h(string name, Func<A, object> fn) => Bridge.H(name, fn);

    // 界面每一次 bt.xxx(...) 走到这里（照 h() 的包装：锁着的时候只认几件事，出错记日志 + 弹提示，返回 null）
    public static async Task<object> HandleIpc(string name, A args)
    {
        if (appLock != null && appLock.Locked && !LOCK_OK.Contains(name)) return null;
        try { return await Bridge.Invoke(name, args); }
        catch (Exception e) { log(name, e.ToString()); toast(Friendly.Why(e), "warn"); return null; }
    }

    static void setNote(string key, string note)
    {
        if (!isWsKey(key)) return;
        if (!string.IsNullOrEmpty(note)) config.notes[key] = Js.Slice(note, 0, 80); else config.notes.Remove(key);
        saveConfig(); push();
    }

    static bool sameRect(HostRectIn a, HostRectIn b) => a != null && a.x == b.x && a.y == b.y && a.w == b.w && a.h == b.h;
    static bool layoutSettled()
    {
        if (themeSyncBusy || overlay || away()) return false;
        var t = activeTab();
        if (tabs.Any(x => x != t && W.IsWindowVisible(x.hwnd))) return false;
        return t == null || (!t.pendingReveal && !t.parked && !t.deferred && W.IsWindowVisible(t.hwnd));
    }

    // R49：AdsPower、比特浏览器自己的程序图标（从装在这台电脑上的程序里取）
    static readonly Dictionary<string, string> appIconCache = new();
    static string appIconOf(string exe)
    {
        if (string.IsNullOrEmpty(exe) || !exists(exe)) return "";
        if (appIconCache.TryGetValue(exe, out var cached)) return cached;
        string url = IconTools.FileIconDataUrl(exe, 96);
        appIconCache[exe] = url; return url;
    }

    static void setOrdinaryChrome(string key, bool on)
    {
        var before = config.ordinaryChrome;
        config.ordinaryChrome = before.Where(k => k != key).ToList();
        if (on) config.ordinaryChrome.Add(key);
        try { saveConfig(); } catch { config.ordinaryChrome = before; throw; }
        push();
    }

    // 两个网址都是这里选的：界面不能传网址、程序、分身路径进来
    static void openOrdinaryPage(Tab t, string url)
    {
        if (!t.ordinary || !W.IsWindow(t.hwnd) || win32.pid(t.hwnd) != t.windowPid || t.child == null || t.child.HasExited) throw new Exception("窗口已关闭，请重新打开分身。");
        var psi = new ProcessStartInfo { FileName = t.launchRecord.executable, UseShellExecute = false, CreateNoWindow = true };
        psi.ArgumentList.Add($"--user-data-dir={t.launchRecord.dir}"); psi.ArgumentList.Add(url);
        using var _ = Process.Start(psi);
    }

    static nint NativeSignalWindow(string marker, string exe, out uint pid)
    {
        pid = 0;
        try
        {
            if (!File.Exists(marker)) return 0;
            var fields = File.ReadAllText(marker).Split(' ');
            if (fields.Length != 2 || !int.TryParse(fields[0], out int owner) || owner <= 0 ||
                !uint.TryParse(fields[1], out var raw)) return 0;
            nint hwnd = (nint)raw;
            if (!W.IsWindow(hwnd) || win32.pid(hwnd) != (uint)owner) return 0;
            using var process = Process.GetProcessById(owner);
            if (!string.Equals(process.MainModule?.FileName, exe, StringComparison.OrdinalIgnoreCase) ||
                File.GetLastWriteTimeUtc(marker) < process.StartTime.ToUniversalTime()) return 0;
            pid = (uint)owner;
            return hwnd;
        }
        catch (IOException) { return 0; }
        catch (ArgumentException) { return 0; }
        catch (InvalidOperationException) { return 0; }
        catch (System.ComponentModel.Win32Exception) { return 0; }
    }

    static void registerIpc1()
    {
        h("state", a => { if (a.IsTrue(0)) { push(); return null; } return snapshot(); });
        h("refresh", a => refreshEngines());
        // 点“添加窗口”时顺手再查一次：指挥舱开着的时候新装了 AdsPower / 比特浏览器，不用重启
        string NativeExe() => Path.Combine(ROOT, "NativeSignal", "Beyond Signal Preview.exe");
        h("nativeSignalProfiles", a => {
            var root = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "BeyondCommanderNative", "accounts");
            var ids = Directory.Exists(root) ? Directory.EnumerateDirectories(root, "account-*")
                .Select(path => Path.GetFileName(path).Substring(8))
                .Where(id => System.Text.RegularExpressions.Regex.IsMatch(id, @"\A[a-z0-9]{1,32}\z"))
                .OrderBy(id => id).ToArray() : Array.Empty<string>();
            return new { available = File.Exists(NativeExe()), ids };
        });
        var openingNative = new HashSet<string>();
        h("openNativeSignal", a => OpenNativeSignal(a.Str(0)));
        async Task<bool> OpenNativeSignal(string id)
        {
            if (!System.Text.RegularExpressions.Regex.IsMatch(id ?? "", @"\A[a-z0-9]{1,32}\z")) throw new Exception("本地账号标识无效。");
            string exe = NativeExe();
            if (!File.Exists(exe)) throw new Exception("本地 Signal 桌面端未安装。");
            string key = "native-signal:" + id;
            var tab = tabs.FirstOrDefault(t => t.key == key);
            if (tab != null && W.IsWindow(tab.hwnd)) { select(tab.id, true); return true; }
            if (!openingNative.Add(key)) return false;
            try
            {
                long epoch = ++selectionEpoch;
                string marker = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),
                    "BeyondCommanderNative", "accounts", "account-" + id, "commander-window.txt");
                var start = new ProcessStartInfo(exe) { WorkingDirectory = Path.GetDirectoryName(exe), UseShellExecute = false };
                start.Environment["BEYOND_SIGNAL_ACCOUNT"] = id;
                using var child = Process.Start(start);
                if (child == null) throw new Exception("无法启动本地 Signal。");
                long deadline = Now + 90000;
                while (!quitting && Now < deadline)
                {
                    await sleep(180);
                    if (quitting) return false;
                    var hwnd = NativeSignalWindow(marker, exe, out var pid);
                    if (hwnd == 0 || !W.IsWindowVisible(hwnd) || W.IsHungAppWindow(hwnd)) continue;
                    addTab(new Tab { key = key, type = "signal", name = "Signal · " + id,
                        pid = pid, selectionEpoch = epoch }, hwnd);
                    if (tabs.Any(t => t.key == key && t.hwnd == hwnd)) return true;
                }
                if (!quitting) throw new Exception("未能接入该账号的 Signal 窗口，请重新打开。");
                return false;
            }
            finally { openingNative.Remove(key); }
        }
        h("detectInstalled", a => DetectInstalledIpc());
        async Task<object> DetectInstalledIpc()
        {
            var adsT = engines.ads ? Task.FromResult(true) : Js.Catch(findAds(), false);
            var bitT = engines.bit ? Task.FromResult(true) : Js.Catch(bit.find(), false);
            bool adsOk = await adsT, bitOk = await bitT;
            bool newlyAds = !engines.ads && adsOk, newlyBit = !engines.bit && bitOk;
            engines.ads = adsOk; engines.bit = bitOk;
            if (newlyAds) await loadAdsList();
            if (newlyBit) await loadBitList();
            await detectInstalled();
            push();
            return new { ads = engines.ads || engines.adsInstalled, bit = engines.bit || engines.bitInstalled };
        }
        h("hostRect", a =>
        {
            var r = a[0];
            if (r == null) return null;
            var rr = new HostRectIn { x = J.Num(J.Get(r, "x")), y = J.Num(J.Get(r, "y")), w = J.Num(J.Get(r, "w")), h = J.Num(J.Get(r, "h")), epoch = (long)J.N0(r, "epoch") };
            var aid = J.Get(r, "activeId");
            int? rActive = aid == null ? null : (int?)J.Num(aid);
            if (!J.IsNum(J.Get(r, "epoch")) || J.Num(J.Get(r, "epoch")) != hostLayoutEpoch || rActive != activeId || !new[] { rr.x, rr.y, rr.w, rr.h }.All(double.IsFinite) || !J.IsNum(J.Get(r, "x")) || !J.IsNum(J.Get(r, "y")) || !J.IsNum(J.Get(r, "w")) || !J.IsNum(J.Get(r, "h")) || rr.w <= 0 || rr.h <= 0) return null;
            // 位置没变、窗口也都在该在的状态时，不再重新摆一遍窗口
            if (!awaitingHostRect && sameRect(hostRect, rr) && layoutSettled()) return null;
            bool switched = awaitingHostRect;
            hostRect = rr; awaitingHostRect = false; layout();
            if (switched) navSoon(0);
            return null;
        });
        h("hyInstall", a => { Js.Fire(hyInstall()); return hyState(); });
        h("hyInstallRuntime", a => { Js.Fire(hyInstallRuntime()); return hyState(); });   // R61：不等下载完，进度通过状态推送
        h("hyCancel", a => hyCancel());
        h("hyRemove", a => hyRemove());
        h("appIcons", a => AppIcons());
        async Task<object> AppIcons()
        {
            string adsExe = !string.IsNullOrEmpty(config.adsExe) && exists(config.adsExe) ? config.adsExe : await Js.Catch(findAdsExe(), "");
            string bitExe = !string.IsNullOrEmpty(config.bitExe) && exists(config.bitExe) ? config.bitExe : await Js.Catch(bit.findExe(), "");
            return new { ads = appIconOf(adsExe), bit = appIconOf(bitExe) };
        }
        h("inputOwner", a =>
        {
            string action = a.S(0); var t = activeTab();
            if (t == null || !a.IsNum(1) || t.id != a.N(1) || !a.IsNum(2) || hostLayoutEpoch != a.N(2)) return false;
            if (action == "endEdit") { t.shellEditing = false; return true; }
            if (action is "shell" or "edit")
            {
                long received = Now;
                long when = a.IsInt(3) ? Math.Min((long)a.N(3), received) : received;
                if (when < (t.pagePointer?.at ?? 0)) return false;
                t.shellIntentAt = Math.Max(when, t.shellIntentAt);
                t.shellEditing = action == "edit"; t.pagePointer = null; clearTimeout(t.inputWakeTimer); return true;
            }
            if (action == "toolbar")
            {
                if (t.addressEditing || t.shellEditing || overlay || away() || t.mode != "child") return false;
                var intent = t.pagePointer ?? new PagePointer { epoch = selectionEpoch, target = t.navActive, focus = 0 };
                t.pagePointer = intent;
                return returnPageFocus(t, intent, true);
            }
            return action == "page" && returnPageFocus(t, t.pagePointer);
        });
        h("repairChatInput", a =>
        {
            var t = activeTab();
            if (t == null || !a.IsNum(0) || t.id != a.N(0) || t.mode != "child" || overlay || themeSyncBusy ||
                t.parked || t.deferred || W.GetForegroundWindow() != hostHwnd ||
                !W.IsWindowVisible(t.hwnd) || W.GetParent(t.hwnd) != hostHwnd)
            { toast("请先回到这个聊天窗口，再恢复输入法。", "warn"); return false; }
            if (!focusInsideBrowser(t, W.ForegroundFocus()))
            {
                if (!responsive(t.hwnd, 40)) { toast("浏览器正在忙，请稍后再试。", "warn"); return false; }
                W.SetFocus(t.hwnd);  // 只在这个窗口菜单里明确点了才做
            }
            nint focus = W.ForegroundFocus();
            if (!focusInsideBrowser(t, focus)) { toast("未能连接网页输入框，请点回聊天输入框。", "warn"); return false; }
            queueInputModeWake(t, focus, false, true); return true;
        });
        h("nav", a => NavIpc(a.Str(0), a[1]));   // R42
        async Task<object> NavIpc(string kind, JsonNode arg)
        {
            try { return await navAction(kind, arg); }
            catch (Exception e) { log("own bar", kind, e.Message); toast("操作没成功：" + Friendly.Why(e), "warn"); return false; }
        }
        h("overlay", a => { bool was = overlay; modalOverlay = a.T(0); overlay = modalOverlay || appLock.Locked; layout(); if (was && !overlay) refocusSoon(); return null; });
        h("lockNow", a => appLock.LockNow("manual"));
        h("unlock", a => appLock.Unlock(a.Str(0)));
        h("setLockPin", a => { try { appLock.SetPin(a.Str(0), a.Str(1)); } catch (Exception e) { return new { ok = false, error = Friendly.Why(e) }; } push(); return new { ok = true }; });
        h("clearLock", a => { try { appLock.Clear(a.Str(0)); } catch (Exception e) { return new { ok = false, error = Friendly.Why(e) }; } push(); return new { ok = true }; });
        h("setLockAuto", a => { appLock.SetAuto(a.N(0)); push(); return appLock.Info(); });
        h("setRoundWindow", a => { config.roundWindow = a.T(0); saveConfig(); push(); return null; });   // R52c
        h("setCompatDisplay", a => { config.compatDisplay = a.T(0); saveConfig(); log("compat display set", a.T(0)); push(); return true; });   // R63：下次启动生效
        h("restartCommander", a => { log("restart requested"); setTimeout(() => { relaunchAfterQuit = true; Js.Fire(shutdown()); }, 300); return true; });
        h("setLockOnSystem", a => { appLock.SetOnSystem(a.T(0)); push(); return appLock.Info(); });
        h("select", a => { select(a.IsNum(0) ? (int?)a.N(0) : null, true, sendSelection); return null; });
        // R64：鼠标在左边某个窗口上停一下（还没点），先把它从后台省电 / 冻结里叫醒
        h("prewarm", a =>
        {
            var t = a.IsNum(0) ? tabs.FirstOrDefault(x => x.id == a.N(0)) : null;
            if (t == null || quitting || t == activeTab() || !(t.type is "chrome" or "ads" or "bit")) return false;
            if (Now - t.prewarmAt < 5000) return true;
            t.prewarmAt = Now;
            try { bgSaver?.wake(t); } catch { }
            if (t.frozen) Js.Fire(Js.Catch(setFrozen(t, false)));
            return true;
        });
        h("closeTab", a => { var t = a.IsNum(0) ? tabs.FirstOrDefault(x => x.id == a.N(0)) : null; return t != null ? closeTab(t, true) : null; });
        h("openWs", a =>
        {
            string key = a.Str(0);
            if (!resourceOkToOpen(key)) return null;
            if (key.StartsWith("chrome:", StringComparison.Ordinal)) { var n = listProfiles().FirstOrDefault(x => "chrome:" + x.ToLowerInvariant() == key); if (n != null) return openChrome(n); toast("找不到这个分身。", "warn"); return null; }
            if (key.StartsWith("ads:", StringComparison.Ordinal)) { var ad = config.adsWorkspaces.FirstOrDefault(x => "ads:" + x.userId == key); return ad != null ? openAds(ad.userId, ad.name != "" ? ad.name : ("环境 " + ad.serial)) : null; }
            if (key.StartsWith("bit:", StringComparison.Ordinal)) { var b = config.bitWorkspaces.FirstOrDefault(x => "bit:" + x.id == key); return b != null ? openBit(b.id, b.name != "" ? b.name : ("比特环境 " + b.seq)) : null; }
            return null;
        });
        h("closeWs", a => { var t = tabs.FirstOrDefault(x => x.key == a.Str(0)); return t != null ? closeTab(t, true) : null; });
        h("setOrdinaryChrome", a =>
        {
            string key = a.Str(0);
            if (!a.IsBool(1) || !listProfiles().Any(n => "chrome:" + n.ToLowerInvariant() == key)) throw new Exception("找不到这个谷歌分身。");
            if (tabs.Any(t => t.key == key) || pending.Any(p => p.key == key)) throw new Exception("请先关闭这个分身，再切换打开方式。");
            setOrdinaryChrome(key, a.IsTrue(1)); return true;
        });
        h("copyPatchFolder", a =>
        {
            if (!File.Exists(Path.Combine(PATCH_DIR, "manifest.json"))) throw new Exception("缺少翻译补丁文件，请重新运行安装包修复。");
            clipboardSet(PATCH_DIR);
            var t = tabs.FirstOrDefault(item => item.key == a.Str(0) && item.ordinary);
            if (t != null && !quitting)
            {
                select(t.id, true);
                try { openOrdinaryPage(t, "chrome://extensions/"); return new { copied = true, requested = true }; } catch { }
            }
            return new { copied = true, requested = false };
        });
        h("newChrome", a =>
        {
            string name = a.Str(0).Trim(); string note = a.S(1);
            if (!validName(name)) { toast("名称不能为空，也不能包含 \\ / : * ? \" < > | 这些字符。", "warn"); return null; }
            if (engines.chrome == "") { toast("这台电脑没有检测到谷歌 Chrome。", "warn"); return null; }
            if (!resourceOkToOpen("chrome:" + name.ToLowerInvariant())) return null;
            ChromeProfiles.Create(profilesRoot(), name, DEFAULT_PROFILES);
            profileListing = null;
            // 删过的分身可能在恢复的备份里留下旧设置
            string key = "chrome:" + name.ToLowerInvariant();
            if (config.ordinaryChrome.Contains(key)) setOrdinaryChrome(key, false);
            if (!string.IsNullOrEmpty(note)) setNote(key, note);
            return openChrome(name, new OpenOpts { fresh = true });
        });
        h("setBrowserNotifications", a =>
        {
            string key = a.Str(0);
            if (!isWsKey(key) || !a.IsBool(1)) throw new Exception("浏览器无效。");
            var old = config.mutedBrowsers;
            config.mutedBrowsers = old.Where(k => k != key).ToList();
            if (!a.IsTrue(1)) config.mutedBrowsers.Add(key);
            try { saveConfig(); } catch { config.mutedBrowsers = old; throw; }
            updateUnreadIndicator(Now, true); push(); return true;
        });
        // R55：右键“保持活跃 / 深度静默”
        h("setBgMode", a =>
        {
            string key = a.Str(0), mode = a.S(1);
            if (!isWsKey(key) || !(mode is "keep" or "deep" or "auto")) throw new Exception("设置无效。");
            config.bgModes = new Dictionary<string, string>(config.bgModes ?? new()); if (mode == "auto") config.bgModes.Remove(key); else config.bgModes[key] = mode;
            saveConfig(); push();
            toast(mode == "keep" ? "这个窗口切走也保持全速。" : mode == "deep" ? "这个窗口在后台会暂停网页脚本，可能暂停实时消息；切回后立即恢复。" : "这个窗口切走 15 秒后自动省电，消息照常收。", "ok");
            return true;
        });
        // R56：右键“随指挥舱启动”
        h("setAutoLaunch", a =>
        {
            string key = a.Str(0);
            if (!isWsKey(key)) throw new Exception("设置无效。");
            config.autoLaunch = new Dictionary<string, bool>(config.autoLaunch); if (a.T(1)) config.autoLaunch[key] = true; else config.autoLaunch.Remove(key);
            saveConfig(); push();
            int n = config.autoLaunch.Count;
            toast(a.T(1) ? "已设为随指挥舱启动。以后打开指挥舱只自动打开打勾的窗口（现在共 " + n + " 个）。" : n > 0 ? "这个窗口不再随指挥舱启动（还有 " + n + " 个会自动打开）。" : "已取消。没有打勾的窗口了，启动时按设置恢复上次开着的窗口。", "ok");
            return true;
        });
    }
}

// 程序图标（照 nativeImage.createThumbnailFromPath）：用系统的缩略图接口取 96×96，透明背景，转成 data: 图片
internal static class IconTools
{
    [StructLayout(LayoutKind.Sequential)] struct SIZE { public int cx, cy; }
    [ComImport, Guid("bcc18b79-ba16-442f-80c4-8a59c30c463b"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IShellItemImageFactory { [PreserveSig] int GetImage(SIZE size, int flags, out nint phbm); }
    [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
    static extern void SHCreateItemFromParsingName(string path, nint pbc, [MarshalAs(UnmanagedType.LPStruct)] Guid riid, [MarshalAs(UnmanagedType.Interface)] out IShellItemImageFactory ppv);
    [StructLayout(LayoutKind.Sequential)] struct BITMAP { public int bmType, bmWidth, bmHeight, bmWidthBytes; public ushort bmPlanes, bmBitsPixel; public nint bmBits; }
    [DllImport("gdi32.dll")] static extern int GetObject(nint h, int size, out BITMAP bmp);

    public static string FileIconDataUrl(string file, int size)
    {
        nint hbm = 0;
        try
        {
            SHCreateItemFromParsingName(file, 0, typeof(IShellItemImageFactory).GUID, out var f);
            if (f.GetImage(new SIZE { cx = size, cy = size }, 0x1 | 0x4 /* BIGGERSIZEOK | ICONONLY */, out hbm) != 0 || hbm == 0) return Fallback(file);
            if (GetObject(hbm, Marshal.SizeOf<BITMAP>(), out var bm) == 0 || bm.bmBits == 0 || bm.bmBitsPixel != 32) { using var b0 = Image.FromHbitmap(hbm); return ToUrl(b0); }
            using var raw = new Bitmap(bm.bmWidth, Math.Abs(bm.bmHeight), bm.bmWidthBytes, PixelFormat.Format32bppPArgb, bm.bmBits);
            using var copy = new Bitmap(raw);
            if (bm.bmHeight > 0) copy.RotateFlip(RotateFlipType.RotateNoneFlipY);   // 自下而上的位图
            return ToUrl(copy);
        }
        catch { return Fallback(file); }
        finally { if (hbm != 0) W.DeleteObject(hbm); }
    }

    static string Fallback(string file)
    {
        try { using var ic = Icon.ExtractAssociatedIcon(file); if (ic == null) return ""; using var b = ic.ToBitmap(); return ToUrl(b); }
        catch { return ""; }
    }

    static string ToUrl(Image img)
    {
        using var ms = new MemoryStream();
        img.Save(ms, ImageFormat.Png);
        return "data:image/png;base64," + Convert.ToBase64String(ms.ToArray());
    }
}
