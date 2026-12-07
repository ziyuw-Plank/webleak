/* EOC — public identity, WebRTC candidates, and transparent egress audit. */

import {
  esc, safe, safeAsync, sleep, fetchTimeout, fmtMs, parseIceCandidate,
  shortHash, withTimeout, formatDateTime, truncate,
} from '../util.js';
import {
  kv, card, chips, rawBlock, badge, hashCode, copyButton, statusDot,
} from '../ui.js';
import { recordAudit, getAudit, externalRequestCount } from '../audit.js';
import {
  RTT_NODES, probeRtt, analyzeRtt, analyzeDns, classifyIp,
} from './network-probe.js';

const IP_SERVICE = 'https://ipwho.is/';
const IP_FALLBACK = 'https://freeipapi.com/api/json';
const CF_TRACE = 'https://www.cloudflare.com/cdn-cgi/trace';
const IPIFY = 'https://api.ipify.org?format=json';
const STUN_URL = 'stun:stun.cloudflare.com:3478';
const DNS_ECHO = 'https://edns.ip-api.com/json';
const IP_INTEL = 'https://api.ipquery.io/';

async function externalFetch(label, url, purpose, sent, parse) {
  const started = performance.now();
  let response = null;
  let status = 'error';
  let error = '';
  let result = null;
  try {
    response = await fetchTimeout(url, 8500, {
      mode: 'cors',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      cache: 'no-store',
      headers: { Accept: 'application/json, text/plain, */*' },
    });
    status = response.status;
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    result = await parse(response);
  } catch (err) {
    error = String(err?.name === 'AbortError' ? 'timeout' : (err?.message || err));
  }
  const ms = performance.now() - started;
  recordAudit({
    kind: 'http',
    service: label,
    endpoint: url,
    purpose,
    sent,
    status: error ? (typeof status === 'number' ? status : 'error') : status,
    ok: !error,
    error,
    ms,
  });
  return { ok: !error, status, error, data: result, ms };
}

async function fetchIpwho() {
  return externalFetch(
    'IP / ASN 查询',
    IP_SERVICE,
    '显示公网 IP、ASN、运营商与城市级位置',
    '你的 IP + 浏览器默认 HTTP 头；未包含采集到的指纹',
    async (res) => res.json(),
  );
}

async function fetchFreeIpapi() {
  return externalFetch(
    '备用 IP 情报',
    IP_FALLBACK,
    '主 IP 情报限流时显示城市、ASN 与运营商',
    '你的 IP + 浏览器默认 HTTP 头；未包含采集到的指纹',
    async (res) => res.json(),
  );
}

async function fetchCloudflare() {
  return externalFetch(
    'Cloudflare 边缘探测',
    CF_TRACE,
    '显示 Cloudflare 看到的出口 IP、边缘节点与 TLS 参数',
    '你的 IP + 浏览器默认 HTTP 头；未包含采集到的指纹',
    async (res) => {
      const text = await res.text();
      return Object.fromEntries(text.trim().split('\n').map((line) => {
        const idx = line.indexOf('=');
        return idx === -1 ? [line, ''] : [line.slice(0, idx), line.slice(idx + 1)];
      }));
    },
  );
}

async function fetchIpify() {
  return externalFetch(
    '备用 IP 查询',
    IPIFY,
    '当主 IP 服务不可用时仅获取公网 IP',
    '你的 IP + 浏览器默认 HTTP 头；未包含采集到的指纹',
    async (res) => res.json(),
  );
}

async function fetchDnsEgress() {
  return externalFetch(
    'DNS 出口回显',
    DNS_ECHO,
    '观察系统 DNS 解析器在权威 DNS 侧看到的出口 IP 与位置，辅助判断 DNS 泄漏',
    '你的 DNS 解析器 IP 会出现在该服务的权威 DNS 查询中；HTTPS 请求不携带指纹',
    async (res) => res.json(),
  );
}

async function fetchResolverLookup(ip) {
  return externalFetch(
    'DNS 解析器 IP 情报',
    `${IP_INTEL}${encodeURIComponent(ip)}`,
    '把 DNS 回显中的解析器 IP 解析为国家、城市与 ASN',
    '解析器 IP；不包含本页采集结果',
    async (res) => res.json(),
  );
}

async function fetchIpIntel(ip) {
  return externalFetch(
    'IP 属性 / 风险',
    `${IP_INTEL}${encodeURIComponent(ip)}`,
    '判断公网出口属于机房、住宅 ISP、VPN、代理、Tor 还是移动网络',
    '你的公网 IP；不发送指纹',
    async (res) => res.json(),
  );
}

async function gatherRTC(useStun) {
  if (typeof RTCPeerConnection !== 'function') return { supported: false, candidates: [] };
  const pc = new RTCPeerConnection(useStun ? {
    iceServers: [{ urls: STUN_URL }],
    iceCandidatePoolSize: 0,
  } : {});
  const candidates = [];
  try {
    pc.onicecandidate = (event) => {
      if (event.candidate?.candidate) candidates.push(event.candidate.candidate);
    };
    pc.createDataChannel('eoc-probe');
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    await Promise.race([
      new Promise((resolve) => {
        if (pc.iceGatheringState === 'complete') { resolve(); return; }
        const onState = () => {
          if (pc.iceGatheringState === 'complete') {
            pc.removeEventListener('icegatheringstatechange', onState);
            resolve();
          }
        };
        pc.addEventListener('icegatheringstatechange', onState);
        setTimeout(() => {
          pc.removeEventListener('icegatheringstatechange', onState);
          resolve();
        }, 4600);
      }),
      sleep(4800),
    ]);
  } catch {
    /* gather what we have */
  } finally {
    try { pc.onicecandidate = null; pc.close(); } catch { /* ignore */ }
  }
  return { supported: true, candidates };
}

async function collectRTC(state) {
  const useStun = !state.offline;
  const started = performance.now();
  const result = await withTimeout(gatherRTC(useStun), 6500, { supported: false, candidates: [] });
  const ms = performance.now() - started;
  if (useStun && result.supported) {
    recordAudit({
      kind: 'stun',
      service: 'WebRTC STUN',
      endpoint: STUN_URL,
      purpose: '获取 WebRTC 公网候选地址，检查 VPN/代理一致性',
      sent: 'STUN Binding 请求；STUN 服务器可见你的 IP',
      status: 'ok',
      ok: true,
      ms,
    });
  }

  const rawCandidates = result.candidates || [];
  const parsed = rawCandidates.map(parseIceCandidate).filter(Boolean);
  const unique = [];
  const seen = new Set();
  for (const candidate of parsed) {
    const key = `${candidate.type}|${candidate.protocol}|${candidate.address}|${candidate.port}`;
    if (!seen.has(key)) { seen.add(key); unique.push(candidate); }
  }
  return {
    supported: result.supported,
    stunUsed: useStun,
    candidates: unique,
    host: unique.filter((c) => c.type === 'host'),
    srflx: unique.filter((c) => c.type === 'srflx'),
    relay: unique.filter((c) => c.type === 'relay'),
    mdns: unique.filter((c) => c.mDNS),
  };
}

function countryFlag(code = '') {
  if (!/^[A-Za-z]{2}$/.test(code)) return '🌐';
  return String.fromCodePoint(...[...code.toUpperCase()].map((c) => 127397 + c.charCodeAt(0)));
}

function fmtKm(km) {
  if (!Number.isFinite(km)) return '—';
  return km >= 1000 ? `${Math.round(km).toLocaleString('en-US')} km` : `${Math.round(km)} km`;
}

function renderRttRows(analysis, offline) {
  const rows = analysis.rows || [];
  if (!rows.length) {
    const text = offline
      ? '离线模式已跳过'
      : analysis.status === 'unknown' ? '缺少 IP 城市级坐标' : '没有可用的 RTT 样本';
    return `<tr><td colspan="5" class="tone-neutral">${esc(text)}</td></tr>`;
  }
  return rows.map((row) => {
    if (!row.ok) {
      return `<tr>
        <td>${esc(row.label)}<small>${esc(row.place)}</small></td>
        <td class="mono">—</td><td class="mono">—</td><td class="mono">—</td>
        <td>${badge('超时 / 不可达', 'neutral')}</td>
      </tr>`;
    }
    const floorText = row.floorMs < 1 ? '<1 ms' : fmtMs(row.floorMs);
    return `<tr>
      <td>${esc(row.label)}<small>${esc(row.place)}</small></td>
      <td class="mono">${esc(fmtMs(row.ms))}</td>
      <td class="mono">${esc(fmtKm(row.distanceKm))}</td>
      <td class="mono">${esc(floorText)}</td>
      <td>${row.impossible ? badge('快于物理下限', 'warn') : badge('合理', 'good')}</td>
    </tr>`;
  }).join('');
}

function geoAgreeBadge(ipType, ipwhoData) {
  if (ipType.geoAgree === true) {
    return badge(`与主 IP 库一致${ipwhoData?.country_code ? ` · ${ipwhoData.country_code}` : ''}`, 'good');
  }
  if (ipType.geoAgree === false) {
    return badge(`国家不一致 · ${ipType.countryCode || '?'} vs ${ipwhoData?.country_code || '?'}`, 'warn');
  }
  return badge('无法交叉验证', 'neutral');
}

function auditRows(entries) {
  if (!entries.length) return '<span class="muted">尚无外部请求。</span>';
  return `<div class="table-wrap"><table class="data-table audit-table">
    <thead><tr><th>类型</th><th>目标</th><th>用途</th><th>发送内容</th><th>状态</th><th>耗时</th></tr></thead>
    <tbody>${entries.map((entry) => `
      <tr>
        <td><span class="kind kind-${esc(entry.kind)}">${esc(entry.kind === 'stun' ? 'STUN' : entry.kind === 'rtt' ? 'RTT' : entry.kind === 'local' ? 'LOCAL' : 'HTTP')}</span></td>
        <td class="mono endpoint">${esc(entry.endpoint || entry.service)}</td>
        <td>${esc(entry.purpose || '')}</td>
        <td class="fineprint">${esc(entry.sent || '')}</td>
        <td>${statusDot(entry.ok ? 'good' : 'bad')}${esc(String(entry.status ?? '—'))}${entry.count ? ` · ${entry.count} req` : ''}</td>
        <td class="mono">${esc(fmtMs(entry.ms))}</td>
      </tr>`).join('')}
    </tbody></table></div>`;
}

export function renderAudit(entries) {
  return auditRows(entries);
}

export async function collectNetwork(state) {
  const connection = navigator.connection || navigator.mozConnection || navigator.webkitConnection || {};
  const connRows = [
    { k: '在线状态', v: navigator.onLine ? '在线' : '离线', tone: navigator.onLine ? 'good' : 'warn' },
    { k: '连接类型', v: connection.type || '未暴露', mono: true },
    { k: '有效类型', v: connection.effectiveType || '未暴露', mono: true },
    { k: '下行估计', v: connection.downlink ? `${connection.downlink} Mb/s` : connection.downlink === 0 ? '0 Mb/s' : '未暴露', mono: true },
    { k: '下行上限', v: connection.downlinkMax ? `${connection.downlinkMax} Mb/s` : '未暴露', mono: true },
    { k: 'RTT 估计', v: connection.rtt !== undefined ? `${connection.rtt} ms` : '未暴露', mono: true },
    { k: '省流模式', v: connection.saveData === undefined ? '未暴露' : (connection.saveData ? '开启' : '关闭'), mono: true },
    { k: 'WebRTC', v: typeof RTCPeerConnection === 'function' ? '支持' : '不支持', mono: true },
  ];

  let ipwho = { ok: false, data: null };
  let cf = { ok: false, data: null };
  let ipify = { ok: false, data: null };
  let fallbackGeo = { ok: false, data: null };

  const emptyRttProbe = {
    nodes: [], reached: 0, total: RTT_NODES.length, attempts: 0, skipped: true,
  };

  const [rtc, ipwhoRes, cfRes, rttRes, dnsRes] = await Promise.all([
    collectRTC(state),
    state.offline ? Promise.resolve({ ok: false, data: null, skipped: true }) : fetchIpwho(),
    state.offline ? Promise.resolve({ ok: false, data: null, skipped: true }) : fetchCloudflare(),
    state.offline ? Promise.resolve(emptyRttProbe) : probeRtt(),
    state.offline ? Promise.resolve({ ok: false, data: null, skipped: true }) : fetchDnsEgress(),
  ]);
  ipwho = ipwhoRes;
  cf = cfRes;
  const rttProbe = rttRes;
  const dnsEcho = dnsRes;

  let ipwhoData = ipwho.data && ipwho.data.success !== false ? ipwho.data : null;
  let geoSource = ipwhoData ? 'ipwho.is' : '';
  const cfData = cf.data || null;

  if (!ipwhoData && !state.offline) {
    fallbackGeo = await fetchFreeIpapi();
    if (fallbackGeo.ok && fallbackGeo.data?.ipAddress) {
      const item = fallbackGeo.data;
      ipwhoData = {
        ip: item.ipAddress,
        country: item.countryName,
        country_code: item.countryCode,
        region: item.regionName,
        city: item.cityName,
        latitude: item.latitude,
        longitude: item.longitude,
        postal: item.zipCode,
        type: `IPv${item.ipVersion || 4}`,
        timezone: { id: item.timeZones?.[0] || '' },
        connection: {
          asn: Number(item.asn) || null,
          org: item.asnOrganization || '',
          isp: item.asnOrganization || '',
        },
        isProxy: item.isProxy,
      };
      geoSource = 'freeipapi.com';
    }
  }

  let publicIp = ipwhoData?.ip || cfData?.ip || '';
  if (!publicIp && !state.offline) {
    ipify = await fetchIpify();
    publicIp = ipify.data?.ip || '';
  }

  const [ipIntelRes, resolverRes] = await Promise.all([
    publicIp && !state.offline
      ? fetchIpIntel(publicIp)
      : Promise.resolve({ ok: false, data: null, skipped: true }),
    dnsEcho.ok && dnsEcho.data?.dns?.ip && !state.offline
      ? fetchResolverLookup(dnsEcho.data.dns.ip)
      : Promise.resolve({ ok: false, data: null, skipped: true }),
  ]);

  const ipIntelData = ipIntelRes.ok && ipIntelRes.data?.ip ? ipIntelRes.data : null;
  const resolverData = resolverRes.ok && resolverRes.data?.ip && resolverRes.data?.success !== false
    ? resolverRes.data
    : null;

  const intelLocation = ipIntelData?.location || {};
  const intelIsp = ipIntelData?.isp || {};
  const displayGeo = (ipwhoData || ipIntelData) ? {
    ...(ipwhoData || {}),
    ip: ipwhoData?.ip || publicIp,
    country: ipwhoData?.country || intelLocation.country || '',
    country_code: ipwhoData?.country_code || intelLocation.country_code || '',
    region: ipwhoData?.region || intelLocation.state || '',
    city: ipwhoData?.city || intelLocation.city || '',
    latitude: ipwhoData?.latitude ?? intelLocation.latitude,
    longitude: ipwhoData?.longitude ?? intelLocation.longitude,
    postal: ipwhoData?.postal || intelLocation.zipcode || '',
    type: ipwhoData?.type || ipIntelData?.type || (publicIp.includes(':') ? 'IPv6' : 'IPv4'),
    timezone: { id: ipwhoData?.timezone?.id || intelLocation.timezone || '' },
    connection: {
      asn: ipwhoData?.connection?.asn ?? intelIsp.asn ?? null,
      org: ipwhoData?.connection?.org || intelIsp.org || '',
      isp: ipwhoData?.connection?.isp || intelIsp.isp || '',
    },
  } : null;
  if (!geoSource && displayGeo) geoSource = 'ipquery.io（补充）';

  const stunIpV4 = rtc.srflx.find((c) => !c.address.includes(':'))?.address || '';
  const stunIpV6 = rtc.srflx.find((c) => c.address.includes(':'))?.address || '';
  const stunIp = publicIp.includes(':') ? (stunIpV6 || stunIpV4) : (stunIpV4 || stunIpV6);
  let ipsAgree = null;
  if (publicIp) {
    ipsAgree = publicIp.includes(':')
      ? (stunIpV6 ? publicIp === stunIpV6 : null)
      : (stunIpV4 ? publicIp === stunIpV4 : null);
  }
  const skew = cfData?.ts ? Date.now() - Number(cfData.ts) * 1000 : null;

  const rtt = analyzeRtt(rttProbe, {
    lat: Number(displayGeo?.latitude),
    lon: Number(displayGeo?.longitude),
  });
  const dns = analyzeDns(dnsEcho, resolverData, displayGeo);
  const ipType = classifyIp(ipIntelData, ipwhoData);

  const proxySignals = [];
  if (rtt.status === 'mismatch' || rtt.status === 'suspicious') {
    proxySignals.push(`RTT 与 IP 位置${rtt.status === 'mismatch' ? '矛盾' : '可疑'}`);
  }
  if (ipType.proxyLike) proxySignals.push(`IP 属性为${ipType.primary.label}`);
  if (dns.agree === false && !dns.provider.public) proxySignals.push('DNS 与 HTTP 出口不同国');
  const proxySuspicion = proxySignals.length >= 2 ? 'high' : proxySignals.length === 1 ? 'low' : 'none';

  const geoRows = displayGeo ? [
    { k: '国家 / 地区', v: `${countryFlag(displayGeo.country_code)} ${displayGeo.country || '—'}${displayGeo.region ? ` / ${displayGeo.region}` : ''}`, wide: true },
    { k: '城市', v: displayGeo.city || '—' },
    { k: '坐标', v: displayGeo.latitude !== undefined ? `${Number(displayGeo.latitude).toFixed(4)}, ${Number(displayGeo.longitude).toFixed(4)}` : '—', mono: true, sub: '城市级，来自第三方 IP 库' },
    { k: 'ASN', v: displayGeo.connection?.asn ? (/^as/i.test(String(displayGeo.connection.asn)) ? String(displayGeo.connection.asn).toUpperCase() : `AS${displayGeo.connection.asn}`) : '—', mono: true },
    { k: '运营商 / ISP', v: displayGeo.connection?.isp || '—', wide: true },
    { k: '组织', v: displayGeo.connection?.org || '—', wide: true },
    { k: '时区', v: displayGeo.timezone?.id || '—', mono: true },
    { k: '邮编', v: displayGeo.postal || '—', mono: true },
    { k: 'IP 类型', v: displayGeo.type || '—', mono: true },
    { k: '地理数据源', v: geoSource || '—', mono: true },
  ] : [
    { k: 'IP 情报', v: state.offline ? '离线模式已跳过' : '查询失败', tone: 'warn', wide: true, sub: ipwho.error || ipIntelRes.error || '' },
    ...(publicIp ? [{ k: '公网 IP', v: publicIp, mono: true, wide: true }] : []),
  ];

  const cfRows = cfData ? [
    { k: '出口 IP', v: cfData.ip || '—', mono: true, wide: true },
    { k: '边缘节点', v: cfData.colo || '—', mono: true, sub: cfData.loc ? `国家代码 ${cfData.loc}` : '' },
    { k: 'TLS', v: cfData.tls || '—', mono: true },
    { k: 'HTTP 版本', v: cfData.http || '—', mono: true },
    { k: 'SNI', v: cfData.sni || '—', mono: true },
    { k: 'WARP / Gateway', v: `${cfData.warp || '—'} / ${cfData.gateway || '—'}`, mono: true },
    { k: 'Cloudflare 看到的 UA', v: cfData.uag || '—', mono: true, wide: true },
    { k: '边缘时钟偏差', v: skew === null ? '—' : `${skew > 0 ? '+' : ''}${Math.round(skew)} ms`, mono: true },
  ] : [
    { k: 'Cloudflare Trace', v: state.offline ? '离线模式已跳过' : '不可用', tone: 'warn', wide: true, sub: cf.error || '' },
  ];

  const ipTypeRows = state.offline ? [
    { k: 'IP 属性', v: '离线模式已跳过', tone: 'warn', wide: true },
  ] : [
    { k: '宿主类型', html: badge(ipType.primary.label, ipType.primary.tone), wide: true },
    {
      k: '风险标记',
      html: ipType.flags.length
        ? chips(ipType.flags.map((flag) => ({ label: flag.label, tone: flag.tone })), { limit: 8 })
        : '<span class="tone-neutral">无</span>',
      wide: true,
    },
    { k: '风险分', v: ipType.riskScore === null ? '—' : `${ipType.riskScore} / 100`, mono: true },
    { k: 'ASN', v: ipType.asn || '—', mono: true },
    { k: '组织 / ISP', v: ipType.org || ipType.isp || '—', wide: true },
    { k: 'IP 库交叉验证', html: geoAgreeBadge(ipType, ipwhoData), wide: true, sub: ipType.geoDeltaKm === null ? '' : `两库坐标相差约 ${fmtKm(ipType.geoDeltaKm)}` },
    { k: '判定来源', v: ipType.source, wide: true, sub: ipType.available ? '第三方风险标记' : '未取得风险标记，仅按 ASN / 名称推断' },
  ];

  const dnsAsn = dns.asn
    ? (/^as/i.test(String(dns.asn)) ? String(dns.asn).toUpperCase() : `AS${dns.asn}`)
    : '—';
  const dnsPlace = [dns.city, dns.country].filter(Boolean).join(', ');
  const dnsRows = dns.available ? [
    { k: '解析器 IP', v: dns.resolverIp, mono: true, wide: true },
    { k: '解析器归属', v: dns.org || dns.rawGeo || '—', wide: true },
    { k: '解析器位置', v: dnsPlace ? `${dns.countryCode ? `${countryFlag(dns.countryCode)} ` : ''}${dnsPlace}` : (dns.rawGeo || '—'), wide: true },
    { k: 'ASN', v: dnsAsn, mono: true },
    { k: 'DNS 类型', v: dns.provider.label, wide: true },
    {
      k: '与 HTTP 出口',
      html: dns.agree === true
        ? badge('同国', 'good')
        : dns.agree === false
          ? badge(dns.provider.public ? '不同国（Anycast）' : '不同国', dns.provider.public ? 'neutral' : 'warn')
          : badge('无法比较', 'neutral'),
    },
  ] : [
    { k: 'DNS 出口', v: state.offline ? '离线模式已跳过' : '未取得解析器信息', tone: 'warn', wide: true, sub: dnsEcho.error || '' },
  ];
  const dnsTone = dns.agree === true
    ? 'good'
    : dns.agree === false ? (dns.provider.public ? 'neutral' : 'warn') : 'neutral';
  const dnsLabel = state.offline
    ? '已跳过'
    : !dns.available
      ? '未取得 DNS 出口'
      : dns.agree === true
        ? 'DNS 与 HTTP 同国'
        : dns.agree === false
          ? (dns.provider.public ? 'DNS 与 HTTP 不同国（Anycast 可能）' : 'DNS 与 HTTP 不同国')
          : '无法比较 DNS 位置';
  const dnsHint = state.offline ? '离线模式不发起 DNS 出口探测。' : dns.hint;
  const rttLabel = state.offline ? 'RTT 校验已跳过' : rtt.label;
  const rttTone = state.offline ? 'neutral' : rtt.tone;
  const rttSummary = state.offline ? '离线模式不发起 RTT 探测。' : rtt.summary;

  const candidateRows = rtc.candidates.length ? rtc.candidates.map((c) => ({
    k: c.type === 'host' ? (c.mDNS ? '本地 mDNS 主机' : '本地地址') : c.type === 'srflx' ? '公网映射' : c.type,
    v: `${c.address}:${c.port} / ${c.protocol}`,
    mono: true,
    sub: c.mDNS ? '浏览器用随机 mDNS 名隐藏内网 IP' : `component ${c.component}`,
  })) : [{ k: '候选地址', v: '未获取到或浏览器隐藏', tone: 'warn', wide: true }];

  const candidateItems = rtc.candidates.map((c) => ({
    label: `${c.type} ${c.address}:${c.port} ${c.protocol}`,
    tone: c.type === 'host' ? 'neutral' : c.type === 'srflx' ? 'warn' : 'accent',
  }));

  const ipTone = ipwho.ok || cf.ok ? 'accent' : 'warn';
  const consistency = ipsAgree === null
    ? badge('无法比较 HTTP / STUN 出口', 'neutral')
    : ipsAgree
      ? badge('HTTP 与 STUN 出口一致', 'good')
      : badge('HTTP 与 STUN 出口不一致：可能存在 VPN / 代理 / 多出口', 'warn');

  const proxyNote = proxySignals.length >= 2
    ? `<div class="inline-note">${badge('疑似代理 / VPN', 'warn')}<span>${esc(proxySignals.join('；'))}</span></div>`
    : '';

  const html = [
    card('公网出口', `
      <div class="ip-hero">
        <div class="ip-flag">${esc(countryFlag(displayGeo?.country_code))}</div>
        <div class="ip-main">
          <span class="eyebrow">PUBLIC IP / AS SEEN BY THE NETWORK</span>
          <div class="ip-value">${esc(publicIp || (state.offline ? 'OFFLINE' : '不可用'))}</div>
          <div class="ip-sub">${esc(displayGeo ? `${displayGeo.city || '—'}, ${displayGeo.country || '—'} · ${displayGeo.connection?.isp || '—'}` : (state.offline ? '外部查询已在离线模式跳过' : 'IP 情报接口不可用'))}</div>
        </div>
        ${publicIp ? copyButton(publicIp, '复制 IP') : ''}
      </div>
      ${kv(geoRows)}
      <p class="fineprint">公网 IP、ASN 与城市级位置由外部服务返回；本页无法在不联系外部的情况下知道它们。</p>
    `, { span: 8, eyebrow: 'PUBLIC IDENTITY', sub: ipwho.ok || cf.ok ? 'network visible' : 'unavailable' }),
    card('IP 属性', `
      ${kv(ipTypeRows)}
      <p class="fineprint">“机房 / ISP”来自 ipquery.io 的风险标记；查询失败时按 ASN / 组织名称做本地启发式，可能误判。机房 IP 常见于 VPN、代理、云主机与部分企业网络，不等同于恶意。</p>
    `, { span: 4, eyebrow: 'IP TYPE / HOSTING', sub: state.offline ? 'offline' : ipType.available ? 'ipquery.io' : 'heuristic' }),
    card('RTT 物理位置校验', `
      <div class="inline-note">${badge(rttLabel, rttTone)}<span>${esc(rttSummary)}</span></div>
      ${proxyNote}
      <div class="table-wrap rtt-wrap">
        <table class="data-table rtt-table">
          <thead><tr><th>锚点</th><th>实测 RTT</th><th>距声明位置</th><th>理论下限</th><th>判定</th></tr></thead>
          <tbody>${renderRttRows(rtt, state.offline)}</tbody>
        </table>
      </div>
      <p class="fineprint">浏览器不能发 ICMP；这里的“ping”是 HTTPS HEAD 往返时延。每个锚点请求两次并取最小值：第一次包含 DNS / TLS，第二次通常复用连接。理论下限按光纤 200,000 km/s 的直线距离计算，真实路由只会更慢；只有明显快于物理下限才判定为矛盾。IP 城市级误差、Anycast 与拥塞都可能影响结论。若所有流量都经同一代理隧道，RTT 也会从代理出口测量，无法区分真实位置；本项主要发现“IP 在 A 地、物理路径却从 B 地出发”的分流或错配。</p>
    `, { span: 8, eyebrow: 'RTT / PHYSICAL PLAUSIBILITY', sub: state.offline ? 'offline' : `${rtt.reached}/${rtt.total} 节点 · ${rtt.attempts} 次请求` }),
    card('DNS 出口', `
      ${kv(dnsRows)}
      <div class="inline-note">${badge(dnsLabel, dnsTone)}<span>${esc(dnsHint)}</span></div>
      <p class="fineprint">网页不能直接读取系统 DNS。这里通过 edns.ip-api.com 的权威 DNS 回显，观察解析该域名的递归解析器出口；Secure DNS / DoH、缓存与 Anycast 都会改变结果，不能替代完整的 DNS 泄漏测试。</p>
    `, { span: 4, eyebrow: 'DNS EGRESS', sub: dns.available ? dns.provider.label : (state.offline ? 'offline' : 'unavailable') }),
    card('Cloudflare 边缘视角', `
      ${kv(cfRows)}
      <p class="fineprint">TLS 版本、HTTP 版本、SNI 与边缘节点构成了传输层指纹的一部分，服务器无需 JavaScript 就能看到。</p>
    `, { span: 6, eyebrow: 'EDGE VIEW' }),
    card('WebRTC 候选地址', `
      ${kv(candidateRows)}
      ${chips(candidateItems, { limit: 10, empty: '未暴露候选地址' })}
      <div class="inline-note">${consistency}</div>
      <p class="fineprint">现代浏览器通常用 mDNS 随机名替代内网 IP；STUN 只告诉我们公网映射。没有 STUN 时，WebRTC 不能凭空发现 NAT 外部地址。</p>
    `, { span: 6, eyebrow: 'ICE / WEBRTC', sub: rtc.stunUsed ? 'STUN enabled' : 'host candidates only' }),
    card('网络能力与页面视角', `
      ${kv(connRows)}
      <p class="fineprint">Network Information API 的数值被浏览器粗化，且不同平台支持差异很大；它们仍可参与设备分类。</p>
    `, { span: 6, eyebrow: 'CONNECTION CLASS' }),
    card('服务器在 HTTP 层能看到什么', `
      <div class="bodycopy">即使页面不运行任何 JavaScript，请求本身也会携带或暴露：</div>
      ${chips([
        { label: '公网 IP', tone: 'warn' },
        { label: 'User-Agent', tone: 'warn' },
        { label: 'Accept-Language', tone: 'warn' },
        { label: 'Client Hints', tone: 'warn' },
        { label: 'TLS 指纹（JA3/JA4）', tone: 'warn' },
        { label: 'HTTP/2 指纹', tone: 'warn' },
        { label: '请求时序', tone: 'neutral' },
        { label: 'Referer（本页设为 no-referrer）', tone: 'good' },
        { label: 'Cookie（本页跨域请求 credentials=omit）', tone: 'good' },
      ], { limit: 12 })}
      <p class="fineprint">本页的外部请求明确设置了 credentials: omit 与 no-referrer；浏览器仍会发送标准请求头，目标服务器也必然能看到你的 IP。</p>
    `, { span: 6, eyebrow: 'SERVER-SIDE VISIBILITY' }),
    card('外部请求审计', `
      <div class="audit-lede">
        <div><b>${externalRequestCount()}</b> 个外部请求</div>
        <div class="fineprint">目的、目标与发送内容逐条列出。没有指纹上传。</div>
      </div>
      <div data-role="audit-body">${auditRows(getAudit())}</div>
      <p class="fineprint">本页的 CSS / JS / 图片全部来自本机。只有 IP 情报（ipwho.is / freeipapi.com / ipify.org）、IP 属性与解析器情报（ipquery.io）、DNS 出口回显（edns.ip-api.com）、Cloudflare trace、8 个 AWS S3 区域端点的 RTT 探测、WebRTC STUN 与 NVD CVE 查询会离开这台设备；NVD 可在自动探测栏关闭。</p>
    `, { span: 12, eyebrow: 'EGRESS LEDGER' }),
    `<div class="span-12">${rawBlock('原始网络数据', {
      connection: { ...connection, type: connection.type, effectiveType: connection.effectiveType, downlink: connection.downlink, rtt: connection.rtt, saveData: connection.saveData },
      ipwho: ipwhoData, cloudflare: cfData, ipify: ipify.data, publicIp, stunIp, stunIpV4, stunIpV6,
      ipIntel: ipIntelData, dns: { ...dns, echo: dnsEcho.data, resolver: resolverData },
      rtt: { ...rtt, nodes: rttProbe.nodes },
      rtc: { ...rtc, candidates: rtc.candidates },
      audit: getAudit(),
    })}</div>`,
  ].join('');

  return {
    html,
    status: 'COMPLETE',
    facts: {
      publicIp,
      stunIp,
      stunIpV4,
      stunIpV6,
      ipsAgree,
      geoSource,
      geo: displayGeo,
      ipwho: ipwhoData,
      cloudflare: cfData,
      rtc: {
        supported: rtc.supported,
        stunUsed: rtc.stunUsed,
        hostCount: rtc.host.length,
        srflxCount: rtc.srflx.length,
        relayCount: rtc.relay.length,
        mdnsCount: rtc.mdns.length,
        candidates: rtc.candidates,
      },
      connection: {
        type: connection.type || null,
        effectiveType: connection.effectiveType || null,
        downlink: connection.downlink ?? null,
        rtt: connection.rtt ?? null,
        saveData: connection.saveData ?? null,
      },
      rtt: {
        status: rtt.status,
        label: rtt.label,
        tone: rtt.tone,
        summary: rtt.summary,
        impossibleCount: rtt.impossibleCount,
        strongCount: rtt.strongCount,
        nodesReached: rtt.reached,
        nodesTotal: rtt.total,
        attempts: rtt.attempts,
        fastest: rtt.fastest ? {
          label: rtt.fastest.label,
          place: rtt.fastest.place,
          ms: rtt.fastest.ms,
          floorMs: rtt.fastest.floorMs,
          distanceKm: rtt.fastest.distanceKm,
        } : null,
        probes: rtt.rows.map((row) => ({
          id: row.id,
          label: row.label,
          place: row.place,
          ok: row.ok,
          ms: row.ms,
          samples: row.samples,
          distanceKm: row.distanceKm,
          floorMs: row.floorMs,
          ratio: row.ratio,
          impossible: row.impossible,
          strong: row.strong,
        })),
      },
      dns: {
        available: dns.available,
        resolverIp: dns.resolverIp,
        rawGeo: dns.rawGeo,
        country: dns.country,
        countryCode: dns.countryCode,
        city: dns.city,
        org: dns.org,
        asn: dns.asn,
        provider: dns.provider.label,
        publicProvider: Boolean(dns.provider.public),
        agree: dns.agree,
        hint: dns.hint,
      },
      ipType: {
        available: ipType.available,
        source: ipType.source,
        key: ipType.primary.key,
        label: ipType.primary.label,
        tone: ipType.primary.tone,
        proxyLike: ipType.proxyLike,
        flags: ipType.flags,
        riskScore: ipType.riskScore,
        asn: ipType.asn,
        org: ipType.org,
        isp: ipType.isp,
        country: ipType.country,
        countryCode: ipType.countryCode,
        geoAgree: ipType.geoAgree,
        geoDeltaKm: ipType.geoDeltaKm,
      },
      proxySignals,
      proxySuspicion,
      clockSkew: skew,
      offline: Boolean(state.offline),
      externalRequests: externalRequestCount(),
    },
    raw: {
      ipwho: ipwhoData,
      geo: displayGeo,
      geoSource,
      cf: cfData,
      ipIntel: ipIntelData,
      dns: { ...dns, echo: dnsEcho.data, resolver: resolverData },
      rtt: { ...rtt, nodes: rttProbe.nodes },
      rtc,
      audit: getAudit(),
    },
  };
}
