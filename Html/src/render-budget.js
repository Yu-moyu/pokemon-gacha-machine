// Bound full-scene render targets on large/high-DPI displays. The scene keeps
// the same lights, materials and effects; avoid forced 125% desktop supersampling.
//
// 照搬自成品 D:\Pokemon\web\src\render-budget.js。
//
// 为什么要它：我们原来是 renderer.setPixelRatio(Math.min(devicePixelRatio, 2))，没有总像素封顶。
// 在超宽屏 + 系统缩放 125%/150% 的机器上画布会冲到 500~1255 万像素，
// 加上搬运进来的湿地面反射贴图（画布×0.5，带 4×MSAA）和丁达尔光的半分辨率目标，
// 显存不够就会渲染目标分配失败 —— 表现为画面中央一大块纯黑、边缘呈阶梯状锯齿。
//
// 成品的两道闸：
//   1. 像素比最多 1.5（不去硬追 2x 超采样）
//   2. 总像素不超过 368 万（2560×1440）
// 超出时按 sqrt(上限 / 当前像素) 等比缩小。
export function scenePixelRatio(width, height, dpr = 1, mobileRatio = null) {
  const wanted = mobileRatio === null ? Math.min(dpr, 1.5) : Math.min(dpr, mobileRatio);
  const maxPixels = mobileRatio === null ? 3686400 : 1000000;
  return Math.min(wanted, Math.sqrt(maxPixels / Math.max(1, width * height)));
}
