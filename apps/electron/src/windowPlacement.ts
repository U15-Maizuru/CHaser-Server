// ウィンドウの置き場所の計算。Electron の API には触れない純関数にしてある。

export interface Rect { x: number; y: number; width: number; height: number }

/** 重ねたとき、下のウィンドウのタイトルバーが見える程度のずらし量 (px) */
const CASCADE_STEP = 48;

/**
 * base のウィンドウに少しずらして重ねたいときの左上の座標。
 *
 * 既定は右下へずらす。作業領域 (area) からはみ出すなら、その軸だけ左上へずらす。
 * それでも収まらないほど大きいウィンドウ (画面いっぱい) は、作業領域の内側に押し込む —
 * このときはずらせず完全に重なるが、画面に収める方を優先する。
 */
export function cascadePosition(
  base: Rect, size: { width: number; height: number }, area: Rect, step = CASCADE_STEP,
): { x: number; y: number } {
  const axis = (b: number, len: number, a0: number, aLen: number): number => {
    let v = b + step;
    if (v + len > a0 + aLen) v = b - step;
    return Math.max(a0, Math.min(v, a0 + aLen - len));
  };
  return {
    x: axis(base.x, size.width,  area.x, area.width),
    y: axis(base.y, size.height, area.y, area.height),
  };
}
