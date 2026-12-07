// @ts-check
// Multi-Format Rust CUI Code Generator (Oxide Plugin .cs, CuiBuilder, Raw CuiElement, CUI JSON)
window.CuiCodegen = (() => {

    function csStr(val) {
        if (val === null || val === undefined) return 'null';
        return '"' + String(val)
            .replace(/\\/g, '\\\\')
            .replace(/"/g, '\\"')
            .replace(/\r/g, '')
            .replace(/\n/g, '\\n') + '"';
    }

    function csFloat(n) {
        const num = Number(n) || 0;
        const s = Number.isInteger(num) ? `${num}` : `${Math.round(num * 1000) / 1000}`;
        return `${s}f`;
    }

    // Returns the numeric value, falling back to `def` only for null/empty/NaN —
    // not for a legitimate `0`.
    function numOr(val, def) {
        if (val === null || val === undefined || val === '') return def;
        const n = Number(val);
        return Number.isFinite(n) ? n : def;
    }

    function sanitizeIdentifier(name, fallback = 'Element') {
        let s = (name || fallback).replace(/[^a-zA-Z0-9_]/g, '_');
        if (!s || /^[0-9]/.test(s)) s = '_' + s;
        return s;
    }

    function sanitizeConstName(name) {
        return 'UI_' + sanitizeIdentifier(name, 'MAIN')
            .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
            .toUpperCase();
    }

    // Check if an element has non-default rect transforms (rotation, pivot, setParent, setTransformIndex)
    function hasExtraRect(rect) {
        return (Number(rect.rotation) || 0) !== 0
            || (rect.pivot && rect.pivot !== '0.5 0.5')
            || Boolean(rect.setParent)
            || (Number(rect.setTransformIndex) || 0) !== 0;
    }

    function buildRectPropsCompact(rect) {
        const parts = [
            `AnchorMin = ${csStr(rect.anchorMin || '0 0')}`,
            `AnchorMax = ${csStr(rect.anchorMax || '1 1')}`
        ];
        if (rect.offsetMin && rect.offsetMin !== '0 0') parts.push(`OffsetMin = ${csStr(rect.offsetMin)}`);
        if (rect.offsetMax && rect.offsetMax !== '0 0') parts.push(`OffsetMax = ${csStr(rect.offsetMax)}`);
        if (Number(rect.rotation)) parts.push(`Rotation = ${csFloat(rect.rotation)}`);
        if (rect.pivot && rect.pivot !== '0.5 0.5') parts.push(`Pivot = ${csStr(rect.pivot)}`);
        if (rect.setParent) parts.push(`SetParent = ${csStr(rect.setParent)}`);
        if (Number(rect.setTransformIndex)) parts.push(`SetTransformIndex = ${Math.round(rect.setTransformIndex)}`);
        return parts.join(', ');
    }

    // ─────────────────────────────────────────────────────────────────
    // 1. Raw Rust CUI JSON (compatible with CuiHelper.FromJson / AddUi)
    // ─────────────────────────────────────────────────────────────────
    function generateJson(roots, pretty = true) {
        const out = [];

        function emitNode(node, parentName) {
            if (node.visible === false) return;

            const comps = [];

            if (node.image?.enabled && !node.button?.enabled) {
                const c = {
                    type: 'UnityEngine.UI.Image',
                    color: node.image.color || '1 1 1 1'
                };
                if (node.image.sprite) c.sprite = node.image.sprite;
                if (node.image.material) c.material = node.image.material;
                if (node.image.imageType && node.image.imageType !== 'Simple') c.imagetype = node.image.imageType;
                if (node.image.slice) c.slice = node.image.slice;
                if (node.image.fillCenter === false) c.fillCenter = false;
                if (Number(node.image.ppuMultiplier) && Number(node.image.ppuMultiplier) !== 1) c.ppuMultiplier = Number(node.image.ppuMultiplier);
                if (Number(node.image.fadeIn)) c.fadeIn = Number(node.image.fadeIn);
                comps.push(c);
            }

            if (node.itemIcon?.enabled) {
                const c = {
                    type: 'UnityEngine.UI.Image',
                    itemid: Number(node.itemIcon.itemId) || 0,
                    color: node.itemIcon.color || '1 1 1 1'
                };
                if (Number(node.itemIcon.skinId)) c.skinid = Number(node.itemIcon.skinId);
                if (Number(node.itemIcon.ppuMultiplier) && Number(node.itemIcon.ppuMultiplier) !== 1) c.ppuMultiplier = Number(node.itemIcon.ppuMultiplier);
                if (Number(node.itemIcon.fadeIn)) c.fadeIn = Number(node.itemIcon.fadeIn);
                comps.push(c);
            }

            if (node.rawImage?.enabled) {
                const c = {
                    type: 'UnityEngine.UI.RawImage',
                    color: node.rawImage.color || '1 1 1 1'
                };
                if (node.rawImage.url) c.url = node.rawImage.url;
                if (node.rawImage.png) c.png = node.rawImage.png;
                if (node.rawImage.steamId) c.steamid = node.rawImage.steamId;
                if (node.rawImage.sprite) c.sprite = node.rawImage.sprite;
                if (node.rawImage.material) c.material = node.rawImage.material;
                if (Number(node.rawImage.fadeIn)) c.fadeIn = Number(node.rawImage.fadeIn);
                comps.push(c);
            }

            if (node.button?.enabled) {
                const c = {
                    type: 'UnityEngine.UI.Button',
                    color: node.button.color || node.button.normalColor || '0.4 0.4 0.4 1'
                };
                if (node.button.command) c.command = node.button.command;
                if (node.button.close) c.close = node.button.close;
                if (node.button.sprite) c.sprite = node.button.sprite;
                if (node.button.material) c.material = node.button.material;
                if (node.button.imageType && node.button.imageType !== 'Simple') c.imagetype = node.button.imageType;
                if (node.button.normalColor) c.normalColor = node.button.normalColor;
                if (node.button.highlightedColor) c.highlightedColor = node.button.highlightedColor;
                if (node.button.pressedColor) c.pressedColor = node.button.pressedColor;
                if (node.button.selectedColor) c.selectedColor = node.button.selectedColor;
                if (node.button.disabledColor) c.disabledColor = node.button.disabledColor;
                if (Number(node.button.colorMultiplier) !== 1) c.colorMultiplier = Number(node.button.colorMultiplier);
                if (node.button.fadeDuration !== null && node.button.fadeDuration !== undefined) c.fadeDuration = Number(node.button.fadeDuration);
                if (node.button.interactable === false) c.interactable = false;
                if (Number(node.button.fadeIn)) c.fadeIn = Number(node.button.fadeIn);
                comps.push(c);
            }

            if (node.text?.enabled && !node.button?.enabled) {
                const c = {
                    type: 'UnityEngine.UI.Text',
                    text: node.text.text ?? '',
                    fontSize: Number(node.text.fontSize) || 14,
                    font: node.text.font || 'assets/content/ui/fonts/robotocondensed-regular.ttf',
                    align: node.text.align || 'MiddleCenter',
                    color: node.text.color || '1 1 1 1'
                };
                if (node.text.verticalOverflow && node.text.verticalOverflow !== 'Truncate') c.verticalOverflow = node.text.verticalOverflow;
                if (Number(node.text.fadeIn)) c.fadeIn = Number(node.text.fadeIn);
                comps.push(c);
            }

            if (node.input?.enabled) {
                const c = {
                    type: 'UnityEngine.UI.InputField',
                    text: node.input.text ?? '',
                    fontSize: Number(node.input.fontSize) || 14,
                    font: node.input.font || 'assets/content/ui/fonts/robotocondensed-regular.ttf',
                    align: node.input.align || 'MiddleLeft',
                    color: node.input.color || '1 1 1 1',
                    characterLimit: Number(node.input.charsLimit) || 128,
                    command: node.input.command || '',
                    lineType: node.input.lineType || 'SingleLine',
                    needsKeyboard: node.input.needsKeyboard !== false
                };
                if (node.input.readOnly) c.readOnly = true;
                if (node.input.isPassword) c.isPassword = true;
                if (node.input.hudMenuInput) c.hudMenuInput = true;
                if (node.input.autofocus) c.autofocus = true;
                if (node.input.placeholderId) c.placeholderId = node.input.placeholderId;
                if (node.input.interactable === false) c.interactable = false;
                if (Number(node.input.fadeIn)) c.fadeIn = Number(node.input.fadeIn);
                comps.push(c);
            }

            if (node.countdown?.enabled) {
                const c = {
                    type: 'Countdown',
                    startTime: Number(node.countdown.startTime) || 0,
                    endTime: Number(node.countdown.endTime) || 0,
                    step: numOr(node.countdown.step, -1),
                    interval: numOr(node.countdown.interval, 1),
                    timerFormat: node.countdown.timerFormat || 'MinutesSeconds',
                    destroyIfDone: Boolean(node.countdown.destroyIfDone)
                };
                if (node.countdown.numberFormat) c.numberFormat = node.countdown.numberFormat;
                if (node.countdown.command) c.command = node.countdown.command;
                if (Number(node.countdown.fadeIn)) c.fadeIn = Number(node.countdown.fadeIn);
                comps.push(c);
            }

            if (node.scrollView?.enabled) {
                const sv = node.scrollView;
                const c = {
                    type: 'UnityEngine.UI.ScrollView',
                    contentTransform: {
                        anchormin: '0 1',
                        anchormax: '1 1',
                        offsetmin: `0 -${Number(sv.contentHeight) || 600}`,
                        offsetmax: '0 0'
                    },
                    horizontal: Boolean(sv.horizontal),
                    vertical: Boolean(sv.vertical),
                    movementType: sv.movementType || 'Elastic',
                    elasticity: numOr(sv.elasticity, 0.1),
                    inertia: Boolean(sv.inertia),
                    decelerationRate: Number(sv.decelerationRate) || 0.135,
                    scrollSensitivity: Number(sv.scrollSensitivity) || 30
                };
                if (sv.vertical) {
                    c.verticalScrollbar = {
                        size: Number(sv.scrollbarSize) || 4,
                        handleColor: sv.handleColor || '0.7 0.7 0.7 0.5',
                        highlightColor: sv.highlightColor || '1 1 1 0.5',
                        pressedColor: sv.pressedColor || '0.5 0.5 0.5 0.8',
                        trackColor: sv.trackColor || '0 0 0 0.2',
                        autoHide: Boolean(sv.autoHide)
                    };
                }
                if (sv.horizontal) {
                    c.horizontalScrollbar = {
                        size: Number(sv.scrollbarSize) || 4,
                        handleColor: sv.handleColor || '0.7 0.7 0.7 0.5',
                        trackColor: sv.trackColor || '0 0 0 0.2',
                        autoHide: Boolean(sv.autoHide)
                    };
                }
                comps.push(c);
            }

            if (node.layoutGroup?.enabled) {
                const lg = node.layoutGroup;
                if (lg.mode === 'Grid') {
                    comps.push({
                        type: 'UnityEngine.UI.GridLayoutGroup',
                        cellSize: lg.cellSize || '100 100',
                        spacing: lg.gridSpacing || '5 5',
                        startCorner: lg.startCorner || 'UpperLeft',
                        startAxis: lg.startAxis || 'Horizontal',
                        childAlignment: lg.childAlignment || 'UpperLeft',
                        constraint: lg.constraint || 'FixedColumnCount',
                        constraintCount: Number(lg.constraintCount) || 4,
                        padding: lg.padding || '0 0 0 0'
                    });
                } else {
                    comps.push({
                        type: lg.mode === 'Horizontal' ? 'UnityEngine.UI.HorizontalLayoutGroup' : 'UnityEngine.UI.VerticalLayoutGroup',
                        spacing: Number(lg.spacing) || 0,
                        childAlignment: lg.childAlignment || 'MiddleLeft',
                        childForceExpandWidth: Boolean(lg.childForceExpandWidth),
                        childForceExpandHeight: Boolean(lg.childForceExpandHeight),
                        childControlWidth: Boolean(lg.childControlWidth),
                        childControlHeight: Boolean(lg.childControlHeight),
                        padding: lg.padding || '0 0 0 0'
                    });
                }
            }

            // Modifiers
            const m = node.modifiers || {};
            if (m.outline?.enabled) {
                comps.push({
                    type: 'UnityEngine.UI.Outline',
                    color: m.outline.color || '0 0 0 1',
                    distance: m.outline.distance || '1 -1',
                    useGraphicAlpha: Boolean(m.outline.useGraphicAlpha)
                });
            }
            if (m.mask?.enabled) {
                comps.push({ type: 'UnityEngine.UI.Mask', showMaskGraphic: Boolean(m.mask.showMaskGraphic) });
            }
            if (m.canvasGroup?.enabled) {
                const cg = { type: 'UnityEngine.UI.CanvasGroup', alpha: Number(m.canvasGroup.alpha ?? 1), blocksRaycasts: Boolean(m.canvasGroup.blocksRaycasts), interactable: Boolean(m.canvasGroup.interactable) };
                if (m.canvasGroup.fade) cg.fade = m.canvasGroup.fade;
                comps.push(cg);
            }
            if (m.contentSizeFitter?.enabled) {
                comps.push({ type: 'UnityEngine.UI.ContentSizeFitter', horizontalFit: m.contentSizeFitter.horizontalFit || 'PreferredSize', verticalFit: m.contentSizeFitter.verticalFit || 'PreferredSize' });
            }
            if (m.layoutElement?.enabled) {
                const le = { type: 'UnityEngine.UI.LayoutElement' };
                if (m.layoutElement.preferredWidth >= 0) le.preferredWidth = Number(m.layoutElement.preferredWidth);
                if (m.layoutElement.preferredHeight >= 0) le.preferredHeight = Number(m.layoutElement.preferredHeight);
                if (m.layoutElement.minWidth >= 0) le.minWidth = Number(m.layoutElement.minWidth);
                if (m.layoutElement.minHeight >= 0) le.minHeight = Number(m.layoutElement.minHeight);
                if (m.layoutElement.flexibleWidth >= 0) le.flexibleWidth = Number(m.layoutElement.flexibleWidth);
                if (m.layoutElement.flexibleHeight >= 0) le.flexibleHeight = Number(m.layoutElement.flexibleHeight);
                if (m.layoutElement.ignoreLayout) le.ignoreLayout = true;
                comps.push(le);
            }
            if (m.tooltip?.enabled) {
                comps.push({
                    type: 'Tooltip',
                    text: m.tooltip.text || '',
                    tooltipType: m.tooltip.tooltipType || 'Default',
                    offset: m.tooltip.offset || '0 10',
                    useCentre: Boolean(m.tooltip.useCentre),
                    delay: m.tooltip.delay || 'Short',
                    position: m.tooltip.position || 'Auto'
                });
            }
            if (m.draggable?.enabled) {
                comps.push({
                    type: 'Draggable',
                    limitToParent: Boolean(m.draggable.limitToParent),
                    maxDistance: Number(m.draggable.maxDistance) || 0,
                    allowSwapping: Boolean(m.draggable.allowSwapping),
                    dropAnywhere: Boolean(m.draggable.dropAnywhere),
                    dragAlpha: Number(m.draggable.dragAlpha ?? 0.6),
                    keepOnTop: Boolean(m.draggable.keepOnTop),
                    positionRPC: m.draggable.positionRpc || 'NormalizedScreen',
                    filter: m.draggable.filter || '',
                    parentPadding: m.draggable.parentPadding || '0 0 0 0',
                    anchorOffset: m.draggable.anchorOffset || '0 0',
                    moveToAnchor: Boolean(m.draggable.moveToAnchor),
                    rebuildAnchor: Boolean(m.draggable.rebuildAnchor)
                });
            }
            if (m.slot?.enabled) {
                comps.push({ type: 'Slot', filter: m.slot.filter || '' });
            }

            // RectTransform
            const rectObj = {
                type: 'RectTransform',
                anchormin: node.rect.anchorMin || '0 0',
                anchormax: node.rect.anchorMax || '1 1',
                offsetmin: node.rect.offsetMin || '0 0',
                offsetmax: node.rect.offsetMax || '0 0'
            };
            if (Number(node.rect.rotation)) rectObj.rotation = Number(node.rect.rotation);
            if (node.rect.pivot && node.rect.pivot !== '0.5 0.5') rectObj.pivot = node.rect.pivot;
            if (node.rect.setParent) rectObj.setParent = node.rect.setParent;
            if (Number(node.rect.setTransformIndex)) rectObj.setTransformIndex = Number(node.rect.setTransformIndex);
            comps.push(rectObj);

            if (node.cursorEnabled) comps.push({ type: 'NeedsCursor' });
            if (node.keyboardEnabled) comps.push({ type: 'NeedsKeyboard' });

            const el = {
                name: node.name,
                parent: parentName,
                components: comps
            };
            if (node.destroyUi) el.destroyUi = node.destroyUi;
            if (Number(node.fadeOut)) el.fadeOut = Number(node.fadeOut);
            if (node.update) el.update = true;
            if (node.activeSelf !== null && node.activeSelf !== undefined) el.activeSelf = Boolean(node.activeSelf);

            out.push(el);

            // Note: In Rust CUI, CuiButton text is rendered via a child CuiTextComponent element in JSON!
            if (node.button?.enabled && node.text?.enabled && node.text.text) {
                out.push({
                    name: node.name + '_Text',
                    parent: node.name,
                    components: [
                        {
                            type: 'UnityEngine.UI.Text',
                            text: node.text.text,
                            fontSize: Number(node.text.fontSize) || 14,
                            font: node.text.font || 'assets/content/ui/fonts/robotocondensed-regular.ttf',
                            align: node.text.align || 'MiddleCenter',
                            color: node.text.color || '1 1 1 1'
                        },
                        {
                            type: 'RectTransform',
                            anchormin: '0 0',
                            anchormax: '1 1',
                            offsetmin: '0 0',
                            offsetmax: '0 0'
                        }
                    ]
                });
            }

            if (node.children && node.children.length) {
                for (const child of node.children) {
                    emitNode(child, node.name);
                }
            }
        }

        for (const root of roots) {
            emitNode(root, root.layer || 'Overlay');
        }

        return pretty ? JSON.stringify(out, null, 2) : JSON.stringify(out);
    }

    // ─────────────────────────────────────────────────────────────────
    // 2. Raw Oxide.Game.Rust.Cui C# Code (Compact + Smart Pattern Loops)
    // ─────────────────────────────────────────────────────────────────
    function getShapeSignature(node) {
        const flags = [
            node.kind,
            node.rect.anchorMin, node.rect.anchorMax, node.rect.offsetMin, node.rect.offsetMax,
            node.image?.enabled ? 'I' : '', node.image?.sprite || '', node.image?.material || '', node.image?.imageType || '',
            node.button?.enabled ? 'B' : '', node.button?.sprite || '', node.button?.imageType || '',
            node.text?.enabled ? 'T' : '', node.text?.fontSize || '', node.text?.align || '',
            node.itemIcon?.enabled ? 'M' : '',
            node.rawImage?.enabled ? 'R' : '',
            node.input?.enabled ? 'P' : '',
            node.countdown?.enabled ? 'C' : '',
            node.modifiers?.tooltip?.enabled ? 'Tip' : '',
            node.modifiers?.outline?.enabled ? 'Out' : ''
        ].join('|');
        const kids = (node.children || []).map(getShapeSignature).join(',');
        return `${flags}[${kids}]`;
    }

    function flattenSubtree(node, path = '0', out = []) {
        out.push({ path, node });
        (node.children || []).forEach((ch, idx) => flattenSubtree(ch, `${path}.${idx}`, out));
        return out;
    }

    const VARYING_FIELDS = [
        { path: 'text.text', csType: 'string', read: n => n.text?.enabled ? (n.text.text ?? '') : null, fmt: v => csStr(v) },
        { path: 'text.color', csType: 'string', read: n => n.text?.enabled ? (n.text.color || '1 1 1 1') : null, fmt: v => csStr(v) },
        { path: 'image.color', csType: 'string', read: n => (n.image?.enabled && !n.button?.enabled) ? (n.image.color || '1 1 1 1') : null, fmt: v => csStr(v) },
        { path: 'button.color', csType: 'string', read: n => n.button?.enabled ? (n.button.color || n.button.normalColor || '0.4 0.4 0.4 1') : null, fmt: v => csStr(v) },
        { path: 'button.normalColor', csType: 'string', read: n => n.button?.enabled ? (n.button.normalColor || '') : null, fmt: v => csStr(v) },
        { path: 'button.command', csType: 'string', read: n => n.button?.enabled ? (n.button.command || '') : null, fmt: v => csStr(v) },
        { path: 'itemIcon.itemId', csType: 'int', read: n => n.itemIcon?.enabled ? Math.round(n.itemIcon.itemId || 0) : null, fmt: v => String(v) },
        { path: 'itemIcon.skinId', csType: 'ulong', read: n => n.itemIcon?.enabled ? Math.round(n.itemIcon.skinId || 0) : null, fmt: v => `${v}UL` },
        { path: 'rawImage.url', csType: 'string', read: n => n.rawImage?.enabled ? (n.rawImage.url || '') : null, fmt: v => csStr(v) },
        { path: 'rawImage.png', csType: 'string', read: n => n.rawImage?.enabled ? (n.rawImage.png || '') : null, fmt: v => csStr(v) },
        { path: 'rawImage.imageLibKey', csType: 'string', read: n => n.rawImage?.enabled ? (n.rawImage.imageLibKey || '') : null, fmt: v => csStr(v) },
        { path: 'modifiers.tooltip.text', csType: 'string', read: n => n.modifiers?.tooltip?.enabled ? (n.modifiers.tooltip.text || '') : null, fmt: v => csStr(v) }
    ];

    function generateRawCSharp(roots, indentLevel = 3, options = {}) {
        const ind = '    '.repeat(indentLevel);
        const smartLoops = options.smartLoops !== false;
        const lines = [];
        const helperMethods = [];
        lines.push(`${ind}var container = new CuiElementContainer();`);
        lines.push('');

        // Collect names referenced by Close / SwitchTarget so we never rename those
        const referencedNames = new Set();
        const collectRefs = (list) => {
            for (const n of list) {
                if (n.button?.close) referencedNames.add(n.button.close);
                if (n.button?.switchTarget) referencedNames.add(n.button.switchTarget);
                if (n.children) collectRefs(n.children);
            }
        };
        collectRefs(roots);

        // Detect repeating subtree patterns (>= 3 instances inside LayoutGroups)
        const patternByNodeId = new Map();
        const patternDefs = new Map();
        if (smartLoops) {
            const sigGroups = new Map();
            const collectCandidates = (list, inLayout) => {
                for (const n of list) {
                    if (n.visible === false) continue;
                    const hasRef = referencedNames.has(n.name);
                    if (inLayout && !hasRef && (n.children?.length > 0 || n.button?.enabled)) {
                        const sig = getShapeSignature(n);
                        if (!sigGroups.has(sig)) sigGroups.set(sig, []);
                        sigGroups.get(sig).push(n);
                    }
                    if (n.children?.length) {
                        collectCandidates(n.children, Boolean(n.layoutGroup?.enabled));
                    }
                }
            };
            collectCandidates(roots, false);

            let patIdx = 1;
            for (const [, instances] of sigGroups.entries()) {
                if (instances.length < 3) continue;
                const flatList = instances.map(inst => flattenSubtree(inst));
                const protoFlat = flatList[0];
                const params = [];
                const overrideMap = new Map(); // `${nodePath}:${fieldPath}` -> paramName

                for (let ni = 0; ni < protoFlat.length; ni++) {
                    const pPath = protoFlat[ni].path;
                    for (const vf of VARYING_FIELDS) {
                        const vals = flatList.map(fl => vf.read(fl[ni].node));
                        if (vals.some(v => v === null)) continue;
                        const first = vals[0];
                        if (vals.some(v => v !== first)) {
                            const pName = `p${params.length}`;
                            params.push({ name: pName, csType: vf.csType, nodeIndex: ni, field: vf });
                            overrideMap.set(`${pPath}:${vf.path}`, pName);
                        }
                    }
                }

                if (params.length > 0 && params.length <= 10) {
                    const helperName = `AddUiItem_${patIdx++}`;
                    patternDefs.set(helperName, { proto: instances[0], params, overrideMap });
                    instances.forEach((inst, idx) => {
                        const fl = flatList[idx];
                        const args = params.map(pm => pm.field.fmt(pm.field.read(fl[pm.nodeIndex].node)));
                        patternByNodeId.set(inst.id, { helperName, idx, args });
                    });
                }
            }
        }

        function emitNodeRaw(node, parentExpr, curInd, overrideMap = null, subPath = '0', dynamicPrefix = null) {
            const val = (fieldPath, rawVal, fmtFn) => {
                if (overrideMap && overrideMap.has(`${subPath}:${fieldPath}`)) {
                    return overrideMap.get(`${subPath}:${fieldPath}`);
                }
                return fmtFn(rawVal);
            };
            const elemExpr = dynamicPrefix
                ? (subPath === '0' ? dynamicPrefix : `$"${dynamicPrefix}_${subPath.replace(/\./g, '_')}"`)
                : csStr(node.name);
            const comps = [];

            if (node.image?.enabled && !node.button?.enabled) {
                const p = [`Color = ${val('image.color', node.image.color || '1 1 1 1', csStr)}`];
                if (node.image.sprite) p.push(`Sprite = ${csStr(node.image.sprite)}`);
                if (node.image.material) p.push(`Material = ${csStr(node.image.material)}`);
                if (node.image.imageType && node.image.imageType !== 'Simple') p.push(`ImageType = Image.Type.${node.image.imageType}`);
                if (node.image.slice) p.push(`Slice = ${csStr(node.image.slice)}`);
                if (node.image.fillCenter === false) p.push(`FillCenter = false`);
                if (Number(node.image.ppuMultiplier) && Number(node.image.ppuMultiplier) !== 1) p.push(`PixelsPerUnitMultiplier = ${csFloat(node.image.ppuMultiplier)}`);
                if (Number(node.image.fadeIn)) p.push(`FadeIn = ${csFloat(node.image.fadeIn)}`);
                comps.push(`new CuiImageComponent { ${p.join(', ')} }`);
            }

            if (node.itemIcon?.enabled) {
                const p = [`ItemId = ${val('itemIcon.itemId', Math.round(node.itemIcon.itemId), String)}`, `Color = ${csStr(node.itemIcon.color || '1 1 1 1')}`];
                const sk = val('itemIcon.skinId', Math.round(node.itemIcon.skinId || 0), v => `${v}UL`);
                if (sk !== '0UL') p.push(`SkinId = ${sk}`);
                if (Number(node.itemIcon.fadeIn)) p.push(`FadeIn = ${csFloat(node.itemIcon.fadeIn)}`);
                comps.push(`new CuiImageComponent { ${p.join(', ')} }`);
            }

            if (node.rawImage?.enabled) {
                const ri = node.rawImage;
                const p = [`Color = ${csStr(ri.color || '1 1 1 1')}`];
                if (options.useImageLibrary && (ri.imageLibKey || overrideMap?.has(`${subPath}:rawImage.imageLibKey`))) {
                    p.push(`Png = GetImage(${val('rawImage.imageLibKey', ri.imageLibKey, csStr)})`);
                } else {
                    if (ri.url || overrideMap?.has(`${subPath}:rawImage.url`)) p.push(`Url = ${val('rawImage.url', ri.url, csStr)}`);
                    if (ri.png || overrideMap?.has(`${subPath}:rawImage.png`)) p.push(`Png = ${val('rawImage.png', ri.png, csStr)}`);
                    if (ri.steamId) p.push(`SteamId = ${csStr(ri.steamId)}`);
                }
                if (ri.sprite) p.push(`Sprite = ${csStr(ri.sprite)}`);
                if (ri.material) p.push(`Material = ${csStr(ri.material)}`);
                if (Number(ri.fadeIn)) p.push(`FadeIn = ${csFloat(ri.fadeIn)}`);
                comps.push(`new CuiRawImageComponent { ${p.join(', ')} }`);
            }

            if (node.text?.enabled && !node.button?.enabled) {
                const p = [
                    `Text = ${val('text.text', node.text.text ?? '', csStr)}`,
                    `FontSize = ${Math.round(node.text.fontSize) || 14}`,
                    `Font = ${csStr(node.text.font || 'assets/content/ui/fonts/robotocondensed-regular.ttf')}`,
                    `Align = TextAnchor.${node.text.align || 'MiddleCenter'}`,
                    `Color = ${val('text.color', node.text.color || '1 1 1 1', csStr)}`
                ];
                if (node.text.verticalOverflow && node.text.verticalOverflow !== 'Truncate') p.push(`VerticalOverflow = VerticalWrapMode.${node.text.verticalOverflow}`);
                if (Number(node.text.fadeIn)) p.push(`FadeIn = ${csFloat(node.text.fadeIn)}`);
                comps.push(`new CuiTextComponent { ${p.join(', ')} }`);
            }

            if (node.input?.enabled) {
                const p = [
                    `Text = ${csStr(node.input.text ?? '')}`,
                    `FontSize = ${Math.round(node.input.fontSize) || 14}`,
                    `Font = ${csStr(node.input.font || 'assets/content/ui/fonts/robotocondensed-regular.ttf')}`,
                    `Align = TextAnchor.${node.input.align || 'MiddleLeft'}`,
                    `Color = ${csStr(node.input.color || '1 1 1 1')}`,
                    `CharsLimit = ${Math.round(node.input.charsLimit) || 128}`,
                    `Command = ${csStr(node.input.command || '')}`,
                    `LineType = InputField.LineType.${node.input.lineType || 'SingleLine'}`,
                    `NeedsKeyboard = ${node.input.needsKeyboard !== false}`
                ];
                if (node.input.readOnly) p.push(`ReadOnly = true`);
                if (node.input.isPassword) p.push(`IsPassword = true`);
                if (node.input.hudMenuInput) p.push(`HudMenuInput = true`);
                if (node.input.autofocus) p.push(`Autofocus = true`);
                if (node.input.placeholderId) p.push(`PlaceholderId = ${csStr(node.input.placeholderId)}`);
                if (node.input.interactable === false) p.push(`Interactable = false`);
                comps.push(`new CuiInputFieldComponent { ${p.join(', ')} }`);
            }

            if (node.countdown?.enabled) {
                const p = [
                    `StartTime = ${csFloat(node.countdown.startTime)}`,
                    `EndTime = ${csFloat(node.countdown.endTime)}`,
                    `Step = ${csFloat(node.countdown.step)}`,
                    `Interval = ${csFloat(node.countdown.interval)}`,
                    `TimerFormat = TimerFormat.${node.countdown.timerFormat || 'MinutesSeconds'}`,
                    `DestroyIfDone = ${Boolean(node.countdown.destroyIfDone)}`
                ];
                if (node.countdown.numberFormat) p.push(`NumberFormat = ${csStr(node.countdown.numberFormat)}`);
                if (node.countdown.command) p.push(`Command = ${csStr(node.countdown.command)}`);
                comps.push(`new CuiCountdownComponent { ${p.join(', ')} }`);
            }

            if (node.scrollView?.enabled) {
                const sv = node.scrollView;
                const p = [
                    `ContentTransform = new CuiRectTransform { AnchorMin = "0 1", AnchorMax = "1 1", OffsetMin = "0 -${Math.round(sv.contentHeight) || 600}", OffsetMax = "0 0" }`,
                    `Horizontal = ${Boolean(sv.horizontal)}`,
                    `Vertical = ${Boolean(sv.vertical)}`,
                    `MovementType = ScrollRect.MovementType.${sv.movementType || 'Elastic'}`,
                    `Elasticity = ${csFloat(sv.elasticity)}`,
                    `Inertia = ${Boolean(sv.inertia)}`,
                    `DecelerationRate = ${csFloat(sv.decelerationRate)}`,
                    `ScrollSensitivity = ${csFloat(sv.scrollSensitivity)}`
                ];
                if (sv.vertical) {
                    p.push(`VerticalScrollbar = new CuiScrollbar { Size = ${csFloat(sv.scrollbarSize)}, HandleColor = ${csStr(sv.handleColor)}, HighlightColor = ${csStr(sv.highlightColor)}, PressedColor = ${csStr(sv.pressedColor)}, TrackColor = ${csStr(sv.trackColor)}, AutoHide = ${Boolean(sv.autoHide)} }`);
                }
                comps.push(`new CuiScrollViewComponent { ${p.join(', ')} }`);
            }

            if (node.layoutGroup?.enabled) {
                const lg = node.layoutGroup;
                if (lg.mode === 'Grid') {
                    comps.push(`new CuiGridLayoutGroupComponent { CellSize = ${csStr(lg.cellSize)}, Spacing = ${csStr(lg.gridSpacing)}, StartCorner = GridLayoutGroup.Corner.${lg.startCorner}, StartAxis = GridLayoutGroup.Axis.${lg.startAxis}, ChildAlignment = TextAnchor.${lg.childAlignment}, Constraint = GridLayoutGroup.Constraint.${lg.constraint}, ConstraintCount = ${Math.round(lg.constraintCount) || 4}, Padding = ${csStr(lg.padding)} }`);
                } else {
                    const cls = lg.mode === 'Horizontal' ? 'CuiHorizontalLayoutGroupComponent' : 'CuiVerticalLayoutGroupComponent';
                    comps.push(`new ${cls} { Spacing = ${csFloat(lg.spacing)}, ChildAlignment = TextAnchor.${lg.childAlignment}, ChildControlWidth = ${Boolean(lg.childControlWidth)}, ChildControlHeight = ${Boolean(lg.childControlHeight)}, ChildForceExpandWidth = ${Boolean(lg.childForceExpandWidth)}, ChildForceExpandHeight = ${Boolean(lg.childForceExpandHeight)}, Padding = ${csStr(lg.padding)} }`);
                }
            }

            const m = node.modifiers || {};
            if (m.outline?.enabled) comps.push(`new CuiOutlineComponent { Color = ${csStr(m.outline.color)}, Distance = ${csStr(m.outline.distance)}, UseGraphicAlpha = ${Boolean(m.outline.useGraphicAlpha)} }`);
            if (m.mask?.enabled) comps.push(`new CuiMaskComponent { ShowMaskGraphic = ${Boolean(m.mask.showMaskGraphic)} }`);
            if (m.canvasGroup?.enabled) {
                const cgp = [`Alpha = ${csFloat(m.canvasGroup.alpha ?? 1)}`, `BlocksRaycasts = ${Boolean(m.canvasGroup.blocksRaycasts)}`, `Interactable = ${Boolean(m.canvasGroup.interactable)}`];
                if (m.canvasGroup.fade) cgp.push(`Fade = ${csStr(m.canvasGroup.fade)}`);
                comps.push(`new CuiCanvasGroupComponent { ${cgp.join(', ')} }`);
            }
            if (m.contentSizeFitter?.enabled) comps.push(`new CuiContentSizeFitterComponent { HorizontalFit = ContentSizeFitter.FitMode.${m.contentSizeFitter.horizontalFit}, VerticalFit = ContentSizeFitter.FitMode.${m.contentSizeFitter.verticalFit} }`);
            if (m.layoutElement?.enabled) {
                const lep = [];
                if (m.layoutElement.preferredWidth >= 0) lep.push(`PreferredWidth = ${csFloat(m.layoutElement.preferredWidth)}`);
                if (m.layoutElement.preferredHeight >= 0) lep.push(`PreferredHeight = ${csFloat(m.layoutElement.preferredHeight)}`);
                if (m.layoutElement.minWidth >= 0) lep.push(`MinWidth = ${csFloat(m.layoutElement.minWidth)}`);
                if (m.layoutElement.minHeight >= 0) lep.push(`MinHeight = ${csFloat(m.layoutElement.minHeight)}`);
                if (m.layoutElement.flexibleWidth >= 0) lep.push(`FlexibleWidth = ${csFloat(m.layoutElement.flexibleWidth)}`);
                if (m.layoutElement.flexibleHeight >= 0) lep.push(`FlexibleHeight = ${csFloat(m.layoutElement.flexibleHeight)}`);
                if (m.layoutElement.ignoreLayout) lep.push(`IgnoreLayout = true`);
                comps.push(`new CuiLayoutElementComponent { ${lep.join(', ')} }`);
            }
            if (m.tooltip?.enabled) comps.push(`new CuiTooltipComponent { Text = ${val('modifiers.tooltip.text', m.tooltip.text, csStr)}, TooltipType = CommunityEntity.TooltipType.${m.tooltip.tooltipType}, Offset = ${csStr(m.tooltip.offset)}, UseCentre = ${Boolean(m.tooltip.useCentre)}, Delay = Tooltip.DelayType.${m.tooltip.delay}, Position = TooltipContainer.PositionMode.${m.tooltip.position || 'Auto'} }`);
            if (m.draggable?.enabled) comps.push(`new CuiDraggableComponent { LimitToParent = ${Boolean(m.draggable.limitToParent)}, MaxDistance = ${csFloat(m.draggable.maxDistance)}, AllowSwapping = ${Boolean(m.draggable.allowSwapping)}, DropAnywhere = ${Boolean(m.draggable.dropAnywhere)}, DragAlpha = ${csFloat(m.draggable.dragAlpha)}, KeepOnTop = ${Boolean(m.draggable.keepOnTop)}, PositionRPC = CommunityEntity.DraggablePositionSendType.${m.draggable.positionRpc || 'NormalizedScreen'}, Filter = ${csStr(m.draggable.filter)} }`);
            if (m.slot?.enabled) comps.push(`new CuiSlotComponent { Filter = ${csStr(m.slot.filter)} }`);

            const outLines = [];
            if (node.button?.enabled && comps.length === 0 && !hasExtraRect(node.rect)) {
                const bp = [`Color = ${val('button.color', node.button.color || node.button.normalColor || '0.4 0.4 0.4 1', csStr)}`];
                if (node.button.command || overrideMap?.has(`${subPath}:button.command`)) bp.push(`Command = ${val('button.command', node.button.command || '', csStr)}`);
                if (node.button.close) bp.push(`Close = ${csStr(node.button.close)}`);
                if (node.button.sprite) bp.push(`Sprite = ${csStr(node.button.sprite)}`);
                if (node.button.material) bp.push(`Material = ${csStr(node.button.material)}`);
                if (node.button.imageType && node.button.imageType !== 'Simple') bp.push(`ImageType = Image.Type.${node.button.imageType}`);
                if (node.button.normalColor || overrideMap?.has(`${subPath}:button.normalColor`)) bp.push(`NormalColor = ${val('button.normalColor', node.button.normalColor, csStr)}`);
                if (node.button.highlightedColor) bp.push(`HighlightedColor = ${csStr(node.button.highlightedColor)}`);
                if (node.button.pressedColor) bp.push(`PressedColor = ${csStr(node.button.pressedColor)}`);
                if (node.button.selectedColor) bp.push(`SelectedColor = ${csStr(node.button.selectedColor)}`);
                if (node.button.disabledColor) bp.push(`DisabledColor = ${csStr(node.button.disabledColor)}`);
                if (Number(node.button.fadeDuration) !== 0.1 && node.button.fadeDuration !== undefined) bp.push(`FadeDuration = ${csFloat(node.button.fadeDuration)}`);
                if (node.button.interactable === false) bp.push(`Interactable = false`);
                if (Number(node.button.fadeIn)) bp.push(`FadeIn = ${csFloat(node.button.fadeIn)}`);

                const txtPart = node.text?.enabled
                    ? `Text = { Text = ${val('text.text', node.text.text ?? '', csStr)}, FontSize = ${Math.round(node.text.fontSize) || 14}, Font = ${csStr(node.text.font)}, Align = TextAnchor.${node.text.align || 'MiddleCenter'}, Color = ${val('text.color', node.text.color || '1 1 1 1', csStr)} }`
                    : `Text = { Text = "" }`;

                outLines.push(`${curInd}container.Add(new CuiButton {`);
                outLines.push(`${curInd}    Button = { ${bp.join(', ')} },`);
                outLines.push(`${curInd}    RectTransform = { ${buildRectPropsCompact(node.rect)} },`);
                outLines.push(`${curInd}    ${txtPart}${Number(node.fadeOut) ? `, FadeOut = ${csFloat(node.fadeOut)}` : ''}`);
                outLines.push(`${curInd}}, ${parentExpr}, ${elemExpr});`);
            } else {
                if (node.button?.enabled) {
                    const bp = [`Color = ${val('button.color', node.button.color || node.button.normalColor || '0.4 0.4 0.4 1', csStr)}`];
                    if (node.button.command || overrideMap?.has(`${subPath}:button.command`)) bp.push(`Command = ${val('button.command', node.button.command || '', csStr)}`);
                    if (node.button.close) bp.push(`Close = ${csStr(node.button.close)}`);
                    if (node.button.sprite) bp.push(`Sprite = ${csStr(node.button.sprite)}`);
                    if (node.button.imageType && node.button.imageType !== 'Simple') bp.push(`ImageType = Image.Type.${node.button.imageType}`);
                    if (node.button.normalColor || overrideMap?.has(`${subPath}:button.normalColor`)) bp.push(`NormalColor = ${val('button.normalColor', node.button.normalColor, csStr)}`);
                    if (node.button.highlightedColor) bp.push(`HighlightedColor = ${csStr(node.button.highlightedColor)}`);
                    if (node.button.pressedColor) bp.push(`PressedColor = ${csStr(node.button.pressedColor)}`);
                    if (node.button.interactable === false) bp.push(`Interactable = false`);
                    comps.unshift(`new CuiButtonComponent { ${bp.join(', ')} }`);
                }

                comps.push(`new CuiRectTransformComponent { ${buildRectPropsCompact(node.rect)} }`);
                if (node.cursorEnabled) comps.push(`new CuiNeedsCursorComponent()`);
                if (node.keyboardEnabled) comps.push(`new CuiNeedsKeyboardComponent()`);

                const meta = [`Name = ${elemExpr}`, `Parent = ${parentExpr}`];
                if (node.destroyUi) meta.push(`DestroyUi = ${csStr(node.destroyUi)}`);
                if (Number(node.fadeOut)) meta.push(`FadeOut = ${csFloat(node.fadeOut)}`);
                if (node.update) meta.push(`Update = true`);
                if (node.activeSelf !== null && node.activeSelf !== undefined) meta.push(`ActiveSelf = ${Boolean(node.activeSelf)}`);

                outLines.push(`${curInd}container.Add(new CuiElement {`);
                outLines.push(`${curInd}    ${meta.join(', ')},`);
                outLines.push(`${curInd}    Components = {`);
                outLines.push(comps.map(c => `${curInd}        ${c}`).join(',\n'));
                outLines.push(`${curInd}    }`);
                outLines.push(`${curInd}});`);

                if (node.button?.enabled && node.text?.enabled && (node.text.text || overrideMap?.has(`${subPath}:text.text`))) {
                    outLines.push(`${curInd}container.Add(new CuiElement {`);
                    outLines.push(`${curInd}    Parent = ${elemExpr},`);
                    outLines.push(`${curInd}    Components = { new CuiTextComponent { Text = ${val('text.text', node.text.text, csStr)}, FontSize = ${Math.round(node.text.fontSize) || 14}, Font = ${csStr(node.text.font)}, Align = TextAnchor.${node.text.align || 'MiddleCenter'}, Color = ${val('text.color', node.text.color || '1 1 1 1', csStr)} }, new CuiRectTransformComponent { AnchorMin = "0 0", AnchorMax = "1 1" } }`);
                    outLines.push(`${curInd}});`);
                }
            }

            if (node.children && node.children.length) {
                node.children.forEach((child, cIdx) => {
                    const childLines = emitNodeRaw(child, elemExpr, curInd, overrideMap, `${subPath}.${cIdx}`, dynamicPrefix);
                    outLines.push(...childLines);
                });
            }
            return outLines;
        }

        function emitTree(node, parentExpr) {
            if (node.visible === false) return;
            if (patternByNodeId.has(node.id)) {
                const call = patternByNodeId.get(node.id);
                lines.push(`${ind}${call.helperName}(container, ${parentExpr}, ${call.idx}, ${call.args.join(', ')});`);
                return;
            }
            const chunk = emitNodeRaw(node, parentExpr, ind);
            // Emit this node without recursing directly so children can match patternByNodeId!
            // Actually, let's emit shallow here and recurse via emitTree:
        }

        // Shallow single-node emitter for main ShowUI so children can call pattern helpers
        function emitTreeRecursive(node, parentExpr) {
            if (node.visible === false) return;
            if (patternByNodeId.has(node.id)) {
                const call = patternByNodeId.get(node.id);
                lines.push(`${ind}${call.helperName}(container, ${parentExpr}, ${call.idx}, ${call.args.join(', ')});`);
                return;
            }
            const savedChildren = node.children;
            node.children = [];
            lines.push(...emitNodeRaw(node, parentExpr, ind));
            node.children = savedChildren;

            if (node.children && node.children.length) {
                for (const child of node.children) {
                    emitTreeRecursive(child, csStr(node.name));
                }
            }
        }

        for (const root of roots) {
            emitTreeRecursive(root, csStr(root.layer || 'Overlay'));
        }

        for (const [helperName, def] of patternDefs.entries()) {
            const paramSig = def.params.map(p => `${p.csType} ${p.name}`).join(', ');
            const hLines = [];
            hLines.push(`        private void ${helperName}(CuiElementContainer container, string parent, int idx, ${paramSig})`);
            hLines.push(`        {`);
            hLines.push(`            string cardId = $"{parent}_${helperName}_{idx}";`);
            hLines.push(...emitNodeRaw(def.proto, 'parent', '            ', def.overrideMap, '0', 'cardId'));
            hLines.push(`        }`);
            helperMethods.push(hLines.join('\n'));
        }

        if (options.returnParts) {
            return { body: lines.join('\n'), helpers: helperMethods.join('\n\n') };
        }
        if (helperMethods.length) {
            return lines.join('\n') + '\n\n' + helperMethods.join('\n\n');
        }
        return lines.join('\n');
    }

    // ─────────────────────────────────────────────────────────────────
    // 3. CuiBuilder C# Code (matches .knowlenge/Docs/GuiBuilder.cs)
    // ─────────────────────────────────────────────────────────────────
    function generateCuiBuilder(roots, indentLevel = 3, options = {}) {
        const ind = '    '.repeat(indentLevel);
        const lines = [];
        lines.push(`${ind}var c = new CuiElementContainer();`);
        lines.push('');

        let varIdx = 1;
        const usedVars = new Set();
        function nextVar(name) {
            let v = sanitizeIdentifier(name, 'el');
            v = v.charAt(0).toLowerCase() + v.slice(1);
            if (['c', 'player', 'container'].includes(v) || usedVars.has(v)) {
                v = `${v}${varIdx++}`;
            }
            usedVars.add(v);
            return v;
        }

        function emitNode(node, parentExpr, isRoot) {
            if (node.visible === false) return;
            const hasChildren = node.children && node.children.length > 0;
            const m = node.modifiers || {};
            const hasMods = Object.values(m).some(x => x && x.enabled) || hasExtraRect(node.rect);
            const needVar = hasChildren || hasMods || isRoot;
            const vName = needVar ? nextVar(node.name) : null;
            const assign = needVar ? `string ${vName} = ` : '';
            const r = node.rect;
            const oMinArg = r.offsetMin && r.offsetMin !== '0 0' ? csStr(r.offsetMin) : 'null';
            const oMaxArg = r.offsetMax && r.offsetMax !== '0 0' ? csStr(r.offsetMax) : 'null';

            if (node.button?.enabled) {
                const b = node.button;
                const t = node.text || {};
                const args = [
                    `ref c`,
                    parentExpr,
                    csStr(b.color || b.normalColor || '0.4 0.4 0.4 1'),
                    csStr(t.text ?? ''),
                    `${Math.round(t.fontSize) || 14}`,
                    csStr(t.color || '1 1 1 1'),
                    csStr(r.anchorMin),
                    csStr(r.anchorMax),
                    `oMin: ${oMinArg}`,
                    `oMax: ${oMaxArg}`
                ];
                if (b.command) args.push(`command: ${csStr(b.command)}`);
                if (b.close) args.push(`close: ${csStr(b.close)}`);
                if (b.sprite) args.push(`sprite: ${csStr(b.sprite)}`);
                if (b.normalColor && b.normalColor !== b.color) args.push(`normalColor: ${csStr(b.normalColor)}`);
                if (b.highlightedColor) args.push(`highlightColor: ${csStr(b.highlightedColor)}`);
                if (b.pressedColor) args.push(`pressedColor: ${csStr(b.pressedColor)}`);
                if (b.disabledColor) args.push(`disabledColor: ${csStr(b.disabledColor)}`);
                if (b.fadeDuration !== null && b.fadeDuration !== undefined && Number(b.fadeDuration) !== 0.1) args.push(`fadeDuration: ${csFloat(b.fadeDuration)}`);
                if (b.interactable === false) args.push(`interactable: false`);
                if (t.align && t.align !== 'MiddleCenter') args.push(`align: TextAnchor.${t.align}`);
                if (t.font) args.push(`font: ${csStr(t.font)}`);
                if (Number(b.fadeIn)) args.push(`fadeIn: ${csFloat(b.fadeIn)}`);
                if (Number(node.fadeOut)) args.push(`fadeOut: ${csFloat(node.fadeOut)}`);

                lines.push(`${ind}${assign}CuiBuilder.Button(${args.join(', ')});`);
            } else if (node.scrollView?.enabled) {
                const sv = node.scrollView;
                lines.push(`${ind}${assign}CuiBuilder.ScrollView(ref c, ${parentExpr}, ${csStr(node.name)}, ${csFloat(sv.contentHeight)}, ${csStr(r.anchorMin)}, ${csStr(r.anchorMax)}, oMin: ${oMinArg}, oMax: ${oMaxArg}, vertical: ${Boolean(sv.vertical)}, horizontal: ${Boolean(sv.horizontal)}, scrollSensitivity: ${csFloat(sv.scrollSensitivity)}, scrollbarSize: ${csFloat(sv.scrollbarSize)}, scrollbarColor: ${csStr(sv.handleColor)}, scrollbarTrackColor: ${csStr(sv.trackColor)}, autoHideScrollbar: ${Boolean(sv.autoHide)});`);
            } else if (node.layoutGroup?.enabled) {
                const lg = node.layoutGroup;
                if (lg.mode === 'Horizontal') {
                    lines.push(`${ind}${assign}CuiBuilder.HorizontalLayout(ref c, ${parentExpr}, ${csStr(node.name)}, ${csFloat(lg.spacing)}, TextAnchor.${lg.childAlignment}, padding: ${csStr(lg.padding)}, controlWidth: ${Boolean(lg.childControlWidth)}, controlHeight: ${Boolean(lg.childControlHeight)}, forceExpandWidth: ${Boolean(lg.childForceExpandWidth)}, forceExpandHeight: ${Boolean(lg.childForceExpandHeight)}, aMin: ${csStr(r.anchorMin)}, aMax: ${csStr(r.anchorMax)}, oMin: ${oMinArg}, oMax: ${oMaxArg});`);
                } else if (lg.mode === 'Vertical') {
                    lines.push(`${ind}${assign}CuiBuilder.VerticalLayout(ref c, ${parentExpr}, ${csStr(node.name)}, ${csFloat(lg.spacing)}, TextAnchor.${lg.childAlignment}, padding: ${csStr(lg.padding)}, controlWidth: ${Boolean(lg.childControlWidth)}, controlHeight: ${Boolean(lg.childControlHeight)}, forceExpandWidth: ${Boolean(lg.childForceExpandWidth)}, forceExpandHeight: ${Boolean(lg.childForceExpandHeight)}, aMin: ${csStr(r.anchorMin)}, aMax: ${csStr(r.anchorMax)}, oMin: ${oMinArg}, oMax: ${oMaxArg});`);
                } else {
                    lines.push(`${ind}${assign}CuiBuilder.GridLayout(ref c, ${parentExpr}, ${csStr(node.name)}, ${csStr(lg.cellSize)}, ${csStr(lg.gridSpacing)}, GridLayoutGroup.Corner.${lg.startCorner}, GridLayoutGroup.Axis.${lg.startAxis}, TextAnchor.${lg.childAlignment}, GridLayoutGroup.Constraint.${lg.constraint}, ${Math.round(lg.constraintCount) || 4}, padding: ${csStr(lg.padding)}, aMin: ${csStr(r.anchorMin)}, aMax: ${csStr(r.anchorMax)}, oMin: ${oMinArg}, oMax: ${oMaxArg});`);
                }
            } else if (node.itemIcon?.enabled) {
                lines.push(`${ind}${assign}CuiBuilder.ItemIcon(ref c, ${parentExpr}, ${Math.round(node.itemIcon.itemId)}, ${Math.round(node.itemIcon.skinId) || 0}UL, ${csStr(r.anchorMin)}, ${csStr(r.anchorMax)}, oMin: ${oMinArg}, oMax: ${oMaxArg}, color: ${csStr(node.itemIcon.color || '1 1 1 1')});`);
            } else if (node.rawImage?.enabled) {
                const ri = node.rawImage;
                if (options.useImageLibrary && ri.imageLibKey) {
                    lines.push(`${ind}${assign}CuiBuilder.Image(ref c, ${parentExpr}, GetImage(${csStr(ri.imageLibKey)}), ${csStr(r.anchorMin)}, ${csStr(r.anchorMax)}, oMin: ${oMinArg}, oMax: ${oMaxArg}, color: ${csStr(ri.color || '1 1 1 1')});`);
                } else if (ri.steamId) {
                    lines.push(`${ind}${assign}CuiBuilder.ImageSteam(ref c, ${parentExpr}, ${csStr(ri.steamId)}, ${csStr(r.anchorMin)}, ${csStr(r.anchorMax)}, oMin: ${oMinArg}, oMax: ${oMaxArg}, color: ${csStr(ri.color || '1 1 1 1')});`);
                } else if (ri.url) {
                    lines.push(`${ind}${assign}CuiBuilder.ImageUrl(ref c, ${parentExpr}, ${csStr(ri.url)}, ${csStr(r.anchorMin)}, ${csStr(r.anchorMax)}, oMin: ${oMinArg}, oMax: ${oMaxArg}, color: ${csStr(ri.color || '1 1 1 1')});`);
                } else {
                    lines.push(`${ind}${assign}CuiBuilder.Image(ref c, ${parentExpr}, ${csStr(ri.png || '')}, ${csStr(r.anchorMin)}, ${csStr(r.anchorMax)}, oMin: ${oMinArg}, oMax: ${oMaxArg}, color: ${csStr(ri.color || '1 1 1 1')});`);
                }
            } else if (node.input?.enabled) {
                const ip = node.input;
                lines.push(`${ind}${assign}CuiBuilder.Input(ref c, ${parentExpr}, ${csStr(ip.command)}, ${Math.round(ip.charsLimit) || 128}, ${csStr(r.anchorMin)}, ${csStr(r.anchorMax)}, oMin: ${oMinArg}, oMax: ${oMaxArg}, placeholder: ${csStr(ip.text)}, fontSize: ${Math.round(ip.fontSize) || 14}, color: ${csStr(ip.color || '1 1 1 1')}, font: ${csStr(ip.font)}, align: TextAnchor.${ip.align}, lineType: InputField.LineType.${ip.lineType}, readOnly: ${Boolean(ip.readOnly)}, isPassword: ${Boolean(ip.isPassword)}, autofocus: ${Boolean(ip.autofocus)});`);
            } else if (node.countdown?.enabled) {
                const cd = node.countdown;
                lines.push(`${ind}${assign}CuiBuilder.Countdown(ref c, ${parentExpr}, ${csFloat(cd.startTime)}, ${csFloat(cd.endTime)}, ${csFloat(cd.step)}, ${csFloat(cd.interval)}, TimerFormat.${cd.timerFormat}, ${csStr(r.anchorMin)}, ${csStr(r.anchorMax)}, oMin: ${oMinArg}, oMax: ${oMaxArg}, command: ${cd.command ? csStr(cd.command) : 'null'}, destroyIfDone: ${Boolean(cd.destroyIfDone)});`);
            } else if (node.text?.enabled && !node.image?.enabled) {
                const t = node.text;
                if (m.outline?.enabled) {
                    lines.push(`${ind}${assign}CuiBuilder.LabelOutline(ref c, ${parentExpr}, ${csStr(t.text ?? '')}, ${Math.round(t.fontSize) || 14}, ${csStr(t.color || '1 1 1 1')}, ${csStr(m.outline.color)}, ${csStr(m.outline.distance)}, ${csStr(r.anchorMin)}, ${csStr(r.anchorMax)}, oMin: ${oMinArg}, oMax: ${oMaxArg}, align: TextAnchor.${t.align || 'MiddleCenter'}, font: ${csStr(t.font)});`);
                } else {
                    lines.push(`${ind}${assign}CuiBuilder.Label(ref c, ${parentExpr}, ${csStr(t.text ?? '')}, ${Math.round(t.fontSize) || 14}, ${csStr(t.color || '1 1 1 1')}, ${csStr(r.anchorMin)}, ${csStr(r.anchorMax)}, oMin: ${oMinArg}, oMax: ${oMaxArg}, align: TextAnchor.${t.align || 'MiddleCenter'}, font: ${csStr(t.font)}, overflow: VerticalWrapMode.${t.verticalOverflow || 'Truncate'});`);
                }
            } else {
                const img = node.image || {};
                if (img.imageType === 'Sliced' && img.sprite) {
                    lines.push(`${ind}${assign}CuiBuilder.PanelSliced(ref c, ${parentExpr}, ${csStr(node.name)}, ${csStr(img.sprite)}, ${csStr(img.color || '0.1 0.1 0.1 0.9')}, ${csStr(img.slice || '4 4 4 4')}, ${img.fillCenter !== false}, ${csFloat(img.ppuMultiplier || 1)}, ${csStr(r.anchorMin)}, ${csStr(r.anchorMax)}, oMin: ${oMinArg}, oMax: ${oMaxArg}, cursor: ${Boolean(node.cursorEnabled)}, keyboard: ${Boolean(node.keyboardEnabled)}, fadeIn: ${csFloat(img.fadeIn)}, fadeOut: ${csFloat(node.fadeOut)});`);
                } else {
                    const matArg = img.material ? `, material: ${csStr(img.material)}` : '';
                    lines.push(`${ind}${assign}CuiBuilder.Panel(ref c, ${parentExpr}, ${csStr(node.name)}, ${csStr(img.color || '0.1 0.1 0.1 0.9')}, ${csStr(r.anchorMin)}, ${csStr(r.anchorMax)}, oMin: ${oMinArg}, oMax: ${oMaxArg}, cursor: ${Boolean(node.cursorEnabled)}, keyboard: ${Boolean(node.keyboardEnabled)}${matArg}, fadeIn: ${csFloat(img.fadeIn)}, fadeOut: ${csFloat(node.fadeOut)});`);
                }
            }

            // Attach modifiers via CuiBuilder helpers
            if (vName) {
                if (m.tooltip?.enabled) {
                    lines.push(`${ind}CuiBuilder.AddTooltip(ref c, ${vName}, ${csStr(m.tooltip.text)}, CommunityEntity.TooltipType.${m.tooltip.tooltipType}, ${csStr(m.tooltip.offset)}, ${Boolean(m.tooltip.useCentre)}, Tooltip.DelayType.${m.tooltip.delay}, TooltipContainer.PositionMode.${m.tooltip.position});`);
                }
                if (m.mask?.enabled) {
                    lines.push(`${ind}CuiBuilder.AddMask(ref c, ${vName}, ${Boolean(m.mask.showMaskGraphic)});`);
                }
                if (m.canvasGroup?.enabled) {
                    lines.push(`${ind}CuiBuilder.AddCanvasGroup(ref c, ${vName}, alpha: ${csFloat(m.canvasGroup.alpha ?? 1)}, blocksRaycasts: ${Boolean(m.canvasGroup.blocksRaycasts)}, interactable: ${Boolean(m.canvasGroup.interactable)});`);
                }
                if (m.contentSizeFitter?.enabled) {
                    lines.push(`${ind}CuiBuilder.AddContentSizeFitter(ref c, ${vName}, ContentSizeFitter.FitMode.${m.contentSizeFitter.horizontalFit}, ContentSizeFitter.FitMode.${m.contentSizeFitter.verticalFit});`);
                }
                if (m.layoutElement?.enabled) {
                    lines.push(`${ind}CuiBuilder.AddLayoutElement(ref c, ${vName}, preferredWidth: ${csFloat(m.layoutElement.preferredWidth)}, preferredHeight: ${csFloat(m.layoutElement.preferredHeight)}, minWidth: ${csFloat(m.layoutElement.minWidth)}, minHeight: ${csFloat(m.layoutElement.minHeight)}, flexibleWidth: ${csFloat(m.layoutElement.flexibleWidth)}, flexibleHeight: ${csFloat(m.layoutElement.flexibleHeight)}, ignoreLayout: ${Boolean(m.layoutElement.ignoreLayout)});`);
                }
                if (m.draggable?.enabled) {
                    lines.push(`${ind}CuiBuilder.AddDraggable(ref c, ${vName}, limitToParent: ${Boolean(m.draggable.limitToParent)}, maxDistance: ${csFloat(m.draggable.maxDistance)}, allowSwapping: ${Boolean(m.draggable.allowSwapping)}, dropAnywhere: ${Boolean(m.draggable.dropAnywhere)}, dragAlpha: ${csFloat(m.draggable.dragAlpha)}, keepOnTop: ${Boolean(m.draggable.keepOnTop)});`);
                }
                if (m.slot?.enabled) {
                    lines.push(`${ind}CuiBuilder.AddSlot(ref c, ${vName}, ${csStr(m.slot.filter)});`);
                }
            }

            if (node.children && node.children.length) {
                for (const child of node.children) {
                    emitNode(child, vName || csStr(node.name), false);
                }
            }
        }

        for (const root of roots) {
            emitNode(root, csStr(root.layer || 'Overlay'), true);
        }

        return lines.join('\n');
    }

    // ─────────────────────────────────────────────────────────────────
    // 4. Full Ready-to-Compile Oxide / Carbon Plugin (.cs)
    // ─────────────────────────────────────────────────────────────────
    function generateFullPlugin(roots, options = {}) {
        const pluginName = sanitizeIdentifier(options.pluginName || 'CustomMenuUI', 'CustomMenuUI');
        const chatCmd = (options.chatCommand || 'menu').replace(/^\//, '').trim() || 'menu';
        const useCuiBuilder = options.useCuiBuilder !== false;
        const analysis = window.CuiAnalyzer.analyzeTree(roots, options.viewportW || 1920, options.viewportH || 1080);

        const rootConsts = roots.map(r => ({
            constName: sanitizeConstName(r.name),
            value: r.name
        }));
        const allRootNames = rootConsts.map(rc => rc.constName);

        const customImages = Array.isArray(options.customImages) ? options.customImages : [];
        const usedKeys = new Set();
        const collectImgKeys = (list) => {
            for (const n of list) {
                if (n.rawImage?.enabled && n.rawImage.imageLibKey) usedKeys.add(n.rawImage.imageLibKey);
                if (n.children) collectImgKeys(n.children);
            }
        };
        collectImgKeys(roots);
        const enableIL = options.useImageLibrary !== false && (customImages.length > 0 || usedKeys.size > 0);

        let bodyCode = '';
        let helperMethodsCode = '';
        if (useCuiBuilder) {
            bodyCode = generateCuiBuilder(roots, 3, { useImageLibrary: enableIL });
        } else {
            const rawParts = /** @type {{ body: string, helpers: string }} */ (generateRawCSharp(roots, 3, { useImageLibrary: enableIL, smartLoops: options.smartLoops !== false, returnParts: true }));
            bodyCode = rawParts.body;
            helperMethodsCode = rawParts.helpers;
        }
        const containerVar = useCuiBuilder ? 'c' : 'container';

        // Collect tab-switching command mappings (baseCmd -> [{ arg, target, parent, btnName, normalColor, selectedColor, btnParent }])
        const tabMappings = new Map();
        const findParentName = (targetName) => {
            let pName = 'Overlay';
            const walk = (list, curParent) => {
                for (const n of list) {
                    if (n.name === targetName) { pName = curParent; return true; }
                    if (n.children && walk(n.children, n.name)) return true;
                }
                return false;
            };
            for (const r of roots) {
                if (r.name === targetName) return r.layer || 'Overlay';
                if (r.children && walk(r.children, r.name)) return pName;
            }
            return pName;
        };
        const collectTabCmds = (list) => {
            for (const n of list) {
                if (n.button?.enabled && n.button.switchTarget && n.button.command) {
                    const parts = n.button.command.trim().split(/\s+/);
                    const baseCmd = parts[0];
                    const argVal = parts.slice(1).join(' ');
                    if (!tabMappings.has(baseCmd)) tabMappings.set(baseCmd, []);
                    tabMappings.get(baseCmd).push({
                        argVal,
                        target: n.button.switchTarget,
                        targetParent: findParentName(n.button.switchTarget)
                    });
                }
                if (n.children) collectTabCmds(n.children);
            }
        };
        collectTabCmds(roots);

        const seenBaseCmds = new Set();
        const cmdHandlers = [];
        for (const rawCmd of analysis.commands) {
            if (!rawCmd || !rawCmd.trim()) continue;
            const baseCmd = rawCmd.trim().split(/\s+/)[0];
            if (seenBaseCmds.has(baseCmd)) continue;
            seenBaseCmds.add(baseCmd);
            const methodName = 'Cmd_' + sanitizeIdentifier(baseCmd, 'Action');

            if (tabMappings.has(baseCmd)) {
                const items = tabMappings.get(baseCmd);
                const switchCases = items.map(it => {
                    const others = items.filter(o => o.target !== it.target);
                    const updates = [
                        `                    c.Add(new CuiElement { Name = ${csStr(it.target)}, Parent = ${csStr(it.targetParent)}, Update = true, ActiveSelf = true });`,
                        ...others.map(o => `                    c.Add(new CuiElement { Name = ${csStr(o.target)}, Parent = ${csStr(o.targetParent)}, Update = true, ActiveSelf = false });`)
                    ].join('\n');
                    return `                case ${csStr(it.argVal)}:\n${updates}\n                    break;`;
                }).join('\n');

                cmdHandlers.push(`        [ConsoleCommand("${baseCmd}")]
        private void ${methodName}(ConsoleSystem.Arg arg)
        {
            var player = arg.Player();
            if (player == null) return;

            string tabKey = arg.Args != null ? string.Join(" ", arg.Args) : string.Empty;
            var c = new CuiElementContainer();
            switch (tabKey)
            {
${switchCases}
                default:
                    return;
            }
            CuiHelper.AddUi(player, c);
        }`);
            } else {
                cmdHandlers.push(`        [ConsoleCommand("${baseCmd}")]
        private void ${methodName}(ConsoleSystem.Arg arg)
        {
            var player = arg.Player();
            if (player == null) return;

            string args = arg.Args != null ? string.Join(" ", arg.Args) : string.Empty;
            Puts($"Игрок {player.displayName} вызвал команду ${baseCmd} ({args})");
            // TODO: добавьте свою серверную логику обработки команды
        }`);
            }
        }

        const constBlock = rootConsts
            .map(rc => `        private const string ${rc.constName} = ${csStr(rc.value)};`)
            .join('\n');

        const destroyList = allRootNames.length > 1
            ? `CuiHelper.DestroyUi(player, new[] { ${allRootNames.join(', ')} });`
            : allRootNames.length === 1
                ? `CuiHelper.DestroyUi(player, ${allRootNames[0]});`
                : '// Нет корневых панелей';

        const ilUsing = enableIL ? 'using Oxide.Core.Plugins;\n' : '';
        const ilFields = enableIL ? `\n        [PluginReference] private Plugin ImageLibrary;\n` : '';
        const ilRegisterLines = [];
        for (const ci of customImages) {
            if (ci.url) {
                ilRegisterLines.push(`            ImageLibrary.Call("AddImage", ${csStr(ci.url)}, ${csStr(ci.key)}, 0UL);`);
            } else if (ci.base64) {
                ilRegisterLines.push(`            ImageLibrary.Call("AddImageData", ${csStr(ci.key)}, System.Convert.FromBase64String(${csStr(ci.base64)}), 0UL);`);
            }
        }
        const ilHooks = enableIL ? `
        private void OnServerInitialized()
        {
            if (ImageLibrary == null)
            {
                PrintWarning("Плагин ImageLibrary не найден! Загрузите ImageLibrary.cs в oxide/plugins.");
                return;
            }
${ilRegisterLines.join('\n') || '            // Зарегистрируйте изображения через AddImage / AddImageData'}
        }

        private string GetImage(string imageKey)
        {
            return (string)(ImageLibrary?.Call("GetImage", imageKey, 0UL) ?? string.Empty);
        }
` : '';

        return `using System.Collections.Generic;
${ilUsing}using Oxide.Game.Rust.Cui;
using UnityEngine;
using UnityEngine.UI;

namespace Oxide.Plugins
{
    [Info("${pluginName}", "Rust CUI Studio", "1.0.0")]
    [Description("Сгенерированный CUI интерфейс из Rust CUI Studio")]
    public class ${pluginName} : RustPlugin
    {
        #region Constants

${constBlock || '        private const string UI_MAIN = "MainPanel";'}
${ilFields}
        #endregion

        #region Oxide Hooks
${ilHooks}
        private void Unload()
        {
            foreach (var player in BasePlayer.activePlayerList)
            {
                HideUI(player);
            }
        }

        private void OnPlayerDisconnected(BasePlayer player, string reason)
        {
            HideUI(player);
        }

        #endregion

        #region Commands

        [ChatCommand("${chatCmd}")]
        private void CmdOpenUI(BasePlayer player, string command, string[] args)
        {
            ShowUI(player);
        }

${cmdHandlers.join('\n\n')}

        #endregion

        #region UI Rendering

        private void ShowUI(BasePlayer player)
        {
            if (player == null || !player.IsConnected) return;

            HideUI(player);

${bodyCode}

            CuiHelper.AddUi(player, ${containerVar});
        }

        private void HideUI(BasePlayer player)
        {
            if (player == null) return;
            ${destroyList}
        }
${helperMethodsCode ? '\n' + helperMethodsCode + '\n' : ''}
        #endregion
    }
}
` + '\n/* RUST_CUI_STUDIO_JSON\n' + generateJson(roots).replace(/\*\//g, '*\\/') + '\n*/\n';
    }

    // ── Carbon LUI Export (Carbon.Components.LUI fluent API) ─────────
    function generateCarbon(roots, options = {}) {
        const pluginName = sanitizeIdentifier(options.pluginName || 'CustomMenuUI', 'CustomMenuUI');
        const chatCmd = (options.chatCommand || 'menu').replace(/^\//, '').trim() || 'menu';
        const customImages = Array.isArray(options.customImages) ? options.customImages : [];
        const usedDbKeys = new Set();
        const collectDbKeys = (list) => {
            for (const n of list) {
                if (n.rawImage?.enabled && n.rawImage.imageLibKey) usedDbKeys.add(n.rawImage.imageLibKey);
                if (n.children) collectDbKeys(n.children);
            }
        };
        collectDbKeys(roots);
        const enableImageDb = options.useImageDatabase !== false && (customImages.length > 0 || usedDbKeys.size > 0);
        const num = (n) => { const v = Number(n); const r = Number.isFinite(v) ? Math.round(v * 1000) / 1000 : 0; return r + 'f'; };
        const v2 = (s, dx = 0, dy = 0) => {
            if (!s || typeof s !== 'string') return [dx, dy];
            const p = s.trim().split(/\s+/).map(Number);
            return [Number.isFinite(p[0]) ? p[0] : dx, Number.isFinite(p[1]) ? p[1] : dy];
        };

        const lines = [];
        const push = (indent, text) => lines.push('        '.repeat(indent) + text);

        const pos = (n) => {
            const [ax, ay] = v2(n.rect.anchorMin, 0, 0);
            const [ax2, ay2] = v2(n.rect.anchorMax, 1, 1);
            return `new LuiPosition(${num(ax)}, ${num(ay)}, ${num(ax2)}, ${num(ay2)})`;
        };
        const off = (n) => {
            const [ox, oy] = v2(n.rect.offsetMin, 0, 0);
            const [ox2, oy2] = v2(n.rect.offsetMax, 0, 0);
            return `new LuiOffset(${num(ox)}, ${num(oy)}, ${num(ox2)}, ${num(oy2)})`;
        };

        function renderNode(node, parentName, indent, isRoot) {
            const name = node.name;
            const posExpr = pos(node);
            const offExpr = off(node);
            // Roots get an auto-generated name (their container already owns the name).
            const nameArg = isRoot ? '' : ', ' + csStr(name);

            if (isRoot) {
                const layer = sanitizeIdentifier(node.layer || 'Overlay', 'Overlay');
                push(indent, `cui.v2.CreateParent(CUI.ClientPanels.${layer}, new LuiPosition(0, 0, 1, 1), ${csStr(name)});`);
                parentName = name;
                indent += 1;
            }

            if (node.image?.enabled) {
                const color = node.image.color || '1 1 1 1';
                if (node.image.sprite) {
                    push(indent, `cui.v2.CreateSprite(${csStr(parentName)}, ${posExpr}, ${offExpr}, ${csStr(node.image.sprite)}, ${csStr(color)}${nameArg});`);
                } else {
                    push(indent, `cui.v2.CreatePanel(${csStr(parentName)}, ${posExpr}, ${offExpr}, ${csStr(color)}${nameArg});`);
                }
            } else if (node.panel?.enabled && !isRoot) {
                push(indent, `cui.v2.CreatePanel(${csStr(parentName)}, ${posExpr}, ${offExpr}, ${csStr(node.panel.color || '0 0 0 0')}, ${csStr(name)});`);
            }

            if (node.text?.enabled) {
                push(indent, `cui.v2.CreateText(${csStr(parentName)}, ${posExpr}, ${offExpr}, ${Math.round(node.text.fontSize) || 14}, ${csStr(node.text.color || '1 1 1 1')}, ${csStr(node.text.text ?? '')}, TextAnchor.${node.text.align || 'MiddleCenter'}${nameArg});`);
            }
            if (node.button?.enabled) {
                push(indent, `cui.v2.CreateButton(${csStr(parentName)}, ${posExpr}, ${offExpr}, ${csStr(node.button.command || '')}, ${csStr(node.button.color || '1 1 1 1')}, true${nameArg});`);
            }
            if (node.input?.enabled) {
                push(indent, `cui.v2.CreateInput(${csStr(parentName)}, ${posExpr}, ${offExpr}, ${csStr(node.input.color || '1 1 1 1')}, ${csStr(node.input.text ?? '')}, ${Math.round(node.input.fontSize) || 14}, ${csStr(node.input.command || '')}, ${Math.round(node.input.charsLimit) || 0}, true, CUI.Handler.FontTypes.RobotoCondensedBold, TextAnchor.${node.input.align || 'MiddleCenter'}${nameArg});`);
            }
            if (node.itemIcon?.enabled) {
                push(indent, `cui.v2.CreateItemIcon(${csStr(parentName)}, ${posExpr}, ${offExpr}, ${csStr(String(node.itemIcon.shortname || node.itemIcon.itemId || ''))}, ${Math.round(node.itemIcon.skinId) || 0}UL${nameArg});`);
            }
            if (node.rawImage?.enabled) {
                if (node.rawImage.url) {
                    push(indent, `cui.v2.CreateUrlImage(${csStr(parentName)}, ${posExpr}, ${offExpr}, ${csStr(node.rawImage.url)}, ${csStr(node.rawImage.color || '1 1 1 1')}${nameArg});`);
                } else if (node.rawImage.imageLibKey) {
                    push(indent, `cui.v2.CreateImageFromDb(${csStr(parentName)}, ${posExpr}, ${offExpr}, ${csStr(node.rawImage.imageLibKey)}, ${csStr(node.rawImage.color || '1 1 1 1')}${nameArg});`);
                }
            }
            if (node.countdown?.enabled) {
                push(indent, `cui.v2.CreateCountdown(${csStr(parentName)}, ${posExpr}, ${offExpr}, ${Math.round(node.countdown.fontSize) || 14}, ${csStr(node.countdown.color || '1 1 1 1')}, ${csStr(node.countdown.text ?? '')}, TextAnchor.${node.countdown.align || 'MiddleCenter'}, ${csFloat(node.countdown.startTime)}, ${csFloat(node.countdown.endTime)}, ${csFloat(node.countdown.step || 1)}, ${csFloat(node.countdown.interval || 1)}, ${node.countdown.command ? csStr(node.countdown.command) : 'null'}, true${nameArg});`);
            }
            if (node.scrollView?.enabled) {
                const sv = node.scrollView;
                push(indent, `cui.v2.CreateScrollView(${csStr(parentName)}, ${posExpr}, ${offExpr}, ${Boolean(sv.vertical)}, ${Boolean(sv.horizontal)}, ScrollRect.MovementType.${sv.movementType || 'Clamped'}, ${csFloat(sv.elasticity || 0)}, ${Boolean(sv.inertia)}, ${csFloat(sv.decelerationRate || 0)}, ${csFloat(sv.scrollSensitivity || 0)}, default, default${nameArg});`);
            }

            for (const child of (node.children || [])) renderNode(child, name, indent + 1, false);
        }

        for (const root of roots) renderNode(root, '', 1, true);

        const imageDbUsing = enableImageDb ? 'using System.Collections.Generic;\nusing Carbon.Base;\nusing Carbon.Modules;\n' : '';
        let imageDbBlock = '';
        if (enableImageDb) {
            const urlEntries = customImages
                .filter(ci => ci.url)
                .map(ci => `            [${csStr(ci.key)}] = ${csStr(ci.url)}`);
            const b64Entries = customImages
                .filter(ci => !ci.url && ci.base64)
                .map(ci => `        _imageDb.AddImage(${csStr(ci.key)}, Convert.FromBase64String(${csStr(ci.base64)}));`);
            const queueBlock = urlEntries.length > 0
                ? `        _imageDb.Queue(false, new Dictionary<string, string>\n        {\n${urlEntries.join(',\n')}\n        });\n`
                : (b64Entries.length === 0 ? '        // Register PNG keys in ImageDatabase via _imageDb.Queue / _imageDb.AddImage\n' : '');
            const b64Block = b64Entries.length > 0 ? b64Entries.join('\n') + '\n' : '';
            imageDbBlock = `
    private ImageDatabaseModule _imageDb;

    private void OnServerInitialized()
    {
        _imageDb = BaseModule.GetModule<ImageDatabaseModule>();
        if (_imageDb == null)
        {
            PrintWarning("ImageDatabaseModule is not loaded.");
            return;
        }
${queueBlock}${b64Block}    }
`;
        }

        return `using System;
${imageDbUsing}using Oxide.Plugins;
using Carbon.Components;
using UnityEngine;
using UnityEngine.UI;

namespace Carbon.Plugins;

[Info(${csStr(pluginName)}, "RustCuiStudio", "1.0.0")]
[Description("Generated by Rust CUI Studio")]
public class ${pluginName} : CarbonPlugin
{${imageDbBlock}
    [ChatCommand(${csStr(chatCmd)})]
    private void CmdOpenUI(BasePlayer player, string command, string[] args)
    {
        if (player == null || !player.IsConnected) return;

        using CUI cui = new CUI(CuiHandler);

${lines.join('\n')}

        cui.v2.SendUi(player);
    }
}
`;
    }

    // ── Safe Region-based update of an existing plugin .cs ──────────
    function extractRegion(source, regionName) {
        const re = new RegExp(`([ \\t]*#region\\s+${regionName}\\b[\\s\\S]*?#endregion\\b[^\\r\\n]*)`);
        const m = String(source || '').match(re);
        return m ? m[1] : null;
    }

    function patchExistingPlugin(existingSource, roots, options = {}) {
        const src = String(existingSource || '');
        const fresh = generateFullPlugin(roots, options);
        const replacedRegions = [];
        let out = src;

        for (const regionName of ['RustCuiStudio', 'Constants', 'UI Rendering']) {
            const existingBlock = extractRegion(out, regionName);
            const freshBlock = extractRegion(fresh, regionName === 'RustCuiStudio' ? 'UI Rendering' : regionName);
            if (existingBlock && freshBlock) {
                const replacement = regionName === 'RustCuiStudio'
                    ? freshBlock.replace('#region UI Rendering', '#region RustCuiStudio')
                    : freshBlock;
                out = out.replace(existingBlock, () => replacement);
                replacedRegions.push(regionName);
            }
        }

        if (replacedRegions.length === 0) {
            return {
                patched: false,
                code: src,
                replacedRegions: [],
                reason: 'Не найдены #region RustCuiStudio или #region UI Rendering в исходном файле.'
            };
        }

        const markerRe = /\/\*\s*RUST_CUI_STUDIO_JSON[\s\S]*?\*\//;
        const freshMarker = fresh.match(markerRe);
        if (freshMarker) {
            if (markerRe.test(out)) {
                out = out.replace(markerRe, () => freshMarker[0]);
            } else {
                out = out.trimEnd() + '\n\n' + freshMarker[0] + '\n';
            }
        }

        return { patched: true, code: out, replacedRegions };
    }

    return {
        generateJson,
        generateRawCSharp,
        generateCuiBuilder,
        generateFullPlugin,
        generateCarbon,
        patchExistingPlugin
    };
})();
