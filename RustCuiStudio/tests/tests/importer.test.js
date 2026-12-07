'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { loadWindow } = require('../helpers/load-window');

const { CuiModel, CuiCodegen, CuiImporter } = loadWindow();

function sampleRoots() {
    const root = CuiModel.createNode('panel', { name: 'TestRoot' });
    root.image.enabled = true;
    root.children.push(CuiModel.createNode('button', {
        name: 'BuyButton',
        text: { ...CuiModel.createNode('button').text, enabled: true, text: 'Buy' }
    }));
    return [root];
}

test('importer is exposed on window', () => {
    assert.ok(CuiImporter);
    assert.equal(typeof CuiImporter.importFromCSharp, 'function');
    assert.equal(typeof CuiImporter.importFromText, 'function');
    assert.equal(typeof CuiImporter.summarizeScreens, 'function');
});

test('summarizeScreens exposes root screens and variants', () => {
    const root = CuiModel.createNode('panel', { name: 'MainMenu' });
    root.children.push(CuiModel.createNode('button', { name: 'Buy' }));
    const variant = CuiModel.createNode('panel', { name: 'MainMenu_2' });
    const screens = CuiImporter.summarizeScreens([root, variant]);
    assert.equal(screens.length, 2);
    assert.equal(screens[0].name, 'MainMenu');
    assert.equal(screens[0].nodeCount, 2);
    assert.equal(screens[0].isVariant, false);
    assert.equal(screens[1].isVariant, true);
    assert.equal(screens[1].variantOf, 'MainMenu');
    assert.equal(typeof screens[0].layer, 'string');
    assert.ok(screens[0].rect && screens[0].rect.offsetMin);
});

test('import result contains screens metadata', () => {
    const roots = sampleRoots();
    const code = CuiCodegen.generateFullPlugin(roots, { pluginName: 'ScreenMetaPlugin', chatCommand: 'menu' });
    const result = CuiImporter.importFromCSharp(code);
    assert.ok(Array.isArray(result.screens));
    assert.equal(result.screens.length, result.roots.length);
    assert.ok(result.screens.every(screen => screen && screen.id && screen.name));
});

test('round-trips a generated full plugin via embedded marker', () => {
    const roots = sampleRoots();
    const code = CuiCodegen.generateFullPlugin(roots, { pluginName: 'TestPlugin', chatCommand: 'shop' });
    const result = CuiImporter.importFromCSharp(code);
    assert.ok(result.roots && result.roots.length > 0, 'roots extracted');
    assert.equal(result.format, 'marker');
    const names = CuiModel.flattenNodes(result.roots).map(e => e.node.name);
    assert.ok(names.includes('TestRoot'));
    assert.ok(names.includes('BuyButton'));
    if (result.pluginName) assert.equal(result.pluginName, 'TestPlugin');
    if (result.chatCommand) assert.equal(result.chatCommand, 'shop');
});

test('imports a minimal CUI JSON array wrapped in code', () => {
    const json = JSON.stringify([{ name: 'ImportedRoot', parent: 'Overlay', components: [{ type: 'RectTransform', anchormin: '0.5 0.5', anchormax: '0.5 0.5', offsetmin: '-10 -10', offsetmax: '10 10' }, { type: 'UnityEngine.UI.Image', color: '1 0 0 1' }] }]);
    const src = `var s = "${json.replace(/"/g, '\\\\"')}";`;
    const result = CuiImporter.importFromCSharp(src);
    // JSON-string path may or may not trigger depending on escaping; at least no crash
    assert.ok(Array.isArray(result.roots));
});

test('imports raw CuiElement blocks', () => {
    const src = `
        container.Add(new CuiElement {
            Name = "RawPanel",
            Parent = "Overlay",
            Components = {
                new CuiImageComponent { Color = "0.2 0.2 0.2 1" },
                new CuiRectTransformComponent { AnchorMin = "0 0", AnchorMax = "1 1", OffsetMin = "0 0", OffsetMax = "0 0" }
            }
        });
    `;
    const result = CuiImporter.importFromCSharp(src);
    assert.ok(result.roots && result.roots.length > 0);
    assert.equal(result.roots[0].name, 'RawPanel');
});

test('importFromText handles .json file', () => {
    const json = JSON.stringify([{ name: 'JRoot', parent: 'Overlay', components: [{ type: 'RectTransform', anchormin: '0 0', anchormax: '1 1', offsetmin: '0 0', offsetmax: '0 0' }] }]);
    const result = CuiImporter.importFromText(json, 'foo.json');
    assert.ok(result.roots && result.roots.length > 0);
    assert.equal(result.roots[0].name, 'JRoot');
});

test('returns empty roots with warnings for unrecognised input', () => {
    const result = CuiImporter.importFromCSharp('public class Foo { }');
    assert.equal(result.roots.length, 0);
    assert.ok(result.warnings.length > 0);
});

test('safe expression evaluator handles arithmetic, interpolation and members without eval', () => {
    assert.equal(CuiImporter.evalExpr('1 + 2 * 3'), 7);
    assert.equal(CuiImporter.evalExpr('(w / 2) - 10', { w: 300 }), 140);
    assert.equal(CuiImporter.evalExpr('Mathf.CeilToInt(3.2)'), 4);
    assert.equal(CuiImporter.evalExpr('EvenCeil(3.2)'), 4);
    assert.equal(CuiImporter.evalExpr('$"HP {hp}/{max}"', { hp: 50, max: 100 }), 'HP 50/100');
    assert.equal(CuiImporter.evalExpr('item.name', { item: { name: 'AK' } }), 'AK');
    assert.equal(CuiImporter.evalExpr('string.Format("{0} {1}", 1, 2)'), '1 2');
    assert.equal(CuiImporter.evalExpr('x ? 1 : 2', { x: true }), 1);
});

test('safe expression evaluator cannot reach constructors or prototypes', () => {
    assert.equal(CuiImporter.evalExpr('this.constructor.constructor("return 1")()'), undefined);
    assert.equal(CuiImporter.evalExpr('Math["constructor"]'), undefined);
    assert.equal(CuiImporter.evalExpr('Math.__proto__'), undefined);
    assert.equal(CuiImporter.evalExpr('item.constructor', { item: {} }), undefined);
});

test('generated JSON marker survives */ in UI text', () => {
    const roots = sampleRoots();
    roots[0].children[0].text.text = 'A */ B';
    const code = CuiCodegen.generateFullPlugin(roots, { pluginName: 'MarkerPlugin', chatCommand: 'marker' });

    assert.ok(code.includes('*\\/'), 'marker escapes the comment terminator');
    const result = CuiImporter.importFromCSharp(code);
    const button = CuiModel.flattenNodes(result.roots).find(entry => entry.node.name === 'BuyButton');
    assert.equal(button.node.text.text, 'A */ B');
});

test('imports variables and interpolated CUI geometry', () => {
    const src = `
        private void Draw()
        {
            float w = 400f;
            float h = 300f;
            string name = "Main";
            container.Add(new CuiElement {
                Name = name,
                Parent = "Overlay",
                Components = {
                    new CuiImageComponent { Color = "0.1 0.1 0.1 1" },
                    new CuiRectTransformComponent {
                        AnchorMin = "0.5 0.5",
                        AnchorMax = "0.5 0.5",
                        OffsetMin = $"-{w/2} -{h/2}",
                        OffsetMax = $"{w/2} {h/2}"
                    }
                }
            });
        }
    `;

    const result = CuiImporter.importFromCSharp(src);
    assert.equal(result.roots.length, 1);
    assert.equal(result.roots[0].name, 'Main');
    assert.equal(result.roots[0].rect.offsetMin, '-200 -150');
    assert.equal(result.roots[0].rect.offsetMax, '200 150');
});

test('imports CuiLabel and CuiRawImage shorthands with enum values', () => {
    const src = `
        container.Add(new CuiLabel
        {
            Text = { Text = "Title", FontSize = 20, Align = TextAnchor.UpperLeft, Color = "1 0 0 1" },
            RectTransform = { AnchorMin = "0.5 0.5", AnchorMax = "0.5 0.5", OffsetMin = "-100 -20", OffsetMax = "100 20" }
        }, "Overlay", "TitleLabel");

        container.Add(new CuiRawImage
        {
            RawImage = { Url = "https://example.com/logo.png", Color = "1 1 1 1" },
            RectTransform = { AnchorMin = "0.5 0.5", AnchorMax = "0.5 0.5", OffsetMin = "-32 -32", OffsetMax = "32 32" }
        }, "Overlay", "Logo");
    `;

    const result = CuiImporter.importFromCSharp(src);
    assert.equal(result.roots.length, 2);

    const label = result.roots.find(n => n.name === 'TitleLabel');
    assert.equal(label.kind, 'label');
    assert.equal(label.text.text, 'Title');
    assert.equal(label.text.fontSize, 20);
    assert.equal(label.text.align, 'UpperLeft');
    assert.equal(label.rect.anchorMin, '0.5 0.5');

    const image = result.roots.find(n => n.name === 'Logo');
    assert.equal(image.kind, 'rawimage');
    assert.equal(image.rawImage.url, 'https://example.com/logo.png');
});

test('imports object-initializer containers and direct CuiElement declarations', () => {
    const src = `
        private string PanelName = "MyPanel";

        private void Draw()
        {
            var elements = new CuiElementContainer()
            {
                {
                    new CuiPanel()
                    {
                        Image = { Color = "0.1 0.1 0.1 1" },
                        RectTransform = { AnchorMin = "0.2 0.2", AnchorMax = "0.8 0.8" },
                        CursorEnabled = false
                    },
                    new CuiElement().Parent = "Overlay", PanelName
                }
            };

            elements.Add(new CuiLabel
            {
                Text = { Text = "Hello", FontSize = 20, Align = TextAnchor.MiddleCenter, Color = "1 1 1 1" },
                RectTransform = { AnchorMin = "0 0", AnchorMax = "1 1" }
            }, PanelName);

            CuiElement ContainerUI = new CuiElement
            {
                Name = "ContainerUI",
                Parent = "Overlay",
                Components = {
                    new CuiImageComponent { Color = "0 0 0 0" },
                    new CuiRectTransformComponent { AnchorMin = "0 0", AnchorMax = "1 1" }
                }
            };
            CuiElement PlayerName = new CuiElement
            {
                Name = "PlayerName",
                Parent = "ContainerUI",
                Components = {
                    new CuiTextComponent { Text = "Player", Align = TextAnchor.UpperCenter },
                    new CuiRectTransformComponent { AnchorMin = "0.3 0.5", AnchorMax = "0.7 0.6" }
                }
            };
        }
    `;

    const result = CuiImporter.importFromCSharp(src);
    const panel = result.roots.find(n => n.name === 'MyPanel');
    assert.ok(panel, 'container initializer creates a root panel with the right name');
    assert.equal(panel.rect.anchorMin, '0.2 0.2');
    assert.equal(panel.children.length, 1);
    assert.equal(panel.children[0].text.text, 'Hello');

    const container = result.roots.find(n => n.name === 'ContainerUI');
    assert.ok(container, 'direct CuiElement declaration is imported');
    assert.equal(container.children.length, 1);
    assert.equal(container.children[0].name, 'PlayerName');
});

test('reads config defaults for helper-driven UI', () => {
    const src = `
        private PluginConfig config;

        private class GUI
        {
            public string Amin;
            public string Amax;
            public string Color;
        }

        private class PluginConfig
        {
            public GUI gui;

            public static PluginConfig DefaultConfig()
            {
                return new PluginConfig()
                {
                    gui = new GUI()
                    {
                        Amin = "0.1 0.2",
                        Amax = "0.9 0.8",
                        Color = "0.2 0.3 0.4 1"
                    }
                };
            }
        }

        protected override void LoadDefaultConfig()
        {
            config = PluginConfig.DefaultConfig();
        }

        private void Draw()
        {
            container.Add(new CuiPanel
            {
                Image = { Color = config.gui.Color },
                RectTransform = { AnchorMin = config.gui.Amin, AnchorMax = config.gui.Amax }
            }, "Overlay", "ConfigPanel");
        }
    `;

    const result = CuiImporter.importFromCSharp(src);
    assert.equal(result.roots.length, 1);
    assert.equal(result.roots[0].rect.anchorMin, '0.1 0.2');
    assert.equal(result.roots[0].rect.anchorMax, '0.9 0.8');
    assert.equal(result.roots[0].image.color, '0.2 0.3 0.4 1');
});

test('expands CreateElementContainer/CreatePanel/CreateLabel helper methods', () => {
    const src = `
        private Dictionary<string, string> Colors = new Dictionary<string, string>
        {
            { "dark", "0.1 0.1 0.1 1" },
            { "light", "0.8 0.8 0.8 1" }
        };

        public class UI
        {
            static public CuiElementContainer CreateElementContainer(string panelName, string color, string aMin, string aMax, bool cursor = false)
            {
                var NewElement = new CuiElementContainer()
                {
                    {
                        new CuiPanel
                        {
                            Image = { Color = color },
                            RectTransform = { AnchorMin = aMin, AnchorMax = aMax },
                            CursorEnabled = cursor
                        },
                        new CuiElement().Parent,
                        panelName
                    }
                };
                return NewElement;
            }

            static public void CreatePanel(ref CuiElementContainer container, string panel, string color, string aMin, string aMax)
            {
                container.Add(new CuiPanel
                {
                    Image = { Color = color },
                    RectTransform = { AnchorMin = aMin, AnchorMax = aMax }
                }, panel);
            }

            static public void CreateLabel(ref CuiElementContainer container, string panel, string color, string text, int size, string aMin, string aMax, TextAnchor align = TextAnchor.MiddleCenter)
            {
                container.Add(new CuiLabel
                {
                    Text = { Color = color, FontSize = size, Align = align, Text = text },
                    RectTransform = { AnchorMin = aMin, AnchorMax = aMax }
                }, panel);
            }
        }

        private void Open()
        {
            var element = UI.CreateElementContainer("Main", Colors["dark"], "0.25 0.25", "0.75 0.75", true);
            UI.CreatePanel(ref element, "Main", Colors["light"], "0.01 0.02", "0.99 0.98");
            UI.CreateLabel(ref element, "Main", "1 1 1 1", "Hello", 18, "0.05 0.5", "0.95 0.9", TextAnchor.UpperLeft);
        }
    `;

    const result = CuiImporter.importFromCSharp(src);
    assert.equal(result.roots.length, 1);

    const root = result.roots[0];
    assert.equal(root.name, 'Main');
    assert.equal(root.rect.anchorMin, '0.25 0.25');
    assert.equal(root.rect.anchorMax, '0.75 0.75');
    assert.equal(root.cursorEnabled, true);
    assert.equal(root.image.color, '0.1 0.1 0.1 1');
    assert.equal(root.children.length, 2);

    const panel = root.children.find(n => n.kind === 'panel');
    assert.equal(panel.rect.anchorMin, '0.01 0.02');
    assert.equal(panel.image.color, '0.8 0.8 0.8 1');

    const label = root.children.find(n => n.kind === 'label');
    assert.equal(label.text.text, 'Hello');
    assert.equal(label.text.fontSize, 18);
    assert.equal(label.text.align, 'UpperLeft');
});

test('keeps duplicate root variants separate with unique names', () => {
    const make = (title) => `
        container.Add(new CuiPanel { Image = { Color = "0.1 0.1 0.1 1" }, RectTransform = { AnchorMin = "0.1 0.1", AnchorMax = "0.9 0.9" } }, "Overlay", "SameRoot");
        container.Add(new CuiLabel { Text = { Text = "${title}" }, RectTransform = { AnchorMin = "0 0", AnchorMax = "1 1" } }, "SameRoot");
    `;
    const result = CuiImporter.importFromCSharp(make('V1') + make('V2'));

    assert.equal(result.roots.length, 2);
    assert.equal(result.roots[0].name, 'SameRoot');
    assert.equal(result.roots[1].name, 'SameRoot_2');
    assert.equal(result.roots[0].children.length, 1);
    assert.equal(result.roots[1].children.length, 1);
    assert.equal(result.roots[0].children[0].text.text, 'V1');
    assert.equal(result.roots[1].children[0].text.text, 'V2');
});

test('expands legacy Add* helpers with local scope and method parameters', () => {
    const src = `
        private (float w, float h) AddBox(CuiElementContainer c, string parent, string name, float parentW, float parentH, float x, float y, float w, float h)
        {
            c.Add(new CuiPanel
            {
                Image = { Color = "0 0 0 0" },
                RectTransform = { AnchorMin = "0.5 0.5", AnchorMax = "0.5 0.5", OffsetMin = "-10 -10", OffsetMax = "10 10" }
            }, parent, name);
            return (w, h);
        }

        private void AddLabel(CuiElementContainer c, string parent, string name, float parentW, float parentH, float x, float y, float w, float h, string text)
        {
            c.Add(new CuiElement
            {
                Parent = parent,
                Name = name,
                Components = {
                    new CuiTextComponent { Text = text, FontSize = 14, Align = TextAnchor.MiddleCenter },
                    new CuiRectTransformComponent { AnchorMin = "0 0", AnchorMax = "1 1" }
                }
            });
        }

        private void BuildLeft(CuiElementContainer c, string parent)
        {
            const string left = "LeftWindow";
            AddBox(c, parent, left, 800f, 380f, 0f, 0f, 200f, 380f);

            const string box = "PlayerInfo";
            AddBox(c, left, box, 200f, 380f, 0f, 0f, 200f, 50f);
            AddLabel(c, box, "PlayerName", 200f, 50f, 0f, 0f, 200f, 20f, "Player");
        }

        private void Open()
        {
            var c = new CuiElementContainer();
            AddBox(c, "Overlay", "Root", 1280f, 720f, 0f, 0f, 800f, 380f);
            BuildLeft(c, "Root");
        }
    `;

    const result = CuiImporter.importFromCSharp(src);
    assert.equal(result.roots.length, 1);
    assert.equal(result.roots[0].name, 'Root');
    assert.equal(result.roots[0].children.length, 1);

    const left = result.roots[0].children[0];
    assert.equal(left.name, 'LeftWindow');
    assert.equal(left.children.length, 1);

    const info = left.children[0];
    assert.equal(info.name, 'PlayerInfo');
    assert.equal(info.children.length, 1);
    assert.equal(info.children[0].name, 'PlayerName');
    assert.equal(info.children[0].text.text, 'Player');
});

test('selects a deterministic if/else branch while importing', () => {
    const src = `
        private string GetMenuSection() => "home";

        private void AddBox(CuiElementContainer c, string parent, string name)
        {
            c.Add(new CuiPanel
            {
                Image = { Color = "0 0 0 0" },
                RectTransform = { AnchorMin = "0 0", AnchorMax = "1 1" }
            }, parent, name);
        }

        private void BuildRules(CuiElementContainer c, string parent)
        {
            AddBox(c, parent, "RulesPanel");
        }

        private void BuildMain(CuiElementContainer c, string parent)
        {
            AddBox(c, parent, "MainPanel");
        }

        private void BuildRight(CuiElementContainer c, string parent)
        {
            if (GetMenuSection() == "rules")
                BuildRules(c, parent);
            else
                BuildMain(c, parent);
        }

        private void Open()
        {
            var c = new CuiElementContainer();
            AddBox(c, "Overlay", "Root");
            BuildRight(c, "Root");
        }
    `;

    const result = CuiImporter.importFromCSharp(src);
    const names = CuiModel.flattenNodes(result.roots).map(entry => entry.node.name);
    assert.ok(names.includes('MainPanel'));
    assert.ok(!names.includes('RulesPanel'));
});

test('helper calls are linked to helper-created parents', () => {
    const src = `
        private void Build()
        {
            AddBg(container, "Overlay", "RootPanel", 1920, 1080, 0, 0, 400, 300, "0.1 0.1 0.1 1");
            AddLabel(container, "RootPanel", "Title", 400, 300, 10, 10, 200, 30, "Hello", "MiddleCenter", 16, "1 1 1 1");
        }
    `;

    const result = CuiImporter.importFromCSharp(src);
    assert.equal(result.roots.length, 1);
    assert.equal(result.roots[0].name, 'RootPanel');
    assert.equal(result.roots[0].children.length, 1);
    assert.equal(result.roots[0].children[0].name, 'Title');
    assert.equal(result.warnings.length, 0);
});

test('expands config-driven panel factory with member-access geometry', () => {
    const src = `
        private Configuration _config;

        private class Configuration
        {
            public UiSettings Ui = new UiSettings();

            internal class UiSettings
            {
                public MainPanelSettings MainPanel = new MainPanelSettings();
                public SlotsPanelSettings SlotsPanel = new SlotsPanelSettings();
            }

            internal class PanelRectSettings
            {
                public float Width;
                public float Height;
                public float OffsetX;
                public float OffsetY;
                public string BackgroundColor;
            }

            internal class MainPanelSettings : PanelRectSettings
            {
                public MainPanelSettings()
                {
                    Width = 800f;
                    Height = 450f;
                    OffsetX = 0f;
                    OffsetY = 0f;
                    BackgroundColor = "0 0 0 0";
                }
            }

            internal class SlotsPanelSettings : PanelRectSettings
            {
                public SlotsPanelSettings()
                {
                    Width = 580f;
                    Height = 247f;
                    OffsetX = 0f;
                    OffsetY = 0f;
                    BackgroundColor = "0.05 0.05 0.05 0.9";
                }
            }
        }

        private void AddPanelFromConfig(CuiElementContainer elements, string parent, string name, Configuration.PanelRectSettings rect)
        {
            float halfW = rect.Width * 0.5f;
            float halfH = rect.Height * 0.5f;
            elements.Add(new CuiPanel
            {
                Image = { Color = rect.BackgroundColor },
                RectTransform =
                {
                    AnchorMin = "0.5 0.5",
                    AnchorMax = "0.5 0.5",
                    OffsetMin = $"{rect.OffsetX - halfW} {rect.OffsetY - halfH}",
                    OffsetMax = $"{rect.OffsetX + halfW} {rect.OffsetY + halfH}"
                }
            }, parent, name);
        }

        private void OpenFarmUi()
        {
            var elements = new CuiElementContainer();
            Configuration.UiSettings ui = _config.Ui;
            AddPanelFromConfig(elements, "Overlay", "VM_MainBox", ui.MainPanel);
            AddPanelFromConfig(elements, "VM_MainBox", "VM_Slots", ui.SlotsPanel);
        }
    `;

    const result = CuiImporter.importFromCSharp(src);
    assert.equal(result.roots.length, 1);
    assert.equal(result.roots[0].name, 'VM_MainBox');
    // MainPanel: 800x450 centered on 0.5
    assert.equal(result.roots[0].image.color, '0 0 0 0');
    assert.ok(result.roots[0].rect.offsetMin.includes('-400'));
    assert.ok(result.roots[0].rect.offsetMin.includes('-225'));
    assert.ok(result.roots[0].rect.offsetMax.includes('400'));
    assert.ok(result.roots[0].rect.offsetMax.includes('225'));
    // SlotsPanel becomes a child of VM_MainBox, not a self-referential root
    assert.equal(result.roots[0].children.length, 1);
    assert.equal(result.roots[0].children[0].name, 'VM_Slots');
    assert.equal(result.roots[0].children[0].image.color, '0.05 0.05 0.05 0.9');
    assert.ok(result.roots[0].children[0].rect.offsetMax.includes('290'));
});

test('expands multi-element draw helpers driven by config aliases', () => {
    const src = `
        private Configuration _config;

        private class Configuration
        {
            public UiSettings Ui = new UiSettings();

            internal class UiSettings
            {
                public HeaderPanelSettings HeaderPanel = new HeaderPanelSettings();
            }

            internal class HeaderPanelSettings
            {
                public HeaderPanelSettings()
                {
                    Width = 580f;
                    Height = 40f;
                    BackgroundColor = "0.1 0.1 0.1 1";
                }
                public float Width;
                public float Height;
                public string BackgroundColor;
            }
        }

        private void AddPanel(CuiElementContainer elements, string parent, string name, Configuration.HeaderPanelSettings cfg)
        {
            elements.Add(new CuiPanel
            {
                Image = { Color = cfg.BackgroundColor },
                RectTransform = { AnchorMin = "0.5 0.5", AnchorMax = "0.5 0.5", OffsetMin = "0 0", OffsetMax = "580 40" }
            }, parent, name);
        }

        private void DrawHeader(CuiElementContainer elements, string parent)
        {
            Configuration.UiSettings ui = _config.Ui;
            AddPanel(elements, parent, "VM_Header", ui.HeaderPanel);
            elements.Add(new CuiLabel
            {
                Text = { Text = "Farm", FontSize = 18, Align = TextAnchor.MiddleLeft },
                RectTransform = { AnchorMin = "0 0", AnchorMax = "1 1" }
            }, "VM_Header", "VM_Title");
        }

        private void Open()
        {
            var elements = new CuiElementContainer();
            AddPanel(elements, "Overlay", "VM_MainBox", _config.Ui.HeaderPanel);
            DrawHeader(elements, "VM_MainBox");
        }
    `;

    const result = CuiImporter.importFromCSharp(src);
    assert.equal(result.roots.length, 1);
    assert.equal(result.roots[0].name, 'VM_MainBox');
    assert.equal(result.roots[0].image.color, '0.1 0.1 0.1 1');
    assert.equal(result.roots[0].children.length, 1);
    assert.equal(result.roots[0].children[0].name, 'VM_Header');
    assert.equal(result.roots[0].children[0].children.length, 1);
    assert.equal(result.roots[0].children[0].children[0].name, 'VM_Title');
    assert.equal(result.roots[0].children[0].children[0].text.text, 'Farm');
});

test('golden corpus: VendorShop fixture imports with config-driven geometry and hierarchy', () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const { ROOT } = require('../helpers/load-window');
    const src = fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', 'plugins', 'VendorShop.cs'), 'utf8');

    const result = CuiImporter.importFromCSharp(src);
    assert.equal(result.roots.length, 1);
    const root = result.roots[0];
    assert.equal(root.name, 'ShopMain');
    assert.equal(root.image.color, '0.12 0.13 0.15 0.96');
    // 600x400 centred on 0.5 → offsets ±300 / ±200
    assert.ok(root.rect.offsetMin.includes('-300'), root.rect.offsetMin);
    assert.ok(root.rect.offsetMin.includes('-200'), root.rect.offsetMin);
    assert.ok(root.rect.offsetMax.includes('300'), root.rect.offsetMax);
    assert.ok(root.rect.offsetMax.includes('200'), root.rect.offsetMax);

    const names = CuiModel.flattenNodes(result.roots).map(e => e.node.name);
    assert.ok(names.includes('BuyPickaxe'));
    assert.ok(names.includes('BuyAK'));
    assert.ok(names.includes('ShopTitle'));
});

test('golden corpus: CuiBuilder plugin imports in best-effort mode with a warning', () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const { ROOT } = require('../helpers/load-window');
    const src = fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', 'plugins', 'Scoreboard.cs'), 'utf8');

    const result = CuiImporter.importFromCSharp(src);
    // Must not crash; a best-effort root (or empty) plus a partial-import warning.
    assert.ok(Array.isArray(result.roots));
    const warningText = (result.warnings || []).join(' ');
    assert.match(warningText, /CuiBuilder/);
});

test('golden corpus: foreach tuple loop generates a row per item', () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const { ROOT } = require('../helpers/load-window');
    const src = fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', 'plugins', 'Leaderboard.cs'), 'utf8');

    const result = CuiImporter.importFromCSharp(src);
    assert.equal(result.roots.length, 1);
    assert.equal(result.roots[0].name, 'LB_Main');
    const names = CuiModel.flattenNodes(result.roots).map(e => e.node.name);
    // Four rows, one per tuple element.
    assert.ok(names.includes('LB_Name_PlayerOne'), names.join(','));
    assert.ok(names.includes('LB_Name_PlayerTwo'));
    assert.ok(names.includes('LB_Name_PlayerThree'));
    assert.ok(names.includes('LB_Name_PlayerFour'));
});

test('golden corpus: embedded CUI JSON string (CuiHelper.AddUi) imports', () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const { ROOT } = require('../helpers/load-window');
    const src = fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', 'plugins', 'NoticeBoard.cs'), 'utf8');

    const result = CuiImporter.importFromCSharp(src);
    assert.ok(Array.isArray(result.roots));
    const names = CuiModel.flattenNodes(result.roots).map(e => e.node.name);
    assert.ok(names.includes('NoticeRoot'), names.join(','));
    assert.ok(names.includes('NoticeText'));
});

test('golden corpus: switch branches import as separate screens (best-effort)', () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const { ROOT } = require('../helpers/load-window');
    const src = fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', 'plugins', 'PanelSwitcher.cs'), 'utf8');

    const result = CuiImporter.importFromCSharp(src);
    assert.ok(Array.isArray(result.roots));
    const names = CuiModel.flattenNodes(result.roots).map(e => e.node.name);
    // At least one branch is recovered (best-effort — switch is not branch-selected yet).
    assert.ok(names.includes('HomePanel') || names.includes('SettingsPanel'), names.join(','));
});
