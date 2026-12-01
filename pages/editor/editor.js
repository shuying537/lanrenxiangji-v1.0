const { addWork, updateWork, getWorks, persistWorkAssets, getWorkFiles, removeUnusedFiles, removeFile } = require('../../utils/storage');
const { saveToAlbum, showAlbumDeniedModal } = require('../../utils/album');
const {
  getFrameSize,
  getBaseScale,
  clampOffsets,
  getSourceCrop,
  getZoomedOffset,
  getOrientedSize,
  clamp
} = require('../../utils/crop');
const { templates } = require('../../data/templates');
const { FILTER_LABELS } = require('../../utils/format');
const { track } = require('../../utils/analytics');
const { FILTERS, normalizeAdjustments } = require('../../utils/filters');
const { normalizeRecipe, normalizeGeometry, isEditableRecipe, getCanvas, renderRecipe } = require('../../utils/image');

const RATIOS = ['3:4', '4:5', '4:3', '16:9', '1:1', '9:16'];
const MIN_ZOOM = 1;
const MAX_ZOOM = 4;
const MAX_EXPORT_EDGE = 2560;
const HISTORY_LIMIT = 20;

Page({
  data: {
    sourcePath: '',
    sourceWidth: 0,
    sourceHeight: 0,
    previewPath: '',
    previewLoading: false,
    sourceLoading: false,
    editableOriginal: false,
    exposure: 0,
    contrast: 0,
    saturation: 0,
    temperature: 0,
    currentRatio: 'original',
    currentFilter: 'original',
    filterLevel: 100,
    rotation: 0,
    flipX: false,
    frameW: 0,
    frameH: 0,
    displayW: 0,
    displayH: 0,
    imageW: 0,
    imageH: 0,
    offsetX: 0,
    offsetY: 0,
    cropZoom: 1,
    baseScale: 1,
    compareOriginal: false,
    saving: false,
    canUndo: false,
    canRedo: false,
    templateId: '',
    templateStyle: null,
    templateStyleLabel: '',
    templateApplied: false,
    autoEnhanced: false,
    bakedFilter: '',
    moreOpen: false,
    workId: '',
    ratioOptions: [
      { value: 'original', label: '原图' },
      { value: '3:4', label: '3:4' },
      { value: '4:5', label: '4:5' },
      { value: '1:1', label: '1:1' },
      { value: '9:16', label: '9:16' },
      { value: '4:3', label: '4:3' },
      { value: '16:9', label: '16:9' }
    ],
    filterOptions: [
      { value: 'original', label: '原图' },
      { value: 'warm', label: '暖调' },
      { value: 'fresh', label: '清透' },
      { value: 'vintage', label: '复古' }
    ],
    errorMessage: '',
    canOpenSettings: false
  },

  onLoad(options) {
    this.pageAlive = true;
    this.deferredSourcePaths = [];
    this.pendingSave = null;
    this.previewSeq = 0;
    this.previewQueue = Promise.resolve();
    this.previewFiles = [];
    this.baseStages = [];
    let sourcePath = '';
    try {
      sourcePath = decodeURIComponent(options.src || '');
    } catch (error) {
      sourcePath = '';
    }
    if (!sourcePath) {
      this.setData({ errorMessage: '没有找到需要编辑的照片。' });
      return;
    }
    const ratio = RATIOS.indexOf(options.ratio) !== -1 ? options.ratio : 'original';
    const filter = FILTERS[options.filter] ? options.filter : 'original';
    const template = options.templateId
      ? templates.find((item) => item.id === options.templateId)
      : null;
    const templateStyle = template && template.editStyle && FILTERS[template.editStyle.filter]
      ? {
        filter: template.editStyle.filter,
        level: Math.round(clamp(Number(template.editStyle.level) || 100, 0, 100))
      }
      : null;
    const templateApplied = !!(templateStyle && !options.workId && options.enhanced !== '1');
    const existingWork = options.workId
      ? getWorks().find((item) => item.id === options.workId)
      : null;
    let incomingRecipe = null;
    try { incomingRecipe = options.recipe ? JSON.parse(decodeURIComponent(options.recipe)) : null; } catch (error) { incomingRecipe = null; }
    if (!isEditableRecipe(incomingRecipe)) incomingRecipe = null;
    const supplied = isEditableRecipe(incomingRecipe) ? incomingRecipe
      : (existingWork && existingWork.originalPath && isEditableRecipe(existingWork.editRecipe) ? existingWork.editRecipe : null);
    this.rootSourcePath = supplied && existingWork && !incomingRecipe ? existingWork.originalPath : sourcePath;
    this.storedOriginalPath = existingWork && existingWork.originalPath === this.rootSourcePath ? existingWork.originalPath : '';
    this.initialRecipe = supplied ? normalizeRecipe(supplied) : null;
    if (this.initialRecipe) {
      this.baseStages = this.initialRecipe.stages;
      this.pendingGeometry = this.initialRecipe.edit;
      if (this.pendingGeometry.straighten) {
        this.baseStages = this.baseStages.concat(this.pendingGeometry);
        this.pendingGeometry = normalizeGeometry({ ratio: this.pendingGeometry.ratio });
      }
    }
    const workFilter = existingWork && existingWork.filter
      && FILTERS[existingWork.filter] && existingWork.filter !== 'original'
      ? existingWork.filter
      : '';
    const bakedFilter = options.bakedFilter && FILTERS[options.bakedFilter] && options.bakedFilter !== 'original'
      ? options.bakedFilter
      : workFilter;
    const autoEnhanced = !supplied && (options.enhanced === '1' || !!bakedFilter || !!workFilter);
    const adjustments = supplied ? normalizeAdjustments(supplied.adjustments) : normalizeAdjustments({
      filter: templateApplied ? templateStyle.filter : filter,
      level: templateApplied ? templateStyle.level : 100
    });
    this.setData({
      sourcePath,
      currentRatio: this.pendingGeometry ? this.pendingGeometry.ratio : ratio,
      currentFilter: adjustments.filter,
      filterLevel: adjustments.level,
      exposure: adjustments.exposure,
      contrast: adjustments.contrast,
      saturation: adjustments.saturation,
      temperature: adjustments.temperature,
      rotation: this.pendingGeometry ? this.pendingGeometry.rotation : 0,
      flipX: this.pendingGeometry ? this.pendingGeometry.flipX : false,
      editableOriginal: !!supplied || !autoEnhanced,
      templateId: options.templateId || '',
      templateStyle,
      templateStyleLabel: templateStyle
        ? `${FILTER_LABELS[templateStyle.filter] || '原图'} ${templateStyle.level}%`
        : '',
      templateApplied: !supplied && templateApplied,
      autoEnhanced,
      bakedFilter,
      workId: options.workId || ''
    }, () => {
      this.loadSource();
    });
    wx.setNavigationBarTitle({ title: '调整照片' });
  },

  onUnload() {
    this.pageAlive = false;
    this.previewSeq = (this.previewSeq || 0) + 1;
    this.sourceLoadSeq = (this.sourceLoadSeq || 0) + 1;
    if (this.previewTimer) clearTimeout(this.previewTimer);
    this.clearPreviewFiles();
    if (!this.data.saving) this.cleanupSourceFiles();
  },

  cleanupSourceFiles() {
    const usedPaths = getWorks().reduce((all, work) => all.concat(getWorkFiles(work)), []);
    (this.deferredSourcePaths || []).forEach((path) => {
      if (usedPaths.indexOf(path) === -1) removeFile(path);
    });
    this.deferredSourcePaths = [];
  },

  onResize() {
    setTimeout(() => this.measurePreview(false), 0);
  },

  onPageScroll(event) {
    this.pageScrollTop = event.scrollTop || 0;
  },

  loadSource() {
    this.previewSeq = (this.previewSeq || 0) + 1;
    if (this.previewTimer) clearTimeout(this.previewTimer);
    const seq = (this.sourceLoadSeq || 0) + 1;
    this.sourceLoadSeq = seq;
    const root = this.rootSourcePath || this.data.sourcePath;
    if (this.pageAlive) this.setData({ sourceLoading: true });
    return new Promise((resolve, reject) => wx.getImageInfo({ src: root, success: resolve, fail: reject }))
      .then((info) => {
        if (!this.pageAlive || seq !== this.sourceLoadSeq) return;
        this.rootSize = { width: info.width, height: info.height };
        if (!(this.baseStages || []).length) return { photoPath: root, sourceWidth: info.width, sourceHeight: info.height };
        return getCanvas(this, '#baseCanvas').then(canvas => renderRecipe({ canvas, src: root,
          recipe: { stages: this.baseStages }, maxEdge: 1200, fileType: 'png',
          isCurrent: () => this.pageAlive && seq === this.sourceLoadSeq }));
      })
      .then((result) => {
        if (!result) return;
        if (!this.pageAlive || seq !== this.sourceLoadSeq) { this.removePreviewFile(result.photoPath); return; }
        const oldSource = this.data.sourcePath, oldPreview = this.data.previewPath;
        const owned = (this.previewFiles || []).slice();
        this.previewFiles = (this.previewFiles || []).filter(path => path !== oldSource && path !== oldPreview);
        if (result.photoPath !== root) this.previewFiles.push(result.photoPath);
        this.setData({ sourcePath: result.photoPath, previewPath: '', sourceLoading: false, sourceWidth: result.sourceWidth, sourceHeight: result.sourceHeight }, () => {
          if (owned.indexOf(oldSource) !== -1) this.removePreviewFile(oldSource);
          if (owned.indexOf(oldPreview) !== -1) this.removePreviewFile(oldPreview);
          this.measurePreview();
          this.applyFilterStyle();
        });
      })
      .catch(() => {
        if (this.pageAlive && seq === this.sourceLoadSeq) this.setData({ sourceLoading: false, frameW: 0, errorMessage: '读取原片失败，请返回重试。' });
      });
  },

  getAdjustments() {
    return normalizeAdjustments({ filter: this.data.currentFilter, level: this.data.filterLevel,
      exposure: this.data.exposure, contrast: this.data.contrast,
      saturation: this.data.saturation, temperature: this.data.temperature });
  },

  getEditRecipe() {
    const { frameW, frameH, sourceWidth, sourceHeight, rotation, flipX, baseScale, cropZoom, offsetX, offsetY, currentRatio } = this.data;
    const oriented = getOrientedSize(sourceWidth, sourceHeight, rotation);
    const crop = frameW && sourceWidth ? getSourceCrop(frameW, frameH, oriented.width, oriented.height, baseScale * cropZoom, offsetX, offsetY) : null;
    return normalizeRecipe({ stages: this.baseStages || [], adjustments: this.getAdjustments(), edit: {
      rotation, flipX, ratio: currentRatio,
      crop: crop ? { x: crop.left / oriented.width, y: crop.top / oriented.height, w: crop.width / oriented.width, h: crop.height / oriented.height } : undefined
    } });
  },

  removePreviewFile(path) {
    if (!path || path === this.rootSourcePath || path === this.data.sourcePath) return;
    try { wx.getFileSystemManager().unlinkSync(path); } catch (error) { /* Already reclaimed. */ }
  },

  clearPreviewFiles() {
    const paths = this.previewFiles || [];
    this.previewFiles = [];
    paths.forEach(path => {
      if (path !== this.rootSourcePath) {
        try { wx.getFileSystemManager().unlinkSync(path); } catch (error) { /* Already reclaimed. */ }
      }
    });
  },

  changeAdjustment(event) { this.setAdjustment(event, false); },
  commitAdjustment(event) { this.setAdjustment(event, true); },
  setAdjustment(event, commit) {
    if (this.data.saving || this.data.sourceLoading) return;
    const field = event.currentTarget.dataset.field;
    if (['exposure', 'contrast', 'saturation', 'temperature'].indexOf(field) === -1) return;
    const value = Math.round(clamp(Number(event.detail.value) || 0, -100, 100));
    this.setData({ [field]: value, compareOriginal: false }, () => {
      this.applyFilterStyle();
      if (commit) this.recordHistory();
    });
  },

  restoreOriginal() {
    if (this.data.saving || this.data.sourceLoading) return;
    this.baseStages = [];
    this.pendingGeometry = normalizeGeometry();
    this.setData({ currentRatio: 'original', currentFilter: 'original', filterLevel: 100,
      exposure: 0, contrast: 0, saturation: 0, temperature: 0, rotation: 0, flipX: false,
      cropZoom: 1, offsetX: 0, offsetY: 0, templateApplied: false, compareOriginal: false }, () => {
      this.loadSource().then(() => { if (this.pageAlive) this.recordHistory(); });
    });
  },

  measurePreview(reset) {
    if (!this.pageAlive || !this.data.sourceWidth) return;
    wx.createSelectorQuery()
      .in(this)
      .select('#previewArea')
      .boundingClientRect((rect) => {
        if (!rect || !rect.width || !rect.height) return;
        this.previewRect = rect;
        this.previewScrollTop = this.pageScrollTop || 0;
        this.layoutCrop(reset !== false);
      })
      .exec();
  },

  getTargetRatio() {
    if (this.data.currentRatio === 'original') {
      const oriented = getOrientedSize(
        this.data.sourceWidth,
        this.data.sourceHeight,
        this.data.rotation
      );
      if (oriented.width && oriented.height) {
        return oriented.width / oriented.height;
      }
      return 3 / 4;
    }
    const parts = this.data.currentRatio.split(':');
    return Number(parts[0]) / Number(parts[1]);
  },

  layoutCrop(resetZoom, resetOffset, done) {
    const { sourceWidth, sourceHeight } = this.data;
    if (!this.previewRect || !sourceWidth || !sourceHeight) return;
    const oriented = getOrientedSize(sourceWidth, sourceHeight, this.data.rotation);
    const frame = getFrameSize(this.previewRect.width, this.previewRect.height, this.getTargetRatio(), 12);
    const baseScale = getBaseScale(frame.width, frame.height, oriented.width, oriented.height);
    let zoom = resetZoom ? 1 : Number(clamp(this.data.cropZoom, MIN_ZOOM, MAX_ZOOM).toFixed(2));
    const keepOffset = resetOffset === undefined ? !resetZoom : !resetOffset;
    let initialX = keepOffset ? this.data.offsetX : 0, initialY = keepOffset ? this.data.offsetY : 0;
    if (this.pendingGeometry) {
      const crop = this.pendingGeometry.crop;
      zoom = Math.max(1, frame.width / (crop.w * oriented.width) / baseScale);
      const restoredScale = baseScale * zoom;
      initialX = (0.5 - crop.x - crop.w / 2) * oriented.width * restoredScale;
      initialY = (0.5 - crop.y - crop.h / 2) * oriented.height * restoredScale;
      this.pendingGeometry = null;
    }
    const scale = baseScale * zoom;
    const offsets = clampOffsets(
      initialX,
      initialY,
      frame.width,
      frame.height,
      oriented.width,
      oriented.height,
      scale
    );
    this.setData({
      frameW: frame.width,
      frameH: frame.height,
      baseScale,
      cropZoom: zoom,
      displayW: Math.round(oriented.width * scale),
      displayH: Math.round(oriented.height * scale),
      imageW: Math.round(sourceWidth * scale),
      imageH: Math.round(sourceHeight * scale),
      offsetX: offsets.offsetX,
      offsetY: offsets.offsetY,
      compareOriginal: false
    }, () => {
      if (!this.historyReady) {
        this.historyReady = true;
        this.resetHistory();
      }
      if (typeof done === 'function') done();
    });
  },

  applyFilterStyle() {
    if (!this.pageAlive || this.data.sourceLoading || !this.data.sourceWidth) return;
    const seq = (this.previewSeq || 0) + 1;
    this.previewSeq = seq;
    if (this.previewTimer) clearTimeout(this.previewTimer);
    this.setData({ previewLoading: true });
    this.previewTimer = setTimeout(() => {
      const recipe = normalizeRecipe({ stages: this.baseStages || [], adjustments: this.getAdjustments() });
      this.previewQueue = (this.previewQueue || Promise.resolve()).catch(() => null).then(() => {
        if (!this.pageAlive || seq !== this.previewSeq) return;
        return getCanvas(this, '#previewCanvas').then(canvas => renderRecipe({ canvas,
          src: this.rootSourcePath || this.data.sourcePath, recipe, maxEdge: 960, fileType: 'png',
          isCurrent: () => this.pageAlive && seq === this.previewSeq }));
      }).then((result) => {
        if (!result) return;
        if (!this.pageAlive || seq !== this.previewSeq) { this.removePreviewFile(result.photoPath); return; }
        const previous = this.data.previewPath;
        this.previewFiles = (this.previewFiles || []).filter(path => path !== previous).concat(result.photoPath);
        this.setData({ previewPath: result.photoPath, previewLoading: false }, () => this.removePreviewFile(previous));
      }).catch(() => {
        if (this.pageAlive && seq === this.previewSeq) this.setData({ previewLoading: false, errorMessage: '调色预览失败，请重试当前调整。' });
      });
    }, 70);
  },

  createSnapshot() {
    const {
      currentRatio,
      currentFilter,
      filterLevel,
      rotation,
      flipX,
      cropZoom,
      offsetX,
      offsetY,
      exposure, contrast, saturation, temperature
    } = this.data;
    return {
      currentRatio,
      currentFilter,
      filterLevel,
      rotation,
      flipX,
      cropZoom,
      offsetX,
      offsetY,
      exposure, contrast, saturation, temperature,
      baseStages: JSON.parse(JSON.stringify(this.baseStages || []))
    };
  },

  isSameSnapshot(a, b) {
    if (!a || !b) return false;
    return ['currentRatio', 'currentFilter', 'filterLevel', 'rotation', 'flipX', 'cropZoom', 'offsetX', 'offsetY', 'exposure', 'contrast', 'saturation', 'temperature']
      .every((key) => a[key] === b[key]) && JSON.stringify(a.baseStages) === JSON.stringify(b.baseStages);
  },

  resetHistory() {
    this.history = [this.createSnapshot()];
    this.historyIndex = 0;
    this.syncHistoryState();
  },

  recordHistory() {
    if (!this.pageAlive || !this.historyReady) return;
    const snapshot = this.createSnapshot();
    if (this.isSameSnapshot(this.history[this.historyIndex], snapshot)) return;
    this.history = this.history.slice(0, this.historyIndex + 1);
    this.history.push(snapshot);
    if (this.history.length > HISTORY_LIMIT) {
      this.history.shift();
    }
    this.historyIndex = this.history.length - 1;
    this.syncHistoryState();
  },

  syncHistoryState() {
    this.setData({
      canUndo: this.historyIndex > 0,
      canRedo: this.historyIndex < this.history.length - 1
    });
  },

  applySnapshot(snapshot) {
    const changedSource = JSON.stringify(this.baseStages || []) !== JSON.stringify(snapshot.baseStages || []);
    this.baseStages = JSON.parse(JSON.stringify(snapshot.baseStages || []));
    this.setData(Object.assign({}, snapshot, { compareOriginal: false }), () => {
      if (changedSource) {
        this.loadSource().then(() => {
          if (this.pageAlive) this.setData(snapshot, () => this.layoutCrop(false, false, () => this.syncHistoryState()));
        });
        return;
      }
      this.applyFilterStyle();
      if (this.previewRect && this.data.sourceWidth) {
        this.layoutCrop(false, false, () => this.syncHistoryState());
      } else {
        this.syncHistoryState();
      }
    });
  },

  undoEdit() {
    if (this.data.saving || this.data.sourceLoading) return;
    if (!this.historyReady || this.historyIndex <= 0) return;
    this.historyIndex -= 1;
    this.applySnapshot(this.history[this.historyIndex]);
  },

  redoEdit() {
    if (this.data.saving || this.data.sourceLoading) return;
    if (!this.historyReady || this.historyIndex >= this.history.length - 1) return;
    this.historyIndex += 1;
    this.applySnapshot(this.history[this.historyIndex]);
  },

  updateCrop(zoom, offsetX, offsetY, done) {
    const { baseScale, frameW, frameH, sourceWidth, sourceHeight, rotation } = this.data;
    const oriented = getOrientedSize(sourceWidth, sourceHeight, rotation);
    const scale = baseScale * zoom;
    const offsets = clampOffsets(offsetX, offsetY, frameW, frameH, oriented.width, oriented.height, scale);
    this.setData({
      cropZoom: zoom,
      displayW: Math.round(oriented.width * scale),
      displayH: Math.round(oriented.height * scale),
      imageW: Math.round(sourceWidth * scale),
      imageH: Math.round(sourceHeight * scale),
      offsetX: offsets.offsetX,
      offsetY: offsets.offsetY
    }, done);
  },

  selectRatio(event) {
    if (this.data.saving || this.data.sourceLoading) return;
    const value = event.currentTarget.dataset.value;
    this.setData({ currentRatio: value, compareOriginal: false }, () => {
      if (this.previewRect && this.data.sourceWidth) {
        this.layoutCrop(true, true, () => this.recordHistory());
      } else {
        this.measurePreview();
      }
    });
  },

  selectFilter(event) {
    if (this.data.saving || this.data.sourceLoading) return;
    const value = event.currentTarget.dataset.value;
    this.setData({ currentFilter: value, templateApplied: false, compareOriginal: false }, () => {
      this.applyFilterStyle();
      this.recordHistory();
    });
  },

  changeFilterLevel(event) {
    this.applyFilterLevel(event.detail.value, false);
  },

  commitFilterLevel(event) {
    this.applyFilterLevel(event.detail.value, true);
  },

  applyFilterLevel(value, commit) {
    if (this.data.saving || this.data.sourceLoading) return;
    const level = Math.round(clamp(Number(value) || 0, 0, 100));
    this.setData({ filterLevel: level, templateApplied: false }, () => {
      this.applyFilterStyle();
      if (commit) this.recordHistory();
    });
  },

  applyTemplateStyle() {
    if (this.data.saving || this.data.sourceLoading) return;
    const style = this.data.templateStyle;
    if (!style) return;
    this.setData({
      currentFilter: style.filter,
      filterLevel: style.level,
      templateApplied: true,
      compareOriginal: false
    }, () => {
      this.applyFilterStyle();
      this.recordHistory();
    });
  },

  resetTemplateStyle() {
    if (this.data.saving || this.data.sourceLoading) return;
    this.setData({
      currentFilter: 'original',
      filterLevel: 100,
      templateApplied: false,
      compareOriginal: false
    }, () => {
      this.applyFilterStyle();
      this.recordHistory();
    });
  },

  toggleMore() {
    this.setData({ moreOpen: !this.data.moreOpen });
  },

  rotateLeft() {
    this.rotateCrop(-90);
  },

  rotateRight() {
    this.rotateCrop(90);
  },

  rotateCrop(delta) {
    if (this.data.saving || this.data.sourceLoading) return;
    if (!this.data.frameW) return;
    const rotation = ((this.data.rotation + delta) % 360 + 360) % 360;
    this.setData({ rotation, compareOriginal: false }, () => {
      this.layoutCrop(false, true, () => this.recordHistory());
    });
  },

  flipImage() {
    if (this.data.saving || this.data.sourceLoading) return;
    if (!this.data.frameW) return;
    this.setData({
      flipX: !this.data.flipX,
      offsetX: -this.data.offsetX,
      compareOriginal: false
    }, () => {
      this.layoutCrop(false, false, () => this.recordHistory());
    });
  },

  zoomCrop(event) {
    if (this.data.saving || this.data.sourceLoading) return;
    const delta = Number(event.currentTarget.dataset.delta || 0);
    const nextZoom = Number(clamp(this.data.cropZoom + delta, MIN_ZOOM, MAX_ZOOM).toFixed(2));
    if (nextZoom === this.data.cropZoom) return;
    const oldScale = this.data.baseScale * this.data.cropZoom;
    const newScale = this.data.baseScale * nextZoom;
    const anchored = getZoomedOffset(this.data.offsetX, this.data.offsetY, oldScale, newScale, 0, 0);
    this.updateCrop(nextZoom, anchored.offsetX, anchored.offsetY, () => this.recordHistory());
  },

  cropTouchStart(event) {
    if (this.data.saving || this.data.sourceLoading) return;
    if (!this.previewRect || !this.data.sourceWidth) return;
    const touches = event.touches || [];
    this.setData({ compareOriginal: false });
    if (touches.length >= 2) {
      const dx = touches[0].clientX - touches[1].clientX;
      const dy = touches[0].clientY - touches[1].clientY;
      const midX = (touches[0].clientX + touches[1].clientX) / 2;
      const midY = (touches[0].clientY + touches[1].clientY) / 2;
      const rect = this.previewRect;
      const scrollDelta = (this.pageScrollTop || 0) - (this.previewScrollTop || 0);
      this.gesture = {
        mode: 'pinch',
        startDistance: Math.max(1, Math.sqrt(dx * dx + dy * dy)),
        startZoom: this.data.cropZoom,
        startOffsetX: this.data.offsetX,
        startOffsetY: this.data.offsetY,
        pointX: midX - (rect.left + rect.width / 2),
        pointY: midY - (rect.top - scrollDelta + rect.height / 2)
      };
      return;
    }
    if (touches.length === 1) {
      this.gesture = {
        mode: 'pan',
        startX: touches[0].clientX,
        startY: touches[0].clientY,
        startOffsetX: this.data.offsetX,
        startOffsetY: this.data.offsetY
      };
    }
  },

  cropTouchMove(event) {
    if (this.data.saving || this.data.sourceLoading) return;
    const gesture = this.gesture;
    const touches = event.touches || [];
    if (!gesture) return;
    if (gesture.mode === 'pinch' && touches.length >= 2) {
      const dx = touches[0].clientX - touches[1].clientX;
      const dy = touches[0].clientY - touches[1].clientY;
      const distance = Math.max(1, Math.sqrt(dx * dx + dy * dy));
      const nextZoom = Number(clamp(
        gesture.startZoom * distance / gesture.startDistance,
        MIN_ZOOM,
        MAX_ZOOM
      ).toFixed(2));
      const oldScale = this.data.baseScale * gesture.startZoom;
      const newScale = this.data.baseScale * nextZoom;
      const anchored = getZoomedOffset(
        gesture.startOffsetX,
        gesture.startOffsetY,
        oldScale,
        newScale,
        gesture.pointX,
        gesture.pointY
      );
      this.updateCrop(nextZoom, anchored.offsetX, anchored.offsetY);
      return;
    }
    if (gesture.mode === 'pan' && touches.length === 1) {
      this.updateCrop(
        this.data.cropZoom,
        gesture.startOffsetX + (touches[0].clientX - gesture.startX),
        gesture.startOffsetY + (touches[0].clientY - gesture.startY)
      );
    }
  },

  cropTouchEnd() {
    this.gesture = null;
    this.recordHistory();
  },

  startCompare() {
    if (this.data.saving || this.data.sourceLoading) return;
    this.setData({ compareOriginal: true });
  },

  endCompare() {
    this.setData({ compareOriginal: false });
  },

  saveEdited() {
    if (this.data.saving || this.data.sourceLoading || !this.data.frameW) return;
    this.setData({ saving: true, errorMessage: '', canOpenSettings: false });
    const key = JSON.stringify(this.createSnapshot());
    const recipe = this.getEditRecipe();
    let assets;
    let pending = this.pendingSave && this.pendingSave.key === key ? this.pendingSave : null;
    return Promise.resolve()
      .then(() => pending ? pending.tempPath : this.exportImage())
      .then((tempPath) => {
        if (!pending) {
          pending = { key, tempPath, albumSaved: false };
          this.pendingSave = pending;
        }
        if (pending.albumSaved) return;
        return saveToAlbum(tempPath).then(() => { pending.albumSaved = true; });
      })
      .then(() => persistWorkAssets(pending.tempPath, this.storedOriginalPath || this.rootSourcePath || this.data.sourcePath, this.storedOriginalPath))
      .then((savedAssets) => {
        assets = savedAssets;
        try {
          return this.recordWork(assets.photoPath, assets.originalPath, recipe);
        } catch (error) {
          removeUnusedFiles([assets.photoPath, assets.originalPath]);
          throw error;
        }
      })
      .then((work) => {
        this.storedOriginalPath = work.originalPath;
        if (this.pageAlive) this.setData({ editableOriginal: true });
        this.pendingSave = null;
        track('photo_save', {
          templateId: this.data.templateId || '',
          source: 'editor'
        });
        if (this.getOpenerEventChannel) {
          const channel = this.getOpenerEventChannel();
          if (channel && channel.emit) {
            channel.emit('photoEdited', {
              workId: work.id,
              photoPath: pending.tempPath,
              ratio: work.ratio,
              filter: work.filter,
              originalPath: work.originalPath,
              editRecipe: work.editRecipe
            });
          }
        }
        if (this.pageAlive === false) return true;
        this.setData({ saving: false });
        wx.showToast({ title: '已保存', icon: 'success' });
        return true;
      })
      .catch((error) => {
        if (this.pageAlive === false) return false;
        this.setData({ saving: false });
        if (error && error.denied) {
          this.setData({
            errorMessage: '需要相册权限，请点击这里前往设置。',
            canOpenSettings: true
          });
          showAlbumDeniedModal();
        } else if (pending && pending.albumSaved) {
          this.setData({ errorMessage: '已保存到相册，作品记录未保存。再次点击保存只重试作品记录。' });
        } else {
          this.setData({ errorMessage: '保存失败，请稍后重试。' });
        }
        return false;
      })
      .then((saved) => {
        if (this.pageAlive === false) this.cleanupSourceFiles();
        return saved;
      });
  },

  recordWork(photoPath, originalPath, recipe) {
    const { workId, templateId, currentRatio, currentFilter, autoEnhanced, bakedFilter } = this.data;
    const filter = autoEnhanced && currentFilter === 'original' && bakedFilter
      ? bakedFilter
      : currentFilter;
    const existing = workId ? getWorks().find((item) => item.id === workId) : null;
    const editable = originalPath ? { originalPath, editRecipe: normalizeRecipe(recipe || this.getEditRecipe()), schemaVersion: 2 } : {};
    if (existing) {
      updateWork(workId, Object.assign({
        photoPath,
        ratio: currentRatio,
        filter
      }, editable));
      getWorkFiles(existing).forEach((path) => {
        if (path === (this.rootSourcePath || this.data.sourcePath)) {
          this.deferredSourcePaths = (this.deferredSourcePaths || []).concat(path);
        } else removeUnusedFiles([path]);
      });
      return Object.assign({}, existing, { photoPath, ratio: currentRatio, filter }, editable);
    }
    const id = `work_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const work = Object.assign({
      id,
      photoPath,
      templateId: templateId || '',
      ratio: currentRatio,
      filter,
      createdAt: Date.now()
    }, editable);
    addWork(work);
    if (this.pageAlive !== false) this.setData({ workId: id });
    else this.data.workId = id;
    return work;
  },

  exportImage() {
    const src = this.rootSourcePath || this.data.sourcePath;
    if (!src || !this.data.sourceWidth || !this.data.frameW) return Promise.reject(new Error('photo not ready'));
    const recipe = this.getEditRecipe();
    return getCanvas(this, '#editorCanvas').then(canvas => renderRecipe({
      canvas, src, recipe, maxEdge: MAX_EXPORT_EDGE
    })).then(result => result.photoPath);
  },

  dismissError() {
    this.setData({ errorMessage: '', canOpenSettings: false });
  },

  handleErrorTap() {
    if (!this.data.canOpenSettings) {
      this.setData({ errorMessage: '', canOpenSettings: false });
      return;
    }
    wx.openSetting({
      success: (res) => {
        const auth = (res && res.authSetting) || {};
        if (auth['scope.writePhotosAlbum']) {
          this.setData({ errorMessage: '', canOpenSettings: false });
        }
      }
    });
  }
});
