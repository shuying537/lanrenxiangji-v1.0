const { templates } = require('../data/templates');
const { mirrorRect, mirrorDirectionText } = require('./guide');

const SUBJECTS = [
  { id: 'one', label: '一个人', hint: '单人旅行照' },
  { id: 'two', label: '两个人', hint: '合照或情侣' },
  { id: 'scenery', label: '只拍景和食物', hint: '不需要人物入镜' }
];

const SCENES = [
  { id: 'building', label: '建筑', hint: '地标 / 线条 / 门窗' },
  { id: 'street', label: '街道', hint: '巷子 / 路沿 / 店铺' },
  { id: 'nature', label: '自然', hint: '山 / 海 / 天空' },
  { id: 'detail', label: '细节', hint: '食物 / 桌面 / 小物' }
];

const SCENE_BASE = {
  building: {
    templateId: 'travel-landmark',
    label: '建筑',
    objectLabel: '建筑放这里',
    cameraGuide: '退后 3–5 步，把建筑完整收进画面。',
    conditions: '适合地标、楼体线条或门窗等有明确轮廓的场景。',
    fallback: '建筑放不全时，改拍半身并保留标志性局部。'
  },
  street: {
    templateId: 'travel-street',
    label: '街道',
    objectLabel: '街道延伸放这里',
    cameraGuide: '站在街道一侧，让街道向远处延伸。',
    conditions: '适合老城街道、巷子或有明显路沿的场景。',
    fallback: '街道太窄时，靠墙侧身拍半身，保留一段路面。'
  },
  nature: {
    templateId: 'travel-viewpoint',
    label: '风景',
    objectLabel: '风景和天空放这里',
    cameraGuide: '退后两三步，让地平线保持水平。',
    conditions: '适合山、海、天空等开阔场景。',
    fallback: '光线太强时，让人物侧身或直接改拍剪影。'
  },
  detail: {
    templateId: 'travel-food',
    label: '食物',
    objectLabel: '食物放这里',
    cameraGuide: '站到桌边俯拍，让桌面占画面大部分。',
    conditions: '适合食物、桌面或小物件。',
    fallback: '桌面太乱时，靠近只拍主体和一只手。'
  }
};

const TEMPLATE_MAP = templates.reduce((map, template) => {
  map[template.id] = template;
  return map;
}, {});

function swapSide(side) {
  if (!side) return side;
  return side.replace(/[左右]/g, (char) => (char === '左' ? '右' : '左'));
}

function mirrorPattern(source) {
  return {
    key: `${source.key}-mirror`,
    title: mirrorDirectionText(source.title),
    reason: mirrorDirectionText(source.reason),
    person: source.person ? mirrorRect(source.person) : null,
    object: mirrorRect(source.object),
    personSide: swapSide(source.personSide),
    objectSide: swapSide(source.objectSide)
  };
}

function withMirror(source, extra) {
  const list = [source, mirrorPattern(source)];
  if (extra) list.push(extra);
  return list;
}

const PATTERNS = {
  one: {
    building: withMirror({
      key: 'landmark-left',
      title: '人在左 · 建筑在右',
      reason: '人物放左侧三分线，右侧留给建筑。',
      person: { x: 0.14, y: 0.53, w: 0.24, h: 0.37 },
      object: { x: 0.6, y: 0.22, w: 0.3, h: 0.27 },
      personSide: '左',
      objectSide: '右'
    }, {
      key: 'landmark-stack',
      title: '人在下 · 建筑在上',
      reason: '人物站下方，把建筑完整留在上半部分。',
      person: { x: 0.38, y: 0.58, w: 0.24, h: 0.32 },
      object: { x: 0.2, y: 0.12, w: 0.6, h: 0.3 },
      personSide: '下',
      objectSide: '上'
    }),
    street: withMirror({
      key: 'street-left',
      title: '人在左 · 街道在右',
      reason: '人物放左侧，右侧留给街道的延伸方向。',
      person: { x: 0.14, y: 0.53, w: 0.24, h: 0.37 },
      object: { x: 0.71, y: 0.22, w: 0.22, h: 0.48 },
      personSide: '左',
      objectSide: '右'
    }, {
      key: 'street-center',
      title: '人物在中间 · 街道向上延伸',
      reason: '人物站中间，让街道从脚下向远处延伸。',
      person: { x: 0.38, y: 0.6, w: 0.24, h: 0.3 },
      object: { x: 0.3, y: 0.12, w: 0.4, h: 0.38 },
      personSide: '中间',
      objectSide: '上'
    }),
    nature: withMirror({
      key: 'nature-right',
      title: '人在右 · 天空在左',
      reason: '人物站右侧，左侧留给天空和光线。',
      person: { x: 0.62, y: 0.53, w: 0.24, h: 0.37 },
      object: { x: 0.1, y: 0.2, w: 0.3, h: 0.3 },
      personSide: '右',
      objectSide: '左'
    }, {
      key: 'nature-tiny',
      title: '小人物 · 大风景',
      reason: '人物只占下方一小块，把大部分画面留给风景。',
      person: { x: 0.42, y: 0.7, w: 0.16, h: 0.2 },
      object: { x: 0.12, y: 0.14, w: 0.76, h: 0.42 },
      personSide: '下',
      objectSide: '上'
    }),
    detail: withMirror({
      key: 'food-left',
      title: '食物偏左 · 手从右侧入镜',
      reason: '食物放左侧，手从右下方自然伸进画面。',
      person: { x: 0.64, y: 0.6, w: 0.26, h: 0.26 },
      object: { x: 0.1, y: 0.3, w: 0.46, h: 0.36 },
      personSide: '右下',
      objectSide: '左'
    }, {
      key: 'food-center',
      title: '俯拍 · 食物居中',
      reason: '镜头垂直向下，食物居中，手只入镜一部分。',
      person: { x: 0.68, y: 0.66, w: 0.24, h: 0.22 },
      object: { x: 0.28, y: 0.26, w: 0.44, h: 0.36 },
      personSide: '右下',
      objectSide: '中间'
    })
  },
  two: {
    building: withMirror({
      key: 'pair-left',
      title: '两人在左 · 建筑在右',
      reason: '两个人占左侧，右侧留给建筑。',
      person: { x: 0.08, y: 0.4, w: 0.4, h: 0.48 },
      object: { x: 0.6, y: 0.2, w: 0.3, h: 0.3 },
      personSide: '左',
      objectSide: '右'
    }, {
      key: 'pair-center',
      title: '两人在下 · 建筑在上',
      reason: '两人站下方，把上半部分留给建筑。',
      person: { x: 0.2, y: 0.62, w: 0.6, h: 0.28 },
      object: { x: 0.2, y: 0.14, w: 0.6, h: 0.32 },
      personSide: '下',
      objectSide: '上'
    }),
    street: withMirror({
      key: 'pair-left',
      title: '两人在左 · 街道在右',
      reason: '两个人占左侧，右侧留给街道延伸。',
      person: { x: 0.08, y: 0.4, w: 0.4, h: 0.48 },
      object: { x: 0.62, y: 0.22, w: 0.28, h: 0.46 },
      personSide: '左',
      objectSide: '右'
    }, {
      key: 'pair-center',
      title: '两人在下 · 街道在上',
      reason: '两人站下方，让街道从身后向远处延伸。',
      person: { x: 0.2, y: 0.62, w: 0.6, h: 0.28 },
      object: { x: 0.3, y: 0.12, w: 0.4, h: 0.38 },
      personSide: '下',
      objectSide: '上'
    }),
    nature: withMirror({
      key: 'pair-left',
      title: '两人在左 · 风景在右',
      reason: '两个人占左侧，右侧留给风景和天空。',
      person: { x: 0.08, y: 0.4, w: 0.4, h: 0.48 },
      object: { x: 0.62, y: 0.18, w: 0.28, h: 0.34 },
      personSide: '左',
      objectSide: '右'
    }, {
      key: 'pair-center',
      title: '两人在下 · 风景在上',
      reason: '两人站下方，把大部分画面留给风景。',
      person: { x: 0.2, y: 0.64, w: 0.6, h: 0.26 },
      object: { x: 0.16, y: 0.12, w: 0.68, h: 0.38 },
      personSide: '下',
      objectSide: '上'
    }),
    detail: withMirror({
      key: 'pair-food-left',
      title: '食物在左 · 两人在右',
      reason: '食物放左侧，两个人靠近右侧，手一起伸向桌面。',
      person: { x: 0.5, y: 0.5, w: 0.42, h: 0.36 },
      object: { x: 0.08, y: 0.26, w: 0.4, h: 0.34 },
      personSide: '右',
      objectSide: '左'
    }, {
      key: 'pair-food-center',
      title: '食物居中 · 两人在下方',
      reason: '镜头俯拍，食物居中，两个人只露出肩膀和手。',
      person: { x: 0.2, y: 0.64, w: 0.6, h: 0.26 },
      object: { x: 0.26, y: 0.22, w: 0.48, h: 0.34 },
      personSide: '下',
      objectSide: '中间'
    })
  },
  scenery: {
    building: [
      {
        key: 'building-center',
        title: '建筑居中 · 上下留空',
        reason: '建筑占中间，顶部和底部各留一点空间。',
        person: null,
        object: { x: 0.16, y: 0.14, w: 0.68, h: 0.56 },
        objectSide: '中间'
      },
      {
        key: 'building-right',
        title: '建筑偏右 · 左侧留白',
        reason: '建筑放右侧，左侧留白让画面透气。',
        person: null,
        object: { x: 0.38, y: 0.18, w: 0.54, h: 0.54 },
        objectSide: '右'
      },
      {
        key: 'building-left',
        title: '建筑偏左 · 右侧留白',
        reason: '建筑放左侧，右侧留白让画面透气。',
        person: null,
        object: { x: 0.08, y: 0.18, w: 0.54, h: 0.54 },
        objectSide: '左'
      }
    ],
    street: [
      {
        key: 'street-center',
        title: '街道居中 · 引导线向上',
        reason: '把街道延伸方向放在中间，让视线自然走到远处。',
        person: null,
        object: { x: 0.32, y: 0.1, w: 0.36, h: 0.7 },
        objectSide: '中间'
      },
      {
        key: 'street-right',
        title: '路沿在右 · 左侧留白',
        reason: '把路沿和店铺放右侧，左侧留给天空或前景。',
        person: null,
        object: { x: 0.48, y: 0.14, w: 0.42, h: 0.62 },
        objectSide: '右'
      },
      {
        key: 'street-left',
        title: '路沿在左 · 右侧留白',
        reason: '把路沿和店铺放左侧，右侧留给天空或前景。',
        person: null,
        object: { x: 0.1, y: 0.14, w: 0.42, h: 0.62 },
        objectSide: '左'
      }
    ],
    nature: [
      {
        key: 'nature-horizon',
        title: '地平线放下三分之一',
        reason: '地平线放在下三分之一，让天空占主要画面。',
        person: null,
        object: { x: 0.08, y: 0.3, w: 0.84, h: 0.36 },
        objectSide: '中间'
      },
      {
        key: 'nature-right',
        title: '景色偏右 · 左侧留白',
        reason: '把山或太阳放右侧，左侧留出干净的呼吸空间。',
        person: null,
        object: { x: 0.38, y: 0.22, w: 0.52, h: 0.46 },
        objectSide: '右'
      },
      {
        key: 'nature-left',
        title: '景色偏左 · 右侧留白',
        reason: '把山或太阳放左侧，右侧留出干净的呼吸空间。',
        person: null,
        object: { x: 0.1, y: 0.22, w: 0.52, h: 0.46 },
        objectSide: '左'
      }
    ],
    detail: [
      {
        key: 'detail-center',
        title: '俯拍 · 主体居中',
        reason: '镜头垂直向下，食物或小物放中间。',
        person: null,
        object: { x: 0.26, y: 0.26, w: 0.48, h: 0.4 },
        objectSide: '中间'
      },
      {
        key: 'detail-left',
        title: '主体偏左 · 留出桌面',
        reason: '主体放左侧，右侧留一点桌面或餐具。',
        person: null,
        object: { x: 0.1, y: 0.28, w: 0.5, h: 0.4 },
        objectSide: '左'
      },
      {
        key: 'detail-right',
        title: '主体偏右 · 留出桌面',
        reason: '主体放右侧，左侧留一点桌面或餐具。',
        person: null,
        object: { x: 0.4, y: 0.28, w: 0.5, h: 0.4 },
        objectSide: '右'
      }
    ]
  }
};

function sideText(side) {
  if (!side) return '';
  if (side === '中间') return '中间';
  if (side === '左' || side === '右') return `${side}侧`;
  return `${side}方`;
}

function areaText(side) {
  if (!side) return '';
  if (side === '中间') return '画面中间';
  return `画面${sideText(side)}`;
}

function boxText(side, role) {
  if (side === '中间') return `画面中间的${role}框`;
  return `${sideText(side)}${role}框`;
}

function buildSteps(subject, scene, pattern) {
  if (subject === 'scenery') {
    return [
      { text: `把${scene.label}放进主体框。`, focus: 'object' },
      { text: `调整脚步，让${scene.label}占满框内。`, focus: 'object' },
      { text: '保持手机水平，按快门。', focus: 'both' }
    ];
  }
  if (scene.id === 'detail') {
    if (subject === 'two') {
      return [
        { text: `把${scene.label}放进${boxText(pattern.objectSide, '主体')}。`, focus: 'object' },
        { text: `两个人站到${areaText(pattern.personSide)}，一只手伸向${scene.label}。`, focus: 'person' },
        { text: '镜头垂直向下，按快门。', focus: 'both' }
      ];
    }
    return [
      { text: `把${scene.label}放进${boxText(pattern.objectSide, '主体')}。`, focus: 'object' },
      { text: `手从${areaText(pattern.personSide)}伸进画面。`, focus: 'person' },
      { text: '镜头垂直向下，按快门。', focus: 'both' }
    ];
  }
  if (subject === 'two') {
    return [
      { text: `两个人站到${boxText(pattern.personSide, '人物')}，肩膀保持接近。`, focus: 'person' },
      { text: `把${scene.label}放进${boxText(pattern.objectSide, '主体')}。`, focus: 'object' },
      { text: '其中一人轻轻侧身，按快门。', focus: 'both' }
    ];
  }
  return [
    { text: `让人物站到${boxText(pattern.personSide, '人物')}。`, focus: 'person' },
    { text: `把${scene.label}放进${boxText(pattern.objectSide, '主体')}。`, focus: 'object' },
    { text: '保持手机水平，按快门。', focus: 'both' }
  ];
}

function buildSubjectGuide(subject, scene, pattern) {
  if (subject === 'scenery') return `先不拍人，把${scene.label}放进主体框。`;
  if (scene.id === 'detail') {
    if (subject === 'two') return `两个人靠近${areaText(pattern.personSide)}，一只手伸向${scene.label}。`;
    return `手从${areaText(pattern.personSide)}自然伸进画面。`;
  }
  if (subject === 'two') return `两个人站到${areaText(pattern.personSide)}，肩膀保持接近。`;
  return `人物站到${areaText(pattern.personSide)}，身体轻转向${scene.label}。`;
}

function buildFocus(subject, scene, pattern) {
  if (subject === 'scenery') return `让${scene.label}占满主体框，边缘不要切掉关键部分。`;
  if (scene.id === 'detail') {
    if (subject === 'two') return `食物和两个人的手在同一画面，别让手挡住主体。`;
    return '食物和手在同一画面，手只入镜一部分。';
  }
  if (subject === 'two') return `${scene.label}在${areaText(pattern.objectSide)}，两个人不要挡住它。`;
  return `${scene.label}在${areaText(pattern.objectSide)}，人物不要挡住关键部分。`;
}

function buildSuggestion(subject, scene, sceneBase, pattern, index) {
  const base = TEMPLATE_MAP[sceneBase.templateId];
  if (!base) return null;
  const personVisible = subject === 'scenery' ? false : true;
  const personLabel = scene.id === 'detail'
    ? (subject === 'two' ? '两人的手放这里' : '手从这里伸进来')
    : (subject === 'two' ? '两个人站这里' : '人物站这里');
  const anchorPersonLabel = scene.id === 'detail' ? '点手部' : (subject === 'two' ? '点两个人' : '点人物');
  return Object.assign({}, base, {
    id: base.id,
    suggestionId: `${subject}-${scene.id}-${pattern.key}`,
    title: pattern.title,
    shortTitle: pattern.title.split('·')[0].trim(),
    people: subject === 'two' ? '双人' : (subject === 'one' ? '单人' : '只拍景'),
    sceneLabel: scene.label,
    problem: pattern.reason,
    cameraGuide: sceneBase.cameraGuide,
    subjectGuide: buildSubjectGuide(subject, scene, pattern),
    focus: buildFocus(subject, scene, pattern),
    fallback: sceneBase.fallback,
    conditions: sceneBase.conditions,
    steps: buildSteps(subject, scene, pattern),
    overlay: {
      personLabel: personVisible ? personLabel : '',
      objectLabel: sceneBase.objectLabel,
      personRole: scene.id === 'detail' ? 'hand' : (subject === 'two' ? 'group' : 'person'),
      personRect: personVisible ? pattern.person : null,
      objectRect: pattern.object
    },
    personVisible,
    anchorPersonLabel: personVisible ? anchorPersonLabel : '',
    compose: {
      subject,
      scene: scene.id,
      pattern: pattern.key,
      index
    }
  });
}

function findById(list, id) {
  return list.find((item) => item.id === id) || null;
}

function buildSuggestions(subjectId, sceneId) {
  const subject = findById(SUBJECTS, subjectId);
  const scene = findById(SCENES, sceneId);
  if (!subject || !scene) return [];
  const scenePatterns = PATTERNS[subject.id] && PATTERNS[subject.id][scene.id];
  if (!scenePatterns) return [];
  return scenePatterns
    .map((pattern, index) => buildSuggestion(subject.id, scene, SCENE_BASE[scene.id], pattern, index))
    .filter(Boolean);
}

module.exports = {
  SUBJECTS,
  SCENES,
  buildSuggestions
};
