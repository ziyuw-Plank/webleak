/* EOC — combine the collected signals into a local, transparent exposure verdict. */

import {
  clamp, esc, fmtNum, shortHash, stableStringify, sha256Text, truncate,
} from './util.js';
import {
  kv, card, chips, rawBlock, badge, hashCode, copyButton,
} from './ui.js';

const TIERS = [
  { min: 0, label: '低', tone: 'good', note: '多数高熵信号缺失或被隐私机制削弱。' },
  { min: 25, label: '中', tone: 'neutral', note: '有可用的设备分类信号，但稳定识别能力有限。' },
  { min: 50, label: '高', tone: 'warn', note: '多个独立高熵信号可稳定组合，跨站识别风险显著。' },
  { min: 75, label: '极高', tone: 'critical', note: '图形、字体、音频等强指纹同时可用，接近“无 Cookie 也能认出设备”。' },
];

function tierFor(score) {
  return [...TIERS].reverse().find((tier) => score >= tier.min) || TIERS[0];
}

function signalList(f) {
  const graphics = f.graphics || {};
  const fonts = f.fonts || {};
  const audio = f.audio || {};
  const browser = f.browser || {};
  const display = f.display || {};
  const hardware = f.hardware || {};
  const permissions = f.permissions || {};
  const mediaCounts = audio.mediaDeviceCounts || {};

  return [
    {
      key: 'canvas', label: 'Canvas 2D', weight: graphics.canvasStable ? 14 : 8,
      present: Boolean(graphics.canvasHash),
      value: graphics.canvasHash ? (graphics.canvasStable ? '稳定哈希' : '随机化/不稳定') : '不可用',
      note: graphics.canvasStable ? '强指纹可用' : '隐私随机化',
    },
    {
      key: 'webgl', label: 'WebGL / GPU', weight: 13,
      present: Boolean(graphics.webglRenderer || graphics.webglHash),
      value: graphics.webglRenderer ? truncate(graphics.webglRenderer, 44) : '型号隐藏',
      note: graphics.webglRenderer ? 'GPU 型号可读' : 'GPU 受保护',
    },
    {
      key: 'webgpu', label: 'WebGPU', weight: 5,
      present: Boolean(graphics.webgpuSupported),
      value: graphics.webgpuSupported ? `${graphics.webgpuVendor || '?'} ${graphics.webgpuArchitecture || ''}`.trim() : '不可用',
      note: graphics.webgpuFeatures ? `${graphics.webgpuFeatures} features` : '',
    },
    {
      key: 'audio', label: '音频指纹', weight: 9,
      present: Boolean(audio.audioHash),
      value: audio.audioHash ? (audio.audioStable ? '稳定哈希' : '不稳定') : '不可用',
      note: audio.audioSampleRate ? `${audio.audioSampleRate} Hz` : '',
    },
    {
      key: 'fonts', label: '本地字体', weight: 9,
      present: Boolean(fonts.count),
      value: `${fmtNum(fonts.count || 0)} 个可枚举`,
      note: fonts.count ? '强平台信号' : '未暴露',
    },
    {
      key: 'voices', label: '语音列表', weight: 5,
      present: Boolean(audio.voiceCount),
      value: audio.voiceCount ? `${audio.voiceCount} 个语音` : '不可用',
      note: audio.voiceCount ? '区域/系统包信号' : '',
    },
    {
      key: 'clienthints', label: 'Client Hints / 版本', weight: 6,
      present: Boolean(browser.version && browser.version !== '未知'),
      value: `${browser.name || '?'} ${browser.version || ''}`.trim(),
      note: [browser.high?.architecture, browser.high?.bitness ? `${browser.high.bitness}-bit` : ''].filter(Boolean).join(' / '),
    },
    {
      key: 'screen', label: '屏幕 / DPR', weight: 5,
      present: Boolean(display.screen),
      value: display.screen ? `${display.screen.width}×${display.screen.height} @ ${display.viewport?.dpr}x` : '—',
      note: display.screen ? `${display.screen.colorDepth}-bit` : '',
    },
    {
      key: 'timezone', label: '时区 / Locale', weight: 4,
      present: Boolean(display.timezone || display.locale),
      value: [display.timezone, display.locale?.locale].filter(Boolean).join(' / ') || '—',
      note: Array.isArray(display.uniqueOffsets) ? `${display.uniqueOffsets.length} 种偏移` : '',
    },
    {
      key: 'hardware', label: 'CPU / 内存', weight: 4,
      present: Boolean(hardware.cores),
      value: `${hardware.cores || '?'} 核心 / ${hardware.deviceMemory || '?'} GB`,
      note: hardware.memory ? `heap ${(hardware.memory.jsHeapSizeLimit / 1024 ** 3).toFixed(1)} GB` : '',
    },
    {
      key: 'keyboard', label: '键盘布局', weight: 3,
      present: Boolean(hardware.keyboard),
      value: hardware.keyboard ? truncate(hardware.keyboard.layout, 52) : '未暴露',
      note: hardware.keyboard ? `${hardware.keyboard.count} 键码` : '',
    },
    {
      key: 'mediaDevices', label: '媒体设备', weight: 3,
      present: Object.values(mediaCounts).some(Boolean),
      value: `${mediaCounts.audioinput || 0} 输入 / ${mediaCounts.videoinput || 0} 摄像头 / ${mediaCounts.audiooutput || 0} 输出`,
      note: audio.mediaLabelsExposed ? '标签已暴露' : '标签受保护',
    },
    {
      key: 'permissions', label: '权限画像', weight: 2,
      present: Boolean(permissions.permissionCounts),
      value: `${permissions.permissionCounts?.granted || 0} 已授予 / ${permissions.permissionCounts?.denied || 0} 已拒绝`,
      note: '历史使用痕迹',
    },
    {
      key: 'codecs', label: '编解码器', weight: 2,
      present: Boolean(audio.codecPlay?.length),
      value: `${audio.codecPlay?.filter((c) => c.value !== 'no').length || 0} 项可播放`,
      note: '媒体组件分类',
    },
    {
      key: 'touch', label: '输入能力', weight: 2,
      present: Boolean(f.browser),
      value: `${browser.mobile ? '移动' : '桌面'} / ${display.viewport?.dpr ? '高 DPI' : '标准'}`,
      note: (f.display?.media?.['精细指针'] ? '精细指针' : '触摸/粗指针'),
    },
    {
      key: 'extensions', label: '扩展注入', weight: 2,
      present: Boolean(browser.extensions?.length),
      value: browser.extensions?.length ? `${browser.extensions.length} 个标记` : '未检测到',
      note: browser.extensions?.slice(0, 2).join(', ') || '可能被隐藏',
    },
    {
      key: 'software', label: '软件痕迹', weight: 2,
      present: Boolean(f.system?.inferences?.length),
      value: f.system?.inferences?.length ? `${f.system.inferences.length} 项推断` : '无',
      note: f.system?.inferences?.slice(0, 2).map((item) => item.label).join(', ') || '',
    },
  ];
}

function networkSignals(f) {
  const network = f.network || {};
  const cf = network.cloudflare || {};
  const rtt = network.rtt || {};
  const dns = network.dns || {};
  const ipType = network.ipType || {};
  const rttPresent = rtt.status && rtt.status !== 'unknown' && rtt.status !== 'unavailable';
  const asn = network.ipwho?.connection?.asn || ipType.asn;
  const isp = network.ipwho?.connection?.isp || ipType.isp || ipType.org;
  const city = network.ipwho?.city || network.geo?.city;
  const country = network.ipwho?.country || network.geo?.country;
  const asnText = asn
    ? `${/^as/i.test(String(asn)) ? String(asn).toUpperCase() : `AS${asn}`}${isp ? ` · ${truncate(isp, 36)}` : ''}`
    : '—';
  return [
    { key: 'ip', label: '公网 IP', weight: 12, present: Boolean(network.publicIp), value: network.publicIp || '不可用' },
    { key: 'asn', label: 'ASN / 运营商', weight: 5, present: Boolean(asn), value: asnText },
    { key: 'geo', label: '城市级位置', weight: 4, present: Boolean(city), value: [city, country].filter(Boolean).join(', ') || '—' },
    { key: 'tls', label: 'TLS / 边缘', weight: 3, present: Boolean(cf.tls), value: [cf.tls, cf.colo].filter(Boolean).join(' / ') || '—' },
    { key: 'rtt', label: 'RTT 位置校验', weight: 3, present: Boolean(rttPresent), value: rtt.label || '未完成' },
    { key: 'dns', label: 'DNS 出口', weight: 2, present: Boolean(dns.available), value: dns.agree === true ? '与 HTTP 同国' : dns.agree === false ? '与 HTTP 不同国' : (dns.provider || '解析器未知') },
    { key: 'iptype', label: 'IP 属性', weight: 2, present: Boolean(ipType.key && ipType.key !== 'unknown'), value: ipType.label || '未分类' },
    { key: 'stun', label: 'STUN 一致性', weight: 2, present: Boolean(network.stunIp), value: network.ipsAgree === true ? '与 HTTP 出口一致' : network.ipsAgree === false ? '与 HTTP 出口不一致' : '未取得 STUN 出口' },
  ];
}

function cveLine(summary) {
  if (!summary) return '<span class="muted">尚未检查——可在 CVE 区手动触发，或开启自动检查。</span>';
  if (summary.error) return `<span class="tone-warn">CVE 查询失败：${esc(summary.error)}</span>`;
  if (!summary.total) return `<span class="tone-good">近 120 天 NVD 未匹配到当前版本。</span>`;
  const critical = summary.critical || 0;
  const high = summary.high || 0;
  return `<span class="tone-warn">${fmtNum(summary.total)} 条 NVD 匹配</span> <span class="fineprint">Critical ${fmtNum(critical)} · High ${fmtNum(high)} · KEV ${fmtNum(summary.kev || 0)}</span>`;
}

export async function buildVerdict(state) {
  const f = state.facts;
  const signals = signalList(f);
  const available = signals.filter((signal) => signal.present);
  const weightMax = signals.reduce((sum, signal) => sum + signal.weight, 0);
  const weightSum = available.reduce((sum, signal) => sum + signal.weight, 0);
  const score = clamp(Math.round((weightSum / Math.max(1, weightMax)) * 100), 0, 100);
  const tier = tierFor(score);
  const netSignals = networkSignals(f);
  const networkScore = clamp(Math.round((netSignals.filter((s) => s.present).reduce((sum, s) => sum + s.weight, 0)
    / netSignals.reduce((sum, s) => sum + s.weight, 0)) * 100), 0, 100);

  const browser = f.browser || {};
  const display = f.display || {};
  const graphics = f.graphics || {};
  const audio = f.audio || {};
  const fonts = f.fonts || {};
  const hardware = f.hardware || {};
  const permissions = f.permissions || {};
  const network = f.network || {};
  const proxyLevel = network.offline ? 'off' : (network.proxySuspicion || 'none');
  const proxyLabel = proxyLevel === 'high' ? '高' : proxyLevel === 'low' ? '低' : proxyLevel === 'off' ? '—' : '无';
  const proxyTone = proxyLevel === 'high' ? 'warn' : proxyLevel === 'low' ? 'neutral' : proxyLevel === 'off' ? 'off' : 'good';
  const dnsPostureTone = network.dns?.agree === true
    ? 'good'
    : network.dns?.agree === false ? (network.dns?.publicProvider ? 'neutral' : 'warn') : 'neutral';
  const dnsPostureLabel = network.dns?.agree === true
    ? '同国'
    : network.dns?.agree === false ? '不同国' : '未知';
  const cve = state.cveSummary || null;

  const stableInput = {
    browser: {
      ua: browser.ua,
      platform: browser.platform,
      chPlatform: browser.chPlatform,
      arch: browser.high?.architecture || null,
      bitness: browser.high?.bitness || null,
      languages: browser.languages,
      brands: browser.brands,
    },
    screen: display.screen,
    viewport: display.viewport ? { dpr: display.viewport.dpr, inner: display.viewport.inner } : null,
    locale: display.locale,
    timezoneOffsets: display.uniqueOffsets,
    hardware: {
      cores: hardware.cores,
      deviceMemory: hardware.deviceMemory,
      heap: hardware.memory?.jsHeapSizeLimit || null,
    },
    canvas: graphics.canvasStable ? graphics.canvasHash : null,
    webgl: {
      renderer: graphics.webglRenderer,
      vendor: graphics.webglVendor,
      maxTexture: graphics.webglMaxTexture,
      extensions: graphics.webglExtensions,
      hash: graphics.webglHash,
    },
    webgpu: graphics.webgpuSupported ? {
      vendor: graphics.webgpuVendor,
      architecture: graphics.webgpuArchitecture,
      features: graphics.webgpuFeatures,
    } : null,
    audio: {
      hash: audio.audioHash,
      sampleRate: audio.audioSampleRate,
      voices: audio.voices?.map((v) => `${v.name}|${v.lang}`),
    },
    fonts: fonts.fonts,
    keyboard: hardware.keyboard?.layout || null,
    mediaDevices: audio.mediaDeviceCounts,
    permissions: permissions.permissions,
  };

  const deviceHash = await sha256Text(stableStringify(stableInput));
  const sessionInput = {
    deviceHash,
    publicIp: network.publicIp || null,
    edge: network.cloudflare?.colo || null,
    stun: network.stunIp || null,
  };
  const sessionHash = await sha256Text(stableStringify(sessionInput));

  const consistency = [
    {
      label: '平台声明',
      ok: !browser.platformMismatch,
      text: browser.platformMismatch
        ? 'UA 与 Client Hints 平台不一致，可能伪装、兼容模式或爬虫。'
        : `UA 与 Client Hints 均指向 ${browser.chPlatform || browser.platform || '同一平台'}。`,
    },
    {
      label: 'Canvas',
      ok: !graphics.canvasStable,
      text: graphics.canvasStable ? '连续绘制结果一致，可形成稳定像素指纹。' : '像素输出被随机化或受隐私保护。',
    },
    {
      label: '音频',
      ok: !audio.audioStable,
      text: audio.audioStable ? '两次离线渲染一致，音频栈可被哈希。' : '音频渲染不稳定或不可用。',
    },
    {
      label: 'WebRTC',
      ok: (network.rtc?.mdnsCount || 0) > 0,
      text: network.rtc?.mdnsCount
        ? '检测到 mDNS 候选，浏览器正在隐藏内网 IP。'
        : (network.stunIp ? 'STUN 暴露了公网映射；内网候选可能被隐藏。' : '没有取得候选地址。'),
    },
    {
      label: 'HTTP / STUN 出口',
      ok: network.ipsAgree !== false,
      text: network.ipsAgree === false
        ? '两个出口 IP 不一致，可能存在 VPN、代理、分流或 IPv6 差异。'
        : network.ipsAgree === true ? '两个出口一致。' : '无法比较（缺少一侧结果）。',
    },
    {
      label: 'RTT / IP 位置',
      ok: !['mismatch', 'suspicious'].includes(network.rtt?.status),
      text: network.rtt?.summary || '没有可用的 RTT 位置校验。',
    },
    {
      label: 'DNS / HTTP 出口',
      ok: !(network.dns?.available && network.dns?.agree === false && !network.dns?.publicProvider),
      text: network.dns?.available ? (network.dns.hint || '已取得解析器出口。') : '没有取得 DNS 解析器出口。',
    },
    {
      label: 'IP 属性',
      ok: !network.ipType?.proxyLike,
      text: network.ipType?.key && network.ipType.key !== 'unknown'
        ? `${network.ipType.label}：${network.ipType.proxyLike ? '公网出口更像机房或代理网络，不代表住宅网络位置。' : '未发现机房 / 代理标记。'}`
        : '没有取得可用的 IP 属性。',
    },
    {
      label: '权限历史',
      ok: (permissions.permissionCounts?.granted || 0) === 0,
      text: permissions.permissionCounts?.granted
        ? `${permissions.permissionCounts.granted} 个权限已授予；授权状态可形成持久画像。`
        : '没有已授予的敏感权限。',
    },
    {
      label: '隐私开关',
      ok: Boolean(browser.gpc || browser.dnt === '1'),
      text: browser.gpc ? 'Global Privacy Control 已开启。' : (browser.dnt === '1' ? 'Do Not Track 已开启（多数站点不理会）。' : '未发送 GPC / DNT 信号。'),
    },
  ];

  const topSignals = [...available].sort((a, b) => b.weight - a.weight).slice(0, 9);
  const maxWeight = topSignals[0]?.weight || 1;

  const html = [
    card('设备指纹编号', `
      <div class="fingerprint-hash">${esc(deviceHash)}</div>
      <div class="fingerprint-meta">
        <div><span>DEVICE</span><small>不含 IP，可跨网络稳定</small></div>
        <div><span>SESSION</span><small>${esc(shortHash(sessionHash, 18, 10))}</small></div>
      </div>
      <div class="inline-note">${copyButton(deviceHash, '复制设备哈希')}${copyButton(sessionHash, '复制会话哈希')}</div>
      <p class="fineprint">哈希仅在本页由稳定信号组合而成；不发送、不保存到服务器。Canvas 被随机化时不会纳入稳定输入。</p>
    `, { span: 12, eyebrow: 'COMBINED FINGERPRINT', sub: 'SHA-256' }),
    card('暴露面强度', `
      <div class="score-layout">
        <div class="gauge" style="--score:${score}%">
          <div class="gauge-inner"><b>${score}</b><small>/ 100</small></div>
        </div>
        <div class="score-copy">
          <span class="eyebrow">HEURISTIC SCORE</span>
          <h3 class="score-tier tone-${tier.tone}">${tier.label}</h3>
          <p>${esc(tier.note)}</p>
          <div class="score-split">
            <span>设备 ${score}</span>
            <span>网络 ${networkScore}</span>
          </div>
          <div class="mini-meter"><i style="width:${networkScore}%"></i></div>
        </div>
      </div>
      <p class="fineprint">这是基于信号可用性的启发式评分，不是全球唯一性概率。缺少某些 API 不代表匿名性更强。</p>
    `, { span: 5, eyebrow: 'IDENTIFIABILITY' }),
    card('主导信号', `
      <div class="signal-list">
        ${topSignals.map((signal) => `
          <div class="signal-row">
            <span class="signal-name">${esc(signal.label)}</span>
            <i><b style="width:${(signal.weight / maxWeight) * 100}%"></b></i>
            <span class="signal-value" title="${esc(signal.value)}">${esc(truncate(signal.value, 28))}</span>
          </div>`).join('')}
      </div>
      <p class="fineprint">权重用于本页排序，不代表真实世界的信息量。分数越高，说明可组合的稳定信号越多。</p>
    `, { span: 7, eyebrow: 'SIGNAL MIX' }),
    card('一致性检查', `
      <div class="consistency-list">
        ${consistency.map((item) => `
          <div class="consistency-item">
            <span class="dot tone-${item.ok ? 'good' : 'warn'}"></span>
            <div><b>${esc(item.label)}</b><p>${esc(item.text)}</p></div>
          </div>`).join('')}
      </div>
    `, { span: 7, eyebrow: 'CONSISTENCY' }),
    card('隐私与漏洞状态', `
      <div class="posture-grid">
        <div><span>Canvas</span>${badge(graphics.canvasStable ? '稳定' : '随机化', graphics.canvasStable ? 'warn' : 'good')}</div>
        <div><span>音频</span>${badge(audio.audioStable ? '稳定' : '不可用/噪声', audio.audioStable ? 'warn' : 'good')}</div>
        <div><span>GPC</span>${badge(browser.gpc ? '开启' : '关闭', browser.gpc ? 'good' : 'warn')}</div>
        <div><span>DNT</span>${badge(browser.dnt === '1' ? '开启' : '未设置', browser.dnt === '1' ? 'good' : 'neutral')}</div>
        <div><span>权限</span>${badge(`${permissions.permissionCounts?.granted || 0} granted`, permissions.permissionCounts?.granted ? 'warn' : 'good')}</div>
        <div><span>外部请求</span>${badge(`${network.externalRequests ?? '—'}`, 'neutral')}</div>
        <div><span>WebRTC mDNS</span>${badge(network.rtc?.mdnsCount ? '启用' : '未见', network.rtc?.mdnsCount ? 'good' : 'neutral')}</div>
        <div><span>RTT / IP</span>${badge(network.offline ? '—' : (network.rtt?.label || '—'), network.offline ? 'off' : (network.rtt?.tone || 'neutral'))}</div>
        <div><span>DNS 出口</span>${badge(network.offline ? '—' : dnsPostureLabel, network.offline ? 'off' : dnsPostureTone)}</div>
        <div><span>IP 属性</span>${badge(network.offline ? '—' : (network.ipType?.label || '—'), network.offline ? 'off' : (network.ipType?.tone || 'neutral'))}</div>
        <div><span>代理迹象</span>${badge(proxyLabel, proxyTone)}</div>
        <div><span>离线模式</span>${badge(network.offline ? '是' : '否', network.offline ? 'good' : 'neutral')}</div>
      </div>
      <div class="verdict-cve" data-role="verdict-cve">${cveLine(cve)}</div>
    `, { span: 5, eyebrow: 'POSTURE' }),
    card('降低暴露面的优先级', `
      <ol class="recommendations">
        <li><b>对抗指纹，而不只是清 Cookie。</b><span>Tor Browser、Firefox 的 resistFingerprinting、Brave 的随机化会改变 Canvas、字体、音频与 WebRTC 行为；普通无痕模式不够。</span></li>
        <li><b>把权限当成身份数据。</b><span>麦克风、摄像头、地理位置、通知、蓝牙、USB 的授权历史会被网站记住；定期在站点设置中撤销。</span></li>
        <li><b>不要让开发服务监听 0.0.0.0。</b><span>本页发现的管理/调试端口若暴露在局域网，风险远高于浏览器指纹。使用完关闭 9222、2375、11434 等端口。</span></li>
        <li><b>检查 VPN、DNS 与 WebRTC 出口。</b><span>HTTP 与 STUN 出口不一致、RTT 快于 IP 位置的物理下限、DNS 解析器与 HTTP 出口不同国，都会暴露链路不一致。需要时禁用 WebRTC、修正系统 DNS 或使用强制隧道的浏览器配置。</span></li>
        <li><b>高风险场景使用隔离环境。</b><span>独立浏览器 profile、虚拟机、禁用 JavaScript，比安装更多“反指纹”扩展更可靠；扩展本身也会被检测。</span></li>
        <li><b>保持浏览器更新。</b><span>CVE 检查只是版本基线；以厂商安全公告和实际补丁级别为准，不要依赖网页的“未发现”结论。</span></li>
      </ol>
    `, { span: 7, eyebrow: 'RECOMMENDATIONS' }),
    `<div class="span-12">${rawBlock('指纹输入与判定', {
      deviceHash, sessionHash, score, tier: tier.label, networkScore,
      signals, networkSignals: netSignals, consistency, stableInput, sessionInput, cve,
    })}</div>`,
  ].join('');

  return {
    html,
    status: state.facts.network ? 'COMPLETE' : 'PROVISIONAL',
    facts: {
      deviceHash,
      sessionHash,
      score,
      tier: tier.label,
      tierTone: tier.tone,
      networkScore,
      topSignals,
      consistency,
      stableInput,
      sessionInput,
      hero: {
        hash: deviceHash,
        score,
        tier: tier.label,
        tierTone: tier.tone,
        note: topSignals.slice(0, 3).map((s) => s.label).join(' / '),
      },
      cve,
    },
    raw: { deviceHash, sessionHash, stableInput, sessionInput, signals, consistency },
  };
}

export function updateCveSummaryDOM(summary) {
  document.querySelectorAll('[data-role="verdict-cve"]').forEach((node) => {
    node.innerHTML = cveLine(summary);
  });
}
