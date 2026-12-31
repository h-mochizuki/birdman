// 記録する距離。発進地点は、発進台の先端の真下の水面（原点）。
import type { Vec3 } from './math';

/** 発進地点からの水平の直線距離（段階 7 で折り返しの距離に置き換える） */
export const courseDistance = (position: Vec3): number => Math.hypot(position.x, position.z);
