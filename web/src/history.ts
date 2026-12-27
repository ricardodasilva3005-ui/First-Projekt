import { Part } from './core/types';

/** Undo/redo over immutable part lists. The oldest steps go first once `limit` bytes are used. */
export class History {
  private list: Part[][] = [[]];
  private at = 0;
  constructor(private limit = 400e6) {}
  get parts() { return this.list[this.at]; }
  get canUndo() { return this.at > 0; }
  get canRedo() { return this.at < this.list.length - 1; }
  reset(parts: Part[]) { this.list = [parts]; this.at = 0; }
  push(parts: Part[]) {
    this.list = [...this.list.slice(0, this.at + 1), parts];
    while (this.list.length > 2 && this.bytes() > this.limit) this.list.shift();
    this.at = this.list.length - 1;
  }
  /** Changes that are not worth an undo step, such as visibility. */
  amend(parts: Part[]) { this.list[this.at] = parts; }
  undo() { if (this.canUndo) this.at--; }
  redo() { if (this.canRedo) this.at++; }
  private bytes() {
    const seen = new Set<ArrayBufferLike>();
    let n = 0;
    for (const l of this.list) for (const p of l) for (const a of [p.pos, p.tri, p.paint]) if (a && !seen.has(a.buffer)) { seen.add(a.buffer); n += a.byteLength; }
    return n;
  }
}
