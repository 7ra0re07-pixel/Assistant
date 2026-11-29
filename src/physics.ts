import RAPIER from '@dimforge/rapier3d-compat';
import { BOARD } from './stage';

export type R = typeof RAPIER;

export class Physics {
  world!: RAPIER.World;
  R!: R;
  private acc = 0;
  readonly step = 1 / 60;

  async init() {
    await RAPIER.init();
    this.R = RAPIER;
    this.world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    this.world.timestep = this.step;
    // board
    const board = RAPIER.ColliderDesc.cuboid(BOARD.w / 2, BOARD.h / 2, BOARD.d / 2)
      .setTranslation(0, -BOARD.h / 2, 0)
      .setFriction(0.9)
      .setRestitution(0.05);
    this.world.createCollider(board);
    // counter
    this.world.createCollider(RAPIER.ColliderDesc.cuboid(10, 0.1, 10).setTranslation(0, -BOARD.h - 0.1, 0).setFriction(0.9));
    // invisible low rims so pieces stay mostly on the board
    const rimH = 0.25;
    const t = 0.05;
    const rims: [number, number, number, number, number, number][] = [
      [BOARD.w / 2 + t, rimH, 0, t, rimH, BOARD.d / 2],
      [-BOARD.w / 2 - t, rimH, 0, t, rimH, BOARD.d / 2],
      [0, rimH, BOARD.d / 2 + t, BOARD.w / 2, rimH, t],
      [0, rimH, -BOARD.d / 2 - t, BOARD.w / 2, rimH, t],
    ];
    for (const [x, y, z, hx, hy, hz] of rims)
      this.world.createCollider(RAPIER.ColliderDesc.cuboid(hx, hy, hz).setTranslation(x, y, z).setFriction(0.5));
  }

  update(dt: number) {
    this.acc += Math.min(dt, 0.05);
    let n = 0;
    while (this.acc >= this.step && n < 3) {
      this.world.step();
      this.acc -= this.step;
      n++;
    }
    if (n === 3) this.acc = 0;
  }
}
