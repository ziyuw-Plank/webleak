/* EOC — browser identity, client hints, and software-surface signals. */

import {
  esc, safe, safeAsync, val, withTimeout, formatDateTime,
} from '../util.js';
import {
  kv, card, chips, rawBlock, badge,
} from '../ui.js';

function detectGlobals() {
  const tests = [
    ['MetaMask / Web3', () => Boolean(window.ethereum)],
    ['Phantom', () => Boolean(window.phantom?.solana) || Boolean(window.solana?.isPhantom)],
    ['Coinbase Wallet', () => Boolean(window.coinbaseWalletExtension)],
    ['Keplr', () => Boolean(window.keplr)],
    ['TronLink', () => Boolean(window.tronLink)],
    ['React DevTools', () => Boolean(window.__REACT_DEVTOOLS_GLOBAL_HOOK__)],
    ['Vue DevTools', () => Boolean(window.__VUE_DEVTOOLS_GLOBAL_HOOK__)],
    ['Redux DevTools', () => Boolean(window.__REDUX_DEVTOOLS_EXTENSION__)],
    ['Grammarly', () => Boolean(window.grammarly)],
    ['1Password', () => Boolean(window._1password) || Boolean(window._1passwordExtension)],
    ['LastPass', () => Boolean(window.lastpass)],
    ['Bitwarden', () => Boolean(window.bitwarden)],
    ['Honey', () => Boolean(window.honey)],
    ['Dark Reader', () => Boolean(window.__darkreader)],
    ['uBlock Origin', () => Boolean(window.uBlock)],
  ];
  const found = [];
  for (const [name, test] of tests) {
    if (safe(test, false)) found.push(name);
  }
  return found;
}

export function uaFamily(ua = '') {
  if (/Android/i.test(ua)) return 'Android';
  if (/iPhone|iPad|iPod/i.test(ua)) return 'iOS';
  if (/Windows/i.test(ua)) return 'Windows';
  if (/CrOS/i.test(ua)) return 'ChromeOS';
  if (/Mac OS X|Macintosh/i.test(ua)) return 'macOS';
  if (/Linux/i.test(ua)) return 'Linux';
  return 'Unknown';
}

function platformFamily(value = '') {
  const s = String(value);
  if (/android/i.test(s)) return 'Android';
  if (/ios|ipad|iphone/i.test(s)) return 'iOS';
  if (/windows/i.test(s)) return 'Windows';
  if (/chrome\s*os|chromium\s*os/i.test(s)) return 'ChromeOS';
  if (/mac/i.test(s)) return 'macOS';
  if (/linux/i.test(s)) return 'Linux';
  return 'Unknown';
}

function inferBrowser({ ua, uaData, high, brave }) {
  const full = high.fullVersionList || [];
  const brands = uaData?.brands || [];
  const findBrand = (rx) => full.find((item) => rx.test(item.brand)) || brands.find((item) => rx.test(item.brand));
  const brandVersion = (rx) => findBrand(rx)?.version || '';
  const uaMatch = (rx) => (ua.match(rx) || [])[1] || '';
  const isIOS = /iPhone|iPad|iPod/i.test(ua);
  const isAndroid = /Android/i.test(ua);
  const isWebView = /; wv\)/i.test(ua);

  let name = '未知浏览器';
  let version = '';
  let source = 'unknown';
  let audience = 'chromium';

  if (brave) {
    name = 'Brave';
    version = brandVersion(/brave|chrome|chromium/i) || uaMatch(/Chrome\/([\d.]+)/);
    source = 'Client Hints';
    audience = 'brave';
  } else if (/Microsoft Edge|Edg\//i.test(`${brands.map((b) => b.brand).join(' ')} ${ua}`)) {
    name = 'Microsoft Edge';
    version = brandVersion(/microsoft edge|edge/i) || uaMatch(/Edg(?:A|iOS)?\/([\d.]+)/);
    source = 'Client Hints';
    audience = 'edge';
  } else if (/Opera|OPR\//i.test(`${brands.map((b) => b.brand).join(' ')} ${ua}`)) {
    name = 'Opera';
    version = brandVersion(/opera/i) || uaMatch(/OPR\/([\d.]+)/);
    source = 'Client Hints';
    audience = 'opera';
  } else if (/Vivaldi/i.test(ua)) {
    name = 'Vivaldi';
    version = uaMatch(/Vivaldi\/([\d.]+)/) || brandVersion(/chrome|chromium/i);
    source = 'User-Agent';
    audience = 'vivaldi';
  } else if (/SamsungBrowser/i.test(ua)) {
    name = 'Samsung Internet';
    version = uaMatch(/SamsungBrowser\/([\d.]+)/);
    source = 'User-Agent';
    audience = 'samsung';
  } else if (/Firefox|FxiOS/i.test(ua)) {
    name = /FxiOS/i.test(ua) ? 'Firefox (iOS)' : 'Firefox';
    version = uaMatch(/Firefox\/([\d.]+)/) || uaMatch(/FxiOS\/([\d.]+)/);
    source = 'User-Agent';
    audience = 'firefox';
  } else if (/CriOS/i.test(ua)) {
    name = 'Chrome (iOS)';
    version = uaMatch(/CriOS\/([\d.]+)/);
    source = 'User-Agent';
    audience = 'chrome';
  } else if (brands.some((b) => /google chrome/i.test(b.brand))) {
    name = 'Google Chrome';
    version = brandVersion(/google chrome/i) || high.uaFullVersion || uaMatch(/Chrome\/([\d.]+)/);
    source = 'Client Hints';
    audience = 'chrome';
  } else if (brands.some((b) => /chromium/i.test(b.brand))) {
    name = 'Chromium';
    version = brandVersion(/chromium/i) || high.uaFullVersion || uaMatch(/Chrome\/([\d.]+)/) || uaMatch(/Chromium\/([\d.]+)/);
    source = 'Client Hints';
    audience = 'chromium';
  } else if (/Chrome\//i.test(ua)) {
    name = 'Chromium / Chrome 内核';
    version = uaMatch(/Chrome\/([\d.]+)/);
    source = 'User-Agent';
    audience = 'chrome';
  } else if (/Safari\//i.test(ua) && /Version\//i.test(ua)) {
    name = 'Safari';
    version = uaMatch(/Version\/([\d.]+)/);
    source = 'User-Agent';
    audience = 'safari';
  }

  const parts = version.split('.').filter(Boolean);
  let accuracy = 'unknown';
  if (parts.length >= 3 && !/\.0\.0(?:\.0)?$/.test(version)) accuracy = 'full';
  else if (parts.length >= 2) accuracy = 'minor';
  else if (parts.length === 1) accuracy = 'major';

  const cpeMap = {
    chrome: 'google:chrome',
    chromium: 'google:chrome',
    edge: 'microsoft:edge',
    firefox: 'mozilla:firefox',
    safari: 'apple:safari',
    opera: 'google:chrome',
    brave: 'google:chrome',
    vivaldi: 'google:chrome',
    samsung: 'google:chrome',
  };

  let cveSupported = Boolean(version && cpeMap[audience]);
  let cveNote = '';
  if (isIOS) {
    cveSupported = false;
    cveNote = 'iOS 上所有浏览器共用系统 WebKit，网页无法判断系统补丁级别。';
  } else if (isWebView) {
    cveNote = 'Android WebView 的补丁由系统 WebView 组件更新，Chrome 版本号只是近似基线。';
  } else if (audience === 'brave' || audience === 'opera' || audience === 'vivaldi' || audience === 'samsung') {
    cveNote = '该浏览器基于 Chromium，使用 Chrome 的 NVD CPE 作为近似基线；发行版自己的补丁可能不同。';
  } else if (audience === 'edge') {
    cveNote = 'Edge 的 NVD CPE 覆盖可能不如 Chromium/Chrome 完整，结果仅作版本基线。';
  } else if (audience === 'safari') {
    cveNote = 'Safari 补丁通常与系统版本绑定，NVD 的 Safari CPE 可能无法精确对应实际系统补丁。';
  } else if (accuracy === 'minor' || accuracy === 'major') {
    cveNote = '网页只暴露了部分版本号，CVE 匹配可能不完整。';
  }

  return {
    name,
    version: version || '未知',
    versionSource: source,
    versionAccuracy: accuracy,
    cveProduct: cpeMap[audience] || '',
    cveSupported,
    cveNote,
    audience,
    isIOS,
    isAndroid,
    isWebView,
  };
}

export async function collectBrowser() {
  const nav = navigator;
  const uaData = nav.userAgentData;
  const high = uaData?.getHighEntropyValues
    ? await withTimeout(safeAsync(() => uaData.getHighEntropyValues([
      'architecture', 'bitness', 'model', 'platformVersion', 'uaFullVersion',
      'fullVersionList', 'wow64', 'formFactors',
    ]), {}), 2200, {})
    : {};
  const brave = nav.brave?.isBrave ? Boolean(await safeAsync(() => nav.brave.isBrave(), false)) : false;
  const browser = inferBrowser({ ua: nav.userAgent || '', uaData, high, brave });
  const uaFamilyValue = uaFamily(nav.userAgent || '');
  const chPlatform = high.platform || uaData?.platform || nav.platform || '';
  const chFamily = platformFamily(chPlatform);
  const platformMismatch = uaFamilyValue !== 'Unknown' && chFamily !== 'Unknown' && uaFamilyValue !== chFamily;

  const brands = uaData?.brands?.map((b) => `${b.brand} ${b.version}`) || [];
  const fullVersions = (high.fullVersionList || []).map((b) => `${b.brand} ${b.version}`);
  const plugins = safe(() => Array.from(nav.plugins || []).map((p) => p.name), []);
  const mimeCount = safe(() => nav.mimeTypes?.length || 0, 0);
  const chromeKeys = safe(() => Object.keys(window.chrome || {}), []);
  const extensions = safe(detectGlobals, []);

  const ua = nav.userAgent || '';
  const isHeadless = /HeadlessChrome|HeadlessEdg/i.test(ua);
  const automation = Boolean(nav.webdriver) || isHeadless;
  const dnt = nav.doNotTrack ?? window.doNotTrack ?? navigator.msDoNotTrack;
  const gpc = Boolean(nav.globalPrivacyControl);

  const rows = [
    { k: '浏览器', v: `${browser.name} ${browser.version}`, mono: true },
    { k: '版本来源', v: browser.versionSource, sub: browser.versionAccuracy === 'full' ? '完整版本' : '精度有限' },
    { k: 'User-Agent', v: ua, mono: true, wide: true },
    { k: '平台（UA）', v: nav.platform || '—', mono: true },
    { k: '平台（Client Hints）', v: chPlatform || '—', mono: true },
    { k: 'CPU 架构 / 位数', v: [high.architecture, high.bitness ? `${high.bitness}-bit` : ''].filter(Boolean).join(' / ') || '—', mono: true },
    { k: '平台版本', v: high.platformVersion || '—', mono: true },
    { k: '设备型号', v: high.model || '—', mono: true },
    { k: '设备形态', v: uaData?.mobile === undefined ? '未暴露' : (uaData.mobile ? '移动设备' : '桌面设备'), mono: true },
    { k: '语言偏好', v: (nav.languages || [nav.language]).filter(Boolean).join(', '), mono: true },
    { k: '厂商 / 产品', v: [nav.vendor, nav.product].filter(Boolean).join(' / ') || '—' },
  ];

  const privacyRows = [
    { k: 'Cookie 启用', v: Boolean(nav.cookieEnabled), tone: nav.cookieEnabled ? 'neutral' : 'warn' },
    { k: 'Do Not Track', v: dnt === undefined || dnt === null ? '未设置' : dnt, mono: true, tone: dnt === '1' ? 'good' : 'neutral' },
    { k: 'Global Privacy Control', v: gpc ? '已开启' : '未开启', tone: gpc ? 'good' : 'warn' },
    { k: '自动化 / 无头', v: automation ? '是' : '否', tone: automation ? 'warn' : 'good', sub: isHeadless ? 'UA 含 Headless 标记' : '' },
    { k: '安全上下文', v: window.isSecureContext ? '是' : '否', tone: window.isSecureContext ? 'good' : 'warn' },
    { k: '跨源隔离', v: window.crossOriginIsolated ? '是' : '否', tone: window.crossOriginIsolated ? 'good' : 'neutral' },
    { k: '页面来源', v: location.origin, mono: true },
    { k: 'Referrer', v: document.referrer || '无', mono: true, wide: true },
    { k: 'History 长度', v: history.length, mono: true },
    { k: 'User Activation', v: nav.userActivation ? `${nav.userActivation.hasBeenActive ? '曾激活' : '未激活'} / ${nav.userActivation.isActive ? '当前活跃' : '当前不活跃'}` : '—' },
    { k: '页面可见性', v: document.visibilityState, mono: true },
  ];

  const pluginRows = [
    { k: 'PDF 查看器', v: nav.pdfViewerEnabled === undefined ? '未知' : boolLabel(nav.pdfViewerEnabled) },
    { k: '插件数量', v: plugins.length, mono: true, sub: plugins.length ? plugins.join(' · ') : '' },
    { k: 'MIME 类型数量', v: mimeCount, mono: true },
    { k: 'window.chrome', v: chromeKeys.length ? chromeKeys.join(', ') : '不存在', mono: true, wide: true },
    { k: 'Brave 原生标记', v: brave ? '是' : '否', tone: brave ? 'neutral' : 'neutral' },
    { k: 'Client Hints 品牌', v: brands.length ? brands.join(' · ') : '—', mono: true, wide: true },
    { k: '完整版本列表', v: fullVersions.length ? fullVersions.join(' · ') : '—', mono: true, wide: true },
    { k: 'Form Factors', v: (high.formFactors || []).join(', ') || '—', mono: true },
    { k: 'WOW64', v: high.wow64 === undefined ? '—' : boolLabel(high.wow64), mono: true },
  ];

  const consistency = platformMismatch
    ? badge('UA 与 Client Hints 平台不一致', 'warn')
    : badge('UA 与 Client Hints 平台一致', 'good');

  const html = [
    card('浏览器声明', kv(rows), { span: 7, eyebrow: 'SOFTWARE STACK', sub: browser.name }),
    card('隐私信号', `
      ${kv(privacyRows)}
      <div class="inline-note">${consistency}</div>
    `, { span: 5, eyebrow: 'PRIVACY POSTURE' }),
    card('插件、Client Hints 与注入', `
      ${kv(pluginRows)}
      <div class="sub-label">页面可检测到的扩展 / 注入全局变量</div>
      ${chips(extensions.map((name) => ({ label: name, tone: 'warn' })), { empty: '未检测到常见扩展标记（这不代表没有扩展）' })}
      <p class="fineprint">扩展检测只读取页面全局变量；广告拦截器、密码管理器等通常不会暴露自身。某些扩展会刻意隐藏。</p>
    `, { span: 7, eyebrow: 'EXTENSIONS & PLUGINS' }),
    card('这条记录说明了什么', `
      <p class="bodycopy">User-Agent 只是浏览器主动声明的一部分。Client Hints 会补充架构、位数和完整版本；扩展注入、插件列表、隐私开关则暴露了软件环境。把这些字段组合起来，通常足以把“某台设备”与人群区分开。</p>
      <div class="inline-note">${badge(browser.cveSupported ? `可做 CVE 基线匹配：${browser.cveProduct}` : '无法可靠匹配 CVE', browser.cveSupported ? 'accent' : 'warn')}</div>
      <p class="fineprint">${esc(browser.cveNote || '版本号来自浏览器声明；网页无法验证其真实性。')}</p>
    `, { span: 5, eyebrow: 'INTERPRETATION', className: 'tinted' }),
    `<div class="span-12">${rawBlock('原始浏览器数据', {
      userAgent: ua,
      uaData: uaData ? { brands: uaData.brands, mobile: uaData.mobile, platform: uaData.platform } : null,
      highEntropy: high,
      browser,
      platformFamily: { ua: uaFamilyValue, clientHints: chFamily, mismatch: platformMismatch },
      plugins,
      extensions,
      chromeKeys,
      privacy: { dnt, gpc, automation, cookieEnabled: nav.cookieEnabled },
    })}</div>`,
  ].join('');

  return {
    html,
    status: 'COMPLETE',
    facts: {
      ...browser,
      browserName: browser.name,
      version: browser.version,
      ua,
      platform: nav.platform || '',
      chPlatform,
      platformMismatch,
      uaFamily: uaFamilyValue,
      chFamily,
      languages: (nav.languages || [nav.language]).filter(Boolean),
      brave,
      automation,
      dnt: dnt ?? null,
      gpc,
      extensions,
      plugins,
      brands,
      fullVersions,
      high,
      mobile: uaData?.mobile ?? /Mobi|Android|iPhone|iPad/i.test(ua),
    },
    raw: { ua, high, browser, plugins, extensions },
  };
}

function boolLabel(value) {
  return value ? '是' : '否';
}
