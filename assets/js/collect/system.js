/* EOC — system configuration view and software-trace inference. Read-only, local. */

import {
  esc, safe, fmtNum, fmtBytes, truncate,
} from '../util.js';
import {
  kv, card, chips, rawBlock, badge, statusDot, toast,
} from '../ui.js';

const FONT_SIGNALS = [
  {
    label: 'Microsoft Office / Windows 字体包',
    tone: 'warn',
    test: (fonts) => countMatching(fonts, /^(Calibri|Cambria|Candara|Consolas|Corbel|Constantia|Segoe UI|Microsoft YaHei|Microsoft JhengHei|等线|宋体|新宋体)$/i) >= 2,
    note: '常见于 Windows / Office 环境',
  },
  {
    label: 'Apple 系统字体栈',
    tone: 'warn',
    test: (fonts) => countMatching(fonts, /^(SF Pro|SF Mono|San Francisco|Helvetica Neue|Menlo|Monaco|Avenir|苹方|华文|Hiragino)/i) >= 1,
    note: '可能来自 macOS / iOS 生态',
  },
  {
    label: 'Adobe / 创意软件字体',
    tone: 'accent',
    test: (fonts) => countMatching(fonts, /^(Adobe|Minion|Myriad|Source Sans|Source Serif)/i) >= 1,
    note: '可能安装过 Creative Cloud 或字体包',
  },
  {
    label: '开发 / 终端字体',
    tone: 'accent',
    test: (fonts) => countMatching(fonts, /^(JetBrains Mono|Fira Code|Cascadia Code|Source Code Pro|Consolas|Menlo|Monaco|Ubuntu Mono|Liberation Mono|Adwaita Mono|GeistMono|Noto Sans Mono)/i) >= 2,
    note: '常见于开发者工作环境',
  },
  {
    label: 'Linux 桌面字体栈',
    tone: 'neutral',
    test: (fonts) => countMatching(fonts, /^(Liberation|Noto Sans|Noto Serif|DejaVu|Adwaita|WenQuanYi|文泉驿)/i) >= 2,
    note: 'Linux 发行版/桌面环境',
  },
  {
    label: '中日韩字体包',
    tone: 'neutral',
    test: (fonts) => countMatching(fonts, /^(Noto Sans CJK|Noto Serif CJK|Microsoft YaHei|PingFang|苹方|Hiragino|华文|思源|Source Han|SimSun|宋体|MS Gothic|Yu Gothic|Malgun Gothic)/i) >= 1,
    note: '东亚语言支持 / 系统语言包',
  },
];

function countMatching(fonts, regex) {
  return (fonts || []).filter((font) => regex.test(font)).length;
}

function inferSoftware(facts) {
  const browser = facts.browser || {};
  const fonts = facts.fonts?.fonts || [];
  const audio = facts.audio || {};
  const hardware = facts.hardware || {};
  const items = [];

  for (const signal of FONT_SIGNALS) {
    if (signal.test(fonts)) {
      items.push({ label: signal.label, tone: signal.tone, title: signal.note });
    }
  }
  if (browser.extensions?.length) {
    items.push({ label: `扩展注入：${browser.extensions.slice(0, 3).join('、')}${browser.extensions.length > 3 ? '…' : ''}`, tone: 'warn', title: '页面全局变量检测' });
  }
  if (browser.plugins?.length) {
    items.push({ label: `插件：${browser.plugins.join('、')}`, tone: 'neutral' });
  }
  if (browser.pdfViewerEnabled) {
    items.push({ label: '内置 PDF 查看器', tone: 'neutral' });
  }
  if (audio.voiceCount) {
    items.push({ label: `系统语音包：${audio.voiceCount} 个语音`, tone: 'accent' });
  }
  const hevc = audio.codecPlay?.find((c) => c.label === 'HEVC');
  if (hevc && hevc.value !== 'no') {
    items.push({ label: 'HEVC 媒体组件', tone: 'neutral' });
  }
  const av1 = audio.codecPlay?.find((c) => c.label === 'AV1');
  if (av1 && av1.value !== 'no') {
    items.push({ label: 'AV1 解码支持', tone: 'neutral' });
  }
  if (hardware.usb?.length || hardware.hid?.length) {
    items.push({ label: '曾授权的 USB / HID 外设', tone: 'warn' });
  }
  if (hardware.bluetooth?.length) {
    items.push({ label: '曾授权的蓝牙设备', tone: 'warn' });
  }
  if (browser.automation) {
    items.push({ label: '自动化 / 无头环境', tone: 'warn' });
  }
  return items;
}

function osHint(ua = '') {
  const pick = (rx) => (ua.match(rx) || [])[1]?.replace(/_/g, '.');
  if (/Windows NT/i.test(ua)) return `Windows NT ${pick(/Windows NT ([\d.]+)/i) || '?'}`;
  if (/Android/i.test(ua)) return `Android ${pick(/Android ([\d.]+)/i) || '?'}`;
  if (/iPhone|iPad|iPod/i.test(ua)) return `iOS ${pick(/OS ([\d_]+)/i) || '?'}`;
  if (/Mac OS X/i.test(ua)) return `macOS ${pick(/Mac OS X ([\d_]+)/i) || '?'}`;
  if (/CrOS/i.test(ua)) return `ChromeOS ${pick(/CrOS \S+ ([\d.]+)/i) || '?'}`;
  if (/Linux/i.test(ua)) return 'Linux（UA 无常规版本）';
  return '未暴露';
}

function systemRows(facts) {
  const browser = facts.browser || {};
  const display = facts.display || {};
  const hardware = facts.hardware || {};
  const network = facts.network || {};
  const permissions = facts.permissions || {};
  const storage = facts.storage || {};
  const screen = display.screen || {};
  const loc = display.locale || {};
  const media = display.media || {};
  const connection = navigator.connection || navigator.mozConnection || navigator.webkitConnection || {};
  return [
    { k: '操作系统视图', v: browser.uaFamily || '—', mono: true },
    { k: 'OS 版本线索', v: osHint(browser.ua || ''), mono: true },
    { k: '平台版本', v: browser.high?.platformVersion || '—', mono: true },
    { k: 'CPU 架构 / 位数', v: [browser.high?.architecture, browser.high?.bitness ? `${browser.high.bitness}-bit` : ''].filter(Boolean).join(' / ') || '—', mono: true },
    { k: '设备类别', v: browser.mobile ? '移动设备' : '桌面设备', mono: true },
    { k: '逻辑核心', v: hardware.cores ?? '—', mono: true },
    { k: '内存档位', v: hardware.deviceMemory ? `${hardware.deviceMemory} GB` : '—', mono: true },
    { k: '屏幕 / DPR', v: screen.width ? `${screen.width}×${screen.height} @ ${display.viewport?.dpr ?? '?'}x` : '—', mono: true },
    { k: '时区 / Locale', v: `${loc.timeZone || '—'} / ${loc.locale || '—'}`, mono: true },
    { k: '日历 / 数字系统', v: `${loc.calendar || '—'} / ${loc.numberingSystem || '—'}`, mono: true },
    { k: '键盘布局', v: hardware.keyboard?.layout || '未暴露', mono: true, wide: true },
    { k: '主题偏好', v: media['深色主题'] ? '深色' : media['浅色主题'] ? '浅色' : '未暴露', mono: true },
    { k: '动态效果 / 对比度', v: `${media['减少动态效果'] ? '减少动态' : '正常动态'} / ${media['高对比度偏好'] ? '高对比' : '标准对比'}`, mono: true },
    { k: '指针 / 触摸', v: `${navigator.maxTouchPoints || 0} 触摸点 / ${media['精细指针'] ? '精细指针' : media['悬停能力'] ? '悬停' : '触摸/粗指针'}`, mono: true },
    { k: '电池', v: hardware.battery ? `${Math.round(hardware.battery.level * 100)}% / ${hardware.battery.charging ? '充电中' : '未充电'}` : '不可用', mono: true },
    { k: '网络类别', v: network.connection?.effectiveType || network.connection?.type || connection.effectiveType || connection.type || '未暴露', mono: true },
    { k: '存储配额', v: storage.quota ? fmtBytes(storage.quota) : '—', mono: true },
    { k: '已授予权限', v: permissions.permissionCounts ? `${permissions.permissionCounts.granted} 个` : '—', mono: true },
    { k: '安全上下文', v: window.isSecureContext ? 'secure' : 'insecure', tone: window.isSecureContext ? 'good' : 'warn', mono: true },
  ];
}

function localFontsUI(state) {
  const supported = typeof window.queryLocalFonts === 'function';
  return card('读取本地字体列表（需授权）', `
    <p class="bodycopy">Chrome 系浏览器的 Local Font Access API 可以在用户点击并授权后，枚举系统里安装的字体族与样式。这是网页能拿到的最接近“已安装软件”的强信号之一。</p>
    <div class="adv-actions">
      <button class="btn small" type="button" data-action="query-fonts" ${supported ? '' : 'disabled'}>
        枚举全部本地字体
      </button>
      <span class="fineprint">${supported ? (state.auto?.fonts ? '自动读取已开启：首次点击正文时请求权限；也可直接点此按钮。' : '自动读取已关闭；点击按钮时才会请求权限。') : '当前浏览器不支持 queryLocalFonts()。'}</span>
    </div>
    <div data-role="local-fonts-out"><div class="adv-result muted">尚未请求本地字体权限。</div></div>
    <p class="fineprint">字体列表可以帮助推断 Office、Creative Cloud、开发工具、语言包和系统版本；但它不是软件清单，不能证明某个程序正在运行。授权状态是加载时的快照，不会回写到上方权限区。</p>
  `, { span: 7, eyebrow: 'OPTIONAL / LOCAL FONT ACCESS', sub: supported ? 'permission required' : 'unsupported' });
}

function wireLocalFonts(root, state) {
  const button = root.querySelector('[data-action="query-fonts"]');
  const output = root.querySelector('[data-role="local-fonts-out"]');
  if (!button || !output) return;
  let running = false;
  let armedHandler = null;

  const disarm = () => {
    if (armedHandler) document.removeEventListener('pointerdown', armedHandler, true);
    armedHandler = null;
  };

  const run = async (source = 'manual') => {
    if (running || typeof window.queryLocalFonts !== 'function') return;
    disarm();
    running = true;
    button.disabled = true;
    button.textContent = '等待授权…';
    output.innerHTML = '<div class="adv-result">正在请求本地字体权限…</div>';
    window.dispatchEvent(new CustomEvent('eoc:font-start', { detail: { source } }));
    try {
      const fonts = await window.queryLocalFonts();
      const families = new Map();
      for (const font of fonts) {
        const family = font.family || font.fullName || '未命名字体';
        if (!families.has(family)) families.set(family, []);
        families.get(family).push(font.style || font.fullName || '');
      }
      const names = [...families.keys()].sort((a, b) => a.localeCompare(b));
      const inferred = FONT_SIGNALS.filter((signal) => signal.test(names))
        .map((signal) => ({ label: signal.label, tone: signal.tone, title: signal.note }));
      output.innerHTML = `
        <div class="adv-result good">
          <div class="adv-title">读取到 ${fmtNum(fonts.length)} 个字体文件 / ${fmtNum(names.length)} 个字体族</div>
          <div class="sub-label">从完整字体库重新推断</div>
          ${chips(inferred, { limit: 10, empty: '没有命中预设的软件字体特征' })}
          <div class="sub-label">字体族（默认显示 24 个，可展开全部）</div>
          ${chips(names, { limit: 24 })}
          <details class="raw-block"><summary>样式明细（前 200 条）</summary><pre>${esc(fonts.slice(0, 200).map((f) => `${f.family || '—'} · ${f.style || '—'} · ${f.fullName || '—'} · ${f.postscriptName || '—'}`).join('\n'))}</pre></details>
          <p class="fineprint">授权可能被浏览器记住。结果只在本地 DOM 中渲染，没有写入网络或文件。</p>
        </div>`;
      toast('本地字体列表仅显示在当前页面');
      window.dispatchEvent(new CustomEvent('eoc:local-fonts', { detail: { files: fonts.length, families: names.length, names, source } }));
    } catch (error) {
      const message = error?.name === 'SecurityError'
        ? '需要真实的用户点击并授权；自动化环境或缺少手势时会被拒绝'
        : error?.name === 'NotAllowedError'
          ? '权限被拒绝或已被浏览器策略阻止'
          : (error?.message || '未知错误');
      output.innerHTML = `<div class="adv-result bad">读取失败：${esc(message)}</div>`;
      window.dispatchEvent(new CustomEvent('eoc:font-error', { detail: { message } }));
    } finally {
      running = false;
      button.disabled = false;
      button.textContent = '重新枚举本地字体';
    }
  };

  const armAuto = () => {
    if (typeof window.queryLocalFonts !== 'function' || state.offline || !state.auto?.fonts || armedHandler) return;
    const handler = (event) => {
      if (!state.auto?.fonts) return;
      if (event.target?.closest?.('#scan-policy, .topbar, .boot, a, button, input, select, textarea, summary, label')) return;
      run('auto');
    };
    armedHandler = handler;
    document.addEventListener('pointerdown', handler, true);
    window.dispatchEvent(new CustomEvent('eoc:font-armed'));
  };

  button.addEventListener('click', () => run('button'));
  state.actions.queryLocalFonts = () => run('manual');
  state.actions.armAutoFonts = armAuto;
  state.actions.disarmAutoFonts = disarm;
  armAuto();
}

export async function collectSystem(state) {
  const facts = state.facts;
  const inferences = inferSoftware(facts);
  const rows = systemRows(facts);
  const browser = facts.browser || {};
  const fonts = facts.fonts?.fonts || [];
  const technical = [
    ['浏览器', `${browser.name || '?'} ${browser.version || ''}`],
    ['平台', browser.uaFamily || '?'],
    ['架构', [browser.high?.architecture, browser.high?.bitness].filter(Boolean).join('/') || '?'],
    ['字体', String(fonts.length)],
    ['扩展', String(browser.extensions?.length || 0)],
    ['语音', String(facts.audio?.voiceCount || 0)],
    ['媒体设备', String(Object.values(facts.audio?.mediaDeviceCounts || {}).reduce((a, b) => a + b, 0))],
    ['权限', String(facts.permissions?.permissionCounts?.granted || 0)],
  ];

  const html = [
    card('系统配置快照', `
      ${kv(rows)}
      <p class="fineprint">这些都是浏览器主动暴露的配置视图，不是对 /etc、注册表或系统设置文件的直接读取。平台版本、内核与补丁级别通常无法精确得知。</p>
    `, { span: 7, eyebrow: 'SYSTEM SNAPSHOT', sub: `${browser.uaFamily || 'unknown'} / ${browser.high?.platformVersion || browser.high?.architecture || 'unknown'}` }),
    card('软件痕迹推断', `
      ${chips(inferences, { limit: 12, empty: '没有形成可解释的软件迹象' })}
      <div class="sub-label">技术信号</div>
      ${chips(technical.map(([label, value]) => ({ label: `${label}: ${value}`, tone: 'neutral' })), { limit: 12 })}
      <div class="inline-note">${badge('这些是低置信度迹象，不是已安装软件清单', 'accent')}</div>
      <p class="fineprint">字体、语音包、扩展注入、编解码器和设备名称可以提示软件生态，但无法证明程序是否存在、版本或是否正在运行。</p>
    `, { span: 5, eyebrow: 'SOFTWARE TRACES' }),
    localFontsUI(state),
    card('网页读不到什么', `
      <p class="bodycopy">浏览器沙箱阻止网页读取任意系统文件、软件包数据库、注册表、其它应用数据、密码或局域网设备列表。下面这些能力在普通网页里<strong>不存在</strong>：</p>
      ${chips([
        { label: '任意文件 / /etc', tone: 'off' },
        { label: '已安装应用清单', tone: 'off' },
        { label: '注册表', tone: 'off' },
        { label: '软件包数据库', tone: 'off' },
        { label: '系统补丁级别', tone: 'off' },
        { label: '其它站点 Cookie', tone: 'off' },
        { label: 'ARP / 邻居表', tone: 'off' },
        { label: '键盘输入记录', tone: 'off' },
      ])}
      <p class="fineprint">任何声称纯网页能“列出所有已安装软件”的演示，通常依赖用户授权、外部代理、浏览器漏洞或夸张推断。本页只展示浏览器实际暴露的信号，并把推断标成推断。</p>
    `, { span: 5, eyebrow: 'SANDBOX LIMITS', className: 'tinted' }),
    `<div class="span-12">${rawBlock('系统与软件信号', { system: rows, inferences, browser: {
      name: browser.name, version: browser.version, uaFamily: browser.uaFamily,
      platformVersion: browser.high?.platformVersion, architecture: browser.high?.architecture,
      bitness: browser.high?.bitness, extensions: browser.extensions,
    }, fonts: fonts.slice(0, 200), technical })}</div>`,
  ].join('');

  return {
    html,
    status: 'COMPLETE',
    facts: {
      systemRows: rows,
      inferences,
      technical,
      fontCount: fonts.length,
      localFontsSupported: typeof window.queryLocalFonts === 'function',
    },
    raw: { rows, inferences, technical },
    after(root) {
      wireLocalFonts(root, state);
    },
  };
}
