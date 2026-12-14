# 声轨 iOS 移植包 — 出包与自签完整指南

目标：从这份工程产出一个可装到 iPhone（iOS 17.0.1+）的 IPA。
本机是 Windows，**无法本地编译 IPA**（Xcode 只跑在 macOS），因此编译走 GitHub Actions 的 macOS runner，签名安装回 Windows/iPhone 完成。

---

## 0. 包内现状（已补齐）

豆包原始移植包缺了几处关键文件，本次已全部补齐并验证：

| 项目 | 原状态 | 现在 |
| --- | --- | --- |
| `assets/app.js`、`assets/style.css` | **缺失**（HTML 引用但包里没有） | 已按页面结构重写，前端交互全部可用（搜索/播放/歌词/收藏/历史/歌单/主题/选项/换源） |
| Capacitor 原生工程 `ios/App/` | 缺失 | 已用 Capacitor 6.2.4 生成并提交，含共享 scheme `App` |
| `@capacitor/http@^6.0.0` | **npm 上不存在**，安装必失败 | 已移除；HTTP 能力由 `@capacitor/core` 内置的 `CapacitorHttp` 提供 |
| HTTP 原生适配器 | `net.js` 留了 `setTransport()` 但没人调用，WKWebView 里全部走 fetch 被 CORS 拦截 | 已在 `native-shim.js` 里接入 CapacitorHttp（文本走原生插件，二进制走被 patch 的 fetch） |
| 后台音频 `Info.plist` / `AVAudioSession` | 缺失 | 已加 `UIBackgroundModes=audio`、`AVAudioSession(.playback)`、锁屏遥控 |
| 锁屏元数据 | 缺失 | 已接 Media Session API + 原生 Remote Command 回写 WebView |
| GitHub Actions 工作流 | scheme 名不匹配、无 `cap add`、`npm ci` 无 lockfile、`cp -r` 会嵌套、自动签名在 CI 跑不通 | 已全部修正，产出**未签名 IPA** |
| ATS 网络放行 | 缺失 | `Info.plist` 已允许任意加载（部分音源直链为 http） |

工程根目录（推送到 GitHub 的就是这一层）：

```
soundtrack-mobile/
├── assets/                # 前端：index.html / style.css / app.js / src/
├── ios/
│   ├── App/               # Capacitor 原生工程（含 App.xcworkspace、共享 scheme）
│   ├── src/               # 纯 JS 音源层（与 assets/src 同步）
│   └── README.md          # 本文件
├── .github/workflows/ios.yml
├── capacitor.config.json  # appId=com.soundtrack.app, webDir=assets
├── package.json / package-lock.json
└── exportOptions.plist    # 正式签名导出用（免费自签用不到）
```

---

## 1. 出包（GitHub Actions → 未签名 IPA）

1. 在 GitHub 新建一个仓库（public 即可，私有仓库的 macOS runner 要收费）。
2. 把 `soundtrack-mobile/` **整个目录**作为仓库根目录推送：

   ```bash
   cd soundtrack-mobile
   git init
   git add .
   git commit -m "声轨 iOS 移植包完成版"
   git remote add origin https://github.com/<你的用户名>/<仓库名>.git
   git branch -M main
   git push -u origin main
   ```

   > `node_modules/` 已被 `.gitignore` 排除，不用上传。
3. 打开仓库 → **Actions** → 允许工作流运行 → 等待「声轨 iOS 构建（未签名 IPA）」变绿。
4. 进入该次运行，在页面底部 **Artifacts** 下载 `soundtrack-ios-unsigned`，解压得到 `soundtrack-ios-unsigned.ipa`。

构建流程实际做的事：装依赖 → 同步音源 → `cap sync ios` → `xcodebuild archive`（关闭签名）→ 手工压成标准 IPA 结构 → 上传构件。
**为什么未签名**：免费 Apple ID 的自动签名需要交互式登录+二次验证，CI 环境过不去；未签名 IPA 正好交给 Sideloadly/ESign 重签。

---

## 2. 签名安装（免费 Apple ID，7 天有效）

### 方案 A：Windows + Sideloadly（推荐，最稳）

1. Windows 安装 [Sideloadly](https://sideloadly.io/)（需 iTunes/iCloud 驱动，工具会提示）。
2. iPhone 数据线连电脑 → 信任此电脑 → 打开 Sideloadly。
3. IPA 栏选 `soundtrack-ios-unsigned.ipa`；Apple ID 栏填你的免费 Apple ID（建议专门注册一个）。
4. 点 **Start** → 输入 Apple ID 密码 + 二次验证码（会出现在设备短信/验证器里）。
5. 首次安装后：iPhone **设置 → 通用 → VPN 与设备管理** → 点你的 Apple ID → **信任**。
6. iOS 16+ 还需：**设置 → 隐私与安全性 → 开发者模式 → 开启**（会要求重启）。

### 方案 B：手机端 ESign / Tetherless（iOS 17.4+，免电脑）

1. 把 IPA 传到手机（AirDrop/网盘/文件 App）。
2. 用 ESign 等工具导入 IPA → 选择免费 Apple ID 签名 → 安装。
3. 同样到「VPN 与设备管理」信任描述文件，并开启开发者模式。

> **7 天到期后 App 会闪退**，重新签名覆盖安装即可；`localStorage` 里的收藏/歌单/历史不会丢。

---

## 3. 正式签名（可选，688 元/年个人开发者账号）

买了开发者账号后，把 `.github/workflows/ios.yml` 的归档步骤换成签名导出：

1. 在 GitHub 仓库 **Settings → Secrets and variables → Actions** 添加：
   - `BUILD_CERTIFICATE_BASE64`（p12 证书 base64）
   - `P12_PASSWORD`
   - `BUILD_PROVISION_PROFILE_BASE64`
   - `KEYCHAIN_PASSWORD`（随手设一个）
2. 工作流里在 archive 前加「导入证书」步骤，archive 去掉 `CODE_SIGNING_ALLOWED=NO` 并加 `DEVELOPMENT_TEAM=${{ secrets.TEAM_ID }}`。
3. 导出改用 `exportOptions.plist`（`signingStyle=automatic`，需填 `<key>teamID</key><string>你的TeamID</string>`）。
4. 签名后有效期一年，无需反复重签，也可走 TestFlight/App Store。

---

## 4. 仍需真机验证的点（不是编译问题，是运行时问题）

| # | 验证项 | 判断方法 |
| --- | --- | --- |
| 1 | 音源可达 | 搜「晴天」能出结果；若一直转圈，多半是 CapacitorHttp 的 Referer/UA 被源站拒绝 |
| 2 | 咪咕二进制流 | 点咪咕结果能播放；若报错，检查 `net.js` 的 `bytes()` 拿到的 ArrayBuffer 与 `migu.js` 解密偏移 |
| 3 | KRC 逐字歌词 | 播放页歌词随时间高亮；若只有 LRC 行高亮，说明 KRC 模板需微调 |
| 4 | 后台播放 | 播放后锁屏/切 App，确认声音不断；`AVAudioSession` 与 `UIBackgroundModes` 已配好 |
| 5 | 锁屏控制 | 锁屏界面显示歌名/封面，点播放/暂停/上下首有效 |
| 6 | 换源 | 播放页「换源」能列出候选并切换成功 |

若发现某源失效，改 `ios/src/sources/*.js` 后同步到 `assets/src/`（工作流会自动 `cp -r ios/src/. assets/src/`），push 即可重新出包。

---

## 5. 与安卓版的已知差异

- 均衡器/低音增强：iOS 无对应公开 API，`native-shim.js` 中为空实现（UI 点「音效」只提示）。
- 退出应用：Web 壳不能真正退出 iOS App，`quit()` 只停止播放。
- 登录态：两版都未实现。

---

## 6. 网页版本地预览（Windows 可用）

不想等 IPA 时，可先在浏览器里跑同一套前端：

```bash
cd soundtrack-mobile
node dev-server.js          # 默认 http://127.0.0.1:8765
```

`dev-server.js` 只用 Node 内置模块，无需 `npm install`。它做三件事：

1. 托管 `assets/` 静态文件；
2. 用 `/__proxy` 反向代理音乐接口，绕开浏览器 CORS（仅监听 127.0.0.1，不会暴露到局域网）；
3. 在返回 `index.html` 时注入一段适配脚本，把 `net.js` 的传输层指向代理。

已验证：酷狗搜索接口经代理可正常返回曲目列表。网页版与 iOS 壳的差异：

- 网页版的音频直链由浏览器直接播放；iOS 壳走原生 HTTP。某些带防盗链的源在网页版可能放不出来，真机反而正常。
- 后台播放/锁屏控制只在 iOS 壳里生效。
- `dev-server.js` **不会被打进 IPA**（不在 `assets/` 里，不参与 `cap sync`）。

