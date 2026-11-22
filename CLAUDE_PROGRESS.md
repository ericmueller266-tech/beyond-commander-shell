# 开发进度

## 双轨开发规则
- 本机开发副本：`D:\BeyondCommander-github`
- GitHub 仓库：`ericmueller266-tech/beyond-commander-shell`
- 当前分支：`migration/full-stability-installer`
- 旧 Electron/PowerShell 回退基线：`D:\BeyondCommander`
- 本机修改先在 C# 开发副本中完成，再提交并推送到 GitHub；GitHub Actions 在 Windows runner 构建安装包并发布 Releases。
- 不在旧回退目录和 C# 仓库之间直接覆盖复制，避免破坏用户数据或混淆两套架构。

## 当前状态
- GitHub 仓库已有 C#/.NET 8 + WinForms/WebView2 迁移实现。
- `build #38` 已成功生成安装包。
- 本机没有 .NET SDK，因此本机只做源码检查；正式构建由 GitHub Actions 完成。
- 当前分支已推送到远程，工作区干净。

## 后续验收
1. 所有 C# 修改在 `D:\BeyondCommander-github` 完成。
2. 可执行的静态检查和脚本测试在本机运行。
3. 提交消息带 Claude attribution。
4. 推送后确认 GitHub Actions 成功。
5. 确认 Releases 中存在 `BeyondCommander-Setup.exe`。
6. 记录本机代码、远程提交、Actions run 和安装包状态。
