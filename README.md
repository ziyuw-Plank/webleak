# EOC — Exposure Observatory Console

> 一个完全在浏览器本地运行的“网页暴露面观察站”。界面为浅色瑞士国际主义风格：纸色、黑字、单一红色强调。
> 看看一个普通网页，在**没有扩展权限、没有服务器端配合**的情况下，能读到多少关于你的设备、软件、网络和本地服务的信息。

EOC 不收集、不上传指纹数据。采集结果只写入当前页面的 DOM；`导出 JSON` 也只是通过浏览器下载到本机。

---

## 快速开始

需要 Python 3（仅用于静态文件服务器）。没有任何 npm 依赖。

```bash
cd /home/sage/code/eoc
python3 serve.py
```

然后打开：

```text
http://127.0.0.1:8787/
```

也可以使用任意静态服务器，例如：

```bash
python3 -m http.server 8787 --bind 127.0.0.1
```

> 可以作为静态页部署到 GitHub Pages 等平台。公网 HTTPS 页面访问 `127.0.0.1` / 私有网关时，浏览器可能用 Private Network Access 拦截；这是浏览器限制，不是页面在服务器端执行扫描。

### 可选查询参数

| 参数 | 作用 |
| --- | --- |
| `?offline=1` | 离线模式：跳过公网 IP、STUN、本地端口探测、网关探测、字体自动读取与 NVD 查询 |
| `?noboot=1` | 跳过启动遮罩 |
| `?offline=1&noboot=1` | 两者同时使用 |

---

## 自动探测

页面顶部有自动探测栏，默认开启：

- NVD CVE 自动检查
- 8 个常见私有网关的自动探测
- 首次点击正文时自动请求本地字体权限
- 本机 58 个常见 HTTP 端口自动扫描（始终执行）

每个开关都可以关闭；“立即执行全部探测”会手动重跑全部项目。`?offline=1` 会跳过所有网络探测。

## 它会检查什么

### 01 浏览器身份
User-Agent、User-Agent Client Hints（架构、位数、完整版本、平台版本）、语言、插件、PDF 查看器、扩展注入全局变量、隐私开关、自动化标记。

### 02 屏幕与区域
分辨率、可用区域、DPR、窗口几何、色深、方向、媒体查询偏好、时区/DST、`Intl` 日历与格式化、计时精度。

### 03 硬件与输入
CPU 核心、设备内存档位、JS 堆上限、电池状态、游戏手柄、已授权的 USB / Serial / HID / 蓝牙设备、键盘布局、传感器 API。

### 04 图形指纹
Canvas 2D 像素哈希与预览、连续绘制稳定性、OffscreenCanvas、WebGL 渲染器/能力参数/扩展、GPU 渲染哈希、WebGPU 适配器与限制。

### 05 字体指纹
通过 `FontFace local()` 枚举常见系统字体（浏览器支持时用 Canvas 宽度比对兜底），生成字体列表哈希和字体样本。默认在首次点击正文时自动请求 Local Font Access；可在“自动探测”栏关闭。

### 06 音频与语音
`OfflineAudioContext` 指纹、采样率/声道/延迟、语音合成列表、媒体设备数量与标签、编解码器支持、MediaCapabilities。

### 07 网络身份
公网 IP、ASN、ISP、城市级位置、IP 属性（机房 / 住宅 ISP / VPN / 代理 / Tor / 移动）、Cloudflare 边缘/TLS 参数、WebRTC STUN 候选、HTTP 与 STUN 出口一致性、RTT 物理位置校验、DNS 解析器出口、外部请求审计。

- **IP 属性**：优先读取 `ipquery.io` 的 `is_datacenter` / `is_vpn` / `is_proxy` / `is_tor` / `is_mobile` 标记，判断出口更像机房还是 ISP；接口失败时退回 ASN / 组织名称的本地启发式。
- **RTT 物理位置校验**：浏览器不能发送 ICMP，因此向 8 个地理锚点（AWS S3 区域端点）各发送两次 HTTPS HEAD 请求，取最小往返时延，再与“IP 城市坐标 → 锚点”的直线距离理论下限比较。明显快于物理下限的路径会标为矛盾。
- **DNS 出口**：通过 `edns.ip-api.com` 的权威 DNS 回显观察递归解析器出口 IP，再查询解析器归属，并与 HTTP 出口国家比较，辅助识别 DNS 泄漏与分流。

### 08 本地服务
向 `127.0.0.1` 的常见 HTTP 开发/管理端口发送低速率探测，发现正在运行的本机服务。默认自动探测 8 个常见私有网关的 80/443 端口；另支持**手动单目标**探测，且只允许私有地址。

### 09 存储痕迹
第一方 Cookie、localStorage、sessionStorage、IndexedDB、CacheStorage、Service Worker、存储配额、`window.name`。

### 10 权限与 API
权限状态、浏览器 API 暴露矩阵、可选的用户手势读取：地理位置、剪贴板。

### 11 系统与软件
系统配置视图（平台、架构、键盘、主题、网络、电池、存储等），以及根据字体、语音包、扩展、编解码器、外设推断的软件痕迹。默认首次点击正文时自动请求 Local Font Access 权限枚举全部本地字体；可在自动探测栏关闭。

### 12 已知漏洞
把检测到的浏览器产品/版本与 NVD 近 120 天的 CVE 记录做 CPE 匹配。**默认自动检查**；可在“自动探测”栏关闭，关闭后点击按钮才会向 NVD 发送产品名与版本号。展示 Critical/High 计数、CVE 列表、CVSS 与 CISA KEV 标记。

### 13 识别度评估
组合稳定信号生成设备指纹 SHA-256、启发式暴露评分、一致性检查（UA vs Client Hints、Canvas 随机化、HTTP vs STUN 出口等）、降低暴露面的建议。

---

## 隐私模型

### 自动发生的外部请求

为了显示“网络中的你”，页面加载时会联系：

1. `https://ipwho.is/` — 公网 IP、ASN、ISP、城市级位置
2. `https://freeipapi.com/api/json` — 主 IP 情报被限流时的备用地理数据
3. `https://api.ipify.org?format=json` — 仅在前两个 IP 服务都失败时兜底取 IP
4. `https://api.ipquery.io/<IP>` — 公网出口的机房 / VPN / 代理 / Tor / 移动网络标记
5. `https://edns.ip-api.com/json` — 通过权威 DNS 回显观察系统解析器出口
6. `https://api.ipquery.io/<DNS 解析器 IP>` — 解析器的国家、城市与 ASN
7. `https://www.cloudflare.com/cdn-cgi/trace` — Cloudflare 看到的出口 IP、边缘节点、TLS/HTTP 参数
8. `https://s3.<region>.amazonaws.com/eoc-rtt-probe` — 8 个地理锚点各 2 次 HTTPS HEAD（最多 16 次），用于 RTT 物理位置校验
9. `stun:stun.cloudflare.com:3478` — 通过 WebRTC STUN 获取公网映射，用于与 HTTP 出口对比
10. `https://services.nvd.nist.gov/rest/json/cves/2.0` — 默认自动执行的 CVE 版本匹配（可在自动探测栏关闭）

这些请求会携带你的 IP 和浏览器默认 HTTP 头（User-Agent、Accept-Language、TLS 指纹等），NVD 请求还会携带浏览器产品/版本；但不会携带 Canvas、字体、音频、设备型号或本页采集结果。所有请求都使用 `credentials: omit` 与 `referrerPolicy: no-referrer`。RTT 探测只发送 HEAD，不下载响应体；DNS 回显请求会让 `edns.ip-api.com` 的权威 DNS 看到解析器 IP，解析器情报请求会把该 IP 发给 `ipquery.io`。

页面里的“外部请求审计”会逐条列出实际发生的请求、目的与发送内容。

### 自动与手动触发

- **NVD CVE 查询**：默认在页面加载后自动执行，发送浏览器产品与版本、日期窗口到 `services.nvd.nist.gov`；可在自动探测栏关闭。
- **本地字体访问**：默认在首次点击正文时自动请求 `queryLocalFonts()` 权限；也可在“系统与软件”卡片手动点击。
- **网关探测**：默认自动向 8 个常见私有网关发送 HTTP/HTTPS 请求；可在自动探测栏关闭。
- **地理位置 / 剪贴板**：需要手动点击并授权，结果只显示在当前页面。
- **局域网单目标探测**：向用户输入的一个私有地址发送一个请求。

### 仅在本机

- 端口探测只访问 `127.0.0.1`。
- 局域网探测只允许 `localhost`、`.local`、私有 IPv4；不做网段扫描。
- 导出的 JSON 通过 Blob 下载，不发起网络请求。
- 页面没有第三方脚本、字体、图片或分析 SDK。

---

## GitHub Pages

仓库根目录可以直接作为 GitHub Pages 的发布源（Settings → Pages → Deploy from a branch → `main` / root）。已包含 `.nojekyll`，静态资源都使用相对路径，项目页子路径可正常工作。

## 浏览器兼容性

- **最佳体验**：Chrome / Edge / Brave / Chromium 桌面版（Client Hints、WebGPU、WebRTC、字体 API 支持最完整）。
- **Firefox**：可用，但部分字段被隐私保护削弱；`deviceMemory`、UA-CH、Local Font Access 等不可用。
- **Safari**：可用，但 Client Hints、WebGPU、WebRTC mDNS 行为和字体枚举不同；许多 API 需要安全上下文。
- 建议通过 `http://127.0.0.1` 访问，而不是 `file://`，否则模块、Clipboard、Service Worker 等功能可能受限。

---

## 已知限制

- 网页**不能**读取任意系统文件、注册表、软件包数据库、已安装应用清单、其它站点 Cookie 或局域网设备列表。相关章节会明确标注“读不到”。
- Canvas / 音频哈希在 Brave、Firefox resistFingerprinting 等浏览器上会被随机化，页面会显示这种差异。
- 本地端口探测仅能判断“是否收到 HTTP 响应”，不能读取服务内容，也不能证明存在漏洞。
- CVE 匹配依赖浏览器声明的版本和 NVD 的 CPE 配置，**不是漏洞扫描**，不能检测 0-day、配置错误、系统库或厂商回填的补丁。NVD 的 Chrome CPE 往往不区分桌面 / Android / iOS，结果可能包含不影响当前平台的记录；页面会按描述文字给出平台提示，但不保证准确。
- 公网 IP 与地理位置来自第三方数据库，城市级结果可能不准确；VPN/代理会导致 HTTP 与 STUN 出口差异。
- RTT 校验不是 ICMP ping，而是 HTTPS HEAD 往返时延，包含 TCP/TLS、服务器处理与浏览器调度开销；理论下限使用直线距离与光纤光速，真实路由只会更慢。它只能发现“快得物理上不可能”的矛盾，不能精确反推出真实城市；IP 库误差、Anycast、缓存与拥塞都可能造成误报或漏报。如果所有流量都经同一代理隧道，RTT 也会从代理出口测量，无法区分真实物理位置；该功能主要发现 IP 位置与物理路径不一致的分流、错配或部分隧道。
- DNS 出口来自 `edns.ip-api.com` 的权威 DNS 回显，反映的是解析该域名时使用的递归解析器出口；浏览器 Secure DNS / DoH、DNS 缓存、Anycast 与代理分流都会改变结果。它不能替代需要唯一域名与服务端日志的完整 DNS 泄漏测试。
- IP 属性优先使用 `ipquery.io` 风险标记；接口不可用时按 ASN / 组织名称推断，可能把云主机、企业网络或特殊 ISP 分错类。机房 IP 不等同于恶意。
- 字体枚举受浏览器与系统 fontconfig 行为影响，只能发现代码列表内、且当前浏览器愿意暴露的字体。

---

## 目录

```text
.
├── index.html
├── serve.py                 # 绑定 127.0.0.1 的静态服务器
├── start.sh
├── README.md
└── assets/
    ├── favicon.svg
    ├── css/style.css
    └── js/
        ├── app.js           # 编排、启动、导出
        ├── util.js          # 哈希、格式化、纯工具
        ├── ui.js            # 本地渲染组件
        ├── audit.js         # 外部请求审计
        ├── cve.js           # NVD 版本匹配
        ├── verdict.js       # 指纹合并与评分
        └── collect/
            ├── browser.js
            ├── display.js
            ├── hardware.js
            ├── graphics.js
            ├── fonts.js
            ├── audio.js
            ├── network.js
            ├── network-probe.js
            ├── local.js
            ├── storage.js
            ├── permissions.js
            └── system.js
```

---

## 使用边界

这个项目用于**自我审计、隐私教育和前端安全研究**。请只在你拥有或获得明确授权的设备与网络上使用本地探测功能。不要把它改造成对他人进行持续识别、骚扰或网络扫描的工具。

页面没有设计成“安全扫描器”。CVE 部分的“未匹配到”不代表安全；请以浏览器厂商的安全公告和实际补丁级别为准。
