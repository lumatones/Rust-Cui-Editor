using System.Text.Json;
using RustCuiStudio;
using Xunit;

namespace RustCuiStudio.Tests;

public class CodegenValidatorTests
{
    [Fact]
    public void Validate_accepts_valid_generated_plugin()
    {
        const string src = """
            using System.Collections.Generic;
            using Oxide.Game.Rust.Cui;
            using UnityEngine;

            namespace Oxide.Plugins
            {
                [Info("Shop", "Rust CUI Studio", "1.0.0")]
                public class Shop : RustPlugin
                {
                    [ChatCommand("shop")]
                    private void CmdOpenUI(BasePlayer player, string command, string[] args)
                    {
                        ShowUI(player);
                    }

                    private void ShowUI(BasePlayer player)
                    {
                        var container = new CuiElementContainer();
                        container.Add(new CuiPanel
                        {
                            Image = { Color = "0.1 0.1 0.1 1" },
                            RectTransform = { AnchorMin = "0.5 0.5", AnchorMax = "0.5 0.5", OffsetMin = "-100 -50", OffsetMax = "100 50" }
                        }, "Overlay", "Main");
                        CuiHelper.AddUi(player, container);
                    }
                }
            }
            """;

        var json = CodegenValidator.Validate(src);
        using var doc = JsonDocument.Parse(json);
        Assert.True(doc.RootElement.GetProperty("ok").GetBoolean());
    }

    [Fact]
    public void Validate_reports_undefined_type()
    {
        const string src = """
            using Oxide.Game.Rust.Cui;

            namespace Oxide.Plugins
            {
                public class Broken : RustPlugin
                {
                    private void ShowUI(BasePlayer player)
                    {
                        var container = new CuiElementContainer();
                        container.Add(new CuiPanel { }, "Overlay", "Main");
                        CuiHelper.AddUi(player, container);
                        var x = new MissingType();
                    }
                }
            }
            """;

        var json = CodegenValidator.Validate(src);
        using var doc = JsonDocument.Parse(json);
        Assert.False(doc.RootElement.GetProperty("ok").GetBoolean());
        var messages = string.Join(" | ", doc.RootElement.GetProperty("diagnostics").EnumerateArray().Select(d => d.GetProperty("message").GetString()));
        Assert.Contains("MissingType", messages);
    }
}
