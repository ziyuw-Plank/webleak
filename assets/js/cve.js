/* EOC — optional NVD version match. Nothing is queried until the button is pressed. */

import {
  esc, sleep, fetchTimeout, fmtNum, truncate, withTimeout,
} from './util.js';
import {
  kv, card, chips, rawBlock, badge, copyButton,
} from './ui.js';
import { recordAudit } from './audit.js';

const NVD = 'https://services.nvd.nist.gov/rest/json/cves/2.0';

function dateWindow() {
  const end = new Date();
  const start = new Date(end.getTime() - 119 * 86400000);
  const format = (d) => d.toISOString().slice(0, 23);
  return { start: format(start), end: format(end) };
}

function cpeName(browser) {
  return `cpe:2.3:a:${browser.cveProduct}:${browser.version}:*:*:*:*:*:*:*`;
}

function severityFor(cve) {
  for (const key of ['cvssMetricV40', 'cvssMetricV31', 'cvssMetricV30', 'cvssMetricV2']) {
    const metric = cve.metrics?.[key]?.[0];
    if (!metric) continue;
    const data = metric.cvssData || {};
    const score = Number(data.baseScore ?? metric.baseScore);
    const severity = String(data.baseSeverity || metric.baseSeverity || '').toUpperCase();
    if (Number.isFinite(score) || severity) {
      return { key, score: Number.isFinite(score) ? score : null, severity: severity || 'UNKNOWN' };
    }
  }
  const description = cve.descriptions?.find((d) => d.lang === 'en')?.value || '';
  const match = description.match(/Chromium security severity:\s*(Critical|High|Medium|Low)/i);
  if (match) {
    return { key: 'vendor', score: null, severity: match[1].toUpperCase() };
  }
  return { key: 'none', score: null, severity: 'UNKNOWN' };
}

function normalize(cve) {
  const severity = severityFor(cve);
  const description = cve.descriptions?.find((d) => d.lang === 'en')?.value || '';
  const platformMap = [
    ['Android', /\bAndroid\b/i],
    ['iOS', /\biOS\b/i],
    ['Windows', /\bWindows\b/i],
    ['macOS', /\bmacOS\b|\bMac OS\b/i],
    ['Linux', /\bLinux\b/i],
    ['ChromeOS', /\bChromeOS\b|\bChrome OS\b/i],
  ];
  return {
    id: cve.id,
    published: cve.published ? cve.published.slice(0, 10) : '—',
    modified: cve.lastModified ? cve.lastModified.slice(0, 10) : '—',
    status: cve.vulnStatus || '',
    score: severity.score,
    severity: severity.severity,
    severitySource: severity.key,
    kev: Boolean(cve.cisaExploitAdd || cve.cisaVulnerabilityName),
    kevDate: cve.cisaExploitAdd || '',
    description,
    platforms: platformMap.filter(([, rx]) => rx.test(description)).map(([name]) => name),
    url: `https://nvd.nist.gov/vuln/detail/${encodeURIComponent(cve.id)}`,
  };
}

async function queryNvd(params, progress, reason) {
  const search = new URLSearchParams(params);
  const url = `${NVD}?${search.toString()}`;
  const started = performance.now();
  let response = null;
  let error = '';
  try {
    progress?.(reason);
    response = await fetchTimeout(url, 26000, {
      mode: 'cors',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      cache: 'no-store',
      headers: { Accept: 'application/json' },
    });
    if (response.status === 403 || response.status === 429) {
      progress?.('NVD 限流，等待 7 秒后重试…');
      await sleep(7000);
      response = await fetchTimeout(url, 26000, {
        mode: 'cors',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        cache: 'no-store',
        headers: { Accept: 'application/json' },
      });
    }
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    recordAudit({
      kind: 'http',
      service: 'NVD CVE 查询',
      endpoint: url,
      purpose: '按浏览器产品与版本匹配近 120 天 CVE',
      sent: `浏览器产品 + 精确/近似版本 + 日期窗口（${reason}）；NVD 亦可见请求 IP 与标准 HTTP 头`,
      status: response.status,
      ok: true,
      ms: performance.now() - started,
    });
    return data;
  } catch (err) {
    error = err?.name === 'AbortError' ? 'timeout' : (err?.message || String(err));
    recordAudit({
      kind: 'http',
      service: 'NVD CVE 查询',
      endpoint: url,
      purpose: '按浏览器产品与版本匹配近 120 天 CVE',
      sent: `浏览器产品 + 精确/近似版本 + 日期窗口（${reason}）；NVD 亦可见请求 IP 与标准 HTTP 头`,
      status: response?.status || 'error',
      ok: false,
      error,
      ms: performance.now() - started,
    });
    throw new Error(error);
  }
}

function severityTone(severity) {
  return {
    CRITICAL: 'critical',
    HIGH: 'high',
    MEDIUM: 'medium',
    LOW: 'low',
    UNKNOWN: 'neutral',
  }[severity] || 'neutral';
}

function severityRank(severity) {
  return { CRITICAL: 4, HIGH: 3, MEDIUM: 2, LOW: 1, UNKNOWN: 0 }[severity] || 0;
}

function sortRecords(records) {
  return [...records].sort((a, b) => (
    Number(b.kev) - Number(a.kev)
    || severityRank(b.severity) - severityRank(a.severity)
    || (b.score || 0) - (a.score || 0)
    || b.published.localeCompare(a.published)
  ));
}

function rowsFor(records) {
  return records.map((item) => `
    <tr>
      <td><a class="cve-id" href="${esc(item.url)}" target="_blank" rel="noopener noreferrer">${esc(item.id)}</a>${item.kev ? ' <span class="risk-flag">KEV</span>' : ''}</td>
      <td><span class="sev sev-${severityTone(item.severity)}">${esc(item.severity)}</span>${item.score !== null ? `<span class="sev-score">${item.score.toFixed(1)}</span>` : ''}</td>
      <td class="mono">${esc(item.published)}</td>
      <td class="cve-desc" title="${esc(item.description)}">${esc(truncate(item.description, 190))}${item.platforms?.length ? `<span class="platform-tags">${esc(item.platforms.join(' · '))}</span>` : ''}</td>
    </tr>`).join('');
}

function resultHTML(result) {
  const {
    total, records, criticalTotal, highTotal, sampleTruncated, browser, windowText,
  } = result;
  const counts = {
    critical: criticalTotal ?? records.filter((r) => r.severity === 'CRITICAL').length,
    high: highTotal ?? records.filter((r) => r.severity === 'HIGH').length,
    kev: records.filter((r) => r.kev).length,
  };
  const top = sortRecords(records).slice(0, 14);
  const rest = sortRecords(records).slice(14);

  if (!total) {
    return `
      <div class="cve-clear">
        <div class="cve-clear-mark">✓</div>
        <div>
          <b>近 120 天 NVD 没有匹配到当前版本。</b>
          <p>这表示 NVD 收录的 CVE 记录中，没有 CPE 配置覆盖 ${esc(browser.name)} ${esc(browser.version)}。它不等于“绝对安全”，也可能受到 NVD 收录延迟、版本号精度或厂商回填补丁的影响。</p>
        </div>
      </div>
      ${resultCaveat(browser, windowText)}`;
  }

  return `
    <div class="cve-summary">
      <div class="cve-stat"><b>${fmtNum(total)}</b><span>NVD 匹配总数</span></div>
      <div class="cve-stat tone-critical"><b>${fmtNum(counts.critical)}</b><span>Critical（v3）</span></div>
      <div class="cve-stat tone-high"><b>${fmtNum(counts.high)}</b><span>High（v3）</span></div>
      <div class="cve-stat tone-warn"><b>${fmtNum(counts.kev)}</b><span>样本中的 KEV</span></div>
    </div>
    <div class="cve-note">${badge(`CPE 匹配：${browser.cveProduct} ${browser.version}`, 'warn')}${badge(`窗口：${windowText}`, 'neutral')}${badge(`当前平台：${browser.uaFamily || '未知'}`, 'neutral')}${badge(`已取得 ${fmtNum(records.length)} 条记录`, 'neutral')}${sampleTruncated ? badge('列表为样本，未显示全部', 'accent') : ''}</div>
    <p class="fineprint cve-severity-note">严重度总数来自 NVD 的 CVSS v3 过滤器；表格中的评分也可能来自 CVSS v4。未评分或尚未完成分析的 CVE 可能不参与筛选计数，因此两个数字不要求一致。</p>
    <div class="table-wrap"><table class="data-table cve-table">
      <thead><tr><th>CVE</th><th>严重度</th><th>发布日期</th><th>NVD 描述（节选）</th></tr></thead>
      <tbody>${rowsFor(top)}</tbody>
    </table></div>
    ${rest.length ? `<details class="cve-more"><summary>查看其余 ${rest.length} 条已获取记录</summary>
      <div class="table-wrap"><table class="data-table cve-table"><thead><tr><th>CVE</th><th>严重度</th><th>发布日期</th><th>NVD 描述（节选）</th></tr></thead><tbody>${rowsFor(rest)}</tbody></table></div>
    </details>` : ''}
    ${resultCaveat(browser, windowText)}`;
}

function resultCaveat(browser, windowText) {
  return `<div class="caveat-box">
    <b>这不是漏洞扫描。</b>
    <p>网页只能把浏览器“声明的版本”与 NVD 的 CPE 配置做匹配。它不能检测内核、插件、系统库、配置错误或 0-day；本检查只覆盖浏览器产品，不覆盖操作系统与系统组件。厂商也可能回填补丁而不改变版本号。请以官方安全公告为准。</p>
    <p>NVD 的 Chrome CPE 往往不区分桌面、Android、iOS 等平台；结果可能混入不影响当前系统的记录。描述后的平台标签仅根据英文描述文字推测，请结合官方公告判断。</p>
    <div class="fineprint">查询窗口：${esc(windowText)}；版本精度：${esc(browser.versionAccuracy)}；${esc(browser.cveNote || '')}</div>
  </div>`;
}

export async function collectCve(state) {
  const browser = state.facts.browser || {};
  const supported = Boolean(browser.cveSupported && browser.version && browser.version !== '未知');
  const offline = Boolean(state.offline);
  const canQuery = supported && !offline;
  const versionLabel = `${browser.name || '未知浏览器'} ${browser.version || '未知版本'}`;
  const cpe = supported ? cpeName(browser) : '';
  const vendorLinks = {
    'Google Chrome': 'https://chromereleases.googleblog.com/',
    Chromium: 'https://www.chromium.org/Home/',
    'Microsoft Edge': 'https://msrc.microsoft.com/update-guide',
    Firefox: 'https://www.mozilla.org/en-US/security/advisories/',
    Safari: 'https://support.apple.com/en-us/100100',
    Brave: 'https://brave.com/latest/',
    Opera: 'https://blogs.opera.com/security/',
  };
  const vendorUrl = vendorLinks[browser.browserName || browser.name] || 'https://nvd.nist.gov/';

  const html = [
    card('浏览器版本与 CVE 查询', `
      <div class="cve-identity">
        <div>
          <span class="eyebrow">DETECTED BROWSER</span>
          <div class="cve-browser">${esc(versionLabel)}</div>
          <div class="fineprint">版本来源：${esc(browser.versionSource || '—')} · 精度：${esc(browser.versionAccuracy || '—')}</div>
        </div>
        ${badge(canQuery ? '可做 NVD 基线匹配' : offline ? '离线模式' : '无法可靠匹配', canQuery ? 'accent' : 'warn')}
      </div>
      ${supported ? kv([
        { k: 'CPE 基线', v: cpe, mono: true, wide: true },
        { k: '匹配窗口', v: '最近 120 天（NVD API 上限）', wide: true },
        { k: '预计请求', v: '1–3 次 NVD API 请求；开启自动检查时页面加载后执行', wide: true },
        { k: '发送内容', v: '浏览器产品 + 版本 + 日期窗口（NVD 亦可见 IP/标准头；不含 Canvas/字体/设备指纹）', wide: true },
      ]) : `<p class="bodycopy">${esc(browser.cveNote || '无法从网页可靠确定浏览器版本。')}</p>`}
      <div class="cve-gate">
        <button type="button" class="btn primary" data-action="cve-check" ${canQuery ? '' : 'disabled'}>
          查询 NVD 近 120 天记录
        </button>
        <span class="fineprint">${canQuery ? (state.auto?.cve ? '自动检查已开启；也可点击重跑。' : '自动检查已关闭；点击后才联系 services.nvd.nist.gov。') : (offline ? '离线模式已禁用外部查询。' : '缺少可匹配的产品/版本。')}</span>
      </div>
      <div class="cve-status" data-role="cve-status"></div>
      <div data-role="cve-results"></div>
    `, { span: 8, eyebrow: 'CVE EXPOSURE', sub: canQuery ? (state.auto?.cve ? 'AUTO / NVD' : 'MANUAL / NVD') : 'unavailable' }),
    card('这项检查意味着什么', `
      <p class="bodycopy">NVD 为每条 CVE 维护 CPE 配置。把“浏览器产品 + 版本”作为 CPE 查询，可以找出近 120 天内配置范围覆盖此版本的记录。</p>
      <div class="inline-note">${badge('版本匹配 ≠ 可利用', 'accent')}</div>
      <p class="fineprint">浏览器可能在 UA / Client Hints 中低报或冻结版本；补丁可能被厂商回填；NVD 收录也可能滞后。不要把它当作安全认证。</p>
      <div class="sub-label">官方安全公告</div>
      <a class="text-link" href="${esc(vendorUrl)}" target="_blank" rel="noopener noreferrer">打开厂商公告 / 更新页 ↗</a>
      <div class="sub-label">NVD</div>
      <a class="text-link" href="https://nvd.nist.gov/vuln/search" target="_blank" rel="noopener noreferrer">nvd.nist.gov / vuln / search ↗</a>
      <p class="fineprint">该查询会向 NVD 发送你的浏览器版本；NVD 也会看到请求 IP 与标准 HTTP 头。本页不会发送其它指纹数据。</p>
    `, { span: 4, eyebrow: 'METHOD & LIMITS', className: 'tinted' }),
    `<div class="span-12">${rawBlock('CVE 查询配置', { browser: {
      name: browser.name, version: browser.version, versionSource: browser.versionSource,
      versionAccuracy: browser.versionAccuracy, cveProduct: browser.cveProduct, cpe, supported,
    }, window: 'rolling 119 days' })}</div>`,
  ].join('');

  return {
    html,
    status: canQuery ? 'READY' : (offline ? 'OFFLINE' : 'UNAVAILABLE'),
    facts: {
      supported,
      canQuery,
      cpe,
      browserName: browser.name,
      version: browser.version,
      versionAccuracy: browser.versionAccuracy,
      cveProduct: browser.cveProduct,
    },
    raw: { cpe, supported },
    after(root) {
      const button = root.querySelector('[data-action="cve-check"]');
      const status = root.querySelector('[data-role="cve-status"]');
      const results = root.querySelector('[data-role="cve-results"]');
      if (!button || !results) return;
      let running = false;
      const check = async (force = false) => {
        if (!canQuery || running) return;
        if (!force && state.cveStarted) return;
        running = true;
        state.cveStarted = true;
        window.dispatchEvent(new CustomEvent('eoc:cve-start'));
        button.disabled = true;
        const original = button.textContent;
        status.innerHTML = '<span class="inline-loader"></span> 正在查询 NVD…';
        results.innerHTML = '';
        const progress = (text) => { status.innerHTML = `<span class="inline-loader"></span> ${esc(text)}`; };
        try {
          const { start, end } = dateWindow();
          const windowText = `${start.slice(0, 10)} → ${end.slice(0, 10)}`;
          const base = {
            cpeName: cpe,
            pubStartDate: start,
            pubEndDate: end,
            resultsPerPage: '100',
          };
          const first = await queryNvd(base, progress, '全部严重度 / 样本');
          const total = Number(first.totalResults || 0);
          let records = (first.vulnerabilities || [])
            .map((item) => normalize(item.cve))
            .filter((item) => item.status !== 'Rejected');
          let criticalTotal = null;
          let highTotal = null;
          let sampleTruncated = total > records.length;

          if (total > 100) {
            progress(`共 ${fmtNum(total)} 条记录，继续查询 Critical / High 汇总…`);
            await sleep(1200);
            try {
              const critical = await queryNvd({ ...base, cvssV3Severity: 'CRITICAL', resultsPerPage: '100' }, progress, 'Critical 级');
              criticalTotal = Number(critical.totalResults || 0);
              const criticalRecords = (critical.vulnerabilities || []).map((item) => normalize(item.cve)).filter((item) => item.status !== 'Rejected');
              records = [...records, ...criticalRecords];
            } catch { /* keep partial */ }
            await sleep(1200);
            try {
              const high = await queryNvd({ ...base, cvssV3Severity: 'HIGH', resultsPerPage: '100' }, progress, 'High 级');
              highTotal = Number(high.totalResults || 0);
              const highRecords = (high.vulnerabilities || []).map((item) => normalize(item.cve)).filter((item) => item.status !== 'Rejected');
              records = [...records, ...highRecords];
            } catch { /* keep partial */ }
          }

          const merged = [];
          const seen = new Set();
          for (const item of records) {
            if (!seen.has(item.id)) { seen.add(item.id); merged.push(item); }
          }

          const result = {
            total,
            records: merged,
            criticalTotal,
            highTotal,
            sampleTruncated,
            browser: { ...browser },
            windowText,
          };
          results.innerHTML = resultHTML(result);
          status.innerHTML = `<span class="dot tone-good"></span> 查询完成 · ${fmtNum(total)} 条匹配`;
          window.dispatchEvent(new CustomEvent('eoc:cve', {
            detail: {
              total,
              critical: criticalTotal ?? merged.filter((r) => r.severity === 'CRITICAL').length,
              high: highTotal ?? merged.filter((r) => r.severity === 'HIGH').length,
              kev: merged.filter((r) => r.kev).length,
              browser: `${browser.name} ${browser.version}`,
              window: windowText,
              records: merged.slice(0, 30),
            },
          }));
        } catch (error) {
          status.innerHTML = `<span class="dot tone-bad"></span> 查询失败：${esc(error?.message || error)}`;
          results.innerHTML = `<div class="adv-result bad">NVD 查询失败。可能是网络、CORS、限流或该版本没有可匹配的 CPE。稍后重试，或直接查看厂商公告。</div>`;
          window.dispatchEvent(new CustomEvent('eoc:cve-error', { detail: { message: String(error?.message || error) } }));
        } finally {
          running = false;
          button.disabled = false;
          button.textContent = original;
        }
      };
      button.addEventListener('click', () => check(true));
      state.actions.checkCve = () => check(true);
      if (state.auto?.cve && canQuery && !state.offline) {
        setTimeout(() => {
          if (state.auto.cve && !state.cveStarted && !button.disabled) check(false);
        }, 900);
      }
    },
  };
}
