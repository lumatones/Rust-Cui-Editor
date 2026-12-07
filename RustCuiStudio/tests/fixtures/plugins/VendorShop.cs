// Golden-corpus fixture: a realistic mixed-style Oxide plugin that combines several
// common CUI authoring patterns. Used by importer snapshot tests to lock in behaviour.

using System;
using System.Collections.Generic;
using UnityEngine;

namespace Oxide.Plugins
{
    [Info("VendorShop", "Fixture", "1.0.0")]
    public class VendorShop : RustPlugin
    {
        private Configuration _config;

        private class Configuration
        {
            public UiSettings Ui = new UiSettings();

            public class UiSettings
            {
                public PanelSettings Main = new PanelSettings();

                public class PanelSettings
                {
                    public PanelSettings()
                    {
                        Width = 600f;
                        Height = 400f;
                        Background = "0.12 0.13 0.15 0.96";
                    }
                    public float Width;
                    public float Height;
                    public string Background;
                }
            }

            public static Configuration DefaultConfig()
            {
                return new Configuration();
            }
        }

        protected override void LoadDefaultConfig() => _config = Configuration.DefaultConfig();

        private void AddPanelFromConfig(CuiElementContainer elements, string parent, string name, Configuration.UiSettings.PanelSettings rect)
        {
            float halfW = rect.Width * 0.5f;
            float halfH = rect.Height * 0.5f;
            elements.Add(new CuiPanel
            {
                Image = { Color = rect.Background },
                RectTransform =
                {
                    AnchorMin = "0.5 0.5",
                    AnchorMax = "0.5 0.5",
                    OffsetMin = $"-{halfW} -{halfH}",
                    OffsetMax = $"{halfW} {halfH}"
                }
            }, parent, name);
        }

        private void AddItemButton(CuiElementContainer container, string parent, string name, string label, string command)
        {
            container.Add(new CuiButton
            {
                Button = { Command = command, Color = "0.2 0.22 0.25 1" },
                Text = { Text = label, FontSize = 14, Align = TextAnchor.MiddleCenter },
                RectTransform = { AnchorMin = "0 0", AnchorMax = "1 1", OffsetMin = "4 4", OffsetMax = "-4 -4" }
            }, parent, name);
        }

        private void OpenShop(BasePlayer player)
        {
            var elements = new CuiElementContainer();
            Configuration.UiSettings.PanelSettings cfg = _config.Ui.Main;
            AddPanelFromConfig(elements, "Overlay", "ShopMain", cfg);

            AddItemButton(elements, "ShopMain", "BuyPickaxe", "Купить кирку", "shop.buy pickaxe");
            AddItemButton(elements, "ShopMain", "BuyAK", "Купить АК-47", "shop.buy ak");

            elements.Add(new CuiLabel
            {
                Text = { Text = "Магазин", FontSize = 22, Align = TextAnchor.UpperCenter },
                RectTransform = { AnchorMin = "0 1", AnchorMax = "1 1", OffsetMin = "0 -36", OffsetMax = "0 0" }
            }, "ShopMain", "ShopTitle");

            CuiHelper.AddUi(player, elements);
        }
    }
}
