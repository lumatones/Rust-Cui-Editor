// @ts-check
// Smart Semantic Layer Classifier & Design-to-CUI Analyzer
window.CuiAnalyzer = (() => {
    const { rectToPixels, parseVec2 } = window.CuiModel;

    function hasInteractiveDescendant(node) {
        if (!node) return false;
        if (node.button?.enabled || node.input?.enabled || node.scrollView?.enabled || node.modifiers?.draggable?.enabled || node.modifiers?.slot?.enabled) {
            return true;
        }
        return (node.children || []).some(hasInteractiveDescendant);
    }

    function hasInputDescendant(node) {
        if (!node) return false;
        if (node.input?.enabled) return true;
        return (node.children || []).some(hasInputDescendant);
    }

    function looksLikeCloseControl(node) {
        const nameLower = (node.name || '').toLowerCase();
        const textVal = (node.text?.text || '').trim().toLowerCase();
        const spriteVal = (node.button?.sprite || node.image?.sprite || '').toLowerCase();
        if (nameLower.includes('close') || nameLower.includes('закр') || nameLower.includes('exit')) return true;
        if (['×', 'x', '✕', '✖', 'закрыть', 'close'].includes(textVal)) return true;
        if (spriteVal.includes('close.png')) return true;
        return false;
    }

    function detectSiblingLayoutPattern(node, parentW, parentH) {
        const children = (node.children || []).filter(c => c.visible !== false);
        if (children.length < 3 || node.layoutGroup?.enabled || node.scrollView?.enabled) return null;

        const box = rectToPixels(node.rect, parentW, parentH);
        const childBoxes = children.map(c => rectToPixels(c.rect, box.w, box.h));

        // Check horizontal row (similar Y and height, non-overlapping X)
        const ys = childBoxes.map(b => b.y);
        const xs = childBoxes.map(b => b.x);
        const ySpread = Math.max(...ys) - Math.min(...ys);
        const xSpread = Math.max(...xs) - Math.min(...xs);

        if (ySpread <= 6 && xSpread > 20) {
            return { type: 'Horizontal', label: 'Горизонтальный ряд (HorizontalLayout)' };
        }
        if (xSpread <= 6 && ySpread > 20) {
            return { type: 'Vertical', label: 'Вертикальный список (VerticalLayout)' };
        }

        // Check grid (2+ distinct rows & 2+ distinct cols with similar cell sizes)
        const distinctRows = new Set(ys.map(y => Math.round(y / 10) * 10)).size;
        const distinctCols = new Set(xs.map(x => Math.round(x / 10) * 10)).size;
        if (distinctRows >= 2 && distinctCols >= 2) {
            return { type: 'Grid', label: `Сетка ${distinctCols}×? (GridLayout)` };
        }
        return null;
    }

    function analyzeTree(roots, viewportW = 1920, viewportH = 1080) {
        const results = new Map(); // nodeId -> analysis
        const warnings = [];
        const nameCounts = new Map();
        const commands = new Set();

        function countNames(list) {
            for (const n of list) {
                const key = (n.name || '').trim();
                if (key) nameCounts.set(key, (nameCounts.get(key) || 0) + 1);
                if (n.children) countNames(n.children);
            }
        }
        countNames(roots);

        function visit(node, depth, rootNode, parentBox) {
            const box = rectToPixels(node.rect, parentBox.w, parentBox.h);
            const nameLower = (node.name || '').toLowerCase();
            let role = 'Panel';
            let badge = 'Panel';
            let badgeClass = 'badge-panel';
            let cuiTarget = 'CuiPanel';
            let autoFixes = [];

            if (node.button?.enabled) {
                if (looksLikeCloseControl(node)) {
                    role = 'CloseButton';
                    badge = 'Close Btn';
                    badgeClass = 'badge-danger';
                    cuiTarget = 'CuiButton [Close]';
                    if (!node.button.close && rootNode) {
                        autoFixes.push({
                            kind: 'bindClose',
                            label: `Привязать Close = "${rootNode.name}"`,
                            apply: (n) => { n.button.close = rootNode.name; }
                        });
                    }
                } else {
                    role = 'ActionButton';
                    badge = node.button.command ? 'Button [Cmd]' : 'Button';
                    badgeClass = 'badge-btn';
                    cuiTarget = 'CuiButton';
                }
                if (node.button.command) commands.add(node.button.command);
            } else if (node.scrollView?.enabled) {
                role = 'ScrollList';
                badge = 'ScrollView';
                badgeClass = 'badge-layout';
                cuiTarget = 'CuiScrollViewComponent';
            } else if (node.layoutGroup?.enabled) {
                role = `${node.layoutGroup.mode}Layout`;
                badge = node.layoutGroup.mode === 'Horizontal' ? 'H-Layout' : node.layoutGroup.mode === 'Vertical' ? 'V-Layout' : 'Grid';
                badgeClass = 'badge-layout';
                cuiTarget = `Cui${node.layoutGroup.mode}LayoutGroupComponent`;
            } else if (node.input?.enabled) {
                role = 'InputField';
                badge = 'Input';
                badgeClass = 'badge-input';
                cuiTarget = 'CuiInputFieldComponent';
                if (node.input.command) commands.add(node.input.command);
                if (!node.input.needsKeyboard) {
                    warnings.push({ nodeId: node.id, nodeName: node.name, level: 'warn', text: `У "${node.name}" выключен NeedsKeyboard — игрок не сможет печатать.` });
                }
            } else if (node.countdown?.enabled) {
                role = 'CountdownTimer';
                badge = 'Timer';
                badgeClass = 'badge-timer';
                cuiTarget = 'CuiCountdownComponent';
                if (node.countdown.command) commands.add(node.countdown.command);
            } else if (node.itemIcon?.enabled) {
                role = 'ItemIcon';
                badge = node.itemIcon.shortname || `Item #${node.itemIcon.itemId}`;
                badgeClass = 'badge-item';
                cuiTarget = 'CuiImageComponent (ItemId)';
            } else if (node.rawImage?.enabled) {
                role = node.rawImage.steamId ? 'SteamAvatar' : 'RawImage';
                badge = node.rawImage.steamId ? 'Steam Avatar' : 'RawImage';
                badgeClass = 'badge-media';
                cuiTarget = 'CuiRawImageComponent';
            } else if (node.text?.enabled && !node.image?.enabled) {
                role = node.modifiers?.outline?.enabled ? 'OutlineLabel' : 'TextLabel';
                badge = node.modifiers?.outline?.enabled ? 'Text + Outline' : 'Label';
                badgeClass = 'badge-text';
                cuiTarget = node.modifiers?.outline?.enabled ? 'CuiText + CuiOutline' : 'CuiTextComponent';
            } else if (node.image?.enabled) {
                if (box.w <= 6 || box.h <= 6) {
                    role = 'Divider';
                    badge = 'Divider';
                    badgeClass = 'badge-muted';
                    cuiTarget = 'CuiPanel (Line)';
                } else if (node.image.material && node.image.material.includes('blur')) {
                    role = depth === 0 ? 'RootBlurWindow' : 'BlurPanel';
                    badge = depth === 0 ? `${node.layer} · Blur` : 'Blur Panel';
                    badgeClass = 'badge-panel';
                    cuiTarget = 'CuiPanel (Blur)';
                } else if (node.image.imageType === 'Sliced' && node.image.sprite) {
                    role = depth === 0 ? 'RootSlicedWindow' : 'SlicedPanel';
                    badge = depth === 0 ? `${node.layer} · 9-Slice` : '9-Slice';
                    badgeClass = 'badge-panel';
                    cuiTarget = 'CuiImageComponent (Sliced)';
                } else if (nameLower.includes('header') || nameLower.includes('шапк')) {
                    role = 'HeaderBar';
                    badge = 'Header';
                    badgeClass = 'badge-panel';
                    cuiTarget = 'CuiPanel';
                } else if (nameLower.includes('card') || nameLower.includes('карт')) {
                    role = 'CardContainer';
                    badge = 'Card';
                    badgeClass = 'badge-panel';
                    cuiTarget = 'CuiPanel';
                } else {
                    role = depth === 0 ? `Root (${node.layer})` : 'Panel';
                    badge = depth === 0 ? node.layer : 'Panel';
                    badgeClass = 'badge-panel';
                    cuiTarget = 'CuiPanel';
                }

                // Detect Figma-style rectangle + single centered text -> suggest Button if named like button
                if (
                    node.children?.length === 1 &&
                    node.children[0].kind === 'label' &&
                    (nameLower.includes('btn') || nameLower.includes('button') || nameLower.includes('кноп'))
                ) {
                    autoFixes.push({
                        kind: 'convertButton',
                        label: 'Преобразовать группу (Panel + Label) в CuiButton',
                        apply: (n) => {
                            const lbl = n.children[0];
                            n.kind = 'button';
                            n.button.enabled = true;
                            n.button.color = n.image.color;
                            n.button.normalColor = n.image.color;
                            n.button.sprite = n.image.sprite || 'assets/content/ui/ui.background.rounded.png';
                            n.image.enabled = false;
                            n.text = { ...lbl.text, enabled: true };
                            n.children = [];
                        }
                    });
                }
            }

            // Modifiers summary
            const activeMods = [];
            if (node.modifiers?.outline?.enabled) activeMods.push('Outline');
            if (node.modifiers?.tooltip?.enabled) activeMods.push('Tooltip');
            if (node.modifiers?.mask?.enabled) activeMods.push('Mask');
            if (node.modifiers?.canvasGroup?.enabled) activeMods.push('CanvasGroup');
            if (node.modifiers?.draggable?.enabled) activeMods.push('Draggable');
            if (node.modifiers?.slot?.enabled) activeMods.push('Slot');
            if (node.modifiers?.layoutElement?.enabled) activeMods.push('LayoutElem');
            if (node.modifiers?.contentSizeFitter?.enabled) activeMods.push('SizeFitter');

            // Readability checks (tiny font / likely text overflow)
            if (node.text?.enabled) {
                const fontSize = Number(node.text.fontSize) || 14;
                if (fontSize < 11) {
                    warnings.push({ nodeId: node.id, nodeName: node.name, level: 'warn', text: `Мелкий шрифт (${fontSize}px) у "${node.name}" — в Rust UI читается плохо.` });
                }
                const textLen = (node.text.text || '').length;
                if (textLen > 0 && box.w > 20) {
                    const estWidth = textLen * fontSize * 0.58;
                    if (estWidth > box.w * 1.05) {
                        const preview = (node.text.text || '').slice(0, 24) + ((node.text.text || '').length > 24 ? '…' : '');
                        warnings.push({ nodeId: node.id, nodeName: node.name, level: 'warn', text: `Текст "${preview}" может не поместиться в "${node.name}" (нужно ~${Math.round(estWidth)}px при ширине ${Math.round(box.w)}px).` });
                    }
                }
            }

            // Root checks
            if (depth === 0) {
                const needsCur = hasInteractiveDescendant(node);
                const needsKbd = hasInputDescendant(node);
                if (needsCur && !node.cursorEnabled) {
                    warnings.push({ nodeId: node.id, nodeName: node.name, level: 'warn', text: `В "${node.name}" есть интерактивные элементы, но CursorEnabled выключен.` });
                    autoFixes.push({
                        kind: 'enableCursor',
                        label: 'Включить CursorEnabled = true',
                        apply: (n) => { n.cursorEnabled = true; }
                    });
                }
                if (needsKbd && !node.keyboardEnabled) {
                    autoFixes.push({
                        kind: 'enableKeyboard',
                        label: 'Включить KeyboardEnabled = true',
                        apply: (n) => { n.keyboardEnabled = true; }
                    });
                }
            }

            // Detect layout suggestion
            const layoutSuggestion = detectSiblingLayoutPattern(node, parentBox.w, parentBox.h);
            if (layoutSuggestion) {
                autoFixes.push({
                    kind: 'applyLayout',
                    label: `Авто-определён ${layoutSuggestion.label} — включить LayoutGroup`,
                    apply: (n) => {
                        n.layoutGroup.enabled = true;
                        n.layoutGroup.mode = layoutSuggestion.type;
                        if (layoutSuggestion.type === 'Grid') {
                            const firstBox = rectToPixels(n.children[0].rect, box.w, box.h);
                            n.layoutGroup.cellSize = `${Math.round(firstBox.w)} ${Math.round(firstBox.h)}`;
                        }
                    }
                });
            }

            if ((nameCounts.get((node.name || '').trim()) || 0) > 1) {
                warnings.push({ nodeId: node.id, nodeName: node.name, level: 'error', text: `Дублирующееся имя слоя "${node.name}" — в Rust CUI имена должны быть уникальными!` });
            }

            results.set(node.id, {
                role,
                badge,
                badgeClass,
                cuiTarget,
                activeMods,
                autoFixes,
                computedBox: box
            });

            if (node.children && node.children.length) {
                for (const child of node.children) {
                    visit(child, depth + 1, rootNode, box);
                }
            }
        }

        for (const root of roots) {
            visit(root, 0, root, { x: 0, y: 0, w: viewportW, h: viewportH });
        }

        return {
            byNodeId: results,
            warnings,
            commands: Array.from(commands)
        };
    }

    function applyAllAutoFixes(roots, viewportW = 1920, viewportH = 1080) {
        let count = 0;
        const analysis = analyzeTree(roots, viewportW, viewportH);
        const walk = (list) => {
            for (const n of list) {
                const info = analysis.byNodeId.get(n.id);
                if (info && info.autoFixes) {
                    for (const fix of info.autoFixes) {
                        if (fix.kind === 'bindClose' || fix.kind === 'enableCursor' || fix.kind === 'enableKeyboard') {
                            fix.apply(n);
                            count++;
                        }
                    }
                }
                if (n.children) walk(n.children);
            }
        };
        walk(roots);
        return count;
    }

    return {
        analyzeTree,
        applyAllAutoFixes
    };
})();
