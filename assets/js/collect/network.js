/* EOC — public identity, WebRTC candidates, and transparent egress audit. */

import {
  esc, safe, safeAsync, sleep, fetchTimeout, fmtMs, parseIceCandidate,
  shortHash, withTimeout, formatDateTime, truncate,
} from '../util.js';
import {
  kv, card, chips, rawBlock, badge, hashCode, copyButton, statusDot,
} from '../ui.js';
import { recordAudit, getAudit, externalRequestCount } from '../audit.js';

const IP_SERVICE = 'https://ipwho.is/';
const IP_FALLBACK = 'https://freeipapi.com/api/json';
const CF_TRACE = 'https://www.cloudflare.com/cdn-cgi/trace';
const IPIFY = 'https://api.ipify.org?format=json';
const STUN_URL = 'stun:stun.cloudflare.com:3478';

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

function auditRows(entries) {
  if (!entries.length) return '<span class="muted">尚无外部请求。</span>';
  return `<div class="table-wrap"><table class="data-table audit-table">
    <thead><tr><th>类型</th><th>目标</th><th>用途</th><th>发送内容</th><th>状态</th><th>耗时</th></tr></thead>
    <tbody>${entries.map((entry) => `
      <tr>
        <td><span class="kind kind-${esc(entry.kind)}">${esc(entry.kind === 'stun' ? 'STUN' : entry.kind === 'local' ? 'LOCAL' : 'HTTP')}</span></td>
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

  const [rtc, ipwhoRes, cfRes] = await Promise.all([
    collectRTC(state),
    state.offline ? Promise.resolve({ ok: false, data: null, skipped: true }) : fetchIpwho(),
    state.offline ? Promise.resolve({ ok: false, data: null, skipped: true }) : fetchCloudflare(),
  ]);
  ipwho = ipwhoRes;
  cf = cfRes;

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

  const stunIp = rtc.srflx.find((c) => !c.address.includes(':'))?.address
    || rtc.srflx[0]?.address
    || '';
  const ipsAgree = publicIp && stunIp ? publicIp === stunIp : null;
  const skew = cfData?.ts ? Date.now() - Number(cfData.ts) * 1000 : null;

  const geoRows = ipwhoData ? [
    { k: '国家 / 地区', v: `${countryFlag(ipwhoData.country_code)} ${ipwhoData.country || '—'}${ipwhoData.region ? ` / ${ipwhoData.region}` : ''}`, wide: true },
    { k: '城市', v: ipwhoData.city || '—' },
    { k: '坐标', v: ipwhoData.latitude !== undefined ? `${Number(ipwhoData.latitude).toFixed(4)}, ${Number(ipwhoData.longitude).toFixed(4)}` : '—', mono: true, sub: '城市级，来自第三方 IP 库' },
    { k: 'ASN', v: ipwhoData.connection?.asn ? `AS${ipwhoData.connection.asn}` : '—', mono: true },
    { k: '运营商 / ISP', v: ipwhoData.connection?.isp || '—', wide: true },
    { k: '组织', v: ipwhoData.connection?.org || '—', wide: true },
    { k: '时区', v: ipwhoData.timezone?.id || '—', mono: true },
    { k: '邮编', v: ipwhoData.postal || '—', mono: true },
    { k: 'IP 类型', v: ipwhoData.type || '—', mono: true },
    { k: '地理数据源', v: geoSource || '—', mono: true },
  ] : [
    { k: 'IP 情报', v: state.offline ? '离线模式已跳过' : '查询失败', tone: 'warn', wide: true, sub: ipwho.error || '' },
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

  const html = [
    card('公网出口', `
      <div class="ip-hero">
        <div class="ip-flag">${esc(countryFlag(ipwhoData?.country_code))}</div>
        <div class="ip-main">
          <span class="eyebrow">PUBLIC IP / AS SEEN BY THE NETWORK</span>
          <div class="ip-value">${esc(publicIp || (state.offline ? 'OFFLINE' : '不可用'))}</div>
          <div class="ip-sub">${esc(ipwhoData ? `${ipwhoData.city || '—'}, ${ipwhoData.country || '—'} · ${ipwhoData.connection?.isp || '—'}` : (state.offline ? '外部查询已在离线模式跳过' : 'IP 情报接口不可用'))}</div>
        </div>
        ${publicIp ? copyButton(publicIp, '复制 IP') : ''}
      </div>
      ${kv(geoRows)}
      <p class="fineprint">公网 IP、ASN 与城市级位置由外部服务返回；本页无法在不联系外部的情况下知道它们。</p>
    `, { span: 8, eyebrow: 'PUBLIC IDENTITY', sub: ipwho.ok || cf.ok ? 'network visible' : 'unavailable' }),
    card('Cloudflare 边缘视角', `
      ${kv(cfRows)}
      <p class="fineprint">TLS 版本、HTTP 版本、SNI 与边缘节点构成了传输层指纹的一部分，服务器无需 JavaScript 就能看到。</p>
    `, { span: 4, eyebrow: 'EDGE VIEW' }),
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
      <p class="fineprint">本页的 CSS / JS / 图片全部来自本机。只有 IP 情报（含备用服务）、Cloudflare trace、WebRTC STUN 与 NVD CVE 查询会离开这台设备；NVD 可在自动探测栏关闭。</p>
    `, { span: 12, eyebrow: 'EGRESS LEDGER' }),
    `<div class="span-12">${rawBlock('原始网络数据', {
      connection: { ...connection, type: connection.type, effectiveType: connection.effectiveType, downlink: connection.downlink, rtt: connection.rtt, saveData: connection.saveData },
      ipwho: ipwhoData, cloudflare: cfData, ipify: ipify.data, publicIp, stunIp,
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
      ipsAgree,
      geoSource,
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
      clockSkew: skew,
      offline: Boolean(state.offline),
      externalRequests: externalRequestCount(),
    },
    raw: { ipwho: ipwhoData, geoSource, cf: cfData, rtc, audit: getAudit() },
  };
}
