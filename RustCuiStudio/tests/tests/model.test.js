'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { loadWindow } = require('../helpers/load-window');

const { CuiModel, CuiAnalyzer } = loadWindow();

// Objects built inside the VM have foreign prototypes; compare plain copies.
const plain = value => JSON.parse(JSON.stringify(value));

test('analyzer flags tiny fonts and text overflow', () => {
    const root = CuiModel.createNode('panel', { name: 'Root' });
    const label = CuiModel.createNode('label', {
        name: 'TinyLabel',
        text: { ...CuiModel.createNode('label').text, enabled: true, text: 'A very long text that overflows', fontSize: 8 }
    });
    label.rect.anchorMin = '0 0';
    label.rect.anchorMax = '0 0';
    label.rect.offsetMin = '0 0';
    label.rect.offsetMax = '30 20';
    root.children.push(label);

    const analysis = CuiAnalyzer.analyzeTree([root], 1920, 1080);
    const texts = analysis.warnings.map(w => w.text).join(' | ');
    assert.match(texts, /Мелкий шрифт/);
    assert.match(texts, /может не поместиться/);
});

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

test('template catalog exposes 16 starter templates that all build valid geometry', () => {
    const catalog = CuiModel.getTemplateCatalog();
    assert.ok(Array.isArray(catalog));
    assert.equal(catalog.length, 16);
    assert.ok(catalog.every(t => t.key && t.title && t.category));

    const keys = catalog.map(t => t.key);
    assert.equal(new Set(keys).size, 16, 'template keys are unique');

    for (const key of keys) {
        const roots = CuiModel.createTemplate(key);
        assert.ok(Array.isArray(roots), `${key}: returns an array`);
        assert.ok(roots.length >= 1, `${key}: produces at least one root`);
        assert.ok(roots[0].name, `${key}: root has a name`);

        for (const entry of CuiModel.flattenNodes(roots)) {
            const n = entry.node;
            const off = `${n.rect.offsetMin} ${n.rect.offsetMax} ${n.rect.anchorMin} ${n.rect.anchorMax}`;
            assert.ok(!/NaN|undefined|null/.test(off), `${key}:${n.name} has valid geometry (${off})`);
        }
    }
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
