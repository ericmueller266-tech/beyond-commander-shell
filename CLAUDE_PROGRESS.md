# 开发进度

## 双轨开发
- 本机 C# 副本：`D:\BeyondCommander-github`
- 旧版回退目录：`D:\BeyondCommander`，始终未操作
- GitHub 分支：`migration/full-stability-installer`
- 云端 Windows Actions 负责正式编译和 Releases 安装包

## 已完成发布级门禁
- 固定 WebView2 NuGet 版本 `1.0.2903.40`。
- payload checkout 固定 SHA `7e2044f1fcd720f093bc3cb37ac12efd6a2efaa7`。
- CI 记录源码 SHA、payload SHA、run 编号。
- stage 生成文件构成清单并设置 430 MB 体积预算。
- 构建安装包后生成 SHA-256、provenance 和 manifest Release 资产。
- 不再把内部授权签发器作为公开 Release 资产。
- WebView2 安装器增加最低版本检查 `120.0.2210.55`。
- 首次安装 runner 在 finally 清理测试用户、测试子进程和临时目录。
- 首次安装测试支持 `BEYOND_TEST_LICENSE` 时运行真实 WebView2 激活验证，默认不等待人工授权。

## 当前提交状态
- 上一批已推送：`3254bfb`。
- 本轮第二批修改已完成本机文件编辑，尚未提交/推送：workflow、BeyondShell.csproj 已在上一批；本轮新增 installer WebView2 最低版本和 Release 资产调整。
- `D:\BeyondCommander` 未启动、停止、覆盖或修改。

## 尚未完成的上市阻塞项
- 安装包和主 EXE 尚未接入正式 Authenticode 代码签名；需要发布证书和 GitHub Secrets，当前不能宣称已签名。
- 安装升级仍需完整事务切换/自动回滚设计，当前旧版 EXE 改名不是完整回滚方案。
- payload 401 MB 的实际构成清单尚未从云端成功取回，重复归档和开发文件尚未安全删除。
- 更新 ZIP/reparse-point/压缩炸弹防护和 C# 核心动态窗口/进程回归测试仍需完成。

## 下一步
1. 提交并推送本轮发布链修改。
2. 等待 Actions 生成新的 manifest/哈希并核对体积。
3. 根据清单安全移除重复 payload，补升级回滚和安装器数据边界。
4. 若提供代码签名证书，接入 CI 签名和签名验证；否则 Release 明确未签名限制。
