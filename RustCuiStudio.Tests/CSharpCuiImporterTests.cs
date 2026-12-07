using System.Text.Json;
using RustCuiStudio;
using Xunit;

namespace RustCuiStudio.Tests;

public class CSharpCuiImporterTests
{
    private static string ReadFixture(string name)
    {
        var path = Path.Combine(AppContext.BaseDirectory, "..", "..", "..", "..",
            "RustCuiStudio", "tests", "fixtures", "plugins", name);
        return File.ReadAllText(path);
    }

    [Fact]
    public void Import_extracts_raw_panels_and_labels()
    {
        const string src = """
            using UnityEngine;
            class Demo {
                void Draw() {
                    var c = new CuiElementContainer();
                    c.Add(new CuiPanel {
                        Image = { Color = "0.1 0.1 0.1 1" },
                        RectTransform = { AnchorMin = "0.5 0.5", AnchorMax = "0.5 0.5", OffsetMin = "-100 -50", OffsetMax = "100 50" }
                    }, "Overlay", "Main");
                    c.Add(new CuiLabel {
                        Text = { Text = "Hi", FontSize = 18, Align = TextAnchor.MiddleCenter },
                        RectTransform = { AnchorMin = "0 0", AnchorMax = "1 1" }
                    }, "Main", "Title");
                }
            }
            """;

        var json = CSharpCuiImporter.Import(src);
        using var doc = JsonDocument.Parse(json);
        var elements = doc.RootElement.GetProperty("elements");
        Assert.Equal(2, elements.GetArrayLength());

        var first = elements[0];
        Assert.Equal("Main", first.GetProperty("name").GetString());
        Assert.Equal("Overlay", first.GetProperty("parent").GetString());
        var comps = first.GetProperty("components");
        var rect = comps.EnumerateArray().First(c => c.GetProperty("type").GetString() == "RectTransform");
        Assert.Equal("-100 -50", rect.GetProperty("offsetmin").GetString());

        var second = elements[1];
        Assert.Equal("Title", second.GetProperty("name").GetString());
        Assert.Equal("Main", second.GetProperty("parent").GetString());
    }

    [Fact]
    public void Import_handles_Components_block_style()
    {
        const string src = """
            class Demo {
                void Draw() {
                    container.Add(new CuiElement {
                        Name = "RawPanel",
                        Parent = "Overlay",
                        Components = {
                            new CuiImageComponent { Color = "0.2 0.2 0.2 1" },
                            new CuiRectTransformComponent { AnchorMin = "0 0", AnchorMax = "1 1", OffsetMin = "0 0", OffsetMax = "0 0" }
                        }
                    });
                }
            }
            """;

        var json = CSharpCuiImporter.Import(src);
        using var doc = JsonDocument.Parse(json);
        var elements = doc.RootElement.GetProperty("elements");
        Assert.Equal(1, elements.GetArrayLength());
        Assert.Equal("RawPanel", elements[0].GetProperty("name").GetString());
        var comps = elements[0].GetProperty("components");
        var types = comps.EnumerateArray().Select(c => c.GetProperty("type").GetString()).ToArray();
        Assert.Contains("UnityEngine.UI.Image", types);
        Assert.Contains("RectTransform", types);
    }

    [Fact]
    public void Import_resolves_const_and_local_variables()
    {
        const string src = """
            class Demo {
                private const string PanelColor = "0.3 0.3 0.3 1";
                private const string PanelName = "ConfigPanel";

                void Draw() {
                    string anchor = "0.5 0.5";
                    var c = new CuiElementContainer();
                    c.Add(new CuiPanel {
                        Image = { Color = PanelColor },
                        RectTransform = { AnchorMin = anchor, AnchorMax = "0.5 0.5", OffsetMin = "-50 -50", OffsetMax = "50 50" }
                    }, "Overlay", PanelName);
                }
            }
            """;

        var json = CSharpCuiImporter.Import(src);
        using var doc = JsonDocument.Parse(json);
        var elements = doc.RootElement.GetProperty("elements");
        Assert.Equal(1, elements.GetArrayLength());

        var el = elements[0];
        Assert.Equal("ConfigPanel", el.GetProperty("name").GetString());
        var comps = el.GetProperty("components");
        var img = comps.EnumerateArray().First(c => c.GetProperty("type").GetString() == "UnityEngine.UI.Image");
        Assert.Equal("0.3 0.3 0.3 1", img.GetProperty("color").GetString());
        var rect = comps.EnumerateArray().First(c => c.GetProperty("type").GetString() == "RectTransform");
        Assert.Equal("0.5 0.5", rect.GetProperty("anchormin").GetString());
    }

    [Fact]
    public void Import_resolves_config_object_member_chains()
    {
        const string src = """
            class Demo {
                private Configuration _config;

                class Configuration {
                    public UiSettings Ui = new UiSettings();

                    class UiSettings {
                        public PanelSettings Main = new PanelSettings();

                        class PanelSettings {
                            public PanelSettings() { Width = 800f; Height = 450f; Background = "0.12 0.13 0.15 0.96"; }
                            public float Width;
                            public float Height;
                            public string Background;
                        }
                    }
                }

                void Draw() {
                    var c = new CuiElementContainer();
                    c.Add(new CuiPanel {
                        Image = { Color = _config.Ui.Main.Background },
                        RectTransform = { AnchorMin = "0.5 0.5", AnchorMax = "0.5 0.5", OffsetMin = "-100 -100", OffsetMax = "100 100" }
                    }, "Overlay", "Main");
                }
            }
            """;

        var json = CSharpCuiImporter.Import(src);
        using var doc = JsonDocument.Parse(json);
        var elements = doc.RootElement.GetProperty("elements");
        Assert.Equal(1, elements.GetArrayLength());
        var el = elements[0];
        Assert.Equal("Main", el.GetProperty("name").GetString());
        var img = el.GetProperty("components").EnumerateArray()
            .First(c => c.GetProperty("type").GetString() == "UnityEngine.UI.Image");
        Assert.Equal("0.12 0.13 0.15 0.96", img.GetProperty("color").GetString());
    }

    [Fact]
    public void Import_evaluates_interpolation_ternary_concat_and_switch()
    {
        const string src = """
            class Demo {
                void Draw() {
                    string prefix = "Shop";
                    int idx = 3;
                    bool useAlt = true;
                    string mode = "A";
                    var c = new CuiElementContainer();
                    c.Add(new CuiPanel {
                        Image = { Color = "0 0 0 0" },
                        RectTransform = { AnchorMin = "0 0", AnchorMax = "1 1" }
                    }, "Overlay", $"{prefix}_Panel_{idx}");
                    c.Add(new CuiLabel {
                        Text = { Text = useAlt ? "Alt" : "Main", FontSize = 14 },
                        RectTransform = { AnchorMin = "0 0", AnchorMax = "1 1" }
                    }, "Overlay", "Lbl_" + idx);
                    c.Add(new CuiLabel {
                        Text = { Text = mode switch { "A" => "First", _ => "Other" }, FontSize = 14 },
                        RectTransform = { AnchorMin = "0 0", AnchorMax = "1 1" }
                    }, "Overlay", "Switched");
                }
            }
            """;

        var json = CSharpCuiImporter.Import(src);
        using var doc = JsonDocument.Parse(json);
        var elements = doc.RootElement.GetProperty("elements");
        Assert.Equal(3, elements.GetArrayLength());

        Assert.Equal("Shop_Panel_3", elements[0].GetProperty("name").GetString());
        Assert.Equal("Lbl_3", elements[1].GetProperty("name").GetString());
        Assert.Equal("Switched", elements[2].GetProperty("name").GetString());

        var altText = elements[1].GetProperty("components").EnumerateArray()
            .First(c => c.GetProperty("type").GetString() == "UnityEngine.UI.Text");
        Assert.Equal("Alt", altText.GetProperty("text").GetString());

        var switchText = elements[2].GetProperty("components").EnumerateArray()
            .First(c => c.GetProperty("type").GetString() == "UnityEngine.UI.Text");
        Assert.Equal("First", switchText.GetProperty("text").GetString());
    }

    [Fact]
    public void Import_unrolls_numeric_for_loops()
    {
        const string src = """
            class Demo {
                void Draw() {
                    var c = new CuiElementContainer();
                    for (int i = 0; i < 3; i++) {
                        c.Add(new CuiPanel {
                            Image = { Color = "0 0 0 0" },
                            RectTransform = { AnchorMin = "0 0", AnchorMax = "0 0", OffsetMin = $"0 {i * 50}", OffsetMax = $"100 {i * 50 + 40}" }
                        }, "Overlay", $"Item_{i}");
                    }
                }
            }
            """;

        var json = CSharpCuiImporter.Import(src);
        using var doc = JsonDocument.Parse(json);
        var elements = doc.RootElement.GetProperty("elements");
        Assert.Equal(3, elements.GetArrayLength());

        var names = elements.EnumerateArray().Select(e => e.GetProperty("name").GetString()).ToArray();
        Assert.Equal(new[] { "Item_0", "Item_1", "Item_2" }, names);

        var firstOffset = elements[0].GetProperty("components").EnumerateArray()
            .First(c => c.GetProperty("type").GetString() == "RectTransform")
            .GetProperty("offsetmin").GetString();
        Assert.Equal("0 0", firstOffset);
    }

    [Fact]
    public void Import_unrolls_foreach_over_array_literals()
    {
        const string src = """
            class Demo {
                void Draw() {
                    var c = new CuiElementContainer();
                    foreach (var name in new[] { "A", "B" }) {
                        c.Add(new CuiLabel {
                            Text = { Text = name, FontSize = 14 },
                            RectTransform = { AnchorMin = "0 0", AnchorMax = "1 1" }
                        }, "Overlay", name);
                    }
                }
            }
            """;

        var json = CSharpCuiImporter.Import(src);
        using var doc = JsonDocument.Parse(json);
        var elements = doc.RootElement.GetProperty("elements");
        Assert.Equal(2, elements.GetArrayLength());
        var names = elements.EnumerateArray().Select(e => e.GetProperty("name").GetString()).ToArray();
        Assert.Equal(new[] { "A", "B" }, names);
    }

    [Fact]
    public void Import_extracts_plugin_name_and_command()
    {
        const string src = """
            using Oxide.Plugins;
            [Info("VendorShop", "Fixture", "1.0.0")]
            [ChatCommand("shop")]
            class VendorShop : RustPlugin {
                void Open() {
                    var c = new CuiElementContainer();
                    c.Add(new CuiPanel { Image = { Color = "0 0 0 0" }, RectTransform = { AnchorMin = "0 0", AnchorMax = "1 1" } }, "Overlay", "ShopMain");
                }
            }
            """;

        var json = CSharpCuiImporter.Import(src);
        using var doc = JsonDocument.Parse(json);
        Assert.Equal("VendorShop", doc.RootElement.GetProperty("pluginName").GetString());
        Assert.Equal("shop", doc.RootElement.GetProperty("chatCommand").GetString());
    }

    [Fact]
    public void Import_expands_helper_methods_with_bound_arguments()
    {
        const string src = """
            class HelperPlugin {
                void Draw() {
                    var c = new CuiElementContainer();
                    AddCard(c, "Root", "CardA", "Wood");
                    AddCard(c, "Root", "CardB", "Stone");
                }
                void AddCard(CuiElementContainer c, string parent, string cardName, string title) {
                    c.Add(new CuiLabel { Text = { Text = title }, RectTransform = { AnchorMin = "0 0", AnchorMax = "1 1" } }, parent, cardName);
                }
            }
            """;

        var json = CSharpCuiImporter.Import(src);
        using var doc = JsonDocument.Parse(json);
        var els = doc.RootElement.GetProperty("elements").EnumerateArray().ToList();
        Assert.Equal(2, els.Count);
        bool HasText(JsonElement el, string expected) =>
            el.GetProperty("components").EnumerateArray().Any(c => c.TryGetProperty("text", out var t) && t.GetString() == expected);
        Assert.Contains(els, e => e.GetProperty("name").GetString() == "CardA" && HasText(e, "Wood"));
        Assert.Contains(els, e => e.GetProperty("name").GetString() == "CardB" && HasText(e, "Stone"));
    }

    [Fact]
    public void Import_unrolls_foreach_over_variable_collections()
    {
        const string src = """
            class TabPlugin {
                void Draw() {
                    var c = new CuiElementContainer();
                    var tabs = new[] { "Shop", "Kits", "Info" };
                    foreach (var tab in tabs) {
                        c.Add(new CuiLabel { Text = { Text = tab }, RectTransform = { AnchorMin = "0 0", AnchorMax = "1 1" } }, "Overlay", $"Tab_{tab}");
                    }
                }
            }
            """;

        var json = CSharpCuiImporter.Import(src);
        using var doc = JsonDocument.Parse(json);
        var els = doc.RootElement.GetProperty("elements").EnumerateArray().ToList();
        Assert.Equal(3, els.Count);
        Assert.Contains(els, e => e.GetProperty("name").GetString() == "Tab_Shop");
        Assert.Contains(els, e => e.GetProperty("name").GetString() == "Tab_Kits");
        Assert.Contains(els, e => e.GetProperty("name").GetString() == "Tab_Info");
    }

    [Fact]
    public void Import_resolves_dictionary_and_linq_skip_take()
    {
        const string src = """
            class ShopPlugin {
                static readonly Dictionary<string, string> Colors = new Dictionary<string, string> {
                    ["wood"] = "0.5 0.3 0.1 1",
                    ["stones"] = "0.6 0.6 0.6 1"
                };
                void Draw() {
                    var c = new CuiElementContainer();
                    var items = new[] { "wood", "stones", "metal.fragments" };
                    int page = 0;
                    foreach (var item in items.Skip(page * 2).Take(2)) {
                        c.Add(new CuiPanel { Image = { Color = Colors[item] }, RectTransform = { AnchorMin = "0 0", AnchorMax = "1 1" } }, "Overlay", $"Item_{item}");
                    }
                }
            }
            """;

        var json = CSharpCuiImporter.Import(src);
        using var doc = JsonDocument.Parse(json);
        var els = doc.RootElement.GetProperty("elements").EnumerateArray().ToList();
        Assert.Equal(2, els.Count);
        Assert.Contains(els, e => e.GetProperty("name").GetString() == "Item_wood"
            && e.GetProperty("components").EnumerateArray().Any(c => c.TryGetProperty("color", out var col) && col.GetString() == "0.5 0.3 0.1 1"));
        Assert.Contains(els, e => e.GetProperty("name").GetString() == "Item_stones"
            && e.GetProperty("components").EnumerateArray().Any(c => c.TryGetProperty("color", out var col) && col.GetString() == "0.6 0.6 0.6 1"));
    }
}
