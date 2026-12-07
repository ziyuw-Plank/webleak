/* EOC — tiny rendering toolkit. All values are escaped unless explicitly marked as HTML. */

import {
  esc, val, shortHash, truncate, prettyJSON, formatClock, formatDateTime, fmtMs,
} from './util.js';

export function kv(rows) {
  const html = rows.filter(Boolean).map((row) => {
    const tone = row.tone ? ` tone-${row.tone}` : '';
    const value = row.html !== undefined ? row.html : esc(val(row.v));
    return `
      <div class="kv-row${row.wide ? ' is-wide' : ''}">
        <dt>${esc(row.k)}</dt>
        <dd class="${row.mono ? 'mono ' : ''}${tone}">
          <span class="kv-value">${value}</span>
          ${row.sub ? `<small>${esc(row.sub)}</small>` : ''}
        </dd>
      </div>`;
  }).join('');
  return `<dl class="kv">${html}</dl>`;
}

export function card(title, body, options = {}) {
  const {
    sub = '', span = 6, className = '', action = '', eyebrow = '',
  } = options;
  return `
    <article class="data-card span-${span}${className ? ` ${className}` : ''}">
      <header class="card-head">
        <div>
          ${eyebrow ? `<span class="eyebrow">${esc(eyebrow)}</span>` : ''}
          <h3>${esc(title)}</h3>
        </div>
        ${sub ? `<span class="card-sub">${esc(sub)}</span>` : ''}
        ${action ? `<div class="card-action">${action}</div>` : ''}
      </header>
      ${body || ''}
    </article>`;
}

export function badge(label, tone = 'neutral') {
  return `<span class="badge tone-${esc(tone)}">${esc(label)}</span>`;
}

export function chips(items, options = {}) {
  const { limit = 40, className = '', empty = '—' } = options;
  const normalized = (items || [])
    .filter((item) => item !== undefined && item !== null && item !== '')
    .map((item) => (typeof item === 'object' ? item : { label: String(item) }));

  if (!normalized.length) return `<span class="muted">${esc(empty)}</span>`;

  const render = (list) => list.map((item) => {
    const tone = item.tone ? ` tone-${item.tone}` : '';
    const title = item.title ? ` title="${esc(item.title)}"` : '';
    return `<span class="chip${tone}"${title}>${item.html ?? esc(item.label)}</span>`;
  }).join('');

  const visible = normalized.slice(0, limit);
  const rest = normalized.slice(limit);
  return `
    <div class="chips ${className}">
      ${render(visible)}
      ${rest.length ? `
        <details class="chip-more">
          <summary>+${rest.length} 项</summary>
          <div class="chips">${render(rest)}</div>
        </details>` : ''}
    </div>`;
}

export function rawBlock(label, value) {
  let content;
  try {
    content = typeof value === 'string' ? value : prettyJSON(value);
  } catch {
    content = String(value);
  }
  if (content.length > 18000) content = `${content.slice(0, 18000)}\n… (${content.length.toLocaleString()} chars)`;
  return `
    <details class="raw-block">
      <summary>${esc(label)}</summary>
      <pre>${esc(content)}</pre>
    </details>`;
}

export function meter(percent, tone = 'cyan') {
  const value = Math.max(0, Math.min(100, Number(percent) || 0));
  return `<div class="meter tone-${esc(tone)}"><i style="width:${value.toFixed(2)}%"></i></div>`;
}

export function statusDot(tone = 'neutral') {
  return `<span class="dot tone-${esc(tone)}" aria-hidden="true"></span>`;
}

export function loadingBlock(text = '正在采集…') {
  return `
    <div class="loading-block">
      <div class="loading-bars"><i></i><i></i><i></i></div>
      <span>${esc(text)}</span>
    </div>`;
}

export function emptyBlock(text) {
  return `<div class="empty-block">${esc(text)}</div>`;
}

export function code(value, className = '') {
  return `<code class="${className}">${esc(value)}</code>`;
}

export function hashCode(hash, head = 16, tail = 10) {
  if (!hash) return '<span class="muted">计算中…</span>';
  return `<code class="hash" title="${esc(hash)}">${esc(shortHash(hash, head, tail))}</code>`;
}

export function copyButton(text, label = '复制') {
  return `<button type="button" class="mini-btn" data-copy-text="${esc(text)}">${esc(label)}</button>`;
}

export function sectionTitle(kicker, title, body = '') {
  return `
    <div class="subhead">
      <span class="eyebrow">${esc(kicker)}</span>
      <h4>${esc(title)}</h4>
      ${body ? `<p>${esc(body)}</p>` : ''}
    </div>`;
}

export function toast(message) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = message;
  el.classList.add('is-visible');
  clearTimeout(toast._timer);
  toast._timer = setTimeout(() => el.classList.remove('is-visible'), 2400);
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast('已复制到剪贴板');
    return true;
  } catch {
    try {
      const area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand('copy');
      area.remove();
      toast(ok ? '已复制到剪贴板' : '复制失败');
      return ok;
    } catch {
      toast('复制失败');
      return false;
    }
  }
}

export function downloadJSON(filename, data) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  toast('报告已保存到本机');
}

export function initDelegates() {
  document.addEventListener('click', (event) => {
    const button = event.target.closest('[data-copy-text]');
    if (button) {
      copyText(button.getAttribute('data-copy-text') || '');
      return;
    }
    const copyTarget = event.target.closest('[data-copy-target]');
    if (copyTarget) {
      const target = document.querySelector(copyTarget.getAttribute('data-copy-target'));
      if (target) copyText(target.textContent.trim());
    }
  });
}

export function initClock() {
  const clock = document.getElementById('clock');
  const date = document.getElementById('clock-date');
  const tick = () => {
    const now = new Date();
    if (clock) clock.textContent = formatClock(now.getTime());
    if (date) date.textContent = formatDateTime(now.getTime()).slice(0, 10);
  };
  tick();
  setInterval(tick, 1000);
}

export function initNav() {
  const links = [...document.querySelectorAll('.topnav a[href^="#"]')];
  if (!links.length) return;
  const sections = links
    .map((link) => document.querySelector(link.getAttribute('href')))
    .filter(Boolean);

  const setActive = (id) => {
    links.forEach((link) => {
      link.classList.toggle('is-active', link.getAttribute('href') === `#${id}`);
    });
  };

  if ('IntersectionObserver' in window) {
    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) setActive(entry.target.id);
      });
    }, { rootMargin: '-35% 0px -55% 0px', threshold: 0 });
    sections.forEach((section) => observer.observe(section));
  }

  document.getElementById('menu-toggle')?.addEventListener('click', () => {
    document.querySelector('.topnav')?.classList.toggle('is-open');
  });
}

export function observeReveals(root = document) {
  const items = [...root.querySelectorAll('.reveal:not(.is-revealed)')];
  if (!items.length) return;
  const reveal = (item) => item.classList.add('is-revealed');
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    items.forEach(reveal);
    return;
  }
  // Reveal on insertion instead of relying on a scroll observer. Content must never
  // remain invisible if the observer is collected or the user jumps between anchors.
  items.forEach((item) => {
    requestAnimationFrame(() => requestAnimationFrame(() => reveal(item)));
  });
}

export function setClockSkew(ms) {
  const node = document.getElementById('clock-skew');
  if (node && Number.isFinite(ms)) {
    node.textContent = `${ms >= 0 ? '+' : ''}${Math.round(ms)} ms`;
  }
}

export function formatAuditTime(ts = Date.now()) {
  return formatDateTime(ts).slice(11);
}

export function auditStatusClass(status) {
  if (status === 'ok' || status === 200) return 'good';
  if (status === 'pending') return 'warn';
  return 'bad';
}

export function requestSummary(entry) {
  if (entry.kind === 'stun') return 'STUN/UDP';
  if (entry.kind === 'rtt') return 'RTT/HTTP';
  if (entry.kind === 'local') return 'LOCAL';
  return 'HTTP';
}

export function latency(value) {
  return Number.isFinite(value) ? fmtMs(value) : '—';
}

export { esc, val, truncate };
