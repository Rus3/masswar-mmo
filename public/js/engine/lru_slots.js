// MassWar — TZ v11 F1: LRU slot manager for the chunk texture atlas.
// 25 slots (5×5 ring around the camera), Map insertion order = recency.

export const ATLAS_SLOTS = 25;
export const ATLAS_LAYERS = 3;

export function atlasBytes() {
  return ATLAS_SLOTS * ATLAS_LAYERS * 32 * 32;
}

export class LruSlots {
  constructor(capacity = ATLAS_SLOTS) {
    this.capacity = capacity;
    this.map = new Map(); // key -> slot, oldest first
  }

  get size() { return this.map.size; }

  has(key) { return this.map.has(key); }

  touch(key) {
    if (!this.map.has(key)) return;
    const slot = this.map.get(key);
    this.map.delete(key);
    this.map.set(key, slot);
  }

  ensure(key) {
    if (this.map.has(key)) {
      const slot = this.map.get(key);
      this.map.delete(key);
      this.map.set(key, slot);
      return slot;
    }
    let slot = -1;
    if (this.map.size >= this.capacity) {
      const oldest = this.map.keys().next().value;
      slot = this.map.get(oldest);
      this.map.delete(oldest);
    } else {
      const used = new Set(this.map.values());
      for (let i = 0; i < this.capacity; i++) {
        if (!used.has(i)) { slot = i; break; }
      }
    }
    this.map.set(key, slot);
    return slot;
  }
}
