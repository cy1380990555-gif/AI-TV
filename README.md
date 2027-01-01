# 流光 · 个人 AI 视频播放器

自用的视频播放器：AI 找片、语音输入、真实播放、继续观看，像 Apple TV 的深色风格。手机和电视都能用（可安装的网页应用）。

当前版本：**1.0.4**

## 功能

- **首页**：最近最热、继续观看、为你推荐海报墙、对话记录
- **AI 找片**：按住底部按钮说一句话（浏览器语音识别），或直接打字；AI 返回文字说明和影片列表，可多轮继续问
- **真实播放**：支持 mp4 / webm / m3u8，支持暂停、拖动、倍速、全屏、剧集切换
- **播放手势（Apple TV 风格）**：全屏时手机横屏并隐藏系统栏；播放时控制条自动隐藏，轻点画面显示；长按 2 倍速（按住更久 3 倍速），松开恢复；触摸或鼠标拖动画面快进 / 后退；左侧上下滑调亮度，右侧上下滑调音量
- **继续观看**：自动记住播放进度，下次接着看
- **资源库**：电影 / 剧集 / 订阅，按类型和年代筛选
- **我的片源**：粘贴视频直链即可添加，自动检测能否播放
- **订阅源**：粘贴 m3u / m3u8 频道列表或影视订阅接口（JSON），自动导入条目并抽查连通性
- **设置**：片源管理、订阅源管理、AI 状态、清除本机数据
- **大屏 / 电视**：窗口变宽自动铺满，支持方向键 + 确认键 + 返回键导航
- **更新**：设置里有「版本与更新」。安卓安装版打开后自动检查新版本，弹窗提示，点「立即更新」自动下载（带下载进度条）并安装；网页版和本地版点「立即更新」刷新到新版本
- **可安装**：带应用清单和离线缓存（PWA），手机浏览器可"添加到主屏幕"

## 运行

需要 Node.js 18 或更新版本（不需要安装任何依赖）。

```bash
node server.js
# 或
npm start
```

然后打开 http://localhost:3000 。

Windows 双击 `start.bat`，macOS / Linux 运行 `./start.sh`。

默认端口 3000，可用环境变量 `PORT` 修改。

## 接入 AI 大模型（可选）

不配置时使用本机找片规则（基于片库按类型、风格、关键词、热度匹配）。
配置任意 OpenAI 兼容的模型接口后，找片推荐改由大模型生成：

| 环境变量 | 说明 |
| --- | --- |
| `LLM_BASE_URL` | 接口地址，例如 `https://ark.ap-southeast.bytepluses.com/api/v3` |
| `LLM_API_KEY` | 接口密钥 |
| `LLM_MODEL` | 模型名或接入点 ID |

在设置 → AI 找片 里能看到当前状态（本地规则 / 已接入）。

## 数据与隐私

- 片库、观看记录、收藏、对话记录都存在运行服务这台设备上（`data/` 和浏览器本地存储），没有账号，没有云同步。
- 内置片源：Blender 基金会开源电影和 Internet Archive 的公版 / 创作共用影片，海报来自 Wikimedia Commons 和自制图。
- 订阅源：仅提供导入功能，不内置任何盗版影视源。示例里的两个订阅源是 iptv-org 的公开电视频道列表。

## 目录结构

```
server.js            本地服务（静态页面 + 接口）
data/catalog.json    内置片库
public/              网页应用（index.html、离线缓存、海报、hls.js）
android/             安卓安装版工程（内置网页 + 自动更新）
tools/               静态版生成脚本（GitHub Pages 和安卓内置页共用）
start.sh / start.bat 启动脚本
docs/                说明和截图（不参与运行）
prototype.html       最早的单文件原型
```

## 打包安卓安装版

安装好 JDK 17 和 Android SDK（platform 34、build-tools 34.0.0）后：

```bash
node tools/build-static.js android/app/src/main/assets/web
cd android
ANDROID_HOME=/你的/android/sdk gradle assembleDebug
# 生成的 APK 在 android/app/build/outputs/apk/debug/app-debug.apk
```

发新版本时：改 `versionCode` / `versionName`（`android/app/build.gradle`）和 `APP_VERSION`（`public/index.html`），提交并打 tag，再把新 APK 传到 GitHub Releases。App 会自己找到这个新版本。

## 接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/catalog` | 片库、分类、订阅源列表、AI 状态 |
| POST / DELETE | `/api/sources` · `/api/sources/:id` | 添加 / 删除我的片源 |
| GET / POST / DELETE | `/api/subscriptions` · `/api/subscriptions/:id` | 查看 / 添加 / 删除订阅源 |
| POST | `/api/recommend` | 找片（`{ "query": "..." }`） |
| GET | `/api/status` | 运行状态 |

## 版本记录

见 [CHANGELOG.md](CHANGELOG.md)。

## 截图

| 首页 | 播放 | 找片 |
| --- | --- | --- |
| ![首页](docs/screenshots/app-01-home.png) | ![播放](docs/screenshots/app-03-player.png) | ![找片](docs/screenshots/app-04-voice.png) |

| 订阅频道 | 直播播放 | 设置 |
| --- | --- | --- |
| ![订阅](docs/screenshots/app-11-sub-library.png) | ![直播](docs/screenshots/app-13-live-player.png) | ![设置](docs/screenshots/app-14-settings-subs.png) |
