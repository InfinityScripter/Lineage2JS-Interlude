import type { InstancedBufferAttribute } from "three";

const ranges = new WeakMap<InstancedBufferAttribute, { start: number, count: number }>();

// Each instance buffer is rewritten from zero. Three clears updateRanges after
// the upload, so keep the single range with its attribute between frames.
export function markParticleUpload(attribute: InstancedBufferAttribute, count: number): void {
    let range = ranges.get(attribute);
    if (!range) ranges.set(attribute, range = { start: 0, count });
    else range.count = count;

    attribute.updateRanges[0] = range;
    attribute.updateRanges.length = 1;
    attribute.needsUpdate = true;
}
