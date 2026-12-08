import type { MapObject, Point } from './protocol.js';

// 盤面の純関数。ランダム生成 (バックエンド) とマップエディタ・マップ表示 (フロントエンド) の
// 両方が使う。同じ規則を両側で書くとズレるので、ここにだけ置く。

/**
 * 盤面中央に対する点対称の位置。ランダム生成は後攻の初期位置・ブロック・アイテムをこの式で置き、
 * マップエディタの「対称に置く」も同じ式を使う (競技ルール: 先攻と後攻は点対称の位置から始める)。
 */
export function mirrorPoint(pos: Point, size: Point): Point {
  const cx = Math.floor(size.x / 2);
  const cy = Math.floor(size.y / 2);
  return { x: cx * 2 - pos.x, y: cy * 2 - pos.y };
}

/** 盤面に含まれる特定オブジェクトの数 (ブロック数・アイテム数) */
export function countObj(field: readonly (readonly MapObject[])[] | readonly (readonly number[])[], obj: MapObject): number {
  return field.flat().filter(c => c === obj).length;
}
