/* EOC — loopback service discovery and a single-target LAN probe. Local requests only. */

import {
  esc, safe, sleep, fetchTimeout, fmtMs, isPrivateIPv4, truncate,
} from '../util.js';
import {
  kv, card, chips, rawBlock, badge, statusDot, toast,
} from '../ui.js';
import { recordAudit } from '../audit.js';

const PORTS = [
  { port: 80, label: 'HTTP' },
  { port: 3000, label: 'Next.js / Node' },
  { port: 3001, label: '开发服务' },
  { port: 4000, label: 'GraphQL / 开发' },
  { port: 4200, label: 'Angular' },
  { port: 4321, label: 'Astro' },
  { port: 5000, label: 'Flask / AirPlay' },
  { port: 5173, label: 'Vite' },
  { port: 5174, label: 'Vite Preview' },
  { port: 5500, label: 'Live Server' },
  { port: 5601, label: 'Kibana' },
  { port: 6006, label: 'TensorBoard' },
  { port: 7000, label: 'AirPlay' },
  { port: 7860, label: 'Gradio' },
  { port: 8000, label: 'Django / http.server' },
  { port: 8001, label: '开发服务' },
  { port: 8008, label: 'HTTP 备用' },
  { port: 8080, label: 'Tomcat / 代理' },
  { port: 8081, label: '开发服务' },
  { port: 8086, label: 'InfluxDB' },
  { port: 8088, label: '开发服务' },
  { port: 8090, label: '开发服务' },
  { port: 8787, label: '本页静态服务器' },
  { port: 8888, label: 'Jupyter' },
  { port: 9000, label: 'Portainer / PHP-FPM' },
  { port: 9001, label: 'Supervisor' },
  { port: 9090, label: 'Prometheus', risk: true },
  { port: 9093, label: 'Alertmanager' },
  { port: 9200, label: 'Elasticsearch', risk: true },
  { port: 9222, label: 'Chrome DevTools', risk: true },
  { port: 9229, label: 'Node Inspector', risk: true },
  { port: 10000, label: 'Webmin', risk: true },
  { port: 11434, label: 'Ollama', risk: true },
  { port: 15672, label: 'RabbitMQ 管理', risk: true },
  { port: 2375, label: 'Docker API', risk: true },
  { port: 2379, label: 'etcd', risk: true },
  { port: 3002, label: '开发服务' },
  { port: 3003, label: '开发服务' },
  { port: 4173, label: 'Vite Preview' },
  { port: 5050, label: '开发服务' },
  { port: 8002, label: '开发服务' },
  { port: 8003, label: '开发服务' },
  { port: 8006, label: 'Proxmox VE' },
  { port: 8082, label: '开发服务' },
  { port: 8083, label: '开发服务' },
  { port: 8085, label: '开发服务' },
  { port: 8089, label: '开发服务' },
  { port: 8095, label: '开发服务' },
  { port: 8188, label: 'ComfyUI' },
  { port: 8880, label: 'HTTP 备用' },
  { port: 8889, label: '开发服务' },
  { port: 9002, label: '开发服务' },
  { port: 9080, label: '开发服务' },
  { port: 9091, label: '开发服务' },
  { port: 9092, label: '开发服务' },
  { port: 9999, label: '开发服务' },
  { port: 18080, label: '开发服务' },
  { port: 19000, label: 'Flutter DevTools' },
];

const GATEWAYS = [
  '192.168.0.1', '192.168.1.1', '192.168.1.254', '192.168.2.1',
  '192.168.31.1', '10.0.0.1', '10.0.1.1', '172.16.0.1',
];

function stateRank(state) {
  return { open: 0, timeout: 1, blocked: 1, closed: 2 }[state] ?? 3;
}

function resultRow(item) {
  const labels = {
    open: ['HTTP 响应', 'good'],
    timeout: ['无响应 / 被拦截', 'warn'],
    blocked: ['被浏览器拦截', 'warn'],
    closed: ['未开放', 'off'],
  };
  const [label, tone] = labels[item.state] || ['未知', 'neutral'];
  return `<tr>
    <td class="mono">${item.port}</td>
    <td>${esc(item.label)}${item.risk ? ' <span class="risk-flag">高危服务</span>' : ''}</td>
    <td>${statusDot(tone)}${esc(label)}</td>
    <td class="mono">${esc(fmtMs(item.ms))}</td>
    <td>${item.state === 'open' ? `<a class="table-link" href="http://127.0.0.1:${item.port}/" target="_blank" rel="noopener noreferrer">打开</a>` : '—'}</td>
  </tr>`;
}

function tableHTML(results) {
  const sorted = [...results].sort((a, b) => stateRank(a.state) - stateRank(b.state) || a.port - b.port);
  const visible = sorted.filter((item) => item.state !== 'closed');
  const closed = sorted.filter((item) => item.state === 'closed');
  const render = (rows) => `<div class="table-wrap"><table class="data-table probe-table">
    <thead><tr><th>端口</th><th>常见服务</th><th>探测结果</th><th>耗时</th><th></th></tr></thead>
    <tbody>${rows.map(resultRow).join('')}</tbody>
  </table></div>`;
  const visibleBlock = visible.length
    ? render(visible)
    : `<div class="empty-block">暂未发现响应端口${closed.length ? `；${closed.length} 个未开放端口已折叠在下方。` : '。'}</div>`;
  const closedBlock = closed.length
    ? `<details class="probe-more"><summary>${closed.length} 个未开放端口（展开）</summary>${render(closed)}</details>`
    : '';
  return visibleBlock + closedBlock;
}

async function probePort(port) {
  const started = performance.now();
  try {
    await fetchTimeout(`http://127.0.0.1:${port}/?eoc_probe=${port}&t=${Date.now()}`, 1000, {
      mode: 'no-cors',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      cache: 'no-store',
    });
    return { state: 'open', ms: performance.now() - started };
  } catch (error) {
    const ms = performance.now() - started;
    if (error?.name === 'AbortError') return { state: 'timeout', ms };
    if (ms < 300) return { state: 'closed', ms };
    return { state: 'timeout', ms };
  }
}

function startScan(root, offline) {
  const table = root.querySelector('[data-role="scan-table"]');
  const summary = root.querySelector('[data-role="scan-summary"]');
  const bar = root.querySelector('[data-role="scan-bar"]');
  const stateNode = root.querySelector('[data-role="scan-state"]');
  const rescan = root.querySelector('[data-action="rescan"]');
  if (!table || !summary) return;

  if (offline) {
    table.innerHTML = '<div class="empty-block">离线模式：本地端口探测已跳过。</div>';
    summary.textContent = '未发送任何请求。';
    stateNode.textContent = 'OFFLINE';
    stateNode.className = 'scan-state tone-off';
    if (rescan) rescan.disabled = true;
    return;
  }

  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    if (rescan) rescan.disabled = true;
    stateNode.textContent = 'SCANNING';
    stateNode.className = 'scan-state tone-accent';
    summary.textContent = '向 127.0.0.1 的常见 HTTP 端口发送低速率探测…';
    let done = 0;
    let open = 0;
    const results = [];
    const concurrency = 7;
    let cursor = 0;

    const worker = async () => {
      while (cursor < PORTS.length) {
        const index = cursor;
        cursor += 1;
        const target = PORTS[index];
        const outcome = await probePort(target.port);
        const result = { ...target, ...outcome };
        results.push(result);
        if (outcome.state === 'open') open += 1;
        done += 1;
        table.innerHTML = tableHTML(results);
        summary.innerHTML = `已探测 <b>${done}</b> / ${PORTS.length} · 发现 <b>${open}</b> 个 HTTP 服务`;
        if (bar) bar.style.width = `${(done / PORTS.length) * 100}%`;
      }
    };

    await Promise.all(Array.from({ length: concurrency }, () => worker()));
    const openPorts = results.filter((r) => r.state === 'open');
    stateNode.textContent = open ? `${open} OPEN` : 'CLEAR';
    stateNode.className = `scan-state tone-${open ? 'warn' : 'good'}`;
    summary.innerHTML = open
      ? `扫描完成：发现 <b>${open}</b> 个本机 HTTP 服务。仅代表 HTTP 响应，未做漏洞利用。`
      : '扫描完成：未发现列表内的本机 HTTP 服务。浏览器限制、服务绑定和防火墙都会影响结果。';
    recordAudit({
      kind: 'local',
      service: '本机端口探测',
      endpoint: '127.0.0.1 × ' + PORTS.length,
      purpose: '发现本机常见的开发 / 管理 HTTP 服务',
      sent: '仅本机回环请求；不经过外部网络',
      status: 'done',
      ok: true,
      count: PORTS.length,
      ms: undefined,
    });
    window.dispatchEvent(new CustomEvent('eoc:local', {
      detail: { open, ports: openPorts.map((item) => item.port) },
    }));
    if (rescan) rescan.disabled = false;
    running = false;
  };

  rescan?.addEventListener('click', run);
  setTimeout(run, 450);
}

async function probeGateway(host, scheme) {
  const started = performance.now();
  try {
    await fetchTimeout(`${scheme}://${host}/?eoc_gateway=${Date.now()}`, 1300, {
      mode: 'no-cors',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      cache: 'no-store',
    });
    return { state: 'open', ms: performance.now() - started };
  } catch (error) {
    const ms = performance.now() - started;
    if (error?.name === 'AbortError') return { state: 'timeout', ms };
    if (ms < 280) return { state: 'closed', ms };
    return { state: 'blocked', ms };
  }
}

function gatewayCell(result) {
  const map = {
    open: ['响应', 'good'],
    blocked: ['证书/拦截', 'warn'],
    timeout: ['无响应', 'neutral'],
    closed: ['未开放', 'off'],
  };
  const [label, tone] = map[result?.state] || ['—', 'off'];
  return `${statusDot(tone)}${label}<span class="gateway-ms">${esc(fmtMs(result?.ms))}</span>`;
}

async function runGatewayScan(root, state) {
  if (state.offline) return;
  const out = root.querySelector('[data-role="gateway-out"]');
  const stateNode = root.querySelector('[data-role="gateway-state"]');
  const button = root.querySelector('[data-action="gateway-scan"]');
  if (!out) return;
  if (out.dataset.running === '1') return;
  root.dataset.gatewayAutoStarted = '1';
  out.dataset.running = '1';
  if (stateNode) { stateNode.textContent = 'SCANNING'; stateNode.className = 'scan-state tone-accent'; }
  if (button) button.disabled = true;

  const candidates = [...new Set(GATEWAYS)];
  out.innerHTML = `<div class="loading-block"><div class="loading-bars"><i></i><i></i><i></i></div><span>正在探测 ${candidates.length} 个常见网关…</span></div>`;

  const queue = [...candidates];
  const rows = [];
  const worker = async () => {
    while (queue.length) {
      const host = queue.shift();
      const [http, https] = await Promise.all([
        probeGateway(host, 'http'),
        probeGateway(host, 'https'),
      ]);
      const responded = http.state === 'open' || https.state === 'open';
      rows.push({ host, http, https, responded });
      out.innerHTML = `<div class="table-wrap"><table class="data-table gateway-table">
        <thead><tr><th>网关地址</th><th>HTTP :80</th><th>HTTPS :443</th><th>结论</th></tr></thead>
        <tbody>${[...rows].sort((a, b) => Number(b.responded) - Number(a.responded)).map((row) => `
          <tr>
            <td class="mono">${esc(row.host)}</td>
            <td>${gatewayCell(row.http)}</td>
            <td>${gatewayCell(row.https)}</td>
            <td>${row.responded ? statusDot('good') + '发现 Web 服务' : statusDot('off') + '未确认'}</td>
          </tr>`).join('')}</tbody>
      </table></div>`;
    }
  };
  await Promise.all(Array.from({ length: 4 }, () => worker()));
  const found = rows.filter((row) => row.responded).length;
  const uncertain = rows.filter((row) => !row.responded && (row.http.state === 'blocked' || row.https.state === 'blocked')).length;
  if (stateNode) {
    stateNode.textContent = found ? `${found} FOUND` : 'NO RESPONSE';
    stateNode.className = `scan-state tone-${found ? 'warn' : 'neutral'}`;
  }
  out.innerHTML = `<div class="gateway-summary">${found} 个网关返回了 HTTP(S) 响应${uncertain ? `；${uncertain} 个被证书/PNA/权限拦截` : ''}。</div>` + out.innerHTML + `<p class="fineprint">仅代表单个 Web 端口有响应。路由器可能只开 HTTPS、需要认证，或浏览器 Private Network Access 直接拦截。</p>`;
  recordAudit({
    kind: 'local',
    service: '自动网关探测',
    endpoint: candidates.join(', '),
    purpose: '发现常见私有网关的单个 Web 端口',
    sent: '每个地址最多 2 个 HTTP(S) 请求；仅本地网络',
    status: 'done',
    ok: true,
    count: candidates.length * 2,
  });
  window.dispatchEvent(new CustomEvent('eoc:lan-auto', {
    detail: {
      found,
      total: candidates.length,
      uncertain,
      results: rows.map((row) => ({ host: row.host, http: row.http.state, https: row.https.state, responded: row.responded })),
    },
  }));
  if (button) button.disabled = false;
  out.dataset.running = '0';
}

function renderLanResult(html) {
  const out = document.querySelector('[data-role="lan-out"]');
  if (out) out.innerHTML = html;
}

function wireLan(root, offline) {
  const form = root.querySelector('[data-role="lan-form"]');
  if (!form) return;
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (offline) {
      renderLanResult('<div class="adv-result bad">离线模式已禁用网络探测。</div>');
      return;
    }
    const data = new FormData(form);
    const scheme = String(data.get('scheme') || 'http');
    const host = String(data.get('host') || '').trim().replace(/^\[|\]$/g, '');
    const port = Number(data.get('port'));
    const hostShapeOk = /^[a-z0-9.-]+$/i.test(host);
    if (!hostShapeOk || !(host === 'localhost' || host.endsWith('.local') || isPrivateIPv4(host))) {
      renderLanResult('<div class="adv-result bad">仅允许 localhost、.local 或私有 IPv4 地址（10/8、172.16/12、192.168/16）。</div>');
      return;
    }
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      renderLanResult('<div class="adv-result bad">端口必须在 1–65535 之间。</div>');
      return;
    }
    const button = form.querySelector('button[type="submit"]');
    const previous = button.textContent;
    button.disabled = true;
    button.textContent = '探测中…';
    renderLanResult(`<div class="adv-result">向 ${esc(scheme)}://${esc(host)}:${port} 发送一个请求…</div>`);
    const started = performance.now();
    try {
      await fetchTimeout(`${scheme}://${host}:${port}/?eoc_lan=${Date.now()}`, 2500, {
        mode: 'no-cors',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        cache: 'no-store',
      });
      const ms = performance.now() - started;
      renderLanResult(`<div class="adv-result good"><div class="adv-title">收到 HTTP 响应</div>目标 <span class="mono">${esc(host)}:${port}</span> 可能存在 HTTP 服务。<span class="fineprint">耗时 ${fmtMs(ms)}；无法读取响应内容（CORS / no-cors）。</span></div>`);
      recordAudit({
        kind: 'local', service: '局域网单目标探测', endpoint: `${scheme}://${host}:${port}`,
        purpose: '检查用户指定私有地址的单个 Web 端口', sent: '一个 HTTP 请求；仅在本地网络', status: 'done', ok: true, ms,
      });
    } catch (error) {
      const ms = performance.now() - started;
      const timeout = error?.name === 'AbortError';
      renderLanResult(`<div class="adv-result ${timeout ? '' : 'bad'}">
        <div class="adv-title">${timeout ? '未收到响应' : '请求失败或被浏览器拦截'}</div>
        目标 <span class="mono">${esc(host)}:${port}</span>。
        <span class="fineprint">耗时 ${fmtMs(ms)}。原因可能是端口关闭、主机不存在、Private Network Access 限制、TLS 证书错误或客户端隔离。</span>
      </div>`);
      recordAudit({
        kind: 'local', service: '局域网单目标探测', endpoint: `${scheme}://${host}:${port}`,
        purpose: '检查用户指定私有地址的单个 Web 端口', sent: '一个 HTTP 请求；仅在本地网络', status: error?.name || 'error', ok: false, ms,
      });
    } finally {
      button.disabled = false;
      button.textContent = previous;
    }
  });
}

export async function collectLocal(state) {
  const offline = Boolean(state.offline);
  const html = [
    card('本机 HTTP 服务', `
      <div class="scan-head">
        <div>
          <span class="eyebrow">LOOPBACK SWEEP / 127.0.0.1</span>
          <h3>本机常见 Web 端口</h3>
        </div>
        <div class="scan-tools">
          <span class="scan-state tone-${offline ? 'off' : 'accent'}" data-role="scan-state">${offline ? 'OFFLINE' : 'ARMED'}</span>
          <button type="button" class="mini-btn" data-action="rescan" ${offline ? 'disabled' : ''}>重新扫描</button>
        </div>
      </div>
      <div class="scan-progress"><i data-role="scan-bar"></i></div>
      <div class="scan-summary" data-role="scan-summary">${offline ? '离线模式：未发送任何本地探测。' : '准备探测…'}</div>
      <div data-role="scan-table"><div class="loading-block"><div class="loading-bars"><i></i><i></i><i></i></div><span>等待扫描</span></div></div>
      <p class="fineprint">仅向 127.0.0.1 的 ${PORTS.length} 个常见 HTTP 端口发送低速率请求。不扫描局域网段，不做漏洞利用，不读取服务内容。DevTools Console 中的 <code>ERR_CONNECTION_REFUSED</code> 是端口未开放时的预期结果。</p>
    `, { span: 8, eyebrow: 'LOCAL SURFACE', sub: `${PORTS.length} ports` }),
    card('能发现什么', `
      <p class="bodycopy">本机可能同时运行开发服务器、调试端口、数据库管理界面、AI 推理服务或容器 API。浏览器可以从本机页面发起“无 CORS 读取”的探测，只根据成功/失败与耗时判断是否存在 HTTP 响应。</p>
      <div class="inline-note">${badge('HTTP 响应 ≠ 可被利用', 'accent')}</div>
      <p class="fineprint">Chrome 的 Private Network Access、端口黑名单、服务绑定 127.0.0.1 与防火墙都会影响结果。非 HTTP 端口、TLS 端口和绑定在其它接口的服务可能完全探测不到。</p>
    `, { span: 4, eyebrow: 'INTERPRETATION', className: 'tinted' }),
    card('局域网探测', `
      <div class="gateway-block">
        <div class="gateway-head">
          <div><span class="eyebrow">AUTO / GATEWAY PROBE</span><h4>常见私有网关</h4></div>
          <div class="scan-tools">
            <span class="scan-state tone-${offline ? 'off' : state.auto?.lan ? 'accent' : 'neutral'}" data-role="gateway-state">${offline ? 'OFFLINE' : state.auto?.lan ? 'QUEUED' : 'MANUAL'}</span>
            <button type="button" class="mini-btn" data-action="gateway-scan" ${offline ? 'disabled' : ''}>重跑</button>
          </div>
        </div>
        <div data-role="gateway-out"><div class="adv-result muted">${offline ? '离线模式已跳过网关探测。' : state.auto?.lan ? '自动探测将在本机端口扫描后开始；也可点击“重跑”。' : '自动探测已关闭；点击“重跑”可手动执行单次网关探测。'}</div></div>
      </div>
      <div class="divider"></div>
      <div class="sub-label">单目标手动探测</div>
      <form class="lan-form" data-role="lan-form" autocomplete="off">
        <label>协议
          <select name="scheme"><option value="http">HTTP</option><option value="https">HTTPS</option></select>
        </label>
        <label class="grow">目标地址
          <input name="host" value="192.168.1.1" spellcheck="false" placeholder="192.168.1.1">
        </label>
        <label>端口
          <input name="port" type="number" min="1" max="65535" value="80" inputmode="numeric">
        </label>
        <button class="btn small" type="submit" ${offline ? 'disabled' : ''}>发送单次探测</button>
      </form>
      <div data-role="lan-out"><div class="adv-result muted">支持 localhost、.local 与私有 IPv4；只探测一个目标。</div></div>
      <div class="inline-note row-gap">
        ${['192.168.0.1', '192.168.1.1', '10.0.0.1'].map((ip) => `<button type="button" class="mini-btn" data-fill-host="${ip}">${ip}</button>`).join('')}
      </div>
      <p class="fineprint">浏览器无法枚举同网段设备，也无法做 ARP 扫描。此功能只验证一个你已获授权的地址；请勿在非自有网络上使用。</p>
    `, { span: 7, eyebrow: 'LAN / GATEWAY + ONE TARGET' }),
    card('为什么不能列出局域网设备', `
      <p class="bodycopy">同源策略、Private Network Access、mDNS 随机化和客户端隔离共同阻止网页枚举邻居。WebRTC 只能给出本机或公网候选，不能给出路由器的 ARP 表。</p>
      ${chips([
        { label: '无 ARP 访问', tone: 'off' },
        { label: '无原始套接字', tone: 'off' },
        { label: '无 UDP 扫描', tone: 'off' },
        { label: 'mDNS 随机化', tone: 'on' },
        { label: 'PNA 限制', tone: 'on' },
        { label: '单目标探测', tone: 'accent' },
      ])}
      <p class="fineprint">因此“发现同局域网设备”只能做到非常有限的单点验证；任何声称网页能完整列出邻居设备的演示，通常依赖外部服务或浏览器漏洞。</p>
    `, { span: 5, eyebrow: 'LIMITS' }),
    `<div class="span-12" data-role="local-raw">${rawBlock('本地探测清单', { ports: PORTS, gateways: GATEWAYS, offline })}</div>`,
  ].join('');

  return {
    html,
    status: offline ? 'OFFLINE' : 'SCANNING',
    facts: {
      scannedPorts: PORTS.length,
      gateways: GATEWAYS.length,
      openPorts: [],
      offline,
    },
    raw: { ports: PORTS, gateways: GATEWAYS, offline },
    after(root) {
      root.querySelectorAll('[data-fill-host]').forEach((button) => {
        button.addEventListener('click', () => {
          const input = root.querySelector('input[name="host"]');
          if (input) input.value = button.getAttribute('data-fill-host') || '';
        });
      });
      wireLan(root, offline);
      startScan(root, offline);
      const gatewayButton = root.querySelector('[data-action="gateway-scan"]');
      gatewayButton?.addEventListener('click', () => runGatewayScan(root, state));
      state.actions.gatewayScan = () => runGatewayScan(root, state);
      state.actions.setGatewayAuto = (enabled) => {
        const output = root.querySelector('[data-role="gateway-out"]');
        if (output?.dataset.running === '1') return;
        const node = root.querySelector('[data-role="gateway-state"]');
        if (node) {
          node.textContent = enabled ? 'QUEUED' : 'MANUAL';
          node.className = `scan-state tone-${enabled ? 'accent' : 'neutral'}`;
        }
        if (output && !output.querySelector('table')) {
          output.innerHTML = `<div class="adv-result muted">${enabled ? '自动探测将开始；也可点击“重跑”。' : '自动探测已关闭；点击“重跑”可手动执行单次网关探测。'}</div>`;
        }
      };
      state.actions.localRescan = () => root.querySelector('[data-action="rescan"]')?.click();
      if (!offline && state.auto?.lan) {
        setTimeout(() => {
          if (state.auto.lan && root.dataset.gatewayAutoStarted !== '1') {
            root.dataset.gatewayAutoStarted = '1';
            runGatewayScan(root, state);
          }
        }, 1200);
      }
    },
  };
}
