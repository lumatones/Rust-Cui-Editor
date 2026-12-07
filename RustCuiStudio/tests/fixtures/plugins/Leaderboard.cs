// Golden-corpus fixture: a plugin that renders a leaderboard via a foreach loop over
// a tuple array — a very common Oxide CUI pattern (player/score rows).

using System;
using UnityEngine;

namespace Oxide.Plugins
{
    [Info("Leaderboard", "Fixture", "1.0.0")]
    public class Leaderboard : RustPlugin
    {
        private void DrawLeaderboard(BasePlayer player)
        {
            var container = new CuiElementContainer();

            container.Add(new CuiPanel
            {
                Image = { Color = "0.08 0.09 0.11 0.95" },
                RectTransform = { AnchorMin = "0.5 0.5", AnchorMax = "0.5 0.5", OffsetMin = "-300 -200", OffsetMax = "300 200" }
            }, "Overlay", "LB_Main");

            var rows = new (string Name, int Score)[]
            {
                ("PlayerOne", 1200),
                ("PlayerTwo", 980),
                ("PlayerThree", 750),
                ("PlayerFour", 620),
            };

            int y = 0;
            foreach (var row in rows)
            {
                container.Add(new CuiLabel
                {
                    Text = { Text = row.Name, FontSize = 14, Align = TextAnchor.MiddleLeft },
                    RectTransform = { AnchorMin = "0 1", AnchorMax = "1 1", OffsetMin = "16 -" + (y + 40), OffsetMax = "-16 -" + y }
                }, "LB_Main", "LB_Name_" + row.Name);
                y += 32;
            }

            CuiHelper.AddUi(player, container);
        }
    }
}
