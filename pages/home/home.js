const { templates } = require('../../data/templates');
const { getRecentIds, getCustoms, removeCustom } = require('../../utils/storage');
const { rectStyle } = require('../../utils/guide');

function withImageState(template, broken) {
  return Object.assign({}, template, { imageBroken: !!broken });
}

function decorateCustom(custom) {
  const personRect = custom.personVisible ? custom.personRect : null;
  return {
    id: custom.id,
    name: custom.name,
    ratio: custom.ratio,
    ratioClass: custom.ratio === '4:3' ? 'wide' : 'tall',
    peopleText: custom.people === '双人' ? '双人' : '单人',
    personVisible: !!personRect,
    personIsBox: custom.personRole === 'hand' || custom.personRole === 'group',
    objectIsPerson: custom.objectRole === 'person',
    objectStyle: rectStyle(custom.objectRect),
    personStyle: personRect ? rectStyle(personRect) : ''
  };
}

const publishedTemplates = templates.filter((template) => template.published !== false);
const recommendedTemplates = publishedTemplates.filter((template) => template.recommended);
const defaultTemplates = (recommendedTemplates.length ? recommendedTemplates : publishedTemplates).slice(0, 3);

Page({
  data: {
    title: '懒人相机',
    subtitle: '不会拍，就照着模板拍。',
    labels: {
      heroNote: '选择一个场景，跟着引导就能开始。',
      featured: '首次体验',
      start: '开始拍摄',
      chooseScene: '选择场景',
      sceneNote: '先试 3 个推荐场景，需要时再展开全部',
      recent: '最近使用',
      albumEntry: '从相册开始',
      albumFail: '打开相册失败',
      missingImage: '示例图补拍中',
      collapse: '收起，只看推荐',
      composeKicker: '现场构图助手',
      composeTitle: '不知道选哪个模板？',
      composeDesc: '回答两个问题，给你 3 个能直接照着摆的构图。',
      composeAction: '开始 →',
      myCompositions: '我的构图',
      myCompositionsNote: '自由构图保存后，随时照着拍',
      deleteCustomTitle: '删除这个构图？',
      deleteCustomContent: '删除后不影响已经拍好的照片。',
      deleteConfirm: '删除',
      deleteCancel: '取消'
    },
    categories: [
      { id: 'all', name: '全部' },
      { id: 'travel', name: '旅行' },
      { id: 'cafe', name: '咖啡馆' },
      { id: 'couple', name: '双人合照' }
    ],
    activeCategory: 'all',
    showAll: false,
    allCount: publishedTemplates.length,
    allToggleLabel: `查看全部 ${publishedTemplates.length} 个`,
    visibleTemplates: defaultTemplates.map((template) => withImageState(template, false)),
    featured: withImageState(publishedTemplates[0], false),
    recentTemplates: [],
    customs: []
  },

  onLoad() {
    this.brokenImages = {};
  },

  onShow() {
    const recentTemplates = getRecentIds()
      .map((id) => templates.find((item) => item.id === id))
      .filter(Boolean)
      .slice(0, 3);
    const customs = getCustoms().map(decorateCustom);
    this.setData({ recentTemplates, customs });
  },

  getVisibleBaseList() {
    if (this.data.activeCategory !== 'all') {
      return publishedTemplates.filter((item) => item.category === this.data.activeCategory);
    }
    return this.data.showAll ? publishedTemplates : defaultTemplates;
  },

  decorateList(list) {
    const broken = this.brokenImages || {};
    return list.map((template) => withImageState(template, broken[template.id]));
  },

  selectCategory(event) {
    const category = event.currentTarget.dataset.category;
    const list = category === 'all'
      ? (this.data.showAll ? publishedTemplates : defaultTemplates)
      : publishedTemplates.filter((item) => item.category === category);
    this.setData({ activeCategory: category, visibleTemplates: this.decorateList(list) });
  },

  toggleAll() {
    if (this.data.activeCategory !== 'all') return;
    const showAll = !this.data.showAll;
    const list = showAll ? publishedTemplates : defaultTemplates;
    this.setData({
      showAll,
      visibleTemplates: this.decorateList(list)
    });
  },

  openTemplate(event) {
    wx.navigateTo({ url: `/pages/template/template?id=${event.currentTarget.dataset.id}` });
  },

  openCompose() {
    wx.navigateTo({ url: '/pages/compose/compose' });
  },

  openCustom(event) {
    const id = event.currentTarget.dataset.id;
    if (!id) return;
    wx.navigateTo({ url: `/pages/camera/camera?custom=${encodeURIComponent(id)}` });
  },

  deleteCustom(event) {
    const id = event.currentTarget.dataset.id;
    if (!id) return;
    const labels = this.data.labels;
    wx.showModal({
      title: labels.deleteCustomTitle,
      content: labels.deleteCustomContent,
      confirmText: labels.deleteConfirm,
      cancelText: labels.deleteCancel,
      success: (res) => {
        if (!res.confirm) return;
        removeCustom(id);
        this.setData({ customs: getCustoms().map(decorateCustom) });
      }
    });
  },

  openFeatured() {
    wx.navigateTo({ url: `/pages/template/template?id=${this.data.featured.id}` });
  },

  onImageError(event) {
    const id = event.currentTarget.dataset.id;
    const scope = event.currentTarget.dataset.scope;
    if (!id) return;
    this.brokenImages = this.brokenImages || {};
    this.brokenImages[id] = true;
    if (scope === 'featured') {
      this.setData({ featured: withImageState(this.data.featured, true) });
      return;
    }
    this.setData({ visibleTemplates: this.decorateList(this.getVisibleBaseList()) });
  },

  openAlbum() {
    wx.chooseMedia({
      count: 1,
      mediaType: ['image'],
      sourceType: ['album'],
      success: (res) => {
        const path = res.tempFiles && res.tempFiles[0] && res.tempFiles[0].tempFilePath;
        if (path) wx.navigateTo({ url: `/pages/editor/editor?src=${encodeURIComponent(path)}&ratio=original` });
      },
      fail: (error) => {
        if (error && /cancel/i.test(error.errMsg || '')) return;
        wx.showToast({ title: this.data.labels.albumFail, icon: 'none' });
      }
    });
  }
});
