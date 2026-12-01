const GUIDE_SIZES = [
  { label: '示例大小', factor: 1 },
  { label: '人物更小', factor: 0.82 },
  { label: '人物更大', factor: 1.16 }
];

const FREE_SUBJECT = { w: 0.28, h: 0.44 };
const EDGE = 0.02;

const CLASS_RECTS = {
  'person-left-bottom': { x: 0.14, y: 0.53, w: 0.24, h: 0.37 },
  'person-right-bottom': { x: 0.62, y: 0.53, w: 0.24, h: 0.37 },
  'person-right-middle': { x: 0.63, y: 0.29, w: 0.24, h: 0.37 },
  'person-left-middle': { x: 0.13, y: 0.29, w: 0.24, h: 0.37 },
  'person-left-wide': { x: 0.09, y: 0.44, w: 0.23, h: 0.34 },
  'person-right-wide': { x: 0.68, y: 0.44, w: 0.23, h: 0.34 },
  'person-front-center': { x: 0.37, y: 0.46, w: 0.26, h: 0.42 },
  'person-back-center': { x: 0.43, y: 0.28, w: 0.18, h: 0.27 },
  'person-couple-wide': { x: 0.38, y: 0.44, w: 0.24, h: 0.34 },
  'person-tiny-bottom': { x: 0.18, y: 0.56, w: 0.14, h: 0.3 },
  'person-tiny-right-bottom': { x: 0.68, y: 0.56, w: 0.14, h: 0.3 },
  'object-right-top': { x: 0.6, y: 0.22, w: 0.3, h: 0.27 },
  'object-left-top': { x: 0.1, y: 0.22, w: 0.3, h: 0.27 },
  'object-line-bottom': { x: 0.1, y: 0.59, w: 0.42, h: 0.24 },
  'object-edge-left': { x: 0.07, y: 0.22, w: 0.22, h: 0.48 },
  'object-edge-right': { x: 0.71, y: 0.22, w: 0.22, h: 0.48 },
  'object-window-right': { x: 0.62, y: 0.2, w: 0.31, h: 0.48 },
  'object-window-left': { x: 0.07, y: 0.2, w: 0.31, h: 0.48 },
  'object-table-bottom': { x: 0.28, y: 0.68, w: 0.48, h: 0.23 },
  'object-center': { x: 0.35, y: 0.42, w: 0.3, h: 0.2 }
};

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function percent(value) {
  return `${(value * 100).toFixed(2)}%`;
}

function rectStyle(rect) {
  return `left:${percent(rect.x)};top:${percent(rect.y)};width:${percent(rect.w)};height:${percent(rect.h)}`;
}

function labelStyle(rect, placement) {
  const center = rect.x + rect.w / 2;
  const horizontal = center > 0.58
    ? `right:${percent(clamp(1 - (rect.x + rect.w), EDGE, 0.4))}`
    : `left:${percent(clamp(rect.x, EDGE, 0.6))}`;
  const top = placement === 'bottom'
    ? clamp(rect.y + rect.h - 0.08, EDGE, 0.88)
    : clamp(rect.y - 0.07, EDGE, 0.86);
  return `${horizontal};top:${percent(top)}`;
}

function mirrorRect(rect) {
  return { x: 1 - rect.x - rect.w, y: rect.y, w: rect.w, h: rect.h };
}

function scaleRect(rect, factor) {
  const requested = Number(factor);
  if (!Number.isFinite(requested) || requested === 1) return Object.assign({}, rect);
  const fitted = Math.min(Math.max(0.1, requested), (1 - EDGE * 2) / rect.w, (1 - EDGE * 2) / rect.h);
  const w = rect.w * fitted;
  const h = rect.h * fitted;
  return {
    x: clamp(rect.x + (rect.w - w) / 2, EDGE, 0.98 - w),
    y: clamp(rect.y + rect.h - h, EDGE, 0.98 - h),
    w,
    h
  };
}

function getGuideSizeOptions(template) {
  const source = template || {};
  const overlay = source.overlay || {};
  const fixed = source.personVisible === false || !overlay.personRect
    || source.people === '双人' || overlay.personRole === 'hand'
    || overlay.personRole === 'group' || overlay.objectRole === 'person';
  return fixed ? GUIDE_SIZES.slice(0, 1) : GUIDE_SIZES;
}

function buildGuidePreview(template) {
  const source = template || {};
  const overlay = source.overlay || {};
  const personRect = source.personVisible === false ? null : overlay.personRect;
  const wide = source.orientation === '横幅';
  return {
    ratio: wide ? '4:3' : '3:4',
    ratioClass: wide ? 'wide' : 'tall',
    paddingBottom: wide ? '75%' : '133.333333%',
    personVisible: !!personRect,
    personStyle: personRect ? rectStyle(personRect) : '',
    objectStyle: overlay.objectRect ? rectStyle(overlay.objectRect) : '',
    personIsBox: overlay.personRole === 'hand' || overlay.personRole === 'group',
    objectIsPerson: overlay.objectRole === 'person',
    personLabel: overlay.personLabel || '人物放这里',
    objectLabel: overlay.objectLabel || '主体放这里'
  };
}

function getGuideRoleNames(template) {
  const source = template || {};
  const overlay = source.overlay || {};
  if (overlay.objectRole === 'person') return { person: '人物 A', object: '人物 B' };
  return {
    person: overlay.personRole === 'hand' ? '手部' : (source.people === '双人' ? '两个人' : '人物'),
    object: '主体'
  };
}

function mirrorDirectionText(text) {
  if (!text) return text || '';
  return String(text).replace(/[左右]/g, (char) => (char === '左' ? '右' : '左'));
}

function getFreeSubjectRect(centerX, centerY) {
  return getAnchoredRect(centerX, centerY, FREE_SUBJECT, { minY: 0.06, maxY: 0.9 });
}

function getClassRect(className) {
  const rect = CLASS_RECTS[className];
  return rect ? Object.assign({}, rect) : null;
}

function getAnchoredRect(centerX, centerY, size, bounds) {
  const minY = bounds && Number.isFinite(bounds.minY) ? bounds.minY : EDGE;
  const maxY = bounds && Number.isFinite(bounds.maxY) ? bounds.maxY : 1 - EDGE;
  const w = clamp(size.w, 0.14, 1 - EDGE * 2);
  const h = clamp(size.h, 0.16, maxY - minY);
  return {
    x: clamp(centerX - w / 2, EDGE, 0.98 - w),
    y: clamp(centerY - h / 2, minY, maxY - h),
    w,
    h
  };
}

function getOppositeRect(anchor, size) {
  const anchorCenterX = anchor.x + anchor.w / 2;
  const anchorCenterY = anchor.y + anchor.h / 2;
  const w = clamp(size.w, 0.14, 0.62);
  const h = clamp(size.h, 0.16, 0.7);
  const x = anchorCenterX < 0.5 ? 0.98 - w : EDGE;
  const maxY = Math.max(0.06, 0.92 - h);
  const y = anchorCenterY < 0.5
    ? clamp(0.56, 0.06, maxY)
    : clamp(0.08, 0.06, maxY);
  return { x, y, w, h };
}

module.exports = {
  GUIDE_SIZES,
  rectStyle,
  labelStyle,
  mirrorRect,
  scaleRect,
  getGuideSizeOptions,
  buildGuidePreview,
  getGuideRoleNames,
  mirrorDirectionText,
  getFreeSubjectRect,
  getAnchoredRect,
  getOppositeRect,
  getClassRect
};
