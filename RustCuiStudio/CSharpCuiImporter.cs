using System.Text.Json;
using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;
using Microsoft.CodeAnalysis.CSharp.Syntax;

namespace RustCuiStudio;

/// <summary>
/// Roslyn-based C# importer (Import 2.0). Replaces the regex heuristics of the JS
/// importer with a real syntax tree for the common "raw CuiElement/CuiPanel/CuiButton"
/// authoring style. Supports literal values plus symbolic resolution of const/static
/// readonly fields, local variables and simple member access. Output is the standard
/// CUI JSON element array that the editor's <c>importFromRustJson</c> understands.
/// The JS importer remains the fallback for config/helper/loop-driven plugins.
/// </summary>
public static class CSharpCuiImporter
{
    private static readonly HashSet<string> CuiTypes = new(StringComparer.Ordinal)
    {
        "CuiElement", "CuiPanel", "CuiButton", "CuiLabel", "CuiRawImage", "CuiImage",
        "CuiInputField", "CuiScrollView", "CuiCountdown"
    };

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

        var fieldConstants = BuildFieldConstants(root);

        var elements = new List<Dictionary<string, object?>>();
        var warnings = new List<string>();

        foreach (var creation in root.DescendantNodes().OfType<ObjectCreationExpressionSyntax>())
        {
            if (creation.Type is not IdentifierNameSyntax idn || !CuiTypes.Contains(idn.Identifier.ValueText))
                continue;

            var method = creation.Ancestors().OfType<MethodDeclarationSyntax>().FirstOrDefault();
            var scope = BuildLocalScope(method, fieldConstants);
            var el = ExtractElement(creation, scope);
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

    /// <summary>Collects const / static readonly string+number fields into a flat scope.</summary>
    private static Dictionary<string, object?> BuildFieldConstants(SyntaxNode root)
    {
        var map = new Dictionary<string, object?>();
        foreach (var field in root.DescendantNodes().OfType<FieldDeclarationSyntax>())
        {
            bool isConst = field.Modifiers.Any(SyntaxKind.ConstKeyword);
            bool isStaticReadonly = field.Modifiers.Any(SyntaxKind.StaticKeyword) && field.Modifiers.Any(SyntaxKind.ReadOnlyKeyword);
            if (!isConst && !isStaticReadonly) continue;

            foreach (var variable in field.Declaration.Variables)
            {
                if (variable.Initializer is { } init)
                {
                    var v = EvalLiteral(init.Value, map);
                    if (v != null) map[variable.Identifier.ValueText] = v;
                }
            }
        }
        return map;
    }

    /// <summary>Collects simple local variable declarations (type name = literal;) in a method.</summary>
    private static Dictionary<string, object?> BuildLocalScope(MethodDeclarationSyntax? method, Dictionary<string, object?> fieldConstants)
    {
        var scope = new Dictionary<string, object?>(fieldConstants);
        if (method == null) return scope;

        foreach (var local in method.DescendantNodes().OfType<LocalDeclarationStatementSyntax>())
        {
            foreach (var variable in local.Declaration.Variables)
            {
                if (variable.Initializer is { } init)
                {
                    var v = EvalLiteral(init.Value, scope);
                    if (v != null) scope[variable.Identifier.ValueText] = v;
                }
            }
        }
        return scope;
    }

    private static Dictionary<string, object?>? ExtractElement(ObjectCreationExpressionSyntax creation, Dictionary<string, object?> scope)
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
                        var val = EvalLiteral(assign.Right, scope);
                        if (val is string s)
                        {
                            if (prop == "Name") name = s;
                            else parent = s;
                        }
                    }
                    else if (prop == "Components")
                    {
                        ExtractComponentsBlock(assign.Right, components, scope);
                    }
                    else if (ShorthandTypes.TryGetValue(prop, out var compType))
                    {
                        var fields = ExtractInitializerFields(assign.Right, scope);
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
        if (creation.Parent is ArgumentSyntax arg
            && arg.Parent is ArgumentListSyntax argList
            && argList.Parent is InvocationExpressionSyntax)
        {
            var args = argList.Arguments;
            int idx = args.IndexOf(arg);
            if (idx >= 0)
            {
                if (idx + 1 < args.Count && parent == null)
                {
                    if (EvalLiteral(args[idx + 1].Expression, scope) is string ps) parent = ps;
                }
                if (idx + 2 < args.Count && name == null)
                {
                    if (EvalLiteral(args[idx + 2].Expression, scope) is string ns) name = ns;
                }
            }
        }

        // new CuiElement().Parent = "..." pattern (container initializer)
        if (parent == null && creation.Parent is MemberAccessExpressionSyntax memberAccess
            && memberAccess.Name.Identifier.ValueText == "Parent"
            && memberAccess.Parent is AssignmentExpressionSyntax parentAssign)
        {
            if (EvalLiteral(parentAssign.Right, scope) is string ps) parent = ps;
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

    private static void ExtractComponentsBlock(ExpressionSyntax expr, List<Dictionary<string, object?>> components, Dictionary<string, object?> scope)
    {
        foreach (var c in expr.DescendantNodesAndSelf().OfType<ObjectCreationExpressionSyntax>())
        {
            if (c.Type is not IdentifierNameSyntax idn) continue;
            if (!ComponentTypes.TryGetValue(idn.Identifier.ValueText, out var compType)) continue;
            var fields = ExtractInitializerFields(c, scope);
            var comp = new Dictionary<string, object?> { ["type"] = compType };
            foreach (var (k, v) in fields) comp[k] = v;
            components.Add(comp);
        }
    }

    private static Dictionary<string, object?> ExtractInitializerFields(ExpressionSyntax expr, Dictionary<string, object?> scope)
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
            var val = EvalLiteral(assign.Right, scope);
            if (val != null) fields[field] = val;
        }
        return fields;
    }

    private static object? EvalLiteral(ExpressionSyntax expr, Dictionary<string, object?> scope)
    {
        switch (expr)
        {
            case LiteralExpressionSyntax lit:
                return lit.Token.Value;
            case IdentifierNameSyntax idn:
                return scope.TryGetValue(idn.Identifier.ValueText, out var v) ? v : null;
            case MemberAccessExpressionSyntax member when member.Name is IdentifierNameSyntax:
                // Enum-like (TextAnchor.MiddleCenter) or object member (config.color).
                if (member.Expression is IdentifierNameSyntax baseIdn
                    && scope.TryGetValue(baseIdn.Identifier.ValueText, out var baseObj)
                    && baseObj is IReadOnlyDictionary<string, object?> obj)
                    return obj.TryGetValue(member.Name.Identifier.ValueText, out var mv) ? mv : null;
                return member.Name.Identifier.ValueText;
            case InvocationExpressionSyntax inv when inv.Expression is IdentifierNameSyntax invId
                && invId.Identifier.ValueText is "ToString" or "nameof":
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
