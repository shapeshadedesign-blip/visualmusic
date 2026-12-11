import { PerspectiveCamera, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { CameraRig, targetBelow } from './cameraRig';

const rigAt = (x: number, y: number, tilt: number, yaw: number, distance: number): CameraRig => {
  const rig = new CameraRig(new PerspectiveCamera(45, 1.4, 10, 30000), { minDistance: 90, maxDistance: 9000, maxTilt: 1.05, maxYaw: 0.9 });
  rig.tilt = tilt;
  rig.yaw = yaw;
  rig.setView(x, y, distance);
  return rig;
};

describe('targetBelow', () => {
  it.each([
    [0.22, 0],
    [0.22, 0.5],
    [0.6, -0.4],
  ])('puts a node lifted by its era at the middle of the view (tilt %s, yaw %s)', (tilt, yaw) => {
    const node = { x: 275, y: 297, height: 346 };
    const t = targetBelow(node.x, node.y, node.height, tilt, yaw);
    const rig = rigAt(t.x, t.y, tilt, yaw, 800);
    const p = new Vector3(node.x, node.y, node.height).project(rig.camera);
    expect(Math.abs(p.x)).toBeLessThan(1e-6);
    expect(Math.abs(p.y)).toBeLessThan(1e-6);
  });

  it('leaves a node on the ground where it is, and shifts the other way for a node below the ground', () => {
    expect(targetBelow(10, 20, 0, 0.22, 0.3)).toEqual({ x: 10, y: 20 });
    expect(targetBelow(0, 0, -100, 0.22, 0).y).toBeLessThan(0);
  });

  it('shows why aiming at the node own x and y fails: the same node is far off the middle', () => {
    const rig = rigAt(275, 297, 0.22, 0, 387);
    const p = new Vector3(275, 297, 346).project(rig.camera);
    expect(Math.abs(p.y)).toBeGreaterThan(1);
  });
});
