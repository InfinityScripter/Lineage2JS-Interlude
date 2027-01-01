import type { IGeometryDecodeInfo } from "@l2js/engine";

const blockSize = 32, width = 1024;
const tables = new WeakMap<IGeometryDecodeInfo | THREE.BufferGeometry, BatchSway>();

// A tree generally has hundreds of vertices with the exact same wind vector.
// Blocks crossing a tree boundary retain all of their original vectors. A negative
// period marks the offset of such a block, both here and in the vertex shader.
export class BatchSway {
    public readonly version = 0;
    public readonly blockSize = blockSize;
    public readonly width = width;
    private constructor(public readonly data: Float32Array) {}

    public static pack(mesh: IGeometryDecodeInfo, owned: Set<ArrayBuffer>): void {
        const { positions, sway } = mesh.attributes;
        if (!(sway instanceof Float32Array) || !(sway.buffer instanceof ArrayBuffer) || !owned.has(sway.buffer) ||
            sway.byteLength !== sway.buffer.byteLength || sway.length < width * 8 || sway.length % 4 || positions.length !== sway.length / 4 * 3) return;

        const count = sway.length / 4, blocks = Math.ceil(count / blockSize);
        const mixed = new Uint8Array(blocks), bits = new Uint32Array(sway.buffer);
        let size = blocks;
        for (let block = 0; block < blocks; block++) {
            const start = block * blockSize, end = Math.min(start + blockSize, count), base = start * 4;
            for (let i = base; i < end * 4; i += 4) {
                if (!(sway[i + 1] >= 0)) return;
                if (bits[base] !== bits[i] || bits[base + 1] !== bits[i + 1] || bits[base + 2] !== bits[i + 2] || bits[base + 3] !== bits[i + 3])
                    mixed[block] = 1;
            }
            if (mixed[block]) size += end - start;
        }

        const rows = Math.ceil(size / width);
        if (rows > 2048 || rows * width > count / 2) return;

        const data = new Float32Array(rows * width * 4);
        let next = blocks;
        for (let block = 0; block < blocks; block++) {
            const offset = block * 4, start = block * blockSize;
            if (mixed[block]) {
                const end = Math.min(start + blockSize, count);
                data[offset] = next;
                data[offset + 1] = -1;
                data.set(sway.subarray(start * 4, end * 4), next * 4);
                next += end - start;
            } else {
                for (let j = 0; j < 4; j++) data[offset + j] = sway[start * 4 + j];
            }
        }

        // Only the transferred, private batch on the page is replaced. The worker
        // and both saved-sector formats continue to use normal vertex attributes.
        sway.buffer.transfer(0);
        owned.delete(sway.buffer);
        owned.add(data.buffer);
        delete mesh.attributes.sway;
        tables.set(mesh, new BatchSway(data));
    }

    public static bind(mesh: IGeometryDecodeInfo, geometry: THREE.BufferGeometry) {
        const table = tables.get(mesh);
        if (table) tables.set(geometry, table);
        return table;
    }

    public static get(geometry: THREE.BufferGeometry) { return tables.get(geometry); }

    private offset(i: number): number {
        const base = Math.floor(i / blockSize) * 4;
        return this.data[base + 1] < 0 ? (this.data[base] + i % blockSize) * 4 : base;
    }

    public getX(i: number) { return this.data[this.offset(i)]; }
    public getY(i: number) { return this.data[this.offset(i) + 1]; }
    public getZ(i: number) { return this.data[this.offset(i) + 2]; }
    public getW(i: number) { return this.data[this.offset(i) + 3]; }
}
