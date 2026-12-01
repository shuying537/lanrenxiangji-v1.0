const { getOutputSize, getOrientedSize } = require('./crop');
const { getCoverScale } = require('./rescue');
const { normalizeAdjustments, applyAdjustments } = require('./filters');

const FULL_CROP = { x: 0, y: 0, w: 1, h: 1 };
const RATIOS = ['original', '3:4', '4:5', '4:3', '16:9', '1:1', '9:16'];
function clamp(value, min, max) { return Math.min(max, Math.max(min, value)); }
function number(value, fallback) { return value !== null && value !== '' && Number.isFinite(Number(value)) ? Number(value) : fallback; }

function normalizeGeometry(raw) {
  const source = raw || {}, c = source.crop || FULL_CROP;
  const w = clamp(number(c.w, 1), 0.001, 1), h = clamp(number(c.h, 1), 0.001, 1);
  const rotation = ((Math.round(number(source.rotation, 0) / 90) * 90) % 360 + 360) % 360;
  return { rotation, flipX: !!source.flipX,
    crop: { x: clamp(number(c.x, 0), 0, 1 - w), y: clamp(number(c.y, 0), 0, 1 - h), w, h },
    straighten: clamp(number(source.straighten, 0), -15, 15),
    ratio: RATIOS.indexOf(source.ratio) !== -1 ? source.ratio : 'original' };
}

function normalizeRecipe(raw) {
  const source = raw || {};
  return { version: 1,
    stages: (Array.isArray(source.stages) ? source.stages : []).map(normalizeGeometry),
    edit: normalizeGeometry(source.edit), adjustments: normalizeAdjustments(source.adjustments) };
}

function isEditableRecipe(raw) {
  return !!(raw && raw.version === 1 && raw.edit && raw.adjustments
    && (!raw.stages || (Array.isArray(raw.stages) && raw.stages.length <= 64)));
}

function isIdentity(geometry) {
  const g = normalizeGeometry(geometry), c = g.crop;
  return !g.rotation && !g.flipX && !g.straighten && !c.x && !c.y && c.w === 1 && c.h === 1;
}

function appendGeometry(raw, edit, adjustments) {
  const recipe = normalizeRecipe(raw);
  if (!isIdentity(recipe.edit)) recipe.stages.push(recipe.edit);
  recipe.edit = normalizeGeometry(edit);
  if (adjustments) recipe.adjustments = normalizeAdjustments(adjustments);
  return recipe;
}

function multiply(a, b) {
  return [a[0]*b[0]+a[2]*b[1], a[1]*b[0]+a[3]*b[1],
    a[0]*b[2]+a[2]*b[3], a[1]*b[2]+a[3]*b[3],
    a[0]*b[4]+a[2]*b[5]+a[4], a[1]*b[4]+a[3]*b[5]+a[5]];
}
function translate(x, y) { return [1, 0, 0, 1, x, y]; }

function buildTransform(width, height, raw) {
  const recipe = normalizeRecipe(raw);
  let matrix = [1, 0, 0, 1, 0, 0], w = width, h = height;
  recipe.stages.concat(recipe.edit).forEach((geometry) => {
    const oriented = getOrientedSize(w, h, geometry.rotation), c = geometry.crop;
    const radians = geometry.rotation * Math.PI / 180;
    const cosine = Math.round(Math.cos(radians)), sine = Math.round(Math.sin(radians));
    const flip = geometry.flipX ? -1 : 1;
    let stage = multiply(translate(oriented.width / 2 - c.x * oriented.width, oriented.height / 2 - c.y * oriented.height),
      multiply([flip, 0, 0, 1, 0, 0], multiply([cosine, sine, -sine, cosine, 0, 0], translate(-w / 2, -h / 2))));
    w = oriented.width * c.w;
    h = oriented.height * c.h;
    if (geometry.straighten) {
      const angle = geometry.straighten * Math.PI / 180, scale = getCoverScale(w, h, geometry.straighten);
      const rotation = [Math.cos(angle)*scale, Math.sin(angle)*scale, -Math.sin(angle)*scale, Math.cos(angle)*scale, 0, 0];
      stage = multiply(multiply(translate(w / 2, h / 2), multiply(rotation, translate(-w / 2, -h / 2))), stage);
    }
    matrix = multiply(stage, matrix);
  });
  return { matrix, width: w, height: h };
}

function getCanvas(page, selector) {
  return new Promise((resolve, reject) => {
    wx.createSelectorQuery().in(page).select(selector).fields({ node: true, size: true }).exec((results) => {
      const canvas = results && results[0] && results[0].node;
      if (canvas) resolve(canvas);
      else reject(new Error('canvas not ready'));
    });
  });
}

function loadImage(canvas, src) {
  return new Promise((resolve, reject) => {
    const image = canvas.createImage();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('image load failed'));
    image.src = src;
  });
}

function exportCanvas(canvas, output, fileType) {
  return new Promise((resolve, reject) => wx.canvasToTempFilePath({ canvas, x: 0, y: 0,
    width: output.width, height: output.height, destWidth: output.width, destHeight: output.height,
    fileType: fileType || 'jpg', quality: 0.95,
    success: result => resolve(result.tempFilePath), fail: reject }));
}

function renderRecipe(options) {
  const recipe = normalizeRecipe(options.recipe), canvas = options.canvas;
  return loadImage(canvas, options.src).then((image) => {
    if (!image.width || !image.height) throw new Error('empty source image');
    if (options.isCurrent && !options.isCurrent()) throw new Error('stale render');
    const geometry = buildTransform(image.width, image.height, recipe);
    const output = getOutputSize(geometry.width, geometry.height, options.maxEdge || 2560);
    canvas.width = output.width;
    canvas.height = output.height;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, output.width, output.height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    const sx = output.width / geometry.width, sy = output.height / geometry.height, m = geometry.matrix;
    ctx.setTransform(m[0]*sx, m[1]*sy, m[2]*sx, m[3]*sy, m[4]*sx, m[5]*sy);
    ctx.drawImage(image, 0, 0, image.width, image.height);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    return applyAdjustments(ctx, output.width, output.height, recipe.adjustments).then(() => {
      if (options.isCurrent && !options.isCurrent()) throw new Error('stale render');
      return exportCanvas(canvas, output, options.fileType).then(photoPath => ({
        photoPath, width: output.width, height: output.height,
        sourceWidth: geometry.width, sourceHeight: geometry.height
      }));
    });
  });
}

module.exports = { FULL_CROP, normalizeGeometry, normalizeRecipe, isEditableRecipe, isIdentity,
  appendGeometry, multiply, buildTransform, getCanvas, loadImage, exportCanvas, renderRecipe };
