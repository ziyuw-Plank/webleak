/* EOC — display, media preferences, locale and timezone surface. */

import {
  safe, val, fmtNum, fmtPct, measureTimerPrecision, formatDateTime,
} from '../util.js';
import {
  kv, card, chips, rawBlock, badge, meter,
} from '../ui.js';

function match(query) {
  return safe(() => window.matchMedia(query).matches, false);
}

function offsetsForYear() {
  const now = new Date();
  const year = now.getFullYear();
  const rows = [];
  for (let month = 0; month < 12; month += 1) {
    const date = new Date(year, month, 15, 12, 0, 0);
    rows.push({
      month: new Intl.DateTimeFormat('en', { month: 'short' }).format(date),
      offset: date.getTimezoneOffset(),
      abbr: safe(() => new Intl.DateTimeFormat('en', { timeZoneName: 'short' }).formatToParts(date).find((p) => p.type === 'timeZoneName')?.value, ''),
    });
  }
  return rows;
}

function localeWeekInfo(language) {
  try {
    const locale = new Intl.Locale(language);
    return locale.weekInfo || locale.getWeekInfo?.() || null;
  } catch {
    return null;
  }
}

function countSupportedValues(key) {
  return safe(() => Intl.supportedValuesOf(key).length, null);
}

export async function collectDisplay() {
  const screenInfo = {
    width: screen.width,
    height: screen.height,
    availWidth: screen.availWidth,
    availHeight: screen.availHeight,
    availLeft: screen.availLeft,
    availTop: screen.availTop,
    colorDepth: screen.colorDepth,
    pixelDepth: screen.pixelDepth,
    isExtended: screen.isExtended,
    orientation: screen.orientation ? `${screen.orientation.type} / ${screen.orientation.angle}°` : '—',
  };

  const viewport = {
    inner: `${window.innerWidth} × ${window.innerHeight}`,
    outer: `${window.outerWidth} × ${window.outerHeight}`,
    dpr: window.devicePixelRatio,
    screenX: window.screenX,
    screenY: window.screenY,
    visual: window.visualViewport
      ? `${Math.round(window.visualViewport.width)} × ${Math.round(window.visualViewport.height)} @ ${window.visualViewport.scale.toFixed(3)}`
      : '—',
    getScreenDetails: typeof window.getScreenDetails === 'function' ? '支持（需权限）' : '不支持',
    screenDetailed: typeof window.ScreenDetailed === 'function' ? '支持' : '不支持',
  };

  const mediaQueries = [
    ['深色主题', '(prefers-color-scheme: dark)'],
    ['浅色主题', '(prefers-color-scheme: light)'],
    ['减少动态效果', '(prefers-reduced-motion: reduce)'],
    ['高对比度偏好', '(prefers-contrast: more)'],
    ['强制颜色模式', '(forced-colors: active)'],
    ['反色模式', '(inverted-colors: inverted)'],
    ['减少透明度', '(prefers-reduced-transparency: reduce)'],
    ['P3 色域', '(color-gamut: p3)'],
    ['Rec.2020 色域', '(color-gamut: rec2020)'],
    ['高动态范围', '(dynamic-range: high)'],
    ['视频 HDR', '(video-dynamic-range: high)'],
    ['单色显示', '(monochrome)'],
    ['悬停能力', '(hover: hover)'],
    ['任意悬停能力', '(any-hover: hover)'],
    ['精细指针', '(pointer: fine)'],
    ['任意精细指针', '(any-pointer: fine)'],
    ['Standalone 模式', '(display-mode: standalone)'],
    ['脚本启用', '(scripting: enabled)'],
    ['快速更新', '(update: fast)'],
  ];

  const media = Object.fromEntries(mediaQueries.map(([label, query]) => [label, match(query)]));
  const mediaItems = mediaQueries.map(([label, query]) => ({
    label: `${label} ${match(query) ? '✓' : '×'}`,
    tone: match(query) ? 'on' : 'off',
    title: query,
  }));

  const resolved = safe(() => new Intl.DateTimeFormat().resolvedOptions(), {});
  const offsets = offsetsForYear();
  const uniqueOffsets = [...new Set(offsets.map((o) => o.offset))];
  const offsetText = uniqueOffsets
    .map((offset) => `UTC${offset <= 0 ? '+' : '-'}${String(Math.floor(Math.abs(offset) / 60)).padStart(2, '0')}:${String(Math.abs(offset) % 60).padStart(2, '0')}`)
    .join(' / ');
  const dst = uniqueOffsets.length > 1
    ? `观察到的偏移：${offsetText}`
    : `全年单一偏移：${offsetText}`;

  const week = safe(() => localeWeekInfo(navigator.language), null);
  const formats = {
    date: safe(() => new Intl.DateTimeFormat(undefined, { dateStyle: 'full' }).format(new Date()), '—'),
    time: safe(() => new Intl.DateTimeFormat(undefined, { timeStyle: 'long' }).format(new Date()), '—'),
    dateTime: safe(() => new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'medium' }).format(new Date()), '—'),
    number: safe(() => new Intl.NumberFormat().format(1234567.89), '—'),
    decimal: safe(() => new Intl.NumberFormat(undefined, { minimumFractionDigits: 4, maximumFractionDigits: 4 }).format(1234.5678), '—'),
    currency: safe(() => new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD' }).format(1234.56), '—'),
    percent: safe(() => new Intl.NumberFormat(undefined, { style: 'percent' }).format(0.4212), '—'),
    unit: safe(() => new Intl.NumberFormat(undefined, { style: 'unit', unit: 'kilometer-per-hour' }).format(88), '—'),
  };

  const timerPrecision = measureTimerPrecision();
  const timeOrigin = performance.timeOrigin;

  const localeRows = [
    { k: '默认 Locale', v: resolved.locale || '—', mono: true },
    { k: '日历', v: resolved.calendar || '—', mono: true },
    { k: '数字系统', v: resolved.numberingSystem || '—', mono: true },
    { k: '时区', v: resolved.timeZone || '—', mono: true },
    { k: '小时周期', v: resolved.hourCycle || '—', mono: true },
    { k: '语言列表', v: (navigator.languages || [navigator.language]).join(', '), mono: true, wide: true },
    { k: '一周起始日', v: week ? week.firstDay : '—', mono: true },
    { k: '周末', v: week ? (week.weekend || []).join(', ') : '—', mono: true },
    { k: '最短一周天数', v: week ? week.minimalDays : '—', mono: true },
    { k: '时区偏移（当前）', v: new Date().getTimezoneOffset(), mono: true, sub: '分钟；UTC+8 记为 -480' },
    { k: 'DST 观察', v: dst, mono: true, wide: true },
  ];

  const intlCounts = [
    ['日历', countSupportedValues('calendar')],
    ['排序规则', countSupportedValues('collation')],
    ['货币', countSupportedValues('currency')],
    ['数字系统', countSupportedValues('numberingSystem')],
    ['时区', countSupportedValues('timeZone')],
    ['单位', countSupportedValues('unit')],
  ].filter(([, count]) => count !== null);

  const screenRows = [
    { k: '物理分辨率', v: `${screenInfo.width} × ${screenInfo.height}`, mono: true },
    { k: '可用区域', v: `${screenInfo.availWidth} × ${screenInfo.availHeight}`, mono: true },
    { k: '可用区域偏移', v: `${screenInfo.availLeft ?? '—'}, ${screenInfo.availTop ?? '—'}`, mono: true },
    { k: '色深', v: `${screenInfo.colorDepth}-bit`, mono: true },
    { k: '像素深度', v: `${screenInfo.pixelDepth}-bit`, mono: true },
    { k: '屏幕方向', v: screenInfo.orientation, mono: true },
    { k: '扩展桌面', v: screenInfo.isExtended === undefined ? '未知' : (screenInfo.isExtended ? '是' : '否'), mono: true },
    { k: '多屏 API', v: viewport.getScreenDetails, mono: true },
  ];

  const windowRows = [
    { k: '视口', v: viewport.inner, mono: true },
    { k: '窗口外框', v: viewport.outer, mono: true },
    { k: '设备像素比', v: viewport.dpr, mono: true, sub: 'CSS 像素 → 物理像素' },
    { k: '窗口位置', v: `${viewport.screenX}, ${viewport.screenY}`, mono: true },
    { k: 'Visual Viewport', v: viewport.visual, mono: true },
    { k: 'ScreenDetailed', v: viewport.screenDetailed, mono: true },
    { k: '触摸点', v: navigator.maxTouchPoints, mono: true },
  ];

  const html = [
    card('屏幕与窗口', kv(screenRows) + `<div class="divider"></div>` + kv(windowRows), {
      span: 6, eyebrow: 'DISPLAY GEOMETRY', sub: `${screenInfo.width}×${screenInfo.height} @ ${viewport.dpr}x`,
    }),
    card('媒体与无障碍偏好', `
      ${chips(mediaItems, { limit: 20 })}
      <p class="fineprint">这些偏好通常来自操作系统设置，可用于区分设备/用户，也可能暴露辅助功能需求。</p>
    `, { span: 6, eyebrow: 'MEDIA QUERIES' }),
    card('区域与格式化', kv(localeRows), {
      span: 7, eyebrow: 'LOCALE SURFACE', sub: resolved.locale || '',
    }),
    card('Intl 能力规模', `
      ${kv(intlCounts.map(([k, v]) => ({ k, v: fmtNum(v), mono: true })))}
      <p class="fineprint">浏览器内置的时区、日历与货币数据版本本身就是软件指纹。不同系统更新节奏会产生不同集合。</p>
    `, { span: 5, eyebrow: 'INTL DATA' }),
    card('格式样本', kv([
      { k: '完整日期', v: formats.date, wide: true },
      { k: '时间', v: formats.time, wide: true },
      { k: '日期时间', v: formats.dateTime, wide: true },
      { k: '数字', v: formats.number, mono: true },
      { k: '四位小数', v: formats.decimal, mono: true },
      { k: '货币', v: formats.currency, mono: true },
      { k: '百分比', v: formats.percent, mono: true },
      { k: '单位', v: formats.unit, mono: true },
      { k: 'Date.toString()', v: new Date().toString(), mono: true, wide: true },
    ]), { span: 7, eyebrow: 'FORMAT SAMPLES' }),
    card('时钟与计时精度', kv([
      { k: '本机时间', v: formatDateTime(), mono: true, wide: true },
      { k: 'performance.timeOrigin', v: timeOrigin, mono: true, wide: true },
      { k: 'performance.now 分辨率', v: timerPrecision, mono: true, sub: '受 Spectre 缓解影响' },
      { k: '时区', v: resolved.timeZone || '—', mono: true },
      { k: '偏移曲线', v: offsets.map((o) => `${o.month}:${o.offset}`).join(' '), mono: true, wide: true },
    ]), { span: 5, eyebrow: 'TIME BASE' }),
    `<div class="span-12">${rawBlock('原始显示 / 区域数据', {
      screen: screenInfo, viewport, media, resolved, offsets, week, formats, timerPrecision,
      intlCounts: Object.fromEntries(intlCounts),
    })}</div>`,
  ].join('');

  return {
    html,
    status: 'COMPLETE',
    facts: {
      screen: screenInfo,
      viewport,
      media,
      locale: resolved,
      offsets,
      uniqueOffsets,
      week,
      timerPrecision,
      formats,
      timezone: resolved.timeZone,
      language: resolved.locale,
    },
    raw: { screenInfo, viewport, media, resolved, offsets },
  };
}
