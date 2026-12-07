using System.IO;
using System.Text.Json;
using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;

namespace RustCuiStudio;

/// <summary>
/// Compiles generated Oxide plugin code against a set of lightweight reference stubs
/// (Oxide / CUI / Unity types) and reports diagnostics — so the user sees compile errors
/// before saving a broken plugin. The stubs declare only the surface the code generator
/// emits; they are never executed.
/// </summary>
public static class CodegenValidator
{
    private const string Stubs = """
        // ── Global Rust game types ──────────────────────────────────────────
        using System;
        using System.Collections.Generic;

        public class BasePlayer
        {
            public static List<BasePlayer> activePlayerList = new List<BasePlayer>();
            public bool IsConnected => true;
            public string UserIDString => "";
            public string displayName => "";
            public void ChatMessage(string msg) { }
            public void Command(string cmd) { }
        }

        namespace ConsoleSystem
        {
            public class Arg
            {
                public string[] Args;
                public BasePlayer Player() => null;
            }
        }

        namespace Oxide.Plugins
        {
            [AttributeUsage(AttributeTargets.Class)]
            public class InfoAttribute : Attribute { public InfoAttribute(string t, string a, string v) { } }
            [AttributeUsage(AttributeTargets.Class)]
            public class DescriptionAttribute : Attribute { public DescriptionAttribute(string d) { } }
            [AttributeUsage(AttributeTargets.Method)]
            public class ChatCommandAttribute : Attribute { public ChatCommandAttribute(string c) { } }
            [AttributeUsage(AttributeTargets.Method)]
            public class ConsoleCommandAttribute : Attribute { public ConsoleCommandAttribute(string c) { } }

            public class RustPlugin
            {
                protected void Puts(string msg) { }
                protected void PrintWarning(string msg) { }
            }
        }

        namespace Oxide.Core.Plugins
        {
            [AttributeUsage(AttributeTargets.Field)]
            public class PluginReferenceAttribute : Attribute { public PluginReferenceAttribute(string name = null) { } }

            public class Plugin
            {
                public object Call(string method, params object[] args) => null;
            }
        }

        namespace Oxide.Game.Rust.Cui
        {
            using System.Collections.Generic;
            using UnityEngine;
            using UnityEngine.UI;

            public class CuiElement
            {
                public string Name;
                public string Parent;
                public bool Update;
                public bool? ActiveSelf;
                public string DestroyUi;
                public float FadeOut;
                public List<object> Components = new List<object>();
            }

            public class CuiElementContainer
            {
                public void Add(CuiElement element) { }
                public void Add(CuiPanel panel, string parent, string name) { }
                public void Add(CuiButton button, string parent, string name) { }
                public void Add(CuiLabel label, string parent, string name) { }
                public void Add(CuiRawImage image, string parent, string name) { }
                public void Add(CuiImage image, string parent, string name) { }
                public void Add(CuiInputField input, string parent, string name) { }
                public void Add(CuiScrollView scroll, string parent, string name) { }
                public void AddRange(CuiElementContainer other) { }
            }

            public class CuiPanel
            {
                public CuiImageComponent Image;
                public CuiRectTransformComponent RectTransform;
                public bool CursorEnabled;
                public bool KeyboardEnabled;
                public float FadeOut;
            }
            public class CuiButton
            {
                public CuiButtonComponent Button;
                public CuiTextComponent Text;
                public CuiRectTransformComponent RectTransform;
                public float FadeOut;
            }
            public class CuiLabel
            {
                public CuiTextComponent Text;
                public CuiRectTransformComponent RectTransform;
                public float FadeOut;
            }
            public class CuiRawImage
            {
                public CuiRawImageComponent RawImage;
                public CuiRectTransformComponent RectTransform;
                public float FadeOut;
            }
            public class CuiImage
            {
                public CuiImageComponent Image;
                public CuiRectTransformComponent RectTransform;
                public float FadeOut;
            }
            public class CuiInputField
            {
                public CuiInputFieldComponent InputField;
                public CuiTextComponent Text;
                public CuiRectTransformComponent RectTransform;
            }
            public class CuiScrollView
            {
                public CuiScrollViewComponent ScrollView;
                public CuiRectTransformComponent RectTransform;
            }

            public class CuiImageComponent
            {
                public string Color;
                public string Sprite;
                public string Material;
                public Image.Type ImageType;
                public int ItemId;
                public ulong SkinId;
                public float PixelsPerUnitMultiplier;
                public float FadeIn;
            }
            public class CuiRawImageComponent
            {
                public string Color;
                public string Sprite;
                public string Material;
                public string Url;
                public string Png;
                public ulong SteamId;
                public float FadeIn;
            }
            public class CuiTextComponent
            {
                public string Text;
                public int FontSize;
                public string Font;
                public TextAnchor Align;
                public string Color;
                public string VerticalOverflow;
                public float FadeIn;
            }
            public class CuiButtonComponent
            {
                public string Command;
                public string Close;
                public string Color;
                public string Sprite;
                public string Material;
                public Image.Type ImageType;
                public string NormalColor;
                public string HighlightedColor;
                public string PressedColor;
                public string SelectedColor;
                public string DisabledColor;
                public float ColorMultiplier;
                public float FadeDuration;
                public bool Interactable;
                public float FadeIn;
            }
            public class CuiRectTransformComponent
            {
                public string AnchorMin;
                public string AnchorMax;
                public string OffsetMin;
                public string OffsetMax;
                public float Rotation;
                public string Pivot;
                public string SetParent;
                public int SetTransformIndex;
            }
            public class CuiInputFieldComponent
            {
                public string Text;
                public int FontSize;
                public string Font;
                public TextAnchor Align;
                public string Color;
                public int CharacterLimit;
                public string Command;
                public string LineType;
                public bool ReadOnly;
                public bool IsPassword;
                public bool NeedsKeyboard;
                public bool HudMenuInput;
                public bool Autofocus;
                public string PlaceholderId;
                public bool Interactable;
                public float FadeIn;
            }
            public class CuiScrollViewComponent
            {
                public bool Horizontal;
                public bool Vertical;
                public ScrollRect.MovementType MovementType;
                public float Elasticity;
                public bool Inertia;
                public float DecelerationRate;
                public float ScrollSensitivity;
            }
            public class CuiOutlineComponent
            {
                public string Color;
                public string Distance;
                public bool UseGraphicAlpha;
            }
            public class CuiNeedsCursorComponent { }
            public class CuiNeedsKeyboardComponent { }
            public class CuiCountdownComponent
            {
                public int StartTime;
                public int EndTime;
                public float Step;
                public float Interval;
                public string TimerFormat;
                public string NumberFormat;
                public bool DestroyIfDone;
                public string Command;
                public float FadeIn;
            }
            public class CuiHorizontalLayoutGroupComponent
            {
                public float Spacing;
                public string Padding;
                public string ChildAlignment;
                public bool ChildControlWidth;
                public bool ChildControlHeight;
                public bool ChildForceExpandWidth;
                public bool ChildForceExpandHeight;
            }
            public class CuiVerticalLayoutGroupComponent
            {
                public float Spacing;
                public string Padding;
                public string ChildAlignment;
                public bool ChildControlWidth;
                public bool ChildControlHeight;
                public bool ChildForceExpandWidth;
                public bool ChildForceExpandHeight;
            }
            public class CuiGridLayoutGroupComponent
            {
                public string CellSize;
                public string Spacing;
                public string StartCorner;
                public string StartAxis;
                public string Constraint;
                public int ConstraintCount;
            }

            public class CuiHelper
            {
                public static void AddUi(BasePlayer player, CuiElementContainer container) { }
                public static void AddUi(BasePlayer player, string json) { }
                public static void DestroyUi(BasePlayer player, string name) { }
                public static void DestroyUi(BasePlayer player, string[] names) { }
                public static string ToJson(CuiElementContainer container, bool pretty = false) => "";
            }
        }

        namespace UnityEngine
        {
            public enum TextAnchor { UpperLeft, UpperCenter, UpperRight, MiddleLeft, MiddleCenter, MiddleRight, LowerLeft, LowerCenter, LowerRight }
            public struct Vector2 { public float x; public float y; public Vector2(float x, float y) { this.x = x; this.y = y; } }
        }

        namespace Carbon.Plugins
        {
            using Carbon.Components;

            public class CarbonPlugin
            {
                public CUI.Handler CuiHandler => null;
                protected void Puts(string msg) { }
                protected void PrintWarning(string msg) { }
            }
        }

        namespace Carbon.Base
        {
            public class BaseModule
            {
                public static T GetModule<T>() where T : class => null;
            }
        }

        namespace Carbon.Modules
        {
            using System.Collections.Generic;

            public class ImageDatabaseModule
            {
                public void Queue(bool replace, Dictionary<string, string> urls) { }
                public void AddImage(string key, byte[] data) { }
                public string GetImageString(string key) => "";
            }
        }

        namespace Carbon.Components
        {
            using UnityEngine;
            using UnityEngine.UI;

            public class LuiPosition { public LuiPosition(float xMin, float yMin, float xMax, float yMax) { } }
            public class LuiOffset { public LuiOffset(float left, float bottom, float right, float top) { } }
            public class LuiScrollbar { }

            public class CUI : IDisposable
            {
                public class Handler
                {
                    public enum FontTypes { RobotoCondensedRegular, RobotoCondensedBold }
                }

                public enum ClientPanels { Overall, Overlay, OverlayNonScaled, Hud, HudMenu, Under, UnderNonScaled, Inventory, Crafting, Contacts, Clans, TechTree, Map }

                public V2 v2;

                public CUI(Handler handler) { }
                public void Dispose() { }

                public class V2
                {
                    public void CreateParent(ClientPanels parent, LuiPosition position, string name = "") { }
                    public void CreatePanel(string parent, LuiPosition position, LuiOffset offset, string color, string name = "") { }
                    public void CreateSprite(string parent, LuiPosition position, LuiOffset offset, string sprite, string color = "1 1 1 1", string name = "") { }
                    public void CreateImageFromDb(string parent, LuiPosition position, LuiOffset offset, string dbName, string color = "1 1 1 1", string name = "") { }
                    public void CreateImage(string parent, LuiPosition position, LuiOffset offset, string png, string color = "1 1 1 1", string name = "") { }
                    public void CreateUrlImage(string parent, LuiPosition position, LuiOffset offset, string url, string color = "1 1 1 1", string name = "") { }
                    public void CreateItemIcon(string parent, LuiPosition position, LuiOffset offset, string shortname, ulong skinId = 0, string name = "") { }
                    public void CreateItemIcon(string parent, LuiPosition position, LuiOffset offset, int itemId, ulong skinId = 0, string name = "") { }
                    public void CreateText(string parent, LuiPosition position, LuiOffset offset, int fontSize, string color, string text, TextAnchor alignment = TextAnchor.MiddleCenter, string name = "") { }
                    public void CreateButton(string parent, LuiPosition position, LuiOffset offset, string command, string color, bool isProtected = true, string name = "") { }
                    public void CreateInput(string parent, LuiPosition position, LuiOffset offset, string color, string text, int fontSize, string command, int charLimit = 0, bool isProtected = true, Handler.FontTypes font = Handler.FontTypes.RobotoCondensedBold, TextAnchor alignment = TextAnchor.MiddleCenter, string name = "") { }
                    public void CreateCountdown(string parent, LuiPosition position, LuiOffset offset, int fontSize, string color, string text, TextAnchor alignment, float startTime, float endTime, float step = 1, float interval = 1, string command = null, bool isProtected = true, string name = "") { }
                    public void CreateScrollView(string parent, LuiPosition position, LuiOffset offset, bool vertical, bool horizontal, ScrollRect.MovementType movementType = ScrollRect.MovementType.Clamped, float elasticity = 0, bool inertia = false, float decelerationRate = 0, float scrollSensitivity = 0, LuiScrollbar verticalScrollOptions = default, LuiScrollbar horizontalScrollOptions = default, string name = "") { }
                    public void SendUi(BasePlayer player) { }
                    public void SendUiJson(BasePlayer player) { }
                }
            }
        }

        namespace UnityEngine.UI
        {
            public class Image { public enum Type { Simple, Sliced, Tiled, Filled } }
            public class ScrollRect { public enum MovementType { Unrestricted, Elastic, Clamped } }
        }
        """;

    public static string Validate(string source)
    {
        var sourceTree = CSharpSyntaxTree.ParseText(source ?? "");
        var stubsTree = CSharpSyntaxTree.ParseText(Stubs);

        var references = new List<MetadataReference>();
        var trusted = AppContext.GetData("TRUSTED_PLATFORM_ASSEMBLIES") as string;
        if (!string.IsNullOrEmpty(trusted))
        {
            foreach (var path in trusted.Split(Path.PathSeparator))
            {
                if (!string.IsNullOrEmpty(path)) references.Add(MetadataReference.CreateFromFile(path));
            }
        }
        else
        {
            references.Add(MetadataReference.CreateFromFile(typeof(object).Assembly.Location));
        }

        var compilation = CSharpCompilation.Create(
            "CodegenValidation",
            new[] { stubsTree, sourceTree },
            references,
            new CSharpCompilationOptions(OutputKind.DynamicallyLinkedLibrary));

        var diagnostics = compilation.GetDiagnostics()
            .Where(d => d.Location.SourceTree == sourceTree || d.Location.SourceTree == null)
            .Where(d => d.Severity >= DiagnosticSeverity.Warning)
            .Select(d =>
            {
                var lineSpan = d.Location.GetLineSpan();
                return new
                {
                    severity = d.Severity.ToString().ToLowerInvariant(),
                    message = d.GetMessage(),
                    line = lineSpan.StartLinePosition.Line + 1,
                    column = lineSpan.StartLinePosition.Character + 1
                };
            })
            .ToList();

        return JsonSerializer.Serialize(new
        {
            ok = !diagnostics.Any(d => ((string)d.severity) == "error"),
            diagnostics
        });
    }
}
