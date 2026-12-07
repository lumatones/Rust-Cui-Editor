using System.Globalization;
using System.Text.Json;
using System.Text.RegularExpressions;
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
        var configScope = BuildConfigScope(root);
        foreach (var (k, v) in configScope) fieldConstants[k] = v;

        var methodsByName = new Dictionary<string, MethodDeclarationSyntax>(StringComparer.Ordinal);
        foreach (var m in root.DescendantNodes().OfType<MethodDeclarationSyntax>())
        {
            if (m.Body == null && m.ExpressionBody == null) continue;
            methodsByName.TryAdd(m.Identifier.ValueText, m);
        }

        // Identify parameterized helper methods that are invoked by other methods so we
        // expand them with actual call-site arguments instead of emitting unexpanded templates.
        var calledHelpers = new HashSet<MethodDeclarationSyntax>();
        foreach (var inv in root.DescendantNodes().OfType<InvocationExpressionSyntax>())
        {
            if (inv.Expression is IdentifierNameSyntax idn
                && methodsByName.TryGetValue(idn.Identifier.ValueText, out var target)
                && target.ParameterList.Parameters.Count > 0
                && inv.Ancestors().OfType<MethodDeclarationSyntax>().FirstOrDefault() != target)
            {
                calledHelpers.Add(target);
            }
        }

        var elements = new List<Dictionary<string, object?>>();
        var warnings = new List<string>();

        foreach (var creation in root.DescendantNodes().OfType<ObjectCreationExpressionSyntax>())
        {
            if (IsInsideLoop(creation)) continue;
            if (creation.Type is not IdentifierNameSyntax idn || !CuiTypes.Contains(idn.Identifier.ValueText))
                continue;

            var method = creation.Ancestors().OfType<MethodDeclarationSyntax>().FirstOrDefault();
            if (method != null && calledHelpers.Contains(method)) continue;

            var scope = BuildLocalScope(method, fieldConstants);
            var el = ExtractElement(creation, scope);
            if (el != null) elements.Add(el);
        }

        // Expand top-level helper method invocations (outside loops).
        foreach (var inv in root.DescendantNodes().OfType<InvocationExpressionSyntax>())
        {
            if (IsInsideLoop(inv)) continue;
            if (inv.Expression is not IdentifierNameSyntax idn
                || !methodsByName.TryGetValue(idn.Identifier.ValueText, out var helper)
                || !calledHelpers.Contains(helper))
                continue;

            var caller = inv.Ancestors().OfType<MethodDeclarationSyntax>().FirstOrDefault();
            if (caller != null && calledHelpers.Contains(caller)) continue;

            var callerScope = BuildLocalScope(caller, fieldConstants);
            ExpandHelperInvocation(inv, helper, callerScope, fieldConstants, methodsByName, elements, 0);
        }

        // Unroll simple numeric `for` loops that build CUI elements (e.g. shop item lists).
        foreach (var loop in root.DescendantNodes().OfType<ForStatementSyntax>())
        {
            var method = loop.Ancestors().OfType<MethodDeclarationSyntax>().FirstOrDefault();
            if (method != null && calledHelpers.Contains(method)) continue;
            var scope = BuildLocalScope(method, fieldConstants);
            var bounds = ResolveForBounds(loop, scope);
            if (bounds is null) continue;

            var (varName, start, end, step, inclusive) = bounds.Value;
            var creations = loop.DescendantNodes().OfType<ObjectCreationExpressionSyntax>()
                .Where(c => c.Ancestors().OfType<ForStatementSyntax>().FirstOrDefault() == loop)
                .ToList();
            var loopInvs = loop.DescendantNodes().OfType<InvocationExpressionSyntax>()
                .Where(i => i.Ancestors().OfType<ForStatementSyntax>().FirstOrDefault() == loop)
                .ToList();

            for (double v = start; inclusive ? v <= end : v < end; v += step)
            {
                var iterScope = new Dictionary<string, object?>(scope) { [varName] = v };
                foreach (var creation in creations)
                {
                    if (creation.Type is not IdentifierNameSyntax cidn || !CuiTypes.Contains(cidn.Identifier.ValueText))
                        continue;
                    var el = ExtractElement(creation, iterScope);
                    if (el != null) elements.Add(el);
                }
                foreach (var inv in loopInvs)
                {
                    if (inv.Expression is IdentifierNameSyntax hId && methodsByName.TryGetValue(hId.Identifier.ValueText, out var helper))
                        ExpandHelperInvocation(inv, helper, iterScope, fieldConstants, methodsByName, elements, 0);
                }
            }
        }

        // Unroll foreach loops over inline arrays, local variables, or config collections.
        foreach (var loop in root.DescendantNodes().OfType<ForEachStatementSyntax>())
        {
            var method = loop.Ancestors().OfType<MethodDeclarationSyntax>().FirstOrDefault();
            if (method != null && calledHelpers.Contains(method)) continue;
            var scope = BuildLocalScope(method, fieldConstants);
            var values = ResolveForEachCollection(loop.Expression, scope);
            if (values is null) continue;

            var varName = loop.Identifier.ValueText;
            var creations = loop.DescendantNodes().OfType<ObjectCreationExpressionSyntax>()
                .Where(c => c.Ancestors().OfType<ForEachStatementSyntax>().FirstOrDefault() == loop)
                .ToList();
            var loopInvs = loop.DescendantNodes().OfType<InvocationExpressionSyntax>()
                .Where(i => i.Ancestors().OfType<ForEachStatementSyntax>().FirstOrDefault() == loop)
                .ToList();

            foreach (var value in values)
            {
                var iterScope = new Dictionary<string, object?>(scope) { [varName] = value };
                foreach (var creation in creations)
                {
                    if (creation.Type is not IdentifierNameSyntax cidn || !CuiTypes.Contains(cidn.Identifier.ValueText))
                        continue;
                    var el = ExtractElement(creation, iterScope);
                    if (el != null) elements.Add(el);
                }
                foreach (var inv in loopInvs)
                {
                    if (inv.Expression is IdentifierNameSyntax hId && methodsByName.TryGetValue(hId.Identifier.ValueText, out var helper))
                        ExpandHelperInvocation(inv, helper, iterScope, fieldConstants, methodsByName, elements, 0);
                }
            }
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

    /// <summary>
    /// Builds the plugin's Configuration object graph (nested classes + field
    /// initializers + constructor assignments) and exposes it as `_config`/`config`.
    /// </summary>
    private static Dictionary<string, object?> BuildConfigScope(SyntaxNode root)
    {
        var classMap = new Dictionary<string, Dictionary<string, string>>(StringComparer.Ordinal);
        foreach (var cls in root.DescendantNodes().OfType<ClassDeclarationSyntax>())
        {
            var name = cls.Identifier.ValueText;
            if (classMap.ContainsKey(name)) continue;
            var fields = new Dictionary<string, string>(StringComparer.Ordinal);
            foreach (var field in cls.Members.OfType<FieldDeclarationSyntax>())
            {
                foreach (var v in field.Declaration.Variables)
                    if (v.Initializer != null) fields[v.Identifier.ValueText] = v.Initializer.Value.ToString();
            }
            foreach (var ctor in cls.Members.OfType<ConstructorDeclarationSyntax>())
            {
                if (ctor.Body == null) continue;
                foreach (var stmt in ctor.Body.Statements)
                {
                    if (stmt is ExpressionStatementSyntax es
                        && es.Expression is AssignmentExpressionSyntax a
                        && a.Left is IdentifierNameSyntax lhs)
                        fields[lhs.Identifier.ValueText] = a.Right.ToString();
                }
            }
            classMap[name] = fields;
        }

        var cache = new Dictionary<string, Dictionary<string, object?>>(StringComparer.Ordinal);
        Dictionary<string, object?> ResolveClass(string name, int depth)
        {
            if (cache.TryGetValue(name, out var cached)) return cached;
            var obj = new Dictionary<string, object?>(StringComparer.Ordinal);
            cache[name] = obj;
            if (depth < 8 && classMap.TryGetValue(name, out var fields))
            {
                foreach (var (field, raw) in fields)
                {
                    var val = ResolveValue(raw, depth + 1);
                    if (val != null) obj[field] = val;
                }
            }
            return obj;
        }
        object? ResolveValue(string raw, int depth)
        {
            var text = raw.Trim();
            var newMatch = Regex.Match(text, @"^new\s+([A-Za-z_]\w*)");
            if (newMatch.Success) return ResolveClass(newMatch.Groups[1].Value, depth);
            return EvalRawLiteral(text);
        }

        // Prefer the type of the `_config`/`config` field, else the Oxide convention "Configuration".
        string configClass = "Configuration";
        foreach (var field in root.DescendantNodes().OfType<FieldDeclarationSyntax>())
        {
            foreach (var v in field.Declaration.Variables)
            {
                if (v.Identifier.ValueText is "_config" or "config")
                {
                    configClass = field.Declaration.Type.ToString();
                    break;
                }
            }
        }

        var configObj = ResolveClass(configClass, 0);
        return new Dictionary<string, object?>(StringComparer.Ordinal)
        {
            ["_config"] = configObj,
            ["config"] = configObj
        };
    }

    private static object? EvalRawLiteral(string text)
    {
        if (string.IsNullOrEmpty(text)) return null;
        var trimmed = text.Trim();
        if (trimmed.StartsWith("@\"", StringComparison.Ordinal))
            return trimmed.Length >= 3 ? trimmed[2..].TrimEnd('"').Replace("\"\"", "\"") : "";
        if (trimmed.StartsWith("\"", StringComparison.Ordinal))
        {
            var m = Regex.Match(trimmed, "^\"(.*)\"$", RegexOptions.Singleline);
            return m.Success ? m.Groups[1].Value : null;
        }
        if (trimmed.EndsWith("f", StringComparison.Ordinal)) trimmed = trimmed[..^1];
        if (double.TryParse(trimmed, NumberStyles.Float, CultureInfo.InvariantCulture, out var num)) return num;
        if (trimmed == "true") return true;
        if (trimmed == "false") return false;
        return null;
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
            case InterpolatedStringExpressionSyntax interp:
                return EvalInterpolatedString(interp, scope);
            case ConditionalExpressionSyntax cond:
                return IsTruthy(EvalLiteral(cond.Condition, scope))
                    ? EvalLiteral(cond.WhenTrue, scope)
                    : EvalLiteral(cond.WhenFalse, scope);
            case BinaryExpressionSyntax bin:
                return EvalBinary(bin, scope);
            case PrefixUnaryExpressionSyntax un:
                return EvalPrefixUnary(un, scope);
            case ElementAccessExpressionSyntax elem:
                return EvalElementAccess(elem, scope);
            case SwitchExpressionSyntax sw:
                return EvalSwitchExpression(sw, scope);
            case ParenthesizedExpressionSyntax paren:
                return EvalLiteral(paren.Expression, scope);
            case IdentifierNameSyntax idn:
                return scope.TryGetValue(idn.Identifier.ValueText, out var v) ? v : null;
            case MemberAccessExpressionSyntax:
                return ResolveMemberChain(expr, scope);
            case InvocationExpressionSyntax inv when inv.Expression is IdentifierNameSyntax invId
                && invId.Identifier.ValueText is "ToString" or "nameof":
                return null;
            case InvocationExpressionSyntax inv when inv.Expression is MemberAccessExpressionSyntax ma:
                return EvalCollectionMethod(ma, inv.ArgumentList, scope);
            case ImplicitArrayCreationExpressionSyntax ia when ia.Initializer != null:
                return ia.Initializer.Expressions.Select(e => EvalLiteral(e, scope)).ToArray();
            case ArrayCreationExpressionSyntax ac when ac.Initializer != null:
                return ac.Initializer.Expressions.Select(e => EvalLiteral(e, scope)).ToArray();
            case CollectionExpressionSyntax col:
                return col.Elements.OfType<ExpressionElementSyntax>().Select(e => EvalLiteral(e.Expression, scope)).ToArray();
            case ObjectCreationExpressionSyntax oc when oc.Initializer != null:
                return EvalObjectOrDictionaryInitializer(oc.Initializer, scope);
            case ImplicitObjectCreationExpressionSyntax ioc when ioc.Initializer != null:
                return EvalObjectOrDictionaryInitializer(ioc.Initializer, scope);
            default:
                return null;
        }
    }

    /// <summary>
    /// Resolves a member-access chain like `_config.Ui.MainPanel.Width` by walking the
    /// object graph. Single-level accesses on unknown bases fall back to the last
    /// segment (enum-like, e.g. TextAnchor.MiddleCenter → "MiddleCenter").
    /// </summary>
    private static object? ResolveMemberChain(ExpressionSyntax expr, Dictionary<string, object?> scope)
    {
        var parts = new List<string>();
        ExpressionSyntax? cur = expr;
        while (cur is MemberAccessExpressionSyntax m)
        {
            parts.Insert(0, m.Name.Identifier.ValueText);
            cur = m.Expression;
        }

        if (cur is not IdentifierNameSyntax baseIdn)
            return null;

        if (!scope.TryGetValue(baseIdn.Identifier.ValueText, out var baseVal))
            return parts.Count == 1 ? parts[0] : null;

        object? current = baseVal;
        foreach (var part in parts)
        {
            if (current is IReadOnlyDictionary<string, object?> dict && dict.TryGetValue(part, out var v))
                current = v;
            else
                return null;
        }
        return current;
    }

    private static object EvalObjectOrDictionaryInitializer(InitializerExpressionSyntax init, Dictionary<string, object?> scope)
    {
        bool looksLikeDict = init.Expressions.Any(e =>
            (e is AssignmentExpressionSyntax a && a.Left is ImplicitElementAccessSyntax)
            || e.IsKind(SyntaxKind.ComplexElementInitializerExpression));

        if (!looksLikeDict)
            return init.Expressions.Select(e => EvalLiteral(e, scope)).ToArray();

        var dict = new Dictionary<string, object?>(StringComparer.Ordinal);
        foreach (var e in init.Expressions)
        {
            if (e is AssignmentExpressionSyntax a && a.Left is ImplicitElementAccessSyntax iea && iea.ArgumentList.Arguments.Count > 0)
            {
                string key = ToStr(EvalLiteral(iea.ArgumentList.Arguments[0].Expression, scope));
                dict[key] = EvalLiteral(a.Right, scope);
            }
            else if (e is InitializerExpressionSyntax pair && pair.Expressions.Count >= 2)
            {
                string key = ToStr(EvalLiteral(pair.Expressions[0], scope));
                dict[key] = EvalLiteral(pair.Expressions[1], scope);
            }
        }
        return dict;
    }

    private static object? EvalCollectionMethod(MemberAccessExpressionSyntax ma, ArgumentListSyntax argList, Dictionary<string, object?> scope)
    {
        string method = ma.Name.Identifier.ValueText;
        if (method is not ("Skip" or "Take" or "ToArray" or "ToList"))
            return null;

        var target = EvalLiteral(ma.Expression, scope);
        if (target is not IEnumerable<object?> seq || target is string)
            return null;

        if (method is "ToArray" or "ToList")
            return seq.ToArray();

        int count = 0;
        if (argList.Arguments.Count > 0)
        {
            var argVal = EvalLiteral(argList.Arguments[0].Expression, scope);
            count = Math.Max(0, (int)ToDouble(argVal));
        }

        return method == "Skip" ? seq.Skip(count).ToArray() : seq.Take(count).ToArray();
    }

    private static bool IsTruthy(object? v) => v switch
    {
        bool b => b,
        string s => s.Length > 0,
        IConvertible c => Convert.ToDouble(c, CultureInfo.InvariantCulture) != 0,
        null => false,
        _ => true
    };

    private static double ToDouble(object? v) =>
        v is IConvertible c ? Convert.ToDouble(c, CultureInfo.InvariantCulture) : 0;

    private static string ToStr(object? v) =>
        v == null ? "" : Convert.ToString(v, CultureInfo.InvariantCulture) ?? "";

    private static string? EvalInterpolatedString(InterpolatedStringExpressionSyntax interp, Dictionary<string, object?> scope)
    {
        var sb = new System.Text.StringBuilder();
        foreach (var part in interp.Contents)
        {
            switch (part)
            {
                case InterpolatedStringTextSyntax text:
                    sb.Append(text.TextToken.ValueText);
                    break;
                case InterpolationSyntax ins:
                    var val = EvalLiteral(ins.Expression, scope);
                    if (ins.FormatClause != null)
                        sb.Append(FormatInterpolated(val, ins.FormatClause.FormatStringToken.ValueText));
                    else
                        sb.Append(ToStr(val));
                    break;
            }
        }
        return sb.ToString();
    }

    private static string FormatInterpolated(object? val, string fmt)
    {
        if (val == null) return "";
        if (string.IsNullOrEmpty(fmt)) return ToStr(val);
        var m = Regex.Match(fmt, "^([FNfn])(\\d+)$");
        if (m.Success)
        {
            int digits = int.Parse(m.Groups[2].Value, CultureInfo.InvariantCulture);
            double d = ToDouble(val);
            return (m.Groups[1].Value == "N" || m.Groups[1].Value == "n")
                ? d.ToString("N" + digits, CultureInfo.InvariantCulture)
                : d.ToString("F" + digits, CultureInfo.InvariantCulture);
        }
        return ToStr(val);
    }

    private static object? EvalBinary(BinaryExpressionSyntax bin, Dictionary<string, object?> scope)
    {
        var left = EvalLiteral(bin.Left, scope);
        var right = EvalLiteral(bin.Right, scope);
        switch (bin.OperatorToken.Text)
        {
            case "+":
                if (left is string || right is string) return ToStr(left) + ToStr(right);
                return ToDouble(left) + ToDouble(right);
            case "-": return ToDouble(left) - ToDouble(right);
            case "*": return ToDouble(left) * ToDouble(right);
            case "/": return ToDouble(left) / ToDouble(right);
            case "%": return ToDouble(left) % ToDouble(right);
            case "==": return object.Equals(left, right);
            case "!=": return !object.Equals(left, right);
            case "&&": return IsTruthy(left) && IsTruthy(right);
            case "||": return IsTruthy(left) || IsTruthy(right);
            case "<": return ToDouble(left) < ToDouble(right);
            case ">": return ToDouble(left) > ToDouble(right);
            case "<=": return ToDouble(left) <= ToDouble(right);
            case ">=": return ToDouble(left) >= ToDouble(right);
            default: return null;
        }
    }

    private static object? EvalPrefixUnary(PrefixUnaryExpressionSyntax un, Dictionary<string, object?> scope)
    {
        var operand = EvalLiteral(un.Operand, scope);
        switch (un.OperatorToken.Text)
        {
            case "!": return !IsTruthy(operand);
            case "-": return -ToDouble(operand);
            case "+": return ToDouble(operand);
            default: return null;
        }
    }

    private static object? EvalElementAccess(ElementAccessExpressionSyntax elem, Dictionary<string, object?> scope)
    {
        var baseVal = EvalLiteral(elem.Expression, scope);
        if (elem.ArgumentList.Arguments.Count == 0) return null;
        var keyVal = EvalLiteral(elem.ArgumentList.Arguments[0].Expression, scope);
        var key = ToStr(keyVal);

        if (baseVal is IReadOnlyDictionary<string, object?> dict && dict.TryGetValue(key, out var dv))
            return dv;
        if (baseVal is Array arr && int.TryParse(key, NumberStyles.Integer, CultureInfo.InvariantCulture, out var idx)
            && idx >= 0 && idx < arr.Length)
            return arr.GetValue(idx);
        return null;
    }

    private static object? EvalSwitchExpression(SwitchExpressionSyntax sw, Dictionary<string, object?> scope)
    {
        var gov = EvalLiteral(sw.GoverningExpression, scope);
        foreach (var arm in sw.Arms)
        {
            switch (arm.Pattern)
            {
                case ConstantPatternSyntax cp when object.Equals(gov, EvalLiteral(cp.Expression, scope)):
                    return EvalLiteral(arm.Expression, scope);
                case DiscardPatternSyntax:
                    return EvalLiteral(arm.Expression, scope);
            }
        }
        return null;
    }

    private static bool IsInsideLoop(SyntaxNode node) =>
        node.Ancestors().Any(a => a is ForStatementSyntax or ForEachStatementSyntax);

    /// <summary>
    /// Resolves a simple numeric `for` loop into (varName, start, end, step, inclusive).
    /// Supports `for (int i = start; i &lt; end; i++)`, `&lt;=` and `i += step`.
    /// </summary>
    private static (string name, double start, double end, double step, bool inclusive)? ResolveForBounds(
        ForStatementSyntax loop, Dictionary<string, object?> scope)
    {
        if (loop.Declaration?.Variables.Count != 1) return null;
        var variable = loop.Declaration.Variables[0];
        if (variable.Initializer?.Value == null) return null;
        var name = variable.Identifier.ValueText;
        double start = ToDouble(EvalLiteral(variable.Initializer.Value, scope));

        if (loop.Condition is not BinaryExpressionSyntax cond) return null;
        bool inclusive;
        if (cond.OperatorToken.IsKind(SyntaxKind.LessThanToken)) inclusive = false;
        else if (cond.OperatorToken.IsKind(SyntaxKind.LessThanEqualsToken)) inclusive = true;
        else return null; // descending loops (i > n) are unsupported
        double end = ToDouble(EvalLiteral(cond.Right, scope));

        double step = 1;
        if (loop.Incrementors.Count > 0)
        {
            var inc = loop.Incrementors[0];
            if (inc is PostfixUnaryExpressionSyntax or PrefixUnaryExpressionSyntax)
                step = 1;
            else if (inc is AssignmentExpressionSyntax a && a.OperatorToken.IsKind(SyntaxKind.AddAssignmentExpression))
                step = ToDouble(EvalLiteral(a.Right, scope));
            else
                return null;
        }
        if (step <= 0) return null;

        return (name, start, end, step, inclusive);
    }

    /// <summary>
    /// Expands a helper method invocation by binding its parameters to evaluated call-site arguments
    /// and extracting all CUI elements (plus nested helper calls up to depth 4).
    /// </summary>
    private static void ExpandHelperInvocation(
        InvocationExpressionSyntax inv,
        MethodDeclarationSyntax helper,
        Dictionary<string, object?> callerScope,
        Dictionary<string, object?> fieldConstants,
        Dictionary<string, MethodDeclarationSyntax> methodsByName,
        List<Dictionary<string, object?>> elements,
        int depth)
    {
        if (depth >= 4) return;

        var helperScope = new Dictionary<string, object?>(fieldConstants);
        var args = inv.ArgumentList.Arguments;
        var parameters = helper.ParameterList.Parameters;
        for (int i = 0; i < parameters.Count; i++)
        {
            string pName = parameters[i].Identifier.ValueText;
            if (i < args.Count)
                helperScope[pName] = EvalLiteral(args[i].Expression, callerScope);
            else if (parameters[i].Default is { } def)
                helperScope[pName] = EvalLiteral(def.Value, helperScope);
        }

        // Merge local declarations evaluated under the bound parameter scope.
        foreach (var local in helper.DescendantNodes().OfType<LocalDeclarationStatementSyntax>())
        {
            foreach (var variable in local.Declaration.Variables)
            {
                if (variable.Initializer is { } init)
                {
                    var v = EvalLiteral(init.Value, helperScope);
                    if (v != null) helperScope[variable.Identifier.ValueText] = v;
                }
            }
        }

        foreach (var creation in helper.DescendantNodes().OfType<ObjectCreationExpressionSyntax>())
        {
            if (IsInsideLoop(creation)) continue;
            if (creation.Type is not IdentifierNameSyntax idn || !CuiTypes.Contains(idn.Identifier.ValueText))
                continue;
            var el = ExtractElement(creation, helperScope);
            if (el != null) elements.Add(el);
        }

        foreach (var nestedInv in helper.DescendantNodes().OfType<InvocationExpressionSyntax>())
        {
            if (IsInsideLoop(nestedInv)) continue;
            if (nestedInv.Expression is IdentifierNameSyntax nid
                && methodsByName.TryGetValue(nid.Identifier.ValueText, out var nestedHelper)
                && nestedHelper != helper)
            {
                ExpandHelperInvocation(nestedInv, nestedHelper, helperScope, fieldConstants, methodsByName, elements, depth + 1);
            }
        }
    }

    /// <summary>Resolves a foreach collection for inline arrays, local variables, or config collections.</summary>
    private static List<object?>? ResolveForEachCollection(ExpressionSyntax expr, Dictionary<string, object?> scope)
    {
        ExpressionSyntax target = expr;
        if (target is ParenthesizedExpressionSyntax paren) target = paren.Expression;

        var evaluated = EvalLiteral(target, scope);
        if (evaluated is IEnumerable<object?> seq && evaluated is not string)
            return seq.ToList();
        if (evaluated is Array arr)
            return arr.Cast<object?>().ToList();

        InitializerExpressionSyntax? init = target switch
        {
            ImplicitArrayCreationExpressionSyntax ia => ia.Initializer,
            ArrayCreationExpressionSyntax ac => ac.Initializer,
            _ => null
        };
        if (init is null) return null;

        var result = new List<object?>();
        foreach (var e in init.Expressions)
            result.Add(EvalLiteral(e, scope));
        return result;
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
