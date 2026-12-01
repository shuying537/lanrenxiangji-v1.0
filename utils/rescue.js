// 接收识别 / 手动框选 / 引导估算的范围；几何裁切本身不承担识别。
// 先保证主体不被裁掉，再谈三分法；没有明显改善时宁可不给建议。
const { getAnchoredRect } = require('./guide');

const MARGIN = 0.04;
const MIN_PERSON_SIZE = { w: 0.18, h: 0.34 };
const MIN_OBJECT_SIZE = { w: 0.2, h: 0.2 };
const RELATIVE_MARGIN = 0.06;
const BASE_WIDTH = 0.74;
const TIGHT_WIDTH = 0.58;
const MAX_WIDTH = 0.9;
const SUBJECT_Y = 0.56;
const LEFT_TARGET = 1 / 3;
const RIGHT_TARGET = 2 / 3;

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function round(value) {
  return Math.round(value * 10000) / 10000;
}

function getSubjectCenter(subject) {
  if (!subject) return null;
  const x = Number(subject.x);
  const y = Number(subject.y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  return {
    x: clamp(x, 0, 1),
    y: clamp(y, 0, 1)
  };
}

function getRectCenter(rect) {
  if (!rect) return null;
  const x = Number(rect.x);
  const y = Number(rect.y);
  const w = Number(rect.w);
  const h = Number(rect.h);
  if (![x, y, w, h].every(Number.isFinite)) return null;
  return { x: x + w / 2, y: y + h / 2 };
}

function unionRect(a, b) {
  if (!a) return b || null;
  if (!b) return a || null;
  const left = Math.min(a.x, b.x);
  const top = Math.min(a.y, b.y);
  const right = Math.max(a.x + a.w, b.x + b.w);
  const bottom = Math.max(a.y + a.h, b.y + b.h);
  return {
    x: left,
    y: top,
    w: right - left,
    h: bottom - top
  };
}

function getMinWidth(rect, margin) {
  if (!rect) return 0;
  return Math.max(Number(rect.w) || 0, Number(rect.h) || 0) + margin * 2;
}

function containsRect(window, rect, margin) {
  if (!window || !rect) return true;
  const m = margin || 0;
  return rect.x >= window.x + m - 0.0001
    && rect.y >= window.y + m - 0.0001
    && rect.x + rect.w <= window.x + window.w - m + 0.0001
    && rect.y + rect.h <= window.y + window.h - m + 0.0001;
}

function buildWindow(center, targetX, width, subjectRect) {
  const f = clamp(width, 0.2, 0.96);
  const pad = Math.max(MARGIN, f * RELATIVE_MARGIN);
  let x = center.x - targetX * f;
  let y = center.y - SUBJECT_Y * f;
  if (subjectRect) {
    x = Math.min(x, subjectRect.x - pad);
    x = Math.max(x, subjectRect.x + subjectRect.w + pad - f);
    y = Math.min(y, subjectRect.y - pad);
    y = Math.max(y, subjectRect.y + subjectRect.h + pad - f);
  }
  return {
    x: round(clamp(x, 0, 1 - f)),
    y: round(clamp(y, 0, 1 - f)),
    w: round(f),
    h: round(f)
  };
}

function getActualX(center, rect) {
  if (!rect.w) return 0.5;
  return (center.x - rect.x) / rect.w;
}

function pickSide(center, personRect, objectRect, hasPerson) {
  if (hasPerson && personRect && objectRect) {
    const person = getRectCenter(personRect);
    const object = getRectCenter(objectRect);
    // 人物和地标分居两侧时，把人物放在地标的反方向。
    if (person && object && Math.abs(object.x - person.x) > 0.08) {
      return object.x > person.x ? 'left' : 'right';
    }
  }
  return center.x <= 0.5 ? 'left' : 'right';
}

function buildSideOption(side, center, width, subjectRect, subjectName, objectRect, objectName) {
  const targetX = side === 'left' ? LEFT_TARGET : RIGHT_TARGET;
  const rect = buildWindow(center, targetX, width, subjectRect);
  if (subjectRect && !containsRect(rect, subjectRect, MARGIN * 0.5)) return null;
  const actualX = getActualX(center, rect);
  let desc = side === 'left'
    ? '右侧留出空间，画面更平衡'
    : '左侧留出空间，画面更平衡';
  if (subjectName !== '主体' && objectRect && !containsRect(rect, objectRect, 0)) {
    desc = `更聚焦${subjectName}，${objectName}可能被裁掉`;
  }
  return {
    id: side,
    target: side,
    label: Math.abs(actualX - targetX) <= 0.045
      ? `让${subjectName}靠${side === 'left' ? '左' : '右'}三分线`
      : `保留${subjectName}，适度收紧`,
    desc: Math.abs(actualX - targetX) <= 0.045 ? desc : `受画面边缘限制，优先保留完整${subjectName}`,
    rect,
    actualX: round(actualX)
  };
}

function buildBothOption(personRect, objectRect, subjectName, objectName) {
  if (!personRect || !objectRect) return null;
  const union = unionRect(personRect, objectRect);
  const width = clamp(Math.max(union.w, union.h) + MARGIN * 3, 0.6, MAX_WIDTH);
  // 需要很宽的裁切才能同时保住两者，说明和原图差别不大，不硬凑建议。
  if (width > 0.9) return null;
  const center = getRectCenter(union);
  if (!center) return null;
  const rect = buildWindow(center, 0.5, width, union);
  if (!containsRect(rect, personRect, MARGIN * 0.5)
    || !containsRect(rect, objectRect, MARGIN * 0.5)) {
    return null;
  }
  const personCenter = getRectCenter(personRect);
  return {
    id: 'both',
    target: 'both',
    label: `${subjectName}和${objectName}都保留`,
    desc: `完整保留${subjectName}和${objectName}`,
    rect,
    actualX: personCenter ? round(getActualX(personCenter, rect)) : 0.5
  };
}

function buildTightOption(center, subjectRect, subjectName, objectRect, objectName) {
  const minWidth = subjectRect ? getMinWidth(subjectRect, MARGIN * 1.5) : 0;
  if (minWidth > 0.78) return null;
  const width = clamp(Math.max(TIGHT_WIDTH, minWidth), 0.48, 0.78);
  const targetX = center.x < 0.42
    ? LEFT_TARGET
    : (center.x > 0.58 ? RIGHT_TARGET : 0.5);
  const rect = buildWindow(center, targetX, width, subjectRect);
  if (subjectRect && !containsRect(rect, subjectRect, MARGIN * 0.5)) return null;
  let desc = '去掉两侧多余留白，让主体更突出';
  if (objectRect && !containsRect(rect, objectRect, 0)) {
    desc = `偏特写，${objectName}可能被裁掉`;
  }
  return {
    id: 'tight',
    target: 'tight',
    label: '再收紧一点',
    desc,
    rect,
    actualX: round(getActualX(center, rect))
  };
}

function isSameRect(a, b) {
  return Math.abs(a.x - b.x) < 0.03
    && Math.abs(a.y - b.y) < 0.03
    && Math.abs(a.w - b.w) < 0.04;
}

function buildRescueCrops(options) {
  const opts = options || {};
  const center = getSubjectCenter(opts.subject);
  if (!center) return [];
  const personRect = opts.personRect || null;
  const objectRect = opts.objectRect || null;
  const hasPerson = opts.hasPerson !== undefined ? !!opts.hasPerson : !!personRect;
  const subjectName = opts.subjectName || (hasPerson ? '人物' : '主体');
  const objectName = opts.objectName || '背景';
  const subjectRect = hasPerson && personRect
    ? personRect
    : (opts.subjectRect || objectRect || null);
  const protectedRects = (opts.protectedRects || []).filter(rect => rect
    && [rect.x, rect.y, rect.w, rect.h].every(Number.isFinite) && rect.w > 0 && rect.h > 0);
  const primaryRect = protectedRects.reduce((rect, item) => unionRect(rect, item), subjectRect);
  const minWidth = primaryRect ? getMinWidth(primaryRect, MARGIN) : 0;
  const result = [];

  if (minWidth <= 0.86) {
    const side = pickSide(center, personRect, objectRect, hasPerson);
    const baseWidth = clamp(Math.max(BASE_WIDTH, minWidth + MARGIN), 0.58, 0.88);
    const sideOption = buildSideOption(side, center, baseWidth, primaryRect, subjectName, objectRect, objectName);
    if (sideOption) result.push(sideOption);
  }

  const both = buildBothOption(personRect, objectRect, subjectName, objectName);
  if (both && !result.some((item) => isSameRect(item.rect, both.rect))) {
    result.push(both);
  }

  const tight = buildTightOption(center, primaryRect, subjectName, objectRect, objectName);
  if (tight && !result.some((item) => isSameRect(item.rect, tight.rect))) {
    result.push(tight);
  }

  return result.filter(option => protectedRects.every(rect => containsRect(option.rect, rect, 0))).slice(0, 3);
}

function buildSubjectRectFromPoint(point, guideRect, role) {
  if (!point || !Number.isFinite(Number(point.x)) || !Number.isFinite(Number(point.y))) {
    return null;
  }
  const base = guideRect
    || (role === 'person' ? { w: 0.24, h: 0.37 } : { w: 0.28, h: 0.3 });
  const min = role === 'person' ? MIN_PERSON_SIZE : MIN_OBJECT_SIZE;
  const w = Math.max(Number(base.w) || 0, min.w);
  const h = Math.max(Number(base.h) || 0, min.h);
  return getAnchoredRect(point.x, point.y, { w, h }, { minY: 0.04, maxY: 0.96 });
}

function getCoverScale(width, height, angleDeg) {
  const w = Number(width);
  const h = Number(height);
  if (!w || !h) return 1;
  const rad = Math.abs(Number(angleDeg) || 0) * Math.PI / 180;
  const cos = Math.abs(Math.cos(rad));
  const sin = Math.abs(Math.sin(rad));
  return Math.max(
    (w * cos + h * sin) / w,
    (w * sin + h * cos) / h
  ) * 1.02;
}

module.exports = {
  buildRescueCrops,
  buildSubjectRectFromPoint,
  getCoverScale
};
