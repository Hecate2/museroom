/* 家具与电器目录：2D 图标、默认尺寸、3D 造型类型 */
(function (global) {
  'use strict';
  const MR = global.MR = global.MR || {};

  const items = [
    // 客厅
    { type: 'sofa', name: '双人沙发', cat: 'living', w: 2000, d: 900, h: 820, shape: 'sofa', colorKey: 'fabric', label: '沙发' },
    { type: 'sofa3', name: '三人沙发', cat: 'living', w: 2600, d: 950, h: 820, shape: 'sofa', colorKey: 'fabric', label: '沙发' },
    { type: 'coffee', name: '茶几', cat: 'living', w: 1200, d: 650, h: 420, shape: 'table', colorKey: 'wood', label: '茶几' },
    { type: 'tvcab', name: '电视柜', cat: 'living', w: 1800, d: 420, h: 480, shape: 'cabinet', colorKey: 'wood', label: '电视柜' },
    { type: 'tv', name: '壁挂电视', cat: 'living', w: 1400, d: 80, h: 820, shape: 'tv', colorKey: 'dark', mount: 1200, label: '电视' },
    { type: 'armchair', name: '单人椅', cat: 'living', w: 850, d: 850, h: 800, shape: 'chair', colorKey: 'fabric', label: '单椅' },
    { type: 'rug', name: '地毯', cat: 'living', w: 2400, d: 1700, h: 20, shape: 'rug', colorKey: 'accent', label: '地毯' },
    { type: 'plant', name: '绿植', cat: 'living', w: 500, d: 500, h: 1400, shape: 'plant', colorKey: 'plant', label: '绿植' },
    { type: 'floorlamp', name: '落地灯', cat: 'living', w: 400, d: 400, h: 1550, shape: 'lamp', colorKey: 'metal', label: '落地灯' },
    // 卧室
    { type: 'bed15', name: '1.5m 床', cat: 'bedroom', w: 1500, d: 2000, h: 500, shape: 'bed', colorKey: 'fabric', label: '床' },
    { type: 'bed18', name: '1.8m 床', cat: 'bedroom', w: 1800, d: 2000, h: 500, shape: 'bed', colorKey: 'fabric', label: '床' },
    { type: 'nightstand', name: '床头柜', cat: 'bedroom', w: 450, d: 400, h: 520, shape: 'cabinet', colorKey: 'wood', label: '床头柜' },
    { type: 'wardrobe', name: '衣柜', cat: 'bedroom', w: 1800, d: 600, h: 2400, shape: 'wardrobe', colorKey: 'wood', label: '衣柜' },
    { type: 'dresser', name: '梳妆台', cat: 'bedroom', w: 1200, d: 450, h: 750, shape: 'table', colorKey: 'wood', label: '梳妆台' },
    // 餐厨
    { type: 'dining4', name: '四人餐桌', cat: 'dining', w: 1400, d: 850, h: 750, shape: 'table', colorKey: 'wood', label: '餐桌' },
    { type: 'dining6', name: '六人餐桌', cat: 'dining', w: 1800, d: 950, h: 750, shape: 'table', colorKey: 'wood', label: '餐桌' },
    { type: 'chair', name: '餐椅', cat: 'dining', w: 450, d: 480, h: 850, shape: 'chair', colorKey: 'wood', label: '餐椅' },
    { type: 'counter', name: '橱柜台面', cat: 'kitchen', w: 2400, d: 600, h: 900, shape: 'counter', colorKey: 'wood', label: '橱柜' },
    { type: 'island', name: '中岛台', cat: 'kitchen', w: 1600, d: 800, h: 900, shape: 'counter', colorKey: 'wood', label: '中岛' },
    { type: 'fridge', name: '冰箱', cat: 'kitchen', w: 700, d: 700, h: 1900, shape: 'fridge', colorKey: 'metal', label: '冰箱' },
    { type: 'washer', name: '洗衣机', cat: 'kitchen', w: 600, d: 600, h: 850, shape: 'washer', colorKey: 'white', label: '洗衣机' },
    { type: 'dishwasher', name: '洗碗机', cat: 'kitchen', w: 600, d: 600, h: 850, shape: 'washer', colorKey: 'white', label: '洗碗' },
    { type: 'oven', name: '嵌入式烤箱', cat: 'kitchen', w: 600, d: 600, h: 600, shape: 'oven', colorKey: 'dark', label: '烤箱' },
    { type: 'microwave', name: '微波炉', cat: 'kitchen', w: 600, d: 400, h: 360, shape: 'microwave', colorKey: 'white', mount: 1500, label: '微波' },
    { type: 'rangehood', name: '抽油烟机', cat: 'kitchen', w: 900, d: 500, h: 280, shape: 'hood', colorKey: 'metal', mount: 1700, label: '烟机' },
    { type: 'wallcab', name: '吊柜', cat: 'kitchen', w: 1000, d: 350, h: 700, shape: 'cabinet', colorKey: 'wood', mount: 1500, label: '吊柜' },
    // 书房
    { type: 'desk', name: '书桌', cat: 'study', w: 1400, d: 700, h: 750, shape: 'table', colorKey: 'wood', label: '书桌' },
    { type: 'officechair', name: '办公椅', cat: 'study', w: 600, d: 600, h: 1100, shape: 'chair', colorKey: 'dark', label: '办公椅' },
    { type: 'bookshelf', name: '书架', cat: 'study', w: 1000, d: 350, h: 2000, shape: 'shelf', colorKey: 'wood', label: '书架' },
    // 卫浴
    { type: 'toilet', name: '马桶', cat: 'bath', w: 380, d: 700, h: 400, shape: 'toilet', colorKey: 'white', label: '马桶' },
    { type: 'basin', name: '洗手台', cat: 'bath', w: 800, d: 500, h: 850, shape: 'basin', colorKey: 'white', label: '洗手台' },
    { type: 'bathtub', name: '浴缸', cat: 'bath', w: 1700, d: 750, h: 550, shape: 'bathtub', colorKey: 'white', label: '浴缸' },
    { type: 'shower', name: '淋浴房', cat: 'bath', w: 900, d: 900, h: 2000, shape: 'shower', colorKey: 'glass', label: '淋浴' },
    // 其他
    { type: 'aircon', name: '空调', cat: 'other', w: 900, d: 250, h: 300, shape: 'spline', colorKey: 'white', mount: 2200, label: '空调' },
    { type: 'sideboard', name: '边柜', cat: 'other', w: 1200, d: 400, h: 900, shape: 'cabinet', colorKey: 'wood', label: '边柜' },
    { type: 'stairs', name: 'loft 楼梯', cat: 'other', w: 900, d: 3000, h: 2800, shape: 'stairs', colorKey: 'wood', label: '楼梯' },
    { type: 'socket', name: '插座', cat: 'other', w: 90, d: 40, h: 120, shape: 'socket', colorKey: 'white', mount: 300, label: '插座' },
    { type: 'switch', name: '开关面板', cat: 'other', w: 90, d: 30, h: 120, shape: 'socket', colorKey: 'white', mount: 1200, label: '开关' }
  ];

  const byId = {};
  items.forEach((it) => { byId[it.type] = it; });

  const categories = [
    { id: 'living', name: '客厅' },
    { id: 'bedroom', name: '卧室' },
    { id: 'dining', name: '餐厅' },
    { id: 'kitchen', name: '厨房' },
    { id: 'study', name: '书房' },
    { id: 'bath', name: '卫浴' },
    { id: 'other', name: '其他' }
  ];

  function get(type) { return byId[type] || null; }
  function isMountable(type) { const d = byId[type]; return !!(d && d.mount > 0); }

  MR.Catalog = { items, byId, categories, get, isMountable };
})(typeof globalThis !== 'undefined' ? globalThis : window);
