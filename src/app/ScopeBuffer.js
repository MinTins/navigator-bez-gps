/** Кільцевий буфер для осцилографів на вкладці «Датчики»: вертикальні поштовхи, швидкість повороту, позначки кроків. */
export class ScopeBuffer {
  constructor(size = 260, minGap = 0.04) {
    this.size = size;
    this.minGap = minGap;
    this.steps = new Float32Array(size);
    this.yaw = new Float32Array(size);
    this.stepMarks = new Uint8Array(size);
    this.index = 0;
    this.lastT = 0;
  }

  clear() {
    this.steps.fill(0);
    this.yaw.fill(0);
    this.stepMarks.fill(0);
  }

  /** Додає точку не частіше, ніж раз на minGap секунд (за часом датчика). */
  push(t, dr) {
    if (t - this.lastT < this.minGap) return;
    this.lastT = t;
    const i = (this.index = (this.index + 1) % this.size);
    const flash = dr.stepFlash;
    this.steps[i] = dr.vertical;
    this.yaw[i] = dr.yawRate;
    this.stepMarks[i] = flash === t || (t - flash < 0.03 && flash > 0) ? 1 : 0;
  }
}
