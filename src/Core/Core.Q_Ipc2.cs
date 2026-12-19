using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BeyondShell;

// main.js 第 4511~4650 行：界面调过来的请求（第二批）：体检、分组、侧栏排序、图标、ADS / 比特、捕获、目录、Key、角标、改名
internal static partial class Core
{
    static string groupName(string n) => Js.Slice((n ?? "").Trim(), 0, 30);
    static string dispName(string key, string fallback) => config.aliases.TryGetValue(key ?? "", out var a) && !string.IsNullOrEmpty(a) ? a : fallback;

    static string comfortMode="balanced";
    static void registerIpc2()
    {
        h("healthSnapshot", a => healthSnapshot());
        h("coverShown", a => { if (coverWait != null && a.IsNum(0) && coverWait.Value.id == a.N(0)) coverWait.Value.done(); return true; });   // R59
        h("healthClear", a => { Health.Mon.Clear(); push(); return true; });
        h("healthMark", a => healthMark("button"));
        h("healthFix", a =>
        {
            string id = a.Str(0);
            if(id is "eco" or "balanced" or "smooth"){
                comfortMode=lightStartup?"eco":id;
                if(desktopPet!=null)desktopPet.Performance=id;
                return true;
            }
            if(id=="repairLocal"){
                var tab=activeTab();
                if(quitting || restoringSession || themeSyncBusy || awaitingHostRect || appLock?.Locked==true)return false;
                if(tab!=null && isBrowserTab(tab))patchMonitor?.RecheckSoon(tab,0);
                var epoch=selectionEpoch;
                setTimeout(()=>{
                    if(quitting || restoringSession || epoch!=selectionEpoch || tab!=activeTab() || tab==null ||
                       away() || overlay || themeSyncBusy || awaitingHostRect || !tab.OwnsWindow || appLock?.Locked==true)return;
                    layout();
                },250);
                return true;
            }
            if (id == "taskmgr") { try { Process.Start(new ProcessStartInfo { FileName = "taskmgr.exe", UseShellExecute = true })?.Dispose(); } catch { } return true; }
            if (id == "saverOff") { config.bgSaver = false; saveConfig(); try { bgSaver?.setEnabled(false, tabs); } catch { } push(); toast("后台省电已关闭（设置里可以再打开）。", "ok"); return true; }
            return false;
        });
        h("setBgSaver", a => { config.bgSaver = a.T(0); saveConfig(); try { bgSaver?.setEnabled(a.T(0), tabs); } catch { } push(); return true; });
        h("setNote", a => { setNote(a.Str(0), J.Truthy(a[1]) ? a.S(1) : null); return null; });
        // ---- 自定义分组
        h("addGroup", a =>
        {
            string name = groupName(a.S(0)); if (name == "") throw new Exception("请填写分组名称。");
            if (config.groups.Any(g => g.name == name)) throw new Exception($"已经有叫「{name}」的分组了。");
            string id = "g" + Js.Base36(Now) + Js.RandomId(4);
            config.groups.Add(new Group { id = id, name = name }); saveConfig(); push(); return id;
        });
        h("renameGroup", a =>
        {
            var g = config.groups.FirstOrDefault(x => x.id == a.Str(0)); string name = groupName(a.S(1));
            if (g == null || name == "") return null; if (config.groups.Any(x => x != g && x.name == name)) throw new Exception($"已经有叫「{name}」的分组了。");
            g.name = name; saveConfig(); push(); return null;
        });
        h("delGroup", a =>
        {   // 删掉分组：里面的窗口回到默认的“谷歌 / ADS”分组，窗口本身不动
            string id = a.Str(0); config.groups = config.groups.Where(g => g.id != id).ToList();
            foreach (var (k, v) in config.groupOf.ToList()) if (v == id) config.groupOf.Remove(k);
            saveConfig(); push(); return null;
        });
        h("moveGroup", a =>
        {
            int i = config.groups.FindIndex(g => g.id == a.Str(0)), j = i + (a.N(1) < 0 ? -1 : 1);
            if (i < 0 || j < 0 || j >= config.groups.Count) return null;
            (config.groups[i], config.groups[j]) = (config.groups[j], config.groups[i]); saveConfig(); push(); return null;
        });
        h("moveSidebar", a =>
        {
            var snap = snapshot();
            var ws = J.Items(snap["workspaces"]).Select(w => new SideWs { key = J.Str(J.Get(w, "key")), type = J.Str(J.Get(w, "type")), group = J.Str(J.Get(w, "group")) }).ToList();
            string source = a.Str(1);
            var result = SidebarOrder.Move(config.groups, config.sidebarOrder, ws, a.S(0), source, a.S(2), a.S(3));
            if (result == null) throw new Exception("列表已变化，请重新选择位置。");
            var previousOrder = config.sidebarOrder; var previousGroups = config.groupOf;
            config.sidebarOrder = result.order;
            if (a.S(0) != "sections")
            {
                config.groupOf = new Dictionary<string, string>(previousGroups);
                if (!string.IsNullOrEmpty(result.newGroup)) config.groupOf[source] = result.newGroup;
                else config.groupOf.Remove(source);
            }
            try { saveConfig(); }
            catch { config.sidebarOrder = previousOrder; config.groupOf = previousGroups; throw; }
            push(); return null;
        });
        h("setGroup", a =>
        {
            string key = a.Str(0); if (!isWsKey(key)) return null;
            string id = a.S(1);
            if (!string.IsNullOrEmpty(id) && config.groups.Any(g => g.id == id)) config.groupOf[key] = id; else config.groupOf.Remove(key);
            saveConfig(); push(); return null;
        });
        // 自定义图标：颜色 + 1~2 个字 / 表情，或者一张小图片（界面已缩成 96×96 PNG）
        h("setIcon", a =>
        {
            string key = a.Str(0); if (!isWsKey(key)) throw new Exception("工作区无效，图标未保存。");
            WsIcon next = null; var icon = a[1];
            if (J.Truthy(icon))
            {
                string bg = Regex.IsMatch(J.S(icon, "bg"), "^#[0-9a-f]{6}$", RegexOptions.IgnoreCase) ? J.S(icon, "bg") : "";
                string text = Js.Chars(J.S(icon, "text"), 2);
                var imgN = J.Get(icon, "img");
                string img = J.IsStr(imgN) && Regex.IsMatch(J.Str(imgN), @"^data:image/png;base64,[A-Za-z0-9+/=]+$") && J.Str(imgN).Length < 120000 ? J.Str(imgN) : "";
                if (J.Truthy(imgN) && img == "") throw new Exception("图标图片必须为有效的小尺寸 PNG，图标未保存。");
                if (bg == "" && text == "" && img == "") throw new Exception("图标内容无效，图标未保存。");
                next = new WsIcon { bg = bg, text = text, img = img };
            }
            config.icons.TryGetValue(key, out var previous);
            if (next != null) config.icons[key] = next; else config.icons.Remove(key);
            try { saveConfig(); }
            catch { if (previous == null) config.icons.Remove(key); else config.icons[key] = previous; throw; }
            push(); return new { ok = true, icon = next };
        });
        h("openAds", a => openAds(a.Str(0), a.Str(1)));
        h("reloadAds", a => ReloadAds());
        async Task ReloadAds() { await ensureAdsReady(); await loadAdsList(); push(); }
        h("deleteChrome", a => deleteChrome(a.Str(0), a.S(1)));
        h("removeAds", a => removeAds(a.Str(0)));
        h("addAds", a => { foreach (var x in J.Items(a[0]).Take(200)) if (x != null && J.Truthy(J.Get(x, "id"))) addAdsWorkspace(J.Str(J.Get(x, "id")), J.S(x, "name"), J.S(x, "serial")); push(); return null; });
        h("openAdsClient", a => openAdsEditor(settingsOnly: true));
        h("adsEditor", a => openAdsEditor(a.T(0)));
        // 比特浏览器
        h("reloadBit", a => ReloadBit());
        async Task ReloadBit() { await ensureBitReady(); await loadBitList(); push(); }
        h("addBit", a => { foreach (var x in J.Items(a[0]).Take(500)) if (x != null && J.Truthy(J.Get(x, "id"))) addBitWorkspace(J.Str(J.Get(x, "id")), J.S(x, "name"), J.S(x, "seq"), J.S(x, "remark")); push(); return null; });
        h("removeBit", a => removeBit(a.Str(0)));
        h("createBit", a => createBitProfile(a[0] as JsonObject ?? new JsonObject()));
        h("bitEditor", a => openBitClient());
        h("setBitConfig", a => SetBitConfig(a[0]));
        async Task<object> SetBitConfig(JsonNode opts)
        {
            if (J.IsStr(J.Get(opts, "url")))
            {
                string raw = J.Str(J.Get(opts, "url")).Trim();
                string url = normalizeBitUrl(raw);
                if (raw != "" && url == "") return new { ok = false, error = "比特浏览器本地接口只能填写本机地址或端口。" };
                config.bitUrl = url;
            }
            if (J.IsStr(J.Get(opts, "key"))) config.bitKey = J.Str(J.Get(opts, "key")).Trim();
            saveConfig();
            engines.bit = await bit.find(); await loadBitList(); push();
            toast(engines.bit ? "比特浏览器已连上。" : "比特浏览器还没连上：请确认客户端已打开并登录、“本地 API”已开启，地址和 Key 填写正确。", engines.bit ? "ok" : "warn");
            return new { ok = engines.bit };
        }
        h("captureList", a => captureList());
        h("capture", a =>
        {
            foreach (var x in J.Items(a[0]))
            {
                nint hwnd = (nint)(long)J.N0(x, "hwnd");
                if (!W.IsWindow(hwnd) || tabs.Any(t => t.hwnd == hwnd)) continue;
                addTab(new Tab { type = "capture", name = Js.Slice(J.Truthy(J.Get(x, "title")) ? J.Str(J.Get(x, "title")) : "外部窗口", 0, 30), key = "capture:" + (long)hwnd }, hwnd);
            }
            return null;
        });
        h("setDownloadAccel", a => {
            bool old = config.downloadAccel;
            config.downloadAccel = a.T(0);
            try { saveConfig(); } catch { config.downloadAccel = old; throw; }
            FastDownloader.Enabled = config.downloadAccel;
            push(); return true;
        });
        h("downloadFolder", a => ChangeDownloadFolder(a.T(0)));
        h("pickPath", a =>
        {
            using var dlg = new FolderBrowserDialog { Description = "选择 Chrome 分身的保存目录", UseDescriptionForTitle = true, SelectedPath = profilesRoot(), ShowNewFolderButton = true };
            if (dlg.ShowDialog(mainWin) == DialogResult.OK && !string.IsNullOrEmpty(dlg.SelectedPath))
            { config.profilesRoot = dlg.SelectedPath; saveConfig(); toast("分身保存目录已改为 " + dlg.SelectedPath, "ok"); push(); }
            return null;
        });
        h("setAdsServiceMode", a =>
        {
            bool on = a.T(0);
            if (on) adsServiceLaunchArgs(config.adsKey, config.adsUrl);
            config.adsServiceMode = on; saveConfig(); push();
            toast(on ? "已开启 ADS 无界面服务：先正常退出 ADS 客户端，再重启指挥舱生效。现有窗口不会自动关闭。" : "已关闭 ADS 无界面服务，下次启动生效。", "ok");
            return null;
        });
        h("setKey", a => { config.adsKey = a.S(0)?.Trim() ?? ""; if (config.adsKey == "") config.adsServiceMode = false; saveConfig(); toast(config.adsKey != "" ? "Key 已保存在本机 config.json。" : "已清除 Key。", "ok"); push(); return null; });
        // AdsPower 设置：本地接口地址（可以只填端口）+ API Key。和比特浏览器的设置一样，保存后立刻按新地址重连
        h("setAdsConfig", a => SetAdsConfig(a[0]));
        async Task<object> SetAdsConfig(JsonNode opts)
        {
            if (J.IsStr(J.Get(opts, "url")))
            {
                string u = J.Str(J.Get(opts, "url")).Trim();
                if (u != "")
                {
                    if (System.Text.RegularExpressions.Regex.IsMatch(u, @"^\d{2,5}$")) u = "127.0.0.1:" + u;
                    if (!u.Contains("://")) u = "http://" + u;
                    string b = loopbackBase(u);
                    if (b == "") { toast("AdsPower 本地接口只能填本机地址，比如 127.0.0.1:50325 或只填端口 50325。", "warn"); return new { ok = false }; }
                    u = b;
                }
                config.adsUrl = u;
            }
            if (J.IsStr(J.Get(opts, "key"))) { config.adsKey = J.Str(J.Get(opts, "key")).Trim(); if (config.adsKey == "") config.adsServiceMode = false; }
            saveConfig();
            engines.ads = await findAds(); push();
            toast(engines.ads ? "AdsPower 已连上（" + engines.adsBase + "）。" : "AdsPower 还没连上：请确认客户端已打开并登录，地址和端口与 ADS「API」页面里显示的一致。", engines.ads ? "ok" : "warn");
            return new { ok = engines.ads };
        }
        h("setBadge", _ => null); // Older UI builds still acknowledge unreadTotal. Native code owns the overlay.
        h("setRestore", a => { config.restoreOnStart = a.T(0); saveConfig(); push(); return null; });
        // 使用须知看过了：记下版本（以后内容大改时提高版本号，可以再给所有人弹一次）
        h("noticeSeen", a => { int v = (int)a.N0(0); if (v > config.noticeVersion) { config.noticeVersion = v; saveConfig(); } return null; });
        // ---- 改名字：Chrome 分身只改指挥舱里显示的名字；ADS 环境可以顺便把 AdsPower 里的环境名一起改掉（syncAds）
        h("rename", a => Rename(a.Str(0), Js.Slice(a.Str(1).Trim(), 0, 60), a.T(2)));
        async Task Rename(string key, string name, bool syncAds)
        {
            if (name == "") { config.aliases.Remove(key); saveConfig(); push(); return; }
            if (key.StartsWith("ads:", StringComparison.Ordinal) && syncAds && engines.ads)
            {
                string userId = key[4..];
                await ads("/api/v1/user/update", new AdsOpts { body = new { user_id = userId, name } });
                var w = config.adsWorkspaces.FirstOrDefault(x => x.userId == userId); if (w != null) w.name = name;
                var r = adsList.FirstOrDefault(x => adsUserId(x) == userId); if (r != null) r["name"] = name;
                config.aliases.Remove(key);
                toast($"已改名为「{name}」，AdsPower 里也同步改了。", "ok");
            }
            else
            {
                config.aliases[key] = name;
                toast($"已改名为「{name}」。", "ok");
            }
            foreach (var t in tabs) if (t.key == key) t.name = name;
            saveConfig(); push();
        }
    }
}

// 任务栏图标上的小角标（照 setOverlayIcon）
internal static class Taskbar
{
    [ComImport, Guid("ea1afb91-9e28-4b86-90e9-9e9f8a5eefaf"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface ITaskbarList3
    {
        void HrInit(); void AddTab(nint hwnd); void DeleteTab(nint hwnd); void ActivateTab(nint hwnd); void SetActiveAlt(nint hwnd);
        void MarkFullscreenWindow(nint hwnd, [MarshalAs(UnmanagedType.Bool)] bool fullscreen);
        void SetProgressValue(nint hwnd, ulong done, ulong total); void SetProgressState(nint hwnd, int flags);
        void RegisterTab(nint tab, nint mdi); void UnregisterTab(nint tab); void SetTabOrder(nint tab, nint before); void SetTabActive(nint tab, nint mdi, uint reserved);
        void ThumbBarAddButtons(nint hwnd, uint count, nint buttons); void ThumbBarUpdateButtons(nint hwnd, uint count, nint buttons); void ThumbBarSetImageList(nint hwnd, nint himl);
        void SetOverlayIcon(nint hwnd, nint icon, [MarshalAs(UnmanagedType.LPWStr)] string description);
    }
    [ComImport, Guid("56FDF344-FD6D-11d0-958A-006097C9A090"), ClassInterface(ClassInterfaceType.None)] class TaskbarListCls { }
    [DllImport("user32.dll")] static extern bool DestroyIcon(nint h);

    internal static string Label(int count) => count <= 0 ? "" : count > 99 ? "99+" : count.ToString();

    internal static Bitmap Badge(int count)
    {
        var image = new Bitmap(64, 64);
        using var g = Graphics.FromImage(image);
        g.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
        g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.AntiAliasGridFit;
        using var red = new SolidBrush(Color.FromArgb(222, 35, 57));
        g.FillEllipse(red, 0, 0, 64, 64);
        using var font = new Font("Segoe UI", count > 99 ? 29 : count > 9 ? 39 : 46, FontStyle.Bold, GraphicsUnit.Pixel);
        using var format = new StringFormat { Alignment = StringAlignment.Center, LineAlignment = StringAlignment.Center,
            FormatFlags = StringFormatFlags.NoWrap };
        g.DrawString(Label(count), font, Brushes.White, new RectangleF(-4,-2,72,64), format);
        return image;
    }

    internal static void SetOverlay(nint hwnd, int count)
    {
        // Explorer copies the icon. Never keep a COM proxy across Explorer restarts.
        var list = (ITaskbarList3)new TaskbarListCls();
        nint icon = 0;
        try
        {
            list.HrInit();
            if (count > 0)
            {
                using var image = Badge(count);
                icon = image.GetHicon();
            }
            list.SetOverlayIcon(hwnd, icon, count > 0 ? $"{count} 条未读" : "");
        }
        finally
        {
            if (icon != 0) DestroyIcon(icon);
            Marshal.ReleaseComObject(list);
        }
    }
}
