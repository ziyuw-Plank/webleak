/* EOC — hardware class, battery, peripherals and sensor APIs. No permission prompts. */

import {
  safe, safeAsync, val, fmtBytes, fmtPct, withTimeout,
} from '../util.js';
import {
  kv, card, chips, rawBlock, badge, meter,
} from '../ui.js';

const SENSORS = [
  'Accelerometer', 'Gyroscope', 'Magnetometer', 'LinearAccelerationSensor',
  'GravitySensor', 'AmbientLightSensor', 'AbsoluteOrientationSensor',
  'RelativeOrientationSensor',
];

function listGamepads() {
  const pads = safe(() => Array.from(navigator.getGamepads?.() || []).filter(Boolean), []);
  return pads.map((pad) => ({
    id: pad.id,
    mapping: pad.mapping,
    connected: pad.connected,
    axes: pad.axes?.length || 0,
    buttons: pad.buttons?.length || 0,
  }));
}

async function batteryInfo() {
  if (typeof navigator.getBattery !== 'function') return null;
  const battery = await withTimeout(safeAsync(() => navigator.getBattery(), null), 2500, null);
  if (!battery) return null;
  return {
    level: battery.level,
    charging: battery.charging,
    chargingTime: battery.chargingTime,
    dischargingTime: battery.dischargingTime,
  };
}

export async function collectHardware() {
  const [battery, usbDevices, serialPorts, hidDevices, bluetoothDevices, keyboardMap] = await Promise.all([
    batteryInfo(),
    withTimeout(safeAsync(() => navigator.usb?.getDevices?.(), []), 1800, []),
    withTimeout(safeAsync(() => navigator.serial?.getPorts?.(), []), 1800, []),
    withTimeout(safeAsync(() => navigator.hid?.getDevices?.(), []), 1800, []),
    withTimeout(safeAsync(() => navigator.bluetooth?.getDevices?.(), []), 1800, []),
    navigator.keyboard?.getLayoutMap
      ? withTimeout(safeAsync(() => navigator.keyboard.getLayoutMap(), null), 1800, null)
      : Promise.resolve(null),
  ]);

  const keyboard = keyboardMap ? {
    map: Object.fromEntries([...keyboardMap.entries()].slice(0, 48)),
    layout: ['KeyQ', 'KeyW', 'KeyE', 'KeyR', 'KeyT', 'KeyY', 'KeyA', 'KeyS', 'KeyD', 'KeyF', 'Semicolon', 'Quote', 'Comma', 'Period', 'Slash']
      .map((code) => `${code.replace('Key', '')}:${keyboardMap.get(code) || '?'}`).join(' '),
    count: keyboardMap.size,
  } : null;

  const usb = (usbDevices || []).map((d) => ({
    name: d.productName || 'USB 设备',
    vendor: d.manufacturerName || '',
    vid: d.vendorId,
    pid: d.productId,
  }));
  const serial = (serialPorts || []).map((p) => ({
    usbVendorId: p.getInfo?.().usbVendorId,
    usbProductId: p.getInfo?.().usbProductId,
  }));
  const hid = (hidDevices || []).map((d) => ({
    name: d.productName || 'HID 设备',
    vendor: d.vendorId,
    product: d.productId,
  }));
  const bluetooth = (bluetoothDevices || []).map((d) => d.name || '未命名蓝牙设备');
  const gamepads = listGamepads();
  const memory = safe(() => performance.memory, null);

  const rows = [
    { k: '逻辑 CPU 核心', v: navigator.hardwareConcurrency ?? '—', mono: true, sub: '浏览器可能向上取整或封顶' },
    { k: '设备内存等级', v: navigator.deviceMemory ? `${navigator.deviceMemory} GB` : '未暴露', mono: true, sub: 'Chromium 的粗略档位，非精确容量' },
    { k: 'JS 堆上限', v: memory ? fmtBytes(memory.jsHeapSizeLimit) : '未暴露', mono: true },
    { k: 'JS 堆已用', v: memory ? fmtBytes(memory.usedJSHeapSize) : '未暴露', mono: true },
    { k: '触摸点', v: navigator.maxTouchPoints ?? '—', mono: true },
    { k: '平台', v: navigator.platform || '—', mono: true },
    { k: 'UA 架构', v: navigator.userAgentData?.architecture || '—', mono: true },
  ];

  const batteryRows = battery ? [
    { k: '电量', v: fmtPct(battery.level, 0), mono: true },
    { k: '充电中', v: battery.charging ? '是' : '否', tone: battery.charging ? 'good' : 'neutral' },
    { k: '充满剩余', v: Number.isFinite(battery.chargingTime) ? `${Math.round(battery.chargingTime / 60)} 分钟` : '—', mono: true },
    { k: '耗尽剩余', v: Number.isFinite(battery.dischargingTime) ? `${Math.round(battery.dischargingTime / 60)} 分钟` : '—', mono: true },
  ] : [{ k: 'Battery API', v: '不可用或未授权', tone: 'warn', wide: true }];

  const peripheralRows = [
    { k: '游戏手柄', v: gamepads.length ? `${gamepads.length} 个` : '未连接/未暴露', mono: true, sub: gamepads.map((p) => p.id).join(' · ') },
    { k: 'USB（曾授权）', v: usb.length ? `${usb.length} 个` : '无授权设备', mono: true, sub: usb.map((d) => `${d.name}${d.vendor ? ` / ${d.vendor}` : ''}`).join(' · ') },
    { k: '串口（曾授权）', v: serial.length ? `${serial.length} 个` : '无授权端口', mono: true },
    { k: 'HID（曾授权）', v: hid.length ? `${hid.length} 个` : '无授权设备', mono: true, sub: hid.map((d) => d.name).join(' · ') },
    { k: '蓝牙（曾授权）', v: bluetooth.length ? `${bluetooth.length} 个` : '无授权设备', mono: true, sub: bluetooth.join(' · ') },
    { k: '键盘映射', v: keyboard?.layout || '未暴露', mono: true, wide: true, sub: keyboard ? `${keyboard.count} 个键码` : '' },
  ];

  const sensorSupport = SENSORS.map((name) => ({
    label: name,
    tone: typeof window[name] === 'function' ? 'on' : 'off',
  }));

  const featureItems = [
    ['Battery', typeof navigator.getBattery === 'function'],
    ['Vibration', typeof navigator.vibrate === 'function'],
    ['Bluetooth', Boolean(navigator.bluetooth)],
    ['WebUSB', Boolean(navigator.usb)],
    ['WebSerial', Boolean(navigator.serial)],
    ['WebHID', Boolean(navigator.hid)],
    ['WebNFC', Boolean(navigator.nfc)],
    ['WebXR', Boolean(navigator.xr)],
    ['Wake Lock', Boolean(navigator.wakeLock)],
    ['Gamepad', typeof navigator.getGamepads === 'function'],
    ['Geolocation', Boolean(navigator.geolocation)],
    ['Device Posture', Boolean(navigator.devicePosture)],
    ['Idle Detection', Boolean(window.IdleDetector)],
    ['Contact Picker', Boolean(navigator.contacts)],
  ].map(([label, supported]) => ({ label, tone: supported ? 'on' : 'off' }));

  const html = [
    card('计算能力', kv(rows), {
      span: 6, eyebrow: 'COMPUTE CLASS', sub: `${navigator.hardwareConcurrency ?? '?'} 核心`,
    }),
    card('电池状态', kv(batteryRows), {
      span: 6, eyebrow: 'POWER',
      sub: battery ? 'Battery Status API' : '不可用',
    }),
    card('已授权外设', `
      ${kv(peripheralRows)}
      <p class="fineprint">这些 API 只会返回曾经明确授权给本站的设备；这里没有调用任何请求权限的弹窗。曾经授权过的设备名会成为持久标识。</p>
    `, { span: 7, eyebrow: 'PERIPHERALS' }),
    card('传感器 API', `
      ${chips(sensorSupport, { limit: 12 })}
      <p class="fineprint">存在 API 不代表传感器存在；真正读取通常需要权限或用户手势。</p>
    `, { span: 5, eyebrow: 'SENSORS' }),
    card('硬件相关 API 暴露面', `
      ${chips(featureItems, { limit: 20 })}
      <p class="fineprint">浏览器允许网页“看到”的接口越多，可被探测的边界就越大。支持不代表已授权。</p>
    `, { span: 7, eyebrow: 'CAPABILITY SURFACE' }),
    card('能推断出什么', `
      <p class="bodycopy">核心数、内存档位、电池曲线、外设名称和传感器支持一起，足以把设备分到很小的集合。它们通常不会单独识别你，但会显著增强 Canvas / WebGL / 字体指纹的稳定性。</p>
      <div class="inline-note">${badge('硬件信息多为近似值', 'accent')}</div>
    `, { span: 5, eyebrow: 'INTERPRETATION', className: 'tinted' }),
    `<div class="span-12">${rawBlock('原始硬件数据', {
      battery, gamepads, usb, serial, hid, bluetooth,
      memory: memory ? { jsHeapSizeLimit: memory.jsHeapSizeLimit, totalJSHeapSize: memory.totalJSHeapSize, usedJSHeapSize: memory.usedJSHeapSize } : null,
      sensors: sensorSupport,
    })}</div>`,
  ].join('');

  return {
    html,
    status: 'COMPLETE',
    facts: {
      cores: navigator.hardwareConcurrency ?? null,
      deviceMemory: navigator.deviceMemory ?? null,
      memory: memory ? { jsHeapSizeLimit: memory.jsHeapSizeLimit, usedJSHeapSize: memory.usedJSHeapSize } : null,
      battery,
      gamepads,
      usb,
      serial,
      hid,
      bluetooth,
      sensorSupport,
      features: Object.fromEntries(featureItems.map((item) => [item.label, item.tone === 'on'])),
      keyboard,
    },
    raw: { battery, gamepads, usb, serial, hid, bluetooth, keyboard },
  };
}
