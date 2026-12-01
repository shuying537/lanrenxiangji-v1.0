const TARGET_EDGE = 160;
const ANALYZE_TIMEOUT = 5000;

// 阈值刻意保守：宁可漏报，也不要在正常照片上制造焦虑。
const THRESHOLDS = {
  dark: 58,
  bright: 215,
  blurry: 110,
  tilt: 0.1
};

const HORIZON = {
  maxAngle: 15,
  minGradient: 24,
  minNearWeight: 1500,
  minPoints: 20,
  minPeak: 2000,
  minDominance: 1.6,
  minAngle: 0.6
};

const TEXT = {
  brightness: '亮度',
  sharpness: '清晰度',
  tilt: '水平',
  ok: '正常',
  dark: '偏暗',
  bright: '偏亮',
  blurry: '可能有点糊',
  underlit: '先补光',
  tiltWarn: '需调整',
  unknown: '未检测'
};

function normalizeTilt(tilt) {
  if (tilt === null || tilt === undefined || tilt === '') return null;
  const value = Number(tilt);
  return Number.isFinite(value) ? value : null;
}

function evaluateStats(meanLuma, lapVar, tilt) {
  const brightnessWarn = meanLuma < THRESHOLDS.dark
    ? 'dark'
    : (meanLuma > THRESHOLDS.bright ? 'bright' : '');

  let sharpnessState = 'ok';
  let sharpnessText = TEXT.ok;
  if (lapVar < THRESHOLDS.blurry) {
    if (brightnessWarn === 'dark') {
      // 太暗时清晰度不可信，避免同时报“偏暗”和“糊”。
      sharpnessState = 'unknown';
      sharpnessText = TEXT.underlit;
    } else {
      sharpnessState = 'warn';
      sharpnessText = TEXT.blurry;
    }
  }

  const tiltValue = normalizeTilt(tilt);
  let tiltState = 'unknown';
  let tiltText = TEXT.unknown;
  if (tiltValue !== null) {
    if (Math.abs(tiltValue) > THRESHOLDS.tilt) {
      tiltState = 'warn';
      tiltText = TEXT.tiltWarn;
    } else {
      tiltState = 'ok';
      tiltText = TEXT.ok;
    }
  }

  const items = [
    {
      key: 'brightness',
      label: TEXT.brightness,
      state: brightnessWarn ? 'warn' : 'ok',
      text: brightnessWarn === 'dark' ? TEXT.dark : (brightnessWarn === 'bright' ? TEXT.bright : TEXT.ok)
    },
    {
      key: 'sharpness',
      label: TEXT.sharpness,
      state: sharpnessState,
      text: sharpnessText
    },
    {
      key: 'tilt',
      label: TEXT.tilt,
      state: tiltState,
      text: tiltText
    }
  ];

  let advice = '这张看起来不错，可以保存。';
  if (brightnessWarn === 'dark') {
    advice = '画面偏暗，靠近窗户或开灯再拍一张。';
  } else if (brightnessWarn === 'bright') {
    advice = '画面偏亮，避开直射光或稍微降低曝光再拍。';
  } else if (sharpnessState === 'warn') {
    advice = '画面可能有点糊，擦一下镜头、拿稳手机再拍。';
  } else if (tiltState === 'warn') {
    advice = tiltValue > 0
      ? '手机有点歪，向右微调一点。'
      : '手机有点歪，向左微调一点。';
  }

  const warnings = items.filter((item) => item.state === 'warn').map((item) => item.key);

  return {
    ok: warnings.length === 0,
    state: warnings.length === 0 ? 'ok' : 'warn',
    items,
    advice,
    warnings,
    metrics: {
      brightness: Math.round(meanLuma),
      sharpness: Math.round(lapVar),
      tilt: tiltValue === null ? null : Math.round(tiltValue * 100) / 100
    }
  };
}

function estimateHorizon(gray, width, height) {
  if (!gray || width < 24 || height < 24) return null;
  const points = [];
  let nearWeight = 0;

  for (let y = 1; y < height - 1; y += 1) {
    const row = y * width;
    for (let x = 1; x < width - 1; x += 1) {
      const i = row + x;
      const gx = gray[i + 1] - gray[i - 1];
      const gy = gray[i + width] - gray[i - width];
      const ax = Math.abs(gx);
      const ay = Math.abs(gy);
      const weight = Math.min(ax + ay, 160);
      if (weight < HORIZON.minGradient) continue;
      // 只看接近水平的边，避免被建筑竖线带偏。
      if (ay <= ax * 1.2) continue;
      points.push({ x, y, weight });
      nearWeight += weight;
    }
  }

  if (nearWeight < HORIZON.minNearWeight || points.length < HORIZON.minPoints) return null;

  const step = 0.5;
  const angleCount = Math.round(HORIZON.maxAngle * 2 / step) + 1;
  const maxBins = Math.ceil(height + width * 0.6) + 4;
  const acc = new Float64Array(maxBins);
  const peaks = [];
  let bestAngle = 0;
  let bestPeak = 0;

  for (let ai = 0; ai < angleCount; ai += 1) {
    const angle = ai * step - HORIZON.maxAngle;
    const rad = angle * Math.PI / 180;
    const sin = Math.sin(rad);
    const cos = Math.cos(rad);
    const base = Math.abs(sin) * width;
    const bins = Math.ceil(cos * height + base * 2) + 3;
    acc.fill(0);
    for (let p = 0; p < points.length; p += 1) {
      const point = points[p];
      const rho = -sin * point.x + cos * point.y + base;
      const index = Math.round(rho);
      if (index < 0 || index >= bins) continue;
      acc[index] += point.weight;
    }
    let peak = 0;
    for (let i = 1; i < bins - 1; i += 1) {
      const value = acc[i - 1] + acc[i] + acc[i + 1];
      if (value > peak) peak = value;
    }
    peaks.push({ angle, peak });
    if (peak > bestPeak) {
      bestPeak = peak;
      bestAngle = angle;
    }
  }

  if (bestPeak < HORIZON.minPeak) return null;
  if (Math.abs(bestAngle) >= HORIZON.maxAngle - step) return null;
  let runnerUp = 0;
  for (let i = 0; i < peaks.length; i += 1) {
    const item = peaks[i];
    if (Math.abs(item.angle - bestAngle) <= 4) continue;
    if (item.peak > runnerUp) runnerUp = item.peak;
  }
  const dominance = bestPeak / Math.max(1, runnerUp);
  if (dominance < HORIZON.minDominance) return null;

  // bestAngle 是画面线条自身的倾斜方向；画布 rotate 正值为顺时针，所以取反。
  const correction = -bestAngle;
  if (Math.abs(correction) < HORIZON.minAngle) return null;
  return {
    angle: Math.round(correction * 10) / 10,
    confidence: Math.round(Math.min(1, dominance / 3) * 100) / 100
  };
}

function evaluatePixels(data, width, height, tilt, options) {
  if (!data || !width || !height) return null;
  const total = width * height;
  if (data.length < total * 4) return null;

  const gray = new Float64Array(total);
  let sum = 0;
  let shadows = 0, highlights = 0;
  for (let i = 0; i < total; i += 1) {
    const p = i * 4;
    const value = data[p] * 0.299 + data[p + 1] * 0.587 + data[p + 2] * 0.114;
    gray[i] = value;
    sum += value;
    if (value < 20) shadows++;
    if (value > 240) highlights++;
  }
  const meanLuma = sum / total;

  let lapSum = 0;
  let lapSquareSum = 0;
  let count = 0;
  for (let y = 1; y < height - 1; y += 1) {
    const row = y * width;
    for (let x = 1; x < width - 1; x += 1) {
      const i = row + x;
      const lap = -4 * gray[i] + gray[i - 1] + gray[i + 1] + gray[i - width] + gray[i + width];
      lapSum += lap;
      lapSquareSum += lap * lap;
      count += 1;
    }
  }
  const lapMean = count ? lapSum / count : 0;
  const lapVar = count ? Math.max(0, lapSquareSum / count - lapMean * lapMean) : 0;

  const result = evaluateStats(meanLuma, lapVar, tilt);
  if (result) {
    result.metrics.shadows = shadows / total;
    result.metrics.highlights = highlights / total;
    const opts = options || {};
    if (opts.horizon !== false) result.horizon = estimateHorizon(gray, width, height);
    if (opts.region) {
      const r = opts.region;
      const left = Math.max(0, Math.min(width - 1, Math.floor(r.x * width)));
      const top = Math.max(0, Math.min(height - 1, Math.floor(r.y * height)));
      const right = Math.min(width, Math.ceil((r.x + r.w) * width));
      const bottom = Math.min(height, Math.ceil((r.y + r.h) * height));
      const rw = right - left, rh = bottom - top;
      if (rw >= 8 && rh >= 8) {
        const pixels = new Uint8ClampedArray(rw * rh * 4);
        for (let y = 0; y < rh; y++) pixels.set(data.subarray(((top + y) * width + left) * 4, ((top + y) * width + right) * 4), y * rw * 4);
        const region = evaluatePixels(pixels, rw, rh, null, { horizon: false });
        if (region) result.region = region.metrics;
      }
    }
  }
  return result;
}

function analyzePhoto(options) {
  const opts = options || {};
  return new Promise((resolve) => {
    if (!opts.canvas || !opts.src) {
      resolve(null);
      return;
    }
    let settled = false;
    let timer = null;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve(value);
    };
    timer = setTimeout(() => finish(null), ANALYZE_TIMEOUT);

    let image = null;
    try {
      image = opts.canvas.createImage();
    } catch (error) {
      finish(null);
      return;
    }

    image.onload = () => {
      try {
        const sourceWidth = Number(image.width) || 0;
        const sourceHeight = Number(image.height) || 0;
        if (!sourceWidth || !sourceHeight) {
          finish(null);
          return;
        }
        const edge = Math.min(240, Math.max(80, Number(opts.edge) || TARGET_EDGE));
        const parts = typeof opts.ratio === 'string' ? opts.ratio.split(':').map(Number) : [];
        const ratio = parts.length === 2 && parts[0] > 0 && parts[1] > 0 ? parts[0] / parts[1] : sourceWidth / sourceHeight;
        const cropWidth = Math.min(sourceWidth, sourceHeight * ratio);
        const cropHeight = Math.min(sourceHeight, sourceWidth / ratio);
        const scale = Math.min(1, edge / Math.max(cropWidth, cropHeight));
        const width = Math.max(8, Math.round(cropWidth * scale));
        const height = Math.max(8, Math.round(cropHeight * scale));
        opts.canvas.width = width;
        opts.canvas.height = height;
        const ctx = opts.canvas.getContext('2d');
        if (!ctx) {
          finish(null);
          return;
        }
        ctx.clearRect(0, 0, width, height);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(image, (sourceWidth - cropWidth) / 2, (sourceHeight - cropHeight) / 2,
          cropWidth, cropHeight, 0, 0, width, height);
        const frame = ctx.getImageData(0, 0, width, height);
        finish(evaluatePixels(frame.data, width, height, opts.tilt, opts));
      } catch (error) {
        finish(null);
      }
    };
    image.onerror = () => finish(null);

    try {
      image.src = opts.src;
    } catch (error) {
      finish(null);
    }
  });
}

module.exports = {
  TARGET_EDGE,
  THRESHOLDS,
  HORIZON,
  evaluateStats,
  evaluatePixels,
  estimateHorizon,
  analyzePhoto
};
