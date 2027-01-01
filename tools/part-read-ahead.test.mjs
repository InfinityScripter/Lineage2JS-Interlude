import test from 'node:test';
import assert from 'node:assert/strict';
import { indexPartReads } from '../src/assets/part-read-ahead.ts';

const part = (path, offset) => ({path, file: {address: path + '?from=' + offset}});

test('read ahead stays in one package and does not repeat overlapping reads', () => {
    const ground = [0, 100, 200].map(offset => part('ground', offset));
    const tree = [0, 12].map(offset => part('tree', offset));
    const next = indexPartReads([...ground, ...tree]);
    assert.deepEqual(next('missing'), []);
    assert.deepEqual(next(ground[0].file.address), ground.slice(1));
    assert.deepEqual(next(ground[1].file.address), []);
    assert.deepEqual(next(tree[0].file.address), tree.slice(1));
});

test('a late read starts near the requested offset and leaves the rest on demand', () => {
    const parts = Array.from({length: 100}, (_, i) => part('map', i));
    const next = indexPartReads(parts);
    const requested = next(parts[15].file.address);
    assert.ok(requested.length > 0 && requested.length < parts.length - 16);
    assert.deepEqual(requested, parts.slice(16, 16 + requested.length));
    assert.deepEqual(next(parts[15].file.address), []);
});
