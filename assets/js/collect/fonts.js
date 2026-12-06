/* EOC — local font enumeration via canvas text metrics. */

import {
  esc, sha256Text, fmtNum, shortHash, withTimeout,
} from '../util.js';
import {
  kv, card, chips, rawBlock, badge, hashCode,
} from '../ui.js';

const LATIN = 'mmmmmmmmmmlliWQ@#0123456789';
const CJK = '永和九年岁在癸丑，暮春之初。';

const FONT_LIST = [
  // Windows / Office
  'Arial', 'Arial Black', 'Arial Narrow', 'Bahnschrift', 'Calibri', 'Cambria', 'Cambria Math',
  'Candara', 'Comic Sans MS', 'Consolas', 'Constantia', 'Corbel', 'Courier New', 'Ebrima',
  'Franklin Gothic Medium', 'Gabriola', 'Gadugi', 'Georgia', 'Impact', 'Ink Free',
  'Javanese Text', 'Leelawadee UI', 'Lucida Console', 'Lucida Sans Unicode', 'Malgun Gothic',
  'Marlett', 'Microsoft Himalaya', 'Microsoft JhengHei', 'Microsoft New Tai Lue',
  'Microsoft PhagsPa', 'Microsoft Sans Serif', 'Microsoft Tai Le', 'Microsoft YaHei',
  'Microsoft YaHei UI', 'MingLiU', 'Mongolian Baiti', 'MS Gothic', 'MV Boli', 'Nirmala UI',
  'Palatino Linotype', 'Segoe Print', 'Segoe Script', 'Segoe UI', 'SimSun', 'Sitka',
  'Sylfaen', 'Symbol', 'Tahoma', 'Times New Roman', 'Trebuchet MS', 'Verdana',
  'Webdings', 'Wingdings', 'Yu Gothic', '等线', '楷体', '仿宋', '黑体', '宋体', '新宋体',
  'Cascadia Code', 'Cascadia Mono',
  // macOS / iOS
  'American Typewriter', 'Andale Mono', 'Apple Chancery', 'Apple Color Emoji', 'Arial Hebrew',
  'Arial Rounded MT Bold', 'Avenir', 'Avenir Next', 'Baskerville', 'Big Caslon', 'Bodoni 72',
  'Bradley Hand', 'Brush Script MT', 'Chalkboard', 'Chalkduster', 'Cochin', 'Copperplate',
  'Courier', 'Didot', 'Futura', 'Geneva', 'Gill Sans', 'Helvetica', 'Helvetica Neue',
  'Herculanum', 'Hoefler Text', 'Lucida Grande', 'Luminari', 'Marker Felt', 'Menlo',
  'Monaco', 'Optima', 'Papyrus', 'Phosphate', 'Rockwell', 'San Francisco', 'SF Pro Text',
  'SF Pro Display', 'SF Mono', 'Skia', 'Snell Roundhand', 'Times', 'Trattatello', '苹方',
  '苹方-简', '华文细黑', '华文楷体', '华文宋体', '华文中宋', '华文仿宋', '冬青黑体', '娃娃体', '手札体',
  // Creative / Adobe
  'Adobe Garamond Pro', 'Minion Pro', 'Myriad Pro', 'Source Sans Pro', 'Source Serif Pro',
  // Linux / open source
  'DejaVu Sans', 'DejaVu Serif', 'DejaVu Sans Mono', 'Liberation Sans', 'Liberation Serif',
  'Liberation Mono', 'Noto Sans', 'Noto Serif', 'Noto Sans Mono', 'Noto Color Emoji',
  'Noto Sans CJK SC', 'Noto Serif CJK SC', 'Noto Sans CJK TC', 'Ubuntu', 'Ubuntu Mono',
  'Cantarell', 'FreeSans', 'FreeSerif', 'Nimbus Sans', 'Nimbus Roman', 'Bitstream Vera Sans',
  'Droid Sans', 'Droid Sans Fallback', 'Source Code Pro', 'Fira Sans', 'Fira Code',
  'JetBrains Mono', 'Open Sans', 'Roboto', 'Inter', 'WenQuanYi Zen Hei', 'WenQuanYi Micro Hei',
  '文泉驿正黑', '文泉驿微米黑', '思源黑体', '思源宋体', 'Source Han Sans SC', 'Source Han Serif SC',
  'AR PL UMing CN', 'AR PL UKai CN',
  // Present on many Linux desktops / artix-style setups
  'Instrument Sans', 'Instrument Serif', 'Adwaita Sans', 'Adwaita Mono', 'Geist', 'Geist Mono',
];

function escapeLocalName(name) {
  return String(name).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

async function fontFaceDetect() {
  if (typeof FontFace !== 'function') return { supported: false, fonts: [] };
  const found = await Promise.all(FONT_LIST.map(async (font, index) => {
    try {
      const face = new FontFace(`eoc-local-${index}`, `local("${escapeLocalName(font)}")`);
      await withTimeout(face.load(), 2400, null);
      return face.status === 'loaded' ? font : null;
    } catch {
      return null;
    }
  }));
  return { supported: true, fonts: found.filter(Boolean) };
}

async function canvasDetect() {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) return { supported: false, fonts: [] };
  const generic = ['monospace', 'serif', 'sans-serif'];
  const base = {};
  for (const family of generic) {
    ctx.font = `72px ${family}`;
    base[family] = [ctx.measureText(LATIN).width, ctx.measureText(CJK).width];
  }

  const detected = [];
  for (const font of FONT_LIST) {
    // Some fontconfig setups substitute ANY named family with sans-serif. Requiring a
    // difference from all three generic baselines avoids counting missing fonts.
    let differsFromAll = true;
    for (const family of generic) {
      ctx.font = `72px "${font.replace(/"/g, '\\"')}", ${family}`;
      const latin = ctx.measureText(LATIN).width;
      const cjk = ctx.measureText(CJK).width;
      const same = Math.abs(latin - base[family][0]) < 0.6 && Math.abs(cjk - base[family][1]) < 0.6;
      if (same) { differsFromAll = false; break; }
    }
    if (differsFromAll) detected.push(font);
  }
  return { supported: true, fonts: detected };
}

async function detectFonts() {
  const fast = await fontFaceDetect();
  if (fast.fonts.length) {
    return { ...fast, method: 'FontFace local()' };
  }
  const fallback = await canvasDetect();
  return { ...fallback, method: fallback.supported ? 'Canvas 宽度比对（受限）' : '不可用' };
}


export async function collectFonts() {
  const result = await detectFonts();
  const fonts = [...new Set(result.fonts)].sort((a, b) => a.localeCompare(b));
  const hash = await sha256Text(fonts.join('|'));
  const total = FONT_LIST.length;
  const count = fonts.length;

  const specimens = fonts.slice(0, 14).map((font) => `
    <div class="specimen" style="font-family:'${esc(font)}', sans-serif">
      <span>Aa 汉字 0123 / 龍</span>
      <em>${esc(font)}</em>
    </div>`).join('');

  const html = [
    card('已安装字体', `
      <div class="big-number">${fmtNum(count)}<small>/ ${fmtNum(total)} 个探测项</small></div>
      <div class="inline-note">${badge(count ? '字体列表可枚举' : '未检测到列表内字体', count ? 'warn' : 'neutral')}</div>
      ${chips(fonts, { limit: 48, empty: '未检测到列表内字体' })}
      <p class="fineprint">检测方式：${esc(result.method || '—')}。只能发现列表内、且未被隐私机制隐藏的字体。部分浏览器会限制本地字体枚举。</p>
    `, { span: 8, eyebrow: 'LOCAL FONTS', sub: `${count} detected` }),
    card('字体列表哈希', `
      ${kv([
        { k: '字体数量', v: fmtNum(count), mono: true },
        { k: '列表 SHA-256', html: hashCode(hash, 18, 12), wide: true },
        { k: '检测方式', v: result.method || '—', mono: true, wide: true },
        { k: '探测字符串', v: `${LATIN.length} Latin + ${CJK.length} CJK`, mono: true, wide: true },
        { k: '检测能力', v: result.supported ? '可用' : '不可用', tone: result.supported ? 'neutral' : 'warn' },
      ])}
      ${hashCode(hash, 8, 8)}
    `, { span: 4, eyebrow: 'FONT HASH' }),
    card('字体样本', `
      <div class="specimens">${specimens || '<span class="muted">没有可展示的本地字体</span>'}</div>
      <p class="fineprint">这些字形由你本机的字体栅格化。字体版本、hinting 与抗锯齿也会影响 Canvas 指纹。</p>
    `, { span: 7, eyebrow: 'SPECIMENS' }),
    card('为什么字体是强指纹', `
      <p class="bodycopy">系统语言、Office 安装、设计软件、Linux 发行版和容器镜像都会留下不同的字体集合。它不需要任何权限，且通常比 UA 稳定得多。</p>
      <div class="inline-note">${badge('浏览器能枚举的字体通常足以区分平台与工作环境', 'warn')}</div>
      <p class="fineprint">Safari 倾向于只暴露部分字体；Firefox 的 resistFingerprinting 会限制字体枚举；Brave 可能对字体做随机化。</p>
    `, { span: 5, eyebrow: 'INTERPRETATION', className: 'tinted' }),
    `<div class="span-12">${rawBlock('原始字体数据', { detected: fonts, totalProbed: total, hash })}</div>`,
  ].join('');

  return {
    html,
    status: 'COMPLETE',
    facts: { fonts, count, hash, totalProbed: total, method: result.method },
    raw: { fonts, hash, method: result.method },
  };
}
