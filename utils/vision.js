// 微信官方静态图片检测流程；只处理本机像素，不上传、不保存关键点。
// 参考文档和 GitHub 示例见 README「本地识图」；无需 Three.js / AR 渲染循环。
const MAX_EDGE = 640;
const SCORE_THRESHOLD = 0.6;
const PASS_TIMEOUT = 5000;
const TOTAL_TIMEOUT = 14000;
const RUN_KEY = 'lazy_camera_vision_run';
const STAGES = {
  prepare: '准备识别', resize: '生成识别小图', image: '读取图片信息', canvas: '准备识别画布',
  decode: '载入识别小图', draw: '绘制识别小图', pixels: '读取图片像素',
  'body-create': '创建人体会话', 'body-start': '启动人体识别', 'body-detect': '检测人体范围',
  'body-result': '接收人体结果', 'body-release': '释放人体会话',
  'face-create': '创建人脸会话', 'face-start': '启动人脸识别', 'face-detect': '检测人脸范围',
  'face-result': '接收人脸结果', 'face-release': '释放人脸会话', release: '释放图片资源'
};
let taskTail = Promise.resolve();
let activeTask = null;
let recoveryChecked = false;
let recovery = null;
// 明确不支持或会话释放失败时不再创建可能冲突的会话；普通启动错误仍可重试。
let unsupportedEngineReason = '';

function getVisionStageLabel(stage) { return STAGES[stage] || '处理识别结果'; }

function getVisionRecovery() {
  if (!recoveryChecked) {
    recoveryChecked = true;
    try {
      const previous = wx.getStorageSync(RUN_KEY);
      if (previous && previous.version === 2 && previous.state === 'running') {
        recovery = { stage: previous.stage, label: getVisionStageLabel(previous.stage) };
      }
    } catch (error) { /* 本机记录不可用时不阻断拍照。 */ }
  }
  return recovery;
}

function getVisionDiagnostics() {
  let run = {};
  let device = {};
  let app = {};
  try { run = wx.getStorageSync(RUN_KEY) || {}; } catch (error) { /* 可缺省。 */ }
  try { device = (wx.getDeviceInfo ? wx.getDeviceInfo() : wx.getSystemInfoSync()) || {}; } catch (error) { /* 可缺省。 */ }
  try { app = (wx.getAppBaseInfo ? wx.getAppBaseInfo() : wx.getSystemInfoSync()) || {}; } catch (error) { /* 可缺省。 */ }
  return ['本地识图 v2', `平台：${device.platform || '未知'}`, `机型：${device.model || '未知'}`,
    `系统：${device.system || '未知'}`, `微信：${app.version || '未知'}`, `基础库：${app.SDKVersion || '未知'}`,
    `步骤：${getVisionStageLabel(run.stage)} (${run.stage || '未开始'})`, `状态：${run.state || '未开始'} / ${run.status || '未完成'}`,
    `错误码：${run.code || '无'}`].join('\n');
}

function atLeast(version, minimum) {
  if (!version) return true; // 老设备取不到版本时，仍以实际接口能力为准。
  const a = String(version).split('.').map(Number);
  const b = minimum.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    if (!Number.isFinite(a[i])) return false;
    if (a[i] !== b[i]) return a[i] > b[i];
  }
  return true;
}

function getVisionSupport() {
  const unavailable = reason => ({ body: false, face: false, reason });
  if (typeof wx.createVKSession !== 'function' || typeof wx.createOffscreenCanvas !== 'function') {
    return unavailable('api');
  }
  let device = {};
  try {
    device = (typeof wx.getDeviceInfo === 'function' ? wx.getDeviceInfo() : null) || {};
  } catch (error) { /* 旧接口仍可提供运行环境。 */ }
  if (!device.platform) {
    try {
      device = (typeof wx.getSystemInfoSync === 'function' ? wx.getSystemInfoSync() : null) || device;
    } catch (error) { /* 继续检查引擎能力，不能把未知平台当作不支持。 */ }
  }
  const platform = String(device.platform || '').toLowerCase();
  // 本功能只在手机端启用；开发工具有 API 占位并不代表可用。
  if (platform === 'devtools') return unavailable('devtools');
  if (['windows', 'mac', 'ohos_pc'].includes(platform)) return unavailable('desktop');
  if (unsupportedEngineReason) return unavailable(unsupportedEngineReason);
  if (typeof wx.isVKSupport === 'function') {
    try {
      if (wx.isVKSupport('v1') === false) return unavailable('device');
    } catch (error) {
      return unavailable('support-check');
    }
  }
  let info = {};
  try {
    info = (wx.getAppBaseInfo ? wx.getAppBaseInfo() : (wx.getSystemInfoSync ? wx.getSystemInfoSync() : {})) || {};
  } catch (error) { /* 接口检测仍可继续。 */ }
  const body = atLeast(info.SDKVersion, '2.28.0');
  const face = atLeast(info.SDKVersion, '2.25.0');
  return { body, face, reason: body || face ? '' : 'version' };
}

function getVisionUnavailableMessage(reason) {
  const messages = {
    devtools: '开发者工具暂不启用本地识图，请点「预览」并用手机微信扫码测试；这里仍可手动框选。',
    desktop: '当前电脑环境暂不启用本地识图，请用手机微信测试；这里仍可手动框选。',
    device: '当前设备不支持本地识图引擎，可换一台手机测试，或手动框选；不影响编辑和保存。',
    version: '当前微信基础库版本过低，暂不支持本地识图；可更新微信或手动框选。',
    'support-check': '暂时无法确认设备的识图能力，请重新进入页面，或手动框选。',
    cleanup: '识别引擎释放异常，已停止重复启动；请完全退出小程序后重试，这里仍可手动框选、编辑或保存。'
  };
  return messages[reason] || '当前环境不支持本地识图，可用手机微信测试或手动框选，不影响拍照和保存。';
}

function classifyNativeFailure(error, engineLevel) {
  const code = typeof error === 'number' ? error : Number(error && (error.errno || error.errCode || error.status));
  const message = typeof error === 'string' ? error : String(error && (error.errMsg || error.message) || '');
  const unsupportedVersion = /(?:does not support|not supported|unsupported|不支持).*version\s*["']?v1/i.test(message);
  if ([2000002, 2000003, 2000004].includes(code) || unsupportedVersion) {
    if (engineLevel || unsupportedVersion) unsupportedEngineReason = 'device';
    return { status: 'unsupported', reason: 'device', regions: [] };
  }
  return { status: 'error', reason: [104, 2003001, 2003002].includes(code) ? 'permission'
    : ([112, 1025, 1026].includes(code) ? 'privacy' : ''), code: Number.isFinite(code) ? code : undefined, regions: [] };
}

function unionRects(rects) {
  if (!rects || !rects.length) return null;
  const x = Math.min(...rects.map(r => r.x));
  const y = Math.min(...rects.map(r => r.y));
  const right = Math.max(...rects.map(r => r.x + r.w));
  const bottom = Math.max(...rects.map(r => r.y + r.h));
  return { x, y, w: right - x, h: bottom - y };
}

function overlapArea(a, b) {
  return Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x))
    * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
}

function normalizeAnchors(anchors, kind) {
  if (!Array.isArray(anchors)) return [];
  const regions = [];
  anchors.forEach(anchor => {
    if (!anchor || !anchor.origin || !anchor.size) return;
    const { x, y } = anchor.origin;
    const { width, height } = anchor.size;
    // 原生 API 返回归一化坐标，不能猜测单位或把非法值转换成 0。
    if (![x, y, width, height].every(v => typeof v === 'number' && Number.isFinite(v))) return;
    if (x < -0.05 || y < -0.05 || x >= 1 || y >= 1 || width <= 0 || height <= 0
      || width > 1.1 || height > 1.1) return;
    if (anchor.type !== undefined && anchor.type !== (kind === 'body' ? 5 : 3)) return;
    if (anchor.score !== undefined && (typeof anchor.score !== 'number' || !Number.isFinite(anchor.score)
      || anchor.score < SCORE_THRESHOLD || anchor.score > 1)) return;
    const left = Math.max(0, x);
    const top = Math.max(0, y);
    const right = Math.min(1, x + width);
    const bottom = Math.min(1, y + height);
    let rect = { x: left, y: top, w: right - left, h: bottom - top };
    if (rect.w < 0.01 || rect.h < 0.01) return;
    // 高可信肢体关键点超出框时也要保住；不保留原始关键点或人脸特征。
    if (kind === 'body' && Array.isArray(anchor.points) && Array.isArray(anchor.confidence)) {
      const points = anchor.points.filter((p, i) => p && anchor.confidence[i] >= SCORE_THRESHOLD
        && Number.isFinite(p.x) && Number.isFinite(p.y) && p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1);
      rect = unionRects([rect].concat(points.map(p => ({ x: p.x, y: p.y, w: 0, h: 0 }))));
    }
    const duplicate = regions.some(r => overlapArea(r.rect, rect) / Math.min(r.rect.w * r.rect.h, rect.w * rect.h) > 0.95
      && Math.max(r.rect.w * r.rect.h, rect.w * rect.h) / Math.min(r.rect.w * r.rect.h, rect.w * rect.h) < 1.15);
    if (!duplicate) regions.push({ id: `${kind}-${regions.length}`, kind, rect });
  });
  return regions;
}

function mergeRegions(bodies, faces) {
  const result = bodies.map(r => ({ id: r.id, kind: 'body', rect: Object.assign({}, r.rect) }));
  const matchedBodies = new Set();
  faces.forEach(face => {
    const matches = result.filter(r => r.kind === 'body' && !matchedBodies.has(r.id)
      && overlapArea(r.rect, face.rect) / (face.rect.w * face.rect.h) >= 0.8
      && face.rect.y + face.rect.h / 2 < r.rect.y + r.rect.h * 0.65)
      .sort((a, b) => a.rect.w * a.rect.h - b.rect.w * b.rect.h);
    if (matches.length) {
      matches[0].rect = unionRects([matches[0].rect, face.rect]);
      matchedBodies.add(matches[0].id);
    }
    else result.push(face);
  });
  return result.sort((a, b) => a.rect.x - b.rect.x || a.rect.y - b.rect.y);
}

// 原生回调只收结果。所有原生资源销毁均在下一轮事件中执行，任务之间也等待清理完成。
function createSubjectDetection(options) {
  const opts = options || {};
  const support = getVisionSupport();
  getVisionRecovery();
  let finished = false;
  let terminal = null;
  let session = null;
  let sessionKind = '';
  let listener = null;
  let pendingFinish = null;
  let totalTimer = null;
  let canvas = null;
  let image = null;
  let pixels = null;
  let tempSource = '';
  let stage = 'prepare';
  let ownsResources = false;
  let cleanupFailed = false;
  let partialRegions = [];
  let resolveTask;
  const pendingPauses = new Map();
  const promise = new Promise(resolve => { resolveTask = resolve; });
  const removeTemp = path => {
    if (!path || path === opts.src) return;
    try { wx.getFileSystemManager().unlinkSync(path); } catch (error) { /* 仅清理本任务生成的小图。 */ }
  };
  const record = state => {
    if (!ownsResources) return;
    try { wx.setStorageSync(RUN_KEY, { version: 2, state, stage: state === 'finished' && terminal ? terminal.stage : stage,
      status: terminal && terminal.status, code: terminal && terminal.code }); }
    catch (error) { /* 只存步骤和状态，不存照片、坐标或身份信息。 */ }
  };
  const progress = next => {
    stage = next;
    record('running');
    if (!finished && typeof opts.onProgress === 'function') {
      try { opts.onProgress(next); } catch (error) { /* 提示失败不影响任务。 */ }
    }
  };
  const pause = (delay = 32) => new Promise(resolve => {
    if (finished) { resolve(false); return; }
    const timer = setTimeout(() => { pendingPauses.delete(timer); resolve(!finished); }, delay);
    pendingPauses.set(timer, resolve);
  });
  const step = async name => {
    if (finished) return false;
    progress(name);
    return pause(); // 不能只用 Promise.resolve：必须退出原生事件栈并留出绘制机会。
  };
  const finish = result => {
    if (finished) return;
    finished = true;
    terminal = Object.assign({ stage }, result);
    clearTimeout(totalTimer);
    pendingPauses.forEach((resolve, timer) => { clearTimeout(timer); resolve(false); });
    pendingPauses.clear();
    const complete = pendingFinish;
    pendingFinish = null;
    if (complete) complete({ cancelled: true });
    resolveTask(terminal); // 此处不执行任何原生 stop/destroy/图片释放。
  };
  const task = { promise, cancel: () => finish({ status: 'cancelled', regions: [] }), closed: Promise.resolve() };
  if (!support.body && !support.face) {
    finish({ status: 'unsupported', reason: support.reason, regions: [] });
    return task;
  }
  if (activeTask) activeTask.cancel();
  activeTask = task;
  totalTimer = setTimeout(() => finish({ status: partialRegions.length ? 'detected' : 'timeout',
    regions: partialRegions, partial: partialRegions.length > 0 }), TOTAL_TIMEOUT);

  const operation = start => new Promise(resolve => {
    if (finished) { resolve({ cancelled: true }); return; }
    let done = false;
    const complete = value => {
      if (done) return;
      done = true;
      if (pendingFinish === complete) pendingFinish = null;
      resolve(value);
    };
    pendingFinish = complete;
    try { start(complete); } catch (error) { complete({ error }); }
  });
  const releaseSession = async () => {
    if (!session) return;
    const old = session;
    const oldListener = listener;
    const kind = sessionKind;
    session = null;
    listener = null;
    progress(`${kind}-release`);
    await new Promise(resolve => setTimeout(resolve, 32));
    try { if (oldListener && typeof old.off === 'function') old.off('addAnchors', oldListener); } catch (error) { /* 继续释放。 */ }
    try { if (oldListener && typeof old.off === 'function') old.off('updateAnchors', oldListener); } catch (error) { /* 继续释放。 */ }
    try { if (typeof old.stop === 'function') old.stop(); } catch (error) { /* 继续销毁。 */ }
    try {
      if (typeof old.destroy === 'function') old.destroy();
    } catch (error) {
      cleanupFailed = true;
      unsupportedEngineReason = 'cleanup'; // 旧会话可能仍存活，不能再启动下一模型。
    }
    // 上个会话必须完整退出后再创建另一个互斥会话。
    await new Promise(resolve => setTimeout(resolve, 32));
  };
  const detect = async (kind, width, height) => {
    let result;
    try {
      if (!await step(`${kind}-create`)) return { status: 'cancelled', regions: [] };
      sessionKind = kind;
      session = wx.createVKSession({ version: 'v1', track: { [kind]: { mode: 2 } } });
      const current = session;
      const method = kind === 'body' ? 'detectBody' : 'detectFace';
      if (!current || typeof current[method] !== 'function' || typeof current.on !== 'function' || typeof current.start !== 'function') {
        return { status: 'unsupported', regions: [] };
      }
      if (!await step(`${kind}-start`)) return { status: 'cancelled', regions: [] };
      let timer;
      let inputBuffer = null;
      result = await operation(complete => {
        let settled = false;
        const settle = value => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          complete(value);
        };
        timer = setTimeout(() => settle({ status: 'timeout', stage, regions: [] }), PASS_TIMEOUT);
        let detecting = false;
        let started = false;
        listener = anchors => {
          if (finished || settled || !detecting) return;
          try {
            settle({ status: 'ok', regions: normalizeAnchors(anchors, kind) });
          } catch (error) { settle({ status: 'error', stage, regions: [] }); }
        };
        // 兼容官方示例监听的两类事件，空结果仍按 updateAnchors 正常结束。
        current.on('addAnchors', listener);
        current.on('updateAnchors', listener);
        current.start(error => {
          if (finished || settled || started) return;
          started = true;
          if (error) { settle(Object.assign({ stage }, classifyNativeFailure(error, true))); return; }
          // start 回调里不立即推理，先归还原生事件栈。
          step(`${kind}-detect`).then(ready => {
            if (!ready || settled || finished) return;
            try {
              const data = pixels.data;
              inputBuffer = data.buffer.slice(data.byteOffset || 0, (data.byteOffset || 0) + data.byteLength);
              const params = { frameBuffer: inputBuffer, width, height, scoreThreshold: SCORE_THRESHOLD, sourceType: 1 };
              if (kind === 'face') params.modelMode = 1;
              detecting = true;
              current[method](params);
            } catch (error) { settle(Object.assign({ stage }, classifyNativeFailure(error, false))); }
          }).catch(error => settle(Object.assign({ stage }, classifyNativeFailure(error, false))));
        });
      });
      clearTimeout(timer);
      if (result.error) result = Object.assign({ stage }, classifyNativeFailure(result.error, true));
      if (!finished && result.status === 'ok') progress(`${kind}-result`);
      // 输入缓冲保留到原生会话释放后，不与下一模型共享可能被转移的 ArrayBuffer。
      await releaseSession();
      inputBuffer = null;
      if (cleanupFailed && result.status === 'ok') return { status: 'error', reason: 'cleanup', stage, regions: [] };
      return result.cancelled ? { status: 'cancelled', regions: [] } : result;
    } catch (error) { return Object.assign({ stage }, classifyNativeFailure(error, true)); }
    finally { await releaseSession(); }
  };

  const run = async () => {
    if (finished) return;
    ownsResources = true;
    try {
      if (!await step('prepare')) return;
      let info = opts.size;
      if (!info) {
        if (!await step('image')) return;
        const loaded = await operation(done => wx.getImageInfo({ src: opts.src, success: value => done({ value }), fail: error => done({ error }) }));
        if (finished) return;
        if (loaded.error) throw loaded.error;
        info = loaded.value;
      }
      if (!info || !Number.isFinite(info.width) || !Number.isFinite(info.height) || info.width <= 0 || info.height <= 0) throw new Error('invalid image size');
      const scale = Math.min(1, MAX_EDGE / Math.max(info.width, info.height));
      const width = Math.max(1, Math.round(info.width * scale));
      const height = Math.max(1, Math.round(info.height * scale));
      let source = opts.src;
      if (scale < 1 && typeof wx.compressImage === 'function') {
        if (!await step('resize')) return;
        const resized = await operation(done => wx.compressImage({ src: opts.src, quality: 88, compressedWidth: width, compressedHeight: height,
          success: value => {
            if (finished) { removeTemp(value.tempFilePath); return; }
            done({ value });
          }, fail: error => done({ error }) }));
        if (finished) return;
        // 不支持压缩 PNG 的设备仍可使用原图画到小画布，坐标不变。
        if (resized.value && resized.value.tempFilePath && resized.value.tempFilePath !== opts.src) {
          tempSource = resized.value.tempFilePath;
          source = tempSource;
        }
      }
      if (!await step('canvas')) return;
      canvas = wx.createOffscreenCanvas({ type: '2d', width, height });
      const context = canvas.getContext('2d');
      if (!context) throw new Error('2d canvas unavailable');
      image = canvas.createImage();
      if (!await step('decode')) return;
      const loaded = await operation(done => {
        image.onload = () => done({ ok: true });
        image.onerror = error => done({ error });
        image.src = source;
      });
      if (finished) return;
      if (loaded.error) throw loaded.error;
      if (!await step('draw')) return;
      context.clearRect(0, 0, width, height);
      context.drawImage(image, 0, 0, width, height);
      if (!await step('pixels')) return;
      pixels = context.getImageData(0, 0, width, height);
      if (!pixels || !pixels.data || pixels.data.byteLength !== width * height * 4) throw new Error('invalid RGBA data');
      const body = support.body ? await detect('body', width, height) : { status: 'unsupported', regions: [] };
      if (finished) return;
      partialRegions = body.regions || [];
      const faceSupport = getVisionSupport();
      const face = support.face && faceSupport.face ? await detect('face', width, height)
        : { status: 'unsupported', reason: faceSupport.reason, regions: [] };
      if (finished) return;
      const regions = mergeRegions(body.regions, face.regions);
      const statuses = [body.status, face.status];
      const status = regions.length ? 'detected' : (statuses.includes('timeout') ? 'timeout'
        : (statuses.includes('error') ? 'error' : (statuses.includes('ok') ? 'empty' : 'unsupported')));
      const failure = [body, face].find(r => r.status === status) || {};
      finish({ status, regions, partial: regions.length > 0 && statuses.some(s => s !== 'ok'),
        reason: failure.reason, code: failure.code, stage: failure.stage || stage });
    } catch (error) { finish({ status: 'error', regions: [] }); }
    finally {
      await releaseSession();
      if (ownsResources) {
        progress('release');
        await new Promise(resolve => setTimeout(resolve, 32));
        try { if (image) image.onload = () => {}; } catch (error) { /* 旧 Image 已回收。 */ }
        try { if (image) image.onerror = () => {}; } catch (error) { /* 旧 Image 已回收。 */ }
        try { if (canvas) { canvas.width = 1; canvas.height = 1; } } catch (error) { /* 不影响主流程。 */ }
        removeTemp(tempSource);
        image = null; canvas = null; pixels = null;
        record('finished');
        if (terminal && ['detected', 'empty'].includes(terminal.status)) recovery = null;
      }
      if (activeTask === task) activeTask = null;
    }
  };
  task.closed = taskTail.catch(() => null).then(run);
  taskTail = task.closed.catch(() => null);
  return task;
}

module.exports = { createSubjectDetection, getVisionSupport, getVisionUnavailableMessage,
  getVisionRecovery, getVisionStageLabel, getVisionDiagnostics, normalizeAnchors, mergeRegions, unionRects };
