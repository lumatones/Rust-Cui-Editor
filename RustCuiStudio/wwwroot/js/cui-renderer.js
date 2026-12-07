// 1:1 Visual & Interactive Rust CUI Renderer (Editor Canvas + Live Preview Mode)
window.CuiRenderer = (() => {
    const { rectToPixels, rgbaToCss, parseVec2 } = window.CuiModel;

    // Preview fade-in bookkeeping (persists across renders within the current mode).
    let _lastMode = null;
    let _prevVisible = new Set();
    let _hoveredEl = null;
    const prefersReducedMotion = () => typeof window.matchMedia === 'function'
        && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    // Highest FadeIn (seconds) among a node's enabled visual components.
    function elementFadeIn(node) {
        const src = [node.image, node.button, node.text, node.input, node.countdown, node.itemIcon, node.rawImage];
        let max = 0;
        for (const c of src) {
            if (c && c.enabled) {
                const v = Number(c.fadeIn) || 0;
                if (v > max) max = v;
            }
        }
        return max;
    }

    function fadeEl(el, seconds) {
        if (prefersReducedMotion() || typeof el.animate !== 'function') return;
        try {
            el.animate([{ opacity: 0 }, { opacity: 1 }], {
                duration: Math.max(50, seconds * 1000),
                easing: 'ease-out',
                fill: 'backwards'
            });
        } catch { /* no-op */ }
    }

    function escapeHtml(s) {
        return String(s ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;');
    }

    // Parse Rust / Unity Rich Text subset safely: <b>, <i>, <color=#...>, <size=...>
    function renderRichText(raw) {
        let html = escapeHtml(raw);
        html = html
            .replace(/&lt;b&gt;/gi, '<strong>')
            .replace(/&lt;\/b&gt;/gi, '</strong>')
            .replace(/&lt;i&gt;/gi, '<em>')
            .replace(/&lt;\/i&gt;/gi, '</em>')
            .replace(/&lt;color=([^&]+)&gt;/gi, (_, col) => {
                const safeCol = /^[#a-zA-Z0-9(),.\s]+$/.test(col) ? col : '#ffffff';
                return `<span style="color:${safeCol}">`;
            })
            .replace(/&lt;\/color&gt;/gi, '</span>')
            .replace(/&lt;size=(\d+)&gt;/gi, (_, sz) => `<span style="font-size:${Math.max(6, Math.min(200, Number(sz)))}px">`)
            .replace(/&lt;\/size&gt;/gi, '</span>')
            .replace(/\n/g, '<br/>');
        return html;
    }

    function getFontCss(fontPath) {
        const found = (window.RUST_ASSETS?.fonts || []).find(f => f.value === fontPath);
        if (found) return { family: found.css, weight: found.weight };
        if ((fontPath || '').includes('bold')) return { family: "'Segoe UI', sans-serif", weight: 700 };
        if ((fontPath || '').includes('mono')) return { family: "'Consolas', monospace", weight: 400 };
        return { family: "'Segoe UI', sans-serif", weight: 400 };
    }

    function getRustItemIconUrl(item) {
        if (!item) return '';
        if (typeof document !== 'undefined' && document.querySelector('meta[name="session-token"]') && item.shortname) {
            return `/item-icon/${encodeURIComponent(item.shortname)}.png`;
        }
        return item.img || '';
    }

    if (typeof window !== 'undefined') window.getRustItemIconUrl = getRustItemIconUrl;

    function alignToFlex(align) {
        const map = {
            UpperLeft:    { justify: 'flex-start', align: 'flex-start', text: 'left' },
            UpperCenter:  { justify: 'center',     align: 'flex-start', text: 'center' },
            UpperRight:   { justify: 'flex-end',   align: 'flex-start', text: 'right' },
            MiddleLeft:   { justify: 'flex-start', align: 'center',     text: 'left' },
            MiddleCenter: { justify: 'center',     align: 'center',     text: 'center' },
            MiddleRight:  { justify: 'flex-end',   align: 'center',     text: 'right' },
            LowerLeft:    { justify: 'flex-start', align: 'flex-end',   text: 'left' },
            LowerCenter:  { justify: 'center',     align: 'flex-end',   text: 'center' },
            LowerRight:   { justify: 'flex-end',   align: 'flex-end',   text: 'right' }
        };
        return map[align] || map.MiddleCenter;
    }

    function parsePadding(padStr) {
        const parts = (padStr || '0 0 0 0').trim().split(/\s+/).map(n => Number(n) || 0);
        const [l = 0, r = 0, t = 0, b = 0] = parts;
        return `${t}px ${r}px ${b}px ${l}px`;
    }

    function formatCountdown(seconds, format) {
        const s = Math.max(0, seconds);
        const mins = Math.floor(s / 60);
        const hrs = Math.floor(s / 3600);
        const remM = Math.floor((s % 3600) / 60);
        const remS = Math.floor(s % 60);
        const pad = (n) => String(n).padStart(2, '0');
        switch (format) {
            case 'HoursMinutesSeconds': return `${pad(hrs)}:${pad(remM)}:${pad(remS)}`;
            case 'HoursMinutes': return `${pad(hrs)}:${pad(remM)}`;
            case 'SecondsHundreth': return s.toFixed(2);
            case 'MinutesSecondsHundreth': return `${pad(mins)}:${(s % 60).toFixed(2).padStart(5, '0')}`;
            case 'DaysHoursMinutesSeconds': {
                const d = Math.floor(s / 86400);
                return `${d}d ${pad(Math.floor((s % 86400) / 3600))}:${pad(remM)}:${pad(remS)}`;
            }
            default: return `${pad(mins)}:${pad(remS)}`;
        }
    }

    function applySpriteAndMaterialStyles(el, sprite, material, imageType, baseColorCss, ppuMultiplier = 1, slice = '') {
        el.style.backgroundColor = baseColorCss;
        const sp = (sprite || '').toLowerCase();
        const mat = (material || '').toLowerCase();
        const ppu = Math.max(0.25, Number(ppuMultiplier) || 1);

        if (mat.includes('uibackgroundblur-ingamemenu')) {
            el.style.backdropFilter = 'blur(16px) saturate(130%)';
            el.style.webkitBackdropFilter = 'blur(16px) saturate(130%)';
        } else if (mat.includes('uibackgroundblur')) {
            el.style.backdropFilter = 'blur(9px) saturate(115%)';
            el.style.webkitBackdropFilter = 'blur(9px) saturate(115%)';
        }
        if (mat.includes('greyout')) {
            el.style.filter = 'grayscale(100%)';
        }

        if (sp.includes('rounded')) {
            const baseR = sp.includes('thin') ? 5 : 10;
            el.style.borderRadius = imageType === 'Sliced'
                ? `${Math.max(2, Math.round(baseR / ppu))}px`
                : '12px';
        } else if (sp.includes('circle')) {
            el.style.borderRadius = '9999px';
        }
        if (sp.includes('outline') || sp.includes('border')) {
            const stroke = imageType === 'Sliced' ? Math.max(1, Math.round(2 / ppu)) : 2;
            el.style.backgroundColor = 'transparent';
            el.style.border = `${stroke}px solid ${baseColorCss}`;
            el.style.boxSizing = 'border-box';
        } else if (sp.includes('gradient.up')) {
            el.style.backgroundColor = 'transparent';
            el.style.backgroundImage = `linear-gradient(to top, ${baseColorCss}, rgba(0,0,0,0))`;
        } else if (sp.includes('linearltr')) {
            el.style.backgroundColor = 'transparent';
            el.style.backgroundImage = `linear-gradient(to right, ${baseColorCss}, rgba(0,0,0,0))`;
        } else if (sp.includes('linear')) {
            el.style.backgroundColor = 'transparent';
            el.style.backgroundImage = `linear-gradient(to bottom, ${baseColorCss}, rgba(0,0,0,0))`;
        } else if (sp.includes('radial')) {
            el.style.backgroundColor = 'transparent';
            el.style.backgroundImage = `radial-gradient(circle, ${baseColorCss} 0%, rgba(0,0,0,0) 75%)`;
        } else if (sp.includes('tile')) {
            el.style.backgroundImage = 'repeating-linear-gradient(45deg, rgba(255,255,255,0.03) 0, rgba(255,255,255,0.03) 2px, transparent 2px, transparent 8px)';
        }

        // Check if sprite is one of assets/icons/*.png
        const assetMatch = (window.RUST_ASSETS?.sprites || []).find(s => s.value.toLowerCase() === sp && s.iconKey);
        if (assetMatch && window.RUST_ASSETS.iconSvgs[assetMatch.iconKey]) {
            el.style.backgroundColor = 'transparent';
            const iconWrap = document.createElement('div');
            iconWrap.className = 'cui-sprite-icon';
            iconWrap.style.color = baseColorCss;
            iconWrap.innerHTML = window.RUST_ASSETS.iconSvgs[assetMatch.iconKey];
            el.appendChild(iconWrap);
        }
    }

    // Render tree into container element
    // Per-container cache of rendered DOM elements keyed by node.id for incremental diffing
    const _containerNodeCache = new WeakMap();

    function computeNodeRenderKey(node, parentW, parentH, parentLG, mode) {
        return JSON.stringify([
            mode,
            parentW,
            parentH,
            parentLG ? parentLG.mode : '',
            node.name,
            node.type,
            node.layer,
            node.visible,
            node.activeSelf,
            node.rect,
            node.panel,
            node.image,
            node.text,
            node.button,
            node.input,
            node.itemIcon,
            node.rawImage,
            node.countdown,
            node.scrollView,
            node.outline,
            node.modifiers,
            node.layoutGroup
        ]);
    }

    function renderTree({
        container,
        roots,
        viewportW,
        viewportH,
        mode = 'editor', // 'editor' | 'preview'
        selectedIds = [],
        hoveredId = null,
        inLayoutParent = false,
        onSelectNode = null,
        onDoubleClickNode = null,
        onHoverNode = null,
        onPreviewCommand = null,
        onPreviewClose = null,
        onPreviewSwitchTab = null,
        closedNames = new Set(),
        previewActiveTabs = new Map(),
        customImages = [],
        countdownTimers = []
    }) {
        _hoveredEl = null;

        if (mode !== _lastMode) {
            _prevVisible = new Set();
            _lastMode = mode;
            container.innerHTML = '';
            _containerNodeCache.delete(container);
        }
        let prevCache = _containerNodeCache.get(container);
        if (!prevCache) {
            prevCache = new Map();
            container.innerHTML = '';
        }
        const nextCache = new Map();
        const curVisible = new Set();

        // Collect tab groups -> target panel names
        const groupTargets = new Map();
        const selectedTabTargetInEditor = new Set();
        const collectTabs = (list) => {
            for (const n of list) {
                if (n.button?.enabled && n.button.switchTarget) {
                    const grp = n.button.tabGroup || '_default';
                    if (!groupTargets.has(grp)) groupTargets.set(grp, new Set());
                    groupTargets.get(grp).add(n.button.switchTarget);
                    if (selectedIds.includes(n.id)) selectedTabTargetInEditor.add(n.button.switchTarget);
                }
                if (n.children) collectTabs(n.children);
            }
        };
        collectTabs(roots);

        const hasSelectedDescendant = (n) => {
            if (selectedIds.includes(n.id)) return true;
            return (n.children || []).some(hasSelectedDescendant);
        };

        // Determine if any tab panel in a group is explicitly selected in editor mode
        const editorGroupOverride = new Map();
        if (mode === 'editor') {
            for (const [grp, targets] of groupTargets.entries()) {
                for (const tName of targets) {
                    if (selectedTabTargetInEditor.has(tName)) {
                        editorGroupOverride.set(grp, tName);
                    }
                }
                if (!editorGroupOverride.has(grp)) {
                    const checkTree = (list) => {
                        for (const n of list) {
                            if (targets.has(n.name) && hasSelectedDescendant(n)) {
                                editorGroupOverride.set(grp, n.name);
                            }
                            if (n.children) checkTree(n.children);
                        }
                    };
                    checkTree(roots);
                }
            }
        }

        const findGroupForTarget = (name) => {
            for (const [grp, targets] of groupTargets.entries()) {
                if (targets.has(name)) return grp;
            }
            return null;
        };

        const isNodeActiveInTree = (name) => {
            let found = null;
            const walk = (list) => {
                for (const n of list) {
                    if (n.name === name) { found = n; return; }
                    if (n.children) walk(n.children);
                    if (found) return;
                }
            };
            walk(roots);
            return found ? found.activeSelf !== false : false;
        };

        function renderNode(node, parentDom, parentW, parentH, parentLG) {
            if (node.visible === false) return;
            const tabGrp = findGroupForTarget(node.name);
            if (mode === 'preview') {
                if (closedNames.has(node.name)) return;
                if (tabGrp && previewActiveTabs.has(tabGrp)) {
                    if (previewActiveTabs.get(tabGrp) !== node.name) return;
                } else if (node.activeSelf === false) {
                    return;
                }
            } else {
                if (tabGrp && editorGroupOverride.has(tabGrp)) {
                    if (editorGroupOverride.get(tabGrp) !== node.name) return;
                } else if (node.activeSelf === false && !hasSelectedDescendant(node) && !selectedTabTargetInEditor.has(node.name)) {
                    return;
                }
            }

            curVisible.add(node.id);
            const renderKey = computeNodeRenderKey(node, parentW, parentH, parentLG, mode);
            const cached = mode === 'editor' && !node.scrollView?.enabled && !node.countdown?.enabled
                ? prevCache.get(node.id)
                : null;
            if (cached && cached.key === renderKey && cached.el && cached.host) {
                const reusedEl = cached.el;
                reusedEl.classList.toggle('is-selected', selectedIds.includes(node.id));
                reusedEl.classList.toggle('is-hovered', hoveredId === node.id && !selectedIds.includes(node.id));
                nextCache.set(node.id, cached);

                if (node.children && node.children.length) {
                    const nodeBox = rectToPixels(node.rect, parentW, parentH);
                    const childLG = node.layoutGroup?.enabled ? node.layoutGroup : null;
                    for (const child of node.children) {
                        renderNode(child, cached.host, nodeBox.w, nodeBox.h, childLG);
                    }
                }
                parentDom.appendChild(reusedEl);
                return;
            }

            const fadeSeconds = (mode === 'preview' && !_prevVisible.has(node.id) && !(node.modifiers?.canvasGroup?.enabled))
                ? elementFadeIn(node)
                : 0;

            const el = document.createElement('div');
            el.className = 'cui-node';
            el.dataset.nodeId = node.id;
            el.dataset.nodeName = node.name;
            if (fadeSeconds > 0) fadeEl(el, fadeSeconds);

            const isIgnoredByLayout = node.modifiers?.layoutElement?.enabled && node.modifiers.layoutElement.ignoreLayout;
            const parentIsLayoutGroup = Boolean(parentLG);
            const layoutMode = parentLG?.mode || null;
            const rectBox = rectToPixels(node.rect, parentW, parentH);

            if (parentIsLayoutGroup && !isIgnoredByLayout) {
                el.style.position = 'relative';
                const le = node.modifiers?.layoutElement;
                if (layoutMode === 'Grid') {
                    el.style.width = '100%';
                    el.style.height = '100%';
                } else if (layoutMode === 'Horizontal') {
                    if (le?.enabled && le.preferredWidth >= 0) {
                        el.style.flex = `0 0 ${le.preferredWidth}px`;
                    } else if (parentLG.childForceExpandWidth) {
                        el.style.flex = '1 1 0';
                    } else {
                        el.style.flex = `0 0 ${Math.max(20, rectBox.w)}px`;
                    }
                    if (parentLG.childForceExpandHeight) {
                        el.style.alignSelf = 'stretch';
                    } else {
                        const h = (le?.enabled && le.preferredHeight >= 0) ? le.preferredHeight : rectBox.h;
                        el.style.height = `${Math.max(16, h)}px`;
                    }
                    if (le?.enabled && le.flexibleWidth > 0) el.style.flexGrow = String(le.flexibleWidth);
                } else if (layoutMode === 'Vertical') {
                    if (le?.enabled && le.preferredHeight >= 0) {
                        el.style.flex = `0 0 ${le.preferredHeight}px`;
                    } else if (parentLG.childForceExpandHeight) {
                        el.style.flex = '1 1 0';
                    } else {
                        el.style.flex = `0 0 ${Math.max(20, rectBox.h)}px`;
                    }
                    if (parentLG.childForceExpandWidth) {
                        el.style.alignSelf = 'stretch';
                    } else {
                        const w = (le?.enabled && le.preferredWidth >= 0) ? le.preferredWidth : rectBox.w;
                        el.style.width = `${Math.max(16, w)}px`;
                    }
                    if (le?.enabled && le.flexibleHeight > 0) el.style.flexGrow = String(le.flexibleHeight);
                }
                if (le?.enabled) {
                    if (le.minWidth >= 0) el.style.minWidth = `${le.minWidth}px`;
                    if (le.minHeight >= 0) el.style.minHeight = `${le.minHeight}px`;
                }
            } else {
                const [axMin, ayMin] = parseVec2(node.rect.anchorMin, 0, 0);
                const [axMax, ayMax] = parseVec2(node.rect.anchorMax, 1, 1);
                const [oxMin, oyMin] = parseVec2(node.rect.offsetMin, 0, 0);
                const [oxMax, oyMax] = parseVec2(node.rect.offsetMax, 0, 0);

                el.style.position = 'absolute';
                el.style.left = `calc(${axMin * 100}% + ${oxMin}px)`;
                el.style.right = `calc(${(1 - axMax) * 100}% - ${oxMax}px)`;
                el.style.top = `calc(${(1 - ayMax) * 100}% - ${oyMax}px)`;
                el.style.bottom = `calc(${ayMin * 100}% + ${oyMin}px)`;
                if (Number(node.rect.rotation)) {
                    const [px, py] = parseVec2(node.rect.pivot, 0.5, 0.5);
                    el.style.transformOrigin = `${px * 100}% ${(1 - py) * 100}%`;
                    el.style.transform = `rotate(${-Number(node.rect.rotation)}deg)`;
                }
            }

            // CanvasGroup
            if (node.modifiers?.canvasGroup?.enabled) {
                const cg = node.modifiers.canvasGroup;
                el.style.opacity = String(cg.alpha ?? 1);
                if (mode === 'preview' && (!cg.blocksRaycasts || !cg.interactable)) {
                    el.style.pointerEvents = 'none';
                }
            }

            // Mask
            if (node.modifiers?.mask?.enabled || node.scrollView?.enabled) {
                el.style.overflow = 'hidden';
            }

            // Background Image
            if (node.image?.enabled && !node.button?.enabled) {
                applySpriteAndMaterialStyles(
                    el,
                    node.image.sprite,
                    node.image.material,
                    node.image.imageType,
                    rgbaToCss(node.image.color),
                    node.image.ppuMultiplier,
                    node.image.slice
                );
            }

            // RawImage (Local Photo / ImageLibrary / URL / Steam Avatar / PNG)
            if (node.rawImage?.enabled) {
                const ri = node.rawImage;
                const [, , , alpha] = window.CuiModel.parseRgba(ri.color || '1 1 1 1');
                const tint = rgbaToCss(ri.color);
                const linkedCustom = ri.imageLibKey ? customImages.find(ci => ci.key === ri.imageLibKey) : null;
                const imgSrc = ri.localDataUrl || linkedCustom?.dataUrl || ri.url || linkedCustom?.url || '';

                if (imgSrc) {
                    const img = document.createElement('img');
                    img.className = 'cui-raw-img';
                    img.src = imgSrc;
                    img.alt = node.name;
                    img.draggable = false;
                    img.style.objectFit = ri.fitMode || 'contain';
                    img.style.opacity = String(alpha);
                    img.onerror = () => {
                        img.style.display = 'none';
                        el.classList.add('cui-raw-fallback');
                    };
                    el.appendChild(img);
                } else if (ri.steamId) {
                    const badge = document.createElement('div');
                    badge.className = 'cui-steam-placeholder';
                    badge.innerHTML = `<div class="cui-steam-badge">STEAM</div><div class="cui-steam-id">${escapeHtml(ri.steamId)}</div>`;
                    el.appendChild(badge);
                } else {
                    // Missing ImageLibrary/FileStorage image: show a quiet placeholder
                    // instead of a solid white block that hides the rest of the layout.
                    el.style.backgroundColor = 'rgba(255, 255, 255, 0.035)';
                    const badge = document.createElement('div');
                    badge.className = 'cui-steam-placeholder';
                    badge.innerHTML = `<div class="cui-steam-badge">IMG</div><div class="cui-steam-id">${escapeHtml(ri.imageLibKey || ri.png || 'no image')}</div>`;
                    el.appendChild(badge);
                }
            }

            // ItemIcon (Rust ItemID + SkinID)
            if (node.itemIcon?.enabled) {
                const itemObj = (window.RUST_ITEMS || []).find(i => i.id === Number(node.itemIcon.itemId));
                const wrap = document.createElement('div');
                wrap.className = 'cui-item-wrap';
                if (itemObj?.img) {
                    const img = document.createElement('img');
                    img.src = getRustItemIconUrl(itemObj);
                    img.alt = itemObj.name;
                    img.draggable = false;
                    img.onerror = () => {
                        img.remove();
                        wrap.innerHTML = `<div class="cui-item-fallback"><svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.6" style="opacity:0.7;margin-bottom:3px;"><path d="M21 16V8a2 2 0 00-1-1.73l-7-4a2 2 0 00-2 0l-7 4A2 2 0 003 8v8a2 2 0 001 1.73l7 4a2 2 0 002 0l7-4A2 2 0 0021 16z"/><path d="M3.27 6.96L12 12.01l8.73-5.05M12 22.08V12"/></svg><span>${escapeHtml(itemObj.shortname || node.itemIcon.itemId)}</span></div>`;
                    };
                    wrap.appendChild(img);
                } else {
                    wrap.innerHTML = `<div class="cui-item-fallback"><span>#${node.itemIcon.itemId}</span></div>`;
                }
                if (Number(node.itemIcon.skinId)) {
                    const sk = document.createElement('div');
                    sk.className = 'cui-skin-tag';
                    sk.textContent = `Skin ${node.itemIcon.skinId}`;
                    wrap.appendChild(sk);
                }
                el.appendChild(wrap);
            }

            // Button
            if (node.button?.enabled) {
                const b = node.button;
                let isTabSelected = false;
                if (b.switchTarget) {
                    const grp = b.tabGroup || '_default';
                    if (mode === 'preview' && previewActiveTabs.has(grp)) {
                        isTabSelected = previewActiveTabs.get(grp) === b.switchTarget;
                    } else if (mode === 'editor' && editorGroupOverride.has(grp)) {
                        isTabSelected = editorGroupOverride.get(grp) === b.switchTarget;
                    } else {
                        isTabSelected = isNodeActiveInTree(b.switchTarget);
                    }
                }
                const baseCol = (isTabSelected && b.selectedColor) ? b.selectedColor : (b.normalColor || b.color);
                const normalCss = rgbaToCss(baseCol);
                const hoverCss = b.highlightedColor ? rgbaToCss(b.highlightedColor) : normalCss;
                const pressCss = b.pressedColor ? rgbaToCss(b.pressedColor) : normalCss;
                const disabledCss = b.disabledColor ? rgbaToCss(b.disabledColor) : 'rgba(60,60,65,0.5)';
                const activeBg = b.interactable === false ? disabledCss : normalCss;

                applySpriteAndMaterialStyles(el, b.sprite, b.material, b.imageType, activeBg);
                el.classList.add('cui-button');
                if (mode === 'preview' && b.interactable !== false) {
                    el.style.cursor = 'pointer';
                    const dur = Number(b.fadeDuration ?? 0.1);
                    el.style.transition = `background-color ${dur}s ease, transform 0.08s ease`;
                    el.addEventListener('mouseenter', () => { el.style.backgroundColor = hoverCss; });
                    el.addEventListener('mouseleave', () => { el.style.backgroundColor = normalCss; });
                    el.addEventListener('mousedown', () => { el.style.backgroundColor = pressCss; });
                    el.addEventListener('mouseup', () => { el.style.backgroundColor = hoverCss; });
                    el.addEventListener('click', (ev) => {
                        ev.stopPropagation();
                        if (b.command && onPreviewCommand) onPreviewCommand(b.command, node);
                        if (b.switchTarget && onPreviewSwitchTab) onPreviewSwitchTab(b.tabGroup || '_default', b.switchTarget, node);
                        if (b.close && onPreviewClose) onPreviewClose(b.close, node);
                    });
                }
            }

            // Text / Label / Button Text / Countdown
            if ((node.text?.enabled || node.countdown?.enabled) && !node.input?.enabled) {
                const t = node.text;
                const txtEl = document.createElement('div');
                txtEl.className = 'cui-text';
                const f = getFontCss(t.font);
                const al = alignToFlex(t.align);
                txtEl.style.fontFamily = f.family;
                txtEl.style.fontWeight = f.weight;
                txtEl.style.fontSize = `${Math.max(8, Number(t.fontSize) || 14)}px`;
                txtEl.style.color = rgbaToCss(t.color);
                txtEl.style.justifyContent = al.justify;
                txtEl.style.alignItems = al.align;
                txtEl.style.textAlign = al.text;
                if (t.verticalOverflow === 'Truncate') txtEl.style.overflow = 'hidden';

                if (node.modifiers?.outline?.enabled) {
                    const outCol = rgbaToCss(node.modifiers.outline.color);
                    const [dx, dy] = parseVec2(node.modifiers.outline.distance, 1, -1);
                    const ox = Math.max(1, Math.abs(dx));
                    const oy = Math.max(1, Math.abs(dy));
                    txtEl.style.textShadow = `${ox}px ${oy}px 0 ${outCol}, -${ox}px -${oy}px 0 ${outCol}, ${ox}px -${oy}px 0 ${outCol}, -${ox}px ${oy}px 0 ${outCol}`;
                }

                if (node.countdown?.enabled && mode === 'preview') {
                    const cd = node.countdown;
                    let cur = Number(cd.startTime) || 60;
                    txtEl.textContent = formatCountdown(cur, cd.timerFormat);
                    const iv = setInterval(() => {
                        cur += Number(cd.step) || -1;
                        const end = Number(cd.endTime) || 0;
                        const done = (Number(cd.step) < 0 && cur <= end) || (Number(cd.step) > 0 && cur >= end);
                        if (done) {
                            cur = end;
                            clearInterval(iv);
                            if (cd.command && onPreviewCommand) onPreviewCommand(cd.command, node);
                            if (cd.destroyIfDone) el.style.display = 'none';
                        }
                        txtEl.textContent = formatCountdown(cur, cd.timerFormat);
                    }, Math.max(100, (Number(cd.interval) || 1) * 1000));
                    countdownTimers.push(iv);
                } else {
                    txtEl.innerHTML = renderRichText(t.text ?? '');
                }

                el.appendChild(txtEl);
            }

            // InputField
            if (node.input?.enabled) {
                const ip = node.input;
                const f = getFontCss(ip.font);
                const al = alignToFlex(ip.align);
                if (mode === 'preview') {
                    const inp = ip.lineType === 'SingleLine' ? document.createElement('input') : document.createElement('textarea');
                    inp.className = 'cui-input-control';
                    if (ip.lineType === 'SingleLine') inp.type = ip.isPassword ? 'password' : 'text';
                    inp.placeholder = ip.text || '';
                    inp.maxLength = Number(ip.charsLimit) || 128;
                    inp.readOnly = Boolean(ip.readOnly);
                    inp.disabled = ip.interactable === false;
                    inp.style.fontFamily = f.family;
                    inp.style.fontSize = `${Math.max(8, Number(ip.fontSize) || 14)}px`;
                    inp.style.color = rgbaToCss(ip.color);
                    inp.style.textAlign = al.text;
                    inp.addEventListener('keydown', (ev) => {
                        if (ev.key === 'Enter' && ip.lineType !== 'MultiLineNewline') {
                            if (ip.command && onPreviewCommand) onPreviewCommand(`${ip.command} ${inp.value}`, node);
                        }
                    });
                    inp.addEventListener('click', (ev) => ev.stopPropagation());
                    el.appendChild(inp);
                } else {
                    const fake = document.createElement('div');
                    fake.className = 'cui-text cui-input-fake';
                    fake.style.fontFamily = f.family;
                    fake.style.fontSize = `${Math.max(8, Number(ip.fontSize) || 14)}px`;
                    fake.style.color = rgbaToCss(ip.color);
                    fake.style.justifyContent = al.justify;
                    fake.style.alignItems = al.align;
                    fake.style.padding = '0 10px';
                    fake.textContent = ip.isPassword ? '••••••••' : (ip.text || 'InputField...');
                    el.appendChild(fake);
                }
            }

            // Children host (ScrollView / LayoutGroup / Normal container)
            let childHost = el;
            let nodeBox = rectBox;
            if (parentIsLayoutGroup && !isIgnoredByLayout) {
                if (layoutMode === 'Grid') {
                    const [cw, ch] = parseVec2(parentLG.cellSize, 100, 100);
                    nodeBox = { x: 0, y: 0, w: cw, h: ch };
                } else {
                    const le = node.modifiers?.layoutElement;
                    nodeBox = {
                        x: 0,
                        y: 0,
                        w: (le?.enabled && le.preferredWidth >= 0) ? le.preferredWidth : rectBox.w,
                        h: (le?.enabled && le.preferredHeight >= 0) ? le.preferredHeight : rectBox.h
                    };
                }
            }

            if (node.scrollView?.enabled) {
                const sv = node.scrollView;
                el.classList.add('cui-scrollview');
                if (sv.vertical) el.style.overflowY = mode === 'preview' ? 'auto' : 'hidden';
                if (sv.horizontal) el.style.overflowX = mode === 'preview' ? 'auto' : 'hidden';

                const content = document.createElement('div');
                content.className = 'cui-scroll-content';
                content.style.position = 'relative';
                content.style.width = '100%';
                content.style.height = `${Math.max(nodeBox.h, Number(sv.contentHeight) || 600)}px`;
                el.appendChild(content);
                childHost = content;

                // Visual scrollbar preview
                if (sv.vertical && !sv.autoHide) {
                    const bar = document.createElement('div');
                    bar.className = 'cui-scrollbar-track';
                    bar.style.width = `${Math.max(2, Number(sv.scrollbarSize) || 4)}px`;
                    bar.style.backgroundColor = rgbaToCss(sv.trackColor);
                    const thumb = document.createElement('div');
                    thumb.className = 'cui-scrollbar-handle';
                    thumb.style.backgroundColor = rgbaToCss(sv.handleColor);
                    bar.appendChild(thumb);
                    el.appendChild(bar);
                }
            }

            let childLG = null;
            if (node.layoutGroup?.enabled) {
                childLG = node.layoutGroup;
                const lg = node.layoutGroup;
                childHost.style.padding = parsePadding(lg.padding);
                childHost.style.boxSizing = 'border-box';

                if (lg.mode === 'Grid') {
                    const [cw, ch] = parseVec2(lg.cellSize, 100, 100);
                    const [sx, sy] = parseVec2(lg.gridSpacing, 5, 5);
                    childHost.style.display = 'grid';
                    childHost.style.columnGap = `${sx}px`;
                    childHost.style.rowGap = `${sy}px`;
                    if (lg.constraint === 'FixedColumnCount') {
                        childHost.style.gridTemplateColumns = `repeat(${Math.max(1, Number(lg.constraintCount) || 4)}, ${cw}px)`;
                        childHost.style.gridAutoRows = `${ch}px`;
                    } else {
                        childHost.style.gridTemplateColumns = `repeat(auto-fill, ${cw}px)`;
                        childHost.style.gridAutoRows = `${ch}px`;
                    }
                    childHost.style.alignContent = 'start';
                } else {
                    const al = alignToFlex(lg.childAlignment);
                    childHost.style.display = 'flex';
                    childHost.style.flexDirection = lg.mode === 'Horizontal' ? 'row' : 'column';
                    childHost.style.gap = `${Number(lg.spacing) || 0}px`;
                    if (lg.mode === 'Horizontal') {
                        childHost.style.justifyContent = al.justify;
                        childHost.style.alignItems = lg.childForceExpandHeight ? 'stretch' : al.align;
                    } else {
                        childHost.style.justifyContent = al.align;
                        childHost.style.alignItems = lg.childForceExpandWidth ? 'stretch' : al.justify;
                    }
                }
            }

            // Preview Tooltip & Draggable
            if (mode === 'preview' && node.modifiers?.tooltip?.enabled && node.modifiers.tooltip.text) {
                el.dataset.tooltip = node.modifiers.tooltip.text;
            }
            if (mode === 'preview' && node.modifiers?.draggable?.enabled) {
                el.style.cursor = 'grab';
                el.addEventListener('mousedown', (ev) => {
                    if (ev.button !== 0) return;
                    ev.stopPropagation();
                    const origLeft = el.offsetLeft;
                    const origTop = el.offsetTop;
                    const sx = ev.clientX;
                    const sy = ev.clientY;
                    const scale = parseFloat(el.closest('.canvas-world')?.style.transform.match(/scale\(([^)]+)\)/)?.[1] || '1') || 1;
                    el.style.opacity = String(node.modifiers.draggable.dragAlpha ?? 0.6);
                    el.style.zIndex = node.modifiers.draggable.keepOnTop ? '999' : '';
                    const onMove = (mv) => {
                        el.style.right = 'auto';
                        el.style.bottom = 'auto';
                        el.style.left = `${origLeft + (mv.clientX - sx) / scale}px`;
                        el.style.top = `${origTop + (mv.clientY - sy) / scale}px`;
                    };
                    const onUp = () => {
                        el.style.opacity = '1';
                        window.removeEventListener('mousemove', onMove);
                        window.removeEventListener('mouseup', onUp);
                    };
                    window.addEventListener('mousemove', onMove);
                    window.addEventListener('mouseup', onUp);
                });
            }

            // Editor interactions & selection styling
            if (mode === 'editor') {
                if (selectedIds.includes(node.id)) el.classList.add('is-selected');
                if (hoveredId === node.id && !selectedIds.includes(node.id)) el.classList.add('is-hovered');

                el.addEventListener('mousedown', (ev) => {
                    if (ev.button !== 0) return;
                    ev.stopPropagation();
                    if (onSelectNode) onSelectNode(node.id, ev);
                });
                el.addEventListener('dblclick', (ev) => {
                    ev.stopPropagation();
                    if (onDoubleClickNode) onDoubleClickNode(node.id, ev);
                });
                el.addEventListener('mouseenter', (ev) => {
                    ev.stopPropagation();
                    if (_hoveredEl && _hoveredEl !== el) _hoveredEl.classList.remove('is-hovered');
                    if (!selectedIds.includes(node.id)) el.classList.add('is-hovered');
                    _hoveredEl = el;
                    if (onHoverNode) onHoverNode(node.id);
                });
            }

            if (node.children && node.children.length) {
                for (const child of node.children) {
                    renderNode(child, childHost, nodeBox.w, nodeBox.h, childLG);
                }
            }

            nextCache.set(node.id, { el, host: childHost, key: renderKey });
            parentDom.appendChild(el);
        }

        for (const root of roots) {
            renderNode(root, container, viewportW, viewportH, null);
        }
        // Remove any stale nodes that are no longer visible
        for (const [oldId, entry] of prevCache.entries()) {
            if (!nextCache.has(oldId) && entry.el && entry.el.parentNode) {
                entry.el.parentNode.removeChild(entry.el);
            }
        }
        _containerNodeCache.set(container, nextCache);
        _prevVisible = curVisible;
    }

    // Toggle .is-selected on existing DOM without a full re-render (cheap selection
    // updates when the tree structure and tab visibility are unchanged).
    function updateSelection(container, selectedIds) {
        const set = new Set(selectedIds || []);
        container.querySelectorAll('[data-node-id]').forEach(el => {
            el.classList.toggle('is-selected', set.has(el.dataset.nodeId));
        });
    }

    // Update a single node's absolute-position calc() in place (drag/resize fast path).
    // Only valid for non-layout-group nodes — the caller already skips those.
    function updateNodeRect(container, nodeId, rect) {
        const el = container.querySelector(`[data-node-id="${nodeId}"]`);
        if (!el) return;
        const [axMin, ayMin] = parseVec2(rect.anchorMin, 0, 0);
        const [axMax, ayMax] = parseVec2(rect.anchorMax, 1, 1);
        const [oxMin, oyMin] = parseVec2(rect.offsetMin, 0, 0);
        const [oxMax, oyMax] = parseVec2(rect.offsetMax, 0, 0);
        el.style.left = `calc(${axMin * 100}% + ${oxMin}px)`;
        el.style.right = `calc(${(1 - axMax) * 100}% - ${oxMax}px)`;
        el.style.top = `calc(${(1 - ayMax) * 100}% - ${oyMax}px)`;
        el.style.bottom = `calc(${ayMin * 100}% + ${oyMin}px)`;
        if (Number(rect.rotation)) {
            const [px, py] = parseVec2(rect.pivot, 0.5, 0.5);
            el.style.transformOrigin = `${px * 100}% ${(1 - py) * 100}%`;
            el.style.transform = `rotate(${-Number(rect.rotation)}deg)`;
        }
    }

    function getRustItemIconUrl(item) {
        if (!item) return '';
        if (typeof document !== 'undefined' && document.querySelector('meta[name="session-token"]') && item.shortname) {
            return `/item-icon/${encodeURIComponent(item.shortname)}.png`;
        }
        return item.img || '';
    }

    if (typeof window !== 'undefined') window.getRustItemIconUrl = getRustItemIconUrl;

    return {
        renderTree,
        updateSelection,
        updateNodeRect,
        renderRichText,
        formatCountdown
    };
})();
