/** Двійкова купа (min-heap) для черги A*. */
export class Heap {
  constructor() {
    this.n = [];
    this.f = [];
  }
  push(node, f) {
    const n = this.n,
      F = this.f;
    let i = n.length;
    n.push(node);
    F.push(f);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (F[p] <= F[i]) break;
      [n[p], n[i]] = [n[i], n[p]];
      [F[p], F[i]] = [F[i], F[p]];
      i = p;
    }
  }
  pop() {
    const n = this.n,
      F = this.f,
      top = [n[0], F[0]],
      ln = n.pop(),
      lf = F.pop();
    if (n.length) {
      n[0] = ln;
      F[0] = lf;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1,
          r = l + 1;
        let m = i;
        if (l < n.length && F[l] < F[m]) m = l;
        if (r < n.length && F[r] < F[m]) m = r;
        if (m === i) break;
        [n[m], n[i]] = [n[i], n[m]];
        [F[m], F[i]] = [F[i], F[m]];
        i = m;
      }
    }
    return top;
  }
  get size() {
    return this.n.length;
  }
}
