const FILTERS = {
  original: { contrast: 0, saturation: 0, temperature: 0 },
  warm: { contrast: 5, saturation: 8, temperature: 18 },
  fresh: { contrast: 8, saturation: 12, temperature: -5 },
  vintage: { contrast: -12, saturation: -18, temperature: 12 }
};

function clamp(value, min, max) { return Math.min(max, Math.max(min, value)); }
function finite(value, fallback) {
  if (value === null || value === undefined || value === '') return fallback;
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function normalizeAdjustments(raw) {
  const source = raw || {};
  return {
    filter: Object.prototype.hasOwnProperty.call(FILTERS, source.filter) ? source.filter : 'original',
    level: clamp(finite(source.level, 100), 0, 100),
    exposure: clamp(finite(source.exposure, 0), -100, 100),
    contrast: clamp(finite(source.contrast, 0), -100, 100),
    saturation: clamp(finite(source.saturation, 0), -100, 100),
    temperature: clamp(finite(source.temperature, 0), -100, 100)
  };
}

function hasAdjustments(raw) {
  const a = normalizeAdjustments(raw);
  return (a.filter !== 'original' && a.level > 0)
    || ['exposure', 'contrast', 'saturation', 'temperature'].some(key => a[key] !== 0);
}

function buildColorTransform(raw) {
  const a = normalizeAdjustments(raw), preset = FILTERS[a.filter], strength = a.level / 100;
  const contrast = 1 + (a.contrast + preset.contrast * strength) / 125;
  const saturation = Math.max(0, 1 + (a.saturation + preset.saturation * strength) / 100);
  const warmth = (a.temperature + preset.temperature * strength) / 100;
  const exposure = Math.pow(2, a.exposure / 50);
  const tables = [new Float32Array(256), new Float32Array(256), new Float32Array(256)];
  const gains = [Math.pow(2, warmth * 0.28), 1, Math.pow(2, -warmth * 0.28)];
  for (let channel = 0; channel < 3; channel++) for (let value = 0; value < 256; value++) {
    const linear = Math.pow(value / 255, 2.2) * exposure * gains[channel];
    const encoded = Math.pow(Math.max(0, linear), 1 / 2.2);
    tables[channel][value] = clamp((encoded - 0.5) * contrast + 0.5, 0, 1) * 255;
  }
  return { tables, saturation, active: hasAdjustments(a) };
}

function transformPixels(data, transform, start, end) {
  if (!transform.active) return data;
  const [red, green, blue] = transform.tables;
  const stop = end === undefined ? data.length : Math.min(data.length, end);
  for (let i = start || 0; i < stop; i += 4) {
    const r = red[data[i]], g = green[data[i + 1]], b = blue[data[i + 2]];
    const luma = r * 0.2126 + g * 0.7152 + b * 0.0722;
    data[i] = clamp(Math.round(luma + (r - luma) * transform.saturation), 0, 255);
    data[i + 1] = clamp(Math.round(luma + (g - luma) * transform.saturation), 0, 255);
    data[i + 2] = clamp(Math.round(luma + (b - luma) * transform.saturation), 0, 255);
  }
  return data;
}

function applyAdjustments(ctx, width, height, raw) {
  const transform = buildColorTransform(raw);
  if (!transform.active) return Promise.resolve();
  let y = 0;
  return new Promise((resolve, reject) => {
    const next = () => {
      try {
        const rows = Math.min(64, height - y);
        const frame = ctx.getImageData(0, y, width, rows);
        transformPixels(frame.data, transform);
        ctx.putImageData(frame, 0, y);
        y += rows;
        if (y < height) setTimeout(next, 0);
        else resolve();
      } catch (error) { reject(error); }
    };
    next();
  });
}

function getBrightnessPlan(brightness) {
  if (brightness === null || brightness === undefined || (typeof brightness === 'string' && !brightness.trim())) {
    return { exposure: 0, alpha: 0, direction: '' };
  }
  const value = Number(brightness);
  if (!Number.isFinite(value)) return { exposure: 0, alpha: 0, direction: '' };
  const exposure = value < 58 ? clamp(Math.round((70 - value) * 0.65), 8, 40)
    : (value > 215 ? -clamp(Math.round((value - 210) * 0.6), 6, 28) : 0);
  return { exposure, alpha: 0, direction: exposure > 0 ? 'lift' : (exposure < 0 ? 'lower' : '') };
}

function buildEnhancePlan(style, brightness) {
  const light = getBrightnessPlan(brightness);
  const adjustments = normalizeAdjustments(Object.assign({}, style, { exposure: light.exposure }));
  return { filter: adjustments.filter, level: adjustments.level, adjustments,
    brightnessAlpha: 0, brightnessDirection: light.direction, applied: hasAdjustments(adjustments) };
}

function getEnhanceLabel(plan) {
  if (!plan || !plan.applied) return '';
  const a = normalizeAdjustments(plan.adjustments), parts = [];
  if (a.filter !== 'original' && a.level) parts.push('已套用色调');
  if (a.exposure) parts.push(a.exposure > 0 ? '已提亮' : '已降低曝光');
  return parts.join(' · ') || '已调整画面';
}

module.exports = { FILTERS, normalizeAdjustments, hasAdjustments, buildColorTransform,
  transformPixels, applyAdjustments, getBrightnessPlan, buildEnhancePlan, getEnhanceLabel };
