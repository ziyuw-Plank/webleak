/* EOC — first-party cookies, web storage, IndexedDB and cache surface. */

import {
  esc, safe, safeAsync, withTimeout, fmtBytes, fmtNum, val, prettyJSON, truncate,
} from '../util.js';
import {
  kv, card, chips, rawBlock, badge, meter, toast,
} from '../ui.js';

function readCookies() {
  const raw = safe(() => document.cookie, '');
  return {
    raw,
    count: raw ? raw.split(';').filter((item) => item.trim()).length : 0,
    items: raw
      ? raw.split(';').map((item) => {
        const idx = item.indexOf('=');
        return idx === -1
          ? { name: item.trim(), value: '' }
          : { name: item.slice(0, idx).trim(), value: item.slice(idx + 1).trim() };
      }).filter((item) => item.name)
      : [],
  };
}

function setDemoCookies() {
  const tag = `${Date.now().toString(36)}.${Math.random().toString(36).slice(2, 8)}`;
  safe(() => {
    document.cookie = `eoc_demo_session=${tag}; Path=/; SameSite=Lax`;
  });
  safe(() => {
    document.cookie = `eoc_demo_persist=${tag}; Path=/; Max-Age=31536000; SameSite=Lax`;
  });
  safe(() => {
    if (!document.cookie.includes('eoc_demo_first_seen=')) {
      document.cookie = `eoc_demo_first_seen=${Date.now()}; Path=/; Max-Age=31536000; SameSite=Lax`;
    }
  });
}

function webStorageProbe(kind) {
  try {
    const storage = kind === 'local' ? localStorage : sessionStorage;
    const counterKey = `eoc_demo_${kind}_visits`;
    const firstKey = `eoc_demo_${kind}_first_seen`;
    const visits = Number(storage.getItem(counterKey) || 0) + 1;
    storage.setItem(counterKey, String(visits));
    if (!storage.getItem(firstKey)) storage.setItem(firstKey, String(Date.now()));
    const keys = [];
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i);
      keys.push({ key, value: truncate(storage.getItem(key) || '', 120) });
    }
    return {
      available: true,
      visits,
      firstSeen: Number(storage.getItem(firstKey) || 0),
      keys,
      error: null,
    };
  } catch (error) {
    return { available: false, keys: [], error: String(error?.name || error?.message || error) };
  }
}

function openIDB() {
  if (!('indexedDB' in window)) return Promise.resolve(null);
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('eoc_demo', 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('visits')) db.createObjectStore('visits', { keyPath: 'id' });
    };
    request.onerror = () => reject(request.error || new Error('IndexedDB open failed'));
    request.onsuccess = () => {
      const db = request.result;
      try {
        const tx = db.transaction('visits', 'readwrite');
        tx.objectStore('visits').put({ id: 'last', at: Date.now(), visits: Number(localStorage.getItem('eoc_demo_local_visits') || 0) });
        tx.oncomplete = () => {
          db.close();
          resolve(true);
        };
        tx.onerror = () => {
          db.close();
          reject(tx.error);
        };
      } catch (error) {
        db.close();
        reject(error);
      }
    };
  });
}

async function indexedDBInfo() {
  const databases = ('databases' in indexedDB)
    ? await withTimeout(safeAsync(() => indexedDB.databases(), []), 2000, [])
    : [];
  const written = await withTimeout(safeAsync(() => openIDB(), false), 3000, false);
  const refreshed = ('databases' in indexedDB)
    ? await withTimeout(safeAsync(() => indexedDB.databases(), []), 2000, [])
    : databases;
  return {
    supported: 'indexedDB' in window,
    databases: refreshed || [],
    written,
    names: (refreshed || []).map((db) => db.name),
  };
}

async function storageEstimate() {
  if (!navigator.storage?.estimate) return null;
  return withTimeout(safeAsync(() => navigator.storage.estimate(), null), 3000, null);
}

export async function collectStorage() {
  setDemoCookies();
  const cookies = readCookies();
  const local = webStorageProbe('local');
  const session = webStorageProbe('session');
  const [estimate, idb, persisted, cacheNames, registrations] = await Promise.all([
    storageEstimate(),
    indexedDBInfo(),
    navigator.storage?.persisted ? withTimeout(safeAsync(() => navigator.storage.persisted(), null), 2000, null) : Promise.resolve(null),
    typeof caches !== 'undefined' ? withTimeout(safeAsync(() => caches.keys(), []), 2000, []) : Promise.resolve([]),
    navigator.serviceWorker?.getRegistrations
      ? withTimeout(safeAsync(() => navigator.serviceWorker.getRegistrations(), []), 2000, [])
      : Promise.resolve([]),
  ]);

  const hasStorageAccess = document.hasStorageAccess
    ? await withTimeout(safeAsync(() => document.hasStorageAccess(), null), 1500, null)
    : null;

  let windowName = safe(() => window.name, '');
  if (!windowName) {
    windowName = `eoc-${Math.random().toString(36).slice(2, 10)}`;
    safe(() => { window.name = windowName; });
  }

  const quota = estimate?.quota ? Number(estimate.quota) : null;
  const usage = estimate?.usage ? Number(estimate.usage) : null;
  const usagePct = quota ? (usage / quota) * 100 : 0;

  const cookieRows = [
    { k: 'Cookie 启用', v: navigator.cookieEnabled, tone: navigator.cookieEnabled ? 'neutral' : 'warn' },
    { k: '可读 Cookie 数量', v: cookies.count, mono: true },
    { k: 'document.cookie 长度', v: cookies.raw.length, mono: true },
    { k: 'CookieStore API', v: navigator.cookieStore ? '支持' : '不支持' },
    { k: '同源存储访问', v: hasStorageAccess === null ? '未知' : (hasStorageAccess ? '允许' : '受限'), tone: hasStorageAccess ? 'good' : 'warn' },
  ];

  const storageRows = [
    { k: '已用配额', v: usage !== null ? fmtBytes(usage) : '—', mono: true },
    { k: '总配额', v: quota !== null ? fmtBytes(quota) : '—', mono: true },
    { k: '持久化存储', v: persisted === null ? '未知' : (persisted ? '已授予' : '未授予'), tone: persisted ? 'good' : 'warn' },
    { k: 'Service Worker', v: `${registrations.length} 个注册`, mono: true },
    { k: 'CacheStorage', v: `${cacheNames.length} 个缓存`, mono: true },
    { k: 'OPFS', v: navigator.storage?.getDirectory ? '支持' : '不支持' },
    { k: '跨源隔离', v: window.crossOriginIsolated ? '是' : '否', mono: true },
    { k: 'History 长度', v: history.length, mono: true },
  ];

  const localRows = [
    { k: 'localStorage', v: local.available ? '可用' : `不可用：${local.error}`, tone: local.available ? 'neutral' : 'warn' },
    { k: '本次访问计数', v: local.visits ?? '—', mono: true },
    { k: '首次访问时间', v: local.firstSeen ? new Date(local.firstSeen).toLocaleString() : '—', mono: true },
    { k: '键数量', v: local.keys.length, mono: true },
    { k: 'sessionStorage', v: session.available ? '可用' : `不可用：${session.error}`, tone: session.available ? 'neutral' : 'warn' },
    { k: '会话键数量', v: session.keys.length, mono: true },
    { k: 'window.name', v: windowName, mono: true, wide: true, sub: '关闭标签页前可跨导航保留' },
  ];

  const cookieTable = cookies.items.length
    ? `<div class="table-wrap"><table class="data-table compact">
        <thead><tr><th>名称</th><th>值</th></tr></thead>
        <tbody>${cookies.items.map((item) => `<tr><td class="mono">${esc(item.name)}</td><td class="mono">${esc(truncate(item.value, 80))}</td></tr>`).join('')}</tbody>
      </table></div>`
    : '<p class="bodycopy muted">当前源没有可读的 Cookie。HttpOnly Cookie 不可见，其它站点的 Cookie 更不可见。</p>';

  const storageItems = [
    { label: `localStorage ${local.available ? `${local.keys.length} keys` : 'blocked'}`, tone: local.available ? 'on' : 'off' },
    { label: `sessionStorage ${session.available ? `${session.keys.length} keys` : 'blocked'}`, tone: session.available ? 'on' : 'off' },
    { label: `IndexedDB ${idb.names.length} DB`, tone: idb.supported ? 'on' : 'off' },
    { label: `CacheStorage ${cacheNames.length}`, tone: 'neutral' },
    { label: `Service Workers ${registrations.length}`, tone: registrations.length ? 'warn' : 'neutral' },
    { label: `CookieStore ${navigator.cookieStore ? 'yes' : 'no'}`, tone: navigator.cookieStore ? 'on' : 'off' },
  ];

  const html = [
    card('Cookie 罐', `
      ${kv(cookieRows)}
      ${cookieTable}
      <p class="fineprint">本页写入了两个演示 Cookie（会话 + 一年持久）以及首次访问时间，用来展示第一方持久化。没有读取或发送其它站点数据。</p>
      <div class="inline-note"><button type="button" class="mini-btn" data-action="clear-demo">清除本页演示数据</button><span class="fineprint">仅删除 eoc_demo_* 键与演示 Cookie。</span></div>
    `, { span: 6, eyebrow: 'FIRST-PARTY COOKIES', sub: `${cookies.count} readable` }),
    card('存储配额', `
      ${kv(storageRows)}
      <div class="quota-line"><span>${usage !== null ? fmtBytes(usage) : '—'}</span><span>${quota !== null ? fmtBytes(quota) : '—'}</span></div>
      ${meter(usagePct, 'cyan')}
      <p class="fineprint">配额由浏览器按来源、磁盘与隐私模式动态分配。数值本身不精确，但能反映可用存储类别。</p>
    `, { span: 6, eyebrow: 'ORIGIN QUOTA', sub: usage !== null ? `${usagePct.toFixed(3)}% used` : '—' }),
    card('Web Storage 与窗口状态', `
      ${kv(localRows)}
      <div class="sub-label">localStorage 键值</div>
      ${chips((local.keys || []).map((item) => ({ label: `${item.key}=${item.value}`, title: item.key })), { limit: 24, empty: '没有键值' })}
      <p class="fineprint">同源脚本可以读取这些值；无痕模式关闭窗口后通常清空。刷新页面会看到计数增加。</p>
    `, { span: 7, eyebrow: 'WEB STORAGE' }),
    card('IndexedDB / Cache / Service Worker', `
      ${kv([
        { k: 'IndexedDB', v: idb.supported ? '支持' : '不支持', tone: idb.supported ? 'neutral' : 'warn' },
        { k: '数据库名称', v: idb.names.length ? idb.names.join(', ') : '无', mono: true, wide: true },
        { k: '演示写入', v: idb.written ? '成功' : '失败', tone: idb.written ? 'good' : 'warn' },
        { k: 'Cache 名称', v: cacheNames.length ? cacheNames.join(', ') : '无', mono: true, wide: true },
        { k: 'SW 作用域', v: registrations.map((r) => r.scope).join(', ') || '无', mono: true, wide: true },
        { k: 'OPFS', v: navigator.storage?.getDirectory ? '可用' : '不可用', mono: true },
      ])}
      ${chips(storageItems, { limit: 10 })}
    `, { span: 5, eyebrow: 'PERSISTENCE' }),
    card('持久化意味着什么', `
      <p class="bodycopy">Cookie、localStorage、IndexedDB 与 CacheStorage 都是“无需登录也能追踪”的载体。即使没有第三方 Cookie，同一来源仍能记住一个稳定 ID，并把指纹与历史访问关联起来。</p>
      <div class="inline-note">${badge(navigator.cookieEnabled ? '第一方持久化可用' : 'Cookie 被禁用', navigator.cookieEnabled ? 'warn' : 'good')}</div>
      <p class="fineprint">无痕模式、容器标签页、站点数据清理和隐私浏览器会改变这些行为。HttpOnly、Secure、SameSite 等属性无法从 JS 读取。</p>
    `, { span: 12, eyebrow: 'INTERPRETATION', className: 'tinted' }),
    `<div class="span-12">${rawBlock('原始存储数据', {
      cookies: { count: cookies.count, raw: cookies.raw },
      local, session, estimate, persisted, idb, cacheNames,
      serviceWorkerScopes: registrations.map((r) => r.scope),
      windowName, hasStorageAccess, crossOriginIsolated: window.crossOriginIsolated,
    })}</div>`,
  ].join('');

  return {
    html,
    status: 'COMPLETE',
    facts: {
      cookieEnabled: navigator.cookieEnabled,
      cookieCount: cookies.count,
      localAvailable: local.available,
      localVisits: local.visits,
      localKeys: local.keys.map((item) => item.key),
      sessionAvailable: session.available,
      indexedDBNames: idb.names,
      caches: cacheNames,
      serviceWorkers: registrations.length,
      usage,
      quota,
      persisted,
      windowName,
      hasStorageAccess,
      historyLength: history.length,
    },
    raw: {
      cookies: { count: cookies.count, raw: cookies.raw },
      local, session,
      estimate,
      persisted,
      idb,
      cacheNames,
      serviceWorkerScopes: registrations.map((r) => r.scope),
      windowName,
      hasStorageAccess,
    },
    after(root) {
      root.querySelector('[data-action="clear-demo"]')?.addEventListener('click', async () => {
        for (const name of ['eoc_demo_session', 'eoc_demo_persist', 'eoc_demo_first_seen']) {
          safe(() => { document.cookie = `${name}=; Path=/; Max-Age=0; SameSite=Lax`; });
        }
        for (const storage of [localStorage, sessionStorage]) {
          try {
            const keys = [];
            for (let i = 0; i < storage.length; i += 1) {
              const key = storage.key(i);
              if (key?.startsWith('eoc_demo_')) keys.push(key);
            }
            keys.forEach((key) => storage.removeItem(key));
          } catch { /* blocked storage */ }
        }
        await withTimeout(new Promise((resolve) => {
          try {
            const request = indexedDB.deleteDatabase('eoc_demo');
            request.onsuccess = request.onerror = request.onblocked = resolve;
          } catch { resolve(); }
        }), 2000, null);
        toast('演示 Cookie、localStorage 与 IndexedDB 已清除；刷新页面会重建');
      });
    },
  };
}
