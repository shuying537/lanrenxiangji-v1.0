const KEYS = {
  favorites: 'lazy_camera_favorites',
  recent: 'lazy_camera_recent',
  works: 'lazy_camera_works',
  customs: 'lazy_camera_customs'
};

const RECENT_LIMIT = 6;
const WORKS_LIMIT = 30;
const CUSTOM_LIMIT = 12;
const STORED_EDGE = 1800;

function readList(key) {
  const value = wx.getStorageSync(key);
  return Array.isArray(value) ? value : [];
}

function getFavorites() {
  return readList(KEYS.favorites);
}

function isFavorite(id) {
  return getFavorites().indexOf(id) !== -1;
}

function toggleFavorite(id) {
  const favorites = getFavorites();
  const next = favorites.indexOf(id) === -1
    ? favorites.concat(id)
    : favorites.filter((item) => item !== id);
  wx.setStorageSync(KEYS.favorites, next);
  return next;
}

function getRecentIds() {
  return readList(KEYS.recent);
}

function addRecentTemplate(id) {
  const next = [id]
    .concat(getRecentIds().filter((item) => item !== id))
    .slice(0, RECENT_LIMIT);
  wx.setStorageSync(KEYS.recent, next);
  return next;
}

function clearFavoritesAndRecent() {
  wx.removeStorageSync(KEYS.favorites);
  wx.removeStorageSync(KEYS.recent);
}

function getWorks() {
  return readList(KEYS.works);
}

function setWorks(works) {
  wx.setStorageSync(KEYS.works, works);
}

function removeFile(filePath) {
  if (!filePath || typeof filePath !== 'string') return;
  if (filePath.indexOf(wx.env.USER_DATA_PATH) !== 0) return;
  try {
    wx.getFileSystemManager().unlinkSync(filePath);
  } catch (error) {
    // The file may already be gone; the record is what matters.
  }
}

function getWorkFiles(work) {
  return [work && work.photoPath, work && work.originalPath, work && work.thumbnailPath]
    .filter((path, index, paths) => path && paths.indexOf(path) === index);
}

function removeUnusedFiles(paths, protectedPaths) {
  const used = getWorks().reduce((all, work) => all.concat(getWorkFiles(work)), protectedPaths || []);
  (paths || []).forEach((path) => { if (used.indexOf(path) === -1) removeFile(path); });
}

function addWork(work) {
  const previous = getWorks();
  const next = [work]
    .concat(previous.filter((item) => item.id !== work.id))
    .slice(0, WORKS_LIMIT);
  // Commit the records before removing files, so a failed write keeps old works usable.
  setWorks(next);
  previous.forEach((item) => {
    removeUnusedFiles(getWorkFiles(item));
  });
  return next;
}

function updateWork(id, patch) {
  const next = getWorks().map((item) => (
    item.id === id ? Object.assign({}, item, patch) : item
  ));
  setWorks(next);
  return next;
}

function removeWork(id) {
  const works = getWorks();
  const target = works.find((item) => item.id === id);
  const next = works.filter((item) => item.id !== id);
  setWorks(next);
  if (target) removeUnusedFiles(getWorkFiles(target));
  return next;
}

function clampUnit(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function sanitizeRect(raw) {
  if (!raw) return null;
  const x = Number(raw.x);
  const y = Number(raw.y);
  const w = Number(raw.w);
  const h = Number(raw.h);
  if (![x, y, w, h].every(Number.isFinite)) return null;
  const width = clampUnit(w, 0.08, 0.96);
  const height = clampUnit(h, 0.08, 0.96);
  return {
    x: Math.round(clampUnit(x, 0, 1 - width) * 10000) / 10000,
    y: Math.round(clampUnit(y, 0, 1 - height) * 10000) / 10000,
    w: Math.round(width * 10000) / 10000,
    h: Math.round(height * 10000) / 10000
  };
}

function normalizeCustom(raw) {
  if (!raw || !raw.id) return null;
  const objectRect = sanitizeRect(raw.objectRect);
  if (!objectRect) return null;
  const personRect = sanitizeRect(raw.personRect);
  const objectIsPerson = raw.objectRole === 'person' || /^人物\s*B/.test(raw.objectLabel || '');
  const personRole = raw.personRole === 'hand' || raw.personRole === 'group'
    ? raw.personRole
    : (/手/.test(raw.personLabel || '') ? 'hand' : (raw.people === '双人' && !objectIsPerson ? 'group' : 'person'));
  return {
    id: String(raw.id),
    name: String(raw.name || '我的构图').trim().slice(0, 12),
    createdAt: Number(raw.createdAt) || 0,
    ratio: raw.ratio === '4:3' ? '4:3' : '3:4',
    people: raw.people === '双人' ? '双人' : '单人',
    personVisible: !!personRect && raw.personVisible !== false,
    personRect,
    objectRect,
    personRole,
    objectRole: objectIsPerson ? 'person' : 'object',
    personLabel: String(raw.personLabel || '人物放这里').slice(0, 12),
    objectLabel: String(raw.objectLabel || '主体放这里').slice(0, 12),
    sourceTemplateId: raw.sourceTemplateId ? String(raw.sourceTemplateId) : ''
  };
}

function getCustoms() {
  return readList(KEYS.customs)
    .map(normalizeCustom)
    .filter(Boolean)
    .sort((a, b) => b.createdAt - a.createdAt);
}

function setCustoms(customs) {
  wx.setStorageSync(KEYS.customs, customs);
}

function addCustom(custom) {
  const normalized = normalizeCustom(custom);
  const previous = getCustoms();
  if (!normalized) return { ok: false, reason: 'invalid', customs: previous };
  if (previous.length >= CUSTOM_LIMIT) return { ok: false, reason: 'limit', customs: previous };
  const next = [normalized].concat(previous).slice(0, CUSTOM_LIMIT);
  setCustoms(next);
  return { ok: true, custom: normalized, customs: next };
}

function findCustom(id) {
  if (!id) return null;
  return getCustoms().find((item) => item.id === id) || null;
}

function removeCustom(id) {
  const next = getCustoms().filter((item) => item.id !== id);
  setCustoms(next);
  return next;
}

function clearCustoms() {
  wx.removeStorageSync(KEYS.customs);
}

function getImageInfo(src) {
  return new Promise((resolve, reject) => {
    wx.getImageInfo({ src, success: resolve, fail: reject });
  });
}

function compressImage(src, width, height) {
  return new Promise((resolve, reject) => {
    wx.compressImage({
      src,
      quality: 82,
      compressedWidth: width,
      compressedHeight: height,
      success: resolve,
      fail: () => {
        wx.compressImage({ src, quality: 82, success: resolve, fail: reject });
      }
    });
  });
}

function ensureWorkDir() {
  const dir = `${wx.env.USER_DATA_PATH}/works`;
  try {
    wx.getFileSystemManager().mkdirSync(dir, true);
  } catch (error) {
    // Directory already exists or cannot be created; copy will report the real error.
  }
  return dir;
}

function copyToUserFile(tempPath, destPath) {
  return new Promise((resolve, reject) => {
    wx.getFileSystemManager().copyFile({
      srcPath: tempPath,
      destPath,
      success: () => resolve(destPath),
      fail: reject
    });
  });
}

function persistPhoto(tempPath) {
  if (!tempPath) return Promise.reject(new Error('missing photo'));
  return getImageInfo(tempPath)
    .then((info) => {
      const maxEdge = Math.max(info.width, info.height);
      const scale = maxEdge > STORED_EDGE ? STORED_EDGE / maxEdge : 1;
      return compressImage(
        tempPath,
        Math.max(1, Math.round(info.width * scale)),
        Math.max(1, Math.round(info.height * scale))
      );
    })
    .catch(() => compressImage(tempPath))
    .then((result) => {
      const compressedPath = result.tempFilePath || tempPath;
      const match = /\.([a-zA-Z0-9]+)(?:\?|$)/.exec(compressedPath);
      const ext = match ? match[1].toLowerCase() : 'jpg';
      const destPath = `${ensureWorkDir()}/work_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${ext}`;
      return copyToUserFile(compressedPath, destPath);
    });
}

function persistOriginal(src) {
  if (!src) return Promise.reject(new Error('missing original'));
  const match = /\.([a-zA-Z0-9]+)(?:\?|$)/.exec(src);
  const ext = match ? match[1].toLowerCase() : 'jpg';
  const dest = `${ensureWorkDir()}/original_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${ext}`;
  return copyToUserFile(src, dest);
}

function persistWorkAssets(photo, original, existingOriginal) {
  let photoPath;
  return persistPhoto(photo).then((saved) => {
    photoPath = saved;
    return original && original !== existingOriginal ? persistOriginal(original) : (existingOriginal || null);
  }).then(originalPath => ({ photoPath, originalPath }))
    .catch(error => { if (photoPath) removeFile(photoPath); throw error; });
}

module.exports = {
  KEYS,
  RECENT_LIMIT,
  WORKS_LIMIT,
  CUSTOM_LIMIT,
  getFavorites,
  isFavorite,
  toggleFavorite,
  getRecentIds,
  addRecentTemplate,
  clearFavoritesAndRecent,
  getWorks,
  addWork,
  updateWork,
  removeWork,
  persistPhoto,
  persistOriginal,
  persistWorkAssets,
  getWorkFiles,
  removeUnusedFiles,
  removeFile,
  getCustoms,
  addCustom,
  findCustom,
  removeCustom,
  clearCustoms
};
