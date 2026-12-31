# 一览 for DSH

在 DeepSeek Harness Desktop 的对话右侧整理本地图片、视频和项目文件。需要 Windows x64 和一览核心 0.2.0 或以上。

在 DSH Desktop 中发送

> 帮我安装 https://github.com/OmooLab/OneBoard-DSH

也可以[手动安装](https://github.com/OmooLab/OneBoard/blob/main/docs/install.md#dsh)，用 PowerShell 准备共享核心并注册 DSH 插件。插件使用宿主自带的运行环境。

## 更新插件

在 DSH 的插件管理中检查 Git 来源的更新。也可在 PowerShell 中运行以下命令，将桌面配置里的插件指向最新正式标签。更新后从托盘退出并重启 DSH。

```powershell
$url = curl.exe -fsSIL --proto '=https' -o NUL -w '%{url_effective}' https://github.com/OmooLab/OneBoard-DSH/releases/latest
if ($LASTEXITCODE -or $url -cnotmatch '^https://github\.com/OmooLab/OneBoard-DSH/releases/tag/(v\d+\.\d+\.\d+)$') { throw 'Invalid release' }
dsh plugin --profile desktop add "git+https://github.com/OmooLab/OneBoard-DSH.git#$($Matches[1])"
```

[一览使用指南](https://github.com/OmooLab/OneBoard/blob/main/docs/guide.md)
