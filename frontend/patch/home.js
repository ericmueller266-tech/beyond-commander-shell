'use strict';
// Beyond 出海工作台：平台入口（常用的排前面）、自己的快捷入口、工具。资料存在这个浏览器的扩展存储里。
const $ = id => document.getElementById(id);
const G = {   // 角标小图（自己画的通用图形）
  chat: ['M5 6h14a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1h-8l-4 3v-3H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1z'],
  cam: ['M4 8h3l2-2h6l2 2h3v10H4z', 'M12 11a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z'],
  phone: ['M7 4h4l1 4-2 1.5a10 10 0 0 0 4.5 4.5L16 12l4 1v4a2 2 0 0 1-2 2A15 15 0 0 1 5 6a2 2 0 0 1 2-2z'],
  heart: ['M12 19s-7-4.4-7-9.3A3.8 3.8 0 0 1 12 7a3.8 3.8 0 0 1 7 2.7C19 14.6 12 19 12 19z'],
  link: ['M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1', 'M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1'],
  box: ['M4 8l8-4 8 4-8 4z', 'M4 8v8l8 4 8-4V8', 'M12 12v8'],
  shield: ['M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z'],
  x: ['M6 6l12 12M18 6L6 18'],
};
const PLATFORMS = [
  { id: 'wa', name: 'WhatsApp', url: 'https://web.whatsapp.com/', site: 'web.whatsapp.com', t: 'W', m: '#13a35b', m2: '#36d07f', g: 'chat', tags: ['输入翻译', '消息翻译', '客户跟进'] },
  { id: 'telegram-k', name: 'Telegram Web K', url: 'https://web.telegram.org/k/', site: 'web.telegram.org', t: 'TG', m: '#229ed9', m2: '#41b5ed', g: 'chat', tags: ['输入翻译', '消息翻译'] },
  { id: 'telegram-a', name: 'Telegram Web A', url: 'https://web.telegram.org/a/', site: 'web.telegram.org', t: 'TG', m: '#229ed9', m2: '#41b5ed', g: 'chat', tags: ['输入翻译', '消息翻译'] },
  { id: 'ig', name: 'Instagram', url: 'https://www.instagram.com/direct/inbox/', site: 'instagram.com', t: 'IG', m: '#c1357f', m2: '#f3743f', g: 'cam', tags: ['私信翻译'] },
  { id: 'ms', name: 'Messenger', url: 'https://www.messenger.com/', site: 'messenger.com', t: 'M', m: '#1767e8', m2: '#4aa2ff', g: 'chat', tags: ['Facebook 私信翻译'] },
  { id: 'sg', name: 'Signal', url: 'http://127.0.0.1:7790/', site: 'signal.org', t: 'S', m: '#2f63d8', m2: '#5d8cf5', g: 'chat', tags: ['需要 Signal 面板在运行'] },
  { id: 'tn', name: 'TextNow', url: 'https://www.textnow.com/messaging', site: 'textnow.com', t: 'TN', m: '#6d35e0', m2: '#9b6cf5', g: 'phone', tags: ['短信翻译'] },
  { id: 'gv', name: 'Google Voice', url: 'https://voice.google.com/u/0/messages', site: 'voice.google.com', t: 'GV', m: '#1a8a3f', m2: '#3cc06a', g: 'phone', tags: ['短信翻译'] },
  { id: 'sc', name: 'Snapchat', url: 'https://www.snapchat.com/web', site: 'snapchat.com', t: 'SC', m: '#d09a00', m2: '#f5c518', g: 'cam', tags: ['聊天翻译'] },
  { id: 'pof', name: 'Plenty of Fish', url: 'https://www.pof.com/', site: 'pof.com', t: 'P', m: '#dd5726', m2: '#ff8a4c', g: 'heart', tags: ['聊天翻译'] },
];
const TOOLS = [
  { id: 'data', name: '资料与备份', url: chromeUrl('beyond-shell-v2/data.html'), t: '备', g: 'box', desc: '导出 / 导入翻译设置、话术、客户资料' },
];
function chromeUrl(p) { try { return chrome.runtime.getURL(p); } catch { return p; } }

// ---------- 存储（扩展里用 chrome.storage，单独打开测试时退回 localStorage）
const has = typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local;
const store = {
  async get(k, d, failed=d) { try { if (has) { const r = await chrome.storage.local.get(k); return Object.hasOwn(r,k) ? r[k] : d; } const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return failed; } },
  async set(k, v) { try { if (has) await chrome.storage.local.set({ [k]: v }); else localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } },
};

function el(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') n.className = v; else if (k === 'text') n.textContent = v; else if (k.startsWith('on')) n.addEventListener(k.slice(2), v); else n.setAttribute(k, v);
  }
  for (const c of kids.flat()) if (c != null) n.append(c);
  return n;
}
function svg(paths) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true');
  for (const d of paths) { const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', d); s.append(p); }
  return s;
}
// 只有内置平台可向图标服务请求公开域名。自定义入口仅在本地按名称绘制。
const favicon = site => `https://www.google.com/s2/favicons?domain=${encodeURIComponent(site)}&sz=128`;
// 指挥舱自带的平台图标（和左侧栏同一套），按平台名字找
const HOME_BRAND = {"WhatsApp":"data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHhtbG5zOnhsaW5rPSJodHRwOi8vd3d3LnczLm9yZy8xOTk5L3hsaW5rIiB2aWV3Qm94PSIwIDAgOTYgOTYiPjxjaXJjbGUgY3g9IjQ4IiBjeT0iNDgiIHI9IjQ4IiBmaWxsPSIjZmZmZmZmIi8+PHN2ZyB4PSIxNCIgeT0iMTQiIHdpZHRoPSI2OCIgaGVpZ2h0PSI2OCIgdmlld0JveD0iMCAwIDI1NiAyNTgiPjxkZWZzPjxsaW5lYXJHcmFkaWVudCBpZD0iYjFTVkdLM0tacTQ5VSIgeDE9IjUwJSIgeDI9IjUwJSIgeTE9IjEwMCUiIHkyPSIwJSI+PHN0b3Agb2Zmc2V0PSIwJSIgc3RvcC1jb2xvcj0iIzFmYWYzOCIvPjxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iIzYwZDY2OSIvPjwvbGluZWFyR3JhZGllbnQ+PGxpbmVhckdyYWRpZW50IGlkPSJiMVNWR2VmTWtvRU9kIiB4MT0iNTAlIiB4Mj0iNTAlIiB5MT0iMTAwJSIgeTI9IjAlIj48c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjZjlmOWY5Ii8+PHN0b3Agb2Zmc2V0PSIxMDAlIiBzdG9wLWNvbG9yPSIjZmZmIi8+PC9saW5lYXJHcmFkaWVudD48L2RlZnM+PHBhdGggZmlsbD0idXJsKCNiMVNWR0szS1pxNDlVKSIgZD0iTTUuNDYzIDEyNy40NTZjLS4wMDYgMjEuNjc3IDUuNjU4IDQyLjg0MyAxNi40MjggNjEuNDk5TDQuNDMzIDI1Mi42OTdsNjUuMjMyLTE3LjEwNGExMjMgMTIzIDAgMCAwIDU4LjggMTQuOTdoLjA1NGM2Ny44MTUgMCAxMjMuMDE4LTU1LjE4MyAxMjMuMDQ3LTEyMy4wMWMuMDEzLTMyLjg2Ny0xMi43NzUtNjMuNzczLTM2LjAwOS04Ny4wMjVjLTIzLjIzLTIzLjI1LTU0LjEyNS0zNi4wNjEtODcuMDQzLTM2LjA3NmMtNjcuODIzIDAtMTIzLjAyMiA1NS4xOC0xMjMuMDUgMTIzLjAwNCIvPjxwYXRoIGZpbGw9InVybCgjYjFTVkdlZk1rb0VPZCkiIGQ9Ik0xLjA3IDEyNy40MTZjLS4wMDcgMjIuNDU3IDUuODYgNDQuMzggMTcuMDE0IDYzLjcwNEwwIDI1Ny4xNDdsNjcuNTcxLTE3LjcxN2MxOC42MTggMTAuMTUxIDM5LjU4IDE1LjUwMyA2MC45MSAxNS41MTFoLjA1NWM3MC4yNDggMCAxMjcuNDM0LTU3LjE2OCAxMjcuNDY0LTEyNy40MjNjLjAxMi0zNC4wNDgtMTMuMjM2LTY2LjA2NS0zNy4zLTkwLjE1QzE5NC42MzMgMTMuMjg2IDE2Mi42MzMuMDE0IDEyOC41MzYgMEM1OC4yNzYgMCAxLjA5OSA1Ny4xNiAxLjA3MSAxMjcuNDE2bTQwLjI0IDYwLjM3NmwtMi41MjMtNC4wMDVjLTEwLjYwNi0xNi44NjQtMTYuMjA0LTM2LjM1Mi0xNi4xOTYtNTYuMzYzQzIyLjYxNCA2OS4wMjkgNzAuMTM4IDIxLjUyIDEyOC41NzYgMjEuNTJjMjguMy4wMTIgNTQuODk2IDExLjA0NCA3NC45IDMxLjA2YzIwLjAwMyAyMC4wMTggMzEuMDEgNDYuNjI4IDMxLjAwMyA3NC45M2MtLjAyNiA1OC4zOTUtNDcuNTUxIDEwNS45MS0xMDUuOTQzIDEwNS45MWgtLjA0MmMtMTkuMDEzLS4wMS0zNy42Ni01LjExNi01My45MjItMTQuNzY1bC0zLjg3LTIuMjk1bC00MC4wOTggMTAuNTEzeiIvPjxwYXRoIGZpbGw9IiNmZmYiIGQ9Ik05Ni42NzggNzQuMTQ4Yy0yLjM4Ni01LjMwMy00Ljg5Ny01LjQxLTcuMTY2LTUuNTAzYy0xLjg1OC0uMDgtMy45ODItLjA3NC02LjEwNC0uMDc0Yy0yLjEyNCAwLTUuNTc1Ljc5OS04LjQ5MiAzLjk4NGMtMi45MiAzLjE4OC0xMS4xNDggMTAuODkyLTExLjE0OCAyNi41NjFzMTEuNDEzIDMwLjgxMyAxMy4wMDQgMzIuOTRjMS41OTMgMi4xMjMgMjIuMDMzIDM1LjMwNyA1NC40MDUgNDguMDczYzI2LjkwNCAxMC42MDkgMzIuMzc5IDguNDk5IDM4LjIxOCA3Ljk2N2M1Ljg0LS41MyAxOC44NDQtNy43MDIgMjEuNDk3LTE1LjEzOWMyLjY1NS03LjQzNiAyLjY1NS0xMy44MSAxLjg1OS0xNS4xNDJjLS43OTYtMS4zMjctMi45Mi0yLjEyNC02LjEwNS0zLjcxNnMtMTguODQ0LTkuMjk4LTIxLjc2My0xMC4zNjFjLTIuOTItMS4wNjItNS4wNDMtMS41OTItNy4xNjcgMS41OTdjLTIuMTI0IDMuMTg0LTguMjIzIDEwLjM1Ni0xMC4wODIgMTIuNDhjLTEuODU3IDIuMTI5LTMuNzE2IDIuMzk0LTYuOS44MDFjLTMuMTg3LTEuNTk4LTEzLjQ0NC00Ljk1Ny0yNS42MTMtMTUuODA2Yy05LjQ2OC04LjQ0Mi0xNS44Ni0xOC44NjctMTcuNzE4LTIyLjA1NmMtMS44NTgtMy4xODQtLjE5OS00LjkxIDEuMzk4LTYuNDk3YzEuNDMxLTEuNDI3IDMuMTg2LTMuNzE5IDQuNzgtNS41NzhjMS41ODgtMS44NiAyLjExOC0zLjE4NyAzLjE4LTUuMzExYzEuMDYzLTIuMTI2LjUzMS0zLjk4Ni0uMjY0LTUuNTc5Yy0uNzk4LTEuNTkzLTYuOTg3LTE3LjM0My05LjgxOS0yMy42NCIvPjwvc3ZnPjwvc3ZnPg==","Instagram":"data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCA5NiA5NiI+PGRlZnM+PHJhZGlhbEdyYWRpZW50IGlkPSJpZ2JnIiBjeD0iMzAlIiBjeT0iMTA3JSIgcj0iMTUwJSI+PHN0b3Agb2Zmc2V0PSIwIiBzdG9wLWNvbG9yPSIjZmRmNDk3Ii8+PHN0b3Agb2Zmc2V0PSIuMDUiIHN0b3AtY29sb3I9IiNmZGY0OTciLz48c3RvcCBvZmZzZXQ9Ii40NSIgc3RvcC1jb2xvcj0iI2ZkNTk0OSIvPjxzdG9wIG9mZnNldD0iLjYiIHN0b3AtY29sb3I9IiNkNjI0OWYiLz48c3RvcCBvZmZzZXQ9Ii45IiBzdG9wLWNvbG9yPSIjMjg1YWViIi8+PC9yYWRpYWxHcmFkaWVudD48L2RlZnM+PGNpcmNsZSBjeD0iNDgiIGN5PSI0OCIgcj0iNDgiIGZpbGw9InVybCgjaWdiZykiLz48c3ZnIHg9IjI0IiB5PSIyNCIgd2lkdGg9IjQ4IiBoZWlnaHQ9IjQ4IiB2aWV3Qm94PSIwIDAgMjQgMjQiPjxwYXRoIGZpbGw9IiNmZmZmZmYiIGQ9Ik03LjAzMDEuMDg0Yy0xLjI3NjguMDYwMi0yLjE0ODcuMjY0LTIuOTExLjU2MzQtLjc4ODguMzA3NS0xLjQ1NzUuNzItMi4xMjI4IDEuMzg3Ny0uNjY1Mi42Njc3LTEuMDc1IDEuMzM2OC0xLjM4MDIgMi4xMjctLjI5NTQuNzYzOC0uNDk1NiAxLjYzNjUtLjU1MiAyLjkxNC0uMDU2NCAxLjI3NzUtLjA2ODkgMS42ODgyLS4wNjI2IDQuOTQ3LjAwNjIgMy4yNTg2LjAyMDYgMy42NjcxLjA4MjUgNC45NDczLjA2MSAxLjI3NjUuMjY0IDIuMTQ4Mi41NjM1IDIuOTEwNy4zMDguNzg4OS43MiAxLjQ1NzMgMS4zODggMi4xMjI4LjY2NzkuNjY1NSAxLjMzNjUgMS4wNzQzIDIuMTI4NSAxLjM4Ljc2MzIuMjk1IDEuNjM2MS40OTYxIDIuOTEzNC41NTIgMS4yNzczLjA1NiAxLjY4ODQuMDY5IDQuOTQ2Mi4wNjI3IDMuMjU3OC0uMDA2MiAzLjY2OC0uMDIwNyA0Ljk0NzgtLjA4MTQgMS4yOC0uMDYwNyAyLjE0Ny0uMjY1MiAyLjkwOTgtLjU2MzMuNzg4OS0uMzA4NiAxLjQ1NzgtLjcyIDIuMTIyOC0xLjM4ODEuNjY1LS42NjgyIDEuMDc0NS0xLjMzNzggMS4zNzk1LTIuMTI4NC4yOTU3LS43NjMyLjQ5NjYtMS42MzYuNTUyLTIuOTEyNC4wNTYtMS4yODA5LjA2OTItMS42ODk4LjA2My00Ljk0OC0uMDA2My0zLjI1ODMtLjAyMS0zLjY2NjgtLjA4MTctNC45NDY1LS4wNjA3LTEuMjc5Ny0uMjY0LTIuMTQ4Ny0uNTYzMy0yLjkxMTctLjMwODQtLjc4ODktLjcyLTEuNDU2OC0xLjM4NzYtMi4xMjI4QzIxLjI5ODIgMS4zMyAyMC42MjguOTIwOCAxOS44Mzc4LjYxNjUgMTkuMDc0LjMyMSAxOC4yMDE3LjExOTcgMTYuOTI0NC4wNjQ1IDE1LjY0NzEuMDA5MyAxNS4yMzYtLjAwNSAxMS45NzcuMDAxNCA4LjcxOC4wMDc2IDguMzEuMDIxNSA3LjAzMDEuMDgzOW0uMTQwMiAyMS42OTMyYy0xLjE3LS4wNTA5LTEuODA1My0uMjQ1My0yLjIyODctLjQwOC0uNTYwNi0uMjE2LS45Ni0uNDc3MS0xLjM4MTktLjg5NS0uNDIyLS40MTc4LS42ODExLS44MTg2LS45LTEuMzc4LS4xNjQ0LS40MjM0LS4zNjI0LTEuMDU4LS40MTcxLTIuMjI4LS4wNTk1LTEuMjY0NS0uMDcyLTEuNjQ0Mi0uMDc5LTQuODQ4LS4wMDctMy4yMDM3LjAwNTMtMy41ODMuMDYwNy00Ljg0OC4wNS0xLjE2OS4yNDU2LTEuODA1LjQwOC0yLjIyODIuMjE2LS41NjEzLjQ3NjItLjk2Ljg5NS0xLjM4MTYuNDE4OC0uNDIxNy44MTg0LS42ODE0IDEuMzc4My0uOTAwMy40MjMtLjE2NTEgMS4wNTc1LS4zNjE0IDIuMjI3LS40MTcxIDEuMjY1NS0uMDYgMS42NDQ3LS4wNzIgNC44NDgtLjA3OSAzLjIwMzMtLjAwNyAzLjU4MzUuMDA1IDQuODQ5NS4wNjA4IDEuMTY5LjA1MDggMS44MDUzLjI0NDUgMi4yMjguNDA4LjU2MDguMjE2Ljk2LjQ3NTQgMS4zODE2Ljg5NS40MjE3LjQxOTQuNjgxNi44MTc2LjkwMDUgMS4zNzg3LjE2NTMuNDIxNy4zNjE3IDEuMDU2LjQxNjkgMi4yMjYzLjA2MDIgMS4yNjU1LjA3MzkgMS42NDUuMDc5NiA0Ljg0OC4wMDU4IDMuMjAzLS4wMDU1IDMuNTgzNC0uMDYxIDQuODQ4LS4wNTEgMS4xNy0uMjQ1IDEuODA1NS0uNDA4IDIuMjI5NC0uMjE2LjU2MDQtLjQ3NjMuOTYtLjg5NTQgMS4zODE0LS40MTkuNDIxNS0uODE4MS42ODExLTEuMzc4My45LS40MjI0LjE2NDktMS4wNTc3LjM2MTctMi4yMjYyLjQxNzQtMS4yNjU2LjA1OTUtMS42NDQ4LjA3Mi00Ljg0OTMuMDc5LTMuMjA0NS4wMDctMy41ODI1LS4wMDYtNC44NDgtLjA2MDhNMTYuOTUzIDUuNTg2NEExLjQ0IDEuNDQgMCAxIDAgMTguMzkgNC4xNDRhMS40NCAxLjQ0IDAgMCAwLTEuNDM3IDEuNDQyNE01LjgzODUgMTIuMDEyYy4wMDY3IDMuNDAzMiAyLjc3MDYgNi4xNTU3IDYuMTczIDYuMTQ5MyAzLjQwMjYtLjAwNjUgNi4xNTctMi43NzAxIDYuMTUwNi02LjE3MzMtLjAwNjUtMy40MDMyLTIuNzcxLTYuMTU2NS02LjE3NC02LjE0OTgtMy40MDMuMDA2Ny02LjE1NiAyLjc3MS02LjE0OTYgNi4xNzM4TTggMTIuMDA3N2E0IDQgMCAxIDEgNC4wMDggMy45OTIxQTMuOTk5NiAzLjk5OTYgMCAwIDEgOCAxMi4wMDc3Ii8+PC9zdmc+PC9zdmc+","Messenger":"data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHhtbG5zOnhsaW5rPSJodHRwOi8vd3d3LnczLm9yZy8xOTk5L3hsaW5rIiB2aWV3Qm94PSIwIDAgOTYgOTYiPjxjaXJjbGUgY3g9IjQ4IiBjeT0iNDgiIHI9IjQ4IiBmaWxsPSIjZmZmZmZmIi8+PHN2ZyB4PSIxNiIgeT0iMTYiIHdpZHRoPSI2NCIgaGVpZ2h0PSI2NCIgdmlld0JveD0iMCAwIDI1NiAyNTYiPjxkZWZzPjxyYWRpYWxHcmFkaWVudCBpZD0iYjRTVkdocGhtWWMzRyIgY3g9IjE5LjI0NyUiIGN5PSI5OS40NjUlIiByPSIxMDguOTYlIiBmeD0iMTkuMjQ3JSIgZnk9Ijk5LjQ2NSUiPjxzdG9wIG9mZnNldD0iMCUiIHN0b3AtY29sb3I9IiMwOWYiLz48c3RvcCBvZmZzZXQ9IjYwLjk3NSUiIHN0b3AtY29sb3I9IiNhMDMzZmYiLz48c3RvcCBvZmZzZXQ9IjkzLjQ4MiUiIHN0b3AtY29sb3I9IiNmZjUyODAiLz48c3RvcCBvZmZzZXQ9IjEwMCUiIHN0b3AtY29sb3I9IiNmZjcwNjEiLz48L3JhZGlhbEdyYWRpZW50PjwvZGVmcz48cGF0aCBmaWxsPSJ1cmwoI2I0U1ZHaHBobVljM0cpIiBkPSJNMTI4IDBDNTUuODk0IDAgMCA1Mi44MTggMCAxMjQuMTZjMCAzNy4zMTcgMTUuMjkzIDY5LjU2MiA0MC4yIDkxLjgzNWMyLjA5IDEuODcxIDMuMzUyIDQuNDkzIDMuNDM4IDcuMjk4bC42OTcgMjIuNzdjLjIyMyA3LjI2MiA3LjcyNCAxMS45ODggMTQuMzcgOS4wNTRMODQuMTExIDI0My45YTEwLjIyIDEwLjIyIDAgMCAxIDYuODM3LS41MDFjMTEuNjc1IDMuMjEgMjQuMSA0LjkyIDM3LjA1MiA0LjkyYzcyLjEwNiAwIDEyOC01Mi44MTggMTI4LTEyNC4xNlMyMDAuMTA2IDAgMTI4IDAiLz48cGF0aCBmaWxsPSIjZmZmIiBkPSJtNTEuMTM3IDE2MC40N2wzNy42LTU5LjY1M2M1Ljk4LTkuNDkgMTguNzg4LTExLjg1MyAyNy43NjItNS4xMjNsMjkuOTA1IDIyLjQzYTcuNjggNy42OCAwIDAgMCA5LjI1Mi0uMDI3bDQwLjM4OC0zMC42NTJjNS4zOS00LjA5MSAxMi40MjggMi4zNiA4LjgyIDguMDg1bC0zNy42IDU5LjY1NGMtNS45ODEgOS40ODktMTguNzkgMTEuODUyLTI3Ljc2MyA1LjEyMmwtMjkuOTA2LTIyLjQzYTcuNjggNy42OCAwIDAgMC05LjI1LjAyN2wtNDAuMzkgMzAuNjUyYy01LjM5IDQuMDktMTIuNDI3LTIuMzYtOC44MTgtOC4wODUiLz48L3N2Zz48L3N2Zz4=","Signal":"data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHhtbG5zOnhsaW5rPSJodHRwOi8vd3d3LnczLm9yZy8xOTk5L3hsaW5rIiB2aWV3Qm94PSIwIDAgOTYgOTYiPjxjaXJjbGUgY3g9IjQ4IiBjeT0iNDgiIHI9IjQ4IiBmaWxsPSIjZmZmZmZmIi8+PHN2ZyB4PSIxNCIgeT0iMTQiIHdpZHRoPSI2OCIgaGVpZ2h0PSI2OCIgdmlld0JveD0iMCAwIDI1NiAyNTYiPjxwYXRoIGZpbGw9IiMzYTc2ZjAiIGQ9Im05Ny4yOCAzLjc0bDIuODggMTEuNjM5QTExNS43IDExNS43IDAgMCAwIDY4IDI4LjY3OGwtNi4xNi0xMC4yOEExMjcuNSAxMjcuNSAwIDAgMSA5Ny4yOCAzLjc0bTYxLjQ0IDBsLTIuODggMTEuNjM5QTExNS43IDExNS43IDAgMCAxIDE4OCAyOC42NzhsNi4yLTEwLjI4QTEyNy41IDEyNy41IDAgMCAwIDE1OC43MiAzLjc0TTE4LjQgNjEuODM1QTEyNy41IDEyNy41IDAgMCAwIDMuNzQgOTcuMjcybDExLjY0IDIuODhhMTE1LjcgMTE1LjcgMCAwIDEgMTMuMy0zMi4xNTd6TTEyIDEyNy45OWExMTYgMTE2IDAgMCAxIDEuMy0xNy4zNzlsLTExLjg2LTEuOGExMjguNCAxMjguNCAwIDAgMCAwIDM4LjM1OGwxMS44Ni0xLjhBMTE2IDExNiAwIDAgMSAxMiAxMjcuOTltMTgyLjE2IDEwOS41OTJsLTYuMTYtMTAuMjhhMTE1LjcgMTE1LjcgMCAwIDEtMzIuMTIgMTMuM2wyLjg4IDExLjYzOGExMjcuNSAxMjcuNSAwIDAgMCAzNS40LTE0LjY1OE0yNDQgMTI3Ljk5YTExNiAxMTYgMCAwIDEtMS4zIDE3LjM3OWwxMS44NiAxLjhhMTI4LjQgMTI4LjQgMCAwIDAgMC0zOC4zNTdsLTExLjg2IDEuOGExMTYgMTE2IDAgMCAxIDEuMyAxNy4zNzhtOC4yNiAzMC43MThsLTExLjY0LTIuODhhMTE1LjcgMTE1LjcgMCAwIDEtMTMuMyAzMi4xNTdsMTAuMjggNi4yYTEyNy41IDEyNy41IDAgMCAwIDE0LjY2LTM1LjQ3N00xNDUuMzggMjQyLjdhMTE2LjggMTE2LjggMCAwIDEtMzQuNzYgMGwtMS44IDExLjg2YTEyOC41IDEyOC41IDAgMCAwIDM4LjM2IDB6bTc2LTQ1Ljg5NmExMTYuNCAxMTYuNCAwIDAgMS0yNC41OCAyNC41NThsNy4xMiA5LjY1OWExMjguMiAxMjguMiAwIDAgMCAyNy4xMi0yNy4wMzh6TTE5Ni44IDM0LjYxN2ExMTYuNCAxMTYuNCAwIDAgMSAyNC41OCAyNC41NzhsOS42Ni03LjJBMTI4LjIgMTI4LjIgMCAwIDAgMjA0IDI0Ljk1OXpNMzQuNjIgNTkuMTk1QTExNi40IDExNi40IDAgMCAxIDU5LjIgMzQuNjE3TDUyIDI0Ljk1OGExMjguMiAxMjguMiAwIDAgMC0yNy4wNCAyNy4wMzh6bTIwMi45OCAyLjY0bC0xMC4yOCA2LjE2YTExNS43IDExNS43IDAgMCAxIDEzLjMgMzIuMTE3bDExLjY0LTIuODhhMTI3LjUgMTI3LjUgMCAwIDAtMTQuNjYtMzUuMzk3TTExMC42MiAxMy4zYTExNi44IDExNi44IDAgMCAxIDM0Ljc2IDBsMS44LTExLjg2YTEyOC41IDEyOC41IDAgMCAwLTM4LjM2IDB6TTQwLjc4IDIzNC4yMDJMMTYgMjM5Ljk4Mmw1Ljc4LTI0Ljc3OWwtMTEuNjgtMi43NGwtNS43OCAyNC43NzlhMTEuOTk4IDExLjk5OCAwIDAgMCAxNC40MiAxNC40MThsMjQuNzYtNS42OHpNMTIuNiAyMDEuNzY0bDExLjY4IDIuNzJsNC0xNy4xNzlhMTE1LjUgMTE1LjUgMCAwIDEtMTIuOS0zMS40NzdsLTExLjY0IDIuODhhMTI3IDEyNyAwIDAgMCAxMS44IDMwLjQxN3ptNTYgMjUuOTk4bC0xNy4xOCA0bDIuNzIgMTEuNjhsMTIuNjQtMi45NEExMjcgMTI3IDAgMCAwIDk3LjIgMjUyLjNsMi44OC0xMS42MzlhMTE1LjUgMTE1LjUgMCAwIDEtMzEuNC0xMi45Nzl6TTEyOCAyMy45OThjLTM3Ljg0My4wMi03Mi42OSAyMC41OTMtOTAuOTg1IDUzLjcxN0MxOC43MiAxMTAuODQgMTkuODYzIDE1MS4yODcgNDAgMTgzLjMyNWwtMTAgNDIuNjU3bDQyLjY2LTkuOTk5YzM3LjQxOCAyMy41NjYgODUuNjQ3IDIwLjg5NCAxMjAuMjMzLTYuNjZzNDcuOTYzLTczLjk2NSAzMy4zNS0xMTUuNjk4QzIxMS42MyA1MS44OSAxNzIuMjIgMjMuOTYyIDEyOCAyMy45OTgiLz48L3N2Zz48L3N2Zz4=","Snapchat":"data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCA5NiA5NiI+PGNpcmNsZSBjeD0iNDgiIGN5PSI0OCIgcj0iNDgiIGZpbGw9IiNGRkZDMDAiLz48c3ZnIHg9IjI0IiB5PSIyNCIgd2lkdGg9IjQ4IiBoZWlnaHQ9IjQ4IiB2aWV3Qm94PSIwIDAgMjQgMjQiPjxwYXRoIGZpbGw9IiMwMDAwMDAiIGQ9Ik0xMi4yMDYuNzkzYy45OSAwIDQuMzQ3LjI3NiA1LjkzIDMuODIxLjUyOSAxLjE5My40MDMgMy4yMTkuMjk5IDQuODQ3bC0uMDAzLjA2Yy0uMDEyLjE4LS4wMjIuMzQ1LS4wMy41MS4wNzUuMDQ1LjIwMy4wOS40MDEuMDkuMy0uMDE2LjY1OS0uMTIgMS4wMzMtLjMwMS4xNjUtLjA4OC4zNDQtLjEwNC40NjQtLjEwNC4xODIgMCAuMzU5LjAyOS41MDkuMDkuNDUuMTQ5LjczNC40NzkuNzM0LjgzOC4wMTUuNDQ5LS4zOS44MzktMS4yMTMgMS4xNjgtLjA4OS4wMjktLjIwOS4wNzUtLjM0NC4xMTktLjQ1LjEzNS0xLjEzOS4zNi0xLjMzMy44MS0uMDkuMjI0LS4wNjEuNTI0LjEyLjg2OGwuMDE1LjAxNWMuMDYuMTM2IDEuNTI2IDMuNDc1IDQuNzkxIDQuMDE0LjI1NS4wNDQuNDM1LjI3LjQyLjUwOSAwIC4wNzUtLjAxNS4xNDktLjA0NS4yMjUtLjI0LjU2OS0xLjI3My45ODgtMy4xNDYgMS4yNzEtLjA1OS4wOTEtLjEyLjM3NS0uMTY0LjU3LS4wMjkuMTc5LS4wNzQuMzYtLjEzNC41NTMtLjA3Ni4yNzEtLjI3LjQwNS0uNTU1LjQwNWgtLjAzYy0uMTM1IDAtLjMxMy0uMDMxLS41MzgtLjA3NC0uMzYtLjA3NS0uNzY1LS4xMzUtMS4yNzMtLjEzNS0uMyAwLS41OTkuMDE1LS45MTMuMDc0LS42LjEwNC0xLjEyMy40NjQtMS43MjMuODg0LS44NTMuNTk5LTEuODI2IDEuMjg4LTMuMjk0IDEuMjg4LS4wNiAwLS4xMTktLjAxNS0uMTgtLjAxNWgtLjE0OWMtMS40NjggMC0yLjQyNy0uNjc1LTMuMjc5LTEuMjg4LS41OTktLjQyLTEuMTA3LS43NzktMS43MDctLjg4NC0uMzE0LS4wNDUtLjYyOS0uMDc0LS45MjgtLjA3NC0uNTQgMC0uOTU4LjA4OS0xLjI3Mi4xNDktLjIxMS4wNDMtLjM5MS4wNzQtLjU0LjA3NC0uMzc0IDAtLjUyMy0uMjI0LS41ODMtLjQyLS4wNjEtLjE5Mi0uMDktLjM4OS0uMTM1LS41NjctLjA0Ni0uMTgxLS4xMDUtLjQ5NC0uMTY2LS41Ny0xLjkxOC0uMjIyLTIuOTUtLjY0Mi0zLjE4OS0xLjIyNi0uMDMxLS4wNjMtLjA1Mi0uMTUtLjA1NS0uMjI1LS4wMTUtLjI0My4xNjUtLjQ2NS40Mi0uNTA5IDMuMjY0LS41NCA0LjczLTMuODc5IDQuNzkxLTQuMDJsLjAxNi0uMDI5Yy4xOC0uMzQ1LjIyNC0uNjQ1LjExOS0uODY5LS4xOTUtLjQzNC0uODg0LS42NTgtMS4zMzItLjgwOS0uMTIxLS4wMjktLjI0LS4wNzQtLjM0Ni0uMTE5LTEuMTA3LS40MzUtMS4yNTctLjkzLTEuMTk3LTEuMjczLjA5LS40NzkuNjc0LS43OTMgMS4xNjgtLjc5My4xNDYgMCAuMjcuMDI5LjM4My4wNzQuNDIuMTk0Ljc4OS4zIDEuMTA0LjMuMjM0IDAgLjM4NC0uMDYuNDY1LS4xMDVsLS4wNDYtLjU2OWMtLjA5OC0xLjYyNi0uMjI1LTMuNjUxLjMwNy00LjgzN0M3LjM5MiAxLjA3NyAxMC43MzkuODA3IDExLjcyNy44MDdsLjQxOS0uMDE1aC4wNnoiLz48L3N2Zz48L3N2Zz4=","Google Voice":"data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCA5NiA5NiI+PGNpcmNsZSBjeD0iNDgiIGN5PSI0OCIgcj0iNDgiIGZpbGw9IiNmZmYiLz48Y2lyY2xlIGN4PSI0OCIgY3k9IjQ4IiByPSIzNiIgZmlsbD0iIzFlOGUzZSIvPjxwYXRoIGZpbGw9IiNmZmYiIGQ9Ik0zOC41IDMwLjVjMS40LS4zIDIuOC40IDMuNCAxLjdsMyA2LjZjLjUgMS4yLjIgMi42LS44IDMuNGwtMy4zIDIuN2MyLjEgNC4zIDUuNiA3LjggOS45IDkuOWwyLjctMy4zYy44LTEgMi4yLTEuMyAzLjQtLjhsNi42IDNjMS4zLjYgMiAyIDEuNyAzLjRsLTEuMiA1Yy0uMyAxLjQtMS42IDIuNC0zIDIuNEM0Ni41IDY0LjUgMzEuNSA0OS41IDMxLjUgMzEuMWMwLTEuNCAxLTIuNyAyLjQtM3oiLz48L3N2Zz4="};
function mark(t, m, m2, g, cls = '', site = '', name = '') {
  const n = el('span', { class: 'mark ' + cls, 'aria-hidden': 'true' }, el('span', { class: 't', text: t }), el('span', { class: 'k' }, svg(G[g] || G.chat)));
  if (m) n.style.setProperty('--m', m); if (m2) n.style.setProperty('--m2', m2);
  if (HOME_BRAND[name]) { n.classList.add('app'); n.prepend(el('img', { src: HOME_BRAND[name], alt: '' })); return n; }
  if (site) {
    const img = new Image();
    img.onload = () => { if (img.naturalWidth >= 32) { n.classList.add('app'); n.prepend(el('img', { src: img.src, alt: '' })); } };   // 16 像素的是“没找到”的默认地球图标，不用
    img.src = favicon(site);
  }
  return n;
}
// 自己加的网址：按名字给一个固定的颜色
const PALETTE = [['#0b5fe0', '#3f93ff'], ['#0f97b4', '#39c0d8'], ['#17845a', '#3cc483'], ['#7653db', '#a07ff0'], ['#e07a12', '#ffa94a'], ['#d63384', '#f06aa8'], ['#334155', '#64748b']];
const colorOf = s => PALETTE[[...s].reduce((a, c) => (a * 31 + c.codePointAt(0)) >>> 0, 7) % PALETTE.length];
// 图标上的字：英文名取前两个字母（两个英文单词取首字母），中文名取第一个字
const initials = s => {
  const w = s.trim().split(/\s+/).filter(Boolean);
  if (/^[a-z]/i.test(w[0] || '')) return (w.length > 1 && /^[a-z]/i.test(w[1]) ? w[0][0] + w[1][0] : w[0].slice(0, 2)).toUpperCase();
  return [...s.trim()][0] || '?';
};

const LINKS_KEY = 'bt:home:links', MAX_LINKS = 60;
let uses = {}, links = [], savingLinks = false;
const linkStatus = el('p', {class:'none', role:'alert'});
linkStatus.hidden = true;
$('mine').before(linkStatus);
$('addLink').disabled = true;
function validLink(row) {
  if (typeof row?.name !== 'string' || !row.name.trim() || typeof row.url !== 'string') return false;
  try { return /^https?:$/.test(new URL(row.url).protocol); } catch { return false; }
}
async function load() {
  const counts = await store.get('bt:home:uses', {});
  if (counts && typeof counts === 'object' && !Array.isArray(counts)) uses = counts;
  // Keep readable shortcuts available without overwriting records that could not be loaded.
  const saved = await store.get(LINKS_KEY, [], null);
  links = Array.isArray(saved) ? saved.filter(validLink) : [];
  if (Array.isArray(saved) && links.length === saved.length) $('addLink').disabled = false;
  else {
    linkStatus.textContent = '快捷入口未能完整读取，已暂停编辑。请重新加载工作台后再试。';
    linkStatus.hidden = false;
  }
  const label = await store.get('bt:workspace:label', '');
  if (label) $('label').textContent = label;
  render();
}
async function saveLinks(next) {
  if ($('addLink').disabled || savingLinks) return false;
  savingLinks = true;
  adder.inert = true;
  const save = async () => {
    const latest = await store.get(LINKS_KEY, [], null);
    if (!Array.isArray(latest) || !latest.every(validLink)) throw Error();
    // 列表没有稳定的记录编号。旧页面不能代替用户决定要删除新版里的哪一条。
    if (JSON.stringify(latest) !== JSON.stringify(links)) {
      links = latest;
      render();
      linkStatus.textContent = '其他页面已更新快捷入口，请核对最新列表后重试。';
      linkStatus.hidden = false;
      return false;
    }
    if (!await store.set(LINKS_KEY, next)) throw Error();
    linkStatus.hidden = true;
    links = next;
    render();
    return true;
  };
  try {
    // 同一浏览器中的页面共用锁。旧内核仍在写入前重读。
    return await (navigator.locks?.request ? navigator.locks.request(LINKS_KEY, save) : save());
  } catch {
    linkStatus.textContent = '快捷入口保存失败，请检查存储和可用空间后重试。';
    linkStatus.hidden = false;
    return false;
  } finally {
    savingLinks = false;
    adder.inert = false;
  }
}
const bump = id => { uses[id] = (uses[id] || 0) + 1; store.set('bt:home:uses', uses); };
const q = () => $('q').value.trim().toLowerCase();
const hit = (...s) => !q() || s.join(' ').toLowerCase().includes(q());

// 卡片悬停时亮起这个平台自己的颜色
function tint(node, m) { if (m) node.style.setProperty('--m', m); return node; }
// Signal：打开已有账号 / 新建账号
let closeSignalChoice;
function signalChoice(tile, p) {
  closeSignalChoice?.();
  const base = p.url.replace(/\/?$/, '/');
  const go = (q) => { bump(p.id); location.href = base + q; };
  const ns = 'http://www.w3.org/2000/svg';
  const icon = d => { const v = document.createElementNS(ns, 'svg'); v.setAttribute('viewBox', '0 0 24 24'); v.setAttribute('aria-hidden', 'true');
    for (const x of d) { const p2 = document.createElementNS(ns, 'path'); p2.setAttribute('d', x); v.append(p2); } return v; };
  const opt = (ico, title, desc, q) => el('button', { type: 'button', class: 'sg-opt', onclick: () => go(q) },
    el('span', { class: 'sg-ico' }, icon(ico)), el('span', { class: 'sg-txt' }, el('b', { text: title }), el('small', { text: desc })), el('span', { class: 'sg-go' }, icon(['M9.5 6.5l5.5 5.5-5.5 5.5'])));
  const box = el('div', { class: 'sg-choice', role: 'menu', 'aria-label': '打开信号网页端' },
    opt(['M8.5 11a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4z', 'M3 19.5a5.5 5.5 0 0 1 11 0', 'M16 5.2a3.2 3.2 0 0 1 0 5.6', 'M17.5 14.4a5.5 5.5 0 0 1 3.5 5.1'], '打开已有账号', '进账号管理，选一个账号打开聊天', '?manage=1'),
    opt(['M12 5v14', 'M5 12h14'], '新建账号', '扫码登录一个新账号', '?bind=new'));
  const r = tile.getBoundingClientRect();
  box.style.width = r.width + 'px';
  box.style.left = (r.left + window.scrollX) + 'px';
  box.style.top = (r.bottom + window.scrollY + 6) + 'px';
  document.body.append(box);
  box.querySelector('button').focus();
  const close = ev => { if (ev.type === 'keydown' ? ev.key === 'Escape' : !box.contains(ev.target) && !tile.contains(ev.target)) drop(); };
  const drop = closeSignalChoice = () => {
    box.remove();
    document.removeEventListener('mousedown', close, true);
    document.removeEventListener('keydown', close, true);
    window.removeEventListener('resize', drop);
    closeSignalChoice = null;
  };
  document.addEventListener('mousedown', close, true); document.addEventListener('keydown', close, true); window.addEventListener('resize', drop);
}
function render() {
  closeSignalChoice?.();
  const order = PLATFORMS.map((p, i) => ({ p, i })).sort((a, b) => (uses[b.p.id] || 0) - (uses[a.p.id] || 0) || a.i - b.i).map(x => x.p);
  const chat = order.filter(p => hit(p.id === 'sg' ? '信号网页端 Signal' : p.name, p.tags.join(' ')));
  $('chat').replaceChildren(...(chat.length ? chat.map(p => tint(el('a', { class: 'tile', href: p.url, onclick: ev => { if (p.id === 'sg') { ev.preventDefault(); signalChoice(ev.currentTarget, p); return; } bump(p.id); } },
    mark(p.t, p.m, p.m2, p.g, '', p.site, p.name), el('span', {}, el('b', { text: p.id === 'sg' ? '信号网页端' : p.name }), el('span', { class: 'tags' }, p.tags.map(t => el('i', { text: t }))))), p.m))
    : [el('p', { class: 'none', text: '没有匹配的平台。' })]));
  const mine = links.filter(l => hit(l.name, l.url));
  $('mine').replaceChildren(...(links.length ? (mine.length ? mine.map(l => {
    const [m, m2] = colorOf(l.name);
    return tint(el('a', { class: 'tile', href: l.url, onclick: () => bump('link:' + l.url) },
      mark(initials(l.name), m, m2, 'link'), el('span', {}, el('b', { text: l.name }), el('small', { text: l.url.replace(/^https?:\/\//, '') })),
      $('addLink').disabled ? null : el('button', { class: 'x', type: 'button', title: '删除这个入口', 'aria-label': `删除「${l.name}」`, onclick: ev => { ev.preventDefault(); ev.stopPropagation(); void saveLinks(links.filter(x => x !== l)); } }, svg(G.x))), m);
  }) : [el('p', { class: 'none', text: '没有匹配的入口。' })]) : [el('p', { class: 'empty', text: '还没有自己的快捷入口。点右上角“添加”，填名称和网址就行。' })]));
  $('tools').replaceChildren(...TOOLS.filter(t => hit(t.name, t.desc)).map(t => el('a', { class: 'tile', href: t.url },
    mark(t.t, '', '', t.g, 'tool'), el('span', {}, el('b', { text: t.name }), el('small', { text: t.desc })))));
}

// ---------- 搜索：输入网址回车直接打开；只剩一个平台时回车打开它
const looksUrl = s => /^(https?:\/\/)?[^\s.]+(\.[^\s.]+)+(\/\S*)?$/i.test(s) || /^localhost(:\d+)?/i.test(s) || /^\d+\.\d+\.\d+\.\d+/.test(s);
$('q').addEventListener('input', render);
$('q').addEventListener('keydown', ev => {
  if (ev.key !== 'Enter' || ev.isComposing) return;
  const v = $('q').value.trim(); if (!v) return;
  if (looksUrl(v)) { location.href = /^https?:\/\//i.test(v) ? v : 'https://' + v; return; }
  const first = document.querySelector('.grid .tile'); if (first) first.click();
});

// ---------- 添加快捷入口
const adder = $('adder');
$('addLink').addEventListener('click', () => { adder.hidden = false; $('lname').focus(); });
$('cancelLink').addEventListener('click', () => { adder.hidden = true; $('lerr').textContent = ''; });
adder.addEventListener('submit', async ev => {
  ev.preventDefault();
  const name = $('lname').value.trim(); let url = $('lurl').value.trim();
  if (!name) return void ($('lerr').textContent = '请填写名称');
  if (!url) return void ($('lerr').textContent = '请填写网址');
  if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
  try { const u = new URL(url); if (!/^https?:$/.test(u.protocol)) throw 0; } catch { return void ($('lerr').textContent = '网址看起来不对，例：admin.shopify.com'); }
  if (links.some(l => l.url === url)) return void ($('lerr').textContent = '这个网址已经加过了');
  if (links.length >= MAX_LINKS) return void ($('lerr').textContent = '最多添加 '+MAX_LINKS+' 个快捷入口，请先删除不用的入口。');
  $('lerr').textContent = '';
  if (!await saveLinks([...links, { name: name.slice(0, 30), url }])) return;
  $('lname').value = ''; $('lurl').value = ''; adder.hidden = true;
});

// ---------- 时钟
const WEEK = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];
function tick() {
  const d = new Date();
  $('time').textContent = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  $('date').textContent = `${d.getMonth() + 1}月${d.getDate()}日 ${WEEK[d.getDay()]}`;
}
tick(); setInterval(tick, 15000);
load();
