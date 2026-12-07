(() => {
    const M = window.CuiModel;
    const A = window.CuiAnalyzer;
    const CG = window.CuiCodegen;
    const CI = window.CuiImporter;
    const R = window.CuiRenderer;
    const ASSETS = window.RUST_ASSETS;

    // Per-session token injected by the C# host into the entry page's meta tag; required by every /api/* call.
    const SESSION_TOKEN = document.querySelector('meta[name="session-token"]')?.content || '';
    function apiFetch(url, options = {}) {
        const headers = new Headers(options.headers || {});
        if (SESSION_TOKEN) headers.set('X-Session-Token', SESSION_TOKEN);
        return fetch(url, { ...options, headers });
    }

    const state = {
        roots: M.createTemplate('shop'),
        selectedId: null,
        selectedIds: new Set(),
        hoveredId: null,
        mode: 'editor', // 'editor' | 'preview' | 'code'
        codeFormat: 'plugin', // 'plugin' | 'cuibuilder' | 'rawcs' | 'json'
        pluginName: 'CustomRustMenu',
        chatCommand: 'menu',
        useCuiBuilder: false,
        useImageLibrary: true,
        smartLoops: true,
        customImages: [],
        imageLibrarySource: null,
        itemCategory: 'all',
        itemLimit: 120,
        viewportW: 1280,          // design space — Rust CUI is always authored at 1280×720
        viewportH: 720,
        targetW: 1280,            // target screen resolution (drives the preview scale)
        targetH: 720,
        previewScale: 1,
        backdrop: 'rust-night',
        zoom: 0.65,
        panX: 60,
        panY: 40,
        snapEnabled: true,
        showAnchors: true,
        history: [],
        future: [],
        clipboard: null,
        components: [],   // reusable prefabs: [{ name, node }]
        dirty: false,
        closedInPreview: new Set(),
        previewActiveTabs: new Map(),
        countdownTimers: [],
        analysis: null,
        importReport: null
    };

    // DOM refs
    const el = {
        app: document.getElementById('app'),
        centerStage: document.querySelector('.center-stage'),
        modeTabs: document.querySelector('.mode-tabs'),
        modeGlider: document.querySelector('.mode-glider'),
        ccNodeName: document.getElementById('ccNodeName'),
        ccNodeKind: document.getElementById('ccNodeKind'),
        ccModeLabel: document.getElementById('ccModeLabel'),
        ccZoomLabel: document.getElementById('ccZoomLabel'),
        selResolution: document.getElementById('selResolution'),
        selBackdrop: document.getElementById('selBackdrop'),
        lblZoom: document.getElementById('lblZoom'),
        layersTree: document.getElementById('layersTree'),
        lblLayerCount: document.getElementById('lblLayerCount'),
        lblWarnBadge: document.getElementById('lblWarnBadge'),
        componentsList: document.getElementById('componentsList'),
        inpLayerSearch: document.getElementById('inpLayerSearch'),
        inpItemSearch: document.getElementById('inpItemSearch'),
        selItemCategory: document.getElementById('selItemCategory'),
        btnShowAllItems: document.getElementById('btnShowAllItems'),
        lblItemsCount: document.getElementById('lblItemsCount'),
        itemsGrid: document.getElementById('itemsGrid'),
        photosGrid: document.getElementById('photosGrid'),
        canvasViewport: document.getElementById('canvasViewport'),
        canvasWorld: document.getElementById('canvasWorld'),
        rustFrame: document.getElementById('rustFrame'),
        cuiStage: document.getElementById('cuiStage'),
        editorOverlay: document.getElementById('editorOverlay'),
        selectionBox: document.getElementById('selectionBox'),
        anchorGuideBox: document.getElementById('anchorGuideBox'),
        selLabel: document.getElementById('selLabel'),
        snapGuides: document.getElementById('snapGuides'),
        marqueeBox: document.getElementById('marqueeBox'),
        editorFloatingBar: document.getElementById('editorFloatingBar'),
        previewHudBar: document.getElementById('previewHudBar'),
        previewResInfo: document.getElementById('previewResInfo'),
        previewConsole: document.getElementById('previewConsole'),
        previewLogList: document.getElementById('previewLogList'),
        previewTooltip: document.getElementById('previewTooltip'),
        codeViewport: document.getElementById('codeViewport'),
        publicationsViewport: document.getElementById('publicationsViewport'),
        codePreviewOut: document.getElementById('codePreviewOut'),
        analyzerReport: document.getElementById('analyzerReport'),
        inspectorEmpty: document.getElementById('inspectorEmpty'),
        inspectorContent: document.getElementById('inspectorContent'),
        quickCodeOut: document.getElementById('quickCodeOut'),
        modalBackdrop: document.getElementById('modalBackdrop'),
        modalDialog: document.getElementById('modalDialog'),
        modalTitle: document.getElementById('modalTitle'),
        modalBody: document.getElementById('modalBody'),
        btnImportReport: document.getElementById('btnImportReport'),
        contextMenu: document.getElementById('contextMenu'),
        toastContainer: document.getElementById('toastContainer'),
        commandPalette: document.getElementById('commandPalette'),
        cpInput: document.getElementById('cpInput'),
        cpResults: document.getElementById('cpResults'),
        chkSnap: document.getElementById('chkSnap'),
        chkAnchors: document.getElementById('chkAnchors'),
        inpPluginName: document.getElementById('inpPluginName'),
        inpChatCmd: document.getElementById('inpChatCmd'),
        chkUseCuiBuilder: document.getElementById('chkUseCuiBuilder'),
        chkUseImageLibrary: document.getElementById('chkUseImageLibrary'),
        chkSmartLoops: document.getElementById('chkSmartLoops')
    };

    // ── Heartbeat to keep C# .exe host synced ──
    setInterval(() => {
        apiFetch('/api/heartbeat').catch(() => {});
    }, 1500);
    apiFetch('/api/heartbeat').catch(() => {});

    // ── Toast Helper ──
    function toast(msg, action) {
        const d = document.createElement('div');
        d.className = 'toast';
        const text = document.createElement('span');
        text.textContent = msg;
        d.appendChild(text);
        if (action && action.label && typeof action.onClick === 'function') {
            const actionBtn = document.createElement('button');
            actionBtn.type = 'button';
            actionBtn.className = 'toast-action';
            actionBtn.textContent = action.label;
            actionBtn.addEventListener('click', (ev) => {
                ev.stopPropagation();
                d.remove();
                action.onClick();
            });
            d.appendChild(actionBtn);
        }
        el.toastContainer.appendChild(d);
        setTimeout(() => d.remove(), action ? 6500 : 2600);
    }

    // ── History (Undo / Redo) ──
    function pushHistory(name = 'Изменение') {
        state.history.push({ name, snapshot: JSON.stringify(state.roots) });
        if (state.history.length > 60) state.history.shift();
        state.future = [];
        state.dirty = true;
    }

    function undo() {
        if (!state.history.length) return;
        const entry = state.history.pop();
        state.future.push({ name: entry.name, snapshot: JSON.stringify(state.roots) });
        state.roots = JSON.parse(entry.snapshot);
        state.selectedIds = new Set();
        if (state.selectedId && !M.findNode(state.roots, state.selectedId)) {
            state.selectedId = state.roots[0]?.id || null;
        }
        if (state.selectedId) state.selectedIds.add(state.selectedId);
        renderAll();
        toast(`Отменено: ${entry.name}`);
    }

    function redo() {
        if (!state.future.length) return;
        const entry = state.future.pop();
        state.history.push({ name: entry.name, snapshot: JSON.stringify(state.roots) });
        state.roots = JSON.parse(entry.snapshot);
        state.selectedIds = new Set();
        if (state.selectedId && !M.findNode(state.roots, state.selectedId)) {
            state.selectedId = state.roots[0]?.id || null;
        }
        if (state.selectedId) state.selectedIds.add(state.selectedId);
        renderAll();
        toast(`Повторено: ${entry.name}`);
    }

    // ── Init Selects ──
    ASSETS.resolutions.forEach((res, idx) => {
        const opt = document.createElement('option');
        opt.value = idx;
        opt.textContent = `${res.w} × ${res.h}`;
        el.selResolution.appendChild(opt);
    });
    // Default target = the 1280×720 design space (1:1 preview).
    const defResIdx = ASSETS.resolutions.findIndex(r => r.w === 1280 && r.h === 720);
    if (defResIdx >= 0) el.selResolution.value = String(defResIdx);

    // ── Clear Preview Timers ──
    function clearTimers() {
        while (state.countdownTimers.length) {
            clearInterval(state.countdownTimers.pop());
        }
    }

    // ── Fit Frame to Viewport ──
    function updateModeGlider() {
        if (!el.modeTabs || !el.modeGlider) return;
        const active = el.modeTabs.querySelector('.mode-tab.active');
        if (!active) return;
        el.modeGlider.style.width = `${active.offsetWidth}px`;
        el.modeGlider.style.transform = `translateX(${active.offsetLeft}px)`;
    }

    function updateCanvasChrome() {
        const selected = state.selectedId ? M.findNode(state.roots, state.selectedId) : null;
        const current = selected || state.roots[0] || null;
        if (el.ccNodeName) el.ccNodeName.textContent = current?.name || 'Workspace';
        if (el.ccNodeKind) el.ccNodeKind.textContent = String(current?.kind || 'canvas').toUpperCase();
        if (el.ccModeLabel) {
            el.ccModeLabel.textContent = state.mode === 'preview' ? 'Preview' : state.mode === 'code' ? 'Code' : 'Editor';
        }
        if (el.ccZoomLabel) el.ccZoomLabel.textContent = `${Math.round(state.zoom * 100)}%`;
    }

    // Total canvas scale = user zoom × target-resolution preview scale.
    function canvasScale() { return state.zoom * state.previewScale; }

    function fitToScreen() {
        const rect = el.canvasViewport.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        const pad = 70;
        const s = state.previewScale;
        const z = Math.min((rect.width - pad) / (state.viewportW * s), (rect.height - pad) / (state.viewportH * s), 1.2);
        state.zoom = Math.max(0.15, Math.round(z * 100) / 100);
        state.panX = Math.round((rect.width - state.viewportW * canvasScale()) / 2);
        state.panY = Math.round((rect.height - state.viewportH * canvasScale()) / 2);
        applyCanvasTransform();
    }

    function applyCanvasTransform() {
        el.rustFrame.style.width = `${state.viewportW}px`;
        el.rustFrame.style.height = `${state.viewportH}px`;
        el.canvasWorld.style.transform = `translate(${state.panX}px, ${state.panY}px) scale(${canvasScale()})`;
        el.lblZoom.textContent = `${Math.round(state.zoom * 100)}%`;
        el.previewResInfo.textContent = `${state.targetW} × ${state.targetH} (${state.previewScale.toFixed(2)}×)`;
        updateCanvasChrome();
    }

    // ── Master Render ──
    function renderAll(skipInspector = false) {
        clearTimers();
        state.analysis = A.analyzeTree(state.roots, state.viewportW, state.viewportH);

        applyCanvasTransform();
        renderLayersTree();
        renderCanvasStage();
        if (!skipInspector) renderInspector();
        renderQuickCode();
        if (state.mode === 'code') renderCodeViewport();
        updateCanvasChrome();
    }

    function renderCanvasStage() {
        clearTimers();
        el.rustFrame.className = `rust-frame backdrop-${state.backdrop}`;
        R.renderTree({
            container: el.cuiStage,
            roots: state.roots,
            viewportW: state.viewportW,
            viewportH: state.viewportH,
            mode: state.mode === 'preview' ? 'preview' : 'editor',
            selectedIds: state.selectedIds.size ? [...state.selectedIds] : (state.selectedId ? [state.selectedId] : []),
            hoveredId: state.hoveredId,
            closedNames: state.closedInPreview,
            previewActiveTabs: state.previewActiveTabs,
            customImages: state.customImages,
            countdownTimers: state.countdownTimers,
            onSelectNode: (id, ev) => {
                selectNode(id, ev?.shiftKey === true);
                startNodeDrag(id, ev);
            },
            onDoubleClickNode: (id) => {
                startInlineTextEdit(id);
            },
            onHoverNode: (id) => {
                if (state.hoveredId !== id) {
                    state.hoveredId = id;
                }
            },
            onPreviewCommand: (cmd, node) => {
                appendPreviewLog(`> [${node.name}] ${cmd}`);
                toast(`Команда: ${cmd}`);
            },
            onPreviewClose: (targetName) => {
                state.closedInPreview.add(targetName);
                appendPreviewLog(`× Закрыта панель: ${targetName}`);
                renderCanvasStage();
            },
            onPreviewSwitchTab: (grp, targetName, btnNode) => {
                state.previewActiveTabs.set(grp, targetName);
                appendPreviewLog(`⇄ Вкладка "${btnNode.text?.text || btnNode.name}" → ${targetName}`);
                renderCanvasStage();
            }
        });

        updateSelectionGizmo();
    }

    function appendPreviewLog(msg) {
        const line = document.createElement('div');
        const t = new Date().toLocaleTimeString();
        line.textContent = `[${t}] ${msg}`;
        el.previewLogList.prepend(line);
    }

    // ── Compute absolute canvas box of any node (including inside LayoutGroups!) ──
    function getNodeCanvasBox(nodeId) {
        const dom = el.cuiStage.querySelector(`[data-node-id="${nodeId}"]`);
        if (!dom) return null;
        const frameRect = el.rustFrame.getBoundingClientRect();
        const domRect = dom.getBoundingClientRect();
        return {
            x: (domRect.left - frameRect.left) / canvasScale(),
            y: (domRect.top - frameRect.top) / canvasScale(),
            w: domRect.width / canvasScale(),
            h: domRect.height / canvasScale()
        };
    }

    function getParentCanvasBox(nodeId) {
        const parent = M.findParent(state.roots, nodeId);
        if (!parent) return { x: 0, y: 0, w: state.viewportW, h: state.viewportH, node: null };
        if (parent.scrollView?.enabled) {
            const parentDom = el.cuiStage.querySelector(`[data-node-id="${parent.id}"] > .cui-scroll-content`);
            if (parentDom) {
                const frameRect = el.rustFrame.getBoundingClientRect();
                const domRect = parentDom.getBoundingClientRect();
                return {
                    x: (domRect.left - frameRect.left) / canvasScale(),
                    y: (domRect.top - frameRect.top) / canvasScale(),
                    w: domRect.width / canvasScale(),
                    h: domRect.height / canvasScale(),
                    node: parent
                };
            }
        }
        const box = getNodeCanvasBox(parent.id);
        return box ? { ...box, node: parent } : { x: 0, y: 0, w: state.viewportW, h: state.viewportH, node: parent };
    }

    function updateSelectionGizmo() {
        if (state.mode !== 'editor' || !state.selectedId) {
            el.selectionBox.classList.add('hidden');
            el.anchorGuideBox.classList.add('hidden');
            return;
        }
        const node = M.findNode(state.roots, state.selectedId);
        const box = getNodeCanvasBox(state.selectedId);
        if (!node || !box || node.visible === false) {
            el.selectionBox.classList.add('hidden');
            el.anchorGuideBox.classList.add('hidden');
            return;
        }

        el.selectionBox.classList.remove('hidden');
        el.selectionBox.style.left = `${box.x}px`;
        el.selectionBox.style.top = `${box.y}px`;
        el.selectionBox.style.width = `${box.w}px`;
        el.selectionBox.style.height = `${box.h}px`;

        const info = state.analysis?.byNodeId?.get(node.id);
        el.selLabel.textContent = `${node.name} · ${info?.badge || node.kind} (${Math.round(box.w)}×${Math.round(box.h)})`;

        // Anchor guide box inside parent
        if (state.showAnchors) {
            const pBox = getParentCanvasBox(node.id);
            const [axMin, ayMin] = M.parseVec2(node.rect.anchorMin, 0, 0);
            const [axMax, ayMax] = M.parseVec2(node.rect.anchorMax, 1, 1);
            const aLeft = pBox.x + axMin * pBox.w;
            const aRight = pBox.x + axMax * pBox.w;
            const aTop = pBox.y + (1 - ayMax) * pBox.h;
            const aBottom = pBox.y + (1 - ayMin) * pBox.h;

            el.anchorGuideBox.classList.remove('hidden');
            el.anchorGuideBox.style.left = `${aLeft}px`;
            el.anchorGuideBox.style.top = `${aTop}px`;
            el.anchorGuideBox.style.width = `${Math.max(2, aRight - aLeft)}px`;
            el.anchorGuideBox.style.height = `${Math.max(2, aBottom - aTop)}px`;
        } else {
            el.anchorGuideBox.classList.add('hidden');
        }
    }

    function selectionAffectsTabs() {
        for (const id of state.selectedIds) {
            const node = M.findNode(state.roots, id);
            if (node?.button?.enabled && node.button.switchTarget) return true;
        }
        return false;
    }

    function selectNode(id, additive = false) {
        if (additive) {
            if (state.selectedIds.has(id)) state.selectedIds.delete(id);
            else state.selectedIds.add(id);
            if (!state.selectedIds.size) state.selectedIds.add(id);
        } else {
            state.selectedIds = new Set([id]);
        }
        state.selectedId = id;
        renderLayersTree();
        if (selectionAffectsTabs()) {
            renderCanvasStage();
        } else {
            R.updateSelection(el.cuiStage, [...state.selectedIds]);
            updateSelectionGizmo();
        }
        renderInspector();
        renderQuickCode();
    }

    function setSelection(id) {
        state.selectedId = id;
        state.selectedIds = id ? new Set([id]) : new Set();
    }

    // Scroll the layers tree so the given node row is visible (used by warning clicks).
    function revealNodeInTree(id) {
        for (const row of el.layersTree.querySelectorAll('.layer-item')) {
            if (row.dataset.nodeId === id) {
                row.scrollIntoView({ block: 'center', behavior: 'smooth' });
                return;
            }
        }
    }

    // ── Dragging & Resizing on Canvas ──
    let dragSession = null;

    function startNodeDrag(id, ev) {
        const node = M.findNode(state.roots, id);
        if (!node || node.locked) return;
        const parent = M.findParent(state.roots, id);
        if (parent?.layoutGroup?.enabled && !(node.modifiers?.layoutElement?.enabled && node.modifiers.layoutElement.ignoreLayout)) {
            return; // Controlled by Unity LayoutGroup
        }
        const pBox = getParentCanvasBox(id);
        const relBox = M.rectToPixels(node.rect, pBox.w, pBox.h);

        // Capture the rest of the multi-selection for group move.
        const group = [];
        for (const n of selectedNodes()) {
            if (n.id === node.id || n.locked) continue;
            const p = M.findParent(state.roots, n.id);
            if (p?.layoutGroup?.enabled && !(n.modifiers?.layoutElement?.enabled && n.modifiers.layoutElement.ignoreLayout)) continue;
            const pb = getParentCanvasBox(n.id);
            group.push({ node: n, pBox: pb, origBox: M.rectToPixels(n.rect, pb.w, pb.h) });
        }

        dragSession = {
            type: 'move',
            node,
            pBox,
            group,
            startMouseX: ev.clientX,
            startMouseY: ev.clientY,
            origBox: { ...relBox },
            moved: false
        };
    }

    // Handle resize / rotate mousedown
    el.selectionBox.addEventListener('mousedown', (ev) => {
        const handle = ev.target.dataset?.handle;
        if (!handle || !state.selectedId) return;
        ev.stopPropagation();
        const node = M.findNode(state.roots, state.selectedId);
        if (!node || node.locked) return;
        const pBox = getParentCanvasBox(node.id);
        const relBox = M.rectToPixels(node.rect, pBox.w, pBox.h);
        const canvasBox = getNodeCanvasBox(node.id);

        dragSession = {
            type: handle === 'rot' ? 'rotate' : 'resize',
            handle,
            node,
            pBox,
            canvasBox,
            startMouseX: ev.clientX,
            startMouseY: ev.clientY,
            origBox: { ...relBox },
            origRot: Number(node.rect.rotation) || 0,
            moved: false
        };
    });

    // Panning state
    let panSession = null;
    let spacePressed = false;
    let boxSelectSession = null;

    el.canvasViewport.addEventListener('mousedown', (ev) => {
        if (state.mode !== 'editor') return;
        if (ev.button === 1 || (ev.button === 0 && spacePressed)) {
            ev.preventDefault();
            panSession = { startX: ev.clientX, startY: ev.clientY, origPanX: state.panX, origPanY: state.panY };
            return;
        }
        if (ev.button === 0 && (ev.target === el.canvasViewport || ev.target === el.rustFrame || ev.target === el.cuiStage)) {
            const frameRect = el.rustFrame.getBoundingClientRect();
            const sx = (ev.clientX - frameRect.left) / canvasScale();
            const sy = (ev.clientY - frameRect.top) / canvasScale();
            boxSelectSession = { startX: sx, startY: sy, curX: sx, curY: sy, moved: false };
        }
    });

    function computeSnap(newBox, node, pBox) {
        el.snapGuides.innerHTML = '';
        if (!state.snapEnabled) return newBox;
        const thresh = 6;
        let { x, y, w, h } = newBox;

        const targetsX = [0, pBox.w / 2, pBox.w];
        const targetsY = [0, pBox.h / 2, pBox.h];

        const parent = M.findParent(state.roots, node.id);
        const siblings = parent ? parent.children : state.roots;
        for (const sib of siblings) {
            if (sib.id === node.id || sib.visible === false) continue;
            const sb = M.rectToPixels(sib.rect, pBox.w, pBox.h);
            targetsX.push(sb.x, sb.x + sb.w / 2, sb.x + sb.w);
            targetsY.push(sb.y, sb.y + sb.h / 2, sb.y + sb.h);
        }

        let snappedX = null;
        for (const tx of targetsX) {
            if (Math.abs(x - tx) < thresh) { x = tx; snappedX = tx; break; }
            if (Math.abs((x + w / 2) - tx) < thresh) { x = tx - w / 2; snappedX = tx; break; }
            if (Math.abs((x + w) - tx) < thresh) { x = tx - w; snappedX = tx; break; }
        }
        let snappedY = null;
        for (const ty of targetsY) {
            if (Math.abs(y - ty) < thresh) { y = ty; snappedY = ty; break; }
            if (Math.abs((y + h / 2) - ty) < thresh) { y = ty - h / 2; snappedY = ty; break; }
            if (Math.abs((y + h) - ty) < thresh) { y = ty - h; snappedY = ty; break; }
        }

        if (snappedX !== null) {
            const line = document.createElement('div');
            line.className = 'snap-line-v';
            line.style.left = `${pBox.x + snappedX}px`;
            el.snapGuides.appendChild(line);
        }
        if (snappedY !== null) {
            const line = document.createElement('div');
            line.className = 'snap-line-h';
            line.style.top = `${pBox.y + snappedY}px`;
            el.snapGuides.appendChild(line);
        }

        return { x, y, w, h };
    }

    window.addEventListener('mousemove', (ev) => {
        if (panSession) {
            state.panX = panSession.origPanX + (ev.clientX - panSession.startX);
            state.panY = panSession.origPanY + (ev.clientY - panSession.startY);
            applyCanvasTransform();
            return;
        }

        // Preview Tooltip cursor follower
        if (state.mode === 'preview') {
            const tipTarget = ev.target.closest?.('[data-tooltip]');
            if (tipTarget) {
                el.previewTooltip.textContent = tipTarget.dataset.tooltip;
                el.previewTooltip.classList.remove('hidden');
                el.previewTooltip.style.left = `${ev.clientX + 14}px`;
                el.previewTooltip.style.top = `${ev.clientY + 14}px`;
            } else {
                el.previewTooltip.classList.add('hidden');
            }
        }

        // Box-select marquee
        if (boxSelectSession) {
            const frameRect = el.rustFrame.getBoundingClientRect();
            boxSelectSession.curX = (ev.clientX - frameRect.left) / canvasScale();
            boxSelectSession.curY = (ev.clientY - frameRect.top) / canvasScale();
            const bdx = boxSelectSession.curX - boxSelectSession.startX;
            const bdy = boxSelectSession.curY - boxSelectSession.startY;
            if (!boxSelectSession.moved && (Math.abs(bdx) > 3 || Math.abs(bdy) > 3)) boxSelectSession.moved = true;
            if (boxSelectSession.moved) {
                const x = Math.min(boxSelectSession.startX, boxSelectSession.curX);
                const y = Math.min(boxSelectSession.startY, boxSelectSession.curY);
                el.marqueeBox.classList.remove('hidden');
                el.marqueeBox.style.left = `${x}px`;
                el.marqueeBox.style.top = `${y}px`;
                el.marqueeBox.style.width = `${Math.abs(bdx)}px`;
                el.marqueeBox.style.height = `${Math.abs(bdy)}px`;
            }
            return;
        }

        if (!dragSession) return;
        const dx = (ev.clientX - dragSession.startMouseX) / canvasScale();
        const dy = (ev.clientY - dragSession.startMouseY) / canvasScale();
        if (!dragSession.moved && (Math.abs(dx) > 1.5 || Math.abs(dy) > 1.5)) {
            pushHistory();
            dragSession.moved = true;
        }
        if (!dragSession.moved) return;

        const { node, pBox, origBox } = dragSession;

        if (dragSession.type === 'move') {
            let newBox = { x: origBox.x + dx, y: origBox.y + dy, w: origBox.w, h: origBox.h };
            newBox = computeSnap(newBox, node, pBox);
            // Keep the element fully inside its parent while dragging.
            newBox.x = Math.max(0, Math.min(Math.max(0, pBox.w - newBox.w), newBox.x));
            newBox.y = Math.max(0, Math.min(Math.max(0, pBox.h - newBox.h), newBox.y));
            const offs = M.pixelsToOffsets(newBox, node.rect.anchorMin, node.rect.anchorMax, pBox.w, pBox.h);
            node.rect.offsetMin = offs.offsetMin;
            node.rect.offsetMax = offs.offsetMax;

            // Move the rest of the multi-selection by the same pixel delta.
            const snapDx = newBox.x - origBox.x;
            const snapDy = newBox.y - origBox.y;
            for (const g of dragSession.group || []) {
                const gBox = { x: g.origBox.x + snapDx, y: g.origBox.y + snapDy, w: g.origBox.w, h: g.origBox.h };
                const gOffs = M.pixelsToOffsets(gBox, g.node.rect.anchorMin, g.node.rect.anchorMax, g.pBox.w, g.pBox.h);
                g.node.rect.offsetMin = gOffs.offsetMin;
                g.node.rect.offsetMax = gOffs.offsetMax;
            }
        } else if (dragSession.type === 'resize') {
            const h = dragSession.handle;
            let { x, y, w, h: bh } = origBox;
            if (h.includes('e')) w = Math.max(8, origBox.w + dx);
            if (h.includes('s')) bh = Math.max(8, origBox.h + dy);
            if (h.includes('w')) {
                const nw = Math.max(8, origBox.w - dx);
                x = origBox.x + (origBox.w - nw);
                w = nw;
            }
            if (h.includes('n')) {
                const nh = Math.max(8, origBox.h - dy);
                y = origBox.y + (origBox.h - nh);
                bh = nh;
            }
            const offs = M.pixelsToOffsets({ x, y, w, h: bh }, node.rect.anchorMin, node.rect.anchorMax, pBox.w, pBox.h);
            node.rect.offsetMin = offs.offsetMin;
            node.rect.offsetMax = offs.offsetMax;
        } else if (dragSession.type === 'rotate') {
            const frameRect = el.rustFrame.getBoundingClientRect();
            const cx = frameRect.left + (dragSession.canvasBox.x + dragSession.canvasBox.w / 2) * canvasScale();
            const cy = frameRect.top + (dragSession.canvasBox.y + dragSession.canvasBox.h / 2) * canvasScale();
            const angle = Math.atan2(ev.clientY - cy, ev.clientX - cx) * (180 / Math.PI) + 90;
            node.rect.rotation = Math.round(-angle);
        }

        // Fast path: update only the moved nodes' calc() instead of rebuilding the tree.
        if (dragSession.type === 'move') {
            R.updateNodeRect(el.cuiStage, node.id, node.rect);
            for (const g of dragSession.group || []) R.updateNodeRect(el.cuiStage, g.node.id, g.node.rect);
            updateSelectionGizmo();
        } else {
            renderCanvasStage();
        }
        renderInspector();
    });

    window.addEventListener('mouseup', () => {
        if (panSession) panSession = null;
        if (dragSession) {
            if (dragSession.moved) {
                renderQuickCode();
            }
            el.snapGuides.innerHTML = '';
            dragSession = null;
        }
        if (boxSelectSession) {
            el.marqueeBox.classList.add('hidden');
            if (boxSelectSession.moved) {
                const x1 = Math.min(boxSelectSession.startX, boxSelectSession.curX);
                const y1 = Math.min(boxSelectSession.startY, boxSelectSession.curY);
                const x2 = Math.max(boxSelectSession.startX, boxSelectSession.curX);
                const y2 = Math.max(boxSelectSession.startY, boxSelectSession.curY);
                const ids = [];
                for (const { node } of M.flattenNodes(state.roots)) {
                    if (node.visible === false || node.locked) continue;
                    const box = getNodeCanvasBox(node.id);
                    if (!box) continue;
                    if (box.x < x2 && box.x + box.w > x1 && box.y < y2 && box.y + box.h > y1) ids.push(node.id);
                }
                if (ids.length) {
                    state.selectedIds = new Set(ids);
                    state.selectedId = ids[ids.length - 1] || null;
                } else {
                    state.selectedIds.clear();
                    state.selectedId = null;
                }
                renderLayersTree();
                renderCanvasStage();
                renderInspector();
            } else {
                state.selectedId = null;
                state.selectedIds.clear();
                renderLayersTree();
                renderCanvasStage();
                renderInspector();
            }
            boxSelectSession = null;
        }
    });

    // Zoom with Ctrl+Wheel
    el.canvasViewport.addEventListener('wheel', (ev) => {
        if (state.mode !== 'editor' && !ev.ctrlKey) return;
        if (state.mode === 'preview' && !ev.ctrlKey) return;
        ev.preventDefault();
        const factor = ev.deltaY < 0 ? 1.1 : 0.91;
        const newZoom = Math.max(0.15, Math.min(3.5, state.zoom * factor));
        const rect = el.canvasViewport.getBoundingClientRect();
        const mx = ev.clientX - rect.left;
        const my = ev.clientY - rect.top;
        state.panX = mx - (mx - state.panX) * (newZoom / state.zoom);
        state.panY = my - (my - state.panY) * (newZoom / state.zoom);
        state.zoom = newZoom;
        applyCanvasTransform();
    }, { passive: false });

    // Inline text edit on double click
    function startInlineTextEdit(id) {
        const node = M.findNode(state.roots, id);
        if (!node || !node.text?.enabled) return;
        const nextText = prompt(`Текст для "${node.name}":`, node.text.text || '');
        if (nextText !== null) {
            pushHistory();
            node.text.text = nextText;
            renderAll();
        }
    }

    // ── Layers Tree ──
    let draggedLayerId = null;
    let lastNudge = { id: null, time: 0 };

    function renderLayersTree() {
        const query = (el.inpLayerSearch.value || '').trim().toLowerCase();
        const flat = M.flattenNodes(state.roots);
        el.lblLayerCount.textContent = `${flat.length} слоёв`;

        const warns = state.analysis?.warnings?.length || 0;
        if (warns > 0) {
            el.lblWarnBadge.textContent = `${warns} подсказок`;
            el.lblWarnBadge.classList.remove('hidden');
        } else {
            el.lblWarnBadge.classList.add('hidden');
        }

        // Incremental reconciliation: reuse rows keyed by node id instead of a full
        // innerHTML teardown, so big trees re-render without re-creating every node.
        const existing = new Map();
        for (const row of el.layersTree.querySelectorAll('.layer-item')) {
            if (row.dataset.nodeId) existing.set(row.dataset.nodeId, row);
        }

        const seen = new Set();
        const ordered = [];
        for (const { node, depth } of flat) {
            if (query && !node.name.toLowerCase().includes(query) && !node.kind.toLowerCase().includes(query)) {
                continue;
            }
            const info = state.analysis?.byNodeId?.get(node.id);
            let row = existing.get(node.id);
            if (!row) {
                row = document.createElement('div');
                row.draggable = true;
                row.dataset.nodeId = node.id;
            }
            seen.add(node.id);

            row.className = 'layer-item' + ((state.selectedIds.has(node.id) || state.selectedId === node.id) ? ' selected' : '') + (node.visible === false ? ' is-hidden-node' : '');
            row.style.paddingLeft = `${8 + depth * 14}px`;
            row.innerHTML = `
                <span class="layer-badge ${info?.badgeClass || 'badge-panel'}">${info?.badge || node.kind}</span>
                <span class="layer-name" title="${node.name}">${node.name}</span>
                <button class="layer-act" data-act="vis" title="Показать / скрыть">${window.CuiIcons.svg(node.visible === false ? 'eyeOff' : 'eye')}</button>
                <button class="layer-act" data-act="lock" title="Блокировка">${window.CuiIcons.svg(node.locked ? 'lock' : 'unlock')}</button>
            `;
            ordered.push(row);
        }

        // Drop rows for nodes that are no longer visible.
        for (const row of el.layersTree.querySelectorAll('.layer-item')) {
            if (!seen.has(row.dataset.nodeId)) row.remove();
        }
        // Restore document order after reorders / reparenting.
        for (const row of ordered) el.layersTree.appendChild(row);
    }

    // Single delegated handler for the whole tree — no per-row listeners to re-attach.
    function bindLayersTreeEvents() {
        const rowOf = (ev) => ev.target.closest?.('.layer-item') || null;

        el.layersTree.addEventListener('click', (ev) => {
            const row = rowOf(ev);
            if (!row) return;
            const id = row.dataset.nodeId;
            const node = id ? M.findNode(state.roots, id) : null;
            const actBtn = ev.target.closest?.('[data-act]');
            const act = actBtn?.dataset?.act;
            if (act === 'vis' && node) {
                pushHistory();
                node.visible = node.visible === false ? true : false;
                renderAll();
                return;
            }
            if (act === 'lock' && node) {
                node.locked = !node.locked;
                renderLayersTree();
                return;
            }
            if (node) selectNode(node.id);
        });

        el.layersTree.addEventListener('contextmenu', (ev) => {
            const row = rowOf(ev);
            if (!row) return;
            const id = row.dataset.nodeId;
            const node = id ? M.findNode(state.roots, id) : null;
            if (!node) return;
            ev.preventDefault();
            selectNode(node.id);
            openContextMenu(ev.clientX, ev.clientY, node.id);
        });

        el.layersTree.addEventListener('dragstart', (ev) => {
            const row = rowOf(ev);
            if (!row) return;
            draggedLayerId = row.dataset.nodeId || null;
            ev.dataTransfer.effectAllowed = 'move';
            try { ev.dataTransfer.setData('text/plain', draggedLayerId || ''); } catch {}
        });

        el.layersTree.addEventListener('dragend', () => {
            draggedLayerId = null;
            el.layersTree.querySelectorAll('.drag-over, .drag-over-before, .drag-over-after')
                .forEach(r => r.classList.remove('drag-over', 'drag-over-before', 'drag-over-after'));
        });

        el.layersTree.addEventListener('dragover', (ev) => {
            const row = rowOf(ev);
            if (!row) return;
            const id = row.dataset.nodeId;
            if (!draggedLayerId || draggedLayerId === id) return;
            ev.preventDefault();
            ev.dataTransfer.dropEffect = 'move';
            const rect = row.getBoundingClientRect();
            const ratio = (ev.clientY - rect.top) / rect.height;
            row._dropPos = ratio < 0.33 ? 'before' : ratio > 0.66 ? 'after' : 'into';
            row.classList.remove('drag-over-before', 'drag-over-after', 'drag-over');
            if (row._dropPos === 'into') row.classList.add('drag-over');
            else row.classList.add(row._dropPos === 'before' ? 'drag-over-before' : 'drag-over-after');
        });

        el.layersTree.addEventListener('dragleave', (ev) => {
            const row = rowOf(ev);
            if (row) row.classList.remove('drag-over', 'drag-over-before', 'drag-over-after');
        });

        el.layersTree.addEventListener('drop', (ev) => {
            const row = rowOf(ev);
            if (!row) return;
            ev.preventDefault();
            const id = row.dataset.nodeId;
            row.classList.remove('drag-over', 'drag-over-before', 'drag-over-after');
            if (!draggedLayerId || draggedLayerId === id) return;
            const dragged = M.findNode(state.roots, draggedLayerId);
            const node = id ? M.findNode(state.roots, id) : null;
            if (!dragged || !node) { draggedLayerId = null; return; }
            const pos = row._dropPos || 'into';
            const draggedParent = M.findParent(state.roots, draggedLayerId);
            const targetParent = M.findParent(state.roots, id);

            pushHistory();
            M.removeNode(state.roots, draggedLayerId);

            if (pos === 'into') {
                if (M.findNode(dragged.children || [], id)) { // cycle guard
                    // undo the removal by re-adding to its old parent
                    (draggedParent ? draggedParent.children : state.roots).push(dragged);
                } else {
                    node.children.push(dragged);
                    toast(`Слой "${dragged.name}" → внутри "${node.name}"`);
                }
            } else {
                const targetList = targetParent ? targetParent.children : state.roots;
                let idx = targetList.indexOf(node);
                if (idx === -1) idx = targetList.length;
                if (pos === 'after') idx += 1;
                targetList.splice(idx, 0, dragged);
                toast(pos === 'before' ? `Слой "${dragged.name}" выше "${node.name}"` : `Слой "${dragged.name}" ниже "${node.name}"`);
            }

            draggedLayerId = null;
            renderAll();
        });
    }

    // ── Add Element Helper ──
    function addElement(kind, extraOverrides = {}) {
        pushHistory('Добавление элемента');
        const existingCount = M.flattenNodes(state.roots).length + 1;
        const baseName = (getSettings().autoNamePrefix || '') + M.createNode(kind).name + '_' + existingCount;
        const newNode = M.createNode(kind, { name: baseName, ...extraOverrides });

        const selected = state.selectedId ? M.findNode(state.roots, state.selectedId) : null;
        if (selected && ['panel', 'scrollview', 'hlayout', 'vlayout', 'gridlayout'].includes(selected.kind)) {
            selected.children.push(newNode);
        } else if (state.roots.length > 0 && kind !== 'panel') {
            state.roots[0].children.push(newNode);
        } else {
            state.roots.push(newNode);
        }

        setSelection(newNode.id);
        renderAll();
        toast(`Добавлен элемент: ${newNode.name}`);
        return newNode;
    }

    // Drop a palette element at a specific canvas point (drag-and-drop from "Элементы").
    function dropElementAt(kind, clientX, clientY) {
        const selected = state.selectedId ? M.findNode(state.roots, state.selectedId) : null;
        const isLayout = selected && ['hlayout', 'vlayout', 'gridlayout', 'scrollview'].includes(selected.kind);
        // Layout groups and scrollviews position their own children — fall back to default add.
        if (isLayout) { addElement(kind); return; }

        const isContainer = selected && ['panel', 'scrollview', 'hlayout', 'vlayout', 'gridlayout'].includes(selected.kind);
        const parentNode = isContainer
            ? selected
            : (state.roots.length > 0 && kind !== 'panel' ? state.roots[0] : null);

        const parentBox = parentNode
            ? (getNodeCanvasBox(parentNode.id) || { x: 0, y: 0, w: state.viewportW, h: state.viewportH })
            : { x: 0, y: 0, w: state.viewportW, h: state.viewportH };

        const frameRect = el.rustFrame.getBoundingClientRect();
        const localX = (clientX - frameRect.left) / canvasScale() - parentBox.x;
        const localY = (clientY - frameRect.top) / canvasScale() - parentBox.y;

        pushHistory();
        const existingCount = M.flattenNodes(state.roots).length + 1;
        const baseName = (getSettings().autoNamePrefix || '') + M.createNode(kind).name + '_' + existingCount;
        const newNode = M.createNode(kind, { name: baseName });

        const [oMinX, oMinY] = M.parseVec2(newNode.rect.offsetMin, 0, 0);
        const [oMaxX, oMaxY] = M.parseVec2(newNode.rect.offsetMax, 0, 0);
        const w = oMaxX - oMinX;
        const h = oMaxY - oMinY;

        const offs = M.pixelsToOffsets(
            { x: localX - w / 2, y: localY - h / 2, w, h },
            '0.5 0.5', '0.5 0.5', parentBox.w, parentBox.h);
        newNode.rect.anchorMin = '0.5 0.5';
        newNode.rect.anchorMax = '0.5 0.5';
        newNode.rect.offsetMin = offs.offsetMin;
        newNode.rect.offsetMax = offs.offsetMax;

        if (parentNode) parentNode.children.push(newNode);
        else state.roots.push(newNode);

        setSelection(newNode.id);
        renderAll();
        toast(`Добавлен элемент: ${newNode.name}`);
    }

    // ── Items Browser (ALL 1,064 Rust items with categories + incremental scroll) ──
    function getFilteredItems() {
        const items = window.RUST_ITEMS || [];
        const q = (el.inpItemSearch.value || '').trim().toLowerCase();
        const cat = state.itemCategory || 'all';
        return items.filter(i => {
            if (cat !== 'all' && i.cat !== cat) return false;
            if (!q) return true;
            return i.name.toLowerCase().includes(q)
                || i.shortname.toLowerCase().includes(q)
                || String(i.id).includes(q);
        });
    }

    let _itemsClickBound = false;
    let _itemsObserver = null;

    function createItemTile(item) {
        const tile = document.createElement('button');
        tile.className = 'item-tile';
        tile.dataset.itemId = String(item.id);
        tile.dataset.itemShortname = item.shortname || '';
        tile.dataset.itemName = item.name || '';
        tile.title = `${item.name}\n${item.shortname} (${item.id})`;
        tile.innerHTML = `<img src="${window.getRustItemIconUrl ? window.getRustItemIconUrl(item) : item.img}" loading="lazy" alt="${item.shortname}" /><span>${item.name}</span>`;
        return tile;
    }

    function renderItemsBrowser(resetLimit = false) {
        if (resetLimit) state.itemLimit = 80;
        const filtered = getFilteredItems();
        const slice = filtered.slice(0, state.itemLimit);
        el.itemsGrid.innerHTML = '';
        if (el.lblItemsCount) {
            el.lblItemsCount.textContent = `Показано ${slice.length} из ${filtered.length} (всего в базе: ${(window.RUST_ITEMS || []).length})`;
        }

        if (!_itemsClickBound) {
            _itemsClickBound = true;
            el.itemsGrid.addEventListener('click', (ev) => {
                const tile = ev.target.closest('.item-tile');
                if (!tile) return;
                const itemId = Number(tile.dataset.itemId);
                const shortname = tile.dataset.itemShortname || '';
                const name = tile.dataset.itemName || shortname;
                const sel = state.selectedId ? M.findNode(state.roots, state.selectedId) : null;
                if (sel && sel.itemIcon?.enabled) {
                    pushHistory();
                    sel.itemIcon.itemId = itemId;
                    sel.itemIcon.shortname = shortname;
                    renderAll();
                    toast(`Предмет обновлён: ${name}`);
                } else {
                    addElement('itemicon', {
                        name: `Icon_${shortname.replace(/\./g, '_')}`,
                        itemIcon: { enabled: true, itemId, shortname, skinId: 0, color: '1 1 1 1', ppuMultiplier: 1, fadeIn: 0 }
                    });
                }
            });
        }

        const frag = document.createDocumentFragment();
        for (const item of slice) {
            frag.appendChild(createItemTile(item));
        }
        el.itemsGrid.appendChild(frag);

        if (_itemsObserver) { _itemsObserver.disconnect(); _itemsObserver = null; }

        if (slice.length < filtered.length) {
            const sentinel = document.createElement('button');
            sentinel.className = 'tb-btn';
            sentinel.style.gridColumn = '1 / -1';
            sentinel.style.justifyContent = 'center';
            sentinel.textContent = `Показать ещё (${filtered.length - slice.length} осталось)`;
            const loadMore = () => {
                const prevLen = state.itemLimit;
                state.itemLimit += 80;
                const nextBatch = filtered.slice(prevLen, state.itemLimit);
                const batchFrag = document.createDocumentFragment();
                for (const item of nextBatch) batchFrag.appendChild(createItemTile(item));
                sentinel.before(batchFrag);
                const shown = Math.min(state.itemLimit, filtered.length);
                if (el.lblItemsCount) {
                    el.lblItemsCount.textContent = `Показано ${shown} из ${filtered.length} (всего в базе: ${(window.RUST_ITEMS || []).length})`;
                }
                if (shown >= filtered.length) {
                    if (_itemsObserver) { _itemsObserver.disconnect(); _itemsObserver = null; }
                    sentinel.remove();
                } else {
                    sentinel.textContent = `Показать ещё (${filtered.length - shown} осталось)`;
                }
            };
            sentinel.addEventListener('click', loadMore);
            el.itemsGrid.appendChild(sentinel);
            if (typeof IntersectionObserver !== 'undefined') {
                _itemsObserver = new IntersectionObserver((entries) => {
                    if (entries.some(e => e.isIntersecting)) loadMore();
                }, { rootMargin: '120px' });
                _itemsObserver.observe(sentinel);
            }
        }
    }

    // ── Custom Photos & ImageLibrary Browser ──
    function renderPhotosBrowser() {
        if (!el.photosGrid) return;
        el.photosGrid.innerHTML = '';
        if (!state.customImages.length) {
            el.photosGrid.innerHTML = `<div style="grid-column:1/-1;text-align:center;color:var(--text-muted);padding:20px;font-size:11.5px;">
                Пока нет загруженных фото.<br/>Нажмите <strong>«+ Фото с ПК»</strong> или <strong>«+ URL»</strong>.
            </div>`;
            return;
        }
        state.customImages.forEach((ci, idx) => {
            const card = document.createElement('div');
            card.className = 'photo-card';
            const src = ci.dataUrl || ci.url || '';
            card.innerHTML = `
                <img src="${escAttr(src)}" alt="${escAttr(ci.key)}" />
                <div class="photo-card-meta">
                    <span title="${escAttr(ci.key)}">${escapeHtml(ci.key)}</span>
                    <button class="mini-btn" data-del-img="${idx}" title="Удалить">×</button>
                </div>
            `;
            card.addEventListener('click', (ev) => {
                if (ev.target.dataset?.delImg !== undefined) {
                    state.customImages.splice(Number(ev.target.dataset.delImg), 1);
                    renderPhotosBrowser();
                    if (state.mode === 'code') renderCodeViewport();
                    return;
                }
                applyPhoto(ci);
            });
            el.photosGrid.appendChild(card);
        });
    }

    // Apply an ImageLibrary photo: replace the selected RawImage, add it as a full-bleed
    // background to a selected container, or insert a standalone RawImage. Only RawImage
    // (CuiRawImageComponent) can display photos — Image/Panel/Button use game sprites.
    function applyPhoto(ci) {
        const sel = state.selectedId ? M.findNode(state.roots, state.selectedId) : null;

        // 1. Selected RawImage → replace its image.
        if (sel && sel.rawImage?.enabled) {
            pushHistory();
            sel.rawImage.imageLibKey = ci.key;
            sel.rawImage.localDataUrl = ci.dataUrl || '';
            sel.rawImage.url = ci.url || '';
            sel.rawImage.png = ci.key;
            renderAll();
            toast(`Фото "${ci.key}" применено к ${sel.name}`);
            return;
        }

        // 2. Selected container → add a full-bleed RawImage child (photo as background).
        if (sel && ['panel', 'scrollview', 'hlayout', 'vlayout', 'gridlayout'].includes(sel.kind)) {
            pushHistory();
            const bg = M.createNode('rawimage', {
                name: `Photo_${ci.key}`,
                rect: { anchorMin: '0 0', anchorMax: '1 1', offsetMin: '0 0', offsetMax: '0 0', rotation: 0, pivot: '0.5 0.5', setParent: '', setTransformIndex: 0 },
                rawImage: {
                    enabled: true, color: '1 1 1 1', sprite: '', material: '',
                    url: ci.url || '', png: ci.key, steamId: '',
                    imageLibKey: ci.key, localDataUrl: ci.dataUrl || '',
                    fitMode: 'cover', blocksRaycast: false, fadeIn: 0
                }
            });
            sel.children.unshift(bg);
            setSelection(bg.id);
            renderAll();
            toast(`Фото "${ci.key}" добавлено фоном в ${sel.name}`);
            return;
        }

        // 3. Nothing suitable → standalone RawImage.
        addElement('rawimage', {
            name: `Photo_${ci.key}`,
            rawImage: {
                enabled: true, color: '1 1 1 1', sprite: '', material: '',
                url: ci.url || '', png: ci.key, steamId: '',
                imageLibKey: ci.key, localDataUrl: ci.dataUrl || '',
                fitMode: 'contain', blocksRaycast: true, fadeIn: 0
            }
        });
    }

    function uploadPhotosFromPc() {
        const inp = document.createElement('input');
        inp.type = 'file';
        inp.accept = 'image/png,image/jpeg,image/webp,image/gif,image/bmp,image/*';
        inp.multiple = true;
        inp.style.display = 'none';
        document.body.appendChild(inp);
        inp.addEventListener('change', async () => {
            try {
                const files = Array.from(inp.files || []);
                if (!files.length) return;
                for (const file of files) {
                    const dataUrl = await new Promise((res, rej) => {
                        const fr = new FileReader();
                        fr.onload = () => res(fr.result);
                        fr.onerror = rej;
                        fr.readAsDataURL(file);
                    });
                    const base64 = String(dataUrl).split(',')[1] || '';
                    let key = file.name.replace(/\.[^.]+$/, '').toLowerCase().replace(/[^a-z0-9_]/g, '_') || 'img';
                    while (state.customImages.some(c => c.key === key)) key += '_1';
                    state.customImages.push({ key, fileName: file.name, base64, dataUrl, url: '' });
                }
                switchLeftTab('photos');
                renderPhotosBrowser();
                toast(`Импортировано фото: ${files.length}`);
            } finally {
                inp.remove();
            }
        });
        inp.click();
    }

    function addPhotoByUrl() {
        const url = prompt('Вставьте прямую HTTPS-ссылку на картинку (PNG/JPG):', 'https://');
        if (!url || url === 'https://') return;
        const defKey = 'img_' + (state.customImages.length + 1);
        const key = (prompt('Ключ для ImageLibrary (например banner_logo):', defKey) || defKey).trim();
        state.customImages.push({ key, fileName: key, url: url.trim(), base64: '', dataUrl: '' });
        switchLeftTab('photos');
        renderPhotosBrowser();
        toast(`Добавлено в ImageLibrary: ${key}`);
    }

    async function loadImageLibrarySource() {
        if (state.imageLibrarySource) return state.imageLibrarySource;
        const resp = await fetch('/data/ImageLibrary.cs');
        if (!resp.ok) throw new Error('Не удалось загрузить встроенный ImageLibrary.cs');
        state.imageLibrarySource = await resp.text();
        return state.imageLibrarySource;
    }

    async function downloadImageLibraryPlugin() {
        try {
            const src = await loadImageLibrarySource();
            await nativeSaveFile('ImageLibrary.cs', 'Oxide Plugin (*.cs)|*.cs', 'Сохранить плагин ImageLibrary.cs', src);
        } catch (err) {
            alert(err.message);
        }
    }

    // ── Deep Inspector Renderer ──
    function renderInspector() {
        if (!state.selectedId) {
            el.inspectorEmpty.classList.remove('hidden');
            el.inspectorContent.classList.add('hidden');
            return;
        }
        const node = M.findNode(state.roots, state.selectedId);
        if (!node) {
            el.inspectorEmpty.classList.remove('hidden');
            el.inspectorContent.classList.add('hidden');
            return;
        }
        el.inspectorEmpty.classList.add('hidden');
        el.inspectorContent.classList.remove('hidden');

        const parent = M.findParent(state.roots, node.id);
        const isRoot = !parent;
        const pBox = getParentCanvasBox(node.id);
        const box = M.rectToPixels(node.rect, pBox.w, pBox.h);
        const info = state.analysis?.byNodeId?.get(node.id);

        const rootNames = state.roots.map(r => r.name);
        const panelNames = M.flattenNodes(state.roots)
            .filter(n => ['panel', 'scrollview', 'hlayout', 'vlayout', 'gridlayout'].includes(n.kind))
            .map(n => n.name);

        let html = '';

        // 1. Semantic Role Auto-Detection Card + Quick Actions
        html += `<div class="insp-section">
            <div style="display:flex;gap:6px;margin-bottom:8px;">
                <button class="mini-btn" id="btnInspDup" style="flex:1;">${window.CuiIcons.svg('duplicate')} Дублировать</button>
                <button class="mini-btn" id="btnInspDel" style="flex:1;color:var(--danger);">${window.CuiIcons.svg('trash')} Удалить</button>
            </div>
            <div class="semantic-box">
                <strong>Определённый слой: ${info?.role || node.kind}</strong>
                <p>В коде CUI: <code>${info?.cuiTarget || 'CuiElement'}</code></p>
                ${(info?.autoFixes || []).map((fx, i) => `<button class="fix-btn" data-fix-idx="${i}">${fx.label}</button>`).join('')}
            </div>
            <div class="insp-field">
                <label>Имя элемента (Name / ID в Rust CUI)</label>
                <input class="insp-input" data-bind="name" value="${escAttr(node.name)}" />
            </div>
            <div class="insp-row">
                ${isRoot ? `
                <div class="insp-field">
                    <label>Слой (Parent Layer)</label>
                    <select class="insp-select" data-bind="layer">
                        ${ASSETS.layers.map(l => `<option value="${l.value}" ${node.layer === l.value ? 'selected' : ''}>${l.label}</option>`).join('')}
                    </select>
                </div>` : `
                <div class="insp-field">
                    <label>Родитель</label>
                    <input class="insp-input" value="${escAttr(parent.name)}" disabled />
                </div>`}
                <div class="insp-field">
                    <label>FadeOut (сек)</label>
                    <input type="number" step="0.05" class="insp-input" data-bind="fadeOut" value="${node.fadeOut || 0}" />
                </div>
            </div>
            <div class="insp-row">
                <label class="insp-check"><input type="checkbox" data-bind="cursorEnabled" ${node.cursorEnabled ? 'checked' : ''} /> CursorEnabled</label>
                <label class="insp-check"><input type="checkbox" data-bind="keyboardEnabled" ${node.keyboardEnabled ? 'checked' : ''} /> KeyboardEnabled</label>
            </div>
            <div class="insp-row">
                <label class="insp-check"><input type="checkbox" data-bind="update" ${node.update ? 'checked' : ''} /> Update = true</label>
                <label class="insp-check"><input type="checkbox" id="chkActiveSelfFalse" ${node.activeSelf === false ? 'checked' : ''} /> Скрыть (ActiveSelf=false)</label>
            </div>
            <div class="insp-field">
                <input class="insp-input" placeholder="DestroyUi (имя)" data-bind="destroyUi" value="${escAttr(node.destroyUi || '')}" />
            </div>
        </div>`;

        // 2. Transform & Figma Constraints
        html += `<div class="insp-section">
            <div class="insp-head">
                <span>Позиция и привязка (RectTransform)</span>
                <button class="mini-btn" id="btnToAnchorOnly" title="Перевести в чистые % Anchor (Offset = 0)">% Anchors</button>
            </div>
            <div class="insp-row">
                <div class="insp-field"><label>X (px)</label><input type="number" class="insp-input" data-px="x" value="${Math.round(box.x)}" /></div>
                <div class="insp-field"><label>Y (px)</label><input type="number" class="insp-input" data-px="y" value="${Math.round(box.y)}" /></div>
            </div>
            <div class="insp-row">
                <div class="insp-field"><label>Ширина (W)</label><input type="number" class="insp-input" data-px="w" value="${Math.round(box.w)}" /></div>
                <div class="insp-field"><label>Высота (H)</label><input type="number" class="insp-input" data-px="h" value="${Math.round(box.h)}" /></div>
            </div>
            <label style="font-size:10px;color:var(--text-muted);display:block;margin-bottom:4px;">Figma Привязка (Constraints):</label>
            <div class="pin-grid">
                ${[
                    ['topLeft', '↖ Верх-Л'], ['topCenter', '↑ Верх-Ц'], ['topRight', '↗ Верх-П'], ['stretchTop', '↔ Верх'],
                    ['middleLeft', '← Центр-Л'], ['center', 'Центр'], ['middleRight', '→ Центр-П'], ['stretchMidH', '↔ Ширина'],
                    ['bottomLeft', '↙ Низ-Л'], ['bottomCenter', '↓ Низ-Ц'], ['bottomRight', '↘ Низ-П'], ['stretchBot', '↔ Низ'],
                    ['stretchLeft', '↕ Лево'], ['stretchMidV', '↕ Высота'], ['stretchRight', '↕ Право'], ['stretchAll', '⛶ Весь']
                ].map(([k, lbl]) => {
                    const pr = M.CONSTRAINT_PRESETS[k];
                    const active = node.rect.anchorMin === pr.anchorMin && node.rect.anchorMax === pr.anchorMax;
                    return `<button class="pin-btn ${active ? 'active' : ''}" data-pin="${k}">${lbl}</button>`;
                }).join('')}
            </div>
            <div class="insp-row">
                <div class="insp-field"><label>AnchorMin</label><input class="insp-input" data-bind="rect.anchorMin" value="${escAttr(node.rect.anchorMin)}" /></div>
                <div class="insp-field"><label>AnchorMax</label><input class="insp-input" data-bind="rect.anchorMax" value="${escAttr(node.rect.anchorMax)}" /></div>
            </div>
            <div class="insp-row">
                <div class="insp-field"><label>OffsetMin</label><input class="insp-input" data-bind="rect.offsetMin" value="${escAttr(node.rect.offsetMin)}" /></div>
                <div class="insp-field"><label>OffsetMax</label><input class="insp-input" data-bind="rect.offsetMax" value="${escAttr(node.rect.offsetMax)}" /></div>
            </div>
            <div class="insp-row-3">
                <div class="insp-field"><label>Rotation</label><input type="number" class="insp-input" data-bind="rect.rotation" value="${node.rect.rotation || 0}" /></div>
                <div class="insp-field"><label>Pivot</label><input class="insp-input" data-bind="rect.pivot" value="${escAttr(node.rect.pivot || '0.5 0.5')}" /></div>
                <div class="insp-field"><label>Z-Index</label><input type="number" class="insp-input" data-bind="rect.setTransformIndex" value="${node.rect.setTransformIndex || 0}" /></div>
            </div>
        </div>`;

        // 3. Background / Image Component
        if (node.image?.enabled && !node.button?.enabled) {
            html += `<div class="insp-section">
                <div class="insp-head"><span>Фон / Спрайт (CuiImage)</span></div>
                ${renderColorControl('Цвет (RGBA)', 'image.color', node.image.color)}
                <div class="insp-field">
                    <label>Спрайт (Sprite)</label>
                    <select class="insp-select" data-bind="image.sprite">
                        ${ASSETS.sprites.map(s => `<option value="${escAttr(s.value)}" ${node.image.sprite === s.value ? 'selected' : ''}>${s.label}</option>`).join('')}
                    </select>
                </div>
                <div class="insp-field">
                    <label>Материал (Material / Blur)</label>
                    <select class="insp-select" data-bind="image.material">
                        ${ASSETS.materials.map(m => `<option value="${escAttr(m.value)}" ${node.image.material === m.value ? 'selected' : ''}>${m.label}</option>`).join('')}
                    </select>
                </div>
                <div class="insp-row-3">
                    <div class="insp-field">
                        <label>ImageType</label>
                        <select class="insp-select" data-bind="image.imageType">
                            ${ASSETS.imageTypes.map(t => `<option value="${t}" ${node.image.imageType === t ? 'selected' : ''}>${t}</option>`).join('')}
                        </select>
                    </div>
                    <div class="insp-field"><label>9-Slice</label><input class="insp-input" placeholder="4 4 4 4" data-bind="image.slice" value="${escAttr(node.image.slice || '')}" /></div>
                    <div class="insp-field"><label>FadeIn</label><input type="number" step="0.05" class="insp-input" data-bind="image.fadeIn" value="${node.image.fadeIn || 0}" /></div>
                </div>
                <details class="insp-advanced">
                    <summary>Дополнительно (FillCenter, PPU, PNG)</summary>
                    <div class="insp-row">
                        <div class="insp-field"><label>PPU Multiplier</label><input type="number" step="0.1" class="insp-input" data-bind="image.ppuMultiplier" value="${node.image.ppuMultiplier ?? 1}" /></div>
                        <div class="insp-field"><label>PNG (FileStorage)</label><input class="insp-input" data-bind="image.png" value="${escAttr(node.image.png || '')}" /></div>
                    </div>
                    <label class="insp-check"><input type="checkbox" data-bind="image.fillCenter" ${node.image.fillCenter !== false ? 'checked' : ''} /> FillCenter (заполнять центр 9-Slice)</label>
                </details>
            </div>`;
        }

        // 4. Button Component
        if (node.button?.enabled) {
            html += `<div class="insp-section">
                <div class="insp-head"><span>Кнопка (CuiButtonComponent)</span></div>
                <div class="insp-row">
                    <div class="insp-field"><label>Command (при клике)</label><input class="insp-input" placeholder="shop.buy 1" data-bind="button.command" value="${escAttr(node.button.command || '')}" /></div>
                    <div class="insp-field">
                        <label>Close (закрыть панель)</label>
                        <input class="insp-input" list="closeNamesList_${node.id}" placeholder="Имя панели" data-bind="button.close" value="${escAttr(node.button.close || '')}" />
                        <datalist id="closeNamesList_${node.id}">${panelNames.map(n => `<option value="${escAttr(n)}"></option>`).join('')}</datalist>
                    </div>
                </div>
                <div class="insp-row">
                    <div class="insp-field"><label>Tab Target (открыть панель)</label><input class="insp-input" placeholder="ItemsGrid_0" data-bind="button.switchTarget" value="${escAttr(node.button.switchTarget || '')}" /></div>
                    <div class="insp-field"><label>Tab Group (группа вкладок)</label><input class="insp-input" placeholder="shop_tabs" data-bind="button.tabGroup" value="${escAttr(node.button.tabGroup || '')}" /></div>
                </div>
                ${renderColorControl('Normal Color', 'button.normalColor', node.button.normalColor || node.button.color, true)}
                ${renderColorControl('Highlighted (Наведение)', 'button.highlightedColor', node.button.highlightedColor)}
                ${renderColorControl('Pressed (Нажатие)', 'button.pressedColor', node.button.pressedColor)}
                ${renderColorControl('Disabled (Откл.)', 'button.disabledColor', node.button.disabledColor)}
                <div class="insp-field">
                    <label>Спрайт кнопки</label>
                    <select class="insp-select" data-bind="button.sprite">
                        ${ASSETS.sprites.map(s => `<option value="${escAttr(s.value)}" ${node.button.sprite === s.value ? 'selected' : ''}>${s.label}</option>`).join('')}
                    </select>
                </div>
                <div class="insp-row-3">
                    <div class="insp-field"><label>FadeDuration</label><input type="number" step="0.05" class="insp-input" data-bind="button.fadeDuration" value="${node.button.fadeDuration ?? 0.1}" /></div>
                    <div class="insp-field"><label>ImageType</label>
                        <select class="insp-select" data-bind="button.imageType">
                            ${ASSETS.imageTypes.map(t => `<option value="${t}" ${node.button.imageType === t ? 'selected' : ''}>${t}</option>`).join('')}
                        </select>
                    </div>
                    <div class="insp-field" style="justify-content:flex-end;">
                        <label class="insp-check"><input type="checkbox" data-bind="button.interactable" ${node.button.interactable !== false ? 'checked' : ''} /> Активна</label>
                    </div>
                </div>
                <details class="insp-advanced">
                    <summary>Дополнительно (SelectedColor, Material, Multiplier)</summary>
                    ${renderColorControl('Selected Color', 'button.selectedColor', node.button.selectedColor)}
                    <div class="insp-row">
                        <div class="insp-field"><label>ColorMultiplier</label><input type="number" step="0.1" class="insp-input" data-bind="button.colorMultiplier" value="${node.button.colorMultiplier ?? 1}" /></div>
                        <div class="insp-field"><label>Material</label>
                            <select class="insp-select" data-bind="button.material">
                                ${ASSETS.materials.map(m => `<option value="${escAttr(m.value)}" ${node.button.material === m.value ? 'selected' : ''}>${m.label}</option>`).join('')}
                            </select>
                        </div>
                    </div>
                </details>
            </div>`;
        }

        // 5. Text Component
        if (node.text?.enabled && !node.input?.enabled) {
            html += `<div class="insp-section">
                <div class="insp-head">
                    <span>Текст (CuiTextComponent)</span>
                    <div style="display:flex;gap:3px;">
                        <button class="mini-btn" data-rich="b"><b>B</b></button>
                        <button class="mini-btn" data-rich="i"><i>I</i></button>
                        <button class="mini-btn" data-rich="color">Цвет</button>
                    </div>
                </div>
                <div class="insp-field">
                    <textarea class="insp-textarea" data-bind="text.text">${escapeHtml(node.text.text ?? '')}</textarea>
                </div>
                ${renderColorControl('Цвет текста', 'text.color', node.text.color)}
                <div class="insp-field">
                    <label>Шрифт (Font)</label>
                    <select class="insp-select" data-bind="text.font">
                        ${ASSETS.fonts.map(f => `<option value="${escAttr(f.value)}" ${node.text.font === f.value ? 'selected' : ''}>${f.label}</option>`).join('')}
                    </select>
                </div>
                <div class="insp-row">
                    <div>
                        <div class="insp-field"><label>Размер (FontSize)</label><input type="number" class="insp-input" data-bind="text.fontSize" value="${node.text.fontSize || 14}" /></div>
                        <div class="insp-field"><label>Overflow</label>
                            <select class="insp-select" data-bind="text.verticalOverflow">
                                ${ASSETS.verticalOverflows.map(v => `<option value="${v}" ${node.text.verticalOverflow === v ? 'selected' : ''}>${v}</option>`).join('')}
                            </select>
                        </div>
                    </div>
                    <div class="insp-field">
                        <label>Выравнивание (Align)</label>
                        <div class="align-grid">
                            ${ASSETS.textAligns.map(al => `<button class="align-cell ${node.text.align === al ? 'active' : ''}" data-align="text.align" data-val="${al}" title="${al}">•</button>`).join('')}
                        </div>
                    </div>
                </div>
            </div>`;
        }

        // 6. ItemIcon Component
        if (node.itemIcon?.enabled) {
            const foundItem = (window.RUST_ITEMS || []).find(i => i.id === Number(node.itemIcon.itemId));
            html += `<div class="insp-section">
                <div class="insp-head">
                    <span>Иконка предмета (ItemIcon)</span>
                    <button class="mini-btn" id="btnPickRustItem">Выбрать предмет</button>
                </div>
                <div style="display:flex;align-items:center;gap:8px;margin-bottom:8px;background:var(--bg-elevated);padding:6px;border-radius:6px;">
                    ${foundItem?.img ? `<img src="${window.getRustItemIconUrl ? window.getRustItemIconUrl(foundItem) : foundItem.img}" style="width:36px;height:36px;object-fit:contain;" />` : ''}
                    <div><strong>${foundItem ? foundItem.name : 'Custom Item'}</strong><br/><span style="color:var(--text-muted);font-size:10px;">${node.itemIcon.shortname || 'ID ' + node.itemIcon.itemId}</span></div>
                </div>
                <div class="insp-row">
                    <div class="insp-field"><label>ItemID</label><input type="number" class="insp-input" data-bind="itemIcon.itemId" value="${node.itemIcon.itemId}" /></div>
                    <div class="insp-field"><label>SkinID (ulong)</label><input type="number" class="insp-input" data-bind="itemIcon.skinId" value="${node.itemIcon.skinId || 0}" /></div>
                </div>
            </div>`;
        }

        // 7. RawImage Component
        if (node.rawImage?.enabled) {
            html += `<div class="insp-section">
                <div class="insp-head">
                    <span>Картинка / Фото (CuiRawImage)</span>
                    <button class="mini-btn" id="btnPickCustomPhoto">Загрузить фото</button>
                </div>
                <div class="insp-row">
                    <div class="insp-field">
                        <label>Ключ ImageLibrary</label>
                        <input class="insp-input" list="imageLibKeysList" placeholder="banner_logo" data-bind="rawImage.imageLibKey" value="${escAttr(node.rawImage.imageLibKey || '')}" />
                        <datalist id="imageLibKeysList">${state.customImages.map(ci => `<option value="${escAttr(ci.key)}"></option>`).join('')}</datalist>
                    </div>
                    <div class="insp-field">
                        <label>Масштаб превью</label>
                        <select class="insp-select" data-bind="rawImage.fitMode">
                            <option value="contain" ${(node.rawImage.fitMode || 'contain') === 'contain' ? 'selected' : ''}>Вписать (Contain)</option>
                            <option value="cover" ${node.rawImage.fitMode === 'cover' ? 'selected' : ''}>Заполнить (Cover)</option>
                            <option value="fill" ${node.rawImage.fitMode === 'fill' ? 'selected' : ''}>Растянуть (Fill)</option>
                        </select>
                    </div>
                </div>
                <div class="insp-field"><label>URL картинки (https://...)</label><input class="insp-input" data-bind="rawImage.url" value="${escAttr(node.rawImage.url || '')}" /></div>
                <div class="insp-row">
                    <div class="insp-field"><label>SteamID64 (аватар)</label><input class="insp-input" data-bind="rawImage.steamId" value="${escAttr(node.rawImage.steamId || '')}" /></div>
                    <div class="insp-field"><label>PNG (ручной ID)</label><input class="insp-input" data-bind="rawImage.png" value="${escAttr(node.rawImage.png || '')}" /></div>
                </div>
                ${renderColorControl('Tint Color / Прозрачность', 'rawImage.color', node.rawImage.color)}
                <details class="insp-advanced">
                    <summary>Дополнительно (Sprite, Material, FadeIn)</summary>
                    <div class="insp-field"><label>Material</label>
                        <select class="insp-select" data-bind="rawImage.material">
                            ${ASSETS.materials.map(m => `<option value="${escAttr(m.value)}" ${node.rawImage.material === m.value ? 'selected' : ''}>${m.label}</option>`).join('')}
                        </select>
                    </div>
                    <div class="insp-field"><label>FadeIn</label><input type="number" step="0.05" class="insp-input" data-bind="rawImage.fadeIn" value="${node.rawImage.fadeIn || 0}" /></div>
                </details>
            </div>`;
        }

        // 8. InputField Component
        if (node.input?.enabled) {
            html += `<div class="insp-section">
                <div class="insp-head"><span>Поле ввода (CuiInputField)</span></div>
                <div class="insp-row">
                    <div class="insp-field"><label>Command</label><input class="insp-input" data-bind="input.command" value="${escAttr(node.input.command || '')}" /></div>
                    <div class="insp-field"><label>Лимит символов</label><input type="number" class="insp-input" data-bind="input.charsLimit" value="${node.input.charsLimit || 128}" /></div>
                </div>
                <div class="insp-field"><label>Начальный текст / Placeholder</label><input class="insp-input" data-bind="input.text" value="${escAttr(node.input.text || '')}" /></div>
                <div class="insp-row">
                    <div class="insp-field"><label>FontSize</label><input type="number" class="insp-input" data-bind="input.fontSize" value="${node.input.fontSize || 14}" /></div>
                    <div class="insp-field"><label>LineType</label>
                        <select class="insp-select" data-bind="input.lineType">
                            ${ASSETS.lineTypes.map(lt => `<option value="${lt}" ${node.input.lineType === lt ? 'selected' : ''}>${lt}</option>`).join('')}
                        </select>
                    </div>
                </div>
                ${renderColorControl('Цвет текста', 'input.color', node.input.color)}
                <div class="insp-row">
                    <label class="insp-check"><input type="checkbox" data-bind="input.needsKeyboard" ${node.input.needsKeyboard !== false ? 'checked' : ''} /> NeedsKeyboard</label>
                    <label class="insp-check"><input type="checkbox" data-bind="input.isPassword" ${node.input.isPassword ? 'checked' : ''} /> Пароль (***)</label>
                </div>
                <div class="insp-row">
                    <label class="insp-check"><input type="checkbox" data-bind="input.readOnly" ${node.input.readOnly ? 'checked' : ''} /> ReadOnly</label>
                    <label class="insp-check"><input type="checkbox" data-bind="input.autofocus" ${node.input.autofocus ? 'checked' : ''} /> Autofocus</label>
                </div>
                <details class="insp-advanced">
                    <summary>Дополнительно (HudMenuInput, PlaceholderId)</summary>
                    <div class="insp-row">
                        <label class="insp-check"><input type="checkbox" data-bind="input.hudMenuInput" ${node.input.hudMenuInput ? 'checked' : ''} /> HudMenuInput</label>
                        <label class="insp-check"><input type="checkbox" data-bind="input.interactable" ${node.input.interactable !== false ? 'checked' : ''} /> Interactable</label>
                    </div>
                    <div class="insp-field"><label>PlaceholderId</label><input class="insp-input" data-bind="input.placeholderId" value="${escAttr(node.input.placeholderId || '')}" /></div>
                </details>
            </div>`;
        }

        // 9. Countdown Component
        if (node.countdown?.enabled) {
            html += `<div class="insp-section">
                <div class="insp-head"><span>Таймер (CuiCountdown)</span></div>
                <div class="insp-row-3">
                    <div class="insp-field"><label>Start (сек)</label><input type="number" class="insp-input" data-bind="countdown.startTime" value="${node.countdown.startTime}" /></div>
                    <div class="insp-field"><label>End (сек)</label><input type="number" class="insp-input" data-bind="countdown.endTime" value="${node.countdown.endTime}" /></div>
                    <div class="insp-field"><label>Step</label><input type="number" step="0.5" class="insp-input" data-bind="countdown.step" value="${node.countdown.step}" /></div>
                </div>
                <div class="insp-row">
                    <div class="insp-field"><label>TimerFormat</label>
                        <select class="insp-select" data-bind="countdown.timerFormat">
                            ${ASSETS.timerFormats.map(tf => `<option value="${tf}" ${node.countdown.timerFormat === tf ? 'selected' : ''}>${tf}</option>`).join('')}
                        </select>
                    </div>
                    <div class="insp-field"><label>Command по завершению</label><input class="insp-input" data-bind="countdown.command" value="${escAttr(node.countdown.command || '')}" /></div>
                </div>
                <label class="insp-check"><input type="checkbox" data-bind="countdown.destroyIfDone" ${node.countdown.destroyIfDone ? 'checked' : ''} /> Удалить после завершения (DestroyIfDone)</label>
                <details class="insp-advanced">
                    <summary>Дополнительно (Interval, NumberFormat)</summary>
                    <div class="insp-row">
                        <div class="insp-field"><label>Interval (сек)</label><input type="number" step="0.1" class="insp-input" data-bind="countdown.interval" value="${node.countdown.interval || 1}" /></div>
                        <div class="insp-field"><label>NumberFormat</label><input class="insp-input" placeholder="0.0" data-bind="countdown.numberFormat" value="${escAttr(node.countdown.numberFormat || '')}" /></div>
                    </div>
                </details>
            </div>`;
        }

        // 10. ScrollView Component
        if (node.scrollView?.enabled) {
            const sv = node.scrollView;
            html += `<div class="insp-section">
                <div class="insp-head"><span>Область прокрутки (ScrollView)</span></div>
                <div class="insp-row-3">
                    <div class="insp-field"><label>Высота контента</label><input type="number" class="insp-input" data-bind="scrollView.contentHeight" value="${sv.contentHeight}" /></div>
                    <div class="insp-field"><label>Толщина скролла</label><input type="number" class="insp-input" data-bind="scrollView.scrollbarSize" value="${sv.scrollbarSize}" /></div>
                    <div class="insp-field"><label>Чувств.</label><input type="number" class="insp-input" data-bind="scrollView.scrollSensitivity" value="${sv.scrollSensitivity}" /></div>
                </div>
                <div class="insp-row">
                    <label class="insp-check"><input type="checkbox" data-bind="scrollView.vertical" ${sv.vertical ? 'checked' : ''} /> Vertical</label>
                    <label class="insp-check"><input type="checkbox" data-bind="scrollView.horizontal" ${sv.horizontal ? 'checked' : ''} /> Horizontal</label>
                </div>
                <div class="insp-row">
                    <div class="insp-field"><label>MovementType</label>
                        <select class="insp-select" data-bind="scrollView.movementType">
                            ${ASSETS.movementTypes.map(mt => `<option value="${mt}" ${sv.movementType === mt ? 'selected' : ''}>${mt}</option>`).join('')}
                        </select>
                    </div>
                    <div class="insp-field" style="justify-content:flex-end;">
                        <label class="insp-check"><input type="checkbox" data-bind="scrollView.autoHide" ${sv.autoHide ? 'checked' : ''} /> AutoHide</label>
                    </div>
                </div>
                ${renderColorControl('Цвет ползунка', 'scrollView.handleColor', sv.handleColor)}
                ${renderColorControl('Цвет трека', 'scrollView.trackColor', sv.trackColor)}
                <details class="insp-advanced">
                    <summary>Дополнительно (Elasticity, Inertia)</summary>
                    <div class="insp-row-3">
                        <div class="insp-field"><label>Elasticity</label><input type="number" step="0.05" class="insp-input" data-bind="scrollView.elasticity" value="${sv.elasticity ?? 0.1}" /></div>
                        <div class="insp-field"><label>Deceleration</label><input type="number" step="0.01" class="insp-input" data-bind="scrollView.decelerationRate" value="${sv.decelerationRate ?? 0.135}" /></div>
                        <label class="insp-check" style="margin-top:14px;"><input type="checkbox" data-bind="scrollView.inertia" ${sv.inertia !== false ? 'checked' : ''} /> Inertia</label>
                    </div>
                </details>
            </div>`;
        }

        // 11. LayoutGroup Component
        if (node.layoutGroup?.enabled) {
            const lg = node.layoutGroup;
            html += `<div class="insp-section">
                <div class="insp-head"><span>Авто-раскладка (${lg.mode}Layout)</span></div>
                <div class="insp-row">
                    <div class="insp-field"><label>Режим</label>
                        <select class="insp-select" data-bind="layoutGroup.mode">
                            <option value="Horizontal" ${lg.mode === 'Horizontal' ? 'selected' : ''}>Horizontal</option>
                            <option value="Vertical" ${lg.mode === 'Vertical' ? 'selected' : ''}>Vertical</option>
                            <option value="Grid" ${lg.mode === 'Grid' ? 'selected' : ''}>Grid</option>
                        </select>
                    </div>
                    <div class="insp-field"><label>Padding (L R T B)</label><input class="insp-input" data-bind="layoutGroup.padding" value="${escAttr(lg.padding)}" /></div>
                </div>
                ${lg.mode === 'Grid' ? `
                <div class="insp-row-3">
                    <div class="insp-field"><label>CellSize</label><input class="insp-input" data-bind="layoutGroup.cellSize" value="${escAttr(lg.cellSize)}" /></div>
                    <div class="insp-field"><label>Spacing</label><input class="insp-input" data-bind="layoutGroup.gridSpacing" value="${escAttr(lg.gridSpacing)}" /></div>
                    <div class="insp-field"><label>Колонок/Строк</label><input type="number" class="insp-input" data-bind="layoutGroup.constraintCount" value="${lg.constraintCount}" /></div>
                </div>` : `
                <div class="insp-row">
                    <div class="insp-field"><label>Spacing (px)</label><input type="number" class="insp-input" data-bind="layoutGroup.spacing" value="${lg.spacing}" /></div>
                    <div class="insp-field"><label>ChildAlignment</label>
                        <select class="insp-select" data-bind="layoutGroup.childAlignment">
                            ${ASSETS.textAligns.map(al => `<option value="${al}" ${lg.childAlignment === al ? 'selected' : ''}>${al}</option>`).join('')}
                        </select>
                    </div>
                </div>
                <div class="insp-row">
                    <label class="insp-check"><input type="checkbox" data-bind="layoutGroup.childForceExpandWidth" ${lg.childForceExpandWidth ? 'checked' : ''} /> Expand Width</label>
                    <label class="insp-check"><input type="checkbox" data-bind="layoutGroup.childForceExpandHeight" ${lg.childForceExpandHeight ? 'checked' : ''} /> Expand Height</label>
                </div>`}
            </div>`;
        }

        // 12. Modifiers Stack
        html += `<div class="insp-section">
            <div class="insp-head">
                <span>Модификаторы CUI</span>
                <select id="selAddModifier" class="tb-select" style="padding:2px 6px;">
                    <option value="">+ Добавить...</option>
                    <option value="outline">Outline (Обводка)</option>
                    <option value="tooltip">Tooltip (Подсказка)</option>
                    <option value="mask">Mask (Маска)</option>
                    <option value="canvasGroup">CanvasGroup (Прозрачность)</option>
                    <option value="layoutElement">LayoutElement (Размер в группе)</option>
                    <option value="contentSizeFitter">ContentSizeFitter</option>
                    <option value="draggable">Draggable (Перетаскивание)</option>
                    <option value="slot">Slot (Слот сброса)</option>
                </select>
            </div>
            ${renderModifiers(node)}
        </div>`;

        el.inspectorContent.innerHTML = html;
        // Collapsible sections: clicking a header toggles the section body.
        el.inspectorContent.querySelectorAll('.insp-section').forEach(sec => {
            const head = sec.querySelector('.insp-head');
            if (head) head.addEventListener('click', () => sec.classList.toggle('collapsed'));
        });
        bindInspectorEvents(node);
    }

    function renderColorControl(label, bindPath, rgbaStr, syncButtonColor = false) {
        const hex = M.rgbaToHex(rgbaStr || '1 1 1 1');
        const [, , , alpha] = M.parseRgba(rgbaStr || '1 1 1 1');
        return `<div class="insp-field">
            <label>${label}</label>
            <div class="color-control">
                <input type="color" data-color-hex="${bindPath}" data-sync-btn="${syncButtonColor ? '1' : '0'}" value="${hex}" />
                <input type="number" min="0" max="1" step="0.05" style="width:54px;" class="insp-input" data-color-alpha="${bindPath}" data-sync-btn="${syncButtonColor ? '1' : '0'}" value="${alpha.toFixed(2)}" title="Alpha (0..1)" />
                <input class="insp-input" data-bind="${bindPath}" data-sync-btn="${syncButtonColor ? '1' : '0'}" value="${escAttr(rgbaStr || '')}" />
            </div>
            <div class="color-swatches">
                ${ASSETS.colorPresets.slice(0, 8).map(c => `<div class="swatch" style="background:${c.hex};" title="${c.name}" data-swatch-target="${bindPath}" data-swatch-rgba="${c.rgba}"></div>`).join('')}
            </div>
        </div>`;
    }

    function renderModifiers(node) {
        const m = node.modifiers || {};
        let out = '';

        if (m.outline?.enabled) {
            out += `<div class="mod-card">
                <div class="mod-head"><span>Outline (Обводка)</span><button class="mini-btn" data-del-mod="outline">×</button></div>
                ${renderColorControl('Цвет обводки', 'modifiers.outline.color', m.outline.color)}
                <div class="insp-row">
                    <div class="insp-field"><label>Distance</label><input class="insp-input" data-bind="modifiers.outline.distance" value="${escAttr(m.outline.distance)}" /></div>
                    <label class="insp-check" style="margin-top:14px;"><input type="checkbox" data-bind="modifiers.outline.useGraphicAlpha" ${m.outline.useGraphicAlpha ? 'checked' : ''} /> GraphicAlpha</label>
                </div>
            </div>`;
        }
        if (m.tooltip?.enabled) {
            out += `<div class="mod-card">
                <div class="mod-head"><span>Tooltip (Подсказка)</span><button class="mini-btn" data-del-mod="tooltip">×</button></div>
                <div class="insp-field"><label>Текст (поддерживает emoji)</label><input class="insp-input" data-bind="modifiers.tooltip.text" value="${escAttr(m.tooltip.text)}" /></div>
                <div class="insp-row">
                    <div class="insp-field"><label>Тип</label>
                        <select class="insp-select" data-bind="modifiers.tooltip.tooltipType">
                            ${ASSETS.tooltipTypes.map(t => `<option value="${t}" ${m.tooltip.tooltipType === t ? 'selected' : ''}>${t}</option>`).join('')}
                        </select>
                    </div>
                    <div class="insp-field"><label>Позиция</label>
                        <select class="insp-select" data-bind="modifiers.tooltip.position">
                            ${ASSETS.tooltipPositions.map(p => `<option value="${p}" ${m.tooltip.position === p ? 'selected' : ''}>${p}</option>`).join('')}
                        </select>
                    </div>
                </div>
                <div class="insp-row-3">
                    <div class="insp-field"><label>Offset</label><input class="insp-input" data-bind="modifiers.tooltip.offset" value="${escAttr(m.tooltip.offset || '0 10')}" /></div>
                    <div class="insp-field"><label>Delay</label>
                        <select class="insp-select" data-bind="modifiers.tooltip.delay">
                            ${ASSETS.tooltipDelays.map(d => `<option value="${d}" ${m.tooltip.delay === d ? 'selected' : ''}>${d}</option>`).join('')}
                        </select>
                    </div>
                    <label class="insp-check" style="margin-top:14px;"><input type="checkbox" data-bind="modifiers.tooltip.useCentre" ${m.tooltip.useCentre !== false ? 'checked' : ''} /> UseCentre</label>
                </div>
            </div>`;
        }
        if (m.mask?.enabled) {
            out += `<div class="mod-card">
                <div class="mod-head"><span>Mask (Обрезка дочерних)</span><button class="mini-btn" data-del-mod="mask">×</button></div>
                <label class="insp-check"><input type="checkbox" data-bind="modifiers.mask.showMaskGraphic" ${m.mask.showMaskGraphic ? 'checked' : ''} /> ShowMaskGraphic</label>
            </div>`;
        }
        if (m.canvasGroup?.enabled) {
            out += `<div class="mod-card">
                <div class="mod-head"><span>CanvasGroup</span><button class="mini-btn" data-del-mod="canvasGroup">×</button></div>
                <div class="insp-row-3">
                    <div class="insp-field"><label>Alpha</label><input type="number" step="0.05" min="0" max="1" class="insp-input" data-bind="modifiers.canvasGroup.alpha" value="${m.canvasGroup.alpha ?? 1}" /></div>
                    <label class="insp-check" style="margin-top:14px;"><input type="checkbox" data-bind="modifiers.canvasGroup.blocksRaycasts" ${m.canvasGroup.blocksRaycasts ? 'checked' : ''} /> Raycasts</label>
                    <label class="insp-check" style="margin-top:14px;"><input type="checkbox" data-bind="modifiers.canvasGroup.interactable" ${m.canvasGroup.interactable ? 'checked' : ''} /> Interact</label>
                </div>
            </div>`;
        }
        if (m.layoutElement?.enabled) {
            out += `<div class="mod-card">
                <div class="mod-head"><span>LayoutElement</span><button class="mini-btn" data-del-mod="layoutElement">×</button></div>
                <div class="insp-row">
                    <div class="insp-field"><label>Pref Width</label><input type="number" class="insp-input" data-bind="modifiers.layoutElement.preferredWidth" value="${m.layoutElement.preferredWidth}" /></div>
                    <div class="insp-field"><label>Pref Height</label><input type="number" class="insp-input" data-bind="modifiers.layoutElement.preferredHeight" value="${m.layoutElement.preferredHeight}" /></div>
                </div>
                <label class="insp-check"><input type="checkbox" data-bind="modifiers.layoutElement.ignoreLayout" ${m.layoutElement.ignoreLayout ? 'checked' : ''} /> IgnoreLayout</label>
            </div>`;
        }
        if (m.contentSizeFitter?.enabled) {
            out += `<div class="mod-card">
                <div class="mod-head"><span>ContentSizeFitter</span><button class="mini-btn" data-del-mod="contentSizeFitter">×</button></div>
                <div class="insp-row">
                    <div class="insp-field"><label>Horizontal</label>
                        <select class="insp-select" data-bind="modifiers.contentSizeFitter.horizontalFit">
                            ${ASSETS.fitModes.map(f => `<option value="${f}" ${m.contentSizeFitter.horizontalFit === f ? 'selected' : ''}>${f}</option>`).join('')}
                        </select>
                    </div>
                    <div class="insp-field"><label>Vertical</label>
                        <select class="insp-select" data-bind="modifiers.contentSizeFitter.verticalFit">
                            ${ASSETS.fitModes.map(f => `<option value="${f}" ${m.contentSizeFitter.verticalFit === f ? 'selected' : ''}>${f}</option>`).join('')}
                        </select>
                    </div>
                </div>
            </div>`;
        }
        if (m.draggable?.enabled) {
            out += `<div class="mod-card">
                <div class="mod-head"><span>Draggable</span><button class="mini-btn" data-del-mod="draggable">×</button></div>
                <div class="insp-row">
                    <div class="insp-field"><label>Filter</label><input class="insp-input" data-bind="modifiers.draggable.filter" value="${escAttr(m.draggable.filter || '')}" /></div>
                    <div class="insp-field"><label>DragAlpha</label><input type="number" step="0.1" class="insp-input" data-bind="modifiers.draggable.dragAlpha" value="${m.draggable.dragAlpha}" /></div>
                </div>
                <div class="insp-row">
                    <label class="insp-check"><input type="checkbox" data-bind="modifiers.draggable.limitToParent" ${m.draggable.limitToParent ? 'checked' : ''} /> LimitToParent</label>
                    <label class="insp-check"><input type="checkbox" data-bind="modifiers.draggable.keepOnTop" ${m.draggable.keepOnTop ? 'checked' : ''} /> KeepOnTop</label>
                </div>
                <div class="insp-row">
                    <label class="insp-check"><input type="checkbox" data-bind="modifiers.draggable.allowSwapping" ${m.draggable.allowSwapping ? 'checked' : ''} /> AllowSwapping</label>
                    <label class="insp-check"><input type="checkbox" data-bind="modifiers.draggable.dropAnywhere" ${m.draggable.dropAnywhere ? 'checked' : ''} /> DropAnywhere</label>
                </div>
                <div class="insp-row">
                    <div class="insp-field"><label>MaxDistance</label><input type="number" class="insp-input" data-bind="modifiers.draggable.maxDistance" value="${m.draggable.maxDistance || 0}" /></div>
                    <div class="insp-field"><label>PositionRPC</label>
                        <select class="insp-select" data-bind="modifiers.draggable.positionRpc">
                            ${ASSETS.draggablePositionRpcs.map(p => `<option value="${p}" ${m.draggable.positionRpc === p ? 'selected' : ''}>${p}</option>`).join('')}
                        </select>
                    </div>
                </div>
            </div>`;
        }
        if (m.slot?.enabled) {
            out += `<div class="mod-card">
                <div class="mod-head"><span>Slot</span><button class="mini-btn" data-del-mod="slot">×</button></div>
                <div class="insp-field"><label>Filter</label><input class="insp-input" data-bind="modifiers.slot.filter" value="${escAttr(m.slot.filter || '')}" /></div>
            </div>`;
        }
        return out || '<div style="font-size:11px;color:var(--text-dim);">Нет активных модификаторов</div>';
    }

    function setByPath(obj, path, val) {
        const parts = path.split('.');
        let cur = obj;
        for (let i = 0; i < parts.length - 1; i++) {
            cur = cur[parts[i]];
        }
        cur[parts[parts.length - 1]] = val;
    }

    function getByPath(obj, path) {
        return path.split('.').reduce((acc, k) => acc?.[k], obj);
    }

    function bindInspectorEvents(node) {
        const c = el.inspectorContent;

        // Inspector Quick Duplicate / Delete + Pickers
        c.querySelector('#btnInspDup')?.addEventListener('click', duplicateSelected);
        c.querySelector('#btnInspDel')?.addEventListener('click', deleteSelected);
        c.querySelector('#btnPickCustomPhoto')?.addEventListener('click', () => {
            if (state.customImages.length) {
                switchLeftTab('photos');
            } else {
                uploadPhotosFromPc();
            }
        });

        // Auto-fixes
        const info = state.analysis?.byNodeId?.get(node.id);
        c.querySelectorAll('[data-fix-idx]').forEach(btn => {
            btn.addEventListener('click', () => {
                const fx = info?.autoFixes?.[Number(btn.dataset.fixIdx)];
                if (fx) {
                    pushHistory();
                    fx.apply(node);
                    renderAll();
                    toast(`Применено: ${fx.label}`);
                }
            });
        });

        // ActiveSelf=false checkbox
        c.querySelector('#chkActiveSelfFalse')?.addEventListener('change', (ev) => {
            pushHistory();
            node.activeSelf = ev.target.checked ? false : null;
            renderAll();
        });

        // Generic data-bind inputs
        c.querySelectorAll('[data-bind]').forEach(inp => {
            const evt = inp.type === 'checkbox' || inp.tagName === 'SELECT' ? 'change' : 'input';
            inp.addEventListener(evt, () => {
                if (evt === 'change') pushHistory();
                const path = inp.dataset.bind;
                let val;
                if (inp.type === 'checkbox') val = inp.checked;
                else if (inp.type === 'number') val = Number(inp.value);
                else val = inp.value;

                setByPath(node, path, val);
                if (inp.dataset.syncBtn === '1' && path === 'button.normalColor') {
                    node.button.color = val;
                }
                renderAll(true);
            });
            if (evt === 'input') {
                inp.addEventListener('change', () => {
                    renderInspector();
                });
            }
        });

        // Pixel X/Y/W/H inputs
        c.querySelectorAll('[data-px]').forEach(inp => {
            inp.addEventListener('change', () => {
                pushHistory();
                const pBox = getParentCanvasBox(node.id);
                const curBox = M.rectToPixels(node.rect, pBox.w, pBox.h);
                curBox[inp.dataset.px] = Number(inp.value) || 0;
                if (curBox.w < 1) curBox.w = 1;
                if (curBox.h < 1) curBox.h = 1;
                const offs = M.pixelsToOffsets(curBox, node.rect.anchorMin, node.rect.anchorMax, pBox.w, pBox.h);
                node.rect.offsetMin = offs.offsetMin;
                node.rect.offsetMax = offs.offsetMax;
                renderAll();
            });
        });

        // Figma Constraint Pins — move/stretch the element to the chosen anchor.
        c.querySelectorAll('[data-pin]').forEach(btn => {
            btn.addEventListener('click', () => {
                pushHistory();
                const pBox = getParentCanvasBox(node.id);
                const curBox = M.rectToPixels(node.rect, pBox.w, pBox.h);
                const pr = M.CONSTRAINT_PRESETS[btn.dataset.pin];
                const w = curBox.w, h = curBox.h, W = pBox.w, H = pBox.h;
                const key = btn.dataset.pin;

                let target;
                switch (key) {
                    case 'topLeft': target = { x: 0, y: 0, w, h }; break;
                    case 'topCenter': target = { x: (W - w) / 2, y: 0, w, h }; break;
                    case 'topRight': target = { x: W - w, y: 0, w, h }; break;
                    case 'middleLeft': target = { x: 0, y: (H - h) / 2, w, h }; break;
                    case 'center': target = { x: (W - w) / 2, y: (H - h) / 2, w, h }; break;
                    case 'middleRight': target = { x: W - w, y: (H - h) / 2, w, h }; break;
                    case 'bottomLeft': target = { x: 0, y: H - h, w, h }; break;
                    case 'bottomCenter': target = { x: (W - w) / 2, y: H - h, w, h }; break;
                    case 'bottomRight': target = { x: W - w, y: H - h, w, h }; break;
                    case 'stretchTop': target = { x: 0, y: 0, w: W, h }; break;
                    case 'stretchMidH': target = { x: 0, y: (H - h) / 2, w: W, h }; break;
                    case 'stretchBot': target = { x: 0, y: H - h, w: W, h }; break;
                    case 'stretchLeft': target = { x: 0, y: 0, w, h: H }; break;
                    case 'stretchMidV': target = { x: (W - w) / 2, y: 0, w, h: H }; break;
                    case 'stretchRight': target = { x: W - w, y: 0, w, h: H }; break;
                    default: target = { x: 0, y: 0, w: W, h: H }; break; // stretchAll
                }

                node.rect.anchorMin = pr.anchorMin;
                node.rect.anchorMax = pr.anchorMax;
                const offs = M.pixelsToOffsets(target, pr.anchorMin, pr.anchorMax, W, H);
                node.rect.offsetMin = offs.offsetMin;
                node.rect.offsetMax = offs.offsetMax;
                renderAll();
                toast(`Привязка: ${pr.label}`);
            });
        });

        // Convert to % Anchors Only
        c.querySelector('#btnToAnchorOnly')?.addEventListener('click', () => {
            pushHistory();
            const pBox = getParentCanvasBox(node.id);
            const curBox = M.rectToPixels(node.rect, pBox.w, pBox.h);
            const res = M.pixelsToAnchorsOnly(curBox, pBox.w, pBox.h);
            node.rect.anchorMin = res.anchorMin;
            node.rect.anchorMax = res.anchorMax;
            node.rect.offsetMin = res.offsetMin;
            node.rect.offsetMax = res.offsetMax;
            renderAll();
            toast('Преобразовано в адаптивные % Anchors');
        });

        // Color Pickers & Alpha
        c.querySelectorAll('[data-color-hex]').forEach(picker => {
            picker.addEventListener('input', () => {
                const path = picker.dataset.colorHex;
                const [, , , alpha] = M.parseRgba(getByPath(node, path) || '1 1 1 1');
                const rgba = M.hexAlphaToRgba(picker.value, alpha);
                setByPath(node, path, rgba);
                if (picker.dataset.syncBtn === '1' && path === 'button.normalColor') node.button.color = rgba;
                const textInp = c.querySelector(`[data-bind="${path}"]`);
                if (textInp) textInp.value = rgba;
                renderAll(true);
            });
        });
        c.querySelectorAll('[data-color-alpha]').forEach(alphaInp => {
            alphaInp.addEventListener('input', () => {
                const path = alphaInp.dataset.colorAlpha;
                const hex = M.rgbaToHex(getByPath(node, path) || '1 1 1 1');
                const rgba = M.hexAlphaToRgba(hex, Number(alphaInp.value));
                setByPath(node, path, rgba);
                if (alphaInp.dataset.syncBtn === '1' && path === 'button.normalColor') node.button.color = rgba;
                const textInp = c.querySelector(`[data-bind="${path}"]`);
                if (textInp) textInp.value = rgba;
                renderAll(true);
            });
        });
        c.querySelectorAll('[data-swatch-target]').forEach(sw => {
            sw.addEventListener('click', () => {
                pushHistory();
                const path = sw.dataset.swatchTarget;
                const rgba = sw.dataset.swatchRgba;
                setByPath(node, path, rgba);
                if (path === 'button.normalColor') node.button.color = rgba;
                renderAll();
            });
        });

        // Text Align 3x3 grid
        c.querySelectorAll('[data-align]').forEach(btn => {
            btn.addEventListener('click', () => {
                pushHistory();
                setByPath(node, btn.dataset.align, btn.dataset.val);
                renderAll();
            });
        });

        // Rich Text helpers
        c.querySelectorAll('[data-rich]').forEach(btn => {
            btn.addEventListener('click', () => {
                pushHistory();
                const tag = btn.dataset.rich;
                if (tag === 'b') node.text.text = `<b>${node.text.text}</b>`;
                if (tag === 'i') node.text.text = `<i>${node.text.text}</i>`;
                if (tag === 'color') node.text.text = `${node.text.text} <color=#8cc83c>Акцент</color>`;
                renderAll();
            });
        });

        // Pick Rust item shortcut
        c.querySelector('#btnPickRustItem')?.addEventListener('click', () => {
            switchLeftTab('assets');
            el.inpItemSearch.focus();
        });

        // Add / Remove Modifier
        c.querySelector('#selAddModifier')?.addEventListener('change', (ev) => {
            const modKey = ev.target.value;
            if (!modKey) return;
            pushHistory();
            node.modifiers[modKey].enabled = true;
            renderAll();
        });
        c.querySelectorAll('[data-del-mod]').forEach(btn => {
            btn.addEventListener('click', () => {
                pushHistory();
                node.modifiers[btn.dataset.delMod].enabled = false;
                renderAll();
            });
        });
    }

    // ── Quick Code & Full Code Viewport ──
    function renderQuickCode() {
        const sel = state.selectedId ? M.findNode(state.roots, state.selectedId) : null;
        const target = sel ? [sel] : state.roots;
        el.quickCodeOut.textContent = CG.generateCuiBuilder(target, 0);
    }

    function getCurrentCodeText() {
        if (state.codeFormat === 'imagelibrary') {
            return state.imageLibrarySource || '// Загрузка ImageLibrary.cs...';
        }
        if (state.codeFormat === 'json') return CG.generateJson(state.roots, true);
        if (state.codeFormat === 'rawcs') return CG.generateRawCSharp(state.roots, 0, { useImageLibrary: state.useImageLibrary, smartLoops: state.smartLoops });
        if (state.codeFormat === 'cuibuilder') return CG.generateCuiBuilder(state.roots, 0, { useImageLibrary: state.useImageLibrary });
        if (state.codeFormat === 'carbon') return CG.generateCarbon(state.roots, { pluginName: state.pluginName, chatCommand: state.chatCommand });
        return CG.generateFullPlugin(state.roots, {
            pluginName: state.pluginName,
            chatCommand: state.chatCommand,
            useCuiBuilder: state.useCuiBuilder,
            useImageLibrary: state.useImageLibrary,
            smartLoops: state.smartLoops,
            customImages: state.customImages,
            viewportW: state.viewportW,
            viewportH: state.viewportH
        });
    }

    function renderCodeViewport() {
        if (state.codeFormat === 'imagelibrary' && !state.imageLibrarySource) {
            loadImageLibrarySource().then(() => {
                if (state.mode === 'code' && state.codeFormat === 'imagelibrary') {
                    el.codePreviewOut.textContent = state.imageLibrarySource;
                }
            }).catch(() => {});
        }
        el.codePreviewOut.textContent = getCurrentCodeText();

        // Render Analyzer report
        const analysis = state.analysis || A.analyzeTree(state.roots, state.viewportW, state.viewportH);
        const flat = M.flattenNodes(state.roots);
        let html = '';

        if (analysis.warnings.length) {
            for (const w of analysis.warnings) {
                html += `<div class="ad-card ${w.level} warning-clickable" data-node-id="${escapeHtml(w.nodeId || '')}" title="Нажмите, чтобы показать элемент"><strong>${window.CuiIcons.svg('warning')} ${escapeHtml(w.nodeName)}</strong><div>${escapeHtml(w.text)}</div></div>`;
            }
        } else {
            html += `<div class="ad-card" style="border-color:rgba(140,200,60,0.45);"><strong>✓ Ошибок структуры CUI не найдено</strong><div style="color:var(--text-muted);margin-top:3px;">Имена уникальны, привязки и ввод настроены корректно.</div></div>`;
        }

        html += `<div class="ad-card"><strong>Распознанные слои (${flat.length})</strong><div style="margin-top:6px;display:flex;flex-direction:column;gap:4px;">`;
        for (const { node } of flat) {
            const info = analysis.byNodeId.get(node.id);
            html += `<div style="display:flex;justify-content:space-between;align-items:center;">
                <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:160px;">${escapeHtml(node.name)}</span>
                <span class="layer-badge ${info?.badgeClass || 'badge-panel'}">${info?.badge || node.kind}</span>
            </div>`;
        }
        html += `</div></div>`;

        if (analysis.commands.length) {
            html += `<div class="ad-card"><strong>Команды плагина (${analysis.commands.length})</strong><div style="margin-top:4px;font-family:Consolas,monospace;color:#7dd3fc;">${analysis.commands.map(c => escapeHtml(c)).join('<br/>')}</div></div>`;
        }

        el.analyzerReport.innerHTML = html;

        // Click a warning to reveal the offending element on the canvas and in the tree.
        el.analyzerReport.querySelectorAll('.warning-clickable[data-node-id]').forEach(card => {
            card.addEventListener('click', () => {
                const id = card.dataset.nodeId;
                if (!id || !M.findNode(state.roots, id)) return;
                if (state.mode !== 'editor') setMode('editor');
                selectNode(id);
                revealNodeInTree(id);
            });
        });
    }

    // ── Mode Switching (Editor / Preview / Code) ──
    function setMode(newMode) {
        state.mode = newMode;
        document.querySelectorAll('.mode-tab').forEach(t => t.classList.toggle('active', t.dataset.mode === newMode));
        if (el.app) el.app.dataset.mode = newMode;
        updateModeGlider();
        updateCanvasChrome();
        if (el.centerStage) {
            el.centerStage.classList.remove('view-enter');
            void el.centerStage.offsetWidth;
            el.centerStage.classList.add('view-enter');
            setTimeout(() => el.centerStage?.classList.remove('view-enter'), 360);
        }

        if (newMode === 'code') {
            el.codeViewport.classList.remove('hidden');
            el.canvasViewport.classList.add('hidden');
            el.publicationsViewport.classList.add('hidden');
            renderCodeViewport();
        } else if (newMode === 'publications') {
            el.codeViewport.classList.add('hidden');
            el.canvasViewport.classList.add('hidden');
            el.publicationsViewport.classList.remove('hidden');
            window.CuiPublications?.setActive(true);
        } else {
            el.codeViewport.classList.add('hidden');
            el.canvasViewport.classList.remove('hidden');
            el.publicationsViewport.classList.add('hidden');

            const isPrev = newMode === 'preview';
            el.editorOverlay.classList.toggle('hidden', isPrev);
            el.editorFloatingBar.classList.toggle('hidden', isPrev);
            el.previewHudBar.classList.toggle('hidden', !isPrev);
            el.previewConsole.classList.toggle('hidden', !isPrev);
            el.previewTooltip.classList.add('hidden');

            if (isPrev) {
                state.closedInPreview.clear();
                state.previewActiveTabs.clear();
                fitToScreen();
            }
            renderCanvasStage();
        }
    }

    function switchLeftTab(tabName) {
        document.querySelectorAll('[data-left-tab]').forEach(t => t.classList.toggle('active', t.dataset.leftTab === tabName));
        document.getElementById('leftPaneLayers').classList.toggle('active', tabName === 'layers');
        document.getElementById('leftPaneElements').classList.toggle('active', tabName === 'elements');
        document.getElementById('leftPaneAssets').classList.toggle('active', tabName === 'assets');
        document.getElementById('leftPanePhotos').classList.toggle('active', tabName === 'photos');
        document.getElementById('leftPaneComponents').classList.toggle('active', tabName === 'components');
    }

    // ── Import flow: screen picker + report ──────────────────────────
    function closeModal() {
        el.modalBackdrop.classList.add('hidden');
        el.modalDialog.classList.remove('modal-wide');
    }

    function classifyImportWarning(warning) {
        const text = String(warning || '').toLowerCase();
        if (/не удалось|не найден|не поддерж|не распознан|не извлеч|нет данных|missing|unsupported|unsupported/.test(text)) return 'Не разобрано';
        if (/приблиз|approx|не вычисл|placeholder|подставлен/.test(text)) return 'Приблизительно';
        if (/дубл|переимен|вариант|variant/.test(text)) return 'Дубликаты и варианты';
        return 'Прочее';
    }

    function buildImportReport(result, importedRoots, options = {}) {
        const allRoots = Array.isArray(result?.roots) ? result.roots : [];
        const screens = Array.isArray(result?.screens) && result.screens.length
            ? result.screens
            : CI.summarizeScreens(allRoots);
        const importedIds = new Set((importedRoots || []).map(r => r.id));
        return {
            source: options.source || result?.format || 'CUI',
            format: result?.format || 'unknown',
            pluginName: result?.pluginName || '',
            chatCommand: result?.chatCommand || '',
            rootsFound: allRoots.length,
            rootsImported: (importedRoots || []).length,
            screens: screens.map(s => ({ ...s, selected: importedIds.has(s.id) })),
            warnings: Array.isArray(result?.warnings) ? [...result.warnings] : [],
            importedAt: new Date().toISOString()
        };
    }

    function updateImportReportButton() {
        if (!el.btnImportReport) return;
        const report = state.importReport;
        el.btnImportReport.classList.toggle('hidden', !report);
        if (!report) return;
        const warnings = report.warnings?.length || 0;
        el.btnImportReport.textContent = warnings ? `Отчёт импорта · ${warnings}` : 'Отчёт импорта';
    }

    function importReportText(report) {
        const lines = [];
        lines.push('Rust CUI Studio — отчёт импорта');
        lines.push(`Источник: ${report.source}`);
        lines.push(`Формат: ${report.format}`);
        if (report.pluginName) lines.push(`Плагин: ${report.pluginName}`);
        if (report.chatCommand) lines.push(`Команда: ${report.chatCommand}`);
        lines.push(`Найдено экранов: ${report.rootsFound}`);
        lines.push(`Импортировано: ${report.rootsImported}`);
        lines.push(`Предупреждений: ${report.warnings.length}`);
        if (report.screens.length) {
            lines.push('', 'Экраны:');
            for (const s of report.screens) {
                lines.push(`- ${s.name} [${s.kind}, ${s.layer}, ${s.nodeCount} узл.]${s.isVariant ? ' (variant)' : ''}${s.selected ? ' *' : ''}`);
            }
        }
        if (report.warnings.length) {
            lines.push('', 'Предупреждения:');
            report.warnings.forEach((w, i) => lines.push(`${i + 1}. ${w}`));
        }
        return lines.join('\n');
    }

    async function copyText(text) {
        try {
            await navigator.clipboard.writeText(text);
            toast('Скопировано в буфер обмена');
            return;
        } catch { /* fall back */ }
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        try {
            document.execCommand('copy');
            toast('Скопировано в буфер обмена');
        } catch {
            toast('Не удалось скопировать');
        }
        ta.remove();
    }

    function openImportReportModal(report = state.importReport) {
        if (!report) {
            toast('Отчёта импорта пока нет');
            return;
        }
        const warnings = Array.isArray(report.warnings) ? report.warnings : [];
        const groups = new Map();
        for (const warning of warnings) {
            const label = classifyImportWarning(warning);
            if (!groups.has(label)) groups.set(label, 0);
            groups.set(label, groups.get(label) + 1);
        }
        el.modalTitle.textContent = 'Отчёт импорта';
        el.modalDialog.classList.add('modal-wide');
        el.modalBody.innerHTML = `
            <div class="import-summary">
                <span class="import-chip">${escapeHtml(report.source || report.format || 'CUI')}</span>
                <span class="import-chip">Формат: <b>${escapeHtml(report.format || '—')}</b></span>
                <span class="import-chip">Найдено: <b>${report.rootsFound}</b></span>
                <span class="import-chip">Импортировано: <b>${report.rootsImported}</b></span>
                <span class="import-chip ${warnings.length ? 'warn' : 'ok'}">Предупреждений: <b>${warnings.length}</b></span>
                ${report.pluginName ? `<span class="import-chip">${escapeHtml(report.pluginName)}</span>` : ''}
            </div>
            ${groups.size ? `<div class="import-groups">${[...groups.entries()].map(([label, count]) => `<span class="import-group">${escapeHtml(label)}: ${count}</span>`).join('')}</div>` : ''}
            ${report.screens?.length ? `<div class="import-screens">${report.screens.map(s => `<span class="import-screen-pill ${s.selected ? 'selected' : ''}">${escapeHtml(s.name)} <small>${s.nodeCount}</small></span>`).join('')}</div>` : ''}
            ${warnings.length ? `<div class="import-warning-list">${warnings.map((w, i) => `<div class="import-warning"><span class="import-warning-index">${i + 1}</span><span>${escapeHtml(w)}</span></div>`).join('')}</div>` : `<div class="import-empty">Предупреждений нет — все найденные элементы разобраны.</div>`}
            <div class="import-actions">
                <button class="tb-btn" id="btnCopyImportReport">Скопировать отчёт</button>
                <span class="flex-spacer"></span>
                <button class="tb-primary-btn" id="btnCloseImportReport">Понятно</button>
            </div>
        `;
        el.modalBackdrop.classList.remove('hidden');
        document.getElementById('btnCopyImportReport').addEventListener('click', () => copyText(importReportText(report)));
        document.getElementById('btnCloseImportReport').addEventListener('click', closeModal);
    }

    function applyImportedRoots(result, roots, options = {}) {
        const report = buildImportReport(result, roots, options);
        state.importReport = report;
        pushHistory();
        state.roots = roots;
        if (options.customImages && Array.isArray(options.customImages)) {
            state.customImages = options.customImages;
            renderPhotosBrowser();
        }
        if (options.components && Array.isArray(options.components)) {
            state.components = options.components;
            renderComponentsList();
        }
        if (result.pluginName) {
            state.pluginName = result.pluginName;
            el.inpPluginName.value = result.pluginName;
        }
        if (result.chatCommand) {
            state.chatCommand = result.chatCommand;
            el.inpChatCmd.value = result.chatCommand;
        }
        state.selectedId = roots[0]?.id || null;
        state.selectedIds = roots[0] ? new Set([roots[0].id]) : new Set();
        closeModal();
        setMode('editor');
        renderAll();
        updateImportReportButton();
        const skipped = report.rootsFound > report.rootsImported ? `, пропущено: ${report.rootsFound - report.rootsImported}` : '';
        const warnText = report.warnings.length ? `, предупреждений: ${report.warnings.length}` : '';
        toast(
            `Импортировано экранов: ${roots.length} (${report.format})${skipped}${warnText}`,
            report.warnings.length || report.rootsFound > 1
                ? { label: 'Отчёт', onClick: () => openImportReportModal(report) }
                : undefined
        );
    }

    function openScreenPicker(result, options = {}) {
        const roots = Array.isArray(result.roots) ? result.roots : [];
        const screens = Array.isArray(result.screens) && result.screens.length
            ? result.screens
            : CI.summarizeScreens(roots);
        const selected = new Set(screens.map(s => s.id));
        const warnings = Array.isArray(result.warnings) ? result.warnings : [];
        const source = options.source || result.format || 'CUI';

        const updateCount = () => {
            const count = selected.size;
            const counter = document.getElementById('screenPickCount');
            const confirm = document.getElementById('btnScreenConfirm');
            if (counter) counter.textContent = `Выбрано ${count} из ${screens.length}`;
            if (confirm) {
                confirm.textContent = `Импортировать выбранные (${count})`;
                confirm.disabled = count === 0;
            }
        };

        el.modalTitle.textContent = 'Импорт: выберите экраны';
        el.modalDialog.classList.add('modal-wide');
        el.modalBody.innerHTML = `
            <div class="import-summary">
                <span class="import-chip">${escapeHtml(source)}</span>
                <span class="import-chip">Найдено экранов: <b>${screens.length}</b></span>
                <span class="import-chip ${warnings.length ? 'warn' : 'ok'}">Предупреждений: <b>${warnings.length}</b></span>
                ${result.pluginName ? `<span class="import-chip">${escapeHtml(result.pluginName)}</span>` : ''}
            </div>
            <div class="screen-picker-toolbar">
                <button class="tb-btn" id="btnPickAll">Выбрать все</button>
                <button class="tb-btn" id="btnPickNone">Снять все</button>
                <span class="screen-picker-count" id="screenPickCount"></span>
            </div>
            <div class="screen-picker" id="screenPickerList">
                ${screens.map(s => `
                    <label class="screen-row">
                        <input type="checkbox" data-screen-id="${escAttr(s.id)}" checked>
                        <span class="screen-main">
                            <strong>${escapeHtml(s.name)}</strong>
                            <span class="screen-meta">${escapeHtml(s.kind)} · ${escapeHtml(s.layer)} · ${s.nodeCount} узл.</span>
                        </span>
                        ${s.isVariant ? `<span class="screen-tag">variant${s.variantOf ? ': ' + escapeHtml(s.variantOf) : ''}</span>` : ''}
                    </label>
                `).join('')}
            </div>
            ${warnings.length ? `
                <details class="import-warning-details">
                    <summary>Предупреждения импорта (${warnings.length})</summary>
                    <div class="import-warning-list">${warnings.map((w, i) => `<div class="import-warning"><span class="import-warning-index">${i + 1}</span><span>${escapeHtml(w)}</span></div>`).join('')}</div>
                </details>
            ` : ''}
            <div class="import-actions">
                <span class="import-note">Один root = один экран. Снимите галочки с вариантов, которые не нужны.</span>
                <span class="flex-spacer"></span>
                <button class="tb-btn" id="btnScreenCancel">Отмена</button>
                <button class="tb-primary-btn" id="btnScreenConfirm">Импортировать выбранные</button>
            </div>
        `;
        el.modalBackdrop.classList.remove('hidden');

        const list = document.getElementById('screenPickerList');
        list.addEventListener('change', (ev) => {
            const checkbox = ev.target.closest('input[data-screen-id]');
            if (!checkbox) return;
            if (checkbox.checked) selected.add(checkbox.dataset.screenId);
            else selected.delete(checkbox.dataset.screenId);
            updateCount();
        });
        document.getElementById('btnPickAll').addEventListener('click', () => {
            selected.clear();
            list.querySelectorAll('input[data-screen-id]').forEach(cb => { cb.checked = true; selected.add(cb.dataset.screenId); });
            updateCount();
        });
        document.getElementById('btnPickNone').addEventListener('click', () => {
            selected.clear();
            list.querySelectorAll('input[data-screen-id]').forEach(cb => { cb.checked = false; });
            updateCount();
        });
        document.getElementById('btnScreenCancel').addEventListener('click', () => {
            closeModal();
        });
        document.getElementById('btnScreenConfirm').addEventListener('click', () => {
            const picked = roots.filter(root => selected.has(root.id));
            if (!picked.length) {
                toast('Выберите хотя бы один экран');
                return;
            }
            applyImportedRoots(result, picked, options);
        });
        updateCount();
    }

    function presentImportResult(result, options = {}) {
        const roots = Array.isArray(result?.roots) ? result.roots : [];
        if (!roots.length) {
            const message = (result?.warnings || []).join('\n') || 'Не найдено элементов CUI';
            alert(message);
            return false;
        }
        if (roots.length > 1 && !options.importAll) {
            openScreenPicker(result, options);
        } else {
            applyImportedRoots(result, roots, options);
        }
        return true;
    }

    // ── Modals (Templates & Import JSON) ──
    function getSettings() {
        try { return JSON.parse(localStorage.getItem('rcs_settings') || '{}'); } catch { return {}; }
    }
    function saveSettings(s) { localStorage.setItem('rcs_settings', JSON.stringify(s)); }

    function showSettings() {
        const s = getSettings();
        el.modalTitle.textContent = 'Настройки редактора';
        el.modalBody.innerHTML = `
            <p style="margin-top:0;color:var(--text-muted);">Настройки сохраняются локально в браузере.</p>
            <label style="font-size:11px;color:var(--text-muted);">Префикс авто-имён новых элементов</label>
            <input type="text" id="setPrefix" class="search-input" placeholder="Например: UI_" value="${escapeHtml(s.autoNamePrefix || '')}" />
            <label style="font-size:11px;color:var(--text-muted);display:block;margin-top:10px;">Папка для сохранения плагина (.cs)</label>
            <input type="text" id="setSaveFolder" class="search-input" placeholder="Пустая = папка Projects" value="${escapeHtml(s.saveFolder || '')}" />
            <div style="margin-top:14px;display:flex;justify-content:flex-end;gap:8px;">
                <button class="tb-btn" id="btnSettingsCancel">Отмена</button>
                <button class="tb-primary-btn" id="btnSettingsSave">Сохранить</button>
            </div>`;
        el.modalBackdrop.classList.remove('hidden');
        document.getElementById('btnSettingsCancel').addEventListener('click', closeModal);
        document.getElementById('btnSettingsSave').addEventListener('click', () => {
            saveSettings({
                autoNamePrefix: document.getElementById('setPrefix').value.trim(),
                saveFolder: document.getElementById('setSaveFolder').value.trim()
            });
            closeModal();
            toast('Настройки сохранены');
        });
    }

    function showTutorial() {
        el.modalTitle.textContent = 'Краткий гайд по Rust CUI';
        el.modalDialog.classList.add('modal-wide');
        el.modalBody.innerHTML = `
            <div style="display:flex;flex-direction:column;gap:10px;max-height:62vh;overflow:auto;padding-right:4px;">
                <div class="ad-card"><strong>Что такое CUI</strong><div style="color:var(--text-muted);margin-top:3px;">CUI (Client UI) — интерфейс, который сервер рисует прямо в клиенте Rust. Каждый элемент — <code>CuiElement</code> с именем, родителем и набором компонентов (Image, Text, Button, RectTransform…).</div></div>
                <div class="ad-card"><strong>Слои и иерархия</strong><div style="color:var(--text-muted);margin-top:3px;">В дереве слева порядок сверху-вниз = порядок отрисовки. Перетаскивайте слой на верхнюю/нижнюю треть другого, чтобы поменять порядок, или в середину — чтобы сделать его дочерним (вложить внутрь).</div></div>
                <div class="ad-card"><strong>RectTransform: Anchor и Offset</strong><div style="color:var(--text-muted);margin-top:3px;"><b>Anchor</b> (якорь) — к какой точке родителя привязан элемент (0..1 по X и Y). <b>Offset</b> — смещение в пикселях от якоря. Кнопки «Figma Привязка» в инспекторе двигают/растягивают элемент по родителю.</div></div>
                <div class="ad-card"><strong>Спрайты и ImageType</strong><div style="color:var(--text-muted);margin-top:3px;"><b>Sprite</b> — картинка фона (из стандартных UI-текстур Rust). <b>ImageType</b>: <code>Simple</code> (обычная), <code>Sliced</code> (9-slice, растягивается без искажения углов), <code>Tiled</code> (повтор), <code>Filled</code> (заливка).</div></div>
                <div class="ad-card"><strong>Кнопка: Command / Close / Tab</strong><div style="color:var(--text-muted);margin-top:3px;"><b>Command</b> — что выполнится при клике (например <code>shop.buy 1</code>). <b>Close</b> — имя панели, которую закрыть по клику. <b>Tab Target</b> — имя панели, которую открыть (переключение вкладок).</div></div>
                <div class="ad-card"><strong>Горячие клавиши</strong><div style="color:var(--text-muted);margin-top:3px;font-family:Consolas,monospace;line-height:1.7;">Ctrl+K — командная палитра<br/>Ctrl+Z / Ctrl+Y — отмена / повтор<br/>Ctrl+D — дублировать · Ctrl+G — сгруппировать<br/>Ctrl+[ / Ctrl+] — порядок слоёв<br/>Стрелки — сдвиг (Shift = ×10)<br/>Shift+клик / рамка — мультивыбор</div></div>
            </div>`;
        el.modalBackdrop.classList.remove('hidden');
        document.getElementById('btnCloseModal').addEventListener('click', closeModal, { once: true });
    }

    function openTemplatesModal() {
        el.modalTitle.textContent = 'Выберите шаблон интерфейса Rust CUI';
        const catalog = (typeof M.getTemplateCatalog === 'function') ? M.getTemplateCatalog() : [];
        if (!catalog.length) {
            el.modalBody.innerHTML = `<p style="color:var(--text-muted);">Каталог шаблонов недоступен.</p>`;
            el.modalBackdrop.classList.remove('hidden');
            return;
        }
        const categories = [];
        for (const t of catalog) {
            if (!categories.includes(t.category)) categories.push(t.category);
        }
        el.modalBody.innerHTML = categories.map(cat => `
            <div class="tpl-category">
                <div class="tpl-category-title">${cat}</div>
                <div class="template-grid">
                    ${catalog.filter(t => t.category === cat).map(t => `
                        <button class="tpl-card" data-tpl="${t.key}">
                            <strong><span class="tpl-icon" data-icon="${t.icon}"></span> ${t.title}</strong>
                            <span>${t.desc}</span>
                        </button>`).join('')}
                </div>
            </div>`).join('');
        if (window.CuiIcons && typeof window.CuiIcons.hydrate === 'function') {
            window.CuiIcons.hydrate(el.modalBody);
        }
        el.modalBackdrop.classList.remove('hidden');
        el.modalBody.querySelectorAll('[data-tpl]').forEach(btn => {
            btn.addEventListener('click', () => {
                pushHistory();
                state.roots = M.createTemplate(btn.dataset.tpl);
                state.selectedId = state.roots[0]?.id || null;
                state.importReport = null;
                updateImportReportButton();
                el.modalBackdrop.classList.add('hidden');
                renderAll();
                toast('Шаблон загружен');
            });
        });
    }

    function openImportJsonModal() {
        el.modalTitle.textContent = 'Импорт существующего Rust CUI JSON';
        el.modalBody.innerHTML = `
            <p style="margin-top:0;color:var(--text-muted);">Вставьте JSON из <code>CuiHelper.ToJson(...)</code> или файла макета:</p>
            <textarea id="txtImportJson" class="insp-textarea" style="height:240px;font-family:Consolas,monospace;" placeholder='[{"name":"MyPanel","parent":"Overlay","components":[...]}]'></textarea>
            <div style="margin-top:10px;display:flex;justify-content:flex-end;gap:8px;">
                <button class="tb-primary-btn" id="btnDoImportJson">Импортировать в редактор</button>
            </div>
        `;
        el.modalBackdrop.classList.remove('hidden');
        document.getElementById('btnDoImportJson').addEventListener('click', () => {
            try {
                const raw = document.getElementById('txtImportJson').value;
                const imported = M.importFromRustJson(raw);
                if (!imported.length) throw new Error('Не найдено элементов CUI');
                const result = {
                    roots: imported,
                    warnings: [],
                    format: 'json',
                    pluginName: '',
                    chatCommand: '',
                    screens: CI.summarizeScreens(imported)
                };
                presentImportResult(result, { source: 'CUI JSON' });
            } catch (err) {
                alert('Ошибка разбора JSON:\n' + err.message);
            }
        });
    }

    function openImportCsModal() {
        el.modalTitle.textContent = 'Импорт дизайна из Oxide .cs плагина';
        el.modalBody.innerHTML = `
            <p style="margin-top:0;color:var(--text-muted);">Вставьте код плагина (.cs) или выберите файл. Поддерживаются: встроенный маркер Rust CUI Studio, CUI JSON-строки, блоки <code>CuiElement</code>/<code>CuiPanel</code>/<code>CuiButton</code>/<code>CuiLabel</code>/<code>CuiRawImage</code>, helper-методы <code>Create*</code>/<code>Load*</code>, конфиги и частично CuiBuilder.</p>
            <div style="display:flex;gap:8px;margin-bottom:8px;">
                <button class="tb-btn" id="btnPickCsFile" style="flex:1;justify-content:center;">${window.CuiIcons.svg('folder')} Выбрать .cs файл</button>
            </div>
            <textarea id="txtImportCs" class="insp-textarea" style="height:260px;font-family:Consolas,monospace;" placeholder='// вставьте код Oxide-плагина с CUI...'></textarea>
            <div style="margin-top:10px;display:flex;justify-content:flex-end;gap:8px;">
                <button class="tb-primary-btn" id="btnDoImportCs">Импортировать в редактор</button>
            </div>
        `;
        el.modalBackdrop.classList.remove('hidden');
        document.getElementById('btnPickCsFile').addEventListener('click', () => {
            const inp = document.createElement('input');
            inp.type = 'file';
            inp.accept = '.cs,text/plain';
            inp.style.display = 'none';
            document.body.appendChild(inp);
            inp.addEventListener('change', async () => {
                try {
                    const f = inp.files?.[0];
                    if (f) document.getElementById('txtImportCs').value = await f.text();
                } finally { inp.remove(); }
            });
            inp.click();
        });
        document.getElementById('btnDoImportCs').addEventListener('click', () => {
            try {
                const raw = document.getElementById('txtImportCs').value;
                const result = CI.importFromCSharp(raw);
                if (!result.roots || !result.roots.length) throw new Error((result.warnings || []).join('\n') || 'Не найдено элементов CUI');
                presentImportResult(result, { source: 'Oxide .cs' });
            } catch (err) {
                alert('Ошибка разбора C#:\n' + err.message);
            }
        });
    }

    // ── Context Menu ──
    function openContextMenu(x, y, nodeId) {
        const node = M.findNode(state.roots, nodeId);
        if (!node) return;
        el.contextMenu.innerHTML = `
            <div class="ctx-item" data-ctx="dup"><span>Дублировать</span><span>Ctrl+D</span></div>
            <div class="ctx-item" data-ctx="copy"><span>Копировать</span><span>Ctrl+C</span></div>
            <div class="ctx-item" data-ctx="wrap"><span>Обернуть в Panel</span></div>
            <div class="ctx-item" data-ctx="group"><span>Сгруппировать</span><span>Ctrl+G</span></div>
            <div class="ctx-item" data-ctx="component"><span>Сохранить как компонент</span></div>
            <div class="ctx-sep"></div>
            <div class="ctx-item" data-ctx="align-left"><span>По левому краю</span></div>
            <div class="ctx-item" data-ctx="align-hcenter"><span>По центру ↕</span></div>
            <div class="ctx-item" data-ctx="align-right"><span>По правому краю</span></div>
            <div class="ctx-item" data-ctx="align-top"><span>По верху</span></div>
            <div class="ctx-item" data-ctx="align-vcenter"><span>По центру ↔</span></div>
            <div class="ctx-item" data-ctx="align-bottom"><span>По низу</span></div>
            <div class="ctx-sep"></div>
            <div class="ctx-item" data-ctx="dist-h"><span>Распределить по горизонтали</span></div>
            <div class="ctx-item" data-ctx="dist-v"><span>Распределить по вертикали</span></div>
            <div class="ctx-sep"></div>
            <div class="ctx-item" data-ctx="front"><span>На передний план</span></div>
            <div class="ctx-item" data-ctx="back"><span>На задний план</span></div>
            <div class="ctx-sep"></div>
            <div class="ctx-item danger" data-ctx="del"><span>Удалить</span><span>Del</span></div>
        `;
        el.contextMenu.style.left = `${x}px`;
        el.contextMenu.style.top = `${y}px`;
        el.contextMenu.classList.remove('hidden');

        el.contextMenu.querySelectorAll('[data-ctx]').forEach(item => {
            item.addEventListener('click', () => {
                const act = item.dataset.ctx;
                el.contextMenu.classList.add('hidden');
                if (act === 'dup') duplicateSelected();
                if (act === 'copy') { state.clipboard = M.cloneNode(node, false); toast('Скопировано'); }
                if (act === 'del') deleteSelected();
                if (act === 'front' || act === 'back') moveZOrder(nodeId, act === 'front' ? 1 : -1);
                if (act === 'wrap') wrapInPanel(nodeId);
                if (act === 'group') groupSelected();
                if (act === 'component') saveAsComponent();
                if (act.startsWith('align-')) alignSelected(act.slice(6));
                if (act === 'dist-h') distributeSelected('h');
                if (act === 'dist-v') distributeSelected('v');
            });
        });
    }

    function selectedNodes() {
        const ids = state.selectedIds.size ? [...state.selectedIds] : (state.selectedId ? [state.selectedId] : []);
        return ids.map(id => M.findNode(state.roots, id)).filter(Boolean);
    }

    function duplicateSelected() {
        const nodes = selectedNodes();
        if (!nodes.length) return;
        pushHistory('Дублирование');
        const copies = [];
        for (const node of nodes) {
            const copy = M.cloneNode(node, true);
            copy.name = `${node.name}_copy`;
            const parent = M.findParent(state.roots, node.id);
            const list = parent ? parent.children : state.roots;
            list.push(copy);
            copies.push(copy);
        }
        if (copies.length === 1) {
            state.selectedId = copies[0].id;
            state.selectedIds = new Set([copies[0].id]);
        }
        renderAll();
        toast(nodes.length > 1 ? `Слоёв дублировано: ${nodes.length}` : 'Слой дублирован');
    }

    function deleteSelected() {
        const nodes = selectedNodes();
        if (!nodes.length) return;
        pushHistory('Удаление слоя');
        for (const node of nodes) M.removeNode(state.roots, node.id);
        state.selectedIds.clear();
        state.selectedId = state.roots[0]?.id || null;
        renderAll();
        toast(nodes.length > 1 ? `Слоёв удалено: ${nodes.length}` : 'Слой удалён');
    }

    // ── Components / Prefabs ──
    function saveAsComponent() {
        const node = state.selectedId ? M.findNode(state.roots, state.selectedId) : null;
        if (!node) { toast('Выберите слой, чтобы сохранить как компонент'); return; }
        const defName = 'Component_' + (state.components.length + 1);
        const name = (prompt('Имя компонента (префаба):', defName) || '').trim();
        if (!name) return;
        if (state.components.some(c => c.name === name)) { toast(`Компонент "${name}" уже существует`); return; }
        const prefabId = 'prefab_' + node.id;
        node.prefabId = prefabId;
        state.components.push({ id: prefabId, name, node: M.cloneNode(node, true), variants: [] });
        renderComponentsList();
        toast(`Компонент сохранён: ${name}`);
    }

    function addComponentVariant(comp) {
        if (!comp) return;
        const vName = (prompt(`Название варианта для "${comp.name}":`, `Variant_${(comp.variants?.length || 0) + 1}`) || '').trim();
        if (!vName) return;
        const sel = state.selectedId ? M.findNode(state.roots, state.selectedId) : null;
        const overrides = {};
        if (sel) {
            if (sel.text?.enabled && sel.text.text !== comp.node.text?.text) overrides['text.text'] = sel.text.text;
            if (sel.image?.enabled && sel.image.color !== comp.node.image?.color) overrides['image.color'] = sel.image.color;
            if (sel.button?.enabled && sel.button.color !== comp.node.button?.color) overrides['button.color'] = sel.button.color;
        }
        comp.variants = comp.variants || [];
        comp.variants.push({ name: vName, overrides });
        renderComponentsList();
        toast(`Вариант "${vName}" добавлен к ${comp.name}`);
    }

    function insertComponent(comp, variantName) {
        const copy = M.cloneNode(comp.node, true);
        copy.prefabId = comp.id || ('prefab_' + comp.name);
        if (variantName && Array.isArray(comp.variants)) {
            const v = comp.variants.find(x => x.name === variantName);
            if (v && v.overrides) {
                copy.prefabVariant = v.name;
                const apply = window.__CuiModules?.inspector?.applyPropertyPath;
                if (apply) {
                    for (const [k, val] of Object.entries(v.overrides)) apply(copy, k, val);
                }
            }
        }
        const selected = state.selectedId ? M.findNode(state.roots, state.selectedId) : null;
        pushHistory(`Вставка компонента ${comp.name}${variantName ? ' (' + variantName + ')' : ''}`);
        if (selected && ['panel', 'scrollview', 'hlayout', 'vlayout', 'gridlayout'].includes(selected.kind)) {
            selected.children.push(copy);
        } else if (state.roots.length > 0 && copy.kind !== 'panel') {
            state.roots[0].children.push(copy);
        } else {
            state.roots.push(copy);
        }
        setSelection(copy.id);
        renderAll();
        toast(`Компонент вставлен: ${comp.name}`);
    }

    function renderComponentsList() {
        if (!el.componentsList) return;
        if (!state.components.length) {
            el.componentsList.innerHTML = `<div class="components-empty">Компонентов пока нет.<br/>ПКМ по слою → «Сохранить как компонент».</div>`;
            return;
        }
        el.componentsList.innerHTML = state.components.map((c, idx) => {
            const variantBadges = (c.variants || []).map(v =>
                `<button class="mini-btn" data-cact="insert-var" data-idx="${idx}" data-var="${escapeHtml(v.name)}" title="Вставить вариант ${escapeHtml(v.name)}">${escapeHtml(v.name)}</button>`
            ).join('');
            return `
            <div class="component-item">
                <span class="layer-name" title="${escapeHtml(c.name)}">${escapeHtml(c.name)}</span>
                <div class="component-actions">
                    ${variantBadges}
                    <button class="mini-btn" data-cact="variant" data-idx="${idx}" title="Добавить вариант из выделения">V+</button>
                    <button class="mini-btn" data-cact="insert" data-idx="${idx}" title="Вставить компонент">+</button>
                    <button class="mini-btn" data-cact="del" data-idx="${idx}" title="Удалить компонент">×</button>
                </div>
            </div>`;
        }).join('');
        el.componentsList.querySelectorAll('[data-cact]').forEach(btn => {
            btn.addEventListener('click', () => {
                const idx = Number(btn.dataset.idx);
                const act = btn.dataset.cact;
                if (act === 'insert') insertComponent(state.components[idx]);
                else if (act === 'insert-var') insertComponent(state.components[idx], btn.dataset.var);
                else if (act === 'variant') addComponentVariant(state.components[idx]);
                else { state.components.splice(idx, 1); renderComponentsList(); toast('Компонент удалён'); }
            });
        });
    }

    // Align the selected element to its parent's edges/centre (top-down pixel space).
    function alignSelected(align) {
        const node = state.selectedId ? M.findNode(state.roots, state.selectedId) : null;
        if (!node || node.locked) return;
        const pBox = getParentCanvasBox(node.id);
        const curBox = M.rectToPixels(node.rect, pBox.w, pBox.h);
        pushHistory('Выравнивание');
        if (align === 'left') curBox.x = 0;
        else if (align === 'hcenter') curBox.x = (pBox.w - curBox.w) / 2;
        else if (align === 'right') curBox.x = pBox.w - curBox.w;
        else if (align === 'top') curBox.y = 0;
        else if (align === 'vcenter') curBox.y = (pBox.h - curBox.h) / 2;
        else if (align === 'bottom') curBox.y = pBox.h - curBox.h;
        const offs = M.pixelsToOffsets(curBox, node.rect.anchorMin, node.rect.anchorMax, pBox.w, pBox.h);
        node.rect.offsetMin = offs.offsetMin;
        node.rect.offsetMax = offs.offsetMax;
        renderAll();
    }

    // Evenly distribute selected elements (same parent) horizontally/vertically,
    // keeping the first and last fixed.
    function distributeSelected(axis) {
        const nodes = selectedNodes();
        if (nodes.length < 3) { toast('Нужно минимум 3 элемента'); return; }

        const byParent = new Map();
        for (const n of nodes) {
            const p = M.findParent(state.roots, n.id);
            const key = p ? p.id : '$$root';
            if (!byParent.has(key)) byParent.set(key, []);
            byParent.get(key).push(n);
        }

        pushHistory('Распределение');
        let count = 0;
        for (const list of byParent.values()) {
            if (list.length < 3) continue;
            const pBox = getParentCanvasBox(list[0].id);
            const boxes = list.map(n => ({ n, box: M.rectToPixels(n.rect, pBox.w, pBox.h) }));
            boxes.sort((a, b) => axis === 'h' ? (a.box.x - b.box.x) : (a.box.y - b.box.y));

            if (axis === 'h') {
                const totalW = boxes.reduce((s, b) => s + b.box.w, 0);
                const left = boxes[0].box.x;
                const right = boxes[boxes.length - 1].box.x + boxes[boxes.length - 1].box.w;
                const gap = (right - left - totalW) / (boxes.length - 1);
                let x = left;
                for (const b of boxes) { b.box.x = x; x += b.box.w + gap; }
            } else {
                const totalH = boxes.reduce((s, b) => s + b.box.h, 0);
                const top = boxes[0].box.y;
                const bottom = boxes[boxes.length - 1].box.y + boxes[boxes.length - 1].box.h;
                const gap = (bottom - top - totalH) / (boxes.length - 1);
                let y = top;
                for (const b of boxes) { b.box.y = y; y += b.box.h + gap; }
            }

            for (const b of boxes) {
                const offs = M.pixelsToOffsets(b.box, b.n.rect.anchorMin, b.n.rect.anchorMax, pBox.w, pBox.h);
                b.n.rect.offsetMin = offs.offsetMin;
                b.n.rect.offsetMax = offs.offsetMax;
            }
            count += list.length;
        }
        renderAll();
        toast(`Распределено элементов: ${count}`);
    }

    function moveZOrder(id, dir) {
        const parent = M.findParent(state.roots, id);
        const list = parent ? parent.children : state.roots;
        const idx = list.findIndex(n => n.id === id);
        if (idx === -1) return;
        pushHistory('Порядок слоёв');
        const [item] = list.splice(idx, 1);
        if (dir > 0) list.push(item);
        else list.unshift(item);
        renderAll();
    }

    function wrapInPanel(id) {
        const parent = M.findParent(state.roots, id);
        const list = parent ? parent.children : state.roots;
        const idx = list.findIndex(n => n.id === id);
        if (idx === -1) return;
        pushHistory('Обёртка в Panel');
        const target = list[idx];
        const wrapper = M.createNode('panel', {
            name: `${target.name}_Group`,
            layer: target.layer,
            rect: { ...target.rect },
            image: { enabled: true, color: '0 0 0 0', sprite: '', material: '', imageType: 'Simple', slice: '', fillCenter: true, ppuMultiplier: 1, fadeIn: 0 }
        });
        target.rect = { ...target.rect, anchorMin: '0 0', anchorMax: '1 1', offsetMin: '0 0', offsetMax: '0 0' };
        wrapper.children.push(target);
        list[idx] = wrapper;
        state.selectedId = wrapper.id;
        state.selectedIds = new Set([wrapper.id]);
        renderAll();
        toast('Слой обёрнут в контейнер Panel');
    }

    // Group the selected siblings into a single panel (bounding box becomes the wrapper).
    function groupSelected() {
        const nodes = selectedNodes();
        if (nodes.length === 1) { wrapInPanel(nodes[0].id); return; }

        const byParent = new Map();
        for (const n of nodes) {
            const p = M.findParent(state.roots, n.id);
            const key = p ? p.id : '$$root';
            if (!byParent.has(key)) byParent.set(key, []);
            byParent.get(key).push(n);
        }

        pushHistory('Группировка');
        let groups = 0;
        for (const list of byParent.values()) {
            if (list.length < 2) continue;
            const parent = M.findParent(state.roots, list[0].id);
            const parentList = parent ? parent.children : state.roots;
            const pBox = getParentCanvasBox(list[0].id);

            const boxes = list.map(n => M.rectToPixels(n.rect, pBox.w, pBox.h));
            const minX = Math.min(...boxes.map(b => b.x));
            const minY = Math.min(...boxes.map(b => b.y));
            const maxX = Math.max(...boxes.map(b => b.x + b.w));
            const maxY = Math.max(...boxes.map(b => b.y + b.h));
            const ww = Math.max(1, maxX - minX);
            const wh = Math.max(1, maxY - minY);

            const wrapper = M.createNode('panel', {
                name: `${list[0].name}_Group`,
                layer: list[0].layer,
                rect: { anchorMin: '0 0', anchorMax: '0 0', offsetMin: `${minX} ${pBox.h - maxY}`, offsetMax: `${maxX} ${pBox.h - minY}` },
                image: { enabled: true, color: '0 0 0 0', sprite: '', material: '', imageType: 'Simple', slice: '', fillCenter: true, ppuMultiplier: 1, fadeIn: 0 }
            });

            for (const n of list) {
                const idx = parentList.indexOf(n);
                if (idx === -1) continue;
                const nb = M.rectToPixels(n.rect, pBox.w, pBox.h);
                const relBox = { x: nb.x - minX, y: nb.y - minY, w: nb.w, h: nb.h };
                const offs = M.pixelsToOffsets(relBox, n.rect.anchorMin, n.rect.anchorMax, ww, wh);
                n.rect.offsetMin = offs.offsetMin;
                n.rect.offsetMax = offs.offsetMax;
                parentList.splice(idx, 1);
                wrapper.children.push(n);
            }
            parentList.push(wrapper);
            state.selectedId = wrapper.id;
            state.selectedIds = new Set([wrapper.id]);
            groups++;
        }
        renderAll();
        toast(`Групп создано: ${groups}`);
    }

    // ── File Save / Open using Foreground Native Window Pickers ──
    async function nativeSaveFile(defaultFileName, filter, title, content, silentIfKnown = false) {
        // Prefer the host's native save dialog, which defaults to the Projects folder.
        try {
            const resp = await apiFetch('/api/dialog/save', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ defaultFileName, filter, title, content, initialDirectory: getSettings().saveFolder || '', silentIfKnown })
            });
            if (resp.ok) {
                const data = await resp.json();
                if (data && data.saved) {
                    state.dirty = false;
                    toast(`Сохранено: ${data.path ? data.path.split(/[\\/]/).pop() : defaultFileName}`);
                    return true;
                }
                return false; // user cancelled
            }
        } catch {}

        // Fallback: browser File System Access / Blob download (host unavailable).
        if (typeof window.showSaveFilePicker === 'function') {
            try {
                const ext = defaultFileName.endsWith('.cs') ? '.cs' : '.json';
                const handle = await window.showSaveFilePicker({
                    suggestedName: defaultFileName,
                    types: [{
                        description: ext === '.cs' ? 'Oxide C# Plugin' : 'Rust CUI JSON',
                        accept: { 'text/plain': [ext, '.rcui.json'] }
                    }]
                });
                const writable = await handle.createWritable();
                await writable.write(content);
                await writable.close();
                state.dirty = false;
                toast(`Сохранено: ${handle.name}`);
                return true;
            } catch (err) {
                if (err?.name === 'AbortError') return false; // user cancelled dialog
            }
        }
        const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = defaultFileName;
        document.body.appendChild(a);
        a.click();
        a.remove();
        state.dirty = false;
        toast(`Файл сохранён в Загрузки: ${defaultFileName}`);
        return true;
    }

    async function copyToClipboard(text) {
        try {
            const resp = await apiFetch('/api/clipboard', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ text })
            });
            if (resp.ok) return true;
        } catch {}
        try {
            await navigator.clipboard.writeText(text);
            return true;
        } catch {}
        const ta = document.createElement('textarea');
        ta.value = text;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
        return true;
    }

    function nativeOpenFile() {
        const inp = document.createElement('input');
        inp.type = 'file';
        inp.accept = '.json,.rcui.json,.cs,application/json,text/plain';
        inp.style.display = 'none';
        document.body.appendChild(inp);
        inp.addEventListener('change', async () => {
            try {
                const f = inp.files?.[0];
                if (f) await loadLoadedText(await f.text(), f.name);
            } finally {
                inp.remove();
            }
        });
        inp.click();
    }

    // Try the Roslyn-based host importer first; returns null to fall back to the JS importer.
    async function importCSharpFromHost(text) {
        try {
            const resp = await apiFetch('/api/import/csharp', {
                method: 'POST',
                headers: { 'Content-Type': 'text/plain; charset=utf-8' },
                body: text
            });
            if (!resp.ok) return null;
            const data = await resp.json();
            if (!data || !Array.isArray(data.elements) || !data.elements.length) return null;
            const roots = M.importFromRustJson(JSON.stringify(data.elements));
            if (!roots.length) return null;
            return {
                roots,
                warnings: Array.isArray(data.warnings) ? data.warnings : [],
                format: 'roslyn',
                pluginName: data.pluginName || '',
                chatCommand: data.chatCommand || '',
                screens: CI.summarizeScreens(roots)
            };
        } catch { return null; }
    }

    async function loadLoadedText(text, fileName) {
        const lower = String(fileName || '').toLowerCase();
        const isCs = lower.endsWith('.cs') || /class\s+\w+\s*:\s*RustPlugin/.test(text);
        if (isCs) {
            try {
                const result = (await importCSharpFromHost(text)) || CI.importFromCSharp(text);
                if (!result.roots || !result.roots.length) {
                    alert('Не удалось извлечь дизайн из .cs:\n' + (result.warnings || []).join('\n'));
                    return;
                }
                presentImportResult(result, { source: fileName || 'Oxide .cs' });
            } catch (e) {
                alert('Не удалось прочитать .cs:\n' + e.message);
            }
            return;
        }
        try {
            const parsed = JSON.parse(text);
            if (Array.isArray(parsed)) {
                const roots = M.importFromRustJson(text);
                const result = { roots, warnings: [], format: 'json', pluginName: '', chatCommand: '', screens: CI.summarizeScreens(roots) };
                presentImportResult(result, { source: fileName || 'CUI JSON' });
            } else if (parsed && parsed.roots) {
                const result = {
                    roots: parsed.roots,
                    warnings: [],
                    format: 'project',
                    pluginName: parsed.pluginName || '',
                    chatCommand: parsed.chatCommand || '',
                    screens: CI.summarizeScreens(parsed.roots)
                };
                presentImportResult(result, {
                    source: fileName || 'проект .rcui.json',
                    customImages: Array.isArray(parsed.customImages) ? parsed.customImages : null,
                    components: Array.isArray(parsed.components) ? parsed.components : null
                });
            } else {
                const r = CI.importFromCSharp(text);
                if (r.roots && r.roots.length) presentImportResult(r, { source: fileName || 'Oxide .cs' });
                else alert('Не удалось прочитать файл: формат не распознан.');
            }
        } catch (e) {
            try {
                const r = CI.importFromCSharp(text);
                if (r.roots && r.roots.length) {
                    presentImportResult(r, { source: fileName || 'Oxide .cs' });
                    return;
                }
            } catch {}
            alert('Не удалось прочитать файл:\n' + e.message);
        }
    }

    // ── Global Events & Keyboard Shortcuts ──
    document.addEventListener('click', (ev) => {
        if (!ev.target.closest('#contextMenu')) el.contextMenu.classList.add('hidden');
    });

    window.addEventListener('keydown', (ev) => {
        if (ev.ctrlKey && ev.code === 'KeyK') { ev.preventDefault(); openCommandPalette(); return; }
        if (ev.ctrlKey && ev.code === 'KeyS') {
            ev.preventDefault();
            if (ev.shiftKey) document.getElementById('btnSaveFile')?.click();
            else quickSaveCSharp();
            return;
        }
        if (ev.code === 'Space' && !['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName)) {
            spacePressed = true;
            el.canvasViewport.style.cursor = 'grab';
        }
        if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;

        if (ev.ctrlKey && ev.code === 'KeyZ' && !ev.shiftKey) { ev.preventDefault(); undo(); }
        else if (ev.ctrlKey && (ev.code === 'KeyY' || (ev.code === 'KeyZ' && ev.shiftKey))) { ev.preventDefault(); redo(); }
        else if (ev.ctrlKey && ev.code === 'KeyD') { ev.preventDefault(); duplicateSelected(); }
        else if (ev.ctrlKey && ev.code === 'KeyG') { ev.preventDefault(); groupSelected(); }
        else if (ev.ctrlKey && ev.code === 'BracketLeft' && state.selectedId) { ev.preventDefault(); moveZOrder(state.selectedId, -1); }
        else if (ev.ctrlKey && ev.code === 'BracketRight' && state.selectedId) { ev.preventDefault(); moveZOrder(state.selectedId, 1); }
        else if (ev.ctrlKey && ev.code === 'KeyC' && state.selectedId) {
            const n = M.findNode(state.roots, state.selectedId);
            if (n) { state.clipboard = M.cloneNode(n, false); toast('Слой скопирован'); }
        }
        else if (ev.ctrlKey && ev.code === 'KeyV' && state.clipboard) {
            pushHistory('Вставка');
            const copy = M.cloneNode(state.clipboard, true);
            copy.name = `${copy.name}_paste`;
            const sel = state.selectedId ? M.findNode(state.roots, state.selectedId) : null;
            if (sel && ['panel', 'scrollview', 'hlayout', 'vlayout', 'gridlayout'].includes(sel.kind)) sel.children.push(copy);
            else state.roots.push(copy);
            setSelection(copy.id);
            renderAll();
        }
        else if (ev.key === 'Delete' && state.selectedId && state.mode === 'editor') {
            deleteSelected();
        }
        else if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(ev.key) && state.selectedId && state.mode === 'editor') {
            ev.preventDefault();
            const node = M.findNode(state.roots, state.selectedId);
            if (!node || node.locked) return;
            // Coalesce repeated key-repeat nudges of the same node into a single undo step.
            const now = Date.now();
            if (lastNudge.id !== node.id || now - lastNudge.time > 600) pushHistory('Сдвиг');
            lastNudge = { id: node.id, time: now };
            const step = ev.shiftKey ? 10 : 1;
            const pBox = getParentCanvasBox(node.id);
            const curBox = M.rectToPixels(node.rect, pBox.w, pBox.h);
            if (ev.key === 'ArrowLeft') curBox.x -= step;
            if (ev.key === 'ArrowRight') curBox.x += step;
            if (ev.key === 'ArrowUp') curBox.y -= step;
            if (ev.key === 'ArrowDown') curBox.y += step;
            const offs = M.pixelsToOffsets(curBox, node.rect.anchorMin, node.rect.anchorMax, pBox.w, pBox.h);
            node.rect.offsetMin = offs.offsetMin;
            node.rect.offsetMax = offs.offsetMax;
            renderAll();
        }
    });

    window.addEventListener('keyup', (ev) => {
        if (ev.code === 'Space') {
            spacePressed = false;
            el.canvasViewport.style.cursor = 'default';
        }
    });

    // ── Wire UI Buttons ──
    document.querySelectorAll('.mode-tab').forEach(btn => {
        btn.addEventListener('click', () => setMode(btn.dataset.mode));
    });
    document.querySelectorAll('[data-left-tab]').forEach(btn => {
        btn.addEventListener('click', () => switchLeftTab(btn.dataset.leftTab));
    });
    document.querySelectorAll('[data-right-tab]').forEach(btn => {
        btn.addEventListener('click', () => {
            const tab = btn.dataset.rightTab;
            document.querySelectorAll('[data-right-tab]').forEach(t => t.classList.toggle('active', t.dataset.rightTab === tab));
            document.getElementById('rightPaneInspector').classList.toggle('active', tab === 'inspector');
            document.getElementById('rightPaneQuickCode').classList.toggle('active', tab === 'quickcode');
        });
    });

    document.querySelectorAll('[data-add-kind], [data-quick-add]').forEach(btn => {
        const kindOf = () => btn.dataset.addKind || btn.dataset.quickAdd;
        btn.setAttribute('draggable', 'true');
        btn.addEventListener('click', () => {
            if (state.mode !== 'editor') setMode('editor');
            addElement(kindOf());
        });
        btn.addEventListener('dragstart', (ev) => {
            ev.dataTransfer.setData('text/plain', kindOf());
            ev.dataTransfer.effectAllowed = 'copy';
        });
    });

    // Drop target: the canvas accepts palette elements dragged onto it.
    let _dragDepth = 0;
    const hasDropKind = (ev) => {
        try { return ev.dataTransfer && Array.from(ev.dataTransfer.types).includes('text/plain'); } catch { return false; }
    };
    el.canvasViewport.addEventListener('dragover', (ev) => {
        if (!hasDropKind(ev)) return;
        ev.preventDefault();
        ev.dataTransfer.dropEffect = 'copy';
    });
    el.canvasViewport.addEventListener('dragenter', (ev) => {
        if (!hasDropKind(ev)) return;
        ev.preventDefault();
        _dragDepth++;
        el.canvasViewport.classList.add('drag-over');
    });
    el.canvasViewport.addEventListener('dragleave', (ev) => {
        if (!hasDropKind(ev)) return;
        _dragDepth = Math.max(0, _dragDepth - 1);
        if (_dragDepth === 0) el.canvasViewport.classList.remove('drag-over');
    });
    el.canvasViewport.addEventListener('drop', (ev) => {
        if (!hasDropKind(ev)) return;
        ev.preventDefault();
        _dragDepth = 0;
        el.canvasViewport.classList.remove('drag-over');
        const kind = ev.dataTransfer.getData('text/plain');
        if (!kind) return;
        if (state.mode !== 'editor') setMode('editor');
        dropElementAt(kind, ev.clientX, ev.clientY);
    });

    document.getElementById('btnAddRootPanel').addEventListener('click', () => {
        pushHistory();
        const p = M.createNode('panel', { name: `Panel_${state.roots.length + 1}`, layer: 'Overlay', cursorEnabled: true });
        state.roots.push(p);
        setSelection(p.id);
        renderAll();
    });

    el.selResolution.addEventListener('change', () => {
        const res = ASSETS.resolutions[Number(el.selResolution.value)];
        if (res) {
            state.targetW = res.w;
            state.targetH = res.h;
            state.previewScale = res.w / state.viewportW; // uniform scale from the 1280×720 design space
            fitToScreen();
            renderAll();
        }
    });

    el.selBackdrop.addEventListener('change', () => {
        state.backdrop = el.selBackdrop.value;
        renderCanvasStage();
    });

    document.getElementById('btnZoomIn').addEventListener('click', () => { state.zoom = Math.min(3.5, state.zoom + 0.1); applyCanvasTransform(); });
    document.getElementById('btnZoomOut').addEventListener('click', () => { state.zoom = Math.max(0.15, state.zoom - 0.1); applyCanvasTransform(); });
    document.getElementById('btnZoomFit').addEventListener('click', fitToScreen);
    document.getElementById('btnUndo').addEventListener('click', undo);
    document.getElementById('btnRedo').addEventListener('click', redo);
    document.getElementById('btnHelp').addEventListener('click', showTutorial);
    document.getElementById('btnSettings').addEventListener('click', showSettings);

    el.chkSnap.addEventListener('change', () => { state.snapEnabled = el.chkSnap.checked; });
    el.chkAnchors.addEventListener('change', () => { state.showAnchors = el.chkAnchors.checked; updateSelectionGizmo(); });

    el.inpLayerSearch.addEventListener('input', renderLayersTree);
    bindLayersTreeEvents();
    el.inpItemSearch.addEventListener('input', () => renderItemsBrowser(true));
    el.selItemCategory?.addEventListener('change', () => {
        state.itemCategory = el.selItemCategory.value;
        renderItemsBrowser(true);
    });
    el.btnShowAllItems?.addEventListener('click', () => {
        state.itemLimit = 99999;
        renderItemsBrowser(false);
    });
    el.itemsGrid.addEventListener('scroll', () => {
        if (el.itemsGrid.scrollTop + el.itemsGrid.clientHeight >= el.itemsGrid.scrollHeight - 120) {
            const total = getFilteredItems().length;
            if (state.itemLimit < total) {
                state.itemLimit += 180;
                renderItemsBrowser(false);
            }
        }
    });

    document.getElementById('btnImportPhoto')?.addEventListener('click', uploadPhotosFromPc);
    document.getElementById('btnUploadPhotos')?.addEventListener('click', uploadPhotosFromPc);
    document.getElementById('btnAddUrlPhoto')?.addEventListener('click', addPhotoByUrl);
    document.getElementById('btnExportImageLibrary')?.addEventListener('click', downloadImageLibraryPlugin);

    document.getElementById('btnNewProject').addEventListener('click', openTemplatesModal);
    const importMenu = document.getElementById('importMenu');
    document.getElementById('btnImportMenu').addEventListener('click', (ev) => {
        ev.stopPropagation();
        importMenu.classList.toggle('hidden');
    });
    importMenu.querySelectorAll('.menu-item').forEach(item => {
        item.addEventListener('click', () => importMenu.classList.add('hidden'));
    });
    document.addEventListener('click', (ev) => {
        if (!ev.target.closest('.menu-dropdown')) importMenu.classList.add('hidden');
    });
    document.getElementById('btnImportJson').addEventListener('click', openImportJsonModal);
    document.getElementById('btnImportCs').addEventListener('click', openImportCsModal);
    el.btnImportReport?.addEventListener('click', () => openImportReportModal());
    document.getElementById('btnCloseModal').addEventListener('click', closeModal);
    el.modalBackdrop.addEventListener('click', (ev) => {
        if (ev.target === el.modalBackdrop) closeModal();
    });

    document.getElementById('btnSaveFile').addEventListener('click', () => {
        const payload = JSON.stringify({
            version: 1,
            pluginName: state.pluginName,
            chatCommand: state.chatCommand,
            customImages: state.customImages,
            components: state.components,
            roots: state.roots
        }, null, 2);
        nativeSaveFile(`${state.pluginName}.rcui.json`, 'Rust CUI Project (*.rcui.json)|*.rcui.json|All Files (*.*)|*.*', 'Сохранить проект Rust CUI', payload);
    });
    document.getElementById('btnOpenFile').addEventListener('click', nativeOpenFile);

    document.getElementById('btnAutoAnalyze').addEventListener('click', () => {
        pushHistory();
        const fixed = A.applyAllAutoFixes(state.roots, state.viewportW, state.viewportH);
        setMode('code');
        renderAll();
        toast(fixed > 0 ? `Слои распознаны и применено авто-исправлений: ${fixed}` : 'Слои распознаны — код готов!');
    });

    // Quick-save: export the full Oxide/Carbon plugin (.cs) straight to disk.
    function quickSaveCSharp() {
        const opts = {
            pluginName: state.pluginName,
            chatCommand: state.chatCommand,
            useCuiBuilder: state.useCuiBuilder,
            useImageLibrary: state.useImageLibrary,
            smartLoops: state.smartLoops,
            customImages: state.customImages,
            viewportW: state.viewportW,
            viewportH: state.viewportH
        };
        const src = state.codeFormat === 'carbon'
            ? CG.generateCarbon(state.roots, opts)
            : CG.generateFullPlugin(state.roots, opts);
        nativeSaveFile(`${state.pluginName}.cs`, 'Oxide / Carbon C# Plugin (*.cs)|*.cs', 'Сохранить плагин Rust', src, true).then(saved => {
            if (saved !== false) toast(`Плагин ${state.pluginName}.cs сохранён`);
        });
    }
    document.getElementById('btnQuickSave').addEventListener('click', quickSaveCSharp);

    el.lblWarnBadge.addEventListener('click', () => setMode('code'));

    document.getElementById('btnApplyAllFixes').addEventListener('click', () => {
        pushHistory();
        const fixed = A.applyAllAutoFixes(state.roots, state.viewportW, state.viewportH);
        renderAll();
        toast(`Применено авто-исправлений: ${fixed}`);
    });

    document.getElementById('btnPreviewReset').addEventListener('click', () => {
        state.closedInPreview.clear();
        state.previewActiveTabs.clear();
        renderCanvasStage();
        toast('Состояние предпросмотра сброшено');
    });
    document.getElementById('btnBackToEditor').addEventListener('click', () => setMode('editor'));
    document.getElementById('btnClearConsole').addEventListener('click', () => { el.previewLogList.innerHTML = ''; });

    document.querySelectorAll('[data-code-fmt]').forEach(btn => {
        btn.addEventListener('click', () => {
            state.codeFormat = btn.dataset.codeFmt;
            document.querySelectorAll('[data-code-fmt]').forEach(b => b.classList.toggle('active', b === btn));
            renderCodeViewport();
        });
    });

    el.inpPluginName.addEventListener('input', () => { state.pluginName = el.inpPluginName.value || 'CustomRustMenu'; renderCodeViewport(); });
    el.inpChatCmd.addEventListener('input', () => { state.chatCommand = el.inpChatCmd.value || 'menu'; renderCodeViewport(); });
    el.chkUseCuiBuilder.addEventListener('change', () => { state.useCuiBuilder = el.chkUseCuiBuilder.checked; renderCodeViewport(); });
    el.chkUseImageLibrary?.addEventListener('change', () => { state.useImageLibrary = el.chkUseImageLibrary.checked; renderCodeViewport(); });
    el.chkSmartLoops?.addEventListener('change', () => { state.smartLoops = el.chkSmartLoops.checked; renderCodeViewport(); });

    document.getElementById('btnCopyCode').addEventListener('click', async () => {
        await copyToClipboard(getCurrentCodeText());
        toast('Код скопирован в буфер обмена');
    });
    document.getElementById('btnCopyQuickCode').addEventListener('click', async () => {
        await copyToClipboard(el.quickCodeOut.textContent);
        toast('Фрагмент скопирован');
    });
    document.getElementById('btnSaveCode').addEventListener('click', () => {
        if (state.codeFormat === 'imagelibrary') {
            downloadImageLibraryPlugin();
            return;
        }
        const isJson = state.codeFormat === 'json';
        const ext = isJson ? 'json' : 'cs';
        const filter = isJson ? 'CUI JSON (*.json)|*.json' : 'Oxide C# Plugin (*.cs)|*.cs';
        nativeSaveFile(`${state.pluginName}.${ext}`, filter, 'Экспорт CUI кода', getCurrentCodeText());
    });

    document.getElementById('btnValidateCode').addEventListener('click', validateCode);

    async function validateCode() {
        const source = getCurrentCodeText();
        if (!source || !source.trim()) { toast('Нет кода для проверки'); return; }
        setMode('code');
        const report = el.analyzerReport;
        report.innerHTML = `<div class="ad-card"><strong>Проверка компиляции…</strong></div>`;
        try {
            const resp = await apiFetch('/api/codegen/validate', {
                method: 'POST',
                headers: { 'Content-Type': 'text/plain; charset=utf-8' },
                body: source
            });
            if (!resp.ok) throw new Error('HTTP ' + resp.status);
            const data = await resp.json();
            const diags = data.diagnostics || [];
            if (!diags.length) {
                report.innerHTML = `<div class="ad-card" style="border-color:rgba(140,200,60,0.45);"><strong>✓ Код компилируется без ошибок и предупреждений.</strong></div>`;
                toast('Код компилируется без ошибок');
            } else {
                const errors = diags.filter(d => d.severity === 'error').length;
                const warnings = diags.filter(d => d.severity === 'warning').length;
                report.innerHTML = diags.map(d => `
                    <div class="ad-card" style="border-color:${d.severity === 'error' ? 'rgba(224,80,80,0.5)' : 'rgba(217,164,65,0.4)'};">
                        <strong style="color:${d.severity === 'error' ? '#f2a6a6' : '#d9b46a'};">${d.severity === 'error' ? 'Ошибка' : 'Предупреждение'} (${d.line}:${d.column})</strong>
                        <div style="color:var(--text-muted);margin-top:3px;font-family:Consolas,monospace;">${escapeHtml(d.message)}</div>
                    </div>`).join('');
                toast(`Проверка: ошибок ${errors}, предупреждений ${warnings}`);
            }
        } catch (e) {
            report.innerHTML = `<div class="ad-card"><strong>Не удалось проверить код:</strong><div style="color:var(--text-muted);margin-top:3px;">${escapeHtml(e.message)}</div></div>`;
        }
    }

    function escapeHtml(s) {
        return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    }
    function escAttr(s) {
        return String(s ?? '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
    }

    // ── Update notification ──────────────────────────────────────────
    let updatePromptShown = false;

    async function checkForUpdate() {
        if (updatePromptShown) return;
        if (!el.modalBackdrop.classList.contains('hidden')) return; // another modal is open
        try {
            const resp = await apiFetch('/api/check-update');
            if (!resp.ok) return;
            const data = await resp.json();
            if (data && data.updateAvailable) {
                // Only notify once per version (persist across sessions).
                if (localStorage.getItem('rcs_update_seen') === data.latestVersion) return;
                updatePromptShown = true;
                localStorage.setItem('rcs_update_seen', data.latestVersion);
                showUpdatePrompt(data);
            }
        } catch {}
    }

    function showUpdatePrompt(data) {
        el.modalTitle.textContent = 'Доступно обновление';
        el.modalBody.innerHTML = `
            <p style="margin-top:0;color:var(--text-muted);">Доступна новая версия <strong style="color:var(--text-main);">v${escapeHtml(data.latestVersion || '')}</strong> (установлена v${escapeHtml(data.installedVersion || '')}).</p>
            <p style="color:var(--text-muted);">Сохраните проект, затем обновите — редактор закроется и откроется лаунчер для установки.</p>
            <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:14px;">
                <button class="tb-btn" id="btnUpdateLater">Позже</button>
                <button class="tb-primary-btn" id="btnUpdateNow">Сохранить и обновить</button>
            </div>`;
        el.modalBackdrop.classList.remove('hidden');
        document.getElementById('btnUpdateLater').addEventListener('click', () => el.modalBackdrop.classList.add('hidden'));
        document.getElementById('btnUpdateNow').addEventListener('click', saveThenUpdate);
    }

    async function saveThenUpdate() {
        el.modalBackdrop.classList.add('hidden');
        if (state.roots && state.roots.length) {
            const payload = JSON.stringify({
                version: 1,
                pluginName: state.pluginName,
                chatCommand: state.chatCommand,
                customImages: state.customImages,
                roots: state.roots
            }, null, 2);
            const saved = await nativeSaveFile(`${state.pluginName}.rcui.json`, 'Rust CUI Project (*.rcui.json)|*.rcui.json|All Files (*.*)|*.*', 'Сохранить проект Rust CUI', payload);
            if (saved === false) return; // user cancelled the save — do not close
        }
        try { await apiFetch('/api/apply-update', { method: 'POST' }); } catch {}
    }

    // ── Publications (RustCuiHub) integration ─────────────────────────
    function getProjectPayload() {
        return {
            version: 1,
            pluginName: state.pluginName,
            chatCommand: state.chatCommand,
            customImages: state.customImages,
            roots: state.roots
        };
    }

    function importPublicationProject(project) {
        const roots = Array.isArray(project?.roots) ? project.roots : [];
        if (!roots.length) { toast('В публикации нет элементов'); return; }
        const result = {
            roots,
            warnings: [],
            format: 'project',
            pluginName: project.pluginName || '',
            chatCommand: project.chatCommand || '',
            screens: CI.summarizeScreens(roots)
        };
        applyImportedRoots(result, roots, {
            customImages: Array.isArray(project.customImages) ? project.customImages : null,
            source: 'Публикация'
        });
    }

    // ── Command palette (Ctrl+K) ──────────────────────────────────────
    function buildCommandPalette() {
        const commands = [];

        const addAction = (group, label, hint, run) => commands.push({ group, label, hint, kind: 'cmd', run });
        addAction('Действия', 'Отменить', 'Ctrl+Z', undo);
        addAction('Действия', 'Повторить', 'Ctrl+Y', redo);
        addAction('Действия', 'Дублировать слой', 'Ctrl+D', () => { if (state.selectedId) duplicateSelected(); });
        addAction('Действия', 'Удалить слой', 'Del', () => { if (state.selectedId) deleteSelected(); });
        addAction('Действия', 'Сгруппировать выбранные', 'Ctrl+G', groupSelected);
        addAction('Действия', 'Сохранить как компонент', '', () => { if (state.selectedId) saveAsComponent(); });
        addAction('Выравнивание', 'Выровнять по левому краю', '', () => alignSelected('left'));
        addAction('Выравнивание', 'Выровнять по центру (гориз.)', '', () => alignSelected('hcenter'));
        addAction('Выравнивание', 'Выровнять по правому краю', '', () => alignSelected('right'));
        addAction('Выравнивание', 'Выровнять по верху', '', () => alignSelected('top'));
        addAction('Выравнивание', 'Выровнять по центру (верт.)', '', () => alignSelected('vcenter'));
        addAction('Выравнивание', 'Выровнять по низу', '', () => alignSelected('bottom'));
        addAction('Выравнивание', 'Распределить по горизонтали', '', () => distributeSelected('h'));
        addAction('Выравнивание', 'Распределить по вертикали', '', () => distributeSelected('v'));
        addAction('Действия', 'Сохранить плагин (.cs)', 'Ctrl+S', quickSaveCSharp);
        addAction('Действия', 'Сохранить проект (.rcui.json)', 'Ctrl+Shift+S', () => document.getElementById('btnSaveFile')?.click());
        addAction('Действия', 'Открыть проект / .cs', '', nativeOpenFile);
        addAction('Действия', 'Импорт CUI JSON…', '', openImportJsonModal);
        addAction('Действия', 'Импорт Oxide .cs…', '', openImportCsModal);
        addAction('Действия', 'Шаблоны…', '', openTemplatesModal);
        addAction('Действия', 'Вписать в экран', '', fitToScreen);
        addAction('Действия', 'Режим: Редактор', '', () => setMode('editor'));
        addAction('Действия', 'Режим: Предпросмотр', '', () => setMode('preview'));
        addAction('Действия', 'Режим: Код C# / JSON', '', () => setMode('code'));
        addAction('Действия', 'Режим: Публикации', '', () => setMode('publications'));

        for (const { node } of M.flattenNodes(state.roots)) {
            commands.push({
                group: 'Слои', label: node.name, hint: '', kind: node.kind,
                run: () => { setSelection(node.id); setMode('editor'); renderAll(); }
            });
        }

        if (typeof M.getTemplateCatalog === 'function') {
            for (const t of M.getTemplateCatalog()) {
                commands.push({
                    group: 'Шаблоны', label: t.title, hint: '', kind: 'template',
                    run: () => { pushHistory(); state.roots = M.createTemplate(t.key); setSelection(state.roots[0]?.id || null); renderAll(); toast('Шаблон загружен'); }
                });
            }
        }

        for (const comp of state.components) {
            commands.push({
                group: 'Компоненты', label: 'Вставить: ' + comp.name, hint: '', kind: 'component',
                run: () => insertComponent(comp)
            });
        }

        return commands;
    }

    let cpCommands = [];
    let cpActiveIndex = 0;

    function closeCommandPalette() {
        el.commandPalette.classList.add('hidden');
    }

    function openCommandPalette() {
        cpCommands = buildCommandPalette();
        cpActiveIndex = 0;
        el.cpInput.value = '';
        renderCommandResults('');
        el.commandPalette.classList.remove('hidden');
        el.cpInput.focus();
    }

    function renderCommandResults(query) {
        const q = (query || '').trim().toLowerCase();
        const filtered = cpCommands.filter(c => !q || c.label.toLowerCase().includes(q));
        cpActiveIndex = Math.min(cpActiveIndex, Math.max(0, filtered.length - 1));

        let html = '';
        let lastGroup = null;
        filtered.forEach((c, i) => {
            if (c.group !== lastGroup) {
                html += `<div class="cp-group-label">${c.group}</div>`;
                lastGroup = c.group;
            }
            html += `<button class="cp-item ${i === cpActiveIndex ? 'active' : ''}" data-cp-idx="${i}">
                <span class="cp-item-kind">${c.kind}</span>${escapeHtml(c.label)}
                ${c.hint ? `<span class="cp-item-hint">${c.hint}</span>` : ''}
            </button>`;
        });
        if (!filtered.length) html = `<div class="cp-group-label">Ничего не найдено</div>`;
        el.cpResults.innerHTML = html;

        el.cpResults.querySelectorAll('[data-cp-idx]').forEach(btn => {
            btn.addEventListener('click', () => runCommand(Number(btn.dataset.cpIdx)));
            btn.addEventListener('mousemove', () => {
                cpActiveIndex = Number(btn.dataset.cpIdx);
                el.cpResults.querySelectorAll('.cp-item').forEach(b => b.classList.remove('active'));
                btn.classList.add('active');
            });
        });
    }

    function runCommand(idx) {
        const q = el.cpInput.value.trim().toLowerCase();
        const filtered = cpCommands.filter(c => !q || c.label.toLowerCase().includes(q));
        const cmd = filtered[idx];
        if (!cmd) return;
        closeCommandPalette();
        try { cmd.run(); } catch (e) { console.error(e); toast('Команда не выполнена'); }
    }

    el.cpInput.addEventListener('input', () => { cpActiveIndex = 0; renderCommandResults(el.cpInput.value); });
    el.cpInput.addEventListener('keydown', (ev) => {
        if (ev.key === 'Escape') { ev.preventDefault(); closeCommandPalette(); return; }
        if (ev.key === 'Enter') { ev.preventDefault(); runCommand(cpActiveIndex); return; }
        if (ev.key === 'ArrowDown') { ev.preventDefault(); const q = el.cpInput.value.trim().toLowerCase(); const f = cpCommands.filter(c => !q || c.label.toLowerCase().includes(q)); if (f.length) { cpActiveIndex = (cpActiveIndex + 1) % f.length; renderCommandResults(q); } return; }
        if (ev.key === 'ArrowUp') { ev.preventDefault(); const q = el.cpInput.value.trim().toLowerCase(); const f = cpCommands.filter(c => !q || c.label.toLowerCase().includes(q)); if (f.length) { cpActiveIndex = (cpActiveIndex - 1 + f.length) % f.length; renderCommandResults(q); } return; }
    });
    el.commandPalette.addEventListener('mousedown', (ev) => { if (ev.target === el.commandPalette) closeCommandPalette(); });

    // ── Boot ──
    state.selectedId = state.roots[0]?.id || null;
    state.selectedIds = state.selectedId ? new Set([state.selectedId]) : new Set();
    renderItemsBrowser(true);
    renderPhotosBrowser();
    renderComponentsList();
    document.getElementById('btnSaveComponent')?.addEventListener('click', saveAsComponent);
    loadImageLibrarySource().catch(() => {});
    setTimeout(checkForUpdate, 3000);
    setInterval(checkForUpdate, 10 * 60 * 1000);
    window.CuiPublications?.init({
        getProject: getProjectPayload,
        getProjectName: () => state.pluginName,
        importProject: importPublicationProject,
        toast
    });

    // Warn before leaving with unsaved edits (data-loss protection).
    window.addEventListener('beforeunload', (ev) => {
        if (!state.dirty) return;
        ev.preventDefault();
        ev.returnValue = '';
    });

    // Open a project passed via `RustCuiStudio.exe --open "<path>"`.
    (async function loadInitialProject() {
        try {
            const resp = await apiFetch('/api/initial-project');
            if (!resp.ok) return;
            const data = await resp.json();
            if (data && data.hasProject && data.content) {
                await loadLoadedText(data.content, data.fileName || 'project.rcui.json');
            }
        } catch {}
    })();

    window.addEventListener('resize', () => {
        fitToScreen();
        updateModeGlider();
        updateCanvasChrome();
    });
    setTimeout(() => {
        fitToScreen();
        renderAll();
        updateModeGlider();
        updateCanvasChrome();
    }, 30);
})();
