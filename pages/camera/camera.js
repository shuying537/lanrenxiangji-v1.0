const { templates } = require('../../data/templates');
const {
  addRecentTemplate,
  addWork,
  persistWorkAssets,
  getWorkFiles,
  removeUnusedFiles,
  getWorks,
  updateWork,
  removeFile,
  getCustoms,
  addCustom,
  findCustom,
  CUSTOM_LIMIT
} = require('../../utils/storage');
const { saveToAlbum, showAlbumDeniedModal } = require('../../utils/album');
const { getOutputSize } = require('../../utils/crop');
const { track } = require('../../utils/analytics');
const { analyzePhoto } = require('../../utils/quality');
const { buildEnhancePlan, getEnhanceLabel, applyAdjustments, normalizeAdjustments, hasAdjustments } = require('../../utils/filters');
const { normalizeRecipe, appendGeometry, isEditableRecipe, getCanvas, renderRecipe } = require('../../utils/image');
const { pickBestShot, describePick } = require('../../utils/burst');
const { buildSuggestions } = require('../../utils/composer');
const { buildRescueCrops, buildSubjectRectFromPoint, getCoverScale } = require('../../utils/rescue');
const { createSubjectDetection, getVisionSupport, getVisionUnavailableMessage,
  getVisionRecovery, getVisionStageLabel, getVisionDiagnostics, unionRects } = require('../../utils/vision');
const {
  GUIDE_SIZES,
  rectStyle,
  labelStyle,
  mirrorRect,
  scaleRect,
  getGuideSizeOptions,
  getGuideRoleNames,
  mirrorDirectionText,
  getFreeSubjectRect,
  getAnchoredRect,
  getClassRect
} = require('../../utils/guide');

const MAX_PHOTO_EDGE = 2560;
const MAX_BURST = 3;
const BURST_GAP = 300;
const SELECT_TIMEOUT = 4500;
const VISION_PAGE_TIMEOUT = 15000;

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const PERSON_MIRROR = {
  'person-left-bottom': 'person-right-bottom',
  'person-right-bottom': 'person-left-bottom',
  'person-right-middle': 'person-left-middle',
  'person-left-middle': 'person-right-middle',
  'person-left-wide': 'person-right-wide',
  'person-right-wide': 'person-left-wide',
  'person-tiny-bottom': 'person-tiny-right-bottom'
};

const OBJECT_MIRROR = {
  'object-right-top': 'object-left-top',
  'object-left-top': 'object-right-top',
  'object-edge-left': 'object-edge-right',
  'object-edge-right': 'object-edge-left',
  'object-window-right': 'object-window-left',
  'object-window-left': 'object-window-right'
};

function mirrorClass(className) {
  if (!className) return '';
  return PERSON_MIRROR[className] || OBJECT_MIRROR[className] || className;
}

function getWindowSize() {
  const info = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync();
  return {
    width: info.windowWidth || 375,
    height: info.windowHeight || 667
  };
}

function pickComposeIndex(value, length) {
  const index = Number(value);
  if (!Number.isFinite(index) || index < 0) return 0;
  const rounded = Math.floor(index);
  return rounded < length ? rounded : 0;
}

function buildCustomTemplate(custom) {
  const wide = custom.ratio === '4:3';
  const personVisible = !!(custom.personVisible && custom.personRect);
  const roles = getGuideRoleNames({ people: custom.people, overlay: custom });
  return {
    id: custom.id,
    category: 'custom',
    categoryName: '我的构图',
    title: custom.name,
    people: custom.people || '单人',
    orientation: wide ? '横幅' : '竖幅',
    personVisible,
    difficulty: '入门',
    problem: '照着保存过的构图拍。',
    cameraGuide: `手机${wide ? '横' : '竖'}拿稳，让画面和参考框一致。`,
    subjectGuide: personVisible ? `${roles.person}进白框，${roles.object}进黄框。` : '把主体放进黄色框里。',
    focus: '框位对齐后再按快门，不用完全重合。',
    fallback: '差一点没关系，拍完可以在结果页换裁法。',
    conditions: '我的构图 · 只在本机保存',
    steps: [
      {
        text: personVisible ? `让${roles.person}和${roles.object}分别进框。` : '把主体放进黄色框里。',
        focus: personVisible ? 'both' : 'object'
      },
      { text: '保持手机水平，按快门。', focus: 'both' }
    ],
    overlay: {
      personLabel: custom.personLabel || '人物放这里',
      objectLabel: custom.objectLabel || '主体放这里',
      personRect: personVisible ? custom.personRect : null,
      objectRect: custom.objectRect,
      personRole: custom.personRole,
      objectRole: custom.objectRole
    },
    isCustom: true
  };
}

function subjectDotStyle(subject) {
  if (!subject) return '';
  return `left:${(subject.x * 100).toFixed(2)}%;top:${(subject.y * 100).toFixed(2)}%`;
}

function getCenterCrop(width, height, ratio) {
  let cropWidth = width;
  let cropHeight = height;
  if (width / height > ratio) {
    cropWidth = height * ratio;
  } else {
    cropHeight = width / ratio;
  }
  return {
    left: (width - cropWidth) / 2,
    top: (height - cropHeight) / 2,
    width: cropWidth,
    height: cropHeight
  };
}

Page({
  data: {
    template: null,
    devicePosition: 'back',
    guideVisible: true,
    gridVisible: true,
    guideStep: 0,
    guideMirrored: false,
    guideCopy: { cameraGuide: '', subjectGuide: '', focus: '', fallback: '', conditions: '', steps: [] },
    hasRectGuide: false,
    guideSizeLabel: '示例大小',
    canResizeGuide: false,
    personIsBox: false,
    objectIsPerson: false,
    personStyle: '',
    objectStyle: '',
    personLabelStyle: '',
    objectLabelStyle: '',
    guideToolsVisible: false,
    composeMode: false,
    composeIndex: 0,
    composeCount: 0,
    freeMode: false,
    freeAnchor: 'person',
    freeAnchorOptions: [],
    freePersonVisible: false,
    freePersonStyle: '',
    freeObjectStyle: '',
    freePersonLabelStyle: '',
    freeObjectLabelStyle: '',
    freeCaptionText: '',
    freeStepText: '',
    isLastStep: false,
    tipsVisible: false,
    personVisible: true,
    personGuideClass: '',
    objectGuideClass: '',
    personGuideLabel: '',
    objectGuideLabel: '',
    personDimmed: false,
    objectDimmed: false,
    cameraWidth: 0,
    cameraHeight: 0,
    cameraVisible: true,
    targetRatio: '3:4',
    horizonState: 'level',
    horizonText: '保持手机水平',
    photoPath: '',
    photoRatio: '',
    isTaking: false,
    countdownSeconds: 0,
    countdownRemaining: 0,
    saving: false,
    saved: false,
    albumSaved: false,
    burstTotal: 0,
    burstIndex: 0,
    burstStage: '',
    burstPickText: '',
    burstShortText: '',
    burstCandidates: [],
    burstSelected: 0,
    burstChoosing: false,
    enhanceApplied: false,
    enhanceLabel: '',
    showOriginal: false,
    quality: null,
    qualityLoading: false,
    qualityLightWarn: false,
    rescueVisible: false,
    rescueOriginalPath: '',
    rescueOptions: [],
    rescueIndex: 0,
    rescueWindowStyle: '',
    rescueSubjectStyle: '',
    rescueRatioClass: 'tall',
    rescueApplied: false,
    appliedLabel: '',
    straightenAngle: 0,
    straightenAbs: '',
    straightenApplied: false,
    rescueBusy: false,
    rescueRole: '',
    rescueRoleOptions: [],
    rescuePickMode: false,
    rescuePickHint: '',
    rescuePromptText: '',
    rescuePersonMarkerStyle: '',
    rescueObjectMarkerStyle: '',
    rescueLocked: false,
    rescueGuideFallback: false,
    rescueBoxMode: false,
    rescueCornerStyle: '',
    visionAvailable: false,
    visionLoading: false,
    visionElapsed: 0,
    visionStage: '',
    visionStatusText: '',
    visionCandidates: [],
    visionBoxes: [],
    visionCanUseAll: false,
    errorMessage: '',
    canOpenSettings: false,
    labels: {
      hideGuide: '隐藏引导',
      showGuide: '显示引导',
      hideGrid: '隐藏网格',
      showGrid: '九宫格',
      switchCamera: '换镜头',
      guideTools: '构图',
      guideToolsClose: '收起',
      mirror: '换一边',
      mirrorBack: '还原左右',
      guideSizePrefix: '人物',
      guideSizeAction: '换大小',
      composeAlternatives: '备选构图',
      composeCameraHint: '点「构图」切换',
      freeMode: '自由构图',
      freeModeExit: '退出自由构图',
      freeStepTitle: '自由构图',
      freeAnchorPerson: '点人物',
      freeAnchorObject: '点主体',
      freeAnchorPair: '点两个人',
      freeCaptionPerson: '点画面移动人物框 · 主体框保持不动',
      freeCaptionObject: '点画面移动主体框 · 人物框保持不动',
      freeCaptionSubject: '点画面移动主体框',
      freeStepSubject: '点一下画面，把主体框放到主体上。',
      step: '步骤',
      previous: '上一步',
      next: '下一步',
      lastStep: '最后一步',
      pressShutter: '按快门',
      photographer: '拍摄者',
      tips: '提示',
      tipsClose: '收起',
      tipsTitle: '拍摄提示',
      subject: '被拍的人',
      focus: '关键要点',
      fallback: '拍不好怎么办',
      conditions: '适合场景',
      ratio: '建议比例',
      saved: '已存相册 · 已加入我的作品',
      albumOnly: '已存相册 · 作品待补存',
      saveRecord: '补存作品',
      preview: '这张可以吗？',
      burst: '连拍',
      burstSelecting: '正在选片…',
      burstProcessing: '正在调整…',
      burstFailed: '连拍没有成功，请再试一次。',
      enhanceFailed: '自动调整失败，已保留原片',
      showOriginal: '看原片',
      showEnhanced: '看修好的',
      qualityOriginalNote: '当前是原片，自检针对修好的照片。',
      qualityTitle: '拍后自检',
      qualityOk: '可以保存',
      qualityWarn: '建议再看一眼',
      qualityChecking: '正在检查亮度、清晰度和水平…',
      rescueTitle: '拍后补救',
      rescueSubtitle: '不用重拍，先换个裁法',
      rescueSubtitlePick: '点一下主体，再生成裁法',
      rescueConfirmBadge: '先确认主体',
      rescueConfirmTitle: '先确认主体位置',
      rescuePickAction: '去照片上点',
      rescueUseGuide: '按引导框估算',
      rescueRolePending: '点一下',
      rescueRoleConfirmed: '已确认',
      rescueRoleGuide: '按引导框',
      rescueTapOnPhoto: '点在照片上才有效',
      rescueNoCrop: '已保留确认范围，当前没有安全的裁法。可保留原图，或手动框选更准确的范围。',
      rescueResetFirst: '先恢复原样，再重新确认主体',
      rescueAppliedPrefix: '已应用：',
      rescueReplaceHint: '再选一个会替换当前效果',
      rescueBadge: '裁切范围',
      rescueApply: '应用这个裁法',
      rescueBusy: '正在裁切…',
      rescueReset: '恢复原样',
      rescueRestored: '已恢复原样',
      rescueDone: '已换构图',
      rescueFail: '裁切失败，请稍后重试。',
      rescueLightHint: '画面偏暗，先点「裁剪调色」提亮，再回来换裁法。',
      straightenTitle: '画面水平线有点歪',
      straightenSub: '检测到约 ',
      straightenApply: '一键拉直',
      straightenToast: '已拉直',
      straightenLabel: '水平校正',
      workSyncFail: '作品记录更新失败',
      saveCustom: '存为我的构图',
      saveCustomTitle: '保存这个构图',
      saveCustomPlaceholder: '给构图起个名字，如：客厅窗边',
      saveCustomConfirm: '保存',
      saveCustomCancel: '取消',
      saveCustomDefault: '我的构图',
      saveCustomDone: '已存为我的构图',
      saveCustomLimit: `最多保存 ${CUSTOM_LIMIT} 个构图`,
      saveCustomFail: '保存构图失败，请重试。',
      resultNote: '参考引导只用于取景，不会出现在成片中。',
      retake: '重拍',
      edit: '裁剪调色',
      saveAgain: '再存一次',
      save: '保存到相册',
      saving: '保存中…',
      cameraReadyFail: '相机还没有准备好，请稍后重试。',
      takeFail: '拍摄失败，请检查相机权限后重试。',
      cameraError: '无法打开相机，请点击这里前往设置。',
      permissionFail: '需要相册权限，请点击这里前往设置。',
      saveFail: '保存失败，请稍后重试。',
      localFail: '已保存到相册，作品记录未保存。再次点击保存只重试作品记录。',
      horizonLevel: '保持手机水平',
      horizonLeft: '向右轻微调整',
      horizonRight: '向左轻微调整',
      missing: '没有找到这个拍摄模板。'
    }
  },

  onLoad(options) {
    let template = null;
    let composeIndex = 0;
    let composeSuggestions = [];
    let customEntry = false;
    if (options.custom) {
      customEntry = true;
      const custom = findCustom(options.custom);
      if (custom) {
        template = buildCustomTemplate(custom);
        this.customState = custom;
      }
    }
    if (!template && !customEntry) {
      if (options.compose === '1') {
        composeSuggestions = buildSuggestions(options.subject, options.scene);
        if (composeSuggestions.length) {
          composeIndex = pickComposeIndex(options.pick, composeSuggestions.length);
          template = composeSuggestions[composeIndex];
          this.composeState = {
            subject: options.subject,
            scene: options.scene,
            suggestions: composeSuggestions,
            index: composeIndex
          };
        }
      }
      if (!template) template = templates.find((item) => item.id === options.id) || templates[0];
    }
    if (!template) return;
    this.lastTilt = null;
    this.shotTilt = null;
    this.qualityCanvas = null;
    this.pageAlive = true;
    this.resultSeq = 0;
    this.countdownTimer = null;
    this.countdownSeq = 0;
    this.albumSavedPath = '';
    this.editorProcessed = false;
    this.editorBakedFilter = '';
    this.guideBase = null;
    this.guideSizeIndex = 0;
    this.guideSizes = getGuideSizeOptions(template);
    this.freeRects = null;
    this.freeAnchorName = '人物';
    this.freeAnchorTracked = false;
    this.stageRect = null;
    this.originalPhotoPath = '';
    this.rootOriginalPath = '';
    this.currentRecipe = null;
    this.initialRecipe = null;
    this.burstCandidates = [];
    this.sessionTempPaths = [];
    this.basePhotoPath = '';
    this.initialEnhancedPath = '';
    this.enhancedPhotoPath = '';
    this.enhancePlan = null;
    this.selectCanvas = null;
    this.lastBurstPaths = [];
    this.qualityCheckSeq = 0;
    this.qualityQueue = null;
    this.rescuePreviewSeq = 0;
    this.rescuePreviewPaths = [];
    this.rescueAnchors = { person: null, object: null };
    this.rescueAnchorSources = { person: '', object: '' };
    this.rescueGuideRects = { person: null, object: null };
    this.rescueSubjectRects = { person: null, object: null };
    this.rescueSelectedIds = {};
    this.rescueBoxStart = null;
    this.visionSeq = 0;
    this.visionTask = null;
    this.visionWatchdogTimer = null;
    this.visionProgressTimer = null;
    this.visionWaitResolve = null;
    this.visionRegions = [];
    this.rescueTouchStart = null;
    this.shotRects = null;
    this.photoSize = null;
    this.rescueState = null;
    this.rescueBusy = false;
    this.workSyncSeq = 0;
    this.guideSource = template;
    this.overlay = template.overlay || {};
    this.setData({
      template,
      composeMode: !!this.composeState,
      composeIndex,
      composeCount: composeSuggestions.length,
      personVisible: template.personVisible !== false,
      guideCopy: this.buildGuideCopy(template, false),
      personGuideClass: this.overlay.personClass || '',
      objectGuideClass: this.overlay.objectClass || '',
      personGuideLabel: this.overlay.personLabel || '人物放这里',
      objectGuideLabel: this.overlay.objectLabel || '主体放这里'
    });
    this.computeCameraSize(template);
    this.setupGuide(template);
    this.computeStepFocus(template);
    this.cameraContext = wx.createCameraContext();
    if (!customEntry) addRecentTemplate(template.id);
    track('camera_start', {
      templateId: template.id,
      title: template.title,
      category: template.category,
      source: this.customState ? 'custom' : (this.composeState ? 'compose' : 'template')
    });
    wx.setNavigationBarTitle({
      title: this.customState ? '我的构图' : (this.composeState ? '现场构图' : '拍摄引导')
    });
  },

  onShow() {
    this.pageVisible = true;
    if (this.visionDeferred && this.data.photoPath) {
      this.visionDeferred = false;
      this.startRescueDetection();
    }
    if (!this.data.template || this.data.photoPath) return;
    this.startHorizonMonitor();
    if (this.data.freeMode) this.updateStageRect();
  },

  onHide() {
    this.pageVisible = false;
    this.cancelCountdown();
    this.stopHorizonMonitor();
    this.cancelRescueDetection();
  },

  onUnload() {
    this.pageVisible = false;
    this.stopHorizonMonitor();
    this.pageAlive = false;
    this.cancelRescueDetection(false);
    this.cancelCountdown();
    this.resultSeq = (this.resultSeq || 0) + 1;
    this.workSyncSeq = (this.workSyncSeq || 0) + 1;
    this.cameraContext = null;
    this.qualityCanvas = null;
    this.selectCanvas = null;
    this.clearRescuePreviews();
    if (!this.data.saving) this.clearSessionTemps();
  },

  onResize() {
    if (this.data.template) this.computeCameraSize(this.data.template);
    if (this.data.photoPath) this.refreshRescueMarkers();
  },

  computeCameraSize(template) {
    const win = getWindowSize();
    const isLandscape = template.orientation === '横幅';
    const ratio = isLandscape ? 4 / 3 : 3 / 4;
    let width = win.width;
    let height = width / ratio;
    const maxHeight = Math.max(160, Math.min(Math.round(win.height * 0.56), win.height - 300));
    if (height > maxHeight) {
      height = maxHeight;
      width = height * ratio;
    }
    this.setData({
      cameraWidth: Math.round(width),
      cameraHeight: Math.round(height),
      targetRatio: isLandscape ? '4:3' : '3:4'
    }, () => this.updateStageRect());
  },

  updateStageRect() {
    wx.createSelectorQuery()
      .in(this)
      .select('.camera-stage')
      .boundingClientRect((rect) => {
        this.stageRect = rect || null;
      })
      .exec();
  },

  startHorizonMonitor() {
    if (this.horizonListener || !wx.onAccelerometerChange) return;
    this.horizonListener = (res) => {
      const tilt = Math.round(Number(res.x || 0) * 100) / 100;
      this.lastTilt = tilt;
      let horizonState = 'level';
      let horizonText = this.data.labels.horizonLevel;
      if (tilt > 0.1) {
        horizonState = 'left';
        horizonText = this.data.labels.horizonLeft;
      } else if (tilt < -0.1) {
        horizonState = 'right';
        horizonText = this.data.labels.horizonRight;
      }
      if (horizonState !== this.data.horizonState) this.setData({ horizonState, horizonText });
    };
    wx.startAccelerometer({ interval: 'ui' });
    wx.onAccelerometerChange(this.horizonListener);
  },

  stopHorizonMonitor() {
    if (!this.horizonListener) return;
    if (wx.offAccelerometerChange) wx.offAccelerometerChange(this.horizonListener);
    if (wx.stopAccelerometer) wx.stopAccelerometer();
    this.horizonListener = null;
  },

  toggleGuide() {
    this.setData({ guideVisible: !this.data.guideVisible });
  },

  toggleGrid() {
    this.setData({ gridVisible: !this.data.gridVisible });
  },

  toggleTips() {
    this.setData({ tipsVisible: !this.data.tipsVisible });
  },

  switchCamera() {
    if (this.data.isTaking || this.data.countdownRemaining) return;
    this.setData({ devicePosition: this.data.devicePosition === 'back' ? 'front' : 'back' });
  },

  buildGuideCopy(template, mirrored) {
    const source = template || {};
    const text = (value) => (mirrored ? mirrorDirectionText(value) : value || '');
    return {
      cameraGuide: text(source.cameraGuide),
      subjectGuide: text(source.subjectGuide),
      focus: text(source.focus),
      fallback: text(source.fallback),
      conditions: source.conditions || '',
      steps: (source.steps || []).map((step) => ({
        text: text(step.text),
        focus: step.focus
      }))
    };
  },

  setupGuide(template) {
    const overlay = (template && template.overlay) || {};
    const hasRects = !!overlay.objectRect;
    this.guideBase = hasRects
      ? {
        person: overlay.personRect || null,
        object: Object.assign({}, overlay.objectRect)
      }
      : null;
    this.guideSizeIndex = 0;
    this.guideSizes = getGuideSizeOptions(template);
    if (!hasRects) {
      this.setData({
        hasRectGuide: false,
        canResizeGuide: false,
        personVisible: template.personVisible !== false
      });
      return;
    }
    const size = this.guideSizes[0];
    this.setData({
      hasRectGuide: true,
      personIsBox: overlay.personRole === 'hand' || overlay.personRole === 'group',
      objectIsPerson: overlay.objectRole === 'person',
      canResizeGuide: this.guideSizes.length > 1,
      personVisible: !!(this.guideBase.person && template.personVisible !== false),
      guideSizeLabel: size.label
    }, () => this.renderGuide());
  },

  getGuideRects() {
    if (!this.guideBase) return null;
    const sizes = this.guideSizes || GUIDE_SIZES;
    const size = sizes[this.guideSizeIndex] || sizes[0];
    const mirrored = this.data.guideMirrored;
    const personBase = this.guideBase.person
      ? (mirrored ? mirrorRect(this.guideBase.person) : this.guideBase.person)
      : null;
    const objectBase = mirrored ? mirrorRect(this.guideBase.object) : this.guideBase.object;
    return {
      person: personBase ? scaleRect(personBase, size.factor) : null,
      object: objectBase
    };
  },

  renderGuide() {
    const rects = this.getGuideRects();
    if (!rects) return;
    const person = rects.person;
    this.setData({
      personVisible: !!person,
      personStyle: person ? rectStyle(person) : '',
      objectStyle: rectStyle(rects.object),
      personLabelStyle: person ? labelStyle(person, 'bottom') : '',
      objectLabelStyle: labelStyle(rects.object, 'top')
    });
  },

  cycleGuideSize() {
    if (!this.data.canResizeGuide || this.data.freeMode || this.data.isTaking || this.data.countdownRemaining) return;
    const sizes = this.guideSizes || GUIDE_SIZES;
    this.guideSizeIndex = (this.guideSizeIndex + 1) % sizes.length;
    const size = sizes[this.guideSizeIndex];
    this.setData({ guideSizeLabel: size.label }, () => this.renderGuide());
  },

  toggleGuideTools() {
    this.setData({ guideToolsVisible: !this.data.guideToolsVisible });
  },

  toggleFreeMode() {
    if (!this.data.template || this.data.isTaking || this.data.countdownRemaining) return;
    if (this.data.freeMode) {
      this.setData({ freeMode: false });
      return;
    }
    const rects = this.getCompositionRects();
    this.freeRects = {
      person: rects.person || null,
      object: rects.object || getFreeSubjectRect(0.5, 0.5)
    };
    this.freePersonVisible = !!this.freeRects.person;
    this.freeAnchorName = this.getAnchorPersonName();
    this.freeAnchorTracked = false;
    this.setData({
      freeMode: true,
      guideVisible: true,
      freeAnchor: this.freePersonVisible ? 'person' : 'object',
      freeAnchorOptions: this.buildFreeAnchorOptions(),
      freePersonVisible: this.freePersonVisible
    }, () => {
      this.renderFreeGuide();
      this.updateStageRect();
    });
  },

  getAnchorPersonName() {
    const template = this.data.template || {};
    if (template.anchorPersonLabel) return template.anchorPersonLabel.replace(/^点/, '');
    return getGuideRoleNames(template).person;
  },

  buildFreeAnchorOptions() {
    const options = [];
    const template = this.data.template || {};
    const names = getGuideRoleNames(template);
    if (this.freePersonVisible) {
      options.push({
        id: 'person',
        label: template.anchorPersonLabel
          || `点${names.person}`
      });
    }
    options.push({ id: 'object', label: `点${names.object}` });
    return options;
  },

  buildFreeCopy() {
    const labels = this.data.labels;
    const names = getGuideRoleNames(this.data.template);
    if (this.data.freePersonVisible) {
      if (this.data.freeAnchor === 'person') {
        return {
          caption: `点画面移动${names.person}框 · ${names.object}框保持不动`,
          step: `点一下${this.freeAnchorName}的位置，${names.object}框保持不动。`
        };
      }
      return {
        caption: `点画面移动${names.object}框 · ${names.person}框保持不动`,
        step: `点一下${names.object}的位置，${names.person}框保持不动。`
      };
    }
    return { caption: labels.freeCaptionSubject, step: labels.freeStepSubject };
  },

  updateFreeCopy() {
    const copy = this.buildFreeCopy();
    this.setData({ freeCaptionText: copy.caption, freeStepText: copy.step });
  },

  renderFreeGuide() {
    if (!this.freeRects) return;
    const person = this.freeRects.person;
    const object = this.freeRects.object;
    const copy = this.buildFreeCopy();
    const patch = {
      freePersonVisible: !!person,
      freeObjectStyle: rectStyle(object),
      freeObjectLabelStyle: labelStyle(object, 'top'),
      freeCaptionText: copy.caption,
      freeStepText: copy.step
    };
    if (person) {
      patch.freePersonStyle = rectStyle(person);
      patch.freePersonLabelStyle = labelStyle(person, 'bottom');
    } else {
      patch.freePersonStyle = '';
      patch.freePersonLabelStyle = '';
    }
    this.setData(patch);
  },

  selectFreeAnchor(event) {
    const anchor = event.currentTarget.dataset.anchor;
    if (!anchor || anchor === this.data.freeAnchor) return;
    this.setData({ freeAnchor: anchor }, () => this.updateFreeCopy());
  },

  resolveTapPoint(event) {
    if (!event) return null;
    const rect = this.stageRect;
    const touch = (event.changedTouches && event.changedTouches[0])
      || (event.touches && event.touches[0])
      || null;
    if (touch && rect
      && Number.isFinite(Number(touch.clientX))
      && Number.isFinite(Number(touch.clientY))) {
      return {
        x: Number(touch.clientX) - rect.left,
        y: Number(touch.clientY) - rect.top
      };
    }
    const target = event.currentTarget || {};
    const offsetLeft = Number(target.offsetLeft) || 0;
    const offsetTop = Number(target.offsetTop) || 0;
    if (touch && Number.isFinite(Number(touch.pageX)) && Number.isFinite(Number(touch.pageY))) {
      return {
        x: Number(touch.pageX) - offsetLeft,
        y: Number(touch.pageY) - offsetTop
      };
    }
    const detail = event.detail || {};
    if (Number.isFinite(Number(detail.x)) && Number.isFinite(Number(detail.y))) {
      return {
        x: Number(detail.x) - offsetLeft,
        y: Number(detail.y) - offsetTop
      };
    }
    return null;
  },

  placeFreeAnchor(event) {
    if (!this.data.freeMode || !this.freeRects || this.data.isTaking || this.data.countdownRemaining) return;
    const point = this.resolveTapPoint(event);
    const width = this.data.cameraWidth || 0;
    const height = this.data.cameraHeight || 0;
    if (!point || !width || !height) return;
    const normalized = { x: point.x / width, y: point.y / height };
    const personSize = this.freeRects.person
      ? { w: this.freeRects.person.w, h: this.freeRects.person.h }
      : { w: 0.24, h: 0.37 };
    const objectSize = this.freeRects.object
      ? { w: this.freeRects.object.w, h: this.freeRects.object.h }
      : { w: 0.28, h: 0.44 };
    if (this.data.freeAnchor === 'person' && this.data.freePersonVisible) {
      const person = getAnchoredRect(normalized.x, normalized.y, personSize);
      this.freeRects = Object.assign({}, this.freeRects, { person });
    } else {
      const object = getAnchoredRect(normalized.x, normalized.y, objectSize);
      this.freeRects = Object.assign({}, this.freeRects, { object });
    }
    this.renderFreeGuide();
    if (!this.freeAnchorTracked) {
      this.freeAnchorTracked = true;
      const template = this.data.template;
      track('free_anchor', {
        templateId: template.id,
        title: template.title,
        category: template.category,
        subject: this.composeState ? this.composeState.subject : '',
        scene: this.composeState ? this.composeState.scene : '',
        composeId: template.suggestionId || '',
        composeIndex: this.data.composeIndex,
        source: 'camera'
      });
    }
  },

  mirrorGuide() {
    if (this.data.freeMode || this.data.composeMode || this.data.isTaking || this.data.countdownRemaining) return;
    const mirrored = !this.data.guideMirrored;
    const patch = {
      guideMirrored: mirrored,
      guideCopy: this.buildGuideCopy(this.guideSource || this.data.template, mirrored)
    };
    if (this.data.hasRectGuide) {
      this.setData(patch, () => this.renderGuide());
      return;
    }
    this.setData(Object.assign(patch, {
      personGuideClass: mirrored ? mirrorClass(this.overlay.personClass) : this.overlay.personClass || '',
      objectGuideClass: mirrored ? mirrorClass(this.overlay.objectClass) : this.overlay.objectClass || ''
    }));
  },

  nextSuggestion() {
    if (!this.composeState || !this.composeState.suggestions.length || this.data.isTaking || this.data.countdownRemaining) return;
    const next = (this.composeState.index + 1) % this.composeState.suggestions.length;
    this.applyComposeSuggestion(next, 'camera_tool');
  },

  applyComposeSuggestion(index, source) {
    const state = this.composeState;
    if (!state) return;
    const template = state.suggestions[index];
    if (!template) return;
    state.index = index;
    this.guideSource = template;
    this.overlay = template.overlay || {};
    this.setData({
      template,
      composeIndex: index,
      composeCount: state.suggestions.length,
      personVisible: template.personVisible !== false,
      hasRectGuide: !!this.overlay.objectRect,
      guideMirrored: false,
      guideStep: 0,
      freeMode: false,
      guideCopy: this.buildGuideCopy(template, false),
      personGuideClass: this.overlay.personClass || '',
      objectGuideClass: this.overlay.objectClass || '',
      personGuideLabel: this.overlay.personLabel || '',
      objectGuideLabel: this.overlay.objectLabel || ''
    });
    this.setupGuide(template);
    this.computeStepFocus(template, 0);
    this.computeCameraSize(template);
    track('compose_switch', {
      templateId: template.id,
      title: template.title,
      category: template.category,
      subject: state.subject,
      scene: state.scene,
      composeId: template.suggestionId,
      composeIndex: index,
      source
    });
  },

  prevStep() {
    if (this.data.isTaking || this.data.countdownRemaining) return;
    if (this.data.freeMode) return;
    if (this.data.guideStep > 0) {
      this.setData({ guideStep: this.data.guideStep - 1 }, () => this.computeStepFocus());
    }
  },

  nextStep() {
    if (this.data.isTaking || this.data.countdownRemaining) return;
    if (this.data.freeMode) return;
    const total = (this.data.template.steps || []).length;
    if (this.data.guideStep < total - 1) {
      this.setData({ guideStep: this.data.guideStep + 1 }, () => this.computeStepFocus());
    }
  },

  computeStepFocus(template, stepIndex) {
    const source = template || this.data.template;
    const steps = (source && source.steps) || [];
    const index = Number.isFinite(stepIndex) ? stepIndex : this.data.guideStep;
    const focus = (steps[index] || {}).focus || 'both';
    const hasPerson = source ? source.personVisible !== false : this.data.personVisible;
    this.setData({
      personDimmed: hasPerson && focus === 'object',
      objectDimmed: hasPerson && focus === 'person',
      isLastStep: index >= steps.length - 1
    });
  },

  cameraError(event) {
    this.cancelCountdown();
    if (event && event.detail) console.warn('[camera]', event.detail);
    this.errorScope = 'camera';
    this.setData({ errorMessage: this.data.labels.cameraError, canOpenSettings: true });
  },

  getBurstTotal() {
    const template = this.data.template || {};
    const total = Number(template.burstShots);
    if (!Number.isFinite(total) || total < 2) return 1;
    return Math.min(MAX_BURST, Math.floor(total));
  },

  needsEnhance() {
    return !!(this.data.template && this.data.template.autoEnhance);
  },

  takePhoto() {
    if (this.data.countdownRemaining) {
      this.cancelCountdown();
      return;
    }
    if (!this.pageAlive || this.data.isTaking || this.data.saving || this.data.photoPath) return;
    if (!this.data.countdownSeconds) return this.capturePhoto();
    this.startCountdown();
  },

  cycleCountdown() {
    if (this.data.isTaking || this.data.photoPath || this.data.countdownRemaining) return;
    const options = [0, 3, 5, 10];
    const index = options.indexOf(this.data.countdownSeconds);
    this.setData({ countdownSeconds: options[(index + 1) % options.length] });
  },

  cancelCountdown() {
    this.countdownSeq = (this.countdownSeq || 0) + 1;
    if (this.countdownTimer !== null && this.countdownTimer !== undefined) clearTimeout(this.countdownTimer);
    this.countdownTimer = null;
    if (this.pageAlive && this.data.countdownRemaining) this.setData({ countdownRemaining: 0 });
  },

  startCountdown() {
    this.cancelCountdown();
    const seq = this.countdownSeq;
    let remaining = this.data.countdownSeconds;
    this.setData({ countdownRemaining: remaining });
    const tick = () => {
      if (!this.pageAlive || seq !== this.countdownSeq) return;
      remaining -= 1;
      this.setData({ countdownRemaining: remaining });
      if (!remaining) {
        this.countdownTimer = null;
        this.capturePhoto();
        return;
      }
      this.countdownTimer = setTimeout(tick, 1000);
    };
    this.countdownTimer = setTimeout(tick, 1000);
  },

  capturePhoto() {
    if (this.data.isTaking || this.data.saving || this.data.photoPath) return;
    this.resultSeq = (this.resultSeq || 0) + 1;
    this.shotTilt = this.lastTilt;
    this.shotRects = this.getCompositionRects();
    this.lastBurstPaths = [];
    const total = this.getBurstTotal();
    this.setData({
      isTaking: true,
      errorMessage: '',
      canOpenSettings: false,
      burstTotal: total,
      burstIndex: 0,
      burstStage: total > 1 ? 'burst' : '',
      burstPickText: '',
      burstShortText: '',
      enhanceApplied: false,
      enhanceLabel: '',
      showOriginal: false
    });
    if (!this.cameraContext) {
      this.errorScope = 'camera';
      this.setData({
        isTaking: false,
        burstTotal: 0,
        burstIndex: 0,
        burstStage: '',
        errorMessage: this.data.labels.cameraReadyFail
      });
      return;
    }
    const template = this.data.template || {};
    if (total > 1) {
      track('burst_start', {
        templateId: template.id,
        title: template.title,
        category: template.category,
        burstTotal: total,
        source: this.customState ? 'custom' : (this.composeState ? 'compose' : 'template')
      });
    }
    this.stopHorizonMonitor();
    this.captureBurst(total)
      .then((paths) => {
        this.lastBurstPaths = paths;
        if (!this.pageAlive) {
          this.cleanupAfterShot('', '', paths);
          return null;
        }
        if (!paths.length) throw new Error('no shot');
        this.setData({ burstStage: total > 1 ? 'select' : '' });
        return this.selectBurstShot(paths);
      })
      .then((pick) => {
        if (!pick || !this.pageAlive) return null;
        this.setData({ burstStage: total > 1 ? 'process' : '' });
        return this.finishShot(pick, this.lastBurstPaths);
      })
      .catch(() => {
        this.cleanupAfterShot('', '', this.lastBurstPaths);
        this.lastBurstPaths = [];
        if (!this.pageAlive) return;
        this.errorScope = 'camera';
        this.setData({
          isTaking: false,
          burstTotal: 0,
          burstIndex: 0,
          burstStage: '',
          errorMessage: total > 1 ? this.data.labels.burstFailed : this.data.labels.takeFail,
          canOpenSettings: true
        });
        this.startHorizonMonitor();
      });
  },

  captureOne() {
    return new Promise((resolve, reject) => {
      if (!this.cameraContext) {
        reject(new Error('camera missing'));
        return;
      }
      this.cameraContext.takePhoto({
        quality: 'high',
        success: (res) => resolve(res.tempImagePath),
        fail: reject
      });
    });
  },

  captureBurst(total) {
    const paths = [];
    let index = 0;
    const next = () => {
      if (!this.pageAlive || index >= total) return Promise.resolve(paths);
      const current = index;
      index += 1;
      this.setData({ burstIndex: current + 1 });
      const takeShot = () => this.captureOne().catch((error) => {
        // 已经拍到过一张说明权限正常，失败的这一张再补一次。
        if (!paths.length) throw error;
        return wait(200).then(() => this.captureOne());
      });
      return takeShot()
        .then((path) => {
          if (path) paths.push(path);
        })
        .catch(() => {
          // 少拍一张不中断，后面按实际拍到的张数选优。
        })
        .then(() => (index < total ? wait(BURST_GAP).then(next) : paths));
    };
    return next();
  },

  getSelectCanvas() {
    if (this.selectCanvas) return Promise.resolve(this.selectCanvas);
    return new Promise((resolve) => {
      wx.createSelectorQuery()
        .in(this)
        .select('#selectCanvas')
        .fields({ node: true, size: true })
        .exec((res) => {
          this.selectCanvas = (res && res[0] && res[0].node) || null;
          resolve(this.selectCanvas);
        });
    });
  },

  selectBurstShot(paths) {
    const total = this.data.burstTotal || paths.length;
    if (paths.length === 1 && !this.needsEnhance()) {
      return Promise.resolve({ path: paths[0], stats: null, index: 0, total });
    }
    const startedAt = Date.now();
    return this.getSelectCanvas()
      .then((canvas) => {
        if (!canvas) return [];
        let chain = Promise.resolve([]);
        paths.forEach((path, index) => {
          chain = chain.then((results) => {
            if (Date.now() - startedAt > SELECT_TIMEOUT) return results;
            return analyzePhoto({ canvas, src: path, tilt: this.shotTilt, edge: 160, horizon: false,
              ratio: this.data.targetRatio, region: this.shotRects && this.shotRects.person })
              .then((stats) => results.concat({ path, stats, index }));
          });
        });
        return chain;
      })
      .then((candidates) => {
        if (!this.pageAlive) {
          this.cleanupAfterShot('', '', paths);
          return null;
        }
        const list = paths.map((path, index) => (candidates || []).find(candidate => candidate.path === path) || { path, stats: null, index });
        const best = pickBestShot(list) || { path: paths[0], stats: null, index: 0, score: -1 };
        this.burstCandidates = list;
        this.rememberTemps(paths);
        const template = this.data.template || {};
        const warnings = (best.stats && best.stats.warnings) || [];
        this.setData({
          burstPickText: describePick(best, paths.length),
          burstSelected: best.index,
          burstCandidates: paths.length > 1 ? list.map(candidate => ({ path: candidate.path, index: candidate.index, recommended: candidate.index === best.index })) : [],
          burstShortText: paths.length < total
            ? (paths.length === 1
              ? '这次只拍到 1 张，直接用这张'
              : `这次只拍到 ${paths.length} 张，已从里面选优`)
            : ''
        });
        track('burst_pick', {
          templateId: template.id,
          title: template.title,
          category: template.category,
          burstIndex: best.index + 1,
          burstTotal: total,
          burstReason: best.stats ? (warnings.length ? warnings.join(',') : 'ok') : 'no-stats',
          brightness: best.stats ? best.stats.metrics.brightness : '',
          sharpness: best.stats ? best.stats.metrics.sharpness : ''
        });
        return { path: best.path, stats: best.stats, index: best.index, total: paths.length };
      });
  },

  finishShot(pick, paths) {
    const seq = this.resultSeq;
    const template = this.data.template || {};
    const brightness = pick.stats && pick.stats.metrics ? pick.stats.metrics.brightness : null;
    const plan = this.needsEnhance() ? buildEnhancePlan(template.editStyle, brightness) : null;
    this.rememberTemps([pick.path]);
    return this.cropToRatio(pick.path, this.data.targetRatio, plan)
      .then((result) => {
        if (!this.pageAlive || seq !== this.resultSeq) {
          this.discardProcessedPhoto(result);
          this.cleanupAfterShot('', '', paths);
          return;
        }
        this.enhancePlan = plan;
        this.rootOriginalPath = pick.path;
        this.storedOriginalPath = '';
        this.captureRecipe = result.recipe || this.captureRecipe;
        this.photoSize = result.size || this.photoSize;
        this.photoWorkId = null;
        this.rescueState = null;
        this.rescueAnchors = { person: null, object: null };
        this.rescueAnchorSources = { person: '', object: '' };
        this.rescueGuideRects = { person: null, object: null };
        this.rescueTouchStart = null;
        this.rescuePreviewSeq = (this.rescuePreviewSeq || 0) + 1;
        this.clearRescuePreviews();
        this.workSyncSeq = (this.workSyncSeq || 0) + 1;
        const applied = !!(result && result.applied);
        const originalPath = result.originalPath;
        const displayPath = applied ? result.enhancedPath : originalPath;
        const enhanceLabel = applied ? getEnhanceLabel(this.enhancePlan) : '';
        this.initialEnhancedPath = applied ? result.enhancedPath : '';
        this.enhancedPhotoPath = applied ? result.enhancedPath : '';
        this.originalPhotoPath = originalPath;
        this.basePhotoPath = originalPath;
        this.currentRecipe = normalizeRecipe(this.captureRecipe);
        if (!applied) this.currentRecipe.adjustments = normalizeAdjustments();
        this.initialRecipe = normalizeRecipe(this.currentRecipe);
        this.rememberTemps([originalPath, result.enhancedPath]);
        this.setData({
          photoPath: displayPath,
          photoRatio: this.currentRecipe.edit.ratio === 'original' ? 'original' : this.data.targetRatio,
          isTaking: false,
          burstChoosing: false,
          burstTotal: 0,
          burstIndex: 0,
          burstStage: '',
          saved: false,
          albumSaved: false,
          quality: null,
          qualityLoading: true,
          qualityLightWarn: false,
          rescueVisible: false,
          rescueOriginalPath: '',
          rescueOptions: [],
          rescueIndex: 0,
          rescueWindowStyle: '',
          rescueSubjectStyle: '',
          rescueApplied: false,
          appliedLabel: '',
          straightenAngle: 0,
          straightenAbs: '',
          straightenApplied: false,
          rescueBusy: false,
          rescueRole: '',
          rescueRoleOptions: [],
          rescuePickMode: false,
          rescuePickHint: '',
          rescuePromptText: '',
          rescuePersonMarkerStyle: '',
          rescueObjectMarkerStyle: '',
          rescueLocked: false,
          rescueGuideFallback: false,
          enhanceApplied: applied,
          enhanceLabel,
          showOriginal: false
        });
        this.setupRescue(displayPath);
        this.runQualityCheck(displayPath);
        this.cleanupAfterShot(pick.path, originalPath, paths);
        if (this.enhancePlan && this.enhancePlan.applied && !applied) {
          wx.showToast({ title: this.data.labels.enhanceFailed, icon: 'none' });
        }
        if (applied) {
          track('auto_enhance', {
            templateId: template.id,
            title: template.title,
            category: template.category,
            filter: this.enhancePlan.filter,
            autoApplied: true,
            brightness: brightness === null ? '' : brightness
          });
        }
      });
  },

  cleanupAfterShot(selectedPath, originalPath, paths) {
    const keep = {};
    if (selectedPath) keep[selectedPath] = true;
    if (originalPath) keep[originalPath] = true;
    if (this.enhancedPhotoPath) keep[this.enhancedPhotoPath] = true;
    if (this.pageAlive) (this.burstCandidates || []).forEach(candidate => { keep[candidate.path] = true; });
    if (this.pageAlive && this.rootOriginalPath) keep[this.rootOriginalPath] = true;
    (paths || []).forEach((path) => {
      if (path && !keep[path]) this.removeTemp(path);
    });
    if (selectedPath && selectedPath !== originalPath && !keep[selectedPath]) this.removeTemp(selectedPath);
    this.lastBurstPaths = [];
  },

  removeTemp(path) {
    if (!path || typeof path !== 'string') return;
    try {
      wx.getFileSystemManager().unlinkSync(path);
    } catch (error) {
      // 临时文件可能已被系统清理，不影响成片。
    }
  },

  rememberTemps(paths) {
    this.sessionTempPaths = Array.from(new Set((this.sessionTempPaths || []).concat((paths || []).filter(Boolean))));
  },

  clearSessionTemps() {
    const used = getWorks().reduce((paths, work) => paths.concat(getWorkFiles(work)), []);
    (this.sessionTempPaths || []).forEach(path => { if (used.indexOf(path) === -1) this.removeTemp(path); });
    this.sessionTempPaths = [];
  },

  chooseBurst(event) {
    const index = Number(event.currentTarget.dataset.index);
    const candidate = (this.burstCandidates || [])[index];
    if (!candidate || index === this.data.burstSelected || this.data.saving || this.data.rescueBusy || this.data.burstChoosing) return;
    this.cancelRescueDetection();
    const previous = { albumSavedPath: this.albumSavedPath, editorProcessed: this.editorProcessed, editorBakedFilter: this.editorBakedFilter };
    this.resultSeq = (this.resultSeq || 0) + 1;
    this.workSyncSeq = (this.workSyncSeq || 0) + 1;
    this.albumSavedPath = '';
    this.editorProcessed = false;
    this.editorBakedFilter = '';
    this.setData({ burstChoosing: true });
    return this.finishShot(candidate, (this.burstCandidates || []).map(item => item.path)).then(() => {
      if (!this.pageAlive) return;
      this.setData({ burstSelected: index, burstPickText: `已选第 ${index + 1} 张，可继续换片` });
      track('burst_manual_pick', { templateId: this.data.template.id, burstIndex: index + 1, source: 'camera' });
    }).catch(() => {
      if (!this.pageAlive) return;
      Object.assign(this, previous);
      this.setData({ burstChoosing: false, errorMessage: '换片失败，请再试一次。' });
    });
  },

  discardProcessedPhoto(result) {
    if (!result) return;
    const paths = [result.originalPath, result.enhancedPath];
    paths.forEach((path, index) => {
      if (path && paths.indexOf(path) === index) this.removeTemp(path);
    });
  },

  cropToRatio(src, ratioLabel, plan) {
    const ratio = ratioLabel === '4:3' ? 4 / 3 : 3 / 4;
    return new Promise((resolve) => {
      wx.getImageInfo({
        src,
        success: (info) => {
          const crop = getCenterCrop(info.width, info.height, ratio);
          const recipe = normalizeRecipe({ edit: { ratio: ratioLabel, crop: {
            x: crop.left / info.width, y: crop.top / info.height, w: crop.width / info.width, h: crop.height / info.height
          } }, adjustments: plan && plan.adjustments });
          const output = getOutputSize(crop.width, crop.height, MAX_PHOTO_EDGE);
          this.drawCrop(src, crop, output, plan)
            .then((result) => {
              resolve(Object.assign({}, result, { recipe, size: { width: output.width, height: output.height } }));
            })
            .catch(() => {
              resolve({ originalPath: src, enhancedPath: src, applied: false,
                recipe: normalizeRecipe(), size: { width: info.width, height: info.height } });
            });
        },
        fail: () => {
          resolve({ originalPath: src, enhancedPath: src, applied: false, recipe: normalizeRecipe(), size: null });
        }
      });
    });
  },

  exportCanvasPair(canvas, ctx, output, plan) {
    const exportOnce = () => new Promise((resolve, reject) => {
      wx.canvasToTempFilePath({
        canvas,
        x: 0,
        y: 0,
        width: output.width,
        height: output.height,
        destWidth: output.width,
        destHeight: output.height,
        fileType: 'jpg',
        quality: 0.92,
        success: (result) => resolve(result.tempFilePath),
        fail: reject
      });
    });
    return exportOnce().then((originalPath) => {
      if (!plan || !plan.applied) {
        return { originalPath, enhancedPath: originalPath, applied: false };
      }
      return this.paintEnhancement(ctx, output.width, output.height, plan).then(exportOnce)
        .then((enhancedPath) => ({ originalPath, enhancedPath, applied: true }))
        .catch(() => ({ originalPath, enhancedPath: originalPath, applied: false }));
    });
  },

  paintEnhancement(ctx, width, height, plan) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    return applyAdjustments(ctx, width, height, plan.adjustments);
  },

  getPhotoRecipe() {
    if (!this.currentRecipe) return null;
    const recipe = normalizeRecipe(this.currentRecipe);
    if (this.data.showOriginal) recipe.adjustments = normalizeAdjustments();
    return recipe;
  },

  renderCameraRecipe(recipe) {
    const seq = this.resultSeq;
    const neutral = normalizeRecipe(recipe);
    neutral.adjustments = normalizeAdjustments();
    let original;
    return getCanvas(this, '#cropCanvas').then(canvas => renderRecipe({ canvas, src: this.rootOriginalPath,
      recipe: neutral, maxEdge: MAX_PHOTO_EDGE, isCurrent: () => this.pageAlive && seq === this.resultSeq })
      .then((result) => {
        original = result;
        this.rememberTemps([result.photoPath]);
        if (!hasAdjustments(recipe.adjustments)) return { photoPath: result.photoPath, applied: false };
        return renderRecipe({ canvas, src: this.rootOriginalPath, recipe, maxEdge: MAX_PHOTO_EDGE,
          isCurrent: () => this.pageAlive && seq === this.resultSeq }).then(color => Object.assign(color, { applied: true }));
      }))
      .then(result => {
        this.rememberTemps([result.photoPath]);
        return { originalPath: original.photoPath, enhancedPath: result.photoPath, applied: !!result.applied };
      });
  },

  drawCrop(src, crop, output, plan, canvasSelector) {
    return new Promise((resolve, reject) => {
      wx.createSelectorQuery().in(this).select(canvasSelector || '#cropCanvas').fields({ node: true, size: true }).exec((res) => {
        const canvas = res && res[0] && res[0].node;
        if (!canvas) {
          reject(new Error('canvas not ready'));
          return;
        }
        canvas.width = output.width;
        canvas.height = output.height;
        const ctx = canvas.getContext('2d');
        const image = canvas.createImage();
        image.onload = () => {
          ctx.fillStyle = '#000000';
          ctx.fillRect(0, 0, output.width, output.height);
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(
            image,
            crop.left,
            crop.top,
            crop.width,
            crop.height,
            0,
            0,
            output.width,
            output.height
          );
          this.exportCanvasPair(canvas, ctx, output, plan)
            .then(resolve)
            .catch(reject);
        };
        image.onerror = () => reject(new Error('image load failed'));
        image.src = src;
      });
    });
  },

  runQualityCheck(photoPath) {
    const tilt = this.shotTilt;
    const seq = (this.qualityCheckSeq || 0) + 1;
    this.qualityCheckSeq = seq;
    this.qualityQueue = (this.qualityQueue || Promise.resolve())
      .catch(() => null)
      .then(() => this.getQualityCanvas())
      .then((canvas) => analyzePhoto({ canvas, src: photoPath, tilt }))
      .then((quality) => {
        if (!this.pageAlive || seq !== this.qualityCheckSeq || this.data.photoPath !== photoPath) return;
        this.setData({
          quality,
          qualityLoading: false,
          qualityLightWarn: !!(quality
            && quality.warnings
            && quality.warnings.indexOf('brightness') !== -1)
        });
        if (!quality) return;
        if (quality.horizon && !this.data.straightenApplied) {
          this.setData({
            straightenAngle: quality.horizon.angle,
            straightenAbs: Math.abs(quality.horizon.angle).toFixed(1)
          });
        }
        track('quality_check', {
          templateId: this.data.template ? this.data.template.id : '',
          brightness: quality.metrics.brightness,
          sharpness: quality.metrics.sharpness,
          tilt: quality.metrics.tilt === null ? 'na' : quality.metrics.tilt,
          qualityState: quality.state,
          qualityWarnings: quality.warnings.join(','),
          autoApplied: this.data.enhanceApplied
        });
      })
      .catch(() => {
        if (this.pageAlive && seq === this.qualityCheckSeq && this.data.photoPath === photoPath) {
          this.setData({ qualityLoading: false });
        }
      });
  },

  getQualityCanvas() {
    if (this.qualityCanvas) return Promise.resolve(this.qualityCanvas);
    return new Promise((resolve) => {
      wx.createSelectorQuery()
        .in(this)
        .select('#qualityCanvas')
        .fields({ node: true, size: true })
        .exec((res) => {
          const canvas = res && res[0] && res[0].node;
          this.qualityCanvas = canvas || null;
          resolve(canvas || null);
        });
    });
  },

  getCompositionRects() {
    if (this.data.freeMode && this.freeRects) {
      return {
        person: this.data.freePersonVisible ? this.freeRects.person || null : null,
        object: this.freeRects.object || null
      };
    }
    if (this.data.hasRectGuide) {
      const rects = this.getGuideRects();
      if (rects) {
        return {
          person: this.data.personVisible ? rects.person || null : null,
          object: rects.object || null
        };
      }
    }
    const overlay = this.overlay || {};
    const mirrored = this.data.guideMirrored;
    const personRect = getClassRect(overlay.personClass);
    const objectRect = getClassRect(overlay.objectClass);
    return {
      person: this.data.personVisible && personRect
        ? (mirrored ? mirrorRect(personRect) : personRect)
        : null,
      object: objectRect
        ? (mirrored ? mirrorRect(objectRect) : objectRect)
        : null
    };
  },

  setupRescue(photoPath) {
    this.cancelRescueDetection(false);
    const size = this.photoSize;
    const rects = this.shotRects || this.getCompositionRects();
    const personRect = (rects && rects.person) || null;
    const objectRect = (rects && rects.object) || null;
    if ((!personRect && !objectRect) || !size || !size.width || !size.height) return;
    this.rescueGuideRects = {
      person: personRect ? Object.assign({}, personRect) : null,
      object: objectRect ? Object.assign({}, objectRect) : null
    };
    this.rescueAnchors = { person: null, object: null };
    this.rescueAnchorSources = { person: '', object: '' };
    this.rescueSubjectRects = { person: null, object: null };
    this.rescueSelectedIds = {};
    this.rescueBoxStart = null;
    this.visionRegions = [];
    this.rescueTouchStart = null;
    this.rescuePreviewSeq = (this.rescuePreviewSeq || 0) + 1;
    this.clearRescuePreviews();
    this.rescueState = null;
    const hasPerson = !!personRect;
    const roleNames = getGuideRoleNames(this.data.template);
    const defaultRole = hasPerson ? 'person' : 'object';
    const visionSupport = getVisionSupport();
    this.setData({
      rescueVisible: true,
      rescueOriginalPath: photoPath,
      rescueOptions: [],
      rescueIndex: 0,
      rescueWindowStyle: '',
      rescueSubjectStyle: '',
      rescueRatioClass: size.height < size.width ? 'wide' : 'tall',
      rescueApplied: false,
      appliedLabel: '',
      rescueBusy: false,
      rescueLocked: false,
      rescueGuideFallback: false,
      rescueRole: defaultRole,
      rescuePickMode: true,
      rescueRoleOptions: [],
      rescuePersonMarkerStyle: '',
      rescueObjectMarkerStyle: '',
      rescueBoxMode: false,
      rescueCornerStyle: '',
      visionLoading: false,
      visionStage: '',
      visionAvailable: this.getVisionRoles().length > 0 && (visionSupport.body || visionSupport.face),
      visionStatusText: '',
      visionCandidates: [],
      visionBoxes: [],
      visionCanUseAll: false,
      rescuePickHint: this.buildRescuePickHint(defaultRole),
      rescuePromptText: hasPerson
        ? `点上方照片里的${roleNames.person}，建议会更准；也可以再点${roleNames.object}确认位置。`
        : '点上方照片里的主体，建议会更准。'
    }, () => {
      this.setData({ rescueRoleOptions: this.buildRescueRoleOptions() });
      const recovery = getVisionRecovery();
      if (recovery && this.data.visionAvailable) {
        this.setData({ visionStatusText: `上次识别未正常结束，停在「${recovery.label}」。已暂停自动重试，可手动框选；需要时再点「重新识别」。`,
          visionStage: recovery.stage });
      } else this.startRescueDetection();
    });
  },

  getVisionRoles() {
    const overlay = (this.data.template || {}).overlay || {};
    const guide = this.rescueGuideRects || {};
    const roles = [];
    if (guide.person && overlay.personRole !== 'hand') roles.push('person');
    if (guide.object && overlay.objectRole === 'person') roles.push('object');
    return roles;
  },

  clearRescueDetectionTimers() {
    clearTimeout(this.visionWatchdogTimer);
    clearTimeout(this.visionProgressTimer);
    this.visionWatchdogTimer = null;
    this.visionProgressTimer = null;
  },

  cancelRescueDetection(update = true) {
    this.visionDeferred = false;
    this.visionSeq = (this.visionSeq || 0) + 1;
    this.clearRescueDetectionTimers();
    const task = this.visionTask;
    this.visionTask = null;
    const resolve = this.visionWaitResolve;
    this.visionWaitResolve = null;
    if (resolve) resolve({ status: 'cancelled', regions: [] });
    // 先让页面退出等待；原生取消异常不能打断手动框选、重拍、编辑或保存。
    if (update && this.pageAlive && this.data.visionLoading) {
      this.setData({ visionLoading: false, visionStatusText: '识别已停止，可重新识别或手动框选。' });
    }
    try { if (task && typeof task.cancel === 'function') task.cancel(); } catch (error) { /* 页面已退出等待。 */ }
  },

  cancelRescueRecognition() {
    this.cancelRescueDetection();
  },

  copyVisionDiagnostics() {
    if (typeof wx.setClipboardData !== 'function') return;
    // 仅复制设备版本和执行步骤，不包含图片、识别框或人物信息。
    wx.setClipboardData({ data: getVisionDiagnostics(),
      fail: () => wx.showToast({ title: '诊断信息复制失败，可截图当前识别步骤', icon: 'none' }) });
  },

  startRescueDetection() {
    if (this.data.saving || this.data.rescueBusy || this.data.burstChoosing || !this.ensureRescueEditable()) return;
    const roles = this.getVisionRoles();
    const source = this.data.rescueOriginalPath;
    if (!source || !roles.length) {
      this.setData({ visionStatusText: '这个构图使用手部或景物主体，请手动框选；当前识图只检测人体和人脸。' });
      return;
    }
    this.cancelRescueDetection(false);
    const support = getVisionSupport();
    if (!support.body && !support.face) {
      this.setData({ visionAvailable: false, visionLoading: false, visionStatusText: getVisionUnavailableMessage(support.reason) });
      return;
    }
    // 编辑器回传、拍摄后处理可能在本页隐藏时完成；等返回结果页再启动原生会话。
    if (this.pageVisible === false) {
      this.visionDeferred = true;
      this.setData({ visionLoading: false, visionStatusText: '返回结果页后将进行本地识图。' });
      return;
    }
    const seq = this.visionSeq;
    const resultSeq = this.resultSeq;
    this.setData({ visionAvailable: true, visionLoading: true, visionElapsed: 0, visionStage: 'prepare',
      visionStatusText: '正在准备识别…先显示页面，再读取图片，可随时取消。' });
    const cancelled = new Promise(resolve => { this.visionWaitResolve = resolve; });
    this.visionWatchdogTimer = setTimeout(() => {
      if (!this.pageAlive || seq !== this.visionSeq) return;
      this.cancelRescueDetection();
      this.setData({ visionStatusText: '识别超过 15 秒，已停止等待。可重试或手动框选，编辑、保存、重拍均可继续。' });
    }, VISION_PAGE_TIMEOUT);
    let elapsed = 0;
    const startedAt = Date.now();
    const tick = () => {
      if (!this.pageAlive || seq !== this.visionSeq || !this.data.visionLoading) return;
      elapsed = Math.max(elapsed + 1, Math.floor((Date.now() - startedAt) / 1000));
      this.setData({ visionElapsed: elapsed });
      this.visionProgressTimer = setTimeout(tick, 1000);
    };
    this.visionProgressTimer = setTimeout(tick, 1000);
    let detection;
    try {
      const task = createSubjectDetection({ src: source, size: this.photoSize, onProgress: stage => {
        if (!this.pageAlive || seq !== this.visionSeq || !this.data.visionLoading) return;
        this.setData({ visionStage: stage, visionStatusText: `${getVisionStageLabel(stage)}…可随时取消，不影响编辑和保存。` });
      } });
      this.visionTask = task;
      detection = task.promise;
    } catch (error) { detection = Promise.resolve({ status: 'error', regions: [] }); }
    this.visionPromise = Promise.race([detection, cancelled]).then(result => {
      if (!this.pageAlive || seq !== this.visionSeq) return;
      this.clearRescueDetectionTimers();
      this.visionWaitResolve = null;
      this.visionTask = null;
      this.setData({ visionLoading: false });
      if (resultSeq !== this.resultSeq || source !== this.data.rescueOriginalPath || this.data.rescueLocked) return;
      // 手动确认的范围始终优先，重新识别也不会替用户移动选框。
      const hasSelection = Object.values(this.rescueAnchorSources || {}).some(s => s && s !== 'detected');
      if (result.status !== 'detected') {
        if (result.status === 'unsupported' || result.reason === 'cleanup') {
          this.setData({ visionAvailable: false, visionStatusText: getVisionUnavailableMessage(result.reason) });
          return;
        }
        const messages = {
          timeout: '识别超时，可重试或手动框选，不影响保存。',
          error: '本次识别未完成，可重试或手动框选。',
          empty: '没有找到可靠的人体或人脸，请手动框选完整主体。',
          cancelled: '识别已停止，可重新识别或手动框选。'
        };
        const detail = result.stage ? `（${getVisionStageLabel(result.stage)}${result.code ? `，错误码 ${result.code}` : ''}）` : '';
        const reason = result.reason === 'privacy' ? '请在小程序后台检查隐私接口声明。'
          : (result.reason === 'permission' ? '请检查微信和小程序的相机授权。' : '');
        this.setData({ visionStatusText: `${messages[result.status] || messages.error}${detail}${reason}` });
        return;
      }
      this.visionRegions = result.regions;
      // 每次重识别的序号只属于该次结果，不能拿旧序号去覆盖新识别到的其他人。
      this.rescueSelectedIds = {};
      const bodies = result.regions.filter(r => r.kind === 'body');
      const faces = result.regions.filter(r => r.kind === 'face');
      const text = `找到 ${bodies.length} 个人体范围${faces.length ? `、${faces.length} 处仅人脸范围` : ''}。`
        + (faces.length ? '仅人脸不能代表完整身体，请手动框选。' : '请检查是否框全；多人时先选当前角色。')
        + (result.partial ? '部分检测未完成，可重试。' : '')
        + '裁切会保护所有已识别范围。';
      this.setData({
        visionStatusText: text,
        visionCandidates: result.regions.map((r, i) => ({ id: r.id, label: `${r.kind === 'body' ? '人物' : '仅人脸'} ${i + 1}`, faceOnly: r.kind === 'face' })),
        visionCanUseAll: bodies.length > 1 && !faces.length && roles.length === 1
      });
      // 新的保护范围到达后，只重新验证现有裁法，不移动用户确认的位置。
      if (this.rescueAnchors && Object.values(this.rescueAnchors).some(Boolean)) this.regenerateRescue('detected', '');
      const overlay = (this.data.template || {}).overlay || {};
      if (!hasSelection && !Object.values(this.rescueAnchors || {}).some(Boolean)
        && !this.data.rescueBoxMode && !this.rescueBoxStart
        && result.regions.length === 1 && bodies.length === 1 && roles.length === 1 && overlay.personRole !== 'group') {
        this.setDetectedRescueRect(roles[0], bodies[0].rect, bodies[0].id);
      }
      this.refreshRescueMarkers();
    }).catch(() => {
      if (!this.pageAlive || seq !== this.visionSeq) return;
      this.cancelRescueDetection();
      this.setData({ visionLoading: false, visionStatusText: '识别过程异常，已停止等待。可重试或手动框选，不影响编辑和保存。' });
    });
    return this.visionPromise;
  },

  setDetectedRescueRect(role, rect, id) {
    this.rescueSubjectRects = this.rescueSubjectRects || { person: null, object: null };
    this.rescueAnchors = this.rescueAnchors || { person: null, object: null };
    this.rescueAnchorSources = this.rescueAnchorSources || { person: '', object: '' };
    this.rescueSelectedIds = this.rescueSelectedIds || {};
    const other = role === 'person' ? 'object' : 'person';
    if (id && this.rescueSelectedIds[other] === id) {
      wx.showToast({ title: '这个人物已用于另一个角色，请选择另一个人', icon: 'none' });
      return;
    }
    this.rescueSubjectRects[role] = Object.assign({}, rect);
    this.rescueSelectedIds[role] = id || '';
    this.rescueAnchors[role] = { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 };
    this.rescueAnchorSources[role] = 'detected';
    this.rescueBoxStart = null;
    this.setData({ rescuePickMode: false, rescueBoxMode: false, rescueCornerStyle: '', rescueGuideFallback: false });
    this.regenerateRescue('detected', role);
    this.refreshRescueMarkers();
  },

  chooseDetectedSubject(event) {
    if (this.data.saving || this.data.rescueBusy || this.data.burstChoosing || !this.ensureRescueEditable()) return;
    const id = event && event.currentTarget && event.currentTarget.dataset.id;
    const region = (this.visionRegions || []).find(r => r.id === id);
    const role = this.data.rescueRole;
    if (!region || this.getVisionRoles().indexOf(role) === -1) {
      wx.showToast({ title: '先选择要确认的人物角色', icon: 'none' }); return;
    }
    this.cancelRescueDetection();
    if (region.kind === 'face') {
      wx.showToast({ title: '只找到人脸，请手动框住完整人物', icon: 'none' });
      this.startRescueBox();
      return;
    }
    this.setDetectedRescueRect(role, region.rect, region.id);
  },

  useAllDetectedPeople() {
    if (this.data.saving || this.data.rescueBusy || this.data.burstChoosing || !this.ensureRescueEditable()) return;
    const roles = this.getVisionRoles();
    const regions = this.visionRegions || [];
    if (roles.length !== 1 || !regions.length || regions.some(r => r.kind !== 'body')) return;
    this.cancelRescueDetection();
    this.setDetectedRescueRect(roles[0], unionRects(regions.map(r => r.rect)), 'all');
  },

  clearDetectedSubjects() {
    if (this.data.saving || this.data.rescueBusy || this.data.burstChoosing || !this.ensureRescueEditable()) return;
    this.cancelRescueDetection();
    this.visionRegions = [];
    this.rescueSelectedIds = {};
    ['person', 'object'].forEach(role => {
      if (this.rescueAnchorSources && this.rescueAnchorSources[role] === 'detected') {
        this.rescueSubjectRects[role] = null;
        this.rescueAnchors[role] = null;
        this.rescueAnchorSources[role] = '';
      }
    });
    this.setData({ visionCandidates: [], visionCanUseAll: false,
      visionStatusText: '已清除识别结果。请手动框住所有要保留的人物，避免裁掉未框选的人。' });
    if (Object.values(this.rescueAnchors || {}).some(Boolean)) this.regenerateRescue('manual', '');
    else {
      this.rescueState = null;
      this.rescuePreviewSeq = (this.rescuePreviewSeq || 0) + 1;
      this.clearRescuePreviews();
      this.setData({ rescueOptions: [], rescueWindowStyle: '', rescuePromptText: '识别结果已清除，请手动框选完整主体。' });
    }
    this.refreshRescueMarkers();
    this.startRescueBox();
  },

  getRescueProtectedRects() {
    const replacements = {};
    ['person', 'object'].forEach(role => {
      const id = this.rescueSelectedIds && this.rescueSelectedIds[role];
      if (id && this.rescueAnchorSources && this.rescueAnchorSources[role] === 'manual'
        && this.rescueSubjectRects && this.rescueSubjectRects[role]) replacements[id] = this.rescueSubjectRects[role];
    });
    if (replacements.all) return [replacements.all];
    return (this.visionRegions || []).map(r => replacements[r.id] || r.rect);
  },

  startRescueBox() {
    const role = this.data.rescueRole || (this.rescueGuideRects && this.rescueGuideRects.person ? 'person' : 'object');
    this.enterRescuePick(role);
    if (!this.data.rescuePickMode || this.data.rescueLocked || this.data.saving || this.data.rescueBusy || this.data.burstChoosing) return;
    this.rescueBoxStart = null;
    this.setData({ rescueBoxMode: true, rescueCornerStyle: '', rescuePickHint: '先点主体范围的一个角，再点对角，框住完整主体' });
  },

  buildRescueRoleOptions() {
    const template = this.data.template || {};
    const names = getGuideRoleNames(template);
    const guide = this.rescueGuideRects || {};
    const roles = [];
    if (guide.person) {
      roles.push({
        id: 'person',
        label: names.person
      });
    }
    if (guide.object) {
      roles.push({ id: 'object', label: names.object });
    }
    return roles.map((role) => {
      const anchor = this.rescueAnchors && this.rescueAnchors[role.id];
      const active = this.data.rescueRole === role.id;
      let state = this.data.labels.rescueRoleGuide;
      if (anchor) state = this.data.labels.rescueRoleConfirmed;
      const source = this.rescueAnchorSources && this.rescueAnchorSources[role.id];
      if (anchor && source === 'detected') state = '已识别 · 可修正';
      if (anchor && source === 'manual') state = '手动范围';
      if (anchor && source === 'tap') state = '点选估算';
      if (!anchor && active && (this.data.rescuePickMode
        || (!this.data.rescueOptions.length && !this.data.rescueGuideFallback))) {
        state = this.data.labels.rescueRolePending;
      }
      return {
        id: role.id,
        label: role.label,
        active,
        confirmed: !!anchor,
        state
      };
    });
  },

  buildRescuePickHint(role) {
    const names = getGuideRoleNames(this.data.template);
    const anchor = this.rescueAnchors && this.rescueAnchors[role];
    const name = names[role] || '主体';
    return anchor ? `点一下新的位置，重新确认${name}` : `点一下画面里的${name}`;
  },

  ensureRescueEditable() {
    if (!this.data.rescueLocked) return true;
    wx.showToast({ title: this.data.labels.rescueResetFirst, icon: 'none' });
    return false;
  },

  enterRescuePick(role) {
    if (this.data.saving || this.data.rescueBusy || this.data.burstChoosing) return;
    if (!this.ensureRescueEditable()) return;
    if (!role || !this.rescueGuideRects) return;
    const available = role === 'person'
      ? !!this.rescueGuideRects.person
      : !!this.rescueGuideRects.object;
    if (!available) return;
    this.cancelRescueDetection();
    this.rescueBoxStart = null;
    this.setData({
      rescueRole: role,
      rescuePickMode: true,
      rescueBoxMode: false,
      rescueCornerStyle: '',
      rescuePickHint: this.buildRescuePickHint(role)
    }, () => {
      this.setData({ rescueRoleOptions: this.buildRescueRoleOptions() });
      if (wx.pageScrollTo) wx.pageScrollTo({ scrollTop: 0, duration: 200 });
    });
  },

  startRescuePick() {
    const role = this.data.rescueRole
      || (this.rescueGuideRects && this.rescueGuideRects.person ? 'person' : 'object');
    this.enterRescuePick(role);
  },

  selectRescueRole(event) {
    const role = event && event.currentTarget && event.currentTarget.dataset.role;
    this.enterRescuePick(role);
  },

  dismissRescuePick() {
    if (!this.data.rescuePickMode) return;
    this.rescueBoxStart = null;
    this.setData({ rescuePickMode: false, rescueBoxMode: false, rescueCornerStyle: '' }, () => {
      this.setData({ rescueRoleOptions: this.buildRescueRoleOptions() });
    });
  },

  measureResultImage() {
    return new Promise((resolve) => {
      wx.createSelectorQuery()
        .in(this)
        .select('.result-image')
        .boundingClientRect()
        .exec((res) => resolve((res && res[0]) || null));
    });
  },

  rescuePickTouchStart(event) {
    const touch = event && event.touches && event.touches[0];
    this.rescueTouchStart = touch
      ? { x: touch.clientX, y: touch.clientY }
      : null;
  },

  pickRescueSubject(event) {
    if (!this.data.rescuePickMode || !this.photoSize || this.data.saving || this.data.rescueBusy || this.data.burstChoosing) return;
    const action = event && event.target && event.target.dataset
      ? event.target.dataset.rescueAction
      : '';
    if (action) return;
    const touch = event && event.changedTouches && event.changedTouches[0];
    const start = this.rescueTouchStart;
    this.rescueTouchStart = null;
    if (!touch || !start) return;
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    // 拖动页面或滚动手势不当作选点。
    if (dx * dx + dy * dy > 100) return;
    const resultSeq = this.resultSeq;
    const source = this.data.rescueOriginalPath;
    const role = this.data.rescueRole;
    const boxMode = this.data.rescueBoxMode;
    this.measureResultImage().then((rect) => {
      if (!this.pageAlive || resultSeq !== this.resultSeq || source !== this.data.rescueOriginalPath
        || role !== this.data.rescueRole || boxMode !== this.data.rescueBoxMode || !this.data.rescuePickMode
        || this.data.rescueLocked || this.data.saving || this.data.rescueBusy || this.data.burstChoosing || !this.photoSize) return;
      if (!rect || !rect.width || !rect.height) return;
      const size = this.photoSize;
      const scale = Math.min(rect.width / size.width, rect.height / size.height);
      const displayW = size.width * scale;
      const displayH = size.height * scale;
      const offsetX = (rect.width - displayW) / 2;
      const offsetY = (rect.height - displayH) / 2;
      const x = touch.clientX - rect.left - offsetX;
      const y = touch.clientY - rect.top - offsetY;
      if (x < 0 || y < 0 || x > displayW || y > displayH) {
        wx.showToast({ title: this.data.labels.rescueTapOnPhoto, icon: 'none' });
        return;
      }
      const nx = Math.min(1, Math.max(0, x / displayW));
      const ny = Math.min(1, Math.max(0, y / displayH));
      this.confirmRescueAnchor(nx, ny, rect, offsetX, offsetY, displayW, displayH);
    });
  },

  confirmRescueAnchor(nx, ny, rect, offsetX, offsetY, displayW, displayH) {
    const role = this.data.rescueRole;
    if (!role || !this.rescueAnchors || !this.ensureRescueEditable() || this.data.saving || this.data.rescueBusy || this.data.burstChoosing) return;
    this.cancelRescueDetection();
    this.rescueSubjectRects = this.rescueSubjectRects || { person: null, object: null };
    this.rescueSelectedIds = this.rescueSelectedIds || {};
    if (this.data.rescueBoxMode) {
      if (!this.rescueBoxStart) {
        this.rescueBoxStart = { x: nx, y: ny };
        const corner = rect && rect.width && rect.height
          ? `left:${((offsetX + nx * displayW) / rect.width * 100).toFixed(2)}%;top:${((offsetY + ny * displayH) / rect.height * 100).toFixed(2)}%` : '';
        this.setData({ rescueCornerStyle: corner, rescuePickHint: '再点主体范围的对角，注意把头、手、脚都框住' });
        return;
      }
      const first = this.rescueBoxStart;
      const box = { x: Math.min(first.x, nx), y: Math.min(first.y, ny), w: Math.abs(first.x - nx), h: Math.abs(first.y - ny) };
      if (box.w < 0.03 || box.h < 0.03) {
        wx.showToast({ title: '范围太小，请把完整主体框住', icon: 'none' }); return;
      }
      this.rescueBoxStart = null;
      this.rescueSubjectRects[role] = box;
      // 已选定的人物改为手动框时，用手动范围替换它的保护框；其他人物仍受保护。
      this.rescueAnchors[role] = { x: box.x + box.w / 2, y: box.y + box.h / 2 };
      this.rescueAnchorSources[role] = 'manual';
      this.setData({ rescuePickMode: false, rescueBoxMode: false, rescueCornerStyle: '', rescuePickHint: '', rescueGuideFallback: false });
      this.regenerateRescue('manual', role);
      this.refreshRescueMarkers();
      return;
    }
    // 点在已识别的人体内，使用真实范围，不再把精确框退化成模板大小。
    const matched = this.getVisionRoles().includes(role) && (this.visionRegions || []).filter(r => r.kind === 'body'
      && nx >= r.rect.x && nx <= r.rect.x + r.rect.w && ny >= r.rect.y && ny <= r.rect.y + r.rect.h)
      .sort((a, b) => a.rect.w * a.rect.h - b.rect.w * b.rect.h)[0];
    if (matched) { this.setDetectedRescueRect(role, matched.rect, matched.id); return; }
    this.rescueSubjectRects[role] = null;
    this.rescueSelectedIds[role] = '';
    const markerStyle = `left:${((offsetX + nx * displayW) / rect.width * 100).toFixed(2)}%;top:${((offsetY + ny * displayH) / rect.height * 100).toFixed(2)}%`;
    this.rescueAnchors[role] = { x: nx, y: ny };
    this.rescueAnchorSources[role] = 'tap';
    const patch = {
      rescuePickMode: false,
      rescuePickHint: '',
      rescueGuideFallback: false
    };
    if (role === 'person') patch.rescuePersonMarkerStyle = markerStyle;
    else patch.rescueObjectMarkerStyle = markerStyle;
    this.setData(patch, () => {
      const template = this.data.template || {};
      track('rescue_anchor', {
        templateId: template.id,
        title: template.title,
        category: template.category,
        rescueRole: role,
        rescueSource: 'tap',
        anchorX: Math.round(nx * 100) / 100,
        anchorY: Math.round(ny * 100) / 100,
        source: 'camera'
      });
      this.regenerateRescue('tap', role);
    });
  },

  regenerateRescue(source, role) {
    const guide = this.rescueGuideRects;
    if (!guide) return;
    if (!this.rescueAnchors) this.rescueAnchors = { person: null, object: null };
    const precise = this.rescueSubjectRects || {};
    const personRect = precise.person || (this.rescueAnchors.person
      ? buildSubjectRectFromPoint(this.rescueAnchors.person, guide.person, 'person')
      : guide.person);
    const objectRect = precise.object || (this.rescueAnchors.object
      ? buildSubjectRectFromPoint(this.rescueAnchors.object, guide.object, 'object')
      : guide.object);
    const hasPerson = !!guide.person;
    const hasObject = !!guide.object;
    const subjectRect = hasPerson ? personRect : objectRect;
    if (!subjectRect) return;
    const template = this.data.template || {};
    const subject = {
      x: subjectRect.x + subjectRect.w / 2,
      y: subjectRect.y + subjectRect.h / 2,
      rect: Object.assign({}, subjectRect)
    };
    const subjectName = hasPerson
      ? getGuideRoleNames(template).person
      : '主体';
    const options = buildRescueCrops({
      subject,
      subjectRect,
      personRect: hasPerson ? personRect : null,
      objectRect: hasObject ? objectRect : null,
      hasPerson,
      subjectName,
      protectedRects: this.getRescueProtectedRects().concat(
        template.overlay && template.overlay.objectRole === 'person' && objectRect ? [objectRect] : []),
      objectName: template.overlay && template.overlay.objectRole === 'person' ? '人物 B' : '背景'
    });
    this.rescuePreviewSeq = (this.rescuePreviewSeq || 0) + 1;
    this.clearRescuePreviews();
    if (!options.length) {
      this.rescueState = null;
      this.setData({ rescueOptions: [], rescueWindowStyle: '', rescuePickMode: false,
        rescuePickHint: '', rescuePromptText: this.data.labels.rescueNoCrop }, () => {
        this.setData({ rescueRoleOptions: this.buildRescueRoleOptions() });
      });
      return;
    }
    this.rescueState = { options, index: 0 };
    this.setData({
      rescueOptions: options.map((item) => ({
        id: item.id,
        label: item.label,
        desc: item.desc,
        previewPath: '',
        previewFailed: false
      })),
      rescueIndex: 0,
      rescueWindowStyle: rectStyle(options[0].rect),
      rescueSubjectStyle: subjectDotStyle(subject),
      rescueRatioClass: this.photoSize && this.photoSize.height < this.photoSize.width ? 'wide' : 'tall',
      rescuePickMode: false,
      rescuePromptText: '',
      rescuePickHint: ''
    }, () => {
      this.setData({ rescueRoleOptions: this.buildRescueRoleOptions() });
      this.buildRescuePreviews(options, this.enhancedPhotoPath || this.data.photoPath);
    });
  },

  useGuideSubject() {
    if (this.data.saving || this.data.rescueBusy || this.data.burstChoosing) return;
    if (!this.ensureRescueEditable()) return;
    if (!this.rescueGuideRects) return;
    this.cancelRescueDetection();
    this.rescueAnchors = { person: null, object: null };
    this.rescueAnchorSources = { person: 'guide', object: 'guide' };
    this.rescueSubjectRects = { person: null, object: null };
    this.rescueSelectedIds = {};
    this.rescueBoxStart = null;
    this.rescueTouchStart = null;
    this.setData({
      rescuePickMode: false,
      rescueBoxMode: false,
      rescueCornerStyle: '',
      rescuePickHint: '',
      rescuePersonMarkerStyle: '',
      rescueObjectMarkerStyle: '',
      rescueGuideFallback: true
    }, () => {
      const template = this.data.template || {};
      track('rescue_guide', {
        templateId: template.id,
        title: template.title,
        category: template.category,
        rescueSource: 'guide',
        source: 'camera'
      });
      this.regenerateRescue('guide', '');
    });
  },

  getRescueSourceLabel() {
    const guide = this.rescueGuideRects || {};
    const sources = this.rescueAnchorSources || {};
    const parts = [];
    if (guide.person) parts.push(`person:${sources.person || 'guide'}`);
    if (guide.object) parts.push(`object:${sources.object || 'guide'}`);
    return parts.join(',') || 'guide';
  },

  refreshRescueMarkers() {
    if (!this.photoSize || !this.rescueAnchors) return;
    const seq = this.resultSeq;
    const source = this.data.rescueOriginalPath;
    this.measureResultImage().then((rect) => {
      if (!this.pageAlive || seq !== this.resultSeq || source !== this.data.rescueOriginalPath || !this.photoSize || this.data.rescueLocked) return;
      if (!rect || !rect.width || !rect.height) return;
      const size = this.photoSize;
      const scale = Math.min(rect.width / size.width, rect.height / size.height);
      const displayW = size.width * scale;
      const displayH = size.height * scale;
      const offsetX = (rect.width - displayW) / 2;
      const offsetY = (rect.height - displayH) / 2;
      const styleFor = (anchor) => (anchor
        ? `left:${((offsetX + anchor.x * displayW) / rect.width * 100).toFixed(2)}%;top:${((offsetY + anchor.y * displayH) / rect.height * 100).toFixed(2)}%`
        : '');
      const corrected = ['person', 'object'].filter(role => this.rescueAnchorSources && this.rescueAnchorSources[role] === 'manual')
        .map(role => this.rescueSelectedIds && this.rescueSelectedIds[role]).filter(Boolean);
      const regions = (this.visionRegions || []).map((r, i) => ({ id: r.id, rect: r.rect, label: `${r.kind === 'body' ? '人物' : '仅人脸'} ${i + 1}`, manual: false }))
        .filter(r => !corrected.includes('all') && !corrected.includes(r.id));
      Object.keys(this.rescueSubjectRects || {}).forEach(role => {
        if (this.rescueSubjectRects[role] && this.rescueAnchorSources[role] === 'manual') {
          regions.push({ id: `manual-${role}`, rect: this.rescueSubjectRects[role], label: `${getGuideRoleNames(this.data.template)[role]} · 手动`, manual: true });
        }
      });
      const percent = n => (n * 100).toFixed(2);
      this.setData({
        rescuePersonMarkerStyle: styleFor(this.rescueAnchors.person),
        rescueObjectMarkerStyle: styleFor(this.rescueAnchors.object),
        rescueCornerStyle: styleFor(this.rescueBoxStart),
        visionBoxes: regions.map(r => ({ id: r.id, label: r.label, manual: r.manual,
          style: `left:${percent((offsetX + r.rect.x * displayW) / rect.width)}%;top:${percent((offsetY + r.rect.y * displayH) / rect.height)}%;width:${percent(r.rect.w * displayW / rect.width)}%;height:${percent(r.rect.h * displayH / rect.height)}%` }))
      });
    });
  },

  buildRescuePreviews(options, sourcePath) {
    const size = this.photoSize;
    if (!size || !size.width || !size.height || !sourcePath || !options.length) return;
    const seq = (this.rescuePreviewSeq || 0) + 1;
    this.rescuePreviewSeq = seq;
    let chain = Promise.resolve();
    options.forEach((option, index) => {
      chain = chain.then(() => {
        if (!this.pageAlive || seq !== this.rescuePreviewSeq) return null;
        const crop = {
          left: option.rect.x * size.width,
          top: option.rect.y * size.height,
          width: option.rect.w * size.width,
          height: option.rect.h * size.height
        };
        const output = getOutputSize(crop.width, crop.height, 320);
        return this.drawCrop(sourcePath, crop, output, null, '#rescueCanvas')
          .then((result) => {
            if (!this.pageAlive || seq !== this.rescuePreviewSeq) {
              this.removeTemp(result.originalPath);
              return;
            }
            this.rescuePreviewPaths = (this.rescuePreviewPaths || []).concat(result.originalPath);
            this.setData({
              [`rescueOptions[${index}].previewPath`]: result.originalPath
            });
          })
          .catch(() => {
            if (!this.pageAlive || seq !== this.rescuePreviewSeq) return;
            this.setData({
              [`rescueOptions[${index}].previewFailed`]: true
            });
          });
      });
    });
    chain.catch(() => {});
  },

  clearRescuePreviews() {
    (this.rescuePreviewPaths || []).forEach((path) => this.removeTemp(path));
    this.rescuePreviewPaths = [];
  },

  selectRescue(event) {
    if (this.data.saving || this.data.rescueBusy || this.data.burstChoosing) return;
    const index = Number(event.currentTarget.dataset.index);
    if (!this.rescueState || !Number.isFinite(index)) return;
    const option = this.rescueState.options[index];
    if (!option) return;
    this.rescueState.index = index;
    this.setData({
      rescueIndex: index,
      rescueWindowStyle: rectStyle(option.rect)
    });
  },

  applyRescue() {
    const state = this.rescueState;
    const option = state && state.options[state.index];
    const size = this.photoSize;
    if (!option || !size || !size.width || !size.height) return;
    if (this.data.rescueBusy || this.data.saving || this.data.burstChoosing) return;
    this.cancelRescueDetection();
    const seq = this.resultSeq;
    const crop = {
      left: option.rect.x * size.width,
      top: option.rect.y * size.height,
      width: option.rect.w * size.width,
      height: option.rect.h * size.height
    };
    const output = getOutputSize(crop.width, crop.height, MAX_PHOTO_EDGE);
    const recipe = this.rootOriginalPath && this.initialRecipe ? appendGeometry(this.initialRecipe,
      { crop: option.rect, ratio: this.data.photoRatio || this.data.targetRatio }) : null;
    this.rescueBoxStart = null;
    this.setData({ rescueBusy: true, rescuePickMode: false, rescueBoxMode: false, rescueCornerStyle: '' });
    return (recipe ? this.renderCameraRecipe(recipe) : this.drawCrop(this.originalPhotoPath, crop, output, this.enhancePlan))
      .then((result) => {
        if (!this.pageAlive || seq !== this.resultSeq) {
          this.discardProcessedPhoto(result);
          return;
        }
        const applied = !!(result && result.applied);
        const displayPath = this.data.showOriginal
          ? result.originalPath
          : (result.enhancedPath || result.originalPath);
        this.basePhotoPath = result.originalPath;
        this.enhancedPhotoPath = applied ? result.enhancedPath : '';
        if (recipe) this.currentRecipe = recipe;
        this.rememberTemps([result.originalPath, result.enhancedPath]);
        this.setData({
          photoPath: displayPath,
          rescueBusy: false,
          rescueApplied: true,
          appliedLabel: option.label,
          straightenApplied: false,
          saved: false,
          albumSaved: false,
          qualityLoading: true,
          rescueLocked: true,
          enhanceApplied: applied,
          enhanceLabel: applied ? getEnhanceLabel(this.enhancePlan) : ''
        });
        this.runQualityCheck(displayPath);
        this.syncWorkPhoto(displayPath);
        if (wx.pageScrollTo) wx.pageScrollTo({ scrollTop: 0, duration: 200 });
        wx.showToast({ title: this.data.labels.rescueDone, icon: 'none' });
        const template = this.data.template || {};
        track('rescue_apply', {
          templateId: template.id,
          title: template.title,
          category: template.category,
          rescueId: option.id,
          rescueTarget: option.target,
          rescueSource: this.getRescueSourceLabel(),
          source: 'camera'
        });
      })
      .catch(() => {
        if (!this.pageAlive || seq !== this.resultSeq) return;
        this.setData({ rescueBusy: false });
        wx.showToast({ title: this.data.labels.rescueFail, icon: 'none' });
      });
  },

  resetRescue() {
    if (!this.originalPhotoPath || this.data.rescueBusy || this.data.saving || this.data.burstChoosing) return;
    if (this.initialRecipe) this.currentRecipe = normalizeRecipe(this.initialRecipe);
    const original = this.originalPhotoPath;
    const enhanced = this.initialEnhancedPath;
    const displayPath = this.data.showOriginal ? original : (enhanced || original);
    this.basePhotoPath = original;
    this.enhancedPhotoPath = enhanced || '';
    this.setData({
      photoPath: displayPath,
      rescueApplied: false,
      appliedLabel: '',
      straightenApplied: false,
      saved: false,
      albumSaved: this.albumSavedPath === displayPath,
      qualityLoading: true,
      rescueLocked: false,
      enhanceApplied: !!enhanced,
      enhanceLabel: enhanced ? getEnhanceLabel(this.enhancePlan) : ''
    });
    this.runQualityCheck(displayPath);
    this.syncWorkPhoto(displayPath);
    this.refreshRescueMarkers();
    if (wx.pageScrollTo) wx.pageScrollTo({ scrollTop: 0, duration: 200 });
    wx.showToast({ title: this.data.labels.rescueRestored, icon: 'none' });
  },

  applyStraighten() {
    if (this.data.rescueBusy || this.data.saving || this.data.straightenApplied || this.data.burstChoosing) return;
    this.cancelRescueDetection();
    const seq = this.resultSeq;
    const angle = Number(this.data.straightenAngle);
    const source = this.basePhotoPath || this.originalPhotoPath;
    if (!angle || !source) return;
    const recipe = this.rootOriginalPath && this.currentRecipe ? appendGeometry(this.currentRecipe,
      { straighten: angle, ratio: this.data.photoRatio || this.data.targetRatio }) : null;
    this.rescueBoxStart = null;
    this.setData({ rescueBusy: true, rescuePickMode: false, rescueBoxMode: false, rescueCornerStyle: '' });
    return (recipe ? this.renderCameraRecipe(recipe) : this.drawStraightened(source, angle, this.enhancePlan))
      .then((result) => {
        if (!this.pageAlive || seq !== this.resultSeq) {
          this.discardProcessedPhoto(result);
          return;
        }
        const labels = this.data.labels;
        const applied = !!(result && result.applied);
        const displayPath = this.data.showOriginal
          ? result.originalPath
          : (result.enhancedPath || result.originalPath);
        const appliedLabel = this.data.rescueApplied
          ? `${this.data.appliedLabel} · ${labels.straightenLabel}`
          : labels.straightenLabel;
        this.basePhotoPath = result.originalPath;
        this.enhancedPhotoPath = applied ? result.enhancedPath : '';
        if (recipe) this.currentRecipe = recipe;
        this.rememberTemps([result.originalPath, result.enhancedPath]);
        this.setData({
          photoPath: displayPath,
          rescueBusy: false,
          straightenApplied: true,
          appliedLabel,
          saved: false,
          albumSaved: false,
          qualityLoading: true,
          rescueLocked: true,
          enhanceApplied: applied,
          enhanceLabel: applied ? getEnhanceLabel(this.enhancePlan) : ''
        });
        this.runQualityCheck(displayPath);
        this.syncWorkPhoto(displayPath);
        if (wx.pageScrollTo) wx.pageScrollTo({ scrollTop: 0, duration: 200 });
        wx.showToast({ title: labels.straightenToast, icon: 'none' });
        const template = this.data.template || {};
        track('rescue_apply', {
          templateId: template.id,
          title: template.title,
          category: template.category,
          rescueId: 'straighten',
          rescueTarget: 'level',
          source: 'camera'
        });
      })
      .catch(() => {
        if (!this.pageAlive || seq !== this.resultSeq) return;
        this.setData({ rescueBusy: false });
        wx.showToast({ title: this.data.labels.rescueFail, icon: 'none' });
      });
  },

  drawStraightened(src, angle, plan) {
    return new Promise((resolve, reject) => {
      wx.getImageInfo({
        src,
        success: (info) => {
          const output = getOutputSize(info.width, info.height, MAX_PHOTO_EDGE);
          const scale = getCoverScale(info.width, info.height, angle);
          const rad = Number(angle) * Math.PI / 180;
          wx.createSelectorQuery().in(this).select('#cropCanvas').fields({ node: true, size: true }).exec((res) => {
            const canvas = res && res[0] && res[0].node;
            if (!canvas) {
              reject(new Error('canvas not ready'));
              return;
            }
            canvas.width = output.width;
            canvas.height = output.height;
            const ctx = canvas.getContext('2d');
            const image = canvas.createImage();
            image.onload = () => {
              ctx.fillStyle = '#000000';
              ctx.fillRect(0, 0, output.width, output.height);
              ctx.imageSmoothingEnabled = true;
              ctx.imageSmoothingQuality = 'high';
              ctx.save();
              ctx.translate(output.width / 2, output.height / 2);
              ctx.rotate(rad);
              ctx.scale(scale, scale);
              ctx.drawImage(image, -image.width / 2, -image.height / 2);
              ctx.restore();
              this.exportCanvasPair(canvas, ctx, output, plan)
                .then(resolve)
                .catch(reject);
            };
            image.onerror = () => reject(new Error('image load failed'));
            image.src = src;
          });
        },
        fail: reject
      });
    });
  },

  syncWorkPhoto(tempPath, patch, silent) {
    if (!this.photoWorkId || !tempPath) return Promise.resolve(false);
    const workId = this.photoWorkId;
    const seq = (this.workSyncSeq || 0) + 1;
    this.workSyncSeq = seq;
    const metadata = Object.assign({
      filter: this.getPhotoFilter(),
      ratio: this.data.photoRatio || this.data.targetRatio
    }, patch || {});
    const recipe = this.getPhotoRecipe();
    const previousWork = getWorks().find(work => work.id === workId);
    const reuseOriginal = previousWork && previousWork.originalPath === this.storedOriginalPath ? this.storedOriginalPath : '';
    return persistWorkAssets(tempPath, recipe ? (reuseOriginal || this.rootOriginalPath) : null, reuseOriginal)
      .then((assets) => {
        const photoPath = assets.photoPath;
        if (!this.pageAlive || seq !== this.workSyncSeq || this.photoWorkId !== workId) {
          removeUnusedFiles([photoPath, assets.originalPath]);
          return false;
        }
        const works = getWorks();
        const previous = works.find((item) => item.id === workId);
        if (!previous) {
          removeUnusedFiles([photoPath, assets.originalPath]);
          return false;
        }
        try {
          updateWork(workId, Object.assign({ photoPath }, metadata, recipe ? {
            originalPath: assets.originalPath, editRecipe: recipe, schemaVersion: 2
          } : {}));
        } catch (error) {
          removeUnusedFiles([photoPath, assets.originalPath]);
          throw error;
        }
        if (recipe) this.storedOriginalPath = assets.originalPath;
        removeUnusedFiles(getWorkFiles(previous));
        return true;
      })
      .catch(() => {
        if (seq !== this.workSyncSeq) return false;
        if (!silent && this.pageAlive) wx.showToast({ title: this.data.labels.workSyncFail, icon: 'none' });
        return false;
      });
  },

  saveCustomComposition() {
    if (!this.data.template) return;
    const labels = this.data.labels;
    const rects = this.getCompositionRects();
    if (!rects.object) {
      wx.showToast({ title: labels.saveCustomFail, icon: 'none' });
      return;
    }
    if (getCustoms().length >= CUSTOM_LIMIT) {
      wx.showToast({ title: labels.saveCustomLimit, icon: 'none' });
      return;
    }
    wx.showModal({
      title: labels.saveCustomTitle,
      editable: true,
      placeholderText: labels.saveCustomPlaceholder,
      confirmText: labels.saveCustomConfirm,
      cancelText: labels.saveCustomCancel,
      success: (res) => {
        if (!res.confirm) return;
        const template = this.data.template;
        const name = String(res.content || '').trim().slice(0, 12) || labels.saveCustomDefault;
        const result = addCustom({
          id: `custom_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
          name,
          createdAt: Date.now(),
          ratio: this.data.targetRatio,
          people: template.people === '双人' ? '双人' : '单人',
          personVisible: !!rects.person,
          personRect: rects.person,
          objectRect: rects.object,
          personRole: this.overlay && this.overlay.personRole,
          objectRole: this.overlay && this.overlay.objectRole,
          objectLabel: this.data.objectGuideLabel,
          personLabel: this.data.personGuideLabel,
          sourceTemplateId: template.id
        });
        if (!result.ok) {
          wx.showToast({
            title: result.reason === 'limit' ? labels.saveCustomLimit : labels.saveCustomFail,
            icon: 'none'
          });
          return;
        }
        wx.showToast({ title: labels.saveCustomDone, icon: 'success' });
        track('custom_save', {
          templateId: template.id,
          title: name,
          category: 'custom',
          customId: result.custom.id,
          source: 'camera'
        });
      }
    });
  },

  retake() {
    if (this.data.saving || this.data.rescueBusy || this.data.isTaking || this.data.burstChoosing) return;
    this.cancelRescueDetection(false);
    this.visionRegions = [];
    this.rescueSubjectRects = { person: null, object: null };
    this.rescueSelectedIds = {};
    this.rescueBoxStart = null;
    this.clearSessionTemps();
    this.cancelCountdown();
    this.resultSeq = (this.resultSeq || 0) + 1;
    this.albumSavedPath = '';
    this.editorProcessed = false;
    this.editorBakedFilter = '';
    this.photoWorkId = null;
    this.originalPhotoPath = '';
    this.rootOriginalPath = '';
    this.currentRecipe = null;
    this.initialRecipe = null;
    this.storedOriginalPath = '';
    this.burstCandidates = [];
    this.basePhotoPath = '';
    this.initialEnhancedPath = '';
    this.enhancedPhotoPath = '';
    this.enhancePlan = null;
    this.lastBurstPaths = [];
    this.photoSize = null;
    this.rescueState = null;
    this.workSyncSeq = (this.workSyncSeq || 0) + 1;
    this.qualityCheckSeq = (this.qualityCheckSeq || 0) + 1;
    this.rescuePreviewSeq = (this.rescuePreviewSeq || 0) + 1;
    this.clearRescuePreviews();
    this.rescueAnchors = { person: null, object: null };
    this.rescueAnchorSources = { person: '', object: '' };
    this.rescueGuideRects = { person: null, object: null };
    this.rescueTouchStart = null;
    this.shotRects = null;
    this.errorScope = '';
    this.lastTilt = null;
    this.shotTilt = null;
    this.setData({
      photoPath: '',
      photoRatio: '',
      saved: false,
      albumSaved: false,
      saving: false,
      isTaking: false,
      burstTotal: 0,
      burstIndex: 0,
      burstStage: '',
      burstPickText: '',
      burstCandidates: [],
      burstSelected: 0,
      burstChoosing: false,
      burstShortText: '',
      enhanceApplied: false,
      enhanceLabel: '',
      showOriginal: false,
      quality: null,
      qualityLoading: false,
      qualityLightWarn: false,
      rescueVisible: false,
      visionLoading: false,
      visionStatusText: '',
      visionStage: '',
      visionCandidates: [],
      visionBoxes: [],
      visionCanUseAll: false,
      rescueBoxMode: false,
      rescueCornerStyle: '',
      rescueOriginalPath: '',
      rescueOptions: [],
      rescueIndex: 0,
      rescueWindowStyle: '',
      rescueSubjectStyle: '',
      rescueApplied: false,
      appliedLabel: '',
      straightenAngle: 0,
      straightenAbs: '',
      straightenApplied: false,
      rescueBusy: false,
      rescueRole: '',
      rescueRoleOptions: [],
      rescuePickMode: false,
      rescuePickHint: '',
      rescuePromptText: '',
      rescuePersonMarkerStyle: '',
      rescueObjectMarkerStyle: '',
      rescueLocked: false,
      rescueGuideFallback: false,
      errorMessage: '',
      canOpenSettings: false
    }, () => {
      this.cameraContext = wx.createCameraContext();
      this.startHorizonMonitor();
      this.updateStageRect();
    });
  },

  toggleOriginal() {
    if (this.data.saving || this.data.rescueBusy || this.data.burstChoosing) return;
    if (!this.data.enhanceApplied && !this.enhancedPhotoPath) return;
    const showOriginal = !this.data.showOriginal;
    const base = this.basePhotoPath || this.originalPhotoPath || this.data.photoPath;
    const enhanced = this.enhancedPhotoPath;
    const displayPath = showOriginal ? base : (enhanced || base);
    this.setData({ showOriginal, photoPath: displayPath, saved: false, albumSaved: this.albumSavedPath === displayPath });
    if (showOriginal) {
      const template = this.data.template || {};
      track('restore_original', {
        templateId: template.id,
        title: template.title,
        category: template.category,
        source: 'camera'
      });
    }
  },

  openEditor() {
    if (!this.data.photoPath || !this.data.template || this.data.saving || this.data.rescueBusy || this.data.burstChoosing) return;
    this.cancelRescueDetection();
    const workParam = this.photoWorkId ? `&workId=${this.photoWorkId}` : '';
    const enhanced = this.editorProcessed || (this.data.enhanceApplied && !this.data.showOriginal);
    const enhanceParam = enhanced ? '&enhanced=1' : '';
    const filter = this.getPhotoFilter();
    const bakedFilter = enhanced && filter !== 'original'
      ? `&bakedFilter=${encodeURIComponent(filter)}`
      : '';
    const seq = this.resultSeq;
    this.workSyncSeq = (this.workSyncSeq || 0) + 1;
    const recipe = this.getPhotoRecipe();
    const src = recipe ? this.rootOriginalPath : this.data.photoPath;
    const recipeParam = recipe ? `&recipe=${encodeURIComponent(JSON.stringify(recipe))}` : '';
    wx.navigateTo({
      url: `/pages/editor/editor?src=${encodeURIComponent(src)}&templateId=${this.data.template.id}&ratio=${this.data.photoRatio || this.data.targetRatio}${workParam}${enhanceParam}${bakedFilter}${recipeParam}`,
      events: { photoEdited: (result) => this.acceptEditedPhoto(result, seq) }
    });
  },

  getPhotoFilter() {
    if (this.currentRecipe) return this.data.showOriginal ? 'original' : this.currentRecipe.adjustments.filter;
    const template = this.data.template || {};
    if (this.data.enhanceApplied && !this.data.showOriginal && template.editStyle) {
      return template.editStyle.filter;
    }
    return this.editorBakedFilter || 'original';
  },

  acceptEditedPhoto(result, seq) {
    if (!this.pageAlive || seq !== this.resultSeq || !result || !result.photoPath) return;
    this.cancelRescueDetection(false);
    this.visionRegions = [];
    this.rescueSubjectRects = { person: null, object: null };
    this.rescueBoxStart = null;
    this.workSyncSeq = (this.workSyncSeq || 0) + 1;
    this.qualityCheckSeq = (this.qualityCheckSeq || 0) + 1;
    this.rescuePreviewSeq = (this.rescuePreviewSeq || 0) + 1;
    this.clearRescuePreviews();
    this.photoWorkId = result.workId;
    this.albumSavedPath = result.photoPath;
    this.originalPhotoPath = result.photoPath;
    this.basePhotoPath = result.photoPath;
    this.initialEnhancedPath = '';
    this.enhancedPhotoPath = '';
    this.enhancePlan = null;
    if (result.originalPath && isEditableRecipe(result.editRecipe)) {
      this.rootOriginalPath = result.originalPath;
      this.storedOriginalPath = result.originalPath;
      this.currentRecipe = normalizeRecipe(result.editRecipe);
      this.initialRecipe = normalizeRecipe(this.currentRecipe);
      this.enhancePlan = { applied: hasAdjustments(this.currentRecipe.adjustments), adjustments: this.currentRecipe.adjustments };
    }
    this.rememberTemps([result.photoPath]);
    this.editorProcessed = true;
    this.editorBakedFilter = result.filter || 'original';
    this.photoSize = null;
    this.rescueState = null;
    this.setData({
      photoPath: result.photoPath,
      photoRatio: result.ratio,
      saved: true,
      albumSaved: true,
      enhanceApplied: false,
      enhanceLabel: '',
      showOriginal: false,
      quality: null,
      qualityLoading: true,
      qualityLightWarn: false,
      rescueVisible: false,
      visionLoading: false,
      visionCandidates: [],
      visionStage: '',
      visionBoxes: [],
      rescueBoxMode: false,
      rescueCornerStyle: '',
      rescueOriginalPath: '',
      rescueOptions: [],
      rescueApplied: false,
      appliedLabel: '',
      rescueBusy: false,
      rescuePickMode: false,
      rescueLocked: false,
      rescuePersonMarkerStyle: '',
      rescueObjectMarkerStyle: '',
      straightenApplied: false,
      straightenAngle: 0,
      straightenAbs: '',
      errorMessage: '',
      canOpenSettings: false
    });
    wx.getImageInfo({
      src: result.photoPath,
      success: (info) => {
        if (!this.pageAlive || seq !== this.resultSeq || this.data.photoPath !== result.photoPath) return;
        this.photoSize = { width: info.width, height: info.height };
        this.setupRescue(result.photoPath);
      }
    });
    this.runQualityCheck(result.photoPath);
  },

  savePhoto() {
    if (!this.data.photoPath || this.data.saving || this.data.rescueBusy || this.data.burstChoosing) return;
    this.cancelRescueDetection();
    this.setData({ saving: true, errorMessage: '', canOpenSettings: false });
    const source = this.data.photoPath;
    const seq = this.resultSeq;
    const filter = this.getPhotoFilter();
    let albumSaved = !this.data.saved && this.albumSavedPath === source;
    return (albumSaved ? Promise.resolve() : saveToAlbum(source))
      .then(() => {
        albumSaved = true;
        this.albumSavedPath = source;
        if (this.pageAlive && seq === this.resultSeq) this.setData({ albumSaved: true });
        const template = this.data.template;
        const autoApplied = !!(this.data.enhanceApplied && !this.data.showOriginal);
        if (this.photoWorkId && !getWorks().some((work) => work.id === this.photoWorkId)) this.photoWorkId = null;
        if (this.photoWorkId) {
          return this.syncWorkPhoto(source, { filter, ratio: this.data.photoRatio || this.data.targetRatio }, true).then((updated) => {
            if (!updated) throw new Error('work sync failed');
          });
        }
        const recipe = this.getPhotoRecipe();
        return persistWorkAssets(source, recipe ? this.rootOriginalPath : null).then((assets) => {
          const photoPath = assets.photoPath;
          const workId = `work_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
          try {
            addWork({
              id: workId,
              photoPath,
              templateId: template.id,
              ratio: this.data.photoRatio || this.data.targetRatio,
              filter,
              createdAt: Date.now(),
              originalPath: assets.originalPath || undefined,
              editRecipe: recipe || undefined,
              schemaVersion: recipe ? 2 : 1
            });
          } catch (error) {
            removeUnusedFiles([photoPath, assets.originalPath]);
            throw error;
          }
          this.photoWorkId = workId;
          this.storedOriginalPath = assets.originalPath || '';
          track('photo_save', {
            templateId: template.id,
            title: template.title,
            category: template.category,
            autoApplied,
            source: 'camera'
          });
          return null;
        });
      })
      .then(() => {
        if (!this.pageAlive || seq !== this.resultSeq) {
          if (!this.pageAlive) this.clearSessionTemps();
          return true;
        }
        this.errorScope = '';
        this.setData({ saving: false, saved: true, errorMessage: '' });
        wx.showToast({ title: '已保存', icon: 'success' });
        return true;
      })
      .catch((error) => {
        if (!this.pageAlive || seq !== this.resultSeq) {
          if (!this.pageAlive) this.clearSessionTemps();
          return false;
        }
        if (error && error.denied) {
          this.errorScope = 'album';
          this.setData({ saving: false, errorMessage: this.data.labels.permissionFail, canOpenSettings: true });
          showAlbumDeniedModal();
          return false;
        }
        this.setData({
          saving: false,
          saved: false,
          errorMessage: albumSaved ? this.data.labels.localFail : this.data.labels.saveFail
        });
        return false;
      });
  },

  dismissError() {
    this.errorScope = '';
    this.setData({ errorMessage: '', canOpenSettings: false });
  },

  handleErrorTap() {
    if (!this.data.canOpenSettings) {
      this.setData({ errorMessage: '', canOpenSettings: false });
      return;
    }
    const scope = this.errorScope || (this.data.photoPath ? 'album' : 'camera');
    wx.openSetting({
      success: (res) => {
        const auth = (res && res.authSetting) || {};
        if (scope === 'album') {
          if (auth['scope.writePhotosAlbum']) {
            this.errorScope = '';
            this.setData({ errorMessage: '', canOpenSettings: false });
          }
          return;
        }
        if (auth['scope.camera']) {
          this.restartCamera();
          return;
        }
        if (auth['scope.writePhotosAlbum']) {
          this.errorScope = '';
          this.setData({ errorMessage: '', canOpenSettings: false });
        }
      }
    });
  },

  restartCamera() {
    this.stopHorizonMonitor();
    this.errorScope = '';
    this.setData({ cameraVisible: false, errorMessage: '', canOpenSettings: false }, () => {
      wx.nextTick(() => {
        this.setData({ cameraVisible: true }, () => {
          this.cameraContext = wx.createCameraContext();
          if (!this.data.photoPath) this.startHorizonMonitor();
        });
      });
    });
  }
});
