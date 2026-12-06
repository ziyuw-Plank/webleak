/* EOC — orchestration. All collection and rendering happen in this tab. */

import {
  esc, shortHash, formatDateTime, sleep,
} from './util.js';
import {
  initClock, initNav, initDelegates, observeReveals, downloadJSON,
  toast, card, kv, badge,
} from './ui.js';
import {
  subscribeAudit, getAudit, externalRequestCount,
} from './audit.js';
import { collectBrowser } from './collect/browser.js';
import { collectDisplay } from './collect/display.js';
import { collectHardware } from './collect/hardware.js';
import { collectGraphics } from './collect/graphics.js';
import { collectFonts } from './collect/fonts.js';
import { collectAudio } from './collect/audio.js';
import { collectStorage } from './collect/storage.js';
import { collectPermissions } from './collect/permissions.js';
import { collectSystem } from './collect/system.js';
import { collectNetwork, renderAudit } from './collect/network.js';
import { collectLocal } from './collect/local.js';
import { collectCve } from './cve.js';
import { buildVerdict, updateCveSummaryDOM } from './verdict.js';

const MODULES = [
  ['browser', '浏览器身份'],
  ['display', '屏幕与区域'],
  ['hardware', '硬件与输入'],
  ['graphics', '图形指纹'],
  ['fonts', '字体指纹'],
  ['audio', '音频与语音'],
  ['network', '网络身份'],
  ['local', '本地服务'],
  ['storage', '存储痕迹'],
  ['permissions', '权限与 API'],
  ['system', '系统与软件'],
  ['cve', '已知漏洞'],
  ['verdict', '识别度评估'],
];
const CORE = new Set(['browser', 'display', 'hardware', 'graphics', 'fonts', 'audio', 'storage', 'permissions']);

const params = new URLSearchParams(location.search);
const state = {
  offline: params.has('offline'),
  noboot: params.has('noboot'),
  facts: {},
  raw: {},
  errors: [],
  modulesDone: new Set(),
  cveSummary: null,
  cveStarted: false,
  startedAt: Date.now(),
  auto: { cve: true, lan: true, fonts: true },
  actions: {},
};

const boot = {
  started: performance.now(),
  hidden: false,
  elapsed: 0,
};

function init() {
  document.body.classList.add('is-booting');
  initClock();
  initNav();
  initDelegates();
  initChrome();
  initScanPolicy();

  const mode = document.getElementById('session-mode');
  if (mode) mode.textContent = state.offline ? 'OFFLINE MODE' : 'LOCAL SESSION';
  if (state.offline) {
    document.documentElement.style.setProperty('--accent', '#b9ff66');
  }

  subscribeAudit((entries) => {
    const count = externalRequestCount();
    const header = document.getElementById('net-count');
    if (header) header.textContent = String(count);
    const stat = document.getElementById('stat-requests');
    if (stat) stat.textContent = String(count);
    const auditContainer = document.querySelector('[data-role="audit-body"]');
    if (auditContainer) auditContainer.innerHTML = renderAudit(entries);
  });

  window.addEventListener('eoc:cve-start', () => {
    state.cveStarted = true;
    updateAutoStatus('CVE 自动查询中… NVD 可能限流', true);
  });

  window.addEventListener('eoc:cve', (event) => {
    state.cveSummary = event.detail;
    updateCveSummaryDOM(event.detail);
    setModuleStatus('cve', 'CHECKED', 'good');
    updateAutoStatus(`CVE 完成：${event.detail.total || 0} 条匹配`, true);
  });

  window.addEventListener('eoc:cve-error', (event) => {
    updateAutoStatus(`CVE 查询失败：${event.detail?.message || '未知错误'}`, true);
  });

  window.addEventListener('eoc:local', (event) => {
    const open = event.detail?.open || 0;
    state.localScan = event.detail;
    setModuleStatus('local', open ? `${open} OPEN` : 'CLEAR', open ? 'warn' : 'good');
    updateAutoStatus(`本机端口扫描完成：${open} 个响应`, true);
  });

  window.addEventListener('eoc:lan-auto', (event) => {
    const found = event.detail?.found || 0;
    const total = event.detail?.total || 0;
    state.lanAuto = event.detail;
    updateAutoStatus(`网关探测完成：${found}/${total} 个网关响应`, true);
  });

  window.addEventListener('eoc:font-armed', () => {
    updateAutoStatus('字体自动读取已待命：首次点击正文时请求权限', true);
  });

  window.addEventListener('eoc:font-start', () => {
    updateAutoStatus('正在请求本地字体权限…', true);
  });

  window.addEventListener('eoc:font-error', (event) => {
    updateAutoStatus(`本地字体读取失败：${event.detail?.message || '权限被拒绝'}`, true);
  });

  window.addEventListener('eoc:local-fonts', (event) => {
    state.localFonts = event.detail;
    if (state.facts.system) state.facts.system.localFonts = event.detail;
    updateAutoStatus(`本地字体已读取：${event.detail?.families || 0} 个字体族`, true);
  });

  if (state.offline) {
    toast('离线模式：跳过外部 IP、STUN 与本地端口探测');
  }

  if (state.noboot) {
    hideBoot(true);
  } else {
    bootTimer();
  }

  runAll().catch((error) => {
    console.error('EOC boot failed', error);
    addError('boot', error);
    hideBoot(true);
  });
}

function initChrome() {
  document.getElementById('boot-skip')?.addEventListener('click', () => hideBoot(true));
  document.getElementById('export-btn')?.addEventListener('click', exportReport);
  document.getElementById('export-btn-2')?.addEventListener('click', exportReport);
  document.getElementById('copy-fp')?.addEventListener('click', async () => {
    const hash = state.facts.verdict?.deviceHash;
    if (!hash) { toast('指纹仍在计算'); return; }
    try {
      await navigator.clipboard.writeText(hash);
      toast('设备指纹哈希已复制');
    } catch {
      toast('复制失败');
    }
  });
  document.getElementById('offline-link')?.addEventListener('click', (event) => {
    event.preventDefault();
    const next = new URL(location.href);
    next.searchParams.set('offline', '1');
    location.href = next.toString();
  });
}

function initScanPolicy() {
  const boxes = {
    cve: document.getElementById('auto-cve'),
    lan: document.getElementById('auto-lan'),
    fonts: document.getElementById('auto-fonts'),
  };

  for (const [key, box] of Object.entries(boxes)) {
    if (!box) continue;
    state.auto[key] = box.checked;
    box.addEventListener('change', () => {
      state.auto[key] = box.checked;
      if (key === 'cve' && box.checked && state.actions.checkCve && !state.cveStarted) {
        state.actions.checkCve();
      }
      if (key === 'lan') {
        state.actions.setGatewayAuto?.(box.checked);
        if (box.checked) state.actions.gatewayScan?.();
      }
      if (key === 'fonts') {
        if (box.checked) state.actions.armAutoFonts?.();
        else state.actions.disarmAutoFonts?.();
      }
      updateAutoStatus();
    });
  }

  document.getElementById('run-all-scans')?.addEventListener('click', runAllScans);
  updateAutoStatus();
}

function updateAutoStatus(text, live = false) {
  const node = document.getElementById('auto-status');
  if (!node) return;
  if (state.offline) {
    node.textContent = '离线模式：自动网络探测已暂停';
    node.classList.remove('is-live');
    return;
  }
  if (text) {
    const waitingFonts = state.auto.fonts && state.actions.queryLocalFonts && !state.localFonts && !text.includes('字体');
    node.textContent = `${text}${waitingFonts ? ' · 字体等待首次点击' : ''}`;
  } else {
    const enabled = [
      state.auto.cve ? 'CVE' : '',
      state.auto.lan ? '网关' : '',
      state.auto.fonts ? '字体' : '',
    ].filter(Boolean);
    node.textContent = enabled.length
      ? `自动开启：${enabled.join(' / ')} · 本地端口扫描始终自动执行`
      : '自动探测已全部关闭；仍可手动触发';
  }
  node.classList.toggle('is-live', Boolean(live));
}

function runAllScans() {
  if (state.offline) {
    toast('离线模式已禁用自动网络探测');
    return;
  }
  const triggered = [];
  if (state.actions.checkCve) { state.actions.checkCve(); triggered.push('CVE'); }
  if (state.actions.localRescan) { state.actions.localRescan(); triggered.push('本机端口'); }
  if (state.actions.gatewayScan) { state.actions.gatewayScan(); triggered.push('网关'); }
  if (state.actions.queryLocalFonts) { state.actions.queryLocalFonts(); triggered.push('字体'); }
  if (!triggered.length) {
    toast('扫描模块尚未就绪');
    return;
  }
  updateAutoStatus(`已手动触发：${triggered.join(' / ')}`, true);
}

function bootTimer() {
  const timer = setInterval(() => {
    boot.elapsed = performance.now() - boot.started;
    const bootCount = document.getElementById('boot-count');
    if (bootCount) bootCount.textContent = `${state.modulesDone.size} / ${MODULES.length} 模块`;
    const elapsedNode = document.getElementById('boot-elapsed');
    if (elapsedNode) elapsedNode.textContent = `${(boot.elapsed / 1000).toFixed(2)}s`;
    const coreDone = [...CORE].every((id) => state.modulesDone.has(id));
    if ((coreDone && boot.elapsed > 2200) || boot.elapsed > 6200) {
      hideBoot();
      clearInterval(timer);
    }
  }, 120);
}

function hideBoot(immediate = false) {
  if (boot.hidden) return;
  const elapsed = performance.now() - boot.started;
  if (!immediate && elapsed < 1500) {
    if (boot.hideTimer) return;
    boot.hideTimer = setTimeout(() => hideBoot(), 1500 - elapsed);
    return;
  }
  boot.hidden = true;
  const node = document.getElementById('boot');
  document.body.classList.remove('is-booting');
  if (!node) return;
  node.classList.add('is-done');
  setTimeout(() => node.remove(), immediate ? 0 : 850);
}

function bootLog(message, tone = 'ok') {
  const log = document.getElementById('boot-log');
  if (!log) return;
  const row = document.createElement('div');
  row.className = `boot-line tone-${tone}`;
  row.innerHTML = `<span>${esc(message)}</span>`;
  log.appendChild(row);
  while (log.children.length > 7) log.removeChild(log.firstChild);
}

function setModuleStatus(id, text, tone = 'accent') {
  const section = document.getElementById(id);
  const node = section?.querySelector('[data-status]');
  if (!node) return;
  node.textContent = text;
  node.className = `module-status tone-${tone}`;
}

function markDone(id) {
  state.modulesDone.add(id);
  const stat = document.getElementById('stat-signals');
  if (stat) stat.textContent = `${state.modulesDone.size}/${MODULES.length}`;
  if (boot.hidden) return;
  const bootCount = document.getElementById('boot-count');
  if (bootCount) bootCount.textContent = `${state.modulesDone.size} / ${MODULES.length} 模块`;
  const bar = document.getElementById('boot-bar');
  if (bar) bar.style.width = `${(state.modulesDone.size / MODULES.length) * 100}%`;
}

async function runModule(id, fn) {
  const started = performance.now();
  setModuleStatus(id, 'COLLECTING', 'accent');
  try {
    const result = await fn(state);
    state.facts[id] = result.facts || {};
    state.raw[id] = result.raw || {};
    mount(id, result);
    markDone(id);
    bootLog(`${id.toUpperCase().padEnd(12, '.')} OK  ${Math.round(performance.now() - started)}ms`);
    return result;
  } catch (error) {
    console.error(`[EOC] module ${id} failed`, error);
    addError(id, error);
    mountError(id, error);
    markDone(id);
    bootLog(`${id.toUpperCase()} FAILED`, 'bad');
    return null;
  }
}

function mount(id, result) {
  const section = document.getElementById(id);
  const body = section?.querySelector('[data-body]');
  if (!section || !body) return;
  body.innerHTML = result.html || '';
  const status = result.status || 'COMPLETE';
  const tone = /FAIL|UNAVAILABLE|OFFLINE/.test(status)
    ? 'warn'
    : /SCANNING|READY|ARMED|PROVISIONAL/.test(status) ? 'accent' : 'good';
  setModuleStatus(id, status, tone);
  section.classList.add('is-ready');
  body.querySelectorAll('.data-card').forEach((node, index) => {
    node.classList.add('reveal');
    node.style.setProperty('--delay', `${Math.min(index * 45, 300)}ms`);
  });
  observeReveals(body);
  try {
    result.after?.(body);
  } catch (error) {
    console.error(`[EOC] after() failed for ${id}`, error);
  }
}

function mountError(id, error) {
  const section = document.getElementById(id);
  const body = section?.querySelector('[data-body]');
  if (!body) return;
  body.innerHTML = card('采集失败', `
    <p class="bodycopy">这个模块在浏览器里抛出了异常。其余模块不受影响。</p>
    <pre class="error-pre">${esc(error?.stack || error?.message || String(error))}</pre>
  `, { span: 12, eyebrow: 'ERROR', className: 'error-card' });
  section.classList.add('is-ready');
}

function addError(id, error) {
  state.errors.push({ id, message: String(error?.message || error), stack: String(error?.stack || '') });
}

async function runAll() {
  bootLog('POLICY / fingerprint uploads: 0');
  bootLog('TARGET / this browser surface');

  const browser = await runModule('browser', collectBrowser);
  if (!browser) {
    // The CVE module depends on browser facts; still continue.
    state.facts.browser = { cveSupported: false, name: '未知', version: '未知' };
  }

  const coreJobs = [
    runModule('display', collectDisplay),
    runModule('hardware', collectHardware),
    runModule('graphics', collectGraphics),
    runModule('fonts', collectFonts),
    runModule('audio', collectAudio),
    runModule('storage', collectStorage),
    runModule('permissions', collectPermissions),
  ];
  const extraJobs = [
    runModule('network', collectNetwork),
    runModule('local', collectLocal),
    runModule('cve', collectCve),
  ];

  await Promise.allSettled(coreJobs);
  await runModule('system', collectSystem);
  if (!boot.hidden) bootLog('MERGE / provisional verdict');
  await runModule('verdict', buildVerdict);
  updateHero();

  await Promise.allSettled(extraJobs);

  if (!boot.hidden) {
    bootLog('MERGE / building local verdict');
  }
  await runModule('verdict', buildVerdict);
  updateHero();

  const network = state.facts.network;
  if (network?.clockSkew !== undefined && network?.clockSkew !== null) {
    const node = document.getElementById('clock-skew');
    if (node) node.textContent = `${network.clockSkew >= 0 ? '+' : ''}${Math.round(network.clockSkew)} ms`;
  }
  const ipNode = document.getElementById('stat-ip');
  if (ipNode && network?.publicIp) ipNode.textContent = network.publicIp;
  bootLog('COMPLETE / report ready');
  hideBoot();
}

function updateHero() {
  const verdict = state.facts.verdict;
  if (!verdict) return;
  const hash = verdict.deviceHash;
  const hashNode = document.getElementById('fp-hash');
  if (hashNode) {
    hashNode.textContent = shortHash(hash, 20, 12);
    hashNode.setAttribute('title', hash);
  }
  const scoreNode = document.getElementById('score-val');
  if (scoreNode) scoreNode.textContent = String(verdict.score);
  const label = document.getElementById('score-label');
  if (label) {
    label.textContent = verdict.tier;
    label.className = `tone-${verdict.tierTone}`;
  }
  const note = document.getElementById('score-note');
  if (note) note.textContent = verdict.hero.note || '稳定信号已合并';
  const bar = document.getElementById('score-bar');
  if (bar) bar.style.width = `${verdict.score}%`;
  const scoreCard = document.getElementById('hero-score');
  if (scoreCard) scoreCard.dataset.score = String(verdict.score);
  const network = state.facts.network;
  const ipNode = document.getElementById('stat-ip');
  if (ipNode && network?.publicIp) ipNode.textContent = network.publicIp;
}

function exportReport() {
  const report = {
    title: 'EOC — Exposure Observatory Console',
    generatedAt: new Date().toISOString(),
    localTime: formatDateTime(),
    origin: location.origin,
    offlineMode: state.offline,
    note: 'All data was collected and rendered locally. External request endpoints are listed in audit.',
    cveSummary: state.cveSummary,
    localFonts: state.localFonts || null,
    localScan: state.localScan || null,
    lanAuto: state.lanAuto || null,
    facts: state.facts,
    raw: state.raw,
    audit: getAudit(),
    errors: state.errors,
  };
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  downloadJSON(`eoc-report-${stamp}.json`, report);
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init, { once: true });
} else {
  init();
}
