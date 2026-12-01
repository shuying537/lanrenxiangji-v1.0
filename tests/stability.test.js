const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const { test } = require('node:test');

const root = path.resolve(__dirname, '..');

function createRuntime(options = {}) {
  const store = new Map();
  const files = new Set();
  const removed = [];
  const album = [];
  const notices = [];
  const modules = new Map();
  // 短阶段调度仍退出当前事件栈，测试不必真实等待每个 32ms 的绘制间隙。
  const timerApi = options.timers || { setTimeout: (callback, delay) => setTimeout(callback, delay > 0 && delay <= 64 ? 0 : delay), clearTimeout };
  let imageIndex = 0;
  const state = { failPersist: false, failStorage: false, denyAlbum: false, navigated: null,
    canvases: {}, renderSources: [], exports: [], copies: [] };
  const fileManager = {
    mkdirSync() {},
    unlinkSync(filePath) { removed.push(filePath); files.delete(filePath); },
    copyFile(options) {
      state.copies.push({ src: options.srcPath, dest: options.destPath });
      if (state.copyHandler) { state.copyHandler(options); return; }
      if (state.failPersist) options.fail(new Error('disk full'));
      else { files.add(options.destPath); options.success({}); }
    }
  };
  const wx = {
    env: { USER_DATA_PATH: '/user' },
    getStorageSync: key => store.get(key),
    setStorageSync(key, value) {
      if (state.failStorage) throw new Error('storage full');
      store.set(key, JSON.parse(JSON.stringify(value)));
    },
    removeStorageSync: key => store.delete(key),
    getFileSystemManager: () => fileManager,
    getSetting: options => options.success({ authSetting: {} }),
    saveImageToPhotosAlbum(options) {
      if (state.denyAlbum) options.fail({ errMsg: 'auth deny' });
      else { album.push(options.filePath); options.success({}); }
    },
    getImageInfo: options => options.success(state.imageInfo || { width: 1800, height: 2400 }),
    canvasToTempFilePath(options) {
      const photoPath = `/temp/render_${++imageIndex}.${options.fileType || 'jpg'}`;
      const canvas = options.canvas;
      state.exports.push({ path: photoPath, width: canvas.width, height: canvas.height,
        pixel: canvas.context && canvas.context.pixel ? Array.from(canvas.context.pixel) : null });
      files.add(photoPath);
      options.success({ tempFilePath: photoPath });
    },
    compressImage: options => options.success({ tempFilePath: `/temp/compressed_${++imageIndex}.jpg` }),
    showToast: options => notices.push(options.title),
    showModal: options => options.success && options.success({ confirm: true }),
    openSetting() {},
    setNavigationBarTitle() {},
    createCameraContext: () => ({}),
    getWindowInfo: () => ({ windowWidth: 390, windowHeight: 700 }),
    navigateTo: options => { state.navigated = options; },
    nextTick: callback => callback(),
    pageScrollTo() {},
    createSelectorQuery() {
      let selector;
      return {
        in() { return this; }, select(value) { selector = value; return this; }, fields() { return this; },
        boundingClientRect(callback) {
          if (callback) callback({ left: 0, top: 0, width: 350, height: 400 });
          return this;
        },
        exec(callback) { if (callback) callback(state.canvases[selector] ? [{ node: state.canvases[selector] }] : []); }
      };
    }
  };
  function load(relativePath) {
    const absolute = path.resolve(root, relativePath);
    const filename = path.extname(absolute) ? absolute : `${absolute}.js`;
    if (modules.has(filename)) return modules.get(filename).exports;
    const module = { exports: {} };
    modules.set(filename, module);
    const localRequire = specifier => {
      if (specifier.startsWith('.')) return load(path.resolve(path.dirname(filename), specifier));
      return createRequire(filename)(specifier);
    };
    const wrapper = new vm.Script(
      `(function(require, module, exports, wx, Page, setTimeout, clearTimeout) {\n${fs.readFileSync(filename, 'utf8')}\n})`,
      { filename }
    ).runInThisContext();
    wrapper(localRequire, module, module.exports, wx, value => { module.pageDefinition = value; }, timerApi.setTimeout, timerApi.clearTimeout);
    return module.exports;
  }
  function page(relativePath) {
    load(relativePath);
    const definition = modules.get(path.resolve(root, relativePath)).pageDefinition;
    const instance = Object.assign({}, definition, {
      data: JSON.parse(JSON.stringify(definition.data)),
      pageAlive: true,
      setData(patch, callback) { Object.assign(this.data, patch); if (callback) callback(); }
    });
    return instance;
  }
  return { load, page, store, files, removed, album, notices, state, wx };
}

function cameraPage(runtime) {
  const page = runtime.page('pages/camera/camera.js');
  page.data.template = runtime.load('data/templates.js').templates[0];
  page.data.photoPath = '/temp/photo.jpg';
  page.resultSeq = 1;
  page.overlay = page.data.template.overlay;
  page.runQualityCheck = () => {};
  return page;
}

function editorPage(runtime) {
  const page = runtime.page('pages/editor/editor.js');
  page.data.sourcePath = '/user/works/source.jpg';
  page.data.frameW = 300;
  page.data.currentRatio = '3:4';
  page.exportImage = () => Promise.resolve('/temp/edited.jpg');
  return page;
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

test('missing brightness skips exposure adjustment while true black can be lifted', () => {
  const { getBrightnessPlan, buildEnhancePlan } = createRuntime().load('utils/filters.js');
  for (const value of [null, undefined, '', '  ', NaN, Infinity, 'invalid']) {
    assert.equal(getBrightnessPlan(value).alpha, 0);
  }
  assert.equal(getBrightnessPlan(0).direction, 'lift');
  assert.equal(getBrightnessPlan(135).alpha, 0);
  assert.equal(buildEnhancePlan({ filter: 'warm', level: 70 }, null).brightnessAlpha, 0);
});

test('all composition choices provide the explanation used by the cards', () => {
  const runtime = createRuntime();
  const { SUBJECTS, SCENES, buildSuggestions } = runtime.load('utils/composer.js');
  const markup = fs.readFileSync(path.join(root, 'pages/compose/compose.wxml'), 'utf8');
  assert.match(markup, /class="suggestion-reason">\{\{item\.problem\}\}/);
  let count = 0;
  for (const subject of SUBJECTS) for (const scene of SCENES) {
    const choices = buildSuggestions(subject.id, scene.id);
    assert.equal(choices.length, 3);
    for (const choice of choices) { assert.ok(choice.problem); count++; }
  }
  assert.equal(count, 36);
});

test('every existing template retains its people and subject when entering free composition', () => {
  const runtime = createRuntime();
  const templates = runtime.load('data/templates.js').templates;
  for (const template of templates) {
    const page = cameraPage(runtime);
    page.data.photoPath = '';
    page.data.template = template;
    page.overlay = template.overlay;
    page.setupGuide(template);
    const before = page.getCompositionRects();
    page.toggleFreeMode();
    assert.deepEqual(page.freeRects.person, before.person, template.id);
    assert.deepEqual(page.freeRects.object, before.object, template.id);
    assert.equal(page.data.freePersonVisible, !!before.person, template.id);
  }
});

test('scenery-only composition remains free of a person frame', () => {
  const runtime = createRuntime();
  const page = cameraPage(runtime);
  const template = runtime.load('utils/composer.js').buildSuggestions('scenery', 'nature')[0];
  page.data.template = template;
  page.overlay = template.overlay;
  page.setupGuide(template);
  page.toggleFreeMode();
  assert.equal(page.data.freePersonVisible, false);
  assert.deepEqual(page.data.freeAnchorOptions.map(item => item.id), ['object']);
});

test('editing an existing work keeps its source through repeated exports and cleans it on exit', async () => {
  const runtime = createRuntime();
  const page = editorPage(runtime);
  page.data.workId = 'w1';
  runtime.store.set('lazy_camera_works', [{ id: 'w1', photoPath: page.data.sourcePath }]);
  runtime.files.add(page.data.sourcePath);
  const emitted = [];
  page.getOpenerEventChannel = () => ({ emit: (name, result) => emitted.push({ name, result }) });
  page.exportImage = () => {
    assert.ok(runtime.files.has(page.data.sourcePath), 'the source must still be readable');
    return Promise.resolve('/temp/edited.jpg');
  };
  assert.equal(await page.saveEdited(), true);
  const firstResult = runtime.store.get('lazy_camera_works')[0].photoPath;
  assert.ok(runtime.files.has(page.data.sourcePath));
  assert.equal(await page.saveEdited(), true);
  assert.ok(runtime.removed.includes(firstResult));
  assert.ok(runtime.files.has(page.data.sourcePath));
  assert.equal(emitted.length, 2);
  assert.equal(emitted[0].name, 'photoEdited');
  assert.equal(emitted[0].result.workId, 'w1');
  page.onUnload();
  assert.ok(runtime.removed.includes(page.data.sourcePath));
  assert.ok(runtime.files.has(runtime.store.get('lazy_camera_works')[0].photoPath));
});

test('editor local-save retry reuses the export and does not duplicate the album photo', async () => {
  const runtime = createRuntime();
  const page = editorPage(runtime);
  let exports = 0;
  page.exportImage = () => { exports++; return Promise.resolve('/temp/edited.jpg'); };
  runtime.state.failPersist = true;
  assert.equal(await page.saveEdited(), false);
  assert.match(page.data.errorMessage, /已保存到相册/);
  assert.equal(runtime.album.length, 1);
  runtime.state.failPersist = false;
  assert.equal(await page.saveEdited(), true);
  assert.equal(exports, 1);
  assert.equal(runtime.album.length, 1);
  assert.equal(runtime.store.get('lazy_camera_works').length, 1);
});

test('editor changing the edit after partial save exports and saves the new version', async () => {
  const runtime = createRuntime();
  const page = editorPage(runtime);
  let exports = 0;
  page.exportImage = () => Promise.resolve(`/temp/edit_${++exports}.jpg`);
  runtime.state.failPersist = true;
  assert.equal(await page.saveEdited(), false);
  page.data.filterLevel = 50;
  runtime.state.failPersist = false;
  assert.equal(await page.saveEdited(), true);
  assert.equal(exports, 2);
  assert.deepEqual(runtime.album, ['/temp/edit_1.jpg', '/temp/edit_2.jpg']);
});

test('editor refuses edits while saving so image and work metadata stay consistent', async () => {
  const runtime = createRuntime();
  const page = editorPage(runtime);
  const exportTask = deferred();
  page.exportImage = () => exportTask.promise;
  const saving = page.saveEdited();
  page.selectRatio({ currentTarget: { dataset: { value: '1:1' } } });
  page.selectFilter({ currentTarget: { dataset: { value: 'warm' } } });
  page.applyFilterLevel(20, true);
  assert.equal(page.data.currentRatio, '3:4');
  assert.equal(page.data.currentFilter, 'original');
  assert.equal(page.data.filterLevel, 100);
  exportTask.resolve('/temp/edited.jpg');
  assert.equal(await saving, true);
});

test('camera local-save failure never claims success and retry only saves the work', async () => {
  const runtime = createRuntime();
  const page = cameraPage(runtime);
  page.photoWorkId = 'w1';
  runtime.store.set('lazy_camera_works', [{ id: 'w1', photoPath: '/user/works/old.jpg' }]);
  runtime.state.failPersist = true;
  assert.equal(await page.savePhoto(), false);
  assert.equal(page.data.saved, false);
  assert.equal(page.data.albumSaved, true);
  assert.match(page.data.errorMessage, /作品记录未保存/);
  assert.ok(!runtime.notices.includes('已保存'));
  runtime.state.failPersist = false;
  assert.equal(await page.savePhoto(), true);
  assert.equal(runtime.album.length, 1);
  assert.equal(page.data.saved, true);
  assert.ok(runtime.removed.includes('/user/works/old.jpg'));
});

test('explicit save-again still writes to the album after a successful camera save', async () => {
  const runtime = createRuntime();
  const page = cameraPage(runtime);
  assert.equal(await page.savePhoto(), true);
  assert.equal(await page.savePhoto(), true);
  assert.equal(runtime.album.length, 2);
  assert.equal(runtime.store.get('lazy_camera_works').length, 1);
});

test('camera denied album access creates no work and can be retried', async () => {
  const runtime = createRuntime();
  const page = cameraPage(runtime);
  runtime.state.denyAlbum = true;
  assert.equal(await page.savePhoto(), false);
  assert.equal(page.data.canOpenSettings, true);
  assert.equal(page.data.saved, false);
  assert.equal(runtime.store.has('lazy_camera_works'), false);
  runtime.state.denyAlbum = false;
  assert.equal(await page.savePhoto(), true);
});

test('edited results update the camera and subsequent save keeps the new ratio and filter', async () => {
  const runtime = createRuntime();
  const page = cameraPage(runtime);
  page.openEditor();
  runtime.store.set('lazy_camera_works', [{ id: 'w2', photoPath: '/user/works/edited.jpg' }]);
  runtime.state.navigated.events.photoEdited({ workId: 'w2', photoPath: '/temp/new.jpg', ratio: '1:1', filter: 'fresh' });
  assert.equal(page.data.photoPath, '/temp/new.jpg');
  assert.equal(page.originalPhotoPath, '/temp/new.jpg');
  assert.equal(page.data.photoRatio, '1:1');
  assert.equal(page.data.targetRatio, '3:4');
  assert.equal(page.photoWorkId, 'w2');
  assert.equal(page.data.saved, true);
  assert.equal(await page.savePhoto(), true);
  const work = runtime.store.get('lazy_camera_works')[0];
  assert.equal(work.ratio, '1:1');
  assert.equal(work.filter, 'fresh');
  page.openEditor();
  assert.match(runtime.state.navigated.url, /enhanced=1/);
  assert.match(runtime.state.navigated.url, /bakedFilter=fresh/);
  page.retake();
  assert.equal(page.data.photoPath, '');
  assert.equal(page.data.photoRatio, '');
  assert.equal(page.data.targetRatio, '3:4');
});

test('late editor events from a previous photo cannot replace a new photo', () => {
  const runtime = createRuntime();
  const page = cameraPage(runtime);
  page.openEditor();
  const callback = runtime.state.navigated.events.photoEdited;
  page.retake();
  callback({ workId: 'old', photoPath: '/temp/old-edit.jpg', ratio: '1:1' });
  assert.equal(page.data.photoPath, '');
  assert.equal(page.photoWorkId, null);
});

test('pending crop blocks conflicting retake, edit and save operations', async () => {
  const runtime = createRuntime();
  const page = cameraPage(runtime);
  const cropTask = deferred();
  page.photoSize = { width: 1800, height: 2400 };
  page.originalPhotoPath = page.data.photoPath;
  page.rescueState = { index: 0, options: [{ id: 'tight', label: 'tight', rect: { x: 0.1, y: 0.1, w: 0.7, h: 0.7 } }] };
  page.drawCrop = () => cropTask.promise;
  const processing = page.applyRescue();
  page.retake();
  page.openEditor();
  page.savePhoto();
  assert.equal(page.data.photoPath, '/temp/photo.jpg');
  assert.equal(runtime.state.navigated, null);
  assert.equal(runtime.album.length, 0);
  cropTask.resolve({ originalPath: '/temp/crop.jpg', enhancedPath: '/temp/crop.jpg', applied: false });
  await processing;
  assert.equal(page.data.photoPath, '/temp/crop.jpg');
  page.retake();
  assert.equal(page.data.photoPath, '');
});

test('leaving during crop discards output without updating the old page', async () => {
  const runtime = createRuntime();
  const page = cameraPage(runtime);
  const cropTask = deferred();
  page.photoSize = { width: 1800, height: 2400 };
  page.originalPhotoPath = page.data.photoPath;
  page.rescueState = { index: 0, options: [{ id: 'tight', label: 'tight', rect: { x: 0.1, y: 0.1, w: 0.7, h: 0.7 } }] };
  page.drawCrop = () => cropTask.promise;
  const processing = page.applyRescue();
  page.onUnload();
  page.setData = () => { throw new Error('unloaded page was changed'); };
  cropTask.resolve({ originalPath: '/temp/stale.jpg', enhancedPath: '/temp/stale-color.jpg', applied: true });
  await processing;
  assert.ok(runtime.removed.includes('/temp/stale.jpg'));
  assert.ok(runtime.removed.includes('/temp/stale-color.jpg'));
});

test('failed work-list writes retain old image files during eviction and deletion', () => {
  const runtime = createRuntime();
  const storage = runtime.load('utils/storage.js');
  const works = Array.from({ length: 30 }, (_, i) => ({ id: `w${i}`, photoPath: `/user/works/${i}.jpg` }));
  runtime.store.set('lazy_camera_works', works);
  runtime.state.failStorage = true;
  assert.throws(() => storage.addWork({ id: 'new', photoPath: '/user/works/new.jpg' }));
  assert.throws(() => storage.removeWork('w0'));
  assert.deepEqual(runtime.removed, []);
  assert.equal(runtime.store.get('lazy_camera_works').length, 30);
});

test('orphaned new image is cleaned when saving work metadata fails', async () => {
  const runtime = createRuntime();
  const page = cameraPage(runtime);
  runtime.state.failStorage = true;
  assert.equal(await page.savePhoto(), false);
  assert.equal(runtime.files.size, 0);
  assert.equal(page.data.saved, false);
  assert.equal(runtime.album.length, 1);
});

test('clearing local data clears all record types and leaves the album untouched', () => {
  const runtime = createRuntime();
  const page = runtime.page('pages/works/works.js');
  runtime.store.set('lazy_camera_works', [{ id: 'w1', photoPath: '/user/works/1.jpg' }]);
  runtime.store.set('lazy_camera_favorites', ['travel-landmark']);
  runtime.store.set('lazy_camera_recent', ['travel-landmark']);
  runtime.store.set('lazy_camera_customs', []);
  runtime.store.set('lazy_camera_analytics', [{ name: 'photo_save', ts: 1 }]);
  runtime.album.push('/album/photo.jpg');
  page.clearLocalData();
  for (const key of ['favorites', 'recent', 'customs', 'analytics']) assert.equal(runtime.store.has(`lazy_camera_${key}`), false);
  assert.deepEqual(runtime.store.get('lazy_camera_works'), []);
  assert.deepEqual(runtime.album, ['/album/photo.jpg']);
  assert.ok(runtime.removed.includes('/user/works/1.jpg'));
});

test('opening the editor invalidates an older pending work update and keeps its source', async () => {
  const runtime = createRuntime();
  const page = cameraPage(runtime);
  page.photoWorkId = 'w1';
  const oldPath = '/user/works/original.jpg';
  runtime.store.set('lazy_camera_works', [{ id: 'w1', photoPath: oldPath }]);
  runtime.files.add(oldPath);
  const copying = deferred();
  runtime.state.copyHandler = options => copying.resolve(options);
  const updating = page.syncWorkPhoto('/temp/replacement.jpg');
  const copy = await copying.promise;
  page.openEditor();
  runtime.files.add(copy.destPath);
  copy.success({});
  assert.equal(await updating, false);
  assert.equal(runtime.store.get('lazy_camera_works')[0].photoPath, oldPath);
  assert.ok(runtime.files.has(oldPath));
  assert.ok(runtime.removed.includes(copy.destPath));
});

test('work updates cannot recreate a work deleted while its file copy was pending', async () => {
  const runtime = createRuntime();
  const page = cameraPage(runtime);
  page.photoWorkId = 'w1';
  runtime.store.set('lazy_camera_works', [{ id: 'w1', photoPath: '/user/works/original.jpg' }]);
  const copying = deferred();
  runtime.state.copyHandler = options => copying.resolve(options);
  const updating = page.syncWorkPhoto('/temp/replacement.jpg');
  const copy = await copying.promise;
  runtime.store.set('lazy_camera_works', []);
  runtime.files.add(copy.destPath);
  copy.success({});
  assert.equal(await updating, false);
  assert.deepEqual(runtime.store.get('lazy_camera_works'), []);
  assert.ok(runtime.removed.includes(copy.destPath));
});

test('editor exiting during a second save keeps its source until the export finishes', async () => {
  const runtime = createRuntime();
  const page = editorPage(runtime);
  page.data.workId = 'w1';
  runtime.store.set('lazy_camera_works', [{ id: 'w1', photoPath: page.data.sourcePath }]);
  runtime.files.add(page.data.sourcePath);
  assert.equal(await page.saveEdited(), true);
  const exportTask = deferred();
  page.exportImage = () => exportTask.promise;
  const saving = page.saveEdited();
  page.onUnload();
  assert.ok(runtime.files.has(page.data.sourcePath));
  page.setData = () => { throw new Error('unloaded editor was changed'); };
  exportTask.resolve('/temp/second-edit.jpg');
  assert.equal(await saving, true);
  assert.ok(runtime.removed.includes(page.data.sourcePath));
  assert.ok(runtime.files.has(runtime.store.get('lazy_camera_works')[0].photoPath));
});

test('leaving during straighten discards the late output', async () => {
  const runtime = createRuntime();
  const page = cameraPage(runtime);
  const task = deferred();
  page.data.straightenAngle = 2;
  page.basePhotoPath = page.data.photoPath;
  page.drawStraightened = () => task.promise;
  const processing = page.applyStraighten();
  page.onUnload();
  page.setData = () => { throw new Error('unloaded camera was changed'); };
  task.resolve({ originalPath: '/temp/straight.jpg', enhancedPath: '/temp/straight.jpg', applied: false });
  await processing;
  assert.ok(runtime.removed.includes('/temp/straight.jpg'));
});

test('leaving during final photo processing discards both generated files', async () => {
  const runtime = createRuntime();
  const page = cameraPage(runtime);
  const task = deferred();
  page.cropToRatio = () => task.promise;
  const processing = page.finishShot({ path: '/temp/captured.jpg', stats: null }, ['/temp/captured.jpg']);
  page.onUnload();
  page.setData = () => { throw new Error('unloaded camera was changed'); };
  task.resolve({ originalPath: '/temp/original.jpg', enhancedPath: '/temp/enhanced.jpg', applied: true });
  await processing;
  for (const file of ['/temp/captured.jpg', '/temp/original.jpg', '/temp/enhanced.jpg']) assert.ok(runtime.removed.includes(file));
});

test('all application scripts and JSON parse, and every page event has a handler', () => {
  const runtime = createRuntime();
  function scan(directory) {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (entry.name.startsWith('.') || entry.name === 'tests') continue;
      const filename = path.join(directory, entry.name);
      if (entry.isDirectory()) scan(filename);
      else if (entry.name.endsWith('.js')) new vm.Script(fs.readFileSync(filename, 'utf8'), { filename });
      else if (entry.name.endsWith('.json')) JSON.parse(fs.readFileSync(filename, 'utf8'));
    }
  }
  scan(root);
  const app = JSON.parse(fs.readFileSync(path.join(root, 'app.json'), 'utf8'));
  for (const route of app.pages) {
    const page = runtime.page(`${route}.js`);
    const markup = fs.readFileSync(path.join(root, `${route}.wxml`), 'utf8');
    const binding = /\b(?:bind|catch)(?::)?[a-zA-Z]+\s*=\s*"([a-zA-Z_$][\w$]*)"/g;
    for (const match of markup.matchAll(binding)) assert.equal(typeof page[match[1]], 'function', `${route}: ${match[1]}`);
  }
});

function assertClose(actual, expected, message) {
  assert.ok(Math.abs(actual - expected) < 1e-9, `${message}: ${actual} != ${expected}`);
}

function assertRectInside(rect) {
  assert.ok(rect.w > 0 && rect.h > 0);
  assert.ok(rect.x >= -1e-9 && rect.y >= -1e-9);
  assert.ok(rect.x + rect.w <= 1 + 1e-9 && rect.y + rect.h <= 1 + 1e-9);
}

test('all 15 templates provide valid calibrated coordinates without positioning classes', () => {
  const runtime = createRuntime();
  const templates = runtime.load('data/templates.js').templates;
  assert.equal(templates.length, 15);
  assert.equal(new Set(templates.map(item => item.id)).size, 15);
  for (const template of templates) {
    for (const key of ['personRect', 'objectRect']) {
      const rect = template.overlay[key];
      assert.ok(rect, `${template.id}: ${key}`);
      assert.ok(Object.values(rect).every(Number.isFinite));
      assertRectInside(rect);
    }
    assert.equal(template.overlay.personClass, undefined);
    assert.equal(template.overlay.objectClass, undefined);
    assert.ok(fs.existsSync(path.join(root, template.sampleImage)));
  }
});

test('every template detail and default camera render exactly the same rectangles', () => {
  const runtime = createRuntime();
  const templates = runtime.load('data/templates.js').templates;
  const { rectStyle } = runtime.load('utils/guide.js');
  for (const template of templates) {
    const detail = runtime.page('pages/template/template.js');
    detail.onLoad({ id: template.id });
    const camera = runtime.page('pages/camera/camera.js');
    camera.onLoad({ id: template.id });
    assert.deepEqual(camera.getGuideRects(), { person: template.overlay.personRect, object: template.overlay.objectRect });
    assert.equal(detail.data.previewGuide.personStyle, camera.data.personStyle, template.id);
    assert.equal(detail.data.previewGuide.objectStyle, camera.data.objectStyle, template.id);
    assert.equal(camera.data.personStyle, rectStyle(template.overlay.personRect));
    assert.equal(detail.data.previewGuide.ratio, camera.data.targetRatio);
    assert.equal(detail.data.previewGuide.personIsBox, camera.data.personIsBox);
    assert.equal(detail.data.previewGuide.objectIsPerson, camera.data.objectIsPerson);
  }
});

test('mirroring every template moves both rectangles and copy while preserving role labels', () => {
  const runtime = createRuntime();
  const templates = runtime.load('data/templates.js').templates;
  const { mirrorRect, mirrorDirectionText } = runtime.load('utils/guide.js');
  for (const template of templates) {
    const camera = runtime.page('pages/camera/camera.js');
    camera.onLoad({ id: template.id });
    camera.mirrorGuide();
    assert.deepEqual(camera.getGuideRects(), {
      person: mirrorRect(template.overlay.personRect), object: mirrorRect(template.overlay.objectRect)
    });
    assert.equal(camera.data.guideCopy.subjectGuide, mirrorDirectionText(template.subjectGuide));
    assert.equal(camera.data.personGuideLabel, template.overlay.personLabel);
    assert.equal(camera.data.objectGuideLabel, template.overlay.objectLabel);
    camera.mirrorGuide();
    assert.deepEqual(camera.getGuideRects(), { person: template.overlay.personRect, object: template.overlay.objectRect });
  }
});

test('single-person resizing keeps feet and proportions and cycles back to calibrated size', () => {
  const runtime = createRuntime();
  const templates = runtime.load('data/templates.js').templates;
  const initial = JSON.stringify(templates);
  for (const template of templates) {
    const camera = runtime.page('pages/camera/camera.js');
    camera.onLoad({ id: template.id });
    const before = camera.getGuideRects();
    if (!camera.data.canResizeGuide) {
      camera.cycleGuideSize();
      assert.deepEqual(camera.getGuideRects(), before);
      continue;
    }
    camera.cycleGuideSize();
    const smaller = camera.getGuideRects().person;
    assert.ok(smaller.h < before.person.h);
    camera.cycleGuideSize();
    const larger = camera.getGuideRects().person;
    assert.ok(larger.h > before.person.h);
    for (const person of [smaller, larger]) {
      assertRectInside(person);
      assertClose(person.y + person.h, before.person.y + before.person.h, template.id);
      assertClose(person.w / person.h, before.person.w / before.person.h, template.id);
    }
    assert.deepEqual(camera.getGuideRects().object, before.object);
    camera.cycleGuideSize();
    assert.deepEqual(camera.getGuideRects(), before);
  }
  assert.equal(JSON.stringify(templates), initial);
});

test('moving wide or tall frames preserves their calibrated dimensions at every edge', () => {
  const runtime = createRuntime();
  const templates = runtime.load('data/templates.js').templates;
  for (const template of templates) {
    const camera = runtime.page('pages/camera/camera.js');
    camera.onLoad({ id: template.id });
    camera.toggleFreeMode();
    const original = JSON.parse(JSON.stringify(camera.freeRects));
    for (const role of ['person', 'object']) for (const coordinate of [0, 0.5, 1]) {
      camera.data.freeAnchor = role;
      camera.resolveTapPoint = () => ({ x: camera.data.cameraWidth * coordinate, y: camera.data.cameraHeight * coordinate });
      camera.placeFreeAnchor({});
      const rect = camera.freeRects[role];
      assertClose(rect.w, original[role].w, `${template.id}: width`);
      assertClose(rect.h, original[role].h, `${template.id}: height`);
      assertRectInside(rect);
    }
  }
});

test('saving and reopening custom compositions preserves role types and wide frames', () => {
  const runtime = createRuntime();
  const { addCustom, findCustom } = runtime.load('utils/storage.js');
  const templates = runtime.load('data/templates.js').templates;
  for (const id of ['travel-food', 'couple-side', 'couple-interact', 'travel-frame']) {
    const template = templates.find(item => item.id === id);
    const overlay = template.overlay;
    assert.equal(addCustom({
      id, name: id, ratio: template.orientation === '横幅' ? '4:3' : '3:4', people: template.people,
      personVisible: true, personRect: overlay.personRect, objectRect: overlay.objectRect,
      personRole: overlay.personRole, objectRole: overlay.objectRole,
      personLabel: overlay.personLabel, objectLabel: overlay.objectLabel
    }).ok, true);
    const saved = findCustom(id);
    assert.deepEqual(saved.personRect, overlay.personRect);
    assert.deepEqual(saved.objectRect, overlay.objectRect);
    const camera = runtime.page('pages/camera/camera.js');
    camera.onLoad({ custom: id });
    assert.equal(camera.data.personIsBox, overlay.personRole === 'hand' || overlay.personRole === 'group');
    assert.equal(camera.data.objectIsPerson, overlay.objectRole === 'person');
    assert.deepEqual(camera.getGuideRects(), { person: overlay.personRect, object: overlay.objectRect });
  }
});

test('old custom compositions infer hand and A/B roles without losing the record', () => {
  const runtime = createRuntime();
  const { getCustoms } = runtime.load('utils/storage.js');
  const rect = { x: 0.1, y: 0.1, w: 0.2, h: 0.4 };
  runtime.store.set('lazy_camera_customs', [
    { id: 'pair', people: '双人', personRect: rect, objectRect: rect, personLabel: '人物 A 站这里', objectLabel: '人物 B 站这里' },
    { id: 'hand', people: '单人', personRect: rect, objectRect: rect, personLabel: '手从这里伸进来' }
  ]);
  const customs = getCustoms();
  assert.equal(customs.find(item => item.id === 'pair').objectRole, 'person');
  assert.equal(customs.find(item => item.id === 'hand').personRole, 'hand');
});

test('pair and hand templates name their individual roles in free and rescue controls', () => {
  const runtime = createRuntime();
  for (const [id, labels] of [
    ['couple-side', ['点人物 A', '点人物 B']], ['travel-food', ['点手部', '点主体']]
  ]) {
    const camera = runtime.page('pages/camera/camera.js');
    camera.onLoad({ id });
    camera.toggleFreeMode();
    assert.deepEqual(camera.data.freeAnchorOptions.map(item => item.label), labels);
    camera.rescueGuideRects = camera.getGuideRects();
    camera.rescueAnchors = { person: null, object: null };
    camera.rescueAnchorSources = { person: '', object: '' };
    assert.deepEqual(camera.buildRescueRoleOptions().map(item => item.label), labels.map(label => label.slice(1)));
    assert.match(camera.buildRescuePickHint('person'), new RegExp(labels[0].slice(1)));
  }
});

test('composition cards and camera preserve all 36 suggested layouts and role shapes', () => {
  const runtime = createRuntime();
  const { SUBJECTS, SCENES } = runtime.load('utils/composer.js');
  for (const subject of SUBJECTS) for (const scene of SCENES) {
    const compose = runtime.page('pages/compose/compose.js');
    compose.data.subject = subject.id;
    compose.data.scene = scene.id;
    compose.updateSuggestions('test');
    for (let index = 0; index < 3; index++) {
      const camera = runtime.page('pages/camera/camera.js');
      camera.onLoad({ compose: '1', subject: subject.id, scene: scene.id, pick: index });
      const preview = compose.data.suggestions[index].previewGuide;
      assert.equal(camera.data.personStyle, preview.personStyle);
      assert.equal(camera.data.objectStyle, preview.objectStyle);
      assert.equal(camera.data.personIsBox, preview.personIsBox);
      assert.equal(camera.data.objectIsPerson, preview.objectIsPerson);
    }
  }
});

test('sample preview keeps image ratio and the guide toggle leaves coordinates untouched', () => {
  const runtime = createRuntime();
  const page = runtime.page('pages/template/template.js');
  page.onLoad({ id: 'couple-side' });
  assert.equal(page.data.previewGuide.paddingBottom, '75%');
  const initial = JSON.stringify(page.data.previewGuide);
  page.toggleSampleGuide();
  assert.equal(page.data.sampleGuideVisible, false);
  page.toggleSampleGuide();
  assert.equal(page.data.sampleGuideVisible, true);
  assert.equal(JSON.stringify(page.data.previewGuide), initial);
});

function createClock() {
  const timers = new Map();
  let now = 0;
  let sequence = 0;
  return {
    setTimeout: (callback, delay) => { const id = ++sequence; timers.set(id, { callback, at: now + delay, delay }); return id; },
    clearTimeout: id => timers.delete(id),
    advance(milliseconds) {
      const end = now + milliseconds;
      while (true) {
        const next = [...timers.entries()].filter(([, timer]) => timer.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!next) break;
        now = next[1].at;
        timers.delete(next[0]);
        next[1].callback();
      }
      now = end;
    },
    pending: () => timers.size,
    flushShort() {
      const next = [...timers.entries()].filter(([, timer]) => timer.delay > 0 && timer.delay <= 64)
        .sort((a, b) => a[1].at - b[1].at)[0];
      if (next) this.advance(next[1].at - now);
    },
    nextCallback: () => [...timers.values()][0].callback
  };
}

test('instant mode captures immediately and timer choices cycle through 3, 5 and 10 seconds', () => {
  const runtime = createRuntime();
  const camera = cameraPage(runtime);
  camera.data.photoPath = '';
  let captures = 0;
  camera.capturePhoto = () => { captures++; };
  camera.takePhoto();
  assert.equal(captures, 1);
  for (const value of [3, 5, 10, 0]) { camera.cycleCountdown(); assert.equal(camera.data.countdownSeconds, value); }
});

test('each countdown waits its full duration and captures exactly once', () => {
  for (const seconds of [3, 5, 10]) {
    const clock = createClock();
    const runtime = createRuntime({ timers: clock });
    const camera = cameraPage(runtime);
    camera.data.photoPath = '';
    camera.data.countdownSeconds = seconds;
    let captures = 0;
    camera.capturePhoto = () => { captures++; };
    camera.takePhoto();
    clock.advance(seconds * 1000 - 1);
    assert.equal(captures, 0);
    assert.equal(camera.data.countdownRemaining, 1);
    clock.advance(1);
    assert.equal(captures, 1);
    assert.equal(camera.data.countdownRemaining, 0);
    assert.equal(clock.pending(), 0);
    clock.advance(10000);
    assert.equal(captures, 1);
  }
});

test('a second shutter press or hiding cancels countdown including already queued callbacks', () => {
  for (const action of ['takePhoto', 'onHide', 'onUnload']) {
    const clock = createClock();
    const runtime = createRuntime({ timers: clock });
    const camera = cameraPage(runtime);
    camera.data.photoPath = '';
    camera.data.countdownSeconds = 3;
    let captures = 0;
    camera.capturePhoto = () => { captures++; };
    camera.takePhoto();
    const queued = clock.nextCallback();
    camera[action]();
    if (action === 'onUnload') camera.setData = () => { throw new Error('unloaded page was changed'); };
    queued();
    clock.advance(10000);
    assert.equal(captures, 0);
    assert.equal(clock.pending(), 0);
    if (action !== 'onUnload') assert.equal(camera.data.countdownRemaining, 0);
  }
});

test('countdown freezes camera position, layout and timer choice until cancellation', () => {
  const clock = createClock();
  const runtime = createRuntime({ timers: clock });
  const camera = runtime.page('pages/camera/camera.js');
  camera.onLoad({ id: 'travel-landmark' });
  camera.data.countdownSeconds = 3;
  camera.capturePhoto = () => {};
  camera.takePhoto();
  const before = camera.getGuideRects();
  camera.switchCamera();
  camera.mirrorGuide();
  camera.cycleGuideSize();
  camera.toggleFreeMode();
  camera.cycleCountdown();
  camera.nextStep();
  assert.equal(camera.data.devicePosition, 'back');
  assert.equal(camera.data.guideMirrored, false);
  assert.equal(camera.data.freeMode, false);
  assert.equal(camera.data.countdownSeconds, 3);
  assert.equal(camera.data.guideStep, 0);
  assert.deepEqual(camera.getGuideRects(), before);
  camera.cancelCountdown();
});

test('camera errors cancel countdown before it can take a delayed photo', () => {
  const clock = createClock();
  const runtime = createRuntime({ timers: clock });
  const camera = cameraPage(runtime);
  camera.data.photoPath = '';
  camera.data.countdownSeconds = 3;
  let captures = 0;
  camera.capturePhoto = () => { captures++; };
  camera.takePhoto();
  camera.cameraError();
  clock.advance(5000);
  assert.equal(captures, 0);
  assert.equal(camera.data.countdownRemaining, 0);
  assert.ok(camera.data.errorMessage);
});

test('camera frames preserve the selected ratio and reserve space below on common screens', () => {
  const runtime = createRuntime();
  const templates = runtime.load('data/templates.js').templates;
  for (const [width, height] of [[375, 603], [390, 780], [667, 311]]) {
    runtime.wx.getWindowInfo = () => ({ windowWidth: width, windowHeight: height });
    for (const id of ['travel-landmark', 'couple-side']) {
      const camera = runtime.page('pages/camera/camera.js');
      const template = templates.find(item => item.id === id);
      camera.computeCameraSize(template);
      const ratio = template.orientation === '横幅' ? 4 / 3 : 3 / 4;
      assert.ok(Math.abs(camera.data.cameraWidth / camera.data.cameraHeight - ratio) < 0.01);
      assert.ok(camera.data.cameraWidth <= width);
      assert.ok(camera.data.cameraHeight < height);
      if (height > 500) assert.ok(height - camera.data.cameraHeight >= 299);
    }
  }
});

test('two-person food suggestions use hand roles and do not inherit standing-person copy', () => {
  const runtime = createRuntime();
  const { buildSuggestions } = runtime.load('utils/composer.js');
  const { getGuideRoleNames, getGuideSizeOptions } = runtime.load('utils/guide.js');
  for (const suggestion of buildSuggestions('two', 'detail')) {
    assert.equal(suggestion.overlay.personRole, 'hand');
    assert.equal(suggestion.anchorPersonLabel, '点手部');
    assert.equal(getGuideRoleNames(suggestion).person, '手部');
    assert.equal(getGuideSizeOptions(suggestion).length, 1);
    assert.match(suggestion.overlay.personLabel, /手/);
  }
});

test('pair rescue options describe the second person as a person rather than background', () => {
  const { buildRescueCrops } = createRuntime().load('utils/rescue.js');
  const personRect = { x: 0.2, y: 0.35, w: 0.2, h: 0.35 };
  const objectRect = { x: 0.5, y: 0.3, w: 0.22, h: 0.4 };
  const choices = buildRescueCrops({
    subject: { x: 0.3, y: 0.525 }, personRect, objectRect,
    hasPerson: true, subjectName: '人物 A', objectName: '人物 B'
  });
  assert.ok(choices.some(option => option.label === '人物 A和人物 B都保留'));
  for (const choice of choices) assert.doesNotMatch(choice.desc, /背景|地标/);
});

function pixelCanvas(runtime, width = 8, height = 8, pixel = [90, 120, 150, 255]) {
  const operations = [];
  const context = {
    pixel: new Uint8ClampedArray(pixel),
    fillRect() {}, clearRect() {},
    setTransform(...matrix) { operations.push({ matrix }); },
    drawImage(image, ...args) { this.pixel = new Uint8ClampedArray(pixel); operations.push({ src: image.src, args }); },
    getImageData(x, y, w, h) {
      const data = new Uint8ClampedArray(w * h * 4);
      for (let i = 0; i < data.length; i += 4) data.set(this.pixel, i);
      return { data, width: w, height: h };
    },
    putImageData(frame) { this.pixel = frame.data.slice(0, 4); }
  };
  return { width, height, context, operations,
    getContext: () => context,
    createImage() {
      return { width, height,
        set src(value) { this._src = value; runtime.state.renderSources.push(value); this.onload(); },
        get src() { return this._src; }
      };
    }
  };
}

test('pixel adjustments preserve neutral pixels and alpha and lift exposure without whitening black', () => {
  const { buildColorTransform, transformPixels } = createRuntime().load('utils/filters.js');
  const neutral = new Uint8ClampedArray([0, 0, 0, 255, 90, 120, 150, 173, 255, 255, 255, 255]);
  const same = neutral.slice();
  transformPixels(same, buildColorTransform({}));
  assert.deepEqual(same, neutral);
  const lighter = neutral.slice();
  transformPixels(lighter, buildColorTransform({ exposure: 30 }));
  assert.deepEqual(Array.from(lighter.slice(0, 4)), [0, 0, 0, 255]);
  assert.ok(lighter[4] > neutral[4] && lighter[5] > neutral[5] && lighter[6] > neutral[6]);
  assert.equal(lighter[7], 173);
  const desaturated = new Uint8ClampedArray([200, 80, 40, 255]);
  transformPixels(desaturated, buildColorTransform({ saturation: -100 }));
  assert.equal(desaturated[0], desaturated[1]);
  assert.equal(desaturated[1], desaturated[2]);
  const warm = new Uint8ClampedArray([120, 120, 120, 255]);
  transformPixels(warm, buildColorTransform({ temperature: 50 }));
  assert.ok(warm[0] > warm[2]);
});

test('strip processing and direct pixel processing produce the same color result', async () => {
  const runtime = createRuntime();
  const filters = runtime.load('utils/filters.js');
  const canvas = pixelCanvas(runtime, 2, 2);
  const adjustments = { filter: 'fresh', level: 60, exposure: 15, contrast: 10, saturation: -15, temperature: 5 };
  const expected = canvas.context.pixel.slice();
  filters.transformPixels(expected, filters.buildColorTransform(adjustments));
  await filters.applyAdjustments(canvas.context, 2, 2, adjustments);
  assert.deepEqual(canvas.context.pixel, expected);
});

test('recipe affine transforms correctly position all image corners for rotation and mirror', () => {
  const { buildTransform, normalizeRecipe } = createRuntime().load('utils/image.js');
  const point = (m, x, y) => [m[0]*x + m[2]*y + m[4], m[1]*x + m[3]*y + m[5]];
  for (const rotation of [0, 90, 180, 270]) for (const flipX of [false, true]) {
    const result = buildTransform(400, 300, normalizeRecipe({ edit: { rotation, flipX } }));
    const corners = [[0, 0], [400, 0], [0, 300], [400, 300]].map(([x, y]) => point(result.matrix, x, y));
    assertClose(Math.min(...corners.map(p => p[0])), 0, 'left');
    assertClose(Math.max(...corners.map(p => p[0])), result.width, 'right');
    assertClose(Math.min(...corners.map(p => p[1])), 0, 'top');
    assertClose(Math.max(...corners.map(p => p[1])), result.height, 'bottom');
  }
  const cropped = buildTransform(400, 300, { edit: { crop: { x: 0.25, y: 0.2, w: 0.5, h: 0.6 } } });
  assert.deepEqual(point(cropped.matrix, 100, 60), [0, 0]);
  assert.equal(cropped.width, 200);
  assert.equal(cropped.height, 180);
});

test('recipe normalization clamps invalid values and repeated geometry never bakes color', () => {
  const { normalizeRecipe, appendGeometry, isEditableRecipe } = createRuntime().load('utils/image.js');
  const recipe = normalizeRecipe({ edit: { crop: { x: -5, y: 9, w: 5, h: -1 }, rotation: 87 }, adjustments: { exposure: 1000 } });
  assert.equal(isEditableRecipe(recipe), true);
  assertRectInside(recipe.edit.crop);
  assert.equal(recipe.edit.rotation, 90);
  assert.equal(recipe.adjustments.exposure, 100);
  const next = appendGeometry(recipe, { rotation: 90 }, { filter: 'warm', level: 70 });
  assert.equal(next.stages.length, 1);
  assert.equal(next.adjustments.filter, 'warm');
  assert.equal(next.stages[0].adjustments, undefined);
});

test('rendering recipes reads original pixels, exports expected geometry and applies pixel color', async () => {
  const runtime = createRuntime();
  const image = runtime.load('utils/image.js');
  const filters = runtime.load('utils/filters.js');
  const canvas = pixelCanvas(runtime, 8, 6);
  const recipe = image.normalizeRecipe({ edit: { rotation: 90 }, adjustments: { exposure: 30, saturation: 10 } });
  const result = await image.renderRecipe({ canvas, src: '/user/works/original.jpg', recipe, maxEdge: 2560 });
  assert.equal(result.width, 6);
  assert.equal(result.height, 8);
  assert.deepEqual(runtime.state.renderSources, ['/user/works/original.jpg']);
  const expected = new Uint8ClampedArray([90, 120, 150, 255]);
  filters.transformPixels(expected, filters.buildColorTransform(recipe.adjustments));
  assert.deepEqual(runtime.state.exports[0].pixel, Array.from(expected));
});

test('saving an editable camera work retains original pixels and does not copy original again on repeat save', async () => {
  const runtime = createRuntime();
  const camera = cameraPage(runtime);
  const { normalizeRecipe } = runtime.load('utils/image.js');
  camera.rootOriginalPath = '/temp/full-resolution.jpg';
  camera.currentRecipe = normalizeRecipe({ edit: { ratio: '3:4' }, adjustments: { filter: 'warm', level: 70, exposure: 10 } });
  assert.equal(await camera.savePhoto(), true);
  const first = runtime.store.get('lazy_camera_works')[0];
  assert.ok(first.originalPath.includes('/original_'));
  assert.equal(first.editRecipe.adjustments.exposure, 10);
  assert.equal(first.editRecipe.adjustments.filter, 'warm');
  assert.ok(runtime.state.copies.some(copy => copy.src === '/temp/full-resolution.jpg' && copy.dest === first.originalPath));
  assert.equal(await camera.savePhoto(), true);
  const second = runtime.store.get('lazy_camera_works')[0];
  assert.equal(second.originalPath, first.originalPath);
  assert.equal(runtime.state.copies.filter(copy => copy.src === '/temp/full-resolution.jpg').length, 1);
  assert.ok(!runtime.removed.includes(first.originalPath));
});

test('reopening and repeatedly saving an editable work restores geometry and never compounds its filter', async () => {
  const runtime = createRuntime();
  const { normalizeRecipe } = runtime.load('utils/image.js');
  const recipe = normalizeRecipe({ edit: { rotation: 90, flipX: true, ratio: '1:1', crop: { x: 0.2, y: 0.1, w: 0.5, h: 2/3 } },
    adjustments: { filter: 'fresh', level: 55, exposure: 12, contrast: 15, saturation: -5, temperature: 7 } });
  const originalPath = '/user/works/original.jpg';
  runtime.store.set('lazy_camera_works', [{ id: 'editable', photoPath: '/user/works/preview.jpg', originalPath, editRecipe: recipe, filter: 'fresh', ratio: '1:1' }]);
  runtime.files.add(originalPath);
  for (let iteration = 0; iteration < 3; iteration++) {
    const page = runtime.page('pages/editor/editor.js');
    page.applyFilterStyle = () => {};
    page.onLoad({ src: encodeURIComponent('/user/works/preview.jpg'), workId: 'editable', templateId: 'travel-landmark', ratio: '1:1' });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(page.rootSourcePath, originalPath);
    assert.equal(page.data.currentFilter, 'fresh');
    assert.equal(page.data.filterLevel, 55);
    assert.equal(page.data.exposure, 12);
    assert.equal(page.data.rotation, 90);
    assert.equal(page.data.flipX, true);
    const restored = page.getEditRecipe();
    assert.deepEqual(restored.adjustments, recipe.adjustments);
    for (const key of ['x', 'y', 'w', 'h']) assertClose(restored.edit.crop[key], recipe.edit.crop[key], key);
    page.exportImage = () => Promise.resolve(`/temp/edit_${iteration}.jpg`);
    assert.equal(await page.saveEdited(), true);
    assert.equal(runtime.store.get('lazy_camera_works')[0].originalPath, originalPath);
    page.onUnload();
    assert.ok(runtime.files.has(originalPath));
  }
});

test('restoring original clears all geometry and color and undo restores adjustments', async () => {
  const runtime = createRuntime();
  const page = runtime.page('pages/editor/editor.js');
  page.applyFilterStyle = () => {};
  const recipe = runtime.load('utils/image.js').normalizeRecipe({ edit: { rotation: 90, ratio: '4:3' }, adjustments: { filter: 'warm', exposure: 20 } });
  page.onLoad({ src: encodeURIComponent('/temp/original.jpg'), recipe: encodeURIComponent(JSON.stringify(recipe)) });
  await new Promise(resolve => setImmediate(resolve));
  const previous = page.createSnapshot();
  page.restoreOriginal();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(page.data.currentFilter, 'original');
  assert.equal(page.data.exposure, 0);
  assert.equal(page.data.rotation, 0);
  assert.equal(page.data.currentRatio, 'original');
  assert.deepEqual(page.baseStages, []);
  page.undoEdit();
  assert.equal(page.data.exposure, previous.exposure);
  assert.equal(page.data.rotation, previous.rotation);
});

test('exposure and color controls participate in undo and redo', () => {
  const runtime = createRuntime();
  const page = editorPage(runtime);
  page.historyReady = true;
  page.resetHistory();
  page.commitAdjustment({ currentTarget: { dataset: { field: 'exposure' } }, detail: { value: 30 } });
  assert.equal(page.data.exposure, 30);
  page.undoEdit();
  assert.equal(page.data.exposure, 0);
  page.redoEdit();
  assert.equal(page.data.exposure, 30);
});

test('original copy failure cleans newly saved preview and leaves existing records unchanged', async () => {
  const runtime = createRuntime();
  const page = cameraPage(runtime);
  page.rootOriginalPath = '/temp/original.jpg';
  page.currentRecipe = runtime.load('utils/image.js').normalizeRecipe();
  runtime.state.copyHandler = options => {
    if (options.destPath.includes('/original_')) options.fail(new Error('original copy failed'));
    else { runtime.files.add(options.destPath); options.success({}); }
  };
  assert.equal(await page.savePhoto(), false);
  assert.equal(page.data.saved, false);
  assert.equal(page.data.albumSaved, true);
  assert.equal(runtime.files.size, 0);
  assert.equal(runtime.store.has('lazy_camera_works'), false);
});

test('deletion and eviction clean preview and original while retaining shared originals', () => {
  const runtime = createRuntime();
  const storage = runtime.load('utils/storage.js');
  runtime.store.set('lazy_camera_works', [
    { id: 'a', photoPath: '/user/works/a.jpg', originalPath: '/user/works/shared.jpg' },
    { id: 'b', photoPath: '/user/works/b.jpg', originalPath: '/user/works/shared.jpg' }
  ]);
  storage.removeWork('a');
  assert.ok(runtime.removed.includes('/user/works/a.jpg'));
  assert.ok(!runtime.removed.includes('/user/works/shared.jpg'));
  storage.removeWork('b');
  assert.ok(runtime.removed.includes('/user/works/shared.jpg'));
  runtime.store.set('lazy_camera_works', Array.from({ length: 30 }, (_, i) => ({ id: `w${i}`, photoPath: `/user/works/p${i}.jpg`, originalPath: `/user/works/o${i}.jpg` })));
  storage.addWork({ id: 'new', photoPath: '/user/works/new.jpg', originalPath: '/user/works/new-original.jpg' });
  assert.ok(runtime.removed.includes('/user/works/p29.jpg'));
  assert.ok(runtime.removed.includes('/user/works/o29.jpg'));
  assert.ok(!runtime.removed.includes('/user/works/o0.jpg'));
});

test('subject-region analysis and burst ranking prefer clearer subjects over textured backgrounds', () => {
  const runtime = createRuntime();
  const { evaluatePixels } = runtime.load('utils/quality.js');
  const width = 32, height = 32;
  function sample(sharpSubject) {
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const subject = x >= 8 && x < 24 && y >= 8 && y < 24;
      const sharp = subject ? sharpSubject : !sharpSubject;
      const value = sharp ? ((x + y) % 2 ? 170 : 90) : 130;
      data.set([value, value, value, 255], (y * width + x) * 4);
    }
    return evaluatePixels(data, width, height, null, { horizon: false, region: { x: 0.25, y: 0.25, w: 0.5, h: 0.5 } });
  }
  const sharp = sample(true), blurry = sample(false);
  assert.ok(sharp.region.sharpness > blurry.region.sharpness);
  assert.equal(sharp.horizon, undefined);
  const { pickBestShot } = runtime.load('utils/burst.js');
  assert.equal(pickBestShot([{ path: 'blurry-subject', stats: blurry }, { path: 'sharp-subject', stats: sharp }]).path, 'sharp-subject');
});

test('manual burst switching preserves candidates, clears previous edits and cannot switch while saving', async () => {
  const runtime = createRuntime();
  const camera = cameraPage(runtime);
  camera.photoWorkId = 'saved-first';
  camera.data.burstSelected = 0;
  camera.burstCandidates = [{ path: '/temp/one.jpg', index: 0 }, { path: '/temp/two.jpg', index: 1 }];
  camera.data.burstCandidates = camera.burstCandidates;
  const renders = [];
  camera.finishShot = async (candidate, paths) => {
    renders.push({ candidate, paths }); camera.photoWorkId = null;
    camera.data.photoPath = '/temp/new-result.jpg'; camera.data.burstChoosing = false;
  };
  await camera.chooseBurst({ currentTarget: { dataset: { index: 1 } } });
  assert.equal(camera.data.burstSelected, 1);
  assert.equal(renders[0].candidate.path, '/temp/two.jpg');
  assert.deepEqual(renders[0].paths, ['/temp/one.jpg', '/temp/two.jpg']);
  assert.equal(camera.photoWorkId, null);
  assert.equal(camera.burstCandidates.length, 2);
  camera.data.saving = true;
  camera.chooseBurst({ currentTarget: { dataset: { index: 0 } } });
  assert.equal(renders.length, 1);
});

test('candidate files survive initial processing but are removed on retake', () => {
  const runtime = createRuntime();
  const camera = cameraPage(runtime);
  camera.burstCandidates = [{ path: '/temp/a.jpg' }, { path: '/temp/b.jpg' }];
  camera.rootOriginalPath = '/temp/a.jpg';
  camera.rememberTemps(['/temp/a.jpg', '/temp/b.jpg']);
  camera.cleanupAfterShot('/temp/a.jpg', '/temp/result.jpg', ['/temp/a.jpg', '/temp/b.jpg']);
  assert.ok(!runtime.removed.includes('/temp/a.jpg'));
  assert.ok(!runtime.removed.includes('/temp/b.jpg'));
  camera.retake();
  assert.ok(runtime.removed.includes('/temp/a.jpg'));
  assert.ok(runtime.removed.includes('/temp/b.jpg'));
});

test('work detail opens retained original and allows saving the original without changing the work', () => {
  const runtime = createRuntime();
  const page = runtime.page('pages/work-detail/work-detail.js');
  const recipe = runtime.load('utils/image.js').normalizeRecipe();
  page.data.work = { id: 'w', photoPath: '/user/works/p.jpg', originalPath: '/user/works/o.jpg', editRecipe: recipe, ratio: '3:4' };
  page.editWork();
  assert.match(decodeURIComponent(runtime.state.navigated.url), /src=\/user\/works\/o.jpg/);
  page.toggleOriginal();
  assert.equal(page.data.showOriginal, true);
  page.saveWork();
  assert.deepEqual(runtime.album, ['/user/works/o.jpg']);
  assert.equal(page.data.work.photoPath, '/user/works/p.jpg');
});

test('loading a retained original never deletes the existing saved preview', async () => {
  const runtime = createRuntime();
  const recipe = runtime.load('utils/image.js').normalizeRecipe();
  const photoPath = '/user/works/preview.jpg', originalPath = '/user/works/original.jpg';
  runtime.files.add(photoPath);
  runtime.files.add(originalPath);
  runtime.store.set('lazy_camera_works', [{ id: 'w', photoPath, originalPath, editRecipe: recipe }]);
  const page = runtime.page('pages/editor/editor.js');
  page.applyFilterStyle = () => {};
  page.onLoad({ src: encodeURIComponent(photoPath), workId: 'w' });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(page.rootSourcePath, originalPath);
  assert.ok(runtime.files.has(photoPath));
  page.onUnload();
  assert.ok(runtime.files.has(photoPath));
  assert.ok(runtime.files.has(originalPath));
});

test('camera crop and straighten append geometry to original recipe and reset restores its initial recipe', async () => {
  const runtime = createRuntime();
  const { normalizeRecipe } = runtime.load('utils/image.js');
  const camera = cameraPage(runtime);
  camera.rootOriginalPath = '/temp/full.jpg';
  camera.originalPhotoPath = '/temp/neutral.jpg';
  camera.photoSize = { width: 1800, height: 2400 };
  camera.currentRecipe = normalizeRecipe({ edit: { ratio: '3:4', crop: { x: 0.1, y: 0, w: 0.8, h: 1 } }, adjustments: { filter: 'warm', exposure: 10 } });
  camera.initialRecipe = normalizeRecipe(camera.currentRecipe);
  camera.rescueState = { index: 0, options: [{ id: 'crop', label: 'crop', rect: { x: 0.1, y: 0.2, w: 0.6, h: 0.6 } }] };
  const rendered = [];
  camera.renderCameraRecipe = async recipe => { rendered.push(recipe); return { originalPath: '/temp/n.jpg', enhancedPath: '/temp/c.jpg', applied: true }; };
  await camera.applyRescue();
  assert.equal(camera.currentRecipe.stages.length, 1);
  assert.deepEqual(camera.currentRecipe.edit.crop, { x: 0.1, y: 0.2, w: 0.6, h: 0.6 });
  assert.equal(camera.currentRecipe.adjustments.exposure, 10);
  camera.data.straightenAngle = 3;
  await camera.applyStraighten();
  assert.equal(camera.currentRecipe.stages.length, 2);
  assert.equal(camera.currentRecipe.edit.straighten, 3);
  assert.equal(rendered.length, 2);
  camera.resetRescue();
  assert.deepEqual(camera.currentRecipe, camera.initialRecipe);
  assert.equal(camera.currentRecipe.stages.length, 0);
});

test('a failed burst switch preserves saved work, original, recipe and last displayed photo', async () => {
  const runtime = createRuntime();
  const camera = cameraPage(runtime);
  camera.rootOriginalPath = '/temp/old-original.jpg';
  camera.currentRecipe = runtime.load('utils/image.js').normalizeRecipe({ adjustments: { filter: 'warm' } });
  camera.initialRecipe = camera.currentRecipe;
  camera.originalPhotoPath = '/temp/old-neutral.jpg';
  camera.photoWorkId = 'saved';
  camera.burstCandidates = [{ path: '/temp/a.jpg', index: 0 }, { path: '/temp/b.jpg', index: 1 }];
  camera.cropToRatio = () => Promise.reject(new Error('render failed'));
  await camera.chooseBurst({ currentTarget: { dataset: { index: 1 } } });
  assert.equal(camera.data.photoPath, '/temp/photo.jpg');
  assert.equal(camera.photoWorkId, 'saved');
  assert.equal(camera.rootOriginalPath, '/temp/old-original.jpg');
  assert.equal(camera.originalPhotoPath, '/temp/old-neutral.jpg');
  assert.equal(camera.currentRecipe.adjustments.filter, 'warm');
  assert.equal(camera.data.burstChoosing, false);
});

test('successful burst switch keeps the saved previous work and starts a separate editable work', async () => {
  const runtime = createRuntime();
  const { normalizeRecipe } = runtime.load('utils/image.js');
  const camera = cameraPage(runtime);
  camera.photoWorkId = 'old';
  const previous = { id: 'old', photoPath: '/user/works/old.jpg', originalPath: '/user/works/old-original.jpg' };
  runtime.store.set('lazy_camera_works', [previous]);
  camera.burstCandidates = [{ path: '/temp/a.jpg', index: 0 }, { path: '/temp/b.jpg', index: 1 }];
  camera.cropToRatio = async () => ({ originalPath: '/temp/neutral-b.jpg', enhancedPath: '/temp/color-b.jpg', applied: true,
    size: { width: 1800, height: 2400 }, recipe: normalizeRecipe({ edit: { ratio: '3:4' }, adjustments: { filter: 'warm', level: 70 } }) });
  await camera.chooseBurst({ currentTarget: { dataset: { index: 1 } } });
  assert.equal(camera.rootOriginalPath, '/temp/b.jpg');
  assert.equal(camera.photoWorkId, null);
  assert.equal(await camera.savePhoto(), true);
  const works = runtime.store.get('lazy_camera_works');
  assert.equal(works.length, 2);
  assert.deepEqual(works.find(work => work.id === 'old'), previous);
  assert.ok(works[0].originalPath);
});

test('failed auto enhancement retains neutral recipe rather than claiming the unapplied filter', async () => {
  const runtime = createRuntime();
  const camera = cameraPage(runtime);
  const recipe = runtime.load('utils/image.js').normalizeRecipe({ edit: { ratio: '3:4' }, adjustments: { filter: 'warm', exposure: 20 } });
  camera.cropToRatio = async () => ({ originalPath: '/temp/neutral.jpg', enhancedPath: '/temp/neutral.jpg', applied: false, recipe, size: { width: 1800, height: 2400 } });
  await camera.finishShot({ path: '/temp/raw.jpg', stats: null }, ['/temp/raw.jpg']);
  assert.equal(camera.getPhotoFilter(), 'original');
  assert.equal(camera.getPhotoRecipe().adjustments.exposure, 0);
  assert.equal(camera.data.enhanceApplied, false);
});

test('camera-to-editor event retains the original source and complete editing parameters', () => {
  const runtime = createRuntime();
  const camera = cameraPage(runtime);
  const recipe = runtime.load('utils/image.js').normalizeRecipe({ edit: { rotation: 90, ratio: '1:1' }, adjustments: { filter: 'fresh', exposure: 20 } });
  camera.acceptEditedPhoto({ photoPath: '/temp/result.jpg', originalPath: '/user/works/retained.jpg', workId: 'edited', ratio: '1:1', filter: 'fresh', editRecipe: recipe }, camera.resultSeq);
  camera.openEditor();
  const url = new URL(runtime.state.navigated.url, 'https://local.invalid');
  assert.equal(url.searchParams.get('src'), '/user/works/retained.jpg');
  assert.deepEqual(JSON.parse(url.searchParams.get('recipe')), recipe);
  assert.equal(camera.getPhotoRecipe().adjustments.exposure, 20);
});

test('staged recipes render base geometry from retained original without repeating color', async () => {
  const runtime = createRuntime();
  runtime.state.imageInfo = { width: 800, height: 600 };
  runtime.state.canvases['#baseCanvas'] = pixelCanvas(runtime, 800, 600);
  const recipe = runtime.load('utils/image.js').normalizeRecipe({
    stages: [{ crop: { x: 0.25, y: 0.1, w: 0.5, h: 0.8 } }],
    edit: { ratio: 'original' }, adjustments: { filter: 'warm', exposure: 10 }
  });
  const page = runtime.page('pages/editor/editor.js');
  page.applyFilterStyle = () => {};
  page.onLoad({ src: encodeURIComponent('/user/works/retained.jpg'), recipe: encodeURIComponent(JSON.stringify(recipe)) });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(page.data.sourceWidth, 400);
  assert.equal(page.data.sourceHeight, 480);
  assert.equal(page.data.exposure, 10);
  assert.deepEqual(runtime.state.exports[0].pixel, [90, 120, 150, 255]);
  assert.ok(runtime.state.renderSources.every(src => src === '/user/works/retained.jpg'));
  page.onUnload();
});

test('newer color previews replace stale renders without repeatedly applying color', async () => {
  const clock = createClock();
  const runtime = createRuntime({ timers: clock });
  const canvas = pixelCanvas(runtime);
  runtime.state.canvases['#previewCanvas'] = canvas;
  const page = editorPage(runtime);
  page.rootSourcePath = '/user/works/original.jpg';
  page.data.sourceWidth = 8;
  page.data.sourceHeight = 8;
  page.data.exposure = 10;
  const firstExport = deferred();
  const actualExport = runtime.wx.canvasToTempFilePath;
  let calls = 0;
  runtime.wx.canvasToTempFilePath = options => {
    if (++calls === 1) firstExport.resolve(() => actualExport(options));
    else actualExport(options);
  };
  page.applyFilterStyle();
  clock.advance(70);
  const completeOldExport = await firstExport.promise;
  page.data.exposure = 30;
  page.applyFilterStyle();
  clock.advance(70);
  completeOldExport();
  await page.previewQueue;
  const latest = runtime.state.exports[runtime.state.exports.length - 1];
  assert.equal(page.data.previewPath, latest.path);
  assert.ok(runtime.removed.includes(runtime.state.exports[0].path));
  const filters = runtime.load('utils/filters.js');
  const expected = new Uint8ClampedArray([90, 120, 150, 255]);
  filters.transformPixels(expected, filters.buildColorTransform({ exposure: 30 }));
  assert.deepEqual(latest.pixel, Array.from(expected));
  page.onUnload();
  assert.ok(runtime.removed.includes(latest.path));
});

test('editor closing during preview export reclaims its late result without changing the page', async () => {
  const clock = createClock();
  const runtime = createRuntime({ timers: clock });
  runtime.state.canvases['#previewCanvas'] = pixelCanvas(runtime);
  const page = editorPage(runtime);
  page.rootSourcePath = '/user/works/original.jpg';
  page.data.sourceWidth = 8;
  page.data.sourceHeight = 8;
  const exporting = deferred();
  const actualExport = runtime.wx.canvasToTempFilePath;
  runtime.wx.canvasToTempFilePath = options => exporting.resolve(() => actualExport(options));
  page.applyFilterStyle();
  clock.advance(70);
  const finish = await exporting.promise;
  page.onUnload();
  page.setData = () => { throw new Error('closed page was updated'); };
  finish();
  await page.previewQueue;
  assert.ok(runtime.removed.includes(runtime.state.exports[0].path));
});

// 原生识图的测试替身：验证事件、坐标和清理，不声称验证了手机模型的准确率。
function installVision(runtime, options = {}) {
  const sessions = [];
  const canvases = [];
  const createCalls = [];
  const supportChecks = [];
  const reentrantCalls = [];
  let nativeDepth = 0;
  const nativeCallback = (callback, value) => {
    nativeDepth++;
    try { callback(value); } finally { nativeDepth--; }
  };
  const observeNativeCall = name => { if (nativeDepth) reentrantCalls.push(name); };
  runtime.wx.getAppBaseInfo = () => ({ SDKVersion: options.version || '3.0.0' });
  runtime.wx.getDeviceInfo = () => ({ platform: options.platform === undefined ? 'android' : options.platform });
  runtime.wx.isVKSupport = version => {
    supportChecks.push(version);
    if (options.throwSupport) throw new Error('capability unavailable');
    return options.supported !== false;
  };
  runtime.wx.createOffscreenCanvas = dimensions => {
    const canvas = { ...dimensions };
    const context = { clearRect() {}, drawImage() {},
      getImageData: () => {
        const length = dimensions.width * dimensions.height * 4;
        if (options.invalidPixels) return { data: new Uint8ClampedArray(3) };
        const storage = new ArrayBuffer(length + (options.offsetPixels ? 16 : 0));
        const data = new Uint8ClampedArray(storage, options.offsetPixels ? 8 : 0, length);
        if (options.offsetPixels) { new Uint8Array(storage).fill(255); data.fill(17); }
        return { data };
      } };
    canvas.getContext = type => { assert.equal(type, '2d'); return context; };
    canvas.createImage = () => {
      const image = {};
      canvas.image = image;
      if (options.imageCleanupError) {
        for (const name of ['onload', 'onerror']) {
          let handler;
          Object.defineProperty(image, name, { get: () => handler, set(value) {
            if (value === null) throw new Error('native Image requires a function');
            handler = value;
          } });
        }
      }
      Object.defineProperty(image, 'src', { set(value) {
        canvas.source = value;
        if (options.holdImage) return;
        Promise.resolve().then(() => {
          if (options.imageError) { if (image.onerror) image.onerror(new Error('decode failed')); }
          else if (image.onload) image.onload();
        });
      } });
      return image;
    };
    canvases.push(canvas);
    return canvas;
  };
  runtime.wx.createVKSession = config => {
    const kind = Object.keys(config.track)[0];
    observeNativeCall(`create-${kind}`);
    createCalls.push(kind);
    if (options.throwCreate === kind) throw options.createFailure || new Error('native creation failed');
    const events = new Map();
    const session = { config, kind, stopped: 0, destroyed: 0, params: null,
      on(name, fn) { events.set(name, fn); this.callback = fn; },
      off(name, fn) { observeNativeCall(`off-${kind}`); assert.equal(events.get(name), fn); events.delete(name); if (options.cleanupError) throw new Error('native off failed'); },
      stop() { observeNativeCall(`stop-${kind}`); this.stopped++; if (options.cleanupError) throw new Error('native stop failed'); },
      destroy() { observeNativeCall(`destroy-${kind}`); this.destroyed++; if (options.cleanupError) throw new Error('native destroy failed'); },
      start(fn) {
        this.startCallback = fn;
        if (options.throwStart === kind) throw new Error('native startup threw');
        if (options.holdStart !== kind) {
          const status = options.startError === kind ? (options.startFailure === undefined ? 1 : options.startFailure) : null;
          nativeCallback(fn, status);
          if (options.duplicateStart) nativeCallback(fn, status);
        }
      }
    };
    const detect = params => {
      observeNativeCall(`detect-${kind}`);
      session.params = params;
      session.detectCalls = (session.detectCalls || 0) + 1;
      if (options.throwDetect === kind) throw new Error('native failure');
      if (options.hold === kind || options.hold === 'both') return;
      const deliver = () => {
        const callback = events.get(options.addOnly ? 'addAnchors' : 'updateAnchors');
        if (callback) nativeCallback(callback, options[kind] || []);
      };
      if (options.syncResults) deliver();
      else Promise.resolve().then(deliver);
    };
    if (options.missing !== kind) session[kind === 'body' ? 'detectBody' : 'detectFace'] = detect;
    sessions.push(session);
    assert.equal(sessions.filter(s => !s.destroyed).length, 1, 'only one native session may be active');
    return session;
  };
  return { sessions, canvases, createCalls, supportChecks, reentrantCalls };
}

function nativeAnchor(rect, kind = 'body', extra = {}) {
  return { origin: { x: rect.x, y: rect.y }, size: { width: rect.w, height: rect.h },
    type: kind === 'body' ? 5 : 3, ...(kind === 'body' ? { score: 0.95 } : {}), ...extra };
}

async function flushVision(clock) {
  for (let i = 0; i < 80; i++) {
    await Promise.resolve();
    if (clock) clock.flushShort();
    else await new Promise(resolve => setTimeout(resolve, 1));
  }
}

function visionCamera(runtime) {
  const camera = cameraPage(runtime);
  camera.photoSize = { width: 1800, height: 2400 };
  camera.shotRects = { person: { x: 0.15, y: 0.2, w: 0.2, h: 0.4 }, object: { x: 0.65, y: 0.15, w: 0.2, h: 0.4 } };
  camera.buildRescuePreviews = () => {};
  camera.measureResultImage = () => Promise.resolve({ left: 10, top: 20, width: 400, height: 400 });
  return camera;
}

test('unsupported vision immediately falls back without allocating images or sessions', async () => {
  const runtime = createRuntime();
  const result = await runtime.load('utils/vision.js').createSubjectDetection({ src: '/photo.jpg' }).promise;
  assert.deepEqual(result, { stage: 'prepare', status: 'unsupported', reason: 'api', regions: [] });
  const camera = visionCamera(runtime);
  camera.setupRescue(camera.data.photoPath);
  assert.equal(camera.data.visionLoading, false);
  assert.match(camera.data.visionStatusText, /不支持/);
  assert.equal(camera.data.rescueVisible, true);
});

test('static vision downsizes the exact displayed image, merges face and body and destroys both sessions', async () => {
  const runtime = createRuntime();
  const body = { x: 0.2, y: 0.25, w: 0.2, h: 0.45 };
  const fake = installVision(runtime, { body: [nativeAnchor(body)],
    face: [nativeAnchor({ x: 0.24, y: 0.27, w: 0.08, h: 0.1 }, 'face')] });
  const task = runtime.load('utils/vision.js').createSubjectDetection({ src: '/display.jpg', size: { width: 1800, height: 2400 } });
  const result = await task.promise;
  await task.closed;
  assert.equal(result.status, 'detected');
  assert.equal(result.regions.length, 1);
  for (const key of ['x', 'y', 'w', 'h']) assert.ok(Math.abs(result.regions[0].rect[key] - body[key]) < 1e-12);
  assert.match(fake.canvases[0].source, /compressed/);
  assert.deepEqual(fake.sessions.map(s => s.kind), ['body', 'face']);
  for (const s of fake.sessions) {
    assert.deepEqual(s.config.track, { [s.kind]: { mode: 2 } });
    assert.equal(s.params.width, 480);
    assert.equal(s.params.height, 640);
    assert.equal(s.params.frameBuffer.byteLength, 480 * 640 * 4);
    assert.equal(s.params.sourceType, 1);
    assert.equal(s.stopped, 1);
    assert.equal(s.destroyed, 1);
  }
  assert.equal(fake.sessions[1].params.modelMode, 1);
  assert.equal(fake.canvases[0].width, 1);
  assert.doesNotMatch(JSON.stringify([...runtime.store.values()]), /origin|size|points|rect|photo|display/,
    'only non-sensitive processing steps are persisted');
});

test('vision gates body and face independently on the documented basic-library versions', async () => {
  for (const [version, expected] of [['2.24.9', []], ['2.25.0', ['face']], ['2.27.9', ['face']], ['2.28.0', ['body', 'face']]]) {
    const runtime = createRuntime();
    const fake = installVision(runtime, { version });
    const result = await runtime.load('utils/vision.js').createSubjectDetection({ src: '/photo.jpg' }).promise;
    assert.deepEqual(fake.sessions.map(s => s.kind), expected);
    assert.equal(result.status, expected.length ? 'empty' : 'unsupported');
  }
});

test('vision rejects invalid units, nonfinite coordinates, low scores and wrong anchor types', () => {
  const { normalizeAnchors } = createRuntime().load('utils/vision.js');
  const good = nativeAnchor({ x: 0.1, y: 0.2, w: 0.2, h: 0.5 });
  const anchors = [null, {}, nativeAnchor({ x: 30, y: 10, w: 20, h: 50 }),
    nativeAnchor({ x: NaN, y: 0.2, w: 0.2, h: 0.5 }),
    nativeAnchor({ x: null, y: 0.2, w: 0.2, h: 0.5 }),
    nativeAnchor({ x: 0.2, y: 0.2, w: 0, h: 0.5 }),
    { ...good, score: 0.3 }, { ...good, type: 3 }, good, good];
  const regions = normalizeAnchors(anchors, 'body');
  assert.equal(regions.length, 1);
  assert.ok(Math.abs(regions[0].rect.w - 0.2) < 1e-12);
});

test('body bounds include confident limbs without incorporating unreliable keypoints', () => {
  const { normalizeAnchors } = createRuntime().load('utils/vision.js');
  const anchor = nativeAnchor({ x: 0.3, y: 0.2, w: 0.2, h: 0.5 }, 'body', {
    points: [{ x: 0.2, y: 0.5 }, { x: 0.95, y: 0.95 }, { x: Infinity, y: 0.1 }], confidence: [0.9, 0.1, 1]
  });
  const rect = normalizeAnchors([anchor], 'body')[0].rect;
  assert.equal(rect.x, 0.2);
  assert.equal(rect.w, 0.3);
  assert.ok(Math.abs(rect.h - 0.5) < 1e-12);
});

test('unmatched faces remain separately protected rather than becoming invented full bodies', () => {
  const { normalizeAnchors, mergeRegions } = createRuntime().load('utils/vision.js');
  const bodies = normalizeAnchors([nativeAnchor({ x: 0.1, y: 0.2, w: 0.25, h: 0.5 })], 'body');
  const faces = normalizeAnchors([nativeAnchor({ x: 0.6, y: 0.25, w: 0.1, h: 0.1 }, 'face')], 'face');
  const result = mergeRegions(bodies, faces);
  assert.equal(result.length, 2);
  assert.equal(result[1].kind, 'face');
  assert.deepEqual(result[1].rect, faces[0].rect);
});

test('body startup failure or a missing method can fall back to a face-only result', async () => {
  for (const failure of [{ startError: 'body' }, { missing: 'body' }, { throwDetect: 'body' }]) {
    const runtime = createRuntime();
    const fake = installVision(runtime, { ...failure, face: [nativeAnchor({ x: 0.2, y: 0.2, w: 0.1, h: 0.1 }, 'face')] });
    const result = await runtime.load('utils/vision.js').createSubjectDetection({ src: '/photo.jpg' }).promise;
    assert.equal(result.status, 'detected');
    assert.equal(result.partial, true);
    assert.equal(result.regions[0].kind, 'face');
    assert.ok(fake.sessions.every(s => s.destroyed === 1));
  }
});

test('a timed-out body session is destroyed before face fallback starts', async () => {
  const clock = createClock();
  const runtime = createRuntime({ timers: clock });
  const fake = installVision(runtime, { hold: 'body', face: [nativeAnchor({ x: 0.2, y: 0.2, w: 0.1, h: 0.1 }, 'face')] });
  const task = runtime.load('utils/vision.js').createSubjectDetection({ src: '/photo.jpg' });
  await flushVision(clock);
  assert.equal(fake.sessions.length, 1);
  clock.advance(5000);
  await flushVision(clock);
  assert.equal((await task.promise).regions[0].kind, 'face');
  assert.equal(fake.sessions[0].destroyed, 1);
  assert.equal(clock.pending(), 0);
});

test('silent native detection and a hanging image decode both have bounded completion', async () => {
  for (const options of [{ hold: 'both' }, { holdImage: true }]) {
    const clock = createClock();
    const runtime = createRuntime({ timers: clock });
    const fake = installVision(runtime, options);
    const task = runtime.load('utils/vision.js').createSubjectDetection({ src: '/photo.jpg' });
    await flushVision(clock);
    clock.advance(5000);
    await flushVision(clock);
    clock.advance(9000);
    await flushVision(clock);
    assert.equal((await task.promise).status, 'timeout');
    assert.ok(fake.sessions.every(s => s.destroyed === 1));
    assert.equal(clock.pending(), 0);
  }
});

test('cancelling during native startup ignores queued startup and anchor callbacks', async () => {
  const clock = createClock();
  const runtime = createRuntime({ timers: clock });
  const fake = installVision(runtime, { holdStart: 'body' });
  const task = runtime.load('utils/vision.js').createSubjectDetection({ src: '/photo.jpg' });
  await flushVision(clock);
  const session = fake.sessions[0];
  task.cancel(); task.cancel();
  session.startCallback(null);
  session.callback([nativeAnchor({ x: 0.1, y: 0.2, w: 0.2, h: 0.5 })]);
  assert.equal((await task.promise).status, 'cancelled');
  await flushVision(clock);
  assert.equal(session.params, null);
  assert.equal(session.destroyed, 1);
  assert.equal(clock.pending(), 0);
});

test('image decode failures resolve gracefully and release all detector timers', async () => {
  const clock = createClock();
  const runtime = createRuntime({ timers: clock });
  const fake = installVision(runtime, { imageError: true });
  const task = runtime.load('utils/vision.js').createSubjectDetection({ src: '/photo.jpg' });
  await flushVision(clock);
  const result = await task.promise;
  assert.equal(result.status, 'error');
  assert.equal(fake.sessions.length, 0);
  assert.equal(clock.pending(), 0);
});

test('a single detected body feeds its actual size into rescue instead of the template size', async () => {
  const runtime = createRuntime();
  const body = { x: 0.3, y: 0.3, w: 0.15, h: 0.3 };
  installVision(runtime, { body: [nativeAnchor(body)] });
  const camera = visionCamera(runtime);
  camera.setupRescue(camera.data.photoPath);
  await camera.visionPromise;
  assert.equal(camera.rescueAnchorSources.person, 'detected');
  assert.ok(Math.abs(camera.rescueSubjectRects.person.w - body.w) < 1e-12);
  assert.ok(Math.abs(camera.rescueSubjectRects.person.h - body.h) < 1e-12);
  assert.notDeepEqual(camera.rescueSubjectRects.person, camera.rescueGuideRects.person);
  assert.ok(camera.data.rescueOptions.length);
});

test('multi-person rescue waits for explicit selection and protects every recognized person', async () => {
  const runtime = createRuntime();
  const rects = [{ x: 0.1, y: 0.3, w: 0.14, h: 0.35 }, { x: 0.6, y: 0.3, w: 0.14, h: 0.35 }];
  installVision(runtime, { body: rects.map(r => nativeAnchor(r)) });
  const camera = visionCamera(runtime);
  camera.setupRescue(camera.data.photoPath);
  await camera.visionPromise;
  assert.equal(camera.rescueAnchors.person, null);
  assert.equal(camera.data.rescueOptions.length, 0);
  camera.chooseDetectedSubject({ currentTarget: { dataset: { id: 'body-0' } } });
  assert.ok(camera.data.rescueOptions.length);
  for (const option of camera.rescueState.options) for (const r of rects) {
    assert.ok(option.rect.x <= r.x + 0.0001);
    assert.ok(option.rect.y <= r.y + 0.0001);
    assert.ok(option.rect.x + option.rect.w >= r.x + r.w - 0.0001);
    assert.ok(option.rect.y + option.rect.h >= r.y + r.h - 0.0001);
  }
  camera.useAllDetectedPeople();
  assert.equal(camera.rescueSelectedIds.person, 'all');
});

test('face-only detection prompts for a manual body box and generates no automatic body crops', async () => {
  const runtime = createRuntime();
  installVision(runtime, { face: [nativeAnchor({ x: 0.2, y: 0.2, w: 0.1, h: 0.1 }, 'face')] });
  const camera = visionCamera(runtime);
  camera.setupRescue(camera.data.photoPath);
  await camera.visionPromise;
  assert.equal(camera.data.rescueOptions.length, 0);
  assert.equal(camera.rescueSubjectRects.person, null);
  assert.match(camera.data.visionStatusText, /不能代表完整身体/);
  camera.chooseDetectedSubject({ currentTarget: { dataset: { id: 'face-0' } } });
  assert.equal(camera.data.rescueBoxMode, true);
  assert.equal(camera.rescueSubjectRects.person, null);
});

test('hand and scenery templates do not replace their roles with body detection', async () => {
  const runtime = createRuntime();
  const fake = installVision(runtime);
  const templates = runtime.load('data/templates.js').templates;
  for (const template of [templates.find(t => t.overlay.personRole === 'hand'),
    runtime.load('utils/composer.js').buildSuggestions('scenery', 'nature')[0]]) {
    assert.ok(template);
    const camera = visionCamera(runtime);
    camera.data.template = template;
    if (template.personVisible === false) camera.shotRects.person = null;
    camera.setupRescue(camera.data.photoPath);
    await flushVision();
    assert.match(camera.data.visionStatusText, /手动框选/);
  }
  assert.equal(fake.sessions.length, 0);
});

test('manual two-corner boxes preserve exact bounds and do not discard a valid selection when no safe crop exists', () => {
  const runtime = createRuntime();
  const camera = visionCamera(runtime);
  camera.setupRescue(camera.data.photoPath);
  camera.startRescueBox();
  const tap = (x, y) => camera.confirmRescueAnchor(x, y, { width: 400, height: 400 }, 0, 0, 400, 400);
  tap(0.01, 0.01);
  assert.equal(camera.rescueAnchors.person, null);
  tap(0.99, 0.99);
  assert.equal(camera.rescueAnchorSources.person, 'manual');
  assert.deepEqual(camera.rescueSubjectRects.person, { x: 0.01, y: 0.01, w: 0.98, h: 0.98 });
  assert.deepEqual(camera.rescueAnchors.person, { x: 0.5, y: 0.5 });
  assert.equal(camera.rescueState, null);
  assert.equal(camera.data.rescueOptions.length, 0);
  assert.equal(camera.data.rescuePickMode, false);
  assert.equal(camera.data.rescuePromptText, camera.data.labels.rescueNoCrop);
});

test('a manual selection cancels pending recognition and late callbacks cannot move it', async () => {
  const runtime = createRuntime();
  const fake = installVision(runtime, { hold: 'body' });
  const camera = visionCamera(runtime);
  camera.setupRescue(camera.data.photoPath);
  const promise = camera.visionPromise;
  await flushVision();
  const oldCallback = fake.sessions[0].callback;
  camera.startRescueBox();
  camera.confirmRescueAnchor(0.2, 0.2, {}, 0, 0, 0, 0);
  camera.confirmRescueAnchor(0.45, 0.65, {}, 0, 0, 0, 0);
  const before = { ...camera.rescueSubjectRects.person };
  oldCallback([nativeAnchor({ x: 0.6, y: 0.1, w: 0.3, h: 0.7 })]);
  await promise;
  await flushVision();
  assert.deepEqual(camera.rescueSubjectRects.person, before);
  assert.equal(camera.rescueAnchorSources.person, 'manual');
  assert.equal(camera.data.visionLoading, false);
  assert.equal(fake.sessions[0].destroyed, 1);
});

test('redetecting preserves a completed manual box while adding protection for other people', async () => {
  const runtime = createRuntime();
  const camera = visionCamera(runtime);
  camera.setupRescue(camera.data.photoPath);
  camera.startRescueBox();
  camera.confirmRescueAnchor(0.15, 0.25, {}, 0, 0, 0, 0);
  camera.confirmRescueAnchor(0.35, 0.65, {}, 0, 0, 0, 0);
  const before = { ...camera.rescueSubjectRects.person };
  installVision(runtime, { body: [nativeAnchor({ x: 0.6, y: 0.3, w: 0.14, h: 0.35 })] });
  await camera.startRescueDetection();
  assert.deepEqual(camera.rescueSubjectRects.person, before);
  assert.equal(camera.rescueAnchorSources.person, 'manual');
  assert.equal(camera.visionRegions.length, 1);
});

test('retake, hiding, editor navigation and unload cancel recognition without later page writes', async () => {
  for (const action of ['retake', 'onHide', 'openEditor', 'onUnload']) {
    const runtime = createRuntime();
    const fake = installVision(runtime, { hold: 'body' });
    const camera = visionCamera(runtime);
    camera.setupRescue(camera.data.photoPath);
    const promise = camera.visionPromise;
    await flushVision();
    const callback = fake.sessions[0].callback;
    camera[action]();
    camera.setData = () => { throw new Error('late vision changed the page'); };
    callback([nativeAnchor({ x: 0.2, y: 0.2, w: 0.2, h: 0.5 })]);
    await promise;
    await flushVision();
    assert.equal(fake.sessions[0].destroyed, 1);
  }
});

test('switching the source image invalidates old recognition and uses only the new image coordinates', async () => {
  const runtime = createRuntime();
  const fake = installVision(runtime, { hold: 'body' });
  const camera = visionCamera(runtime);
  camera.setupRescue(camera.data.photoPath);
  const oldPromise = camera.visionPromise;
  await flushVision();
  const oldCallback = fake.sessions[0].callback;
  camera.data.photoPath = '/temp/new.jpg';
  camera.setupRescue(camera.data.photoPath);
  const newPromise = camera.visionPromise;
  await flushVision();
  oldCallback([nativeAnchor({ x: 0.1, y: 0.2, w: 0.2, h: 0.4 })]);
  await oldPromise;
  assert.equal(camera.rescueAnchors.person, null);
  const current = fake.sessions.findLast(s => s.kind === 'body');
  current.callback([nativeAnchor({ x: 0.6, y: 0.3, w: 0.2, h: 0.3 })]);
  await newPromise;
  assert.ok(camera.rescueSubjectRects.person.x > 0.5);
});

test('detected overlays map through aspectFit letterboxing without shifting the subject', async () => {
  const runtime = createRuntime();
  const camera = visionCamera(runtime);
  camera.setupRescue(camera.data.photoPath);
  camera.visionRegions = [{ id: 'body-0', kind: 'body', rect: { x: 0.2, y: 0.25, w: 0.2, h: 0.5 } }];
  camera.refreshRescueMarkers();
  await flushVision();
  assert.equal(camera.data.visionBoxes[0].style, 'left:27.50%;top:25.00%;width:15.00%;height:50.00%');
});

test('two-person A/B selection never assigns the same detected body to both roles', async () => {
  const runtime = createRuntime();
  installVision(runtime, { body: [nativeAnchor({ x: 0.2, y: 0.3, w: 0.15, h: 0.3 })] });
  const camera = visionCamera(runtime);
  camera.data.template = runtime.load('data/templates.js').templates.find(t => t.overlay.objectRole === 'person');
  camera.setupRescue(camera.data.photoPath);
  await camera.visionPromise;
  assert.equal(camera.rescueAnchors.person, null);
  camera.chooseDetectedSubject({ currentTarget: { dataset: { id: 'body-0' } } });
  camera.enterRescuePick('object');
  camera.chooseDetectedSubject({ currentTarget: { dataset: { id: 'body-0' } } });
  assert.equal(camera.rescueAnchors.object, null);
  assert.match(runtime.notices.at(-1), /另一个角色/);
});

test('every crop protects all supplied human bounds and labels thirds only when the target is achieved', () => {
  const { buildRescueCrops } = createRuntime().load('utils/rescue.js');
  for (let x = 0.05; x < 0.9; x += 0.05) {
    const personRect = { x, y: 0.25, w: 0.08, h: 0.3 };
    const protectedRect = { x: 0.5, y: 0.2, w: 0.1, h: 0.4 };
    const subject = { x: x + 0.04, y: 0.4 };
    for (const choice of buildRescueCrops({ subject, personRect, hasPerson: true, protectedRects: [protectedRect] })) {
      for (const r of [personRect, protectedRect]) {
        assert.ok(choice.rect.x <= r.x + 0.0001);
        assert.ok(choice.rect.y <= r.y + 0.0001);
        assert.ok(choice.rect.x + choice.rect.w >= r.x + r.w - 0.0001);
        assert.ok(choice.rect.y + choice.rect.h >= r.y + r.h - 0.0001);
      }
      if (/三分线/.test(choice.label)) {
        const target = choice.target === 'left' ? 1 / 3 : 2 / 3;
        assert.ok(Math.abs(choice.actualX - target) < 0.046);
      }
    }
  }
  const choices = buildRescueCrops({ subject: { x: 0.85, y: 0.5 }, personRect: { x: 0.81, y: 0.3, w: 0.08, h: 0.4 } });
  assert.ok(choices.length);
  assert.doesNotMatch(choices[0].label, /三分线/);
});

test('manual correction replaces the selected detection protection but keeps other people protected', async () => {
  const runtime = createRuntime();
  const other = { x: 0.6, y: 0.3, w: 0.12, h: 0.35 };
  installVision(runtime, { body: [nativeAnchor({ x: 0, y: 0, w: 0.45, h: 0.99 }), nativeAnchor(other)] });
  const camera = visionCamera(runtime);
  camera.setupRescue(camera.data.photoPath);
  await camera.visionPromise;
  camera.chooseDetectedSubject({ currentTarget: { dataset: { id: 'body-0' } } });
  assert.equal(camera.data.rescueOptions.length, 0);
  camera.startRescueBox();
  camera.confirmRescueAnchor(0.15, 0.3, {}, 0, 0, 0, 0);
  camera.confirmRescueAnchor(0.3, 0.65, {}, 0, 0, 0, 0);
  const protectedRects = camera.getRescueProtectedRects();
  assert.deepEqual(protectedRects[0], camera.rescueSubjectRects.person);
  for (const key of ['x', 'y', 'w', 'h']) assert.ok(Math.abs(protectedRects[1][key] - other[key]) < 1e-12);
  assert.ok(camera.data.rescueOptions.length, 'the incorrect large native box no longer prevents a useful crop');
  assert.equal(camera.buildRescueRoleOptions()[0].state, '手动范围');
});

test('clearing inaccurate detections removes stale protection and waits for a manual range', async () => {
  const runtime = createRuntime();
  installVision(runtime, { body: [nativeAnchor({ x: 0.2, y: 0.3, w: 0.15, h: 0.3 })] });
  const camera = visionCamera(runtime);
  camera.setupRescue(camera.data.photoPath);
  await camera.visionPromise;
  assert.ok(camera.rescueAnchors.person);
  camera.clearDetectedSubjects();
  assert.deepEqual(camera.getRescueProtectedRects(), []);
  assert.equal(camera.rescueAnchors.person, null);
  assert.equal(camera.data.visionCandidates.length, 0);
  assert.equal(camera.data.rescueOptions.length, 0);
  assert.equal(camera.data.rescueBoxMode, true);
});

test('black letterbox taps do not become manual range corners and stale image measurements are ignored', async () => {
  const runtime = createRuntime();
  const camera = visionCamera(runtime);
  camera.setupRescue(camera.data.photoPath);
  camera.startRescueBox();
  const event = { touches: [{ clientX: 15, clientY: 50 }], changedTouches: [{ clientX: 15, clientY: 50 }] };
  camera.rescuePickTouchStart(event);
  camera.pickRescueSubject(event);
  await flushVision();
  assert.equal(camera.rescueBoxStart, null);
  assert.match(runtime.notices.at(-1), /照片上/);
  const pending = deferred();
  camera.measureResultImage = () => pending.promise;
  const inside = { touches: [{ clientX: 150, clientY: 150 }], changedTouches: [{ clientX: 150, clientY: 150 }] };
  camera.rescuePickTouchStart(inside);
  camera.pickRescueSubject(inside);
  camera.retake();
  pending.resolve({ left: 10, top: 20, width: 400, height: 400 });
  await flushVision();
  assert.equal(camera.rescueBoxStart, null);
  assert.equal(camera.data.photoPath, '');
});

test('a photo completed while hidden defers native recognition until the result page is visible', async () => {
  const runtime = createRuntime();
  const fake = installVision(runtime, { body: [nativeAnchor({ x: 0.2, y: 0.3, w: 0.15, h: 0.3 })] });
  const camera = visionCamera(runtime);
  camera.onHide();
  camera.setupRescue(camera.data.photoPath);
  await flushVision();
  assert.equal(fake.sessions.length, 0);
  assert.equal(camera.visionDeferred, true);
  camera.onShow();
  await camera.visionPromise;
  assert.equal(camera.visionDeferred, false);
  assert.equal(fake.sessions.length, 2);
  assert.equal(camera.rescueAnchorSources.person, 'detected');
});

test('saving cancels pending recognition and preserves the selected image without storing detection data', async () => {
  const runtime = createRuntime();
  const fake = installVision(runtime, { hold: 'body' });
  const camera = visionCamera(runtime);
  camera.setupRescue(camera.data.photoPath);
  const recognition = camera.visionPromise;
  await flushVision();
  const staleCallback = fake.sessions[0].callback;
  await camera.savePhoto();
  assert.equal(camera.data.saved, true);
  assert.equal(camera.data.visionLoading, false);
  camera.setData = () => { throw new Error('late recognition changed the saved result'); };
  staleCallback([nativeAnchor({ x: 0.2, y: 0.3, w: 0.15, h: 0.3 })]);
  await recognition;
  await flushVision();
  assert.equal(fake.sessions[0].destroyed, 1);
  const records = JSON.stringify([...runtime.store.values()]);
  assert.doesNotMatch(records, /visionRegions|visionBoxes|confidence|detectId|keypoints/);
  assert.equal(runtime.album.length, 1);
});

test('two distinct faces inside a broad body box cannot collapse into a single-person result', () => {
  const { normalizeAnchors, mergeRegions } = createRuntime().load('utils/vision.js');
  const bodies = normalizeAnchors([nativeAnchor({ x: 0.2, y: 0.2, w: 0.4, h: 0.6 })], 'body');
  const faces = normalizeAnchors([
    nativeAnchor({ x: 0.22, y: 0.25, w: 0.08, h: 0.1 }, 'face'),
    nativeAnchor({ x: 0.5, y: 0.25, w: 0.08, h: 0.1 }, 'face')
  ], 'face');
  const result = mergeRegions(bodies, faces);
  assert.equal(result.length, 2);
  assert.equal(result.filter(r => r.kind === 'face').length, 1);
});

test('desktop and devtools API placeholders never start native recognition or leave loading enabled', async () => {
  for (const platform of ['devtools', 'windows', 'mac', 'ohos_pc']) {
    const clock = createClock();
    const runtime = createRuntime({ timers: clock });
    const fake = installVision(runtime, { platform, version: '3.17.4', supported: true });
    const vision = runtime.load('utils/vision.js');
    for (let i = 0; i < 3; i++) {
      const result = await vision.createSubjectDetection({ src: '/photo.jpg' }).promise;
      assert.equal(result.status, 'unsupported');
      assert.equal(result.reason, platform === 'devtools' ? 'devtools' : 'desktop');
    }
    const camera = visionCamera(runtime);
    camera.setupRescue(camera.data.photoPath);
    camera.startRescueDetection();
    assert.equal(camera.data.visionLoading, false);
    assert.equal(camera.data.visionAvailable, false);
    assert.match(camera.data.visionStatusText, /手机微信/);
    camera.startRescueBox();
    assert.equal(camera.data.rescueBoxMode, true);
    assert.equal(fake.createCalls.length, 0);
    assert.equal(fake.canvases.length, 0);
    assert.equal(clock.pending(), 0);
  }
});

test('legacy platform information still blocks the simulator when getDeviceInfo is missing or throws', async () => {
  for (const throws of [false, true]) {
    const runtime = createRuntime();
    const fake = installVision(runtime);
    if (throws) runtime.wx.getDeviceInfo = () => { throw new Error('device info unavailable'); };
    else delete runtime.wx.getDeviceInfo;
    runtime.wx.getSystemInfoSync = () => ({ platform: 'devtools', SDKVersion: '3.17.4' });
    const result = await runtime.load('utils/vision.js').createSubjectDetection({ src: '/photo.jpg' }).promise;
    assert.equal(result.reason, 'devtools');
    assert.equal(fake.createCalls.length, 0);
  }
});

test('an explicit v1 capability rejection is respected before image decode and native startup', async () => {
  const runtime = createRuntime();
  const fake = installVision(runtime, { supported: false });
  const result = await runtime.load('utils/vision.js').createSubjectDetection({ src: '/photo.jpg' }).promise;
  assert.equal(result.reason, 'device');
  assert.deepEqual(fake.supportChecks, ['v1']);
  assert.equal(fake.createCalls.length, 0);
  assert.equal(fake.canvases.length, 0);
});

test('capability probe errors fail safely rather than leaving a page waiting or starting native sessions', async () => {
  const runtime = createRuntime();
  const fake = installVision(runtime, { throwSupport: true });
  const camera = visionCamera(runtime);
  camera.setupRescue(camera.data.photoPath);
  assert.equal(camera.data.visionLoading, false);
  assert.match(camera.data.visionStatusText, /无法确认/);
  assert.equal(fake.createCalls.length, 0);
});

test('mobile v1 support and an unavailable legacy probe preserve static body and face recognition', async () => {
  for (const platform of ['android', 'ios', 'ohos', '']) {
    for (const missingProbe of [false, true]) {
      const runtime = createRuntime();
      const fake = installVision(runtime, { platform });
      if (missingProbe) delete runtime.wx.isVKSupport;
      const result = await runtime.load('utils/vision.js').createSubjectDetection({ src: '/photo.jpg' }).promise;
      assert.equal(result.status, 'empty');
      assert.deepEqual(fake.createCalls, ['body', 'face']);
      assert.ok(fake.supportChecks.every(version => version === 'v1'));
    }
  }
});

test('native v1 startup rejection is cached without trying the same unsupported engine for face or another photo', async () => {
  for (const failure of [2000002, 2000003, 2000004,
    { errMsg: 'VKSession.start:fail The current device does not support version "v1"' }]) {
    const runtime = createRuntime();
    const fake = installVision(runtime, { startError: 'body', startFailure: failure });
    const vision = runtime.load('utils/vision.js');
    const result = await vision.createSubjectDetection({ src: '/photo.jpg' }).promise;
    assert.equal(result.status, 'unsupported');
    assert.equal(result.reason, 'device');
    assert.deepEqual(fake.createCalls, ['body']);
    assert.equal(fake.sessions[0].destroyed, 1);
    const next = await vision.createSubjectDetection({ src: '/next.jpg' }).promise;
    assert.equal(next.reason, 'device');
    assert.equal(fake.createCalls.length, 1);
    assert.equal(fake.canvases.length, 1);
  }
});

test('native creation throwing the reported unsupported-version error safely hides retry on the page', async () => {
  const runtime = createRuntime();
  const fake = installVision(runtime, { throwCreate: 'body',
    createFailure: new Error('createVKSession:fail The current device does not support version "v1"') });
  const camera = visionCamera(runtime);
  camera.setupRescue(camera.data.photoPath);
  await camera.visionPromise;
  assert.equal(camera.data.visionAvailable, false);
  assert.equal(camera.data.visionLoading, false);
  assert.match(camera.data.visionStatusText, /设备不支持/);
  camera.startRescueDetection();
  assert.deepEqual(fake.createCalls, ['body']);
});

test('temporary native errors do not permanently disable engine support or prevent retry', async () => {
  const runtime = createRuntime();
  const fake = installVision(runtime, { startError: 'body', startFailure: 2000000 });
  const vision = runtime.load('utils/vision.js');
  await vision.createSubjectDetection({ src: '/photo.jpg' }).promise;
  assert.equal(vision.getVisionSupport().body, true);
  await vision.createSubjectDetection({ src: '/photo.jpg' }).promise;
  assert.deepEqual(fake.createCalls, ['body', 'face', 'body', 'face']);
});

test('native cleanup exceptions cannot prevent detection errors, timeout or cancellation from settling', async () => {
  for (const mode of ['success', 'timeout', 'cancel']) {
    const clock = createClock();
    const runtime = createRuntime({ timers: clock });
    const fake = installVision(runtime, { cleanupError: true, imageCleanupError: true,
      hold: mode === 'success' ? undefined : 'both' });
    const task = runtime.load('utils/vision.js').createSubjectDetection({ src: '/photo.jpg' });
    await flushVision(clock);
    if (mode === 'timeout') { clock.advance(5000); await flushVision(clock); clock.advance(9000); await flushVision(clock); }
    if (mode === 'cancel') task.cancel();
    assert.equal((await task.promise).status, { success: 'error', timeout: 'timeout', cancel: 'cancelled' }[mode]);
    await flushVision(clock);
    assert.ok(fake.sessions.every(s => s.destroyed === 1));
    assert.equal(clock.pending(), 0);
  }
});

test('the page watchdog exits loading even if the detector promise never resolves and native cancel throws', async () => {
  const clock = createClock();
  const runtime = createRuntime({ timers: clock });
  installVision(runtime);
  const vision = runtime.load('utils/vision.js');
  let cancelled = 0;
  vision.createSubjectDetection = () => ({ promise: new Promise(() => {}), cancel() { cancelled++; throw new Error('native cleanup failed'); } });
  const camera = visionCamera(runtime);
  camera.setupRescue(camera.data.photoPath);
  const completion = camera.visionPromise;
  assert.equal(camera.data.visionLoading, true);
  clock.advance(14000);
  assert.equal(camera.data.visionElapsed, 14);
  assert.equal(camera.data.visionLoading, true);
  clock.advance(1000);
  await completion;
  assert.equal(camera.data.visionLoading, false);
  assert.equal(cancelled, 1);
  assert.match(camera.data.visionStatusText, /超过 15 秒/);
  assert.equal(clock.pending(), 0);
  camera.startRescueBox();
  assert.equal(camera.data.rescueBoxMode, true);
});

test('manual actions, explicit cancel, edit and save remain usable when detection cancel fails', async () => {
  for (const action of ['cancelRescueRecognition', 'startRescueBox', 'retake', 'openEditor', 'savePhoto']) {
    const clock = createClock();
    const runtime = createRuntime({ timers: clock });
    installVision(runtime);
    runtime.load('utils/vision.js').createSubjectDetection = () => ({ promise: new Promise(() => {}), cancel() { throw new Error('native cancel failure'); } });
    const camera = visionCamera(runtime);
    camera.setupRescue(camera.data.photoPath);
    const recognition = camera.visionPromise;
    await camera[action]();
    await recognition;
    assert.equal(camera.data.visionLoading, false, action);
    assert.equal(clock.pending(), 0, action);
    if (action === 'startRescueBox') assert.equal(camera.data.rescueBoxMode, true);
    if (action === 'retake') assert.equal(camera.data.photoPath, '');
    if (action === 'openEditor') assert.ok(runtime.state.navigated);
    if (action === 'savePhoto') assert.equal(camera.data.saved, true);
  }
});

test('synchronous detector startup failure and rejected promises both clear loading and page timers', async () => {
  for (const rejected of [false, true]) {
    const clock = createClock();
    const runtime = createRuntime({ timers: clock });
    installVision(runtime);
    runtime.load('utils/vision.js').createSubjectDetection = () => {
      if (!rejected) throw new Error('native init failed');
      return { promise: Promise.reject(new Error('native task rejected')), cancel() {} };
    };
    const camera = visionCamera(runtime);
    camera.setupRescue(camera.data.photoPath);
    await camera.visionPromise;
    assert.equal(camera.data.visionLoading, false);
    assert.match(camera.data.visionStatusText, /未完成|异常/);
    assert.equal(clock.pending(), 0);
  }
});

test('stage updates are visible and late callbacks after cancel cannot restore loading or change user state', async () => {
  const clock = createClock();
  const runtime = createRuntime({ timers: clock });
  installVision(runtime);
  const pending = deferred();
  let progress;
  runtime.load('utils/vision.js').createSubjectDetection = options => {
    progress = options.onProgress;
    return { promise: pending.promise, cancel() {} };
  };
  const camera = visionCamera(runtime);
  camera.setupRescue(camera.data.photoPath);
  progress('body-detect');
  assert.match(camera.data.visionStatusText, /人体范围/);
  clock.advance(1000);
  assert.equal(camera.data.visionElapsed, 1);
  progress('face-detect');
  assert.match(camera.data.visionStatusText, /人脸范围/);
  camera.cancelRescueRecognition();
  await camera.visionPromise;
  const before = JSON.stringify(camera.data);
  progress('body-detect');
  pending.resolve({ status: 'detected', regions: [{ id: 'old', kind: 'body', rect: { x: 0.2, y: 0.3, w: 0.2, h: 0.4 } }] });
  await flushVision();
  assert.equal(JSON.stringify(camera.data), before);
  assert.equal(clock.pending(), 0);
});

test('recognition UI exposes cancel and elapsed time without disabling other actions for visionLoading', () => {
  const markup = fs.readFileSync(path.join(root, 'pages/camera/camera.wxml'), 'utf8');
  assert.match(markup, /bindtap="cancelRescueRecognition">取消识别/);
  assert.match(markup, /已等待 \{\{visionElapsed\}\} 秒/);
  assert.doesNotMatch(markup, /disabled="[^"]*visionLoading/);
});

test('native startup, inference and destruction never reenter an anchor or startup callback', async () => {
  for (const syncResults of [false, true]) {
    const runtime = createRuntime();
    const fake = installVision(runtime, { syncResults, duplicateStart: true,
      body: [nativeAnchor({ x: 0.3, y: 0.2, w: 0.2, h: 0.5 })] });
    const task = runtime.load('utils/vision.js').createSubjectDetection({ src: '/temp/photo.jpg' });
    assert.equal(fake.createCalls.length, 0, 'creating a cancellable handle must not enter native code');
    assert.equal(fake.canvases.length, 0, 'canvas preparation also waits for a later event');
    const result = await task.promise;
    await task.closed;
    assert.equal(result.status, 'detected');
    assert.deepEqual(fake.reentrantCalls, []);
    assert.deepEqual(fake.createCalls, ['body', 'face']);
    assert.ok(fake.sessions.every(s => s.detectCalls === 1 && s.destroyed === 1));
  }
});

test('each native model receives its own tightly packed RGBA buffer, including when ImageData has an offset', async () => {
  const runtime = createRuntime();
  const fake = installVision(runtime, { offsetPixels: true });
  const task = runtime.load('utils/vision.js').createSubjectDetection({ src: '/temp/photo.jpg', size: { width: 80, height: 100 } });
  await task.promise;
  await task.closed;
  const body = fake.sessions[0].params;
  const face = fake.sessions[1].params;
  assert.equal(body.frameBuffer.byteLength, 80 * 100 * 4);
  assert.notEqual(body.frameBuffer, face.frameBuffer);
  assert.ok(new Uint8Array(body.frameBuffer).every(v => v === 17));
  assert.equal(body.scoreThreshold, 0.6);
  assert.equal(body.sourceType, 1);
});

test('the first anchor event is accepted on devices emitting addAnchors instead of updateAnchors', async () => {
  const runtime = createRuntime();
  const fake = installVision(runtime, { addOnly: true, body: [nativeAnchor({ x: 0.3, y: 0.2, w: 0.2, h: 0.5 })] });
  const task = runtime.load('utils/vision.js').createSubjectDetection({ src: '/temp/photo.jpg' });
  const result = await task.promise;
  await task.closed;
  assert.equal(result.status, 'detected');
  assert.equal(result.regions.length, 1);
  assert.deepEqual(fake.reentrantCalls, []);
});

test('rapid restarts cancel the old handle and wait for its native resources to be destroyed before creating another session', async () => {
  const clock = createClock();
  const runtime = createRuntime({ timers: clock });
  const fake = installVision(runtime, { hold: 'body' });
  const vision = runtime.load('utils/vision.js');
  const first = vision.createSubjectDetection({ src: '/temp/first.jpg' });
  await flushVision(clock);
  assert.equal(fake.sessions.length, 1);
  const second = vision.createSubjectDetection({ src: '/temp/second.jpg' });
  assert.equal((await first.promise).status, 'cancelled');
  assert.equal(fake.sessions.length, 1);
  assert.equal(fake.sessions[0].destroyed, 0, 'cancel itself does not synchronously enter native destruction');
  await flushVision(clock);
  assert.equal(fake.sessions[0].destroyed, 1);
  assert.equal(fake.sessions.length, 2);
  fake.sessions[1].callback([nativeAnchor({ x: 0.5, y: 0.2, w: 0.2, h: 0.5 })]);
  await flushVision(clock);
  assert.equal((await second.promise).status, 'detected');
  await second.closed;
  assert.deepEqual(fake.reentrantCalls, []);
  assert.equal(clock.pending(), 0);
});

test('cancellation at any staged boundary stops pending native calls and leaves no timers after cleanup', async () => {
  for (const target of ['prepare', 'resize', 'canvas', 'decode', 'draw', 'pixels',
    'body-create', 'body-start', 'body-detect', 'body-release', 'face-create']) {
    const clock = createClock();
    const runtime = createRuntime({ timers: clock });
    const fake = installVision(runtime);
    let task;
    task = runtime.load('utils/vision.js').createSubjectDetection({ src: '/temp/photo.jpg', onProgress(stage) {
      if (stage === target) task.cancel();
    } });
    await flushVision(clock);
    assert.equal((await task.promise).status, 'cancelled', target);
    await task.closed;
    assert.ok(fake.sessions.every(s => s.destroyed === 1), target);
    assert.equal(clock.pending(), 0, target);
    assert.deepEqual(fake.reentrantCalls, [], target);
  }
});

test('late image compression after cancellation cleans only the generated small image and not the user photo', async () => {
  const clock = createClock();
  const runtime = createRuntime({ timers: clock });
  const fake = installVision(runtime);
  let compression;
  runtime.wx.compressImage = options => { compression = options; };
  const task = runtime.load('utils/vision.js').createSubjectDetection({ src: '/temp/photo.jpg', size: { width: 2000, height: 3000 } });
  await flushVision(clock);
  assert.equal(compression.compressedHeight, 640);
  assert.equal(compression.compressedWidth, 427);
  task.cancel();
  compression.success({ tempFilePath: '/temp/recognition-small.jpg' });
  await flushVision(clock);
  await task.closed;
  assert.equal((await task.promise).status, 'cancelled');
  assert.ok(runtime.removed.includes('/temp/recognition-small.jpg'));
  assert.ok(!runtime.removed.includes('/temp/photo.jpg'));
  assert.equal(fake.canvases.length, 0);
  assert.equal(clock.pending(), 0);
});

test('small image preparation failure falls back locally and successful small images are reclaimed', async () => {
  for (const fail of [false, true]) {
    const runtime = createRuntime();
    const fake = installVision(runtime);
    runtime.wx.compressImage = options => fail ? options.fail(new Error('PNG unsupported'))
      : options.success({ tempFilePath: '/temp/recognition-small.jpg' });
    const task = runtime.load('utils/vision.js').createSubjectDetection({ src: '/temp/photo.png', size: { width: 1800, height: 2400 } });
    assert.equal((await task.promise).status, 'empty');
    await task.closed;
    assert.equal(fake.canvases[0].source, fail ? '/temp/photo.png' : '/temp/recognition-small.jpg');
    assert.equal(runtime.removed.includes('/temp/recognition-small.jpg'), !fail);
    assert.ok(!runtime.removed.includes('/temp/photo.png'));
  }
});

test('invalid pixel reads fail at the pixel stage before invoking a native recognition model', async () => {
  const runtime = createRuntime();
  const fake = installVision(runtime, { invalidPixels: true });
  const task = runtime.load('utils/vision.js').createSubjectDetection({ src: '/temp/photo.jpg' });
  const result = await task.promise;
  await task.closed;
  assert.equal(result.status, 'error');
  assert.equal(result.stage, 'pixels');
  assert.equal(fake.sessions.length, 0);
});

test('native synchronous startup exceptions are reported instead of being mistaken for an empty successful detection', async () => {
  const runtime = createRuntime();
  const fake = installVision(runtime, { throwStart: 'body' });
  const task = runtime.load('utils/vision.js').createSubjectDetection({ src: '/temp/photo.jpg' });
  const result = await task.promise;
  await task.closed;
  assert.equal(result.status, 'error');
  assert.equal(result.stage, 'body-start');
  assert.ok(fake.sessions.every(s => s.destroyed === 1));
});

test('an unsuccessful native resource release prevents launching another model in the same process', async () => {
  const runtime = createRuntime();
  const fake = installVision(runtime, { cleanupError: true });
  const vision = runtime.load('utils/vision.js');
  const task = vision.createSubjectDetection({ src: '/temp/photo.jpg' });
  const result = await task.promise;
  await task.closed;
  assert.equal(result.status, 'error');
  assert.equal(result.reason, 'cleanup');
  assert.deepEqual(fake.createCalls, ['body']);
  assert.equal(vision.getVisionSupport().reason, 'cleanup');
  await vision.createSubjectDetection({ src: '/temp/other.jpg' }).promise;
  assert.deepEqual(fake.createCalls, ['body']);
});

test('an interrupted previous process pauses automatic recognition while manual retry remains available', async () => {
  const clock = createClock();
  const runtime = createRuntime({ timers: clock });
  const fake = installVision(runtime);
  runtime.store.set('lazy_camera_vision_run', { version: 2, state: 'running', stage: 'body-start' });
  const camera = visionCamera(runtime);
  camera.setupRescue(camera.data.photoPath);
  await flushVision(clock);
  assert.equal(camera.data.visionLoading, false);
  assert.match(camera.data.visionStatusText, /上次识别未正常结束.*启动人体识别/);
  assert.equal(fake.createCalls.length, 0);
  assert.equal(camera.data.visionAvailable, true);
  camera.startRescueBox();
  assert.equal(camera.data.rescueBoxMode, true);
  const recognition = camera.startRescueDetection();
  await flushVision(clock);
  await recognition;
  assert.deepEqual(fake.createCalls, ['body', 'face']);
  assert.equal(runtime.load('utils/vision.js').getVisionRecovery(), null);
});

test('native privacy and permission failures retain the exact stage and code in the UI', async () => {
  for (const code of [112, 104, 2003001]) {
    const runtime = createRuntime();
    installVision(runtime, { startError: 'body', startFailure: code });
    const camera = visionCamera(runtime);
    camera.setupRescue(camera.data.photoPath);
    await camera.visionPromise;
    assert.equal(camera.data.visionLoading, false);
    assert.match(camera.data.visionStatusText, new RegExp(String(code)));
    assert.match(camera.data.visionStatusText, /启动人体识别/);
    assert.match(camera.data.visionStatusText, code === 112 ? /隐私接口声明/ : /相机授权/);
  }
});

test('copyable recognition diagnostics contain stage and versions but no image paths, faces, keypoints or coordinates', async () => {
  const runtime = createRuntime();
  installVision(runtime, { version: '3.17.4' });
  const camera = visionCamera(runtime);
  camera.setupRescue('/temp/private-photo.jpg');
  await camera.visionPromise;
  await flushVision();
  let copied;
  runtime.wx.setClipboardData = options => { copied = options.data; };
  camera.copyVisionDiagnostics();
  assert.match(copied, /本地识图 v2/);
  assert.match(copied, /android/);
  assert.match(copied, /3\.17\.4/);
  assert.doesNotMatch(copied, /private-photo|\.jpg|origin|points|rect|confidence/);
});

test('the total deadline retains confirmed body results if the later face pass never completes', async () => {
  const clock = createClock();
  const runtime = createRuntime({ timers: clock });
  const fake = installVision(runtime, { holdImage: true, hold: 'face',
    body: [nativeAnchor({ x: 0.3, y: 0.2, w: 0.2, h: 0.5 })] });
  const task = runtime.load('utils/vision.js').createSubjectDetection({ src: '/temp/photo.jpg' });
  await flushVision(clock);
  clock.advance(10000);
  fake.canvases[0].image.onload();
  await flushVision(clock);
  assert.equal(fake.sessions.length, 2);
  clock.advance(4000);
  await flushVision(clock);
  const result = await task.promise;
  assert.equal(result.status, 'detected');
  assert.equal(result.regions.length, 1);
  assert.equal(result.partial, true);
  assert.equal(result.stage, 'face-detect');
  await task.closed;
  assert.equal(clock.pending(), 0);
});
