const { SUBJECTS, SCENES, buildSuggestions } = require('../../utils/composer');
const { buildGuidePreview } = require('../../utils/guide');
const { track } = require('../../utils/analytics');

function findById(list, id) {
  return list.find((item) => item.id === id) || null;
}

Page({
  data: {
    subjects: SUBJECTS,
    scenes: SCENES,
    subject: '',
    scene: '',
    subjectLabel: '',
    sceneLabel: '',
    suggestions: [],
    labels: {
      kicker: '30 秒构图助手',
      title: '先回答两个问题',
      note: '不用挑模板。按现场选一下，给你 3 个能直接照着摆的构图。',
      questionWho: '拍谁？',
      questionScene: '想让什么入镜？',
      resultTitle: '给你 3 个构图',
      resultHint: '点一个直接进相机，取景框会按这个构图摆好。',
      pending: '再选一个，马上生成构图建议。',
      start: '用这个构图',
      fallback: '没有合适的？回到模板库',
      personLegend: '人物框',
      objectLegend: '主体框'
    }
  },

  onLoad() {
    wx.setNavigationBarTitle({ title: '现场构图' });
  },

  selectSubject(event) {
    const subject = event.currentTarget.dataset.id;
    if (!subject || subject === this.data.subject) return;
    this.setData({ subject }, () => this.updateSuggestions('subject'));
  },

  selectScene(event) {
    const scene = event.currentTarget.dataset.id;
    if (!scene || scene === this.data.scene) return;
    this.setData({ scene }, () => this.updateSuggestions('scene'));
  },

  updateSuggestions(source) {
    const subject = findById(SUBJECTS, this.data.subject);
    const scene = findById(SCENES, this.data.scene);
    if (!subject || !scene) {
      this.setData({
        suggestions: [],
        subjectLabel: subject ? subject.label : '',
        sceneLabel: scene ? scene.label : ''
      });
      return;
    }
    const suggestions = buildSuggestions(subject.id, scene.id).map((item) => Object.assign({}, item, {
      previewGuide: buildGuidePreview(item)
    }));
    this.setData({
      suggestions,
      subjectLabel: subject.label,
      sceneLabel: scene.label
    }, () => {
      if (suggestions.length) {
        wx.pageScrollTo({ selector: '#compose-results', duration: 250 });
      }
    });
    track('compose_answer', {
      subject: subject.id,
      scene: scene.id,
      source
    });
  },

  startWithSuggestion(event) {
    const index = Number(event.currentTarget.dataset.index);
    const item = this.data.suggestions[index];
    if (!item) return;
    track('compose_pick', {
      templateId: item.id,
      title: item.title,
      category: item.category,
      subject: this.data.subject,
      scene: this.data.scene,
      composeId: item.suggestionId,
      composeIndex: index,
      source: 'compose'
    });
    wx.navigateTo({
      url: `/pages/camera/camera?compose=1&subject=${this.data.subject}&scene=${this.data.scene}&pick=${index}`
    });
  },

  backToHome() {
    wx.navigateBack({
      fail: () => wx.switchTab({ url: '/pages/home/home' })
    });
  }
});
