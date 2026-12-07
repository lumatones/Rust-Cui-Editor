using System.Text.Json;
using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;
using Microsoft.CodeAnalysis.CSharp.Syntax;

namespace RustCuiStudio;

/// <summary>
/// Roslyn-based C# importer (Import 2.0). Replaces the regex heuristics of the JS
/// importer with a real syntax tree for the common "raw CuiElement/CuiPanel/CuiButton"
/// authoring style. Output is the standard CUI JSON element array that the editor's
/// <c>importFromRustJson</c> already understands. The JS importer remains the fallback
/// for config/helper/loop-driven plugins.
/// </summary>
public static class CSharpCuiImporter
{
    private static readonly HashSet<string> CuiTypes = new(StringComparer.Ordinal)
    {
        "CuiElement", "CuiPanel", "CuiButton", "CuiLabel", "CuiRawImage", "CuiImage",
        "CuiInputField", "CuiScrollView", "CuiCountdown"
    };

    // CuiComponent C# type -> CUI JSON component "type".
    private static readonly Dictionary<string, string> ComponentTypes = new(StringComparer.Ordinal)
    {
        ["CuiImageComponent"] = "UnityEngine.UI.Image",
        ["CuiRawImageComponent"] = "UnityEngine.UI.RawImage",
        ["CuiTextComponent"] = "UnityEngine.UI.Text",
        ["CuiButtonComponent"] = "UnityEngine.UI.Button",
        ["CuiInputFieldComponent"] = "UnityEngine.UI.InputField",
        ["CuiScrollViewComponent"] = "UnityEngine.UI.ScrollView",
        ["CuiRectTransformComponent"] = "RectTransform",
        ["CuiOutlineComponent"] = "UnityEngine.UI.Outline",
        ["CuiNeedsCursorComponent"] = "NeedsCursor",
        ["CuiNeedsKeyboardComponent"] = "NeedsKeyboard",
        ["CuiCountdownComponent"] = "Countdown",
        ["CuiHorizontalLayoutGroupComponent"] = "UnityEngine.UI.HorizontalLayoutGroup",
        ["CuiVerticalLayoutGroupComponent"] = "UnityEngine.UI.VerticalLayoutGroup",
        ["CuiGridLayoutGroupComponent"] = "UnityEngine.UI.GridLayoutGroup"
    };

    // Shorthand member (e.g. CuiPanel.Image = { ... }) -> component type.
    private static readonly Dictionary<string, string> ShorthandTypes = new(StringComparer.Ordinal)
    {
        ["Image"] = "UnityEngine.UI.Image",
        ["RawImage"] = "UnityEngine.UI.RawImage",
        ["Text"] = "UnityEngine.UI.Text",
        ["Button"] = "UnityEngine.UI.Button",
        ["InputField"] = "UnityEngine.UI.InputField",
        ["ScrollView"] = "UnityEngine.UI.ScrollView",
        ["RectTransform"] = "RectTransform"
    };

    // C# property name -> CUI JSON field name (mixed-case JSON keys).
    private static readonly Dictionary<string, string> FieldNames = new(StringComparer.Ordinal)
    {
        ["AnchorMin"] = "anchormin", ["AnchorMax"] = "anchormax",
        ["OffsetMin"] = "offsetmin", ["OffsetMax"] = "offsetmax",
        ["Rotation"] = "rotation", ["Pivot"] = "pivot",
        ["SetParent"] = "setParent", ["SetTransformIndex"] = "setTransformIndex",
        ["Color"] = "color", ["Sprite"] = "sprite", ["Material"] = "material",
        ["ImageType"] = "imagetype", ["ItemId"] = "itemid", ["SkinId"] = "skinid",
        ["PixelsPerUnitMultiplier"] = "ppuMultiplier", ["FadeIn"] = "fadeIn",
        ["Text"] = "text", ["FontSize"] = "fontSize", ["Font"] = "font", ["Align"] = "align",
        ["VerticalOverflow"] = "verticalOverflow",
        ["Command"] = "command", ["Close"] = "close", ["NormalColor"] = "normalColor",
        ["HighlightedColor"] = "highlightedColor", ["PressedColor"] = "pressedColor",
        ["SelectedColor"] = "selectedColor", ["DisabledColor"] = "disabledColor",
        ["ColorMultiplier"] = "colorMultiplier", ["FadeDuration"] = "fadeDuration",
        ["Interactable"] = "interactable",
        ["Url"] = "url", ["Png"] = "png", ["SteamId"] = "steamid",
        ["CharacterLimit"] = "characterLimit", ["LineType"] = "lineType",
        ["ReadOnly"] = "readOnly", ["IsPassword"] = "isPassword",
        ["NeedsKeyboard"] = "needsKeyboard", ["HudMenuInput"] = "hudMenuInput",
        ["Autofocus"] = "autofocus", ["PlaceholderId"] = "placeholderId"
    };

    public static string Import(string source)
    {
        var tree = CSharpSyntaxTree.ParseText(source ?? "");
        var root = tree.GetRoot();

        var elements = new List<Dictionary<string, object?>>();
        var warnings = new List<string>();

        foreach (var creation in root.DescendantNodes().OfType<ObjectCreationExpressionSyntax>())
        {
            if (creation.Type is not IdentifierNameSyntax idn || !CuiTypes.Contains(idn.Identifier.ValueText))
                continue;
            var el = ExtractElement(creation, idn.Identifier.ValueText);
            if (el != null) elements.Add(el);
        }

        string pluginName = ExtractAttributeValue(root, "Info");
        string chatCommand = ExtractAttributeValue(root, "ChatCommand");

        if (elements.Count == 0)
            warnings.Add("Roslyn-импорт не нашёл блоков CuiElement/CuiPanel. Проверьте стиль кода.");

        var result = new Dictionary<string, object?>
        {
            ["format"] = "roslyn",
            ["pluginName"] = pluginName,
            ["chatCommand"] = chatCommand,
            ["elements"] = elements,
            ["warnings"] = warnings
        };
        return JsonSerializer.Serialize(result);
    }

    private static Dictionary<string, object?>? ExtractElement(ObjectCreationExpressionSyntax creation, string kind)
    {
        string? name = null;
        string? parent = null;
        var components = new List<Dictionary<string, object?>>();

        if (creation.Initializer != null)
        {
            foreach (var expr in creation.Initializer.Expressions)
            {
                if (expr is AssignmentExpressionSyntax assign)
                {
                    string prop = assign.Left.ToString().Trim();
                    if (prop is "Name" or "Parent")
                    {
                        var val = EvalLiteral(assign.Right);
                        if (val is string s)
                        {
                            if (prop == "Name") name = s;
                            else parent = s;
                        }
                    }
                    else if (prop == "Components")
                    {
                        ExtractComponentsBlock(assign.Right, components);
                    }
                    else if (ShorthandTypes.TryGetValue(prop, out var compType))
                    {
                        // shorthand: Image = { Color = ..., Sprite = ... }
                        var fields = ExtractInitializerFields(assign.Right);
                        if (fields.Count > 0)
                        {
                            var comp = new Dictionary<string, object?> { ["type"] = compType };
                            foreach (var (k, v) in fields) comp[k] = v;
                            components.Add(comp);
                        }
                    }
                }
            }
        }

        // Trailing args: container.Add(new CuiPanel {...}, "Parent", "Name");
        var parent2 = creation.Parent;
        if (parent2 is ArgumentSyntax arg
            && arg.Parent is ArgumentListSyntax argList
            && argList.Parent is InvocationExpressionSyntax)
        {
            var args = argList.Arguments;
            int idx = args.IndexOf(arg);
            if (idx >= 0)
            {
                if (idx + 1 < args.Count && parent == null)
                {
                    var v = EvalLiteral(args[idx + 1].Expression);
                    if (v is string ps) parent = ps;
                }
                if (idx + 2 < args.Count && name == null)
                {
                    var v = EvalLiteral(args[idx + 2].Expression);
                    if (v is string ns) name = ns;
                }
            }
        }

        // new CuiElement().Parent = "..." pattern (container initializer)
        if (parent == null && creation.Parent is MemberAccessExpressionSyntax memberAccess
            && memberAccess.Name.Identifier.ValueText == "Parent"
            && memberAccess.Parent is AssignmentExpressionSyntax parentAssign)
        {
            var v = EvalLiteral(parentAssign.Right);
            if (v is string ps) parent = ps;
        }

        if (name == null && parent == null && components.Count == 0) return null;

        var element = new Dictionary<string, object?>
        {
            ["name"] = name ?? "Cui_" + Guid.NewGuid().ToString("N")[..8],
            ["parent"] = parent ?? "Overlay"
        };
        if (components.Count > 0) element["components"] = components;
        return element;
    }

    private static void ExtractComponentsBlock(ExpressionSyntax expr, List<Dictionary<string, object?>> components)
    {
        var creations = expr.DescendantNodesAndSelf().OfType<ObjectCreationExpressionSyntax>();
        foreach (var c in creations)
        {
            if (c.Type is not IdentifierNameSyntax idn) continue;
            if (!ComponentTypes.TryGetValue(idn.Identifier.ValueText, out var compType)) continue;
            var fields = ExtractInitializerFields(c);
            var comp = new Dictionary<string, object?> { ["type"] = compType };
            foreach (var (k, v) in fields) comp[k] = v;
            components.Add(comp);
        }
    }

    private static Dictionary<string, object?> ExtractInitializerFields(ExpressionSyntax expr)
    {
        var fields = new Dictionary<string, object?>();
        InitializerExpressionSyntax? initializer = null;
        if (expr is ObjectCreationExpressionSyntax oc) initializer = oc.Initializer;
        else if (expr is InitializerExpressionSyntax ie) initializer = ie;

        if (initializer == null) return fields;

        foreach (var e in initializer.Expressions)
        {
            if (e is not AssignmentExpressionSyntax assign) continue;
            string prop = assign.Left.ToString().Trim();
            if (!FieldNames.TryGetValue(prop, out var field)) continue;
            var val = EvalLiteral(assign.Right);
            if (val != null) fields[field] = val;
        }
        return fields;
    }

    private static object? EvalLiteral(ExpressionSyntax expr)
    {
        switch (expr)
        {
            case LiteralExpressionSyntax lit:
                return lit.Token.Value;
            case MemberAccessExpressionSyntax member when member.Name is IdentifierNameSyntax:
                // Enum-like: TextAnchor.MiddleCenter -> "MiddleCenter"
                return member.Name.Identifier.ValueText;
            case InvocationExpressionSyntax inv when inv.Expression is IdentifierNameSyntax invId
                && invId.Identifier.ValueText == "ToString":
                return null;
            default:
                return null;
        }
    }

    private static string ExtractAttributeValue(SyntaxNode root, string attrName)
    {
        foreach (var attr in root.DescendantNodes().OfType<AttributeSyntax>())
        {
            if (attr.Name.ToString() != attrName) continue;
            if (attr.ArgumentList?.Arguments.FirstOrDefault()?.Expression is LiteralExpressionSyntax lit)
                return lit.Token.Value as string ?? "";
        }
        return "";
    }
}
