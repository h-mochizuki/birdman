// core の視点の計算を、描画用のカメラに写す。
import * as THREE from 'three';
import { type ViewCamera, FAR, NEAR, fovFor } from '../core/view';
import type { Vec3 } from '../core/math';

export const makeCamera = (): THREE.PerspectiveCamera => new THREE.PerspectiveCamera(70, 1, NEAR, FAR);

export const applyView = (camera: THREE.PerspectiveCamera, view: ViewCamera): void => {
  camera.position.set(view.position.x, view.position.y, view.position.z);
  camera.quaternion.set(view.q.x, view.q.y, view.q.z, view.q.w);
  camera.fov = view.fovDeg;
  camera.aspect = view.aspect;
  camera.updateProjectionMatrix();
};
/** 目標のまわりから見る。yaw と pitch は rad、shift は画面の中心をずらす割合 */
export const applyOrbit = (
  camera: THREE.PerspectiveCamera, target: Vec3, distance: number, yaw: number, pitch: number, aspect: number,
  shift: { x: number; y: number }, size: { w: number; h: number },
): void => {
  const d = aspect < 1 ? distance / Math.max(0.55, aspect) : distance;
  camera.position.set(
    target.x + d * Math.sin(yaw) * Math.cos(pitch), Math.max(0.6, target.y + d * Math.sin(pitch)),
    target.z + d * Math.cos(yaw) * Math.cos(pitch),
  );
  camera.fov = fovFor(1) - 25;
  camera.aspect = aspect;
  camera.up.set(0, 1, 0);
  camera.lookAt(target.x, target.y, target.z);
  camera.setViewOffset(size.w, size.h, shift.x * size.w, shift.y * size.h, size.w, size.h);
  camera.updateProjectionMatrix();
};
