/* EOC — Canvas / WebGL / WebGPU rendering fingerprints. Everything is hashed locally. */

import {
  esc, safe, safeAsync, sha256Bytes, sha256Text, shortHash, withTimeout, fmtNum,
} from '../util.js';
import {
  kv, card, chips, rawBlock, badge, hashCode, copyButton,
} from '../ui.js';

const W = 420;
const H = 150;

function paintCanvas(ctx) {
  ctx.save();
  ctx.fillStyle = '#f3efe4';
  ctx.fillRect(0, 0, W, H);

  const grad = ctx.createLinearGradient(0, 0, W, H);
  grad.addColorStop(0, '#ff6a3d');
  grad.addColorStop(0.48, '#45d6ff');
  grad.addColorStop(1, '#8dff6a');
  ctx.fillStyle = grad;
  ctx.globalAlpha = 0.72;
  ctx.fillRect(0, 0, W, 58);
  ctx.globalAlpha = 1;

  ctx.fillStyle = '#081018';
  ctx.font = '700 24px Arial, "Helvetica Neue", sans-serif';
  ctx.fillText('EOC 指纹 / 0123456789', 18, 38);

  ctx.font = '16px Georgia, "Times New Roman", serif';
  ctx.fillText('mmmmmmmmmmlli — 永和九年，岁在癸丑', 18, 67);

  ctx.font = '22px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif';
  ctx.fillText('♠♥♦♣ 🜁🜂🜃🜄 🜔🜍', 18, 98);

  ctx.globalCompositeOperation = 'multiply';
  for (let i = 0; i < 7; i += 1) {
    ctx.beginPath();
    ctx.fillStyle = `rgba(${30 + i * 18}, ${90 + i * 7}, ${180 - i * 16}, 0.36)`;
    ctx.arc(40 + i * 49, 127, 18 + (i % 4) * 7, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.globalCompositeOperation = 'source-over';
  ctx.strokeStyle = 'rgba(4, 12, 18, 0.62)';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(0, 142);
  for (let x = 0; x <= W; x += 14) {
    ctx.lineTo(x, 142 - Math.sin(x / 19) * 9 - (x % 29) * 0.18);
  }
  ctx.stroke();

  ctx.fillStyle = 'rgba(8, 16, 24, 0.75)';
  ctx.font = '11px monospace';
  ctx.fillText('canvas-fp // eoc', 310, 76);
  ctx.restore();
}

function makeCanvas(draw) {
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas 2D unavailable');
  draw(ctx);
  return canvas;
}

async function canvasProbe() {
  const runs = [];
  let first = null;
  for (let i = 0; i < 3; i += 1) {
    const canvas = makeCanvas(paintCanvas);
    const data = canvas.getContext('2d').getImageData(0, 0, W, H).data;
    const hash = await sha256Bytes(new Uint8Array(data.buffer));
    runs.push(hash);
    if (!first) first = canvas;
  }
  const stable = new Set(runs).size === 1;
  const dataUrl = first.toDataURL('image/png');

  let offscreen = null;
  if (typeof OffscreenCanvas === 'function') {
    try {
      const off = new OffscreenCanvas(W, H);
      const ctx = off.getContext('2d', { willReadFrequently: true });
      paintCanvas(ctx);
      const data = ctx.getImageData(0, 0, W, H).data;
      offscreen = {
        hash: await sha256Bytes(new Uint8Array(data.buffer)),
        supported: true,
      };
    } catch {
      offscreen = { supported: false, hash: null };
    }
  }

  return {
    hash: runs[0],
    hashes: runs,
    stable,
    dataUrl,
    dataUrlLength: dataUrl.length,
    offscreen,
    offscreenMatch: Boolean(offscreen?.hash) && offscreen.hash === runs[0],
  };
}

function compileShader(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw new Error(`Shader compile failed: ${log}`);
  }
  return shader;
}

async function webglProbe() {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 160;
  const gl = canvas.getContext('webgl2', {
    antialias: false,
    depth: false,
    preserveDrawingBuffer: true,
    powerPreference: 'high-performance',
  }) || canvas.getContext('webgl', {
    antialias: false,
    depth: false,
    preserveDrawingBuffer: true,
    powerPreference: 'high-performance',
  });
  if (!gl) return { supported: false, error: 'WebGL 不可用' };

  const debug = gl.getExtension('WEBGL_debug_renderer_info');
  const param = (name) => {
    try { return gl.getParameter(gl[name]); } catch { return null; }
  };
  const normalize = (value) => {
    if (value && typeof value.length === 'number' && typeof value !== 'string') return Array.from(value).join(' / ');
    return value;
  };

  const info = {
    supported: true,
    version: param('VERSION'),
    glsl: param('SHADING_LANGUAGE_VERSION'),
    vendor: param('VENDOR'),
    renderer: param('RENDERER'),
    unmaskedVendor: debug ? param('UNMASKED_VENDOR_WEBGL') : null,
    unmaskedRenderer: debug ? param('UNMASKED_RENDERER_WEBGL') : null,
    maxTextureSize: param('MAX_TEXTURE_SIZE'),
    maxViewport: normalize(param('MAX_VIEWPORT_DIMS')),
    maxRenderbuffer: param('MAX_RENDERBUFFER_SIZE'),
    maxCubeMap: param('MAX_CUBE_MAP_TEXTURE_SIZE'),
    maxVertexAttribs: param('MAX_VERTEX_ATTRIBS'),
    maxVaryings: param('MAX_VARYING_VECTORS'),
    maxFragmentUniforms: param('MAX_FRAGMENT_UNIFORM_VECTORS'),
    maxVertexUniforms: param('MAX_VERTEX_UNIFORM_VECTORS'),
    aliasedLineWidth: normalize(param('ALIASED_LINE_WIDTH_RANGE')),
    aliasedPointSize: normalize(param('ALIASED_POINT_SIZE_RANGE')),
    redBits: param('RED_BITS'),
    greenBits: param('GREEN_BITS'),
    blueBits: param('BLUE_BITS'),
    alphaBits: param('ALPHA_BITS'),
    depthBits: param('DEPTH_BITS'),
    stencilBits: param('STENCIL_BITS'),
    extensions: safe(() => gl.getSupportedExtensions() || [], []),
    webgl2: typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext,
  };

  const precision = (shader, precisionType) => {
    try {
      const f = gl.getShaderPrecisionFormat(shader, precisionType);
      return f ? `${f.rangeMin}..${f.rangeMax} / ${f.precision}` : '—';
    } catch { return '—'; }
  };
  info.precision = {
    vertexHighFloat: precision(gl.VERTEX_SHADER, gl.HIGH_FLOAT),
    fragmentHighFloat: precision(gl.FRAGMENT_SHADER, gl.HIGH_FLOAT),
    fragmentHighInt: precision(gl.FRAGMENT_SHADER, gl.HIGH_INT),
  };

  let hash = null;
  let preview = null;
  try {
    const vs = compileShader(gl, gl.VERTEX_SHADER, `
      attribute vec2 a_pos;
      varying vec2 v_uv;
      void main() {
        v_uv = a_pos * 0.5 + 0.5;
        gl_Position = vec4(a_pos, 0.0, 1.0);
      }
    `);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, `
      precision highp float;
      varying vec2 v_uv;
      void main() {
        vec3 c = 0.5 + 0.5 * cos(6.28318 * (v_uv.xyx + vec3(0.0, 0.33, 0.67)));
        float band = smoothstep(0.0, 0.05, abs(v_uv.x - v_uv.y));
        float disc = smoothstep(0.48, 0.50, length(v_uv - vec2(0.64, 0.42)));
        gl_FragColor = vec4(c * (0.55 + 0.45 * band) * (1.0 - 0.35 * disc), 1.0);
      }
    `);
    const program = gl.createProgram();
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
    gl.useProgram(program);

    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(program, 'a_pos');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

    gl.viewport(0, 0, 256, 160);
    gl.clearColor(0.02, 0.04, 0.06, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.finish();

    const pixels = new Uint8Array(256 * 160 * 4);
    gl.readPixels(0, 0, 256, 160, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    hash = await sha256Bytes(pixels);
    preview = canvas.toDataURL('image/png');
  } catch (error) {
    info.renderError = String(error?.message || error);
  }

  gl.getExtension('WEBGL_lose_context')?.loseContext();
  return { ...info, hash, preview };
}

async function webgpuProbe() {
  if (!navigator.gpu) {
    return { supported: false, reason: 'navigator.gpu 不存在' };
  }
  try {
    const adapter = await withTimeout(navigator.gpu.requestAdapter(), 4500, null);
    if (!adapter) return { supported: false, reason: '未获得 GPU 适配器' };

    let info = adapter.info;
    if (!info && typeof adapter.requestAdapterInfo === 'function') {
      info = await withTimeout(safeAsync(() => adapter.requestAdapterInfo(), null), 1800, null);
    }
    info = info || {};

    const features = safe(() => Array.from(adapter.features || []), []);
    const limits = adapter.limits || {};
    const limitKeys = [
      'maxBufferSize', 'maxTextureDimension2D', 'maxComputeWorkgroupStorageSize',
      'maxComputeInvocationsPerWorkgroup', 'maxBindGroups', 'maxSampledTexturesPerShaderStage',
      'maxStorageBuffersPerShaderStage', 'maxVertexBuffers',
    ];
    return {
      supported: true,
      fallback: Boolean(adapter.isFallbackAdapter),
      vendor: info.vendor || '—',
      architecture: info.architecture || '—',
      device: info.device || '—',
      description: info.description || '—',
      features,
      limits: Object.fromEntries(limitKeys.map((key) => [key, limits[key] ?? null])),
      preferredFormat: safe(() => navigator.gpu.getPreferredCanvasFormat(), '—'),
    };
  } catch (error) {
    return { supported: false, reason: String(error?.message || error) };
  }
}

export async function collectGraphics() {
  const [canvas, webgpu] = await Promise.all([
    withTimeout(canvasProbe(), 7000, { error: 'Canvas 指纹超时' }),
    webgpuProbe(),
  ]);
  const webgl = await safeAsync(webglProbe, { supported: false, error: 'WebGL 初始化失败' });

  const canvasStable = canvas?.stable;
  const canvasPrivacy = canvasStable
    ? badge('Canvas 输出稳定：高熵指纹可用', 'warn')
    : badge('Canvas 输出被随机化：隐私增强', 'good');

  const canvasRows = [
    { k: '像素哈希', v: canvas?.hash ? shortHash(canvas.hash, 20, 12) : '—', mono: true, sub: canvas?.hash ? '完整哈希在原始数据中' : '' },
    { k: '连续 3 次一致性', v: canvasStable ? '一致' : '不一致', tone: canvasStable ? 'warn' : 'good' },
    { k: 'OffscreenCanvas', v: canvas?.offscreen?.supported ? (canvas.offscreenMatch ? '与主画布一致' : '与主画布不一致') : '不支持/失败', mono: true },
    { k: 'PNG DataURL 长度', v: canvas?.dataUrlLength ? `${fmtNum(canvas.dataUrlLength)} 字符` : '—', mono: true },
    { k: '绘制内容', v: '渐变 / 字体 / Emoji / 混色 / 曲线', wide: true },
  ];

  const webglRows = [
    { k: 'WebGL 版本', v: webgl.version || '—', mono: true },
    { k: 'VENDOR', v: webgl.vendor || '—', mono: true, wide: true },
    { k: 'RENDERER', v: webgl.renderer || '—', mono: true, wide: true },
    { k: 'UNMASKED VENDOR', v: webgl.unmaskedVendor || '未暴露', mono: true, wide: true },
    { k: 'UNMASKED RENDERER', v: webgl.unmaskedRenderer || '未暴露', mono: true, wide: true },
    { k: '像素哈希', v: webgl.hash ? shortHash(webgl.hash, 20, 12) : '—', mono: true },
    { k: '最大纹理', v: webgl.maxTextureSize ?? '—', mono: true },
    { k: '最大视口', v: webgl.maxViewport || '—', mono: true },
    { k: '最大顶点属性', v: webgl.maxVertexAttribs ?? '—', mono: true },
    { k: '最大片元 uniform', v: webgl.maxFragmentUniforms ?? '—', mono: true },
    { k: '颜色位深', v: webgl.redBits !== null ? `${webgl.redBits}/${webgl.greenBits}/${webgl.blueBits}/${webgl.alphaBits}` : '—', mono: true },
    { k: '高精度浮点（片元）', v: webgl.precision?.fragmentHighFloat || '—', mono: true, wide: true },
  ];

  const webglCapRows = [
    { k: '扩展数量', v: webgl.extensions?.length ?? 0, mono: true },
    { k: 'GLSL 版本', v: webgl.glsl || '—', mono: true, wide: true },
    { k: '渲染测试', v: webgl.renderError ? '失败' : '成功', tone: webgl.renderError ? 'warn' : 'good', sub: webgl.renderError || '' },
    { k: 'WebGL2 上下文', v: webgl.webgl2 ? '是' : '否', mono: true },
    { k: '最大 Renderbuffer', v: webgl.maxRenderbuffer ?? '—', mono: true },
    { k: '最大 CubeMap', v: webgl.maxCubeMap ?? '—', mono: true },
    { k: '线宽范围', v: webgl.aliasedLineWidth || '—', mono: true },
  ];

  const webgpuRows = webgpu.supported ? [
    { k: '适配器', v: '可用', tone: 'good' },
    { k: '厂商', v: webgpu.vendor, mono: true },
    { k: '架构', v: webgpu.architecture, mono: true },
    { k: '设备', v: webgpu.device, mono: true },
    { k: '描述', v: webgpu.description, mono: true, wide: true },
    { k: '回退适配器', v: webgpu.fallback ? '是' : '否', mono: true },
    { k: '首选画布格式', v: webgpu.preferredFormat, mono: true },
    { k: '特性数量', v: webgpu.features.length, mono: true },
    { k: '最大缓冲区', v: fmtNum(webgpu.limits.maxBufferSize), mono: true },
    { k: '最大 2D 纹理', v: fmtNum(webgpu.limits.maxTextureDimension2D), mono: true },
    { k: '最大绑定组', v: webgpu.limits.maxBindGroups ?? '—', mono: true },
  ] : [
    { k: 'WebGPU', v: '不可用', tone: 'warn', wide: true, sub: webgpu.reason || '' },
  ];

  const webglPrivacy = webgl.unmaskedRenderer
    ? badge('GPU 型号可被读取', 'warn')
    : badge('GPU 型号被隐藏', 'good');

  const html = [
    card('Canvas 2D 指纹', `
      <div class="canvas-wrap"><img class="canvas-preview" alt="Canvas 2D 指纹绘制预览" src="${canvas?.dataUrl || ''}"></div>
      ${kv(canvasRows)}
      <div class="inline-note">${canvasPrivacy}</div>
    `, { span: 7, eyebrow: 'RASTER FINGERPRINT', sub: '本地渲染，不出页面' }),
    card('Canvas 能被怎样利用', `
      <p class="bodycopy">不同 GPU、驱动、字体、抗锯齿和色彩管线会让同一段绘制产生细微差异。网页读取像素并哈希后，就得到一个不依赖 Cookie 的设备标识。Brave / Firefox 的随机化会让哈希每次不同。</p>
      ${canvas?.hash ? `<div class="inline-note">${copyButton(canvas.hash, '复制完整哈希')}</div>` : ''}
      <p class="fineprint">本页只把像素留在内存里；预览图是 data URL，不经过网络。</p>
    `, { span: 5, eyebrow: 'WHY IT MATTERS', className: 'tinted' }),
    card('WebGL 指纹', `
      ${webgl.preview ? `<div class="canvas-wrap"><img class="canvas-preview landscape" alt="WebGL 渲染指纹预览" src="${esc(webgl.preview)}"></div>` : ''}
      ${kv(webglRows)}
      <div class="inline-note">${webglPrivacy}</div>
    `, { span: 7, eyebrow: 'GPU FINGERPRINT', sub: webgl.hash ? shortHash(webgl.hash, 12, 8) : '不可用' }),
    card('WebGL 能力参数', `
      ${kv(webglCapRows)}
      <p class="fineprint">能力上限由 GPU、驱动与浏览器决定。即使型号被隐藏，这些参数仍能形成稳定的设备分类。</p>
    `, { span: 5, eyebrow: 'CAPABILITIES' }),
    card('WebGL 扩展', `
      ${chips((webgl.extensions || []).map((name) => ({ label: name })), { limit: 36, empty: '无扩展信息' })}
    `, { span: 12, eyebrow: 'EXTENSIONS' }),
    card('WebGPU', `
      ${kv(webgpuRows)}
      ${webgpu.supported ? `<div class="sub-label">特性</div>${chips(webgpu.features, { limit: 24 })}` : `<p class="bodycopy">浏览器未暴露 WebGPU 适配器。常见原因：浏览器版本、隐私设置、虚拟机/无头环境，或平台尚未启用。</p>`}
    `, { span: 7, eyebrow: 'NEXT-GEN GPU API' }),
    card('图形指纹结论', `
      <p class="bodycopy">Canvas 与 WebGL 是网页指纹里最强的一类信号：不需要权限、几乎瞬时、跨站稳定。WebGPU 又增加了厂商、架构、特性和限制集合。</p>
      <div class="inline-note">${badge(canvasStable || webgl.unmaskedRenderer ? '高熵图形信号可用' : '图形信号受到隐私保护', canvasStable || webgl.unmaskedRenderer ? 'warn' : 'good')}</div>
      <p class="fineprint">“高熵”不等于唯一；本页无法知道你在全球样本中的实际稀有度。</p>
    `, { span: 5, eyebrow: 'TAKEAWAY', className: 'tinted' }),
    `<div class="span-12">${rawBlock('原始图形数据', {
      canvas: canvas ? { ...canvas, dataUrl: `[data URL ${canvas.dataUrlLength} chars]` } : null,
      webgl: { ...webgl, preview: webgl.preview ? '[data URL]' : null },
      webgpu,
    })}</div>`,
  ].join('');

  return {
    html,
    status: 'COMPLETE',
    facts: {
      canvasHash: canvas?.hash || null,
      canvasStable: Boolean(canvasStable),
      canvasHashes: canvas?.hashes || [],
      canvasOffscreenMatch: canvas?.offscreenMatch ?? null,
      webglRenderer: webgl.unmaskedRenderer || webgl.renderer || null,
      webglVendor: webgl.unmaskedVendor || webgl.vendor || null,
      webglHash: webgl.hash || null,
      webglExtensions: webgl.extensions?.length || 0,
      webglMaxTexture: webgl.maxTextureSize || null,
      webgpuSupported: Boolean(webgpu.supported),
      webgpuVendor: webgpu.vendor || null,
      webgpuArchitecture: webgpu.architecture || null,
      webgpuFeatures: webgpu.features?.length || 0,
      webgpuFallback: Boolean(webgpu.fallback),
    },
    raw: { canvas: canvas ? { ...canvas, dataUrl: undefined } : null, webgl: { ...webgl, preview: undefined }, webgpu },
  };
}
