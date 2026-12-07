'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { loadWindow } = require('../helpers/load-window');

const { CuiModel, CuiCodegen } = loadWindow();

function sampleRoots() {
    const root = CuiModel.createNode('panel', { name: 'TestRoot' });
    root.image.enabled = true;
    root.children.push(CuiModel.createNode('button', {
        name: 'BuyButton',
        text: { ...CuiModel.createNode('button').text, enabled: true, text: 'Buy' }
    }));
    return [root];
}

test('generateJson emits a parseable CuiElement array', () => {
    const roots = sampleRoots();
    const json = CuiCodegen.generateJson(roots);
    const parsed = JSON.parse(json);

    assert.ok(Array.isArray(parsed));
    assert.ok(parsed.some(entry => entry.name === 'TestRoot'));
    assert.ok(parsed.some(entry => entry.name === 'BuyButton'));

    // Button text is emitted as a named child element, as Rust's CuiHelper.FromJson requires.
    const buttonText = parsed.find(entry => entry.parent === 'BuyButton');
    assert.ok(buttonText, 'button emits a child text element');
    assert.ok(buttonText.name, 'button text child has a unique name');
    assert.ok(parsed.filter(entry => entry.name === buttonText.name).length === 1, 'text child name is unique');
});

test('generateCuiBuilder produces a non-empty builder body', () => {
    const code = CuiCodegen.generateCuiBuilder(sampleRoots(), 3);

    assert.equal(typeof code, 'string');
    assert.ok(code.length > 0);
    assert.match(code, /TestRoot|BuyButton/);
});

test('generateFullPlugin keeps the plugin name and chat command', () => {
    const code = CuiCodegen.generateFullPlugin(sampleRoots(), {
        pluginName: 'TestPlugin',
        chatCommand: 'shop',
        useCuiBuilder: true
    });

    assert.match(code, /class TestPlugin/);
    assert.match(code, /"shop"/);
    assert.match(code, /CuiHelper\.AddUi/);
});

test('generateCarbon emits a CarbonPlugin with LUI fluent calls', () => {
    const code = CuiCodegen.generateCarbon(sampleRoots(), {
        pluginName: 'TestPlugin',
        chatCommand: 'shop'
    });

    assert.match(code, /class TestPlugin : CarbonPlugin/);
    assert.match(code, /using CUI cui = new CUI\(CuiHandler\)/);
    assert.match(code, /cui\.v2\.CreateParent\(CUI\.ClientPanels\./);
    assert.match(code, /cui\.v2\.CreateButton\(/);
    assert.match(code, /cui\.v2\.SendUi\(player\)/);
    assert.match(code, /"shop"/);
});

test('generateCarbon emits ImageDatabaseModule registration when assets or imageLibKey are present', () => {
    const roots = sampleRoots();
    const img = CuiModel.createNode('rawImage', { name: 'LogoImg' });
    img.rawImage.enabled = true;
    img.rawImage.imageLibKey = 'shop_logo';
    roots[0].children.push(img);

    const code = CuiCodegen.generateCarbon(roots, {
        pluginName: 'ShopWithDb',
        chatCommand: 'shop',
        customImages: [
            { key: 'shop_logo', url: 'https://example.com/logo.png' },
            { key: 'badge', base64: 'AQID' }
        ]
    });

    assert.match(code, /using Carbon\.Modules;/);
    assert.match(code, /ImageDatabaseModule _imageDb;/);
    assert.match(code, /BaseModule\.GetModule<ImageDatabaseModule>\(\)/);
    assert.match(code, /_imageDb\.Queue\(false, new Dictionary<string, string>/);
    assert.match(code, /\["shop_logo"\] = "https:\/\/example\.com\/logo\.png"/);
    assert.match(code, /_imageDb\.AddImage\("badge", Convert\.FromBase64String\("AQID"\)\);/);
    assert.match(code, /cui\.v2\.CreateImageFromDb\(.*"shop_logo"/);
});

test('patchExistingPlugin replaces UI regions while preserving custom hooks', () => {
    const existing = `using Oxide.Game.Rust.Cui;

namespace Oxide.Plugins
{
    public class MyPlugin : RustPlugin
    {
        #region Constants
        private const string UI_MAIN = "OldRoot";
        #endregion

        private void CustomHelper() { /* keep me */ }

        #region UI Rendering
        private void ShowUI(BasePlayer player) { }
        #endregion
    }
}
`;
    const res = CuiCodegen.patchExistingPlugin(existing, sampleRoots(), {
        pluginName: 'MyPlugin',
        chatCommand: 'menu'
    });

    assert.equal(res.patched, true);
    assert.ok(res.replacedRegions.includes('Constants'));
    assert.ok(res.replacedRegions.includes('UI Rendering'));
    assert.match(res.code, /CustomHelper\(\) \{ \/\* keep me \*\/ \}/);
    assert.match(res.code, /TestRoot/);
    assert.match(res.code, /RUST_CUI_STUDIO_JSON/);

    const missing = CuiCodegen.patchExistingPlugin('public class Plain {}', sampleRoots(), {});
    assert.equal(missing.patched, false);
});
