/* EOC — permissions, API surface, and explicitly user-triggered reads. */

import {
  esc, safe, safeAsync, withTimeout, truncate,
} from '../util.js';
import {
  kv, card, chips, rawBlock, badge, statusDot, toast,
} from '../ui.js';

const PERMISSIONS = [
  ['geolocation', '地理位置'],
  ['notifications', '通知'],
  ['camera', '摄像头'],
  ['microphone', '麦克风'],
  ['clipboard-read', '读取剪贴板'],
  ['clipboard-write', '写入剪贴板'],
  ['midi', 'MIDI'],
  ['background-sync', '后台同步'],
  ['persistent-storage', '持久化存储'],
  ['push', '推送'],
  ['screen-wake-lock', '屏幕常亮'],
  ['accelerometer', '加速度计'],
  ['gyroscope', '陀螺仪'],
  ['magnetometer', '磁力计'],
  ['ambient-light-sensor', '环境光'],
  ['payment-handler', '支付处理'],
  ['storage-access', '存储访问'],
  ['window-management', '窗口管理'],
  ['local-fonts', '本地字体'],
  ['idle-detection', '空闲检测'],
  ['speaker-selection', '扬声器选择'],
  ['bluetooth', '蓝牙'],
  ['usb', 'USB'],
  ['serial', '串口'],
  ['hid', 'HID'],
  ['display-capture', '屏幕捕获'],
  ['fullscreen', '全屏'],
  ['gamepad', '游戏手柄'],
];

const FEATURE_GROUPS = [
  ['硬件 / 系统', [
    ['getBattery', () => typeof navigator.getBattery === 'function'],
    ['Vibration', () => typeof navigator.vibrate === 'function'],
    ['Bluetooth', () => Boolean(navigator.bluetooth)],
    ['WebUSB', () => Boolean(navigator.usb)],
    ['WebSerial', () => Boolean(navigator.serial)],
    ['WebHID', () => Boolean(navigator.hid)],
    ['WebNFC', () => Boolean(navigator.nfc)],
    ['WebXR', () => Boolean(navigator.xr)],
    ['Wake Lock', () => Boolean(navigator.wakeLock)],
    ['Gamepad', () => typeof navigator.getGamepads === 'function'],
    ['Device Posture', () => Boolean(navigator.devicePosture)],
  ]],
  ['媒体 / 音频', [
    ['mediaDevices', () => Boolean(navigator.mediaDevices)],
    ['getUserMedia', () => typeof navigator.mediaDevices?.getUserMedia === 'function'],
    ['MediaRecorder', () => typeof MediaRecorder === 'function'],
    ['WebCodecs', () => Boolean(window.VideoEncoder) || Boolean(window.AudioDecoder)],
    ['SpeechSynthesis', () => 'speechSynthesis' in window],
    ['SpeechRecognition', () => Boolean(window.SpeechRecognition || window.webkitSpeechRecognition)],
    ['Web MIDI', () => typeof navigator.requestMIDIAccess === 'function'],
    ['AudioWorklet', () => Boolean(window.AudioWorkletNode)],
  ]],
  ['图形', [
    ['WebGL2', () => Boolean(window.WebGL2RenderingContext)],
    ['WebGPU', () => Boolean(navigator.gpu)],
    ['OffscreenCanvas', () => typeof OffscreenCanvas === 'function'],
    ['ImageDecoder', () => Boolean(window.ImageDecoder)],
    ['createImageBitmap', () => typeof createImageBitmap === 'function'],
    ['WebGL debug renderer', () => {
      try {
        const gl = document.createElement('canvas').getContext('webgl');
        return Boolean(gl?.getExtension('WEBGL_debug_renderer_info'));
      } catch { return false; }
    }],
  ]],
  ['存储 / 文件', [
    ['IndexedDB', () => 'indexedDB' in window],
    ['CacheStorage', () => typeof caches !== 'undefined'],
    ['StorageManager', () => Boolean(navigator.storage)],
    ['CookieStore', () => Boolean(navigator.cookieStore)],
    ['OPFS', () => typeof navigator.storage?.getDirectory === 'function'],
    ['File System Access', () => typeof window.showOpenFilePicker === 'function'],
    ['FileSystemObserver', () => Boolean(window.FileSystemObserver)],
    ['Local Font Access', () => typeof window.queryLocalFonts === 'function'],
  ]],
  ['网络', [
    ['RTCPeerConnection', () => Boolean(window.RTCPeerConnection)],
    ['WebSocket', () => typeof WebSocket === 'function'],
    ['WebTransport', () => Boolean(window.WebTransport)],
    ['BroadcastChannel', () => typeof BroadcastChannel === 'function'],
    ['SharedWorker', () => typeof SharedWorker === 'function'],
    ['ServiceWorker', () => Boolean(navigator.serviceWorker)],
    ['fetch', () => typeof fetch === 'function'],
    ['sendBeacon', () => typeof navigator.sendBeacon === 'function'],
  ]],
  ['输入', [
    ['Keyboard API', () => Boolean(navigator.keyboard)],
    ['VirtualKeyboard', () => Boolean(navigator.virtualKeyboard)],
    ['PointerEvent', () => typeof PointerEvent === 'function'],
    ['TouchEvent', () => 'ontouchstart' in window],
    ['GamepadEvent', () => typeof GamepadEvent === 'function'],
    ['Clipboard', () => Boolean(navigator.clipboard)],
  ]],
  ['身份 / 隐私', [
    ['Permissions', () => Boolean(navigator.permissions)],
    ['Notification', () => 'Notification' in window],
    ['Share', () => typeof navigator.share === 'function'],
    ['Contact Picker', () => Boolean(navigator.contacts)],
    ['IdleDetector', () => Boolean(window.IdleDetector)],
    ['ScreenDetails', () => typeof window.getScreenDetails === 'function'],
    ['GPC', () => Boolean(navigator.globalPrivacyControl)],
    ['DNT', () => Boolean(navigator.doNotTrack || window.doNotTrack)],
  ]],
  ['支付 / 凭据', [
    ['PaymentRequest', () => typeof PaymentRequest === 'function'],
    ['Credential Management', () => Boolean(navigator.credentials)],
    ['WebAuthn', () => typeof PublicKeyCredential === 'function'],
    ['Digital Credentials', () => Boolean(navigator.credentials?.get)],
  ]],
];

function labelForState(state) {
  return {
    granted: '已授予',
    denied: '已拒绝',
    prompt: '将询问',
    unsupported: '不支持',
  }[state] || state;
}

function toneForState(state) {
  return {
    granted: 'warn',
    denied: 'good',
    prompt: 'accent',
    unsupported: 'off',
  }[state] || 'neutral';
}

async function queryPermissions() {
  if (!navigator.permissions?.query) {
    return PERMISSIONS.map(([name, label]) => ({ name, label, state: 'unsupported' }));
  }
  const results = await Promise.all(PERMISSIONS.map(async ([name, label]) => {
    try {
      const status = await withTimeout(navigator.permissions.query({ name }), 1200, null);
      return { name, label, state: status?.state || 'unsupported' };
    } catch {
      return { name, label, state: 'unsupported' };
    }
  }));
  if ('Notification' in window) {
    const notif = results.find((item) => item.name === 'notifications');
    if (notif) {
      const map = { granted: 'granted', denied: 'denied', default: 'prompt' };
      notif.state = map[Notification.permission] || notif.state;
    }
  }
  return results;
}

function featureMatrix() {
  return FEATURE_GROUPS.map(([group, items]) => {
    const features = items.map(([label, test]) => ({
      label,
      supported: Boolean(safe(test, false)),
    }));
    return { group, features, supported: features.filter((f) => f.supported).length };
  });
}

function matrixHTML(groups) {
  return groups.map(({ group, features, supported }) => `
    <div class="cap-group">
      <div class="cap-head"><span>${esc(group)}</span><small>${supported}/${features.length}</small></div>
      <div class="cap-grid">
        ${features.map((f) => `<span class="cap-item">${statusDot(f.supported ? 'on' : 'off')}${esc(f.label)}</span>`).join('')}
      </div>
    </div>`).join('');
}

function permissionGridHTML(perms) {
  return `
    <div class="perm-grid">
      ${perms.map((p) => `
        <div class="perm-item tone-${toneForState(p.state)}">
          ${statusDot(toneForState(p.state))}
          <div><span>${esc(p.label)}</span><small>${esc(labelForState(p.state))}</small></div>
        </div>`).join('')}
    </div>`;
}

function wireAdvanced(root) {
  const output = root.querySelector('[data-role="adv-out"]');
  const setOut = (html) => { if (output) output.innerHTML = html; };

  root.querySelector('[data-action="geo"]')?.addEventListener('click', (event) => {
    const button = event.currentTarget;
    if (!navigator.geolocation) {
      setOut(`<div class="adv-result bad">此浏览器不支持 Geolocation。</div>`);
      return;
    }
    button.disabled = true;
    button.textContent = '等待授权…';
    setOut(`<div class="adv-result">正在请求地理位置权限…</div>`);
    navigator.geolocation.getCurrentPosition((position) => {
      const { latitude, longitude, accuracy, altitude, altitudeAccuracy, heading, speed } = position.coords;
      setOut(`
        <div class="adv-result">
          <div class="adv-title">位置已读取（仅显示在此页面）</div>
          ${kv([
            { k: '纬度', v: latitude, mono: true },
            { k: '经度', v: longitude, mono: true },
            { k: '精度', v: `${Math.round(accuracy)} m`, mono: true },
            { k: '海拔', v: altitude === null ? '—' : `${altitude.toFixed(1)} m`, mono: true },
            { k: '方向 / 速度', v: `${heading === null ? '—' : `${heading}°`} / ${speed === null ? '—' : `${speed} m/s`}`, mono: true },
            { k: '时间戳', v: new Date(position.timestamp).toLocaleString(), mono: true },
          ])}
        </div>`);
      toast('位置只显示在本页，没有上传');
    }, (error) => {
      const messages = {
        1: '用户拒绝了权限',
        2: '位置不可用',
        3: '请求超时',
      };
      setOut(`<div class="adv-result bad">${esc(messages[error.code] || '定位失败')}（code ${error.code}）</div>`);
    }, { enableHighAccuracy: false, timeout: 12000, maximumAge: 0 });
    const restore = () => { button.disabled = false; button.textContent = '读取地理位置'; };
    setTimeout(restore, 12500);
  });

  root.querySelector('[data-action="clipboard"]')?.addEventListener('click', async (event) => {
    const button = event.currentTarget;
    if (!navigator.clipboard?.readText) {
      setOut(`<div class="adv-result bad">此浏览器不支持读取剪贴板。</div>`);
      return;
    }
    button.disabled = true;
    button.textContent = '等待授权…';
    setOut(`<div class="adv-result">正在请求剪贴板读取权限…</div>`);
    try {
      const text = await navigator.clipboard.readText();
      setOut(`
        <div class="adv-result">
          <div class="adv-title">剪贴板内容（仅显示在此页面）</div>
          <div class="clipboard-preview">${text ? esc(truncate(text, 700)) : '<span class="muted">剪贴板为空</span>'}</div>
          <div class="fineprint">${text.length.toLocaleString()} 个字符；仅取前 700 个字符显示，没有写入日志或网络。</div>
        </div>`);
      toast('剪贴板内容未离开页面');
    } catch (error) {
      setOut(`<div class="adv-result bad">读取失败：${esc(error?.name || error?.message || '权限被拒绝')}</div>`);
    } finally {
      button.disabled = false;
      button.textContent = '读取剪贴板';
    }
  });
}

export async function collectPermissions() {
  const perms = await queryPermissions();
  const groups = featureMatrix();
  const counts = {
    granted: perms.filter((p) => p.state === 'granted').length,
    prompt: perms.filter((p) => p.state === 'prompt').length,
    denied: perms.filter((p) => p.state === 'denied').length,
    unsupported: perms.filter((p) => p.state === 'unsupported').length,
  };
  const totalSupported = groups.reduce((sum, g) => sum + g.supported, 0);

  const html = [
    card('权限状态', `
      <div class="perm-summary">
        ${badge(`${counts.granted} 已授予`, 'warn')}
        ${badge(`${counts.prompt} 将询问`, 'accent')}
        ${badge(`${counts.denied} 已拒绝`, 'good')}
        ${badge(`${counts.unsupported} 不支持`, 'off')}
      </div>
      ${permissionGridHTML(perms)}
      <p class="fineprint">可以查询权限状态本身就是指纹的一部分；已授予的权限往往意味着过去的使用历史。</p>
    `, { span: 7, eyebrow: 'PERMISSION STATES', sub: `${counts.granted} granted` }),
    card('手动触发的高级读取', `
      <p class="bodycopy">下面两个按钮只有在你点击后才会请求权限。结果只显示在本页，不写入 Cookie，也不发送到网络。</p>
      <div class="adv-actions">
        <button type="button" class="btn small" data-action="geo">读取地理位置</button>
        <button type="button" class="btn small" data-action="clipboard">读取剪贴板</button>
      </div>
      <div data-role="adv-out"><div class="adv-result muted">尚未请求任何高级权限。</div></div>
      <p class="fineprint">地理位置精度取决于系统定位服务；剪贴板可能会触发浏览器自己的权限提示。</p>
    `, { span: 5, eyebrow: 'USER-INITIATED', className: 'tinted' }),
    card('API 暴露面', `
      <div class="cap-groups">${matrixHTML(groups)}</div>
      <p class="fineprint">共探测 ${groups.reduce((sum, g) => sum + g.features.length, 0)} 个 API，其中 ${totalSupported} 个可用。API 存在不代表已授权，但会扩大可探测边界。</p>
    `, { span: 12, eyebrow: 'FEATURE DETECTION' }),
    `<div class="span-12">${rawBlock('原始权限数据', { permissions: perms, counts, groups })}</div>`,
  ].join('');

  return {
    html,
    status: 'COMPLETE',
    facts: {
      permissions: Object.fromEntries(perms.map((p) => [p.name, p.state])),
      permissionCounts: counts,
      featureGroups: groups,
      totalSupported,
    },
    raw: { perms, groups },
    after(root) {
      wireAdvanced(root);
    },
  };
}
