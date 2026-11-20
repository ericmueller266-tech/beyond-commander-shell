# 安装包内容（payload 分支）

这个分支只放装进安装包里的现成文件，不放源代码：

- `resources/app`：界面（ui）、翻译补丁（patch）、设备名单等（照 Electron 版原样）
- `Signal-web`：Signal 网页桥和它自带的 Node 运行库
- `包内用户数据存放位置.txt`、`出海指挥舱.ico`

主程序 `出海指挥舱.exe` 由 main 分支的源代码在 GitHub Actions 里现编，和这里的文件一起打成安装包。
不放任何用户数据（config.json、chrome_profiles、日志、客户跟进、Signal 更新记录）。
