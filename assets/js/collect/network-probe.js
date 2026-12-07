/* EOC — egress triangulation: HTTP RTT, DNS resolver egress and IP attributes.
   Browsers cannot send ICMP, so "ping" here means TCP/TLS round-trip timing. */

import { fetchTimeout } from '../util.js';
import { recordAudit } from '../audit.js';

const RTT_TIMEOUT_MS = 2200;
const RTT_SAMPLES = 2;
const FIBER_MS_PER_KM = 0.01; // 2 × 100 km / 200,000 km/s = 1 ms RTT

// Regional S3 endpoints act as fixed geographic anchors. The path deliberately
// points at a nonexistent bucket so the request returns a tiny 404 without a
// redirect; only the round trip matters.
export const RTT_NODES = [
  { id: 'us-east-1', label: '美国东部', place: '弗吉尼亚', lat: 39.0438, lon: -77.4874, url: 'https://s3.us-east-1.amazonaws.com/eoc-rtt-probe' },
  { id: 'us-west-2', label: '美国西部', place: '俄勒冈', lat: 45.8399, lon: -119.7006, url: 'https://s3.us-west-2.amazonaws.com/eoc-rtt-probe' },
  { id: 'eu-central-1', label: '欧洲中部', place: '法兰克福', lat: 50.1109, lon: 8.6821, url: 'https://s3.eu-central-1.amazonaws.com/eoc-rtt-probe' },
  { id: 'ap-northeast-1', label: '亚太东北', place: '东京', lat: 35.6762, lon: 139.6503, url: 'https://s3.ap-northeast-1.amazonaws.com/eoc-rtt-probe' },
  { id: 'ap-southeast-1', label: '亚太东南', place: '新加坡', lat: 1.3521, lon: 103.8198, url: 'https://s3.ap-southeast-1.amazonaws.com/eoc-rtt-probe' },
  { id: 'ap-south-1', label: '南亚', place: '孟买', lat: 19.0760, lon: 72.8777, url: 'https://s3.ap-south-1.amazonaws.com/eoc-rtt-probe' },
  { id: 'ap-southeast-2', label: '大洋洲', place: '悉尼', lat: -33.8688, lon: 151.2093, url: 'https://s3.ap-southeast-2.amazonaws.com/eoc-rtt-probe' },
  { id: 'sa-east-1', label: '南美东部', place: '圣保罗', lat: -23.5505, lon: -46.6333, url: 'https://s3.sa-east-1.amazonaws.com/eoc-rtt-probe' },
];

async function pingOnce(node) {
  const started = performance.now();
  try {
    // no-cors + HEAD keeps this a lightweight opaque request. The probe path
    // returns 404 directly, so there is no redirect to follow.
    await fetchTimeout(node.url, RTT_TIMEOUT_MS, {
      method: 'HEAD',
      mode: 'no-cors',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      cache: 'no-store',
    });
    return performance.now() - started;
  } catch {
    return null;
  }
}

async function pingNode(node) {
  const samples = [];
  let attempts = 0;
  for (let i = 0; i < RTT_SAMPLES; i += 1) {
    attempts += 1;
    const ms = await pingOnce(node);
    if (ms === null) {
      if (!samples.length) break;
      continue;
    }
    samples.push(ms);
  }
  return {
    ...node,
    ok: samples.length > 0,
    ms: samples.length ? Math.min(...samples) : null,
    samples,
    attempts,
  };
}

export async function probeRtt() {
  const started = performance.now();
  const nodes = await Promise.all(RTT_NODES.map(pingNode));
  const reached = nodes.filter((node) => node.ok).length;
  const attempts = nodes.reduce((sum, node) => sum + node.attempts, 0);
  recordAudit({
    kind: 'rtt',
    service: 'RTT 地理探测',
    endpoint: '8 × s3.<region>.amazonaws.com',
    purpose: '用 HTTPS 往返时延校验 IP 声明位置的物理可达性；浏览器不能发送 ICMP',
    sent: '8 个区域端点各 2 次 HEAD 请求；端点可见你的 IP，无 Cookie / 指纹',
    status: `${reached}/${nodes.length}`,
    ok: reached > 0,
    ms: performance.now() - started,
    count: attempts,
  });
  return {
    nodes,
    reached,
    total: nodes.length,
    attempts,
    ms: performance.now() - started,
  };
}

export function haversineKm(a, b) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2
    + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

function validPoint(point) {
  return point
    && Number.isFinite(point.lat)
    && Number.isFinite(point.lon)
    && Math.abs(point.lat) <= 90
    && Math.abs(point.lon) <= 180;
}

const RTT_STATUS = {
  consistent: { label: 'RTT 与 IP 位置不矛盾', tone: 'good' },
  suspicious: { label: 'RTT 与 IP 位置可疑', tone: 'warn' },
  mismatch: { label: 'RTT 与 IP 位置矛盾', tone: 'warn' },
  weak: { label: 'RTT 样本不足', tone: 'neutral' },
  unavailable: { label: 'RTT 校验不可用', tone: 'neutral' },
  unknown: { label: '缺少 IP 坐标', tone: 'neutral' },
};

export function analyzeRtt(result, claimed) {
  const nodes = result?.nodes || [];
  if (!nodes.some((node) => node.ok)) {
    return {
      status: 'unavailable', ...RTT_STATUS.unavailable, rows: [], fastest: null,
      reached: 0, total: nodes.length, attempts: result?.attempts || 0,
      impossibleCount: 0, strongCount: 0,
      summary: '没有取得任何 RTT 样本，无法校验物理位置。',
    };
  }
  if (!validPoint(claimed)) {
    return {
      status: 'unknown', ...RTT_STATUS.unknown, rows: [], fastest: null,
      reached: nodes.filter((node) => node.ok).length,
      total: nodes.length,
      attempts: result?.attempts || 0,
      impossibleCount: 0, strongCount: 0,
      summary: '缺少 IP 城市级坐标，无法计算理论 RTT 下限。',
    };
  }

  const rows = nodes.map((node) => {
    if (!node.ok || !Number.isFinite(node.ms)) {
      return { ...node, distanceKm: null, floorMs: null, ratio: null, impossible: false, strong: false };
    }
    const distanceKm = haversineKm(claimed, node);
    const floorMs = distanceKm * FIBER_MS_PER_KM;
    const ratio = node.ms / Math.max(0.1, floorMs);
    // Be conservative: only call it impossible when the measured RTT is far
    // below the straight-line fiber lower bound. IP geo error and jitter can
    // add tens of milliseconds, so a small difference is not evidence.
    const impossible = node.ms + Math.max(8, floorMs * 0.35) < floorMs;
    const strong = node.ms + Math.max(12, floorMs * 0.5) < floorMs;
    return { ...node, distanceKm, floorMs, ratio, impossible, strong };
  });

  const reachedRows = rows
    .filter((row) => row.ok && Number.isFinite(row.ms))
    .sort((a, b) => a.ms - b.ms);
  const impossible = reachedRows.filter((row) => row.impossible);
  const strong = reachedRows.filter((row) => row.strong);
  const fastest = reachedRows[0] || null;

  let status = 'consistent';
  if (strong.length >= 2 || (strong.length >= 1 && impossible.length >= 2)) status = 'mismatch';
  else if (impossible.length >= 1 || strong.length >= 1) status = 'suspicious';
  else if (reachedRows.length < 2) status = 'weak';

  const fastestText = fastest
    ? `${fastest.label} ${Math.round(fastest.ms)} ms（理论下限 ${Math.round(fastest.floorMs)} ms）`
    : '';
  let summary;
  if (status === 'mismatch') {
    summary = `最快节点 ${fastestText}；${impossible.length} 个节点快于“IP 声明位置 → 节点”的物理下限，其中 ${strong.length} 个差距显著，实测路径与 IP 位置不一致。`;
  } else if (status === 'suspicious') {
    summary = `最快节点 ${fastestText}；${impossible.length} 个节点快于理论下限，可能是代理 / VPN、分流或 IP 地理库误差。`;
  } else if (status === 'weak') {
    summary = '只有一个节点返回样本，无法形成有效的物理一致性判断。';
  } else {
    summary = `${reachedRows.length} 个可达节点均未快于理论下限；最快节点 ${fastestText}。`;
  }

  return {
    status, ...RTT_STATUS[status], rows,
    fastest,
    reached: reachedRows.length,
    total: nodes.length,
    attempts: result?.attempts || 0,
    impossibleCount: impossible.length,
    strongCount: strong.length,
    summary,
  };
}

export function parseDnsGeo(geo = '') {
  const parts = String(geo).split(' - ');
  return {
    country: parts[0] || '',
    org: parts.slice(1).join(' - ') || '',
  };
}

const DNS_PROVIDERS = [
  { re: /cloudflare/i, label: 'Cloudflare DNS', public: true },
  { re: /google/i, label: 'Google Public DNS', public: true },
  { re: /quad9/i, label: 'Quad9', public: true },
  { re: /adguard/i, label: 'AdGuard DNS', public: true },
  { re: /opendns|cisco/i, label: 'OpenDNS / Cisco', public: true },
  { re: /nextdns/i, label: 'NextDNS', public: true },
  { re: /controld/i, label: 'Control D', public: true },
  { re: /cleanbrowsing/i, label: 'CleanBrowsing', public: true },
  { re: /comodo/i, label: 'Comodo Secure DNS', public: true },
  { re: /dns\.sb/i, label: 'DNS.SB', public: true },
  { re: /dnspod|tencent/i, label: 'DNSPod / 腾讯云 DNS', public: true },
  { re: /aliyun|alibaba/i, label: '阿里云 DNS', public: true },
];

export function classifyDnsProvider(org = '') {
  const match = DNS_PROVIDERS.find((provider) => provider.re.test(org));
  if (match) return { label: match.label, public: match.public };
  return { label: org ? '其他解析器 / ISP DNS' : '未知解析器', public: false };
}

function normCountry(value = '') {
  return String(value).trim().toLowerCase();
}

export function analyzeDns(echo, resolverInfo, ipwhoData) {
  const dns = echo?.data?.dns;
  if (!dns?.ip) {
    return {
      available: false, resolverIp: '', rawGeo: '', country: '', countryCode: '',
      city: '', org: '', asn: null, provider: { label: '未知', public: false },
      agree: null, hint: '没有取得 DNS 解析器出口。',
    };
  }
  const parsed = parseDnsGeo(dns.geo);
  const location = resolverInfo?.location || {};
  const connection = resolverInfo?.connection || resolverInfo?.isp || {};
  const country = resolverInfo?.country || location.country || parsed.country || '';
  const countryCode = (resolverInfo?.country_code || location.country_code || '').toUpperCase();
  const city = resolverInfo?.city || location.city || '';
  const org = connection.isp || connection.org || parsed.org || '';
  const asn = connection.asn || null;
  const provider = classifyDnsProvider(`${org} ${parsed.org}`.trim());
  const ipCountry = ipwhoData?.country || '';
  const ipCountryCode = (ipwhoData?.country_code || '').toUpperCase();

  let agree = null;
  if (countryCode && ipCountryCode) agree = countryCode === ipCountryCode;
  else if (country && ipCountry) agree = normCountry(country) === normCountry(ipCountry);

  let hint;
  if (agree === true) {
    hint = `DNS 解析器与 HTTP 出口同属 ${country || ipCountry || '同一国家'}。`;
  } else if (agree === false && provider.public) {
    hint = `公共 DNS 的出口国家（${country || '未知'}）与 HTTP 出口（${ipCountry || '未知'}）不同；Anycast 可能就近落点，不一定代表泄漏。`;
  } else if (agree === false) {
    hint = `DNS 解析器在 ${country || '未知'}，HTTP 出口在 ${ipCountry || '未知'}；可能是 DNS 泄漏、分流或代理。`;
  } else {
    hint = '解析器或 HTTP 出口的国家未知，无法比较。';
  }

  return {
    available: true,
    resolverIp: dns.ip,
    rawGeo: dns.geo || '',
    country, countryCode, city, org, asn, provider, agree, hint,
  };
}

const HOSTING_RE = /(amazon|aws|microsoft azure|azure|google cloud|digitalocean|linode|akamai|cloudflare|ovh|hetzner|oracle cloud|alibaba cloud|aliyun|tencent cloud|vultr|m247|leaseweb|equinix|hosting|datacenter|data center|vps|colocation|contabo|scaleway|upcloud|choopa|psychz|quadranet|hivelocity|gcore|fastly|serverhunter)/i;
const ISP_RE = /(telecom|telekom|communications|broadband|cable|fiber|fibre|mobile|wireless|cellular|chinanet|china unicom|china mobile|comcast|spectrum|verizon|at&t|vodafone|orange|deutsche telekom|virgin media|sky broadband|telstra|optus|ntt|kddi|softbank|jio|airtel|telefonica|telefónica|claro|starlink|isp)/i;

function formatAsn(value) {
  if (value === undefined || value === null || value === '') return null;
  const text = String(value).trim();
  return /^as/i.test(text) ? text.toUpperCase() : `AS${text}`;
}

export function classifyIp(intel, who) {
  const whoCountry = who?.country || '';
  const whoCountryCode = (who?.country_code || '').toUpperCase();
  const whoPoint = {
    lat: Number(who?.latitude),
    lon: Number(who?.longitude),
  };

  if (intel?.risk && intel?.isp) {
    const risk = intel.risk;
    const location = intel.location || {};
    const flags = [
      risk.is_datacenter && { key: 'datacenter', label: '机房 / 数据中心', tone: 'warn' },
      risk.is_vpn && { key: 'vpn', label: 'VPN', tone: 'warn' },
      risk.is_proxy && { key: 'proxy', label: '代理', tone: 'warn' },
      risk.is_tor && { key: 'tor', label: 'Tor', tone: 'warn' },
      risk.is_mobile && { key: 'mobile', label: '移动网络', tone: 'neutral' },
    ].filter(Boolean);

    let primary;
    if (risk.is_tor) primary = { key: 'tor', label: 'Tor 出口', tone: 'warn' };
    else if (risk.is_vpn || risk.is_proxy) primary = { key: 'proxy', label: 'VPN / 代理', tone: 'warn' };
    else if (risk.is_datacenter) primary = { key: 'datacenter', label: '机房 / 数据中心', tone: 'warn' };
    else if (risk.is_mobile) primary = { key: 'mobile', label: '移动网络', tone: 'neutral' };
    else primary = { key: 'isp', label: 'ISP / 住宅网络', tone: 'neutral' };

    const intelCountryCode = (location.country_code || '').toUpperCase();
    const intelPoint = {
      lat: Number(location.latitude),
      lon: Number(location.longitude),
    };
    let geoAgree = null;
    if (intelCountryCode && whoCountryCode) geoAgree = intelCountryCode === whoCountryCode;
    const geoDeltaKm = validPoint(intelPoint) && validPoint(whoPoint)
      ? haversineKm(intelPoint, whoPoint)
      : null;

    return {
      available: true,
      source: 'ipquery.io',
      primary,
      flags,
      proxyLike: Boolean(risk.is_vpn || risk.is_proxy || risk.is_tor || risk.is_datacenter),
      riskScore: Number.isFinite(risk.risk_score) ? risk.risk_score : null,
      asn: formatAsn(intel.isp.asn),
      org: intel.isp.org || intel.isp.isp || '',
      isp: intel.isp.isp || '',
      country: location.country || '',
      countryCode: intelCountryCode,
      geoAgree,
      geoDeltaKm,
    };
  }

  const org = [who?.connection?.org, who?.connection?.isp].filter(Boolean).join(' · ');
  const isIdc = HOSTING_RE.test(org);
  const isIsp = ISP_RE.test(org);
  const proxyFlag = who?.isProxy === true;
  const flags = [];
  if (proxyFlag) flags.push({ key: 'proxy', label: '备用库代理标记', tone: 'warn' });
  if (isIdc) flags.push({ key: 'datacenter', label: '名称疑似机房', tone: 'warn' });
  if (isIsp) flags.push({ key: 'isp', label: '名称疑似 ISP', tone: 'neutral' });

  let primary;
  if (proxyFlag) primary = { key: 'proxy', label: '代理（备用库标记）', tone: 'warn' };
  else if (isIdc) primary = { key: 'datacenter', label: '机房 / 数据中心（推断）', tone: 'warn' };
  else if (isIsp) primary = { key: 'isp', label: 'ISP / 住宅网络（推断）', tone: 'neutral' };
  else primary = { key: 'unknown', label: '未分类', tone: 'neutral' };

  return {
    available: false,
    source: proxyFlag ? 'freeipapi 代理标记' : '本地 ASN / 名称启发式',
    primary,
    flags,
    proxyLike: Boolean(proxyFlag || isIdc),
    riskScore: null,
    asn: formatAsn(who?.connection?.asn),
    org,
    isp: who?.connection?.isp || '',
    country: whoCountry,
    countryCode: whoCountryCode,
    geoAgree: null,
    geoDeltaKm: null,
  };
}
