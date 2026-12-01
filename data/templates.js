const sampleImages = {
  'travel-landmark': '/images/templates/travel-landmark.jpg',
  'travel-lines': '/images/templates/travel-lines.jpg',
  'travel-frame': '/images/templates/travel-frame.jpg',
  'travel-street': '/images/templates/travel-street.jpg',
  'travel-sunset': '/images/templates/travel-sunset.jpg',
  'travel-sign': '/images/templates/travel-sign.jpg',
  'travel-food': '/images/templates/travel-food.jpg',
  'travel-window': '/images/templates/travel-window.jpg',
  'travel-viewpoint': '/images/templates/travel-viewpoint.jpg',
  'cafe-window': '/images/templates/cafe-window.jpg',
  'cafe-table': '/images/templates/cafe-table.jpg',
  'cafe-side': '/images/templates/cafe-side.jpg',
  'couple-side': '/images/templates/couple-side.jpg',
  'couple-depth': '/images/templates/couple-depth.jpg',
  'couple-interact': '/images/templates/couple-interact.jpg'
};

const templates = [
  {
    id: 'travel-landmark',
    category: 'travel',
    editStyle: { filter: 'warm', level: 70 },
    burstShots: 3,
    autoEnhance: true,
    categoryName: '旅行/景点',
    title: '地标同框·单人全身',
    visualClass: 'visual-landmark',
    people: '单人',
    orientation: '竖幅',
    difficulty: '入门',
    problem: '让人物和地标都完整出现。',
    cameraGuide: '退后 3–5 步，手机放在胸口高度。',
    subjectGuide: '站在画面左下方，身体轻转向地标。',
    focus: '平视或轻微低机位，顶部给地标留空间。',
    conditions: '适合单人、竖拍；人物距背景 1–3 米。',
    fallback: '地标放不全时，改拍半身并保留标志性局部。',
    steps: [
      { text: '让人物站到人物框内左下方。', focus: 'person' },
      { text: '让地标位于拍摄对象框内。', focus: 'object' },
      { text: '保持手机稳定，按快门拍摄。', focus: 'both' }
    ],
    overlay: {
      personLabel: '人物站这里',
      objectLabel: '地标放这里',
      personRect: { x: 0.19, y: 0.37, w: 0.25, h: 0.61 },
      objectRect: { x: 0.43, y: 0.02, w: 0.55, h: 0.87 }
    }
  },
  {
    id: 'travel-lines',
    category: 'travel',
    editStyle: { filter: 'fresh', level: 60 },
    categoryName: '旅行/景点',
    title: '建筑线条引导·侧身',
    visualClass: 'visual-lines',
    people: '单人',
    orientation: '竖幅',
    difficulty: '入门',
    problem: '用建筑线条帮画面变得更有方向。',
    cameraGuide: '找到建筑边线，镜头保持水平。',
    subjectGuide: '站在线条一侧，身体轻转，看向前方。',
    focus: '让线条从画面边缘延向人物。',
    conditions: '需要有明显建筑或道路线条。',
    fallback: '背景太乱时，改拍半身并靠近线条背景。',
    steps: [
      { text: '让线条从画面下方进入。', focus: 'object' },
      { text: '让人物站在人物框内、靠近线条。', focus: 'person' },
      { text: '保持镜头水平后拍摄。', focus: 'both' }
    ],
    overlay: {
      personLabel: '人物站这里',
      objectLabel: '建筑线条从这里进入',
      personRect: { x: 0.51, y: 0.36, w: 0.24, h: 0.61 },
      objectRect: { x: 0.02, y: 0.50, w: 0.49, h: 0.48 }
    }
  },
  {
    id: 'travel-frame',
    category: 'travel',
    editStyle: { filter: 'vintage', level: 65 },
    categoryName: '旅行/景点',
    title: '前景框景·人物留白',
    visualClass: 'visual-frame',
    people: '单人',
    orientation: '竖幅',
    difficulty: '入门',
    problem: '用前景让景色更有层次。',
    cameraGuide: '靠近一个框子或叶片。',
    subjectGuide: '站在前景后方，保留一侧留白。',
    focus: '前景只占边缘，不要遮住脸部。',
    conditions: '适合有门框、窗框或叶片的环境。',
    fallback: '找不到前景时，使用墙面或栏杆作框。',
    steps: [
      { text: '找到可以靠近的前景物。', focus: 'object' },
      { text: '让前景位于前景框内、靠近画面边缘。', focus: 'object' },
      { text: '调整人物到人物框留白区域。', focus: 'person' }
    ],
    overlay: {
      personLabel: '人物站在留白区',
      objectLabel: '前景框放这里',
      personRect: { x: 0.55, y: 0.43, w: 0.22, h: 0.53 },
      objectRect: { x: 0.02, y: 0.02, w: 0.34, h: 0.96 }
    }
  },
  {
    id: 'travel-street',
    category: 'travel',
    burstShots: 3,
    autoEnhance: true,
    editStyle: { filter: 'fresh', level: 60 },
    categoryName: '旅行/街头',
    title: '街头行走·回头抓拍',
    visualClass: 'visual-lines',
    people: '单人',
    orientation: '竖幅',
    difficulty: '入门',
    recommended: true,
    problem: '让站桩游客照变成走路时的自然抓拍。',
    cameraGuide: '站在街道一侧，手机放胸口高度，让街道向远处延伸。',
    subjectGuide: '沿街边走三四步，走到画面左侧时轻轻回头。',
    focus: '人物放左下，街道延伸方向留在右侧。',
    conditions: '适合老城街道、巷子或有明显路沿的场景。',
    fallback: '街道太窄时，靠墙侧身拍半身，保留一段路面。',
    steps: [
      { text: '让人物沿街道自然往前走。', focus: 'person' },
      { text: '把街道延伸方向放进右侧虚线框。', focus: 'object' },
      { text: '走到人物框位置回头看，按下快门；不满意就点重拍再来一张。', focus: 'person' }
    ],
    overlay: {
      personLabel: '人物边走边回头',
      objectLabel: '街道延伸放这里',
      personRect: { x: 0.02, y: 0.26, w: 0.40, h: 0.72 },
      objectRect: { x: 0.43, y: 0.10, w: 0.54, h: 0.87 }
    }
  },
  {
    id: 'travel-sunset',
    category: 'travel',
    editStyle: { filter: 'warm', level: 70 },
    categoryName: '旅行/自然',
    title: '日落逆光·侧影留白',
    visualClass: 'visual-side',
    people: '单人',
    orientation: '竖幅',
    difficulty: '入门',
    problem: '逆光时人脸发黑、天空一片惨白。',
    cameraGuide: '与人物平视，让人物和太阳分居画面两侧。',
    subjectGuide: '侧身站在画面右侧，脸转向太阳方向。',
    focus: '人物只占一侧，另一侧留给天空和太阳。',
    conditions: '适合海边、湖边或开阔地看日落的场景。',
    fallback: '脸太黑时靠近一点，或直接改拍纯剪影。',
    steps: [
      { text: '让人物侧身站到右侧人物框。', focus: 'person' },
      { text: '把太阳和天空放进左侧虚线框。', focus: 'object' },
      { text: '人物侧对太阳，脸转向亮的那边后按快门。', focus: 'both' }
    ],
    overlay: {
      personLabel: '人物侧身站这里',
      objectLabel: '太阳和天空放这里',
      personRect: { x: 0.50, y: 0.23, w: 0.44, h: 0.75 },
      objectRect: { x: 0.02, y: 0.02, w: 0.49, h: 0.40 }
    }
  },
  {
    id: 'travel-sign',
    category: 'travel',
    editStyle: { filter: 'vintage', level: 55 },
    categoryName: '旅行/街头',
    title: '车站路牌·打卡构图',
    visualClass: 'visual-landmark',
    people: '单人',
    orientation: '竖幅',
    difficulty: '入门',
    problem: '打卡照只有人，看不出到了哪里。',
    cameraGuide: '稍微仰拍，让路牌和人物同时完整入镜。',
    subjectGuide: '站在路牌下方偏左，抬头看牌子上的地名。',
    focus: '牌子在上、人物在下，上下各留一点空间。',
    conditions: '适合车站、景区入口或街角有路牌的位置。',
    fallback: '牌子太高时退后两步，改拍半身加牌子局部。',
    steps: [
      { text: '让人物站到左下方人物框。', focus: 'person' },
      { text: '把路牌完整放进左上方虚线框。', focus: 'object' },
      { text: '人物抬头看牌子，按快门。', focus: 'person' }
    ],
    overlay: {
      personLabel: '人物站这里',
      objectLabel: '路牌完整放这里',
      personRect: { x: 0.12, y: 0.32, w: 0.33, h: 0.66 },
      objectRect: { x: 0.10, y: 0.05, w: 0.55, h: 0.22 }
    }
  },
  {
    id: 'travel-food',
    category: 'travel',
    editStyle: { filter: 'warm', level: 75 },
    categoryName: '旅行/美食',
    title: '当地小吃·手部入镜',
    visualClass: 'visual-table',
    people: '单人',
    orientation: '竖幅',
    difficulty: '入门',
    problem: '只拍了一桌菜，却没有人在吃的感觉。',
    cameraGuide: '站到桌边俯拍，让桌面占画面大部分。',
    subjectGuide: '手从画面右侧伸进来，用筷子夹起一口食物。',
    anchorPersonLabel: '点手部',
    focus: '食物放画面中间，手只入镜一部分。',
    conditions: '适合小吃摊、餐桌或咖啡甜点。',
    fallback: '手不方便入镜时，用筷子或勺子斜放在盘边。',
    steps: [
      { text: '把食物摆到画面中间虚线框。', focus: 'object' },
      { text: '手从右侧伸进白框，夹起一口食物。', focus: 'person' },
      { text: '镜头垂直向下，按快门。', focus: 'both' }
    ],
    overlay: {
      personLabel: '手从这里伸进来',
      objectLabel: '食物放这里',
      personRole: 'hand',
      personRect: { x: 0.68, y: 0.35, w: 0.30, h: 0.30 },
      objectRect: { x: 0.14, y: 0.28, w: 0.63, h: 0.44 }
    }
  },
  {
    id: 'travel-window',
    category: 'travel',
    editStyle: { filter: 'fresh', level: 55 },
    categoryName: '旅行/交通',
    title: '车窗旅途·侧脸风景',
    visualClass: 'visual-window',
    people: '单人',
    orientation: '竖幅',
    difficulty: '入门',
    problem: '路上的风景和人都想拍，却总拍成一张糊照。',
    cameraGuide: '坐在靠窗位置，手机贴近窗框，与眼睛平齐。',
    subjectGuide: '侧脸看窗外，肩膀放松，别贴紧玻璃。',
    focus: '人物在左、窗户在右，窗外景色保留一半。',
    conditions: '适合火车、大巴或自驾途中。',
    fallback: '窗外太亮时，让人物只留侧影轮廓，不要开闪光。',
    steps: [
      { text: '让人物坐到左侧人物框。', focus: 'person' },
      { text: '把车窗和窗外景色放进右侧虚线框。', focus: 'object' },
      { text: '侧脸看窗外，按快门。', focus: 'both' }
    ],
    overlay: {
      personLabel: '人物坐这里',
      objectLabel: '车窗放这里',
      personRect: { x: 0.04, y: 0.24, w: 0.78, h: 0.74 },
      objectRect: { x: 0.49, y: 0.02, w: 0.49, h: 0.65 }
    }
  },
  {
    id: 'travel-viewpoint',
    category: 'travel',
    editStyle: { filter: 'fresh', level: 65 },
    categoryName: '旅行/自然',
    title: '观景台·大景小人',
    visualClass: 'visual-frame',
    people: '单人',
    orientation: '竖幅',
    difficulty: '入门',
    problem: '人和风景互相抢，拍出来两边都不够。',
    cameraGuide: '退到人物后方两三步，手机保持水平。',
    subjectGuide: '背对镜头站在观景台边缘，双手扶栏杆。',
    focus: '人物只占画面下方一小块，顶部留给远山。',
    conditions: '适合山顶、观景台、海边等开阔场景。',
    fallback: '没有栏杆时，让人物站在画面下方三分之一处。',
    steps: [
      { text: '让人物站到下方小人物框。', focus: 'person' },
      { text: '把远山和天空放进上半部分。', focus: 'object' },
      { text: '保持水平，按快门。', focus: 'both' }
    ],
    overlay: {
      personLabel: '人物站这里',
      objectLabel: '远山和天空放这里',
      personRect: { x: 0.15, y: 0.54, w: 0.16, h: 0.35 },
      objectRect: { x: 0.03, y: 0.04, w: 0.94, h: 0.58 }
    }
  },
  {
    id: 'cafe-window',
    category: 'cafe',
    editStyle: { filter: 'fresh', level: 75 },
    categoryName: '咖啡馆/室内',
    title: '窗边坐姿·半身',
    visualClass: 'visual-window',
    people: '单人',
    orientation: '竖幅',
    difficulty: '入门',
    recommended: true,
    problem: '让室内坐姿照不显僵。',
    cameraGuide: '在桌边保持与眼睛平齐。',
    subjectGuide: '靠近窗边，身体轻转向光源。',
    focus: '保留窗外环境，让脸部明亮。',
    conditions: '适合靠窗、有自然光的座位。',
    fallback: '光线不足时，改为面向光源的半身照。',
    steps: [
      { text: '让人物坐到人物框内。', focus: 'person' },
      { text: '让窗户和光线位于拍摄对象框内。', focus: 'object' },
      { text: '眼睛看向光源旁边。', focus: 'person' }
    ],
    overlay: {
      personLabel: '人物坐这里',
      objectLabel: '窗户/光线放这里',
      personRect: { x: 0.09, y: 0.22, w: 0.66, h: 0.75 },
      objectRect: { x: 0.65, y: 0.02, w: 0.33, h: 0.75 }
    }
  },
  {
    id: 'cafe-table',
    category: 'cafe',
    editStyle: { filter: 'warm', level: 75 },
    categoryName: '咖啡馆/室内',
    title: '桌边生活感·手部动作',
    visualClass: 'visual-table',
    people: '单人',
    orientation: '竖幅',
    difficulty: '入门',
    problem: '用手部互动让室内照更自然。',
    cameraGuide: '距离桌边一步，拍半身和桌面。',
    subjectGuide: '轻轻拿起杯子或书本。',
    focus: '让手部有动作，脸部保持放松。',
    conditions: '需要桌子和一个可互动的物品。',
    fallback: '没有道具时，用手撑住下巴。',
    steps: [
      { text: '让上半身进入白框，桌面留在画面下方。', focus: 'person' },
      { text: '把杯子和拿杯的手放进黄框。', focus: 'object' },
      { text: '不要直盯镜头，看向手中物品。', focus: 'person' }
    ],
    overlay: {
      personLabel: '人物坐这里',
      objectLabel: '杯子和手放这里',
      personRect: { x: 0.22, y: 0.17, w: 0.72, h: 0.66 },
      objectRect: { x: 0.27, y: 0.48, w: 0.30, h: 0.16 }
    }
  },
  {
    id: 'cafe-side',
    category: 'cafe',
    editStyle: { filter: 'fresh', level: 55 },
    categoryName: '咖啡馆/室内',
    title: '侧身看窗外·环境人像',
    visualClass: 'visual-side',
    people: '单人',
    orientation: '横幅',
    difficulty: '入门',
    problem: '让人物和室内环境同时成为主体。',
    cameraGuide: '保留窗户和一部分桌面，人物放在左侧。',
    subjectGuide: '身体侧向窗户，眼睛看向外面。',
    focus: '人物不要站在画面正中，给窗外留空间。',
    conditions: '适合窗外有街景或风景的室内环境。',
    fallback: '窗外景色不好时，改拍室内墙面和桌面。',
    steps: [
      { text: '让人物坐到左侧白框，身体转向窗外。', focus: 'person' },
      { text: '让窗外或室内细节位于拍摄对象框内。', focus: 'object' },
      { text: '轻轻转身，按快门。', focus: 'both' }
    ],
    overlay: {
      personLabel: '人物坐这里',
      objectLabel: '窗外景色放这里',
      personRect: { x: 0.12, y: 0.28, w: 0.36, h: 0.70 },
      objectRect: { x: 0.47, y: 0.02, w: 0.51, h: 0.84 }
    }
  },
  {
    id: 'couple-side',
    category: 'couple',
    editStyle: { filter: 'fresh', level: 50 },
    categoryName: '双人合照',
    title: '并肩留白·双人合照',
    visualClass: 'visual-couple',
    people: '双人',
    orientation: '横幅',
    difficulty: '入门',
    recommended: true,
    problem: '两个人并肩入镜，两侧保留环境，让合照更自然。',
    cameraGuide: '保留两人周围留白，镜头与眼睛平齐。',
    subjectGuide: '肩膀不必平齐，一人轻轻侧身。',
    focus: '两个人放在画面中间，两侧留出街景，不必刻意分开站。',
    conditions: '适合两人横拍。',
    fallback: '空间太小时，改拍半身并靠近两人。',
    steps: [
      { text: '人物 A 站到画面中间偏左的白框。', focus: 'person' },
      { text: '人物 B 并肩站进中间偏右的黄框。', focus: 'object' },
      { text: '两人同时看向镜头。', focus: 'both' }
    ],
    overlay: {
      personLabel: '人物 A 站这里',
      objectLabel: '人物 B 站这里',
      objectRole: 'person',
      personRect: { x: 0.27, y: 0.21, w: 0.25, h: 0.77 },
      objectRect: { x: 0.51, y: 0.20, w: 0.26, h: 0.78 }
    }
  },
  {
    id: 'couple-depth',
    category: 'couple',
    editStyle: { filter: 'warm', level: 60 },
    categoryName: '双人合照',
    title: '前后层次·双人合照',
    visualClass: 'visual-depth',
    people: '双人',
    orientation: '竖幅',
    difficulty: '入门',
    problem: '用前后距离让双人照更有立体感。',
    cameraGuide: '保持距离，让前面的人更靠近镜头一些。',
    subjectGuide: '一人靠近镜头，一人后退一步。',
    focus: '前后两人不要重叠，脸部都要可见。',
    conditions: '适合有足够前后空间的场景。',
    fallback: '空间不足时，改为并排坐姿。',
    steps: [
      { text: '人物 A 站到前景人物框。', focus: 'person' },
      { text: '人物 B 站到后景人物框。', focus: 'object' },
      { text: '两张脸都露出来，保持前后错位后拍摄。', focus: 'both' }
    ],
    overlay: {
      personLabel: '人物 A 站这里',
      objectLabel: '人物 B 站后面',
      objectRole: 'person',
      personRect: { x: 0.47, y: 0.16, w: 0.39, h: 0.82 },
      objectRect: { x: 0.14, y: 0.06, w: 0.38, h: 0.88 }
    }
  },
  {
    id: 'couple-interact',
    category: 'couple',
    editStyle: { filter: 'vintage', level: 55 },
    categoryName: '双人合照',
    title: '静态互动·看同一件事物',
    visualClass: 'visual-interact',
    people: '双人',
    orientation: '横幅',
    difficulty: '入门',
    problem: '用静态互动让合照更自然。',
    cameraGuide: '选择杯子、地图或风景作为互动物。',
    subjectGuide: '靠近，同时看向手中的东西。',
    focus: '不需要夸张动作，只需要有同一个注意力中心。',
    conditions: '需要一个可以两人共同看的物品。',
    fallback: '没有物品时，让两人同时看向风景或远方。',
    steps: [
      { text: '两个人靠近，一起进入白色人物框。', focus: 'person' },
      { text: '把地图或互动物放到下方黄色框。', focus: 'object' },
      { text: '保持肩膀放松，按快门。', focus: 'both' }
    ],
    overlay: {
      personLabel: '两人站在这里',
      objectLabel: '互动物放这里',
      personRole: 'group',
      personRect: { x: 0.09, y: 0.10, w: 0.87, h: 0.88 },
      objectRect: { x: 0.23, y: 0.65, w: 0.52, h: 0.21 }
    }
  }
];

templates.forEach((template) => {
  template.shortTitle = template.title.split('·')[0];
  template.sampleImage = sampleImages[template.id] || '';
  template.published = template.published !== false;
  template.recommended = !!template.recommended;
});

module.exports = { templates };
