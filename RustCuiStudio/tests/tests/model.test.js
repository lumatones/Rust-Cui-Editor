'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { loadWindow } = require('../helpers/load-window');

const { CuiModel } = loadWindow();

// Objects built inside the VM have foreign prototypes; compare plain copies.
const plain = value => JSON.parse(JSON.stringify(value));

test('rectToPixels maps a stretched header to a top-down box', () => {
    const box = CuiModel.rectToPixels({
        anchorMin: '0 1',
        anchorMax: '1 1',
        offsetMin: '0 -60',
        offsetMax: '0 0'
    }, 100, 100);

    assert.deepEqual(plain(box), { x: 0, y: 0, w: 100, h: 60 });
});

test('rectToPixels maps a centered 20x20 element', () => {
    const box = CuiModel.rectToPixels({
        anchorMin: '0.5 0.5',
        anchorMax: '0.5 0.5',
        offsetMin: '-10 -10',
        offsetMax: '10 10'
    }, 100, 100);

    assert.deepEqual(plain(box), { x: 40, y: 40, w: 20, h: 20 });
});

test('pixelsToOffsets is the inverse of rectToPixels', () => {
    const anchors = { anchorMin: '0.5 0.5', anchorMax: '0.5 0.5' };
    const offsets = CuiModel.pixelsToOffsets({ x: 40, y: 40, w: 20, h: 20 }, anchors.anchorMin, anchors.anchorMax, 100, 100);

    assert.equal(offsets.offsetMin, '-10 -10');
    assert.equal(offsets.offsetMax, '10 10');

    const roundTrip = CuiModel.rectToPixels({ ...anchors, ...offsets }, 100, 100);
    assert.deepEqual(plain(roundTrip), { x: 40, y: 40, w: 20, h: 20 });
});

test('pixelsToAnchorsOnly keeps the box when offsets are zero', () => {
    const converted = CuiModel.pixelsToAnchorsOnly({ x: 25, y: 10, w: 50, h: 20 }, 100, 100);
    const roundTrip = CuiModel.rectToPixels(converted, 100, 100);

    assert.deepEqual(plain(roundTrip), { x: 25, y: 10, w: 50, h: 20 });
});

test('createNode produces the default component blocks for a button', () => {
    const node = CuiModel.createNode('button');

    assert.ok(node.id);
    assert.equal(node.children.length, 0);
    assert.equal(node.button.enabled, true);
    assert.equal(typeof node.rect.anchorMin, 'string');
});

test('shop template keeps its header and close button', () => {
    const roots = CuiModel.createTemplate('shop');

    assert.equal(roots.length, 1);
    assert.equal(roots[0].name, 'ShopMain');

    const names = CuiModel.flattenNodes(roots).map(entry => entry.node.name);
    assert.ok(names.includes('Header'));
    assert.ok(names.includes('CloseBtn'));
});

test('importFromRustJson restores a minimal CuiElement list', () => {
    const json = JSON.stringify([
        {
            name: 'ImportedRoot',
            parent: 'Overlay',
            components: [
                {
                    type: 'RectTransform',
                    anchormin: '0.5 0.5',
                    anchormax: '0.5 0.5',
                    offsetmin: '-100 -50',
                    offsetmax: '100 50'
                },
                { type: 'UnityEngine.UI.Image', color: '0.1 0.1 0.1 1' }
            ]
        }
    ]);

    const roots = CuiModel.importFromRustJson(json);

    assert.equal(roots.length, 1);
    assert.equal(roots[0].name, 'ImportedRoot');
    assert.equal(roots[0].kind, 'panel');
    assert.equal(roots[0].rect.offsetMin, '-100 -50');
});
