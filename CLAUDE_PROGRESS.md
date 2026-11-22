# 开发进度

## 双轨开发
- 本机 C# 副本：`D:\BeyondCommander-github`
- 旧版回退目录：`D:\BeyondCommander`，未操作、未停止、未覆盖
- GitHub 分支：`migration/full-stability-installer`
- 发布由 GitHub Windows Actions 完成，本机没有安装 .NET SDK。

## 上市级优化已开始
本轮在本机 C# 副本修改但尚未提交：
- 固定 `Microsoft.Web.WebView2` NuGet 版本为 `1.0.2903.40`，避免浮动依赖。
- payload checkout 固定到已知 commit `7e2044f1fcd720f093bc3cb37ac12efd6a2efaa7`。
- CI 记录 source/payload SHA 和 run 信息。
- stage 生成清单并设置 430 MB 体积预算，超限阻断构建。
- 安装包构建后生成 SHA-256，并将 provenance/manifest 复制到 out。
- 首次安装测试 runner 改为全流程 finally 清理测试用户、子进程和临时目录。
- 首次安装测试保留可选 `BEYOND_TEST_LICENSE` 激活验证；默认不等待人工输入，只验证标准用户安装和激活窗口，避免 CI 必挂。

## 当前验证
- `git diff --check` 通过。
- 尚未运行完整构建（本机没有 SDK，必须由 GitHub Actions 验证）。
- 旧版本机程序未启动/停止/修改。
- 发布签名证书尚未提供；当前不能声称安装包已代码签名。

## 已知上市前阻塞项
- 安装包/主 EXE 代码签名和 SmartScreen 发行者身份需要发布证书与 GitHub Secrets。
- 安装器目前仍需进一步补充事务升级/回滚和 WebView2 版本/哈希锁定。
- payload 体积清理尚未完成，需要 Actions 清单确定重复归档和可删开发文件。
- 维护更新模块的 reparse-point/ZIP 炸弹防护尚未完成。

## 下一步
1. 提交本轮 CI 确定性和 smoke 清理修复并推送。
2. 让 Actions 构建并检查 stage 体积清单/哈希。
3. 依据清单安全删除重复内容，完善安装回滚和 WebView2 校验。
4. 若用户提供签名证书，再接入签名与 Release 发行者验证。
