// Golden-corpus fixture: a plugin that branches UI by a switch statement. The importer
// handles if/else deterministically; switch branches are currently imported as separate
// screens (best-effort), which the user can pick from.

using System;
using UnityEngine;

namespace Oxide.Plugins
{
    [Info("PanelSwitcher", "Fixture", "1.0.0")]
    public class PanelSwitcher : RustPlugin
    {
        private void OpenPanel(BasePlayer player, string action)
        {
            var container = new CuiElementContainer();

            switch (action)
            {
                case "home":
                    container.Add(new CuiPanel
                    {
                        Image = { Color = "0.1 0.1 0.1 1" },
                        RectTransform = { AnchorMin = "0 0", AnchorMax = "1 1" }
                    }, "Overlay", "HomePanel");
                    break;
                case "settings":
                    container.Add(new CuiPanel
                    {
                        Image = { Color = "0.2 0.2 0.2 1" },
                        RectTransform = { AnchorMin = "0 0", AnchorMax = "1 1" }
                    }, "Overlay", "SettingsPanel");
                    break;
            }

            CuiHelper.AddUi(player, container);
        }
    }
}
