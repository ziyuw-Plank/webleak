/* EOC — Web Audio fingerprint, speech voices and media capability surface. */

import {
  esc, safe, safeAsync, sha256Bytes, sha256Text, fmtNum, withTimeout, sleep,
} from '../util.js';
import {
  kv, card, chips, rawBlock, badge, hashCode, copyButton,
} from '../ui.js';

async function renderOffline(OfflineCtx) {
  const sampleRate = 44100;
  const length = Math.floor(sampleRate * 0.5);
  const ctx = new OfflineCtx(1, length, sampleRate);
  const osc = ctx.createOscillator();
  osc.type = 'triangle';
  osc.frequency.value = 10000;
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -50;
  comp.knee.value = 40;
  comp.ratio.value = 12;
  comp.attack.value = 0;
  comp.release.value = 0.25;
  osc.connect(comp);
  comp.connect(ctx.destination);
  osc.start(0);
  const buffer = await ctx.startRendering();
  const data = buffer.getChannelData(0);
  const bytes = new Uint8Array(data.buffer.slice(0));
  let sum = 0;
  let peak = 0;
  for (let i = 0; i < data.length; i += 1) {
    const v = Math.abs(data[i]);
    sum += v;
    if (v > peak) peak = v;
  }
  return {
    hash: await sha256Bytes(bytes),
    sum,
    peak,
    length,
    sampleRate,
    data,
  };
}

async function audioFingerprint() {
  const OfflineCtx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  if (!OfflineCtx) return { supported: false, reason: 'OfflineAudioContext 不可用' };
  try {
    const first = await withTimeout(renderOffline(OfflineCtx), 8000, null);
    if (!first) return { supported: false, reason: '离线音频渲染超时' };
    const second = await withTimeout(renderOffline(OfflineCtx), 8000, null);
    return {
      supported: true,
      hash: first.hash,
      secondHash: second?.hash || null,
      stable: first.hash === second?.hash,
      sum: first.sum,
      peak: first.peak,
      sampleRate: first.sampleRate,
      length: first.length,
      data: first.data,
    };
  } catch (error) {
    return { supported: false, reason: String(error?.message || error) };
  }
}

function audioContextInfo() {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return { supported: false };
  let ctx = null;
  try {
    ctx = new Ctx();
    const info = {
      supported: true,
      state: ctx.state,
      sampleRate: ctx.sampleRate,
      maxChannelCount: safe(() => ctx.destination.maxChannelCount, null),
      baseLatency: safe(() => ctx.baseLatency, null),
      outputLatency: safe(() => ctx.outputLatency, null),
    };
    ctx.close?.();
    return info;
  } catch (error) {
    try { ctx?.close?.(); } catch { /* ignore */ }
    return { supported: false, reason: String(error?.message || error) };
  }
}

async function voicesInfo() {
  if (!('speechSynthesis' in window)) return { supported: false, voices: [] };
  let voices = safe(() => speechSynthesis.getVoices(), []);
  if (!voices.length) {
    await Promise.race([
      new Promise((resolve) => {
        const handler = () => { speechSynthesis.removeEventListener('voiceschanged', handler); resolve(); };
        speechSynthesis.addEventListener('voiceschanged', handler, { once: true });
      }),
      sleep(1600),
    ]);
    voices = safe(() => speechSynthesis.getVoices(), []);
  }
  const list = (voices || []).map((v) => ({
    name: v.name,
    lang: v.lang,
    localService: v.localService,
    default: v.default,
  }));
  const hash = await sha256Text(list.map((v) => `${v.name}|${v.lang}|${v.localService}`).join(';'));
  return { supported: true, voices: list, hash };
}

async function mediaInfo() {
  if (!navigator.mediaDevices) return { supported: false, devices: [], constraints: [] };
  const devices = await withTimeout(safeAsync(() => navigator.mediaDevices.enumerateDevices(), []), 3000, []);
  const constraints = safe(() => Object.keys(navigator.mediaDevices.getSupportedConstraints() || {}), []);
  const counts = {};
  for (const device of devices) counts[device.kind] = (counts[device.kind] || 0) + 1;
  return {
    supported: true,
    devices: devices.map((d) => ({ kind: d.kind, label: d.label, deviceId: d.deviceId ? 'present' : 'empty', groupId: d.groupId ? 'present' : 'empty' })),
    counts,
    constraints,
  };
}

function codecSupport() {
  const audio = document.createElement('audio');
  const video = document.createElement('video');
  const canPlay = (el, type) => safe(() => el.canPlayType(type) || 'no', 'no');
  const playTypes = [
    ['MP3', audio, 'audio/mpeg'],
    ['AAC', audio, 'audio/aac'],
    ['FLAC', audio, 'audio/flac'],
    ['Opus', audio, 'audio/ogg; codecs="opus"'],
    ['H.264', video, 'video/mp4; codecs="avc1.640028"'],
    ['HEVC', video, 'video/mp4; codecs="hvc1"'],
    ['VP9', video, 'video/webm; codecs="vp9"'],
    ['AV1', video, 'video/mp4; codecs="av01.0.08M.08"'],
  ].map(([label, el, type]) => ({ label, value: canPlay(el, type), type }));

  const recorderTypes = [
    'video/webm', 'video/webm;codecs=vp8', 'video/webm;codecs=vp9',
    'video/webm;codecs=h264', 'video/mp4', 'video/mp4;codecs=avc1',
    'audio/webm', 'audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4',
  ].map((type) => ({ type, supported: safe(() => MediaRecorder.isTypeSupported(type), false) }));

  return { playTypes, recorderTypes, hasMediaRecorder: typeof MediaRecorder === 'function' };
}

async function decodingSupport() {
  if (!navigator.mediaCapabilities?.decodingInfo) return [];
  const configs = [
    ['H.264 1080p', { type: 'file', video: { contentType: 'video/mp4; codecs="avc1.640028"', width: 1920, height: 1080, bitrate: 4_000_000, framerate: 30 } }],
    ['VP9 1080p', { type: 'file', video: { contentType: 'video/webm; codecs="vp9"', width: 1920, height: 1080, bitrate: 4_000_000, framerate: 30 } }],
    ['AV1 1080p', { type: 'file', video: { contentType: 'video/mp4; codecs="av01.0.08M.08"', width: 1920, height: 1080, bitrate: 4_000_000, framerate: 30 } }],
    ['Opus 48k', { type: 'file', audio: { contentType: 'audio/webm; codecs="opus"', channels: 2, bitrate: 128000, samplerate: 48000 } }],
  ];
  const out = [];
  for (const [label, config] of configs) {
    const info = await withTimeout(safeAsync(() => navigator.mediaCapabilities.decodingInfo(config), null), 1500, null);
    if (info) out.push({ label, supported: info.supported, smooth: info.smooth, powerEfficient: info.powerEfficient });
  }
  return out;
}

function drawWave(canvas, data) {
  if (!canvas || !data) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const rect = canvas.getBoundingClientRect();
  const width = Math.max(320, rect.width || 800);
  const height = 110;
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, width, height);
  ctx.strokeStyle = 'rgba(11, 11, 11, 0.12)';
  ctx.lineWidth = 1;
  for (let y = 10; y < height; y += 20) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
    ctx.stroke();
  }
  ctx.strokeStyle = '#df1f16';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  const step = Math.max(1, Math.floor(data.length / width));
  for (let x = 0; x < width; x += 1) {
    const v = data[x * step] || 0;
    const y = height / 2 + v * height * 0.42;
    if (x === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
  ctx.fillStyle = 'rgba(11, 11, 11, 0.62)';
  ctx.font = '11px ui-monospace, monospace';
  ctx.fillText('OFFLINE AUDIO BUFFER / 0.5s', 10, 18);
}

export async function collectAudio() {
  const [audioFp, voices, media, decodings] = await Promise.all([
    audioFingerprint(),
    voicesInfo(),
    mediaInfo(),
    decodingSupport(),
  ]);
  const ctxInfo = audioContextInfo();
  const codecs = codecSupport();

  const audioRows = [
    { k: '采样率', v: audioFp.sampleRate ? `${fmtNum(audioFp.sampleRate)} Hz` : (ctxInfo.sampleRate ? `${fmtNum(ctxInfo.sampleRate)} Hz` : '—'), mono: true },
    { k: 'AudioContext 状态', v: ctxInfo.state || '—', mono: true },
    { k: '最大声道', v: ctxInfo.maxChannelCount ?? '—', mono: true },
    { k: 'baseLatency', v: ctxInfo.baseLatency !== undefined && ctxInfo.baseLatency !== null ? `${(ctxInfo.baseLatency * 1000).toFixed(2)} ms` : '—', mono: true },
    { k: 'outputLatency', v: ctxInfo.outputLatency !== undefined && ctxInfo.outputLatency !== null ? `${(ctxInfo.outputLatency * 1000).toFixed(2)} ms` : '—', mono: true },
    { k: '指纹哈希', html: audioFp.hash ? hashCode(audioFp.hash, 18, 12) : '不可用', wide: true },
    { k: '两次渲染一致', v: audioFp.supported ? (audioFp.stable ? '是' : '否') : '—', tone: audioFp.supported && !audioFp.stable ? 'good' : 'neutral' },
    { k: '缓冲峰值', v: audioFp.peak !== undefined ? audioFp.peak.toFixed(6) : '—', mono: true },
  ];

  const voiceRows = [
    { k: '语音数量', v: voices.voices.length, mono: true },
    { k: '语言数量', v: new Set(voices.voices.map((v) => v.lang)).size, mono: true },
    { k: '本地语音', v: voices.voices.filter((v) => v.localService).length, mono: true },
    { k: '远程语音', v: voices.voices.filter((v) => !v.localService).length, mono: true },
    { k: '语音列表哈希', v: voices.hash ? shortHashSafe(voices.hash) : '—', mono: true, wide: true },
  ];

  const deviceRows = [
    { k: '音频输入', v: media.counts?.audioinput ?? 0, mono: true },
    { k: '音频输出', v: media.counts?.audiooutput ?? 0, mono: true },
    { k: '摄像头', v: media.counts?.videoinput ?? 0, mono: true },
    { k: '设备标签可读', v: (media.devices || []).some((d) => d.label) ? '是（曾授权）' : '否（权限保护）', tone: (media.devices || []).some((d) => d.label) ? 'warn' : 'good' },
    { k: '支持约束', v: media.constraints?.length ?? 0, mono: true, sub: (media.constraints || []).slice(0, 14).join(', ') },
  ];

  const codecItems = codecs.playTypes.map((item) => ({
    label: `${item.label}: ${item.value === 'no' ? '×' : item.value}`,
    tone: item.value === 'no' ? 'off' : 'on',
    title: item.type,
  }));
  const recorderItems = codecs.recorderTypes.map((item) => ({
    label: `${item.type} ${item.supported ? '✓' : '×'}`,
    tone: item.supported ? 'on' : 'off',
  }));
  const decodingItems = decodings.map((item) => ({
    label: `${item.label} ${item.supported ? '✓' : '×'}${item.smooth ? ' / smooth' : ''}${item.powerEfficient ? ' / low-power' : ''}`,
    tone: item.supported ? 'on' : 'off',
  }));

  const html = [
    card('Web Audio 指纹', `
      <canvas class="wave-canvas" data-role="audio-wave" aria-label="离线音频指纹波形"></canvas>
      ${kv(audioRows)}
      ${audioFp.hash ? `<div class="inline-note">${copyButton(audioFp.hash, '复制音频哈希')}</div>` : ''}
      <p class="fineprint">使用 OfflineAudioContext 渲染振荡器与压缩器曲线。不同音频栈、重采样器和 CPU 浮点实现会产生细微差异。</p>
    `, { span: 7, eyebrow: 'AUDIO FINGERPRINT', sub: audioFp.supported ? 'offline render' : 'unavailable' }),
    card('语音合成列表', `
      ${kv(voiceRows)}
      ${chips((voices.voices || []).map((v) => ({
        label: `${v.name} (${v.lang})${v.default ? ' ★' : ''}`,
        tone: v.localService ? 'neutral' : 'accent',
        title: v.localService ? '本地语音' : '远程语音',
      })), { limit: 24, empty: '浏览器未暴露语音列表' })}
      <p class="fineprint">语音包名称会暴露系统语言、区域和安装的语音。Firefox / Safari 往往提供不同规模的列表。</p>
    `, { span: 5, eyebrow: 'TTS VOICES' }),
    card('媒体设备', `
      ${kv(deviceRows)}
      ${chips((media.devices || []).map((d) => ({
        label: d.label || `${d.kind}（标签受保护）`,
        tone: d.label ? 'warn' : 'off',
      })), { limit: 20 })}
      <p class="fineprint">未授权时浏览器仍会返回设备数量，但标签为空；一旦曾经授权麦克风/摄像头，设备名称就会暴露。</p>
    `, { span: 7, eyebrow: 'MEDIA DEVICES' }),
    card('媒体能力', `
      <div class="sub-label">canPlayType</div>
      ${chips(codecItems, { limit: 12 })}
      <div class="sub-label">MediaRecorder</div>
      ${chips(recorderItems, { limit: 12 })}
      <div class="sub-label">MediaCapabilities</div>
      ${chips(decodingItems, { limit: 12, empty: '不可用' })}
      <p class="fineprint">编解码器支持取决于浏览器、操作系统、GPU 与已安装的媒体组件。它也是稳定的设备分类信号。</p>
    `, { span: 5, eyebrow: 'CODECS' }),
    card('音频与硬件的关系', `
      <p class="bodycopy">音频指纹不依赖“录音”，它只利用浏览器内置的音频处理图。采样率、声道上限与延迟则来自音频驱动。语音列表进一步暴露系统区域设置。</p>
      <div class="inline-note">${badge(audioFp.stable ? '音频输出稳定：可哈希' : '音频输出有噪声/随机化', audioFp.stable ? 'warn' : 'good')}</div>
    `, { span: 7, eyebrow: 'INTERPRETATION', className: 'tinted' }),
    card('媒体 API 暴露面', `
      ${chips([
        ['getUserMedia', Boolean(navigator.mediaDevices?.getUserMedia)],
        ['enumerateDevices', Boolean(navigator.mediaDevices?.enumerateDevices)],
        ['MediaRecorder', typeof MediaRecorder === 'function'],
        ['MediaCapabilities', Boolean(navigator.mediaCapabilities)],
        ['WebCodecs', Boolean(window.VideoEncoder) || Boolean(window.AudioDecoder)],
        ['SpeechSynthesis', 'speechSynthesis' in window],
        ['SpeechRecognition', Boolean(window.SpeechRecognition || window.webkitSpeechRecognition)],
        ['AudioWorklet', Boolean(window.AudioWorkletNode)],
        ['MIDI', Boolean(navigator.requestMIDIAccess)],
      ].map(([label, supported]) => ({ label, tone: supported ? 'on' : 'off' })), { limit: 12 })}
    `, { span: 5, eyebrow: 'API SURFACE' }),
    `<div class="span-12">${rawBlock('原始音频 / 媒体数据', {
      audio: audioFp.supported ? {
        hash: audioFp.hash, secondHash: audioFp.secondHash, stable: audioFp.stable,
        sum: audioFp.sum, peak: audioFp.peak, sampleRate: audioFp.sampleRate, length: audioFp.length,
      } : audioFp,
      context: ctxInfo,
      voices,
      media,
      codecs,
      decodings,
    })}</div>`,
  ].join('');

  return {
    html,
    status: 'COMPLETE',
    facts: {
      audioHash: audioFp.hash || null,
      audioStable: Boolean(audioFp.stable),
      audioSampleRate: audioFp.sampleRate || ctxInfo.sampleRate || null,
      voiceCount: voices.voices.length,
      voiceHash: voices.hash || null,
      voices: voices.voices,
      mediaDeviceCounts: media.counts || {},
      mediaLabelsExposed: (media.devices || []).some((d) => d.label),
      codecPlay: codecs.playTypes,
      mediaRecorder: codecs.hasMediaRecorder,
      decodings,
    },
    raw: {
      audio: audioFp.supported ? { ...audioFp, data: undefined } : audioFp,
      context: ctxInfo, voices, media, codecs, decodings,
    },
    after(root) {
      drawWave(root.querySelector('[data-role="audio-wave"]'), audioFp.data);
    },
  };
}

function shortHashSafe(hash) {
  return hash ? `${hash.slice(0, 14)}…${hash.slice(-8)}` : '—';
}
