// Golden-corpus fixture: CuiBuilder-style plugin. The importer handles this in
// best-effort mode (recovers names, emits a warning about approximate geometry).

using System;
using UnityEngine;

namespace Oxide.Plugins
{
    [Info("Scoreboard", "Fixture", "1.0.0")]
    public class Scoreboard : RustPlugin
    {
        private void DrawScoreboard(BasePlayer player)
        {
            var container = new CuiElementContainer();

            CuiBuilder.Panel(container, "Overlay", "ScoreboardRoot", "0 0", "1 1", "0 0", "0 0", "0.08 0.09 0.11 0.95");
            CuiBuilder.Label(container, "ScoreboardRoot", "ScoreboardTitle", "0 0", "1 1", "0 0", "-60 0", "Топ игроков", 24, TextAnchor.UpperCenter, "1 1 1 1");
            CuiBuilder.Button(container, "ScoreboardRoot", "ScoreboardClose", "0.98 0.98", "1 1", "-28 -28", "0 0", "scoreboard.close", "✕", 18, TextAnchor.MiddleCenter);
            CuiBuilder.Label(container, "ScoreboardRoot", "ScoreboardRow1", "0 0", "1 1", "0 -140", "0 -110", "1. PlayerName", 14, TextAnchor.MiddleLeft, "1 1 1 1");

            CuiHelper.AddUi(player, container);
        }
    }
}
