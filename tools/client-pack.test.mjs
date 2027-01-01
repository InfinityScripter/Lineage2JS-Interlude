// node --test tools/client-pack.test.mjs (Node 22.18+)
import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareClientPack, readClientPack } from '../src/assets/client-pack.ts';

const paths = [
    'system/Core.u', 'system/Engine.u', 'system/Window.dll', 'system/NWindow.dll',
    'system/l2.ini', 'system/user.ini', 'system/ttfontinfo.ini', 'system/Localization.ini',
    'animations/Pawn.ukx', 'maps/Test.unr', 'staticmeshes/Village.usx', 'systextures/Button.utx', 'textures/Лес.utx'
];

function file(path, data = path) {
    const file = new File([data], path.split('/').pop(), { lastModified: 15000 });
    Object.defineProperty(file, 'webkitRelativePath', { value: 'Game/' + path });
    return file;
}

const source = paths.map(path => file(path));

test('preserves local game data and ignores unrelated files', async () => {
    const pack = prepareClientPack([...source, file('system/report.log'), file('system/Account.ini'), file('system/Option.ini'), file('Notes.txt'), file('system/helper.exe')]);
    const files = await readClientPack(pack);
    assert.deepEqual(files.map(([path]) => path), paths);
    for (const [path, part] of files) {
        assert.equal(await part.text(), path);
        assert.equal(part.name, path.split('/').pop());
        assert.equal(part.lastModified, 15000);
    }
});

test('rejects missing, empty and ambiguous game data', () => {
    assert.throws(() => prepareClientPack(source.slice(1)), /core\.u/);
    assert.throws(() => prepareClientPack([file(paths[0], ''), ...source.slice(1)]), /Invalid|Incomplete/);
    assert.throws(() => prepareClientPack([...source, file('System/core.U')]), /Invalid/);
    assert.throws(() => prepareClientPack([...source, file('maps/bad:zone.unr')]), /Invalid/);
});

test('rejects a corrupt index or length and can reopen the original', async () => {
    const good = prepareClientPack(source);
    for (const bad of [good.slice(0, 7), good.slice(0, -1), new Blob([good, 'x']),
        new Blob([good.slice(0, 4), new Uint8Array([255, 255, 255, 255])]),
        new Blob([good.slice(0, 8), '!', good.slice(9)])]) {
        await assert.rejects(readClientPack(bad), /Invalid client pack/);
    }
    assert.equal((await readClientPack(good)).length, source.length);
});
