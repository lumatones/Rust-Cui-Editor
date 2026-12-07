// Golden-corpus fixture: a plugin that builds its UI as a single embedded CUI JSON
// string passed to CuiHelper.AddUi. Common in older/ported Oxide plugins.

using System;
using UnityEngine;

namespace Oxide.Plugins
{
    [Info("NoticeBoard", "Fixture", "1.0.0")]
    public class NoticeBoard : RustPlugin
    {
        private const string NoticeJson = "[{\"name\":\"NoticeRoot\",\"parent\":\"Overlay\",\"components\":[{\"type\":\"UnityEngine.UI.Image\",\"color\":\"0.05 0.06 0.08 0.9\"},{\"type\":\"RectTransform\",\"anchormin\":\"0.5 0.5\",\"anchormax\":\"0.5 0.5\",\"offsetmin\":\"-240 -120\",\"offsetmax\":\"240 120\"}]},{\"name\":\"NoticeText\",\"parent\":\"NoticeRoot\",\"components\":[{\"type\":\"UnityEngine.UI.Text\",\"text\":\"Важное объявление\",\"fontSize\":16,\"align\":\"MiddleCenter\",\"color\":\"1 1 1 1\"},{\"type\":\"RectTransform\",\"anchormin\":\"0 0\",\"anchormax\":\"1 1\"}]}]";

        private void ShowNotice(BasePlayer player)
        {
            CuiHelper.AddUi(player, NoticeJson);
        }
    }
}
