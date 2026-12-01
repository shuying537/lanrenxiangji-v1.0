// 连拍选优：只用亮度与清晰度做保守判断，不假装能识别表情或姿态。
const TARGET_BRIGHTNESS = 135;
const DARK_FLOOR = 40;
const BRIGHT_CEILING = 244;

function exposureFactor(brightness) {
  const value = Number(brightness);
  if (!Number.isFinite(value)) return 1;
  const distance = Math.abs(value - TARGET_BRIGHTNESS);
  return Math.max(0.35, 1 - distance / 180);
}

function scoreShot(stats) {
  if (!stats || !stats.metrics) return -1;
  const brightness = Number(stats.metrics.brightness);
  const sharpness = Number(stats.metrics.sharpness);
  if (!Number.isFinite(brightness) || !Number.isFinite(sharpness)) return -1;
  const region = stats.region;
  const subjectSharpness = region && Number.isFinite(region.sharpness) ? region.sharpness : sharpness;
  const subjectBrightness = region && Number.isFinite(region.brightness) ? region.brightness : brightness;
  let score = Math.log1p(Math.max(0, subjectSharpness)) * 100 * exposureFactor(subjectBrightness);
  const highlights = Number(region ? region.highlights : stats.metrics.highlights) || 0;
  score *= Math.max(0.25, 1 - highlights * 1.4);
  const warnings = stats.warnings || [];
  if (warnings.indexOf('brightness') !== -1) score *= 0.55;
  if (brightness < DARK_FLOOR || brightness > BRIGHT_CEILING) score *= 0.5;
  if (warnings.indexOf('sharpness') !== -1) score *= 0.7;
  if (region && subjectSharpness < 110) score *= 0.7;
  return Math.round(score * 100) / 100;
}

function pickBestShot(candidates) {
  const list = Array.isArray(candidates) ? candidates : [];
  let best = null;
  list.forEach((candidate, index) => {
    if (!candidate || !candidate.path) return;
    const score = scoreShot(candidate.stats);
    const entry = {
      path: candidate.path,
      stats: candidate.stats || null,
      index: Number.isFinite(candidate.index) ? candidate.index : index,
      score
    };
    if (!best || entry.score > best.score) best = entry;
  });
  return best;
}

function describePick(best, total) {
  if (!best || total <= 1) return '';
  const index = best.index + 1;
  if (!best.stats) return `从 ${total} 张里保留了第 ${index} 张`;
  const warnings = best.stats.warnings || [];
  if (!warnings.length) return `从 ${total} 张里推荐第 ${index} 张，${best.stats.region ? '人物区域更清楚' : '清晰度与曝光更稳'}`;
  if (warnings.indexOf('brightness') !== -1) return `从 ${total} 张里选了第 ${index} 张，曝光更稳`;
  if (warnings.indexOf('sharpness') !== -1) return `从 ${total} 张里选了第 ${index} 张，相对最清楚`;
  return `从 ${total} 张里选了第 ${index} 张`;
}

module.exports = {
  scoreShot,
  pickBestShot,
  describePick,
  exposureFactor
};
