// Core CUI Document Model, Unity RectTransform <-> Figma Canvas Math, Templates, and JSON Importer
window.CuiModel = (() => {
    let _idCounter = 1;
    function genId(prefix = 'el') {
        return `${prefix}_${Date.now().toString(36)}_${(_idCounter++).toString(36)}`;
    }

    function parseVec2(str, defX = 0, defY = 0) {
        if (!str || typeof str !== 'string') return [defX, defY];
        const parts = str.trim().split(/\s+/).map(Number);
        return [
            Number.isFinite(parts[0]) ? parts[0] : defX,
            Number.isFinite(parts[1]) ? parts[1] : defY
        ];
    }

    function fmtNum(n) {
        const rounded = Math.round(n * 10000) / 10000;
        return Object.is(rounded, -0) ? '0' : String(rounded);
    }

    function fmtVec2(x, y) {
        return `${fmtNum(x)} ${fmtNum(y)}`;
    }

    function parseRgba(str, def = [1, 1, 1, 1]) {
        if (!str || typeof str !== 'string') return [...def];
        const p = str.trim().split(/\s+/).map(Number);
        return [
            Number.isFinite(p[0]) ? clamp01(p[0]) : def[0],
            Number.isFinite(p[1]) ? clamp01(p[1]) : def[1],
            Number.isFinite(p[2]) ? clamp01(p[2]) : def[2],
            Number.isFinite(p[3]) ? clamp01(p[3]) : def[3]
        ];
    }

    function clamp01(v) { return Math.max(0, Math.min(1, v)); }

    function rgbaToCss(str) {
        const [r, g, b, a] = parseRgba(str, [1, 1, 1, 1]);
        return `rgba(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)}, ${a.toFixed(3)})`;
    }

    function rgbaToHex(str) {
        const [r, g, b] = parseRgba(str, [1, 1, 1, 1]);
        const h = (x) => Math.round(x * 255).toString(16).padStart(2, '0');
        return `#${h(r)}${h(g)}${h(b)}`;
    }

    function hexAlphaToRgba(hex, alpha = 1) {
        const clean = (hex || '#ffffff').replace('#', '');
        if (clean.length !== 6) return `1 1 1 ${clamp01(alpha).toFixed(3)}`;
        const r = parseInt(clean.slice(0, 2), 16) / 255;
        const g = parseInt(clean.slice(2, 4), 16) / 255;
        const b = parseInt(clean.slice(4, 6), 16) / 255;
        return `${r.toFixed(3)} ${g.toFixed(3)} ${b.toFixed(3)} ${clamp01(alpha).toFixed(3)}`;
    }

    // Unity RectTransform (bottom-left origin) -> Top-down pixel box inside parent (parentW x parentH)
    function rectToPixels(rect, parentW, parentH) {
        const [axMin, ayMin] = parseVec2(rect.anchorMin, 0, 0);
        const [axMax, ayMax] = parseVec2(rect.anchorMax, 1, 1);
        const [oxMin, oyMin] = parseVec2(rect.offsetMin, 0, 0);
        const [oxMax, oyMax] = parseVec2(rect.offsetMax, 0, 0);

        const left = axMin * parentW + oxMin;
        const right = axMax * parentW + oxMax;
        const bottom = ayMin * parentH + oyMin;
        const top = ayMax * parentH + oyMax;

        return {
            x: left,
            y: parentH - top,
            w: Math.max(1, right - left),
            h: Math.max(1, top - bottom)
        };
    }

    // Top-down pixel box -> OffsetMin/OffsetMax preserving existing anchors
    function pixelsToOffsets(box, anchorMin, anchorMax, parentW, parentH) {
        const [axMin, ayMin] = parseVec2(anchorMin, 0, 0);
        const [axMax, ayMax] = parseVec2(anchorMax, 1, 1);

        const left = box.x;
        const right = box.x + box.w;
        const top = parentH - box.y;
        const bottom = parentH - (box.y + box.h);

        return {
            offsetMin: fmtVec2(Math.round((left - axMin * parentW) * 100) / 100, Math.round((bottom - ayMin * parentH) * 100) / 100),
            offsetMax: fmtVec2(Math.round((right - axMax * parentW) * 100) / 100, Math.round((top - ayMax * parentH) * 100) / 100)
        };
    }

    // Top-down pixel box -> Pure AnchorMin/AnchorMax with 0 offsets
    function pixelsToAnchorsOnly(box, parentW, parentH) {
        const left = box.x / parentW;
        const right = (box.x + box.w) / parentW;
        const bottom = (parentH - (box.y + box.h)) / parentH;
        const top = (parentH - box.y) / parentH;
        return {
            anchorMin: fmtVec2(left, bottom),
            anchorMax: fmtVec2(right, top),
            offsetMin: '0 0',
            offsetMax: '0 0'
        };
    }

    // Constraint presets (Unity 9-point + stretch)
    const CONSTRAINT_PRESETS = {
        topLeft:      { anchorMin: '0 1',   anchorMax: '0 1',   label: 'Верх-Лево' },
        topCenter:    { anchorMin: '0.5 1', anchorMax: '0.5 1', label: 'Верх-Центр' },
        topRight:     { anchorMin: '1 1',   anchorMax: '1 1',   label: 'Верх-Право' },
        middleLeft:   { anchorMin: '0 0.5', anchorMax: '0 0.5', label: 'Центр-Лево' },
        center:       { anchorMin: '0.5 0.5', anchorMax: '0.5 0.5', label: 'Центр' },
        middleRight:  { anchorMin: '1 0.5', anchorMax: '1 0.5', label: 'Центр-Право' },
        bottomLeft:   { anchorMin: '0 0',   anchorMax: '0 0',   label: 'Низ-Лево' },
        bottomCenter: { anchorMin: '0.5 0', anchorMax: '0.5 0', label: 'Низ-Центр' },
        bottomRight:  { anchorMin: '1 0',   anchorMax: '1 0',   label: 'Низ-Право' },
        stretchTop:   { anchorMin: '0 1',   anchorMax: '1 1',   label: 'Растянуть верх' },
        stretchMidH:  { anchorMin: '0 0.5', anchorMax: '1 0.5', label: 'Растянуть по ширине' },
        stretchBot:   { anchorMin: '0 0',   anchorMax: '1 0',   label: 'Растянуть низ' },
        stretchLeft:  { anchorMin: '0 0',   anchorMax: '0 1',   label: 'Растянуть лево' },
        stretchMidV:  { anchorMin: '0.5 0', anchorMax: '0.5 1', label: 'Растянуть по высоте' },
        stretchRight: { anchorMin: '1 0',   anchorMax: '1 1',   label: 'Растянуть право' },
        stretchAll:   { anchorMin: '0 0',   anchorMax: '1 1',   label: 'Растянуть на весь блок' }
    };

    function createNode(kind, overrides = {}) {
        const base = {
            id: genId(kind),
            name: defaultNameForKind(kind),
            kind, // panel | button | label | image | rawimage | itemicon | input | countdown | scrollview | hlayout | vlayout | gridlayout
            visible: true,
            locked: false,
            layer: 'Overlay', // only used for top-level root nodes
            fadeOut: 0,
            destroyUi: '',
            update: false,
            activeSelf: null,
            cursorEnabled: false,
            keyboardEnabled: false,
            rect: {
                anchorMin: '0.5 0.5',
                anchorMax: '0.5 0.5',
                offsetMin: '-100 -40',
                offsetMax: '100 40',
                rotation: 0,
                pivot: '0.5 0.5',
                setParent: '',
                setTransformIndex: 0
            },
            image: {
                enabled: false,
                color: '0.14 0.15 0.18 0.94',
                sprite: '',
                material: '',
                imageType: 'Simple',
                slice: '',
                fillCenter: true,
                ppuMultiplier: 1,
                png: '',
                blocksRaycast: true,
                fadeIn: 0
            },
            rawImage: {
                enabled: false,
                color: '1 1 1 1',
                sprite: '',
                material: '',
                url: '',
                png: '',
                steamId: '',
                imageLibKey: '',
                localDataUrl: '',
                fitMode: 'contain',
                blocksRaycast: true,
                fadeIn: 0
            },
            itemIcon: {
                enabled: false,
                itemId: 1545779598, // Assault Rifle (rifle.ak)
                shortname: 'rifle.ak',
                skinId: 0,
                color: '1 1 1 1',
                ppuMultiplier: 1,
                fadeIn: 0
            },
            text: {
                enabled: false,
                text: 'Текст',
                fontSize: 16,
                font: 'assets/content/ui/fonts/robotocondensed-regular.ttf',
                align: 'MiddleCenter',
                color: '1 1 1 1',
                verticalOverflow: 'Truncate',
                fadeIn: 0
            },
            button: {
                enabled: false,
                color: '0.204 0.596 0.859 1',
                command: '',
                close: '',
                sprite: 'assets/content/ui/ui.background.rounded.png',
                material: '',
                imageType: 'Sliced',
                normalColor: '0.204 0.596 0.859 1',
                highlightedColor: '0.28 0.68 0.94 1',
                pressedColor: '0.14 0.44 0.68 1',
                selectedColor: '',
                disabledColor: '0.25 0.25 0.28 0.5',
                colorMultiplier: 1,
                fadeDuration: 0.1,
                interactable: true,
                fadeIn: 0,
                switchTarget: '',
                tabGroup: ''
            },
            input: {
                enabled: false,
                text: '',
                fontSize: 14,
                font: 'assets/content/ui/fonts/robotocondensed-regular.ttf',
                align: 'MiddleLeft',
                color: '1 1 1 1',
                charsLimit: 128,
                command: 'plugin.input',
                lineType: 'SingleLine',
                readOnly: false,
                isPassword: false,
                needsKeyboard: true,
                hudMenuInput: false,
                autofocus: false,
                placeholderId: '',
                interactable: true,
                fadeIn: 0
            },
            countdown: {
                enabled: false,
                startTime: 60,
                endTime: 0,
                step: -1,
                interval: 1,
                timerFormat: 'MinutesSeconds',
                numberFormat: '',
                destroyIfDone: false,
                command: 'plugin.timer.done',
                fadeIn: 0
            },
            scrollView: {
                enabled: false,
                contentHeight: 600,
                contentWidth: 0,
                horizontal: false,
                vertical: true,
                movementType: 'Elastic',
                elasticity: 0.1,
                inertia: true,
                decelerationRate: 0.135,
                scrollSensitivity: 30,
                scrollbarSize: 5,
                handleColor: '0.55 0.58 0.65 0.65',
                highlightColor: '0.85 0.88 0.95 0.85',
                pressedColor: '0.35 0.38 0.45 0.9',
                trackColor: '0 0 0 0.25',
                autoHide: false
            },
            layoutGroup: {
                enabled: false,
                mode: 'Horizontal', // Horizontal | Vertical | Grid
                spacing: 8,
                gridSpacing: '8 8',
                cellSize: '120 120',
                padding: '10 10 10 10',
                childAlignment: 'MiddleLeft',
                childControlWidth: true,
                childControlHeight: true,
                childForceExpandWidth: false,
                childForceExpandHeight: true,
                startCorner: 'UpperLeft',
                startAxis: 'Horizontal',
                constraint: 'FixedColumnCount',
                constraintCount: 4
            },
            modifiers: {
                outline: { enabled: false, color: '0 0 0 1', distance: '1 -1', useGraphicAlpha: false },
                tooltip: { enabled: false, text: 'Подсказка', tooltipType: 'Default', offset: '0 10', useCentre: true, delay: 'Short', position: 'Auto' },
                mask: { enabled: false, showMaskGraphic: false },
                canvasGroup: { enabled: false, alpha: 1, blocksRaycasts: true, interactable: true, fade: '' },
                contentSizeFitter: { enabled: false, horizontalFit: 'PreferredSize', verticalFit: 'PreferredSize' },
                layoutElement: { enabled: false, preferredWidth: -1, preferredHeight: -1, minWidth: -1, minHeight: -1, flexibleWidth: -1, flexibleHeight: -1, ignoreLayout: false },
                draggable: { enabled: false, limitToParent: true, maxDistance: 0, allowSwapping: false, dropAnywhere: false, dragAlpha: 0.6, keepOnTop: true, positionRpc: 'NormalizedScreen', filter: '', parentPadding: '0 0 0 0', anchorOffset: '0 0', moveToAnchor: false, rebuildAnchor: false },
                slot: { enabled: false, filter: '' }
            },
            children: []
        };

        switch (kind) {
            case 'panel':
                base.image.enabled = true;
                base.rect.offsetMin = '-220 -150';
                base.rect.offsetMax = '220 150';
                break;
            case 'button':
                base.button.enabled = true;
                base.text.enabled = true;
                base.text.text = 'Кнопка';
                base.text.font = 'assets/content/ui/fonts/robotocondensed-bold.ttf';
                base.text.fontSize = 14;
                base.rect.offsetMin = '-90 -22';
                base.rect.offsetMax = '90 22';
                break;
            case 'label':
                base.text.enabled = true;
                base.text.text = 'Заголовок меню';
                base.text.fontSize = 20;
                base.text.font = 'assets/content/ui/fonts/robotocondensed-bold.ttf';
                base.rect.offsetMin = '-140 -20';
                base.rect.offsetMax = '140 20';
                break;
            case 'image':
                base.image.enabled = true;
                base.image.color = '1 1 1 1';
                base.image.sprite = 'assets/content/ui/ui.background.rounded.png';
                base.image.imageType = 'Sliced';
                base.rect.offsetMin = '-64 -64';
                base.rect.offsetMax = '64 64';
                break;
            case 'rawimage':
                base.rawImage.enabled = true;
                base.rawImage.url = 'https://files.facepunch.com/rust/item/rifle.ak_512.png';
                base.rect.offsetMin = '-64 -64';
                base.rect.offsetMax = '64 64';
                break;
            case 'itemicon':
                base.itemIcon.enabled = true;
                base.rect.offsetMin = '-48 -48';
                base.rect.offsetMax = '48 48';
                break;
            case 'input':
                base.image.enabled = true;
                base.image.color = '0.08 0.09 0.11 0.95';
                base.image.sprite = 'assets/content/ui/ui.background.rounded.png';
                base.image.imageType = 'Sliced';
                base.input.enabled = true;
                base.input.text = 'Введите текст...';
                base.rect.offsetMin = '-140 -20';
                base.rect.offsetMax = '140 20';
                break;
            case 'countdown':
                base.text.enabled = true;
                base.text.text = '01:00';
                base.text.fontSize = 18;
                base.text.font = 'assets/content/ui/fonts/droidsansmono.ttf';
                base.text.color = '0.95 0.77 0.20 1';
                base.countdown.enabled = true;
                base.rect.offsetMin = '-70 -18';
                base.rect.offsetMax = '70 18';
                break;
            case 'scrollview':
                base.image.enabled = true;
                base.image.color = '0.08 0.09 0.11 0.75';
                base.scrollView.enabled = true;
                base.modifiers.mask.enabled = true;
                base.rect.offsetMin = '-180 -140';
                base.rect.offsetMax = '180 140';
                break;
            case 'hlayout':
                base.layoutGroup.enabled = true;
                base.layoutGroup.mode = 'Horizontal';
                base.image.enabled = true;
                base.image.color = '0.12 0.13 0.16 0.45';
                base.rect.offsetMin = '-200 -36';
                base.rect.offsetMax = '200 36';
                break;
            case 'vlayout':
                base.layoutGroup.enabled = true;
                base.layoutGroup.mode = 'Vertical';
                base.layoutGroup.childAlignment = 'UpperCenter';
                base.layoutGroup.childForceExpandWidth = true;
                base.layoutGroup.childForceExpandHeight = false;
                base.image.enabled = true;
                base.image.color = '0.12 0.13 0.16 0.45';
                base.rect.offsetMin = '-140 -160';
                base.rect.offsetMax = '140 160';
                break;
            case 'gridlayout':
                base.layoutGroup.enabled = true;
                base.layoutGroup.mode = 'Grid';
                base.layoutGroup.childAlignment = 'UpperLeft';
                base.image.enabled = true;
                base.image.color = '0.12 0.13 0.16 0.45';
                base.rect.offsetMin = '-220 -150';
                base.rect.offsetMax = '220 150';
                break;
        }

        return deepMerge(base, overrides);
    }

    function defaultNameForKind(kind) {
        const map = {
            panel: 'Panel',
            button: 'Button',
            label: 'Label',
            image: 'SpriteImage',
            rawimage: 'RawImage',
            itemicon: 'ItemIcon',
            input: 'InputField',
            countdown: 'Countdown',
            scrollview: 'ScrollView',
            hlayout: 'HorizontalRow',
            vlayout: 'VerticalStack',
            gridlayout: 'GridContainer'
        };
        return map[kind] || 'Element';
    }

    function deepMerge(target, src) {
        if (!src || typeof src !== 'object') return target;
        for (const k of Object.keys(src)) {
            if (Array.isArray(src[k])) {
                target[k] = src[k];
            } else if (src[k] && typeof src[k] === 'object' && target[k] && typeof target[k] === 'object') {
                deepMerge(target[k], src[k]);
            } else {
                target[k] = src[k];
            }
        }
        return target;
    }

    function cloneNode(node, newIds = true) {
        const copy = JSON.parse(JSON.stringify(node));
        if (newIds) {
            const reassign = (n) => {
                n.id = genId(n.kind);
                if (Array.isArray(n.children)) n.children.forEach(reassign);
            };
            reassign(copy);
        }
        return copy;
    }

    function findNode(nodes, id) {
        for (const n of nodes) {
            if (n.id === id) return n;
            if (n.children && n.children.length) {
                const found = findNode(n.children, id);
                if (found) return found;
            }
        }
        return null;
    }

    function findParent(nodes, id, parent = null) {
        for (const n of nodes) {
            if (n.id === id) return parent;
            if (n.children && n.children.length) {
                const found = findParent(n.children, id, n);
                if (found !== undefined) return found;
            }
        }
        return undefined;
    }

    function findRootOf(nodes, id) {
        for (const root of nodes) {
            if (root.id === id) return root;
            if (root.children && findNode(root.children, id)) return root;
        }
        return nodes[0] || null;
    }

    function removeNode(nodes, id) {
        const idx = nodes.findIndex(n => n.id === id);
        if (idx !== -1) return nodes.splice(idx, 1)[0];
        for (const n of nodes) {
            if (n.children && n.children.length) {
                const removed = removeNode(n.children, id);
                if (removed) return removed;
            }
        }
        return null;
    }

    function flattenNodes(nodes, depth = 0, parent = null, out = []) {
        for (const n of nodes) {
            out.push({ node: n, depth, parent });
            if (n.children && n.children.length) {
                flattenNodes(n.children, depth + 1, n, out);
            }
        }
        return out;
    }

    // Built-in professional starter templates
    function createTemplate(templateKey) {
        if (templateKey === 'shop') {
            const root = createNode('panel', {
                name: 'ShopMain',
                layer: 'Overlay',
                cursorEnabled: true,
                fadeOut: 0.2,
                rect: { anchorMin: '0.5 0.5', anchorMax: '0.5 0.5', offsetMin: '-460 -290', offsetMax: '460 290', rotation: 0, pivot: '0.5 0.5', setParent: '', setTransformIndex: 0 },
                image: { enabled: true, color: '0.08 0.09 0.11 0.94', material: 'assets/content/ui/uibackgroundblur-ingamemenu.mat', sprite: 'assets/content/ui/ui.background.rounded.png', imageType: 'Sliced', slice: '8 8 8 8', fillCenter: true, ppuMultiplier: 1, fadeIn: 0.15 }
            });
            const header = createNode('panel', {
                name: 'Header',
                rect: { anchorMin: '0 1', anchorMax: '1 1', offsetMin: '0 -60', offsetMax: '0 0', rotation: 0, pivot: '0.5 0.5', setParent: '', setTransformIndex: 0 },
                image: { enabled: true, color: '0.12 0.14 0.18 0.96', sprite: '', material: '', imageType: 'Simple', slice: '', fillCenter: true, ppuMultiplier: 1, fadeIn: 0 }
            });
            header.children.push(createNode('panel', {
                name: 'HeaderDivider',
                rect: { anchorMin: '0 0', anchorMax: '1 0', offsetMin: '0 0', offsetMax: '0 2', rotation: 0, pivot: '0.5 0.5', setParent: '', setTransformIndex: 0 },
                image: { enabled: true, color: '0.80 0.28 0.20 0.90', sprite: '', material: '', imageType: 'Simple', slice: '', fillCenter: true, ppuMultiplier: 1, fadeIn: 0 }
            }));
            header.children.push(createNode('label', {
                name: 'Title',
                rect: { anchorMin: '0 0', anchorMax: '0.58 1', offsetMin: '22 0', offsetMax: '0 0', rotation: 0, pivot: '0.5 0.5', setParent: '', setTransformIndex: 0 },
                text: { enabled: true, text: 'МАГАЗИН СЕРВЕРА  <color=#cd4632>RUST X2</color>', fontSize: 20, font: 'assets/content/ui/fonts/robotocondensed-bold.ttf', align: 'MiddleLeft', color: '1 1 1 1', verticalOverflow: 'Truncate', fadeIn: 0 }
            }));
            const balPill = createNode('panel', {
                name: 'BalanceBox',
                rect: { anchorMin: '1 0.5', anchorMax: '1 0.5', offsetMin: '-218 -17', offsetMax: '-60 17', rotation: 0, pivot: '0.5 0.5', setParent: '', setTransformIndex: 0 },
                image: { enabled: true, color: '0.07 0.08 0.10 0.88', sprite: 'assets/content/ui/ui.background.rounded.png', material: '', imageType: 'Sliced', slice: '6 6 6 6', fillCenter: true, ppuMultiplier: 1, fadeIn: 0 }
            });
            balPill.children.push(createNode('label', {
                name: 'BalanceLabel',
                rect: { anchorMin: '0 0', anchorMax: '1 1', offsetMin: '10 0', offsetMax: '-10 0', rotation: 0, pivot: '0.5 0.5', setParent: '', setTransformIndex: 0 },
                text: { enabled: true, text: 'Баланс: <color=#f2c433>1,250 ₽</color>', fontSize: 14, font: 'assets/content/ui/fonts/robotocondensed-bold.ttf', align: 'MiddleCenter', color: '0.90 0.92 0.96 1', verticalOverflow: 'Truncate', fadeIn: 0 }
            }));
            header.children.push(balPill);
            header.children.push(createNode('button', {
                name: 'CloseBtn',
                rect: { anchorMin: '1 0.5', anchorMax: '1 0.5', offsetMin: '-48 -17', offsetMax: '-14 17', rotation: 0, pivot: '0.5 0.5', setParent: '', setTransformIndex: 0 },
                button: { enabled: true, color: '0.80 0.28 0.20 0.92', command: '', close: 'ShopMain', sprite: 'assets/content/ui/ui.background.rounded.png', material: '', imageType: 'Sliced', normalColor: '0.80 0.28 0.20 0.92', highlightedColor: '0.94 0.34 0.25 1', pressedColor: '0.62 0.18 0.12 1', selectedColor: '', disabledColor: '0.3 0.3 0.3 0.5', colorMultiplier: 1, fadeDuration: 0.1, interactable: true, fadeIn: 0 },
                text: { enabled: true, text: '×', fontSize: 20, font: 'assets/content/ui/fonts/robotocondensed-bold.ttf', align: 'MiddleCenter', color: '1 1 1 1', verticalOverflow: 'Truncate', fadeIn: 0 }
            }));

            const tabs = createNode('hlayout', {
                name: 'CategoryTabs',
                rect: { anchorMin: '0 1', anchorMax: '1 1', offsetMin: '20 -114', offsetMax: '-20 -74', rotation: 0, pivot: '0.5 0.5', setParent: '', setTransformIndex: 0 },
                image: { enabled: false, color: '0 0 0 0', sprite: '', material: '', imageType: 'Simple', slice: '', fillCenter: true, ppuMultiplier: 1, fadeIn: 0 },
                layoutGroup: { enabled: true, mode: 'Horizontal', spacing: 10, gridSpacing: '10 10', cellSize: '120 120', padding: '0 0 0 0', childAlignment: 'MiddleLeft', childControlWidth: true, childControlHeight: true, childForceExpandWidth: true, childForceExpandHeight: true, startCorner: 'UpperLeft', startAxis: 'Horizontal', constraint: 'FixedColumnCount', constraintCount: 4 }
            });
            ['Оружие', 'Ресурсы', 'Медицина', 'Взрывчатка'].forEach((cat, i) => {
                const isActive = i === 0;
                tabs.children.push(createNode('button', {
                    name: `Tab_${i + 1}`,
                    button: {
                        enabled: true,
                        color: isActive ? '0.80 0.28 0.20 1' : '0.15 0.17 0.21 0.95',
                        command: `shop.cat ${i}`,
                        close: '',
                        sprite: 'assets/content/ui/ui.background.rounded.png',
                        material: '',
                        imageType: 'Sliced',
                        normalColor: '0.15 0.17 0.21 0.95',
                        highlightedColor: '0.24 0.27 0.34 1',
                        pressedColor: '0.62 0.18 0.12 1',
                        selectedColor: '0.80 0.28 0.20 1',
                        disabledColor: '0.2 0.2 0.2 0.5',
                        colorMultiplier: 1,
                        fadeDuration: 0.1,
                        interactable: true,
                        fadeIn: 0,
                        switchTarget: `ItemsGrid_${i}`,
                        tabGroup: 'shop_tabs'
                    },
                    text: { enabled: true, text: cat, fontSize: 14, font: 'assets/content/ui/fonts/robotocondensed-bold.ttf', align: 'MiddleCenter', color: '1 1 1 1', verticalOverflow: 'Truncate', fadeIn: 0 }
                }));
            });

            const categories = [
                [
                    { name: 'Штурмовая винтовка', shortname: 'rifle.ak', id: 1545779598, price: '250 ₽' },
                    { name: 'LR-300', shortname: 'rifle.lr300', id: -1812555177, price: '320 ₽' },
                    { name: 'Снайперская L96', shortname: 'rifle.l96', id: -778367295, price: '490 ₽' },
                    { name: 'Дробовик SPAS-12', shortname: 'shotgun.spas12', id: -41440462, price: '190 ₽' },
                    { name: 'Томпсон', shortname: 'smg.thompson', id: -1758372725, price: '140 ₽' },
                    { name: 'MP5A4', shortname: 'smg.mp5', id: 1318558775, price: '175 ₽' },
                    { name: 'Винтовка Bolt', shortname: 'rifle.bolt', id: 1588298435, price: '290 ₽' },
                    { name: 'Револьвер Python', shortname: 'pistol.python', id: 1373971859, price: '110 ₽' }
                ],
                [
                    { name: 'Дерево x5000', shortname: 'wood', id: -151838493, price: '45 ₽' },
                    { name: 'Камень x5000', shortname: 'stones', id: -2099697608, price: '60 ₽' },
                    { name: 'Железная руда x2500', shortname: 'metal.ore', id: -4031221, price: '95 ₽' },
                    { name: 'Серная руда x1500', shortname: 'sulfur.ore', id: -1157596551, price: '140 ₽' },
                    { name: 'МВК x250', shortname: 'metal.refined', id: 317398316, price: '180 ₽' },
                    { name: 'Металлолом x1000', shortname: 'scrap', id: -932201673, price: '150 ₽' },
                    { name: 'Топливо x500', shortname: 'lowgradefuel', id: -946369541, price: '85 ₽' },
                    { name: 'Уголь x2500', shortname: 'charcoal', id: -1938052175, price: '70 ₽' }
                ],
                [
                    { name: 'Мед. шприц x5', shortname: 'syringe.medical', id: 1079279582, price: '95 ₽' },
                    { name: 'Большая аптечка x2', shortname: 'largemedkit', id: 254522515, price: '120 ₽' },
                    { name: 'Бинты x10', shortname: 'bandage', id: -2072273936, price: '30 ₽' },
                    { name: 'Антирад таблетки', shortname: 'antiradpills', id: -1432674913, price: '40 ₽' },
                    { name: 'Чай на лечение', shortname: 'healingtea.pure', id: -1677315902, price: '160 ₽' },
                    { name: 'Чай на добычу', shortname: 'oretea.pure', id: 1729374708, price: '210 ₽' },
                    { name: 'Яблоки x10', shortname: 'apple', id: 1548091822, price: '25 ₽' },
                    { name: 'Тыква x10', shortname: 'pumpkin', id: -567909622, price: '35 ₽' }
                ],
                [
                    { name: 'Взрывчатка C4', shortname: 'explosive.timed', id: 1248356124, price: '500 ₽' },
                    { name: 'Ракета (Basic)', shortname: 'ammo.rocket.basic', id: -742865266, price: '380 ₽' },
                    { name: 'Бобовая связка (Satchel)', shortname: 'explosive.satchel', id: -1878475007, price: '240 ₽' },
                    { name: 'Бобовка (Beancan)', shortname: 'grenade.beancan', id: 1840822026, price: '80 ₽' },
                    { name: 'Разрывные 5.56 x64', shortname: 'ammo.rifle.explosive', id: -1321651331, price: '290 ₽' },
                    { name: 'Скоростная ракета', shortname: 'ammo.rocket.hv', id: -1841918730, price: '190 ₽' },
                    { name: 'Граната F1 x4', shortname: 'grenade.f1', id: 143803535, price: '110 ₽' },
                    { name: 'Сигнальная шашка', shortname: 'supply.signal', id: 1397052267, price: '450 ₽' }
                ]
            ];

            const catGrids = categories.map((sampleItems, catIdx) => {
                // 880 x 432 container -> 4 cols * 211 + 3 * 12 = 880; 2 rows * 210 + 1 * 12 = 432
                const grid = createNode('gridlayout', {
                    name: `ItemsGrid_${catIdx}`,
                    activeSelf: catIdx === 0 ? true : false,
                    rect: { anchorMin: '0 0', anchorMax: '1 1', offsetMin: '20 20', offsetMax: '-20 -128', rotation: 0, pivot: '0.5 0.5', setParent: '', setTransformIndex: 0 },
                    image: { enabled: false, color: '0 0 0 0', sprite: '', material: '', imageType: 'Simple', slice: '', fillCenter: true, ppuMultiplier: 1, fadeIn: 0 },
                    layoutGroup: { enabled: true, mode: 'Grid', spacing: 12, gridSpacing: '12 12', cellSize: '211 210', padding: '0 0 0 0', childAlignment: 'UpperLeft', childControlWidth: false, childControlHeight: false, childForceExpandWidth: false, childForceExpandHeight: false, startCorner: 'UpperLeft', startAxis: 'Horizontal', constraint: 'FixedColumnCount', constraintCount: 4 }
                });

                sampleItems.forEach((it, idx) => {
                    const card = createNode('panel', {
                        name: `ItemCard_${catIdx}_${idx + 1}`,
                        image: { enabled: true, color: '0.13 0.15 0.19 0.96', sprite: 'assets/content/ui/ui.background.rounded.png', material: '', imageType: 'Sliced', slice: '6 6 6 6', fillCenter: true, ppuMultiplier: 1, fadeIn: 0 }
                    });
                    const priceBadge = createNode('panel', {
                        name: `PriceBadge_${catIdx}_${idx + 1}`,
                        rect: { anchorMin: '1 1', anchorMax: '1 1', offsetMin: '-76 -30', offsetMax: '-10 -10', rotation: 0, pivot: '0.5 0.5', setParent: '', setTransformIndex: 0 },
                        image: { enabled: true, color: '0.08 0.09 0.11 0.90', sprite: 'assets/content/ui/ui.background.rounded.png', material: '', imageType: 'Sliced', slice: '4 4 4 4', fillCenter: true, ppuMultiplier: 1, fadeIn: 0 }
                    });
                    priceBadge.children.push(createNode('label', {
                        name: `Price_${catIdx}_${idx + 1}`,
                        rect: { anchorMin: '0 0', anchorMax: '1 1', offsetMin: '0 0', offsetMax: '0 0', rotation: 0, pivot: '0.5 0.5', setParent: '', setTransformIndex: 0 },
                        text: { enabled: true, text: it.price, fontSize: 12, font: 'assets/content/ui/fonts/robotocondensed-bold.ttf', align: 'MiddleCenter', color: '0.95 0.77 0.20 1', verticalOverflow: 'Truncate', fadeIn: 0 }
                    }));
                    card.children.push(priceBadge);
                    card.children.push(createNode('itemicon', {
                        name: `Icon_${catIdx}_${it.shortname}`,
                        rect: { anchorMin: '0.5 1', anchorMax: '0.5 1', offsetMin: '-44 -120', offsetMax: '44 -32', rotation: 0, pivot: '0.5 0.5', setParent: '', setTransformIndex: 0 },
                        itemIcon: { enabled: true, itemId: it.id, shortname: it.shortname, skinId: 0, color: '1 1 1 1', ppuMultiplier: 1, fadeIn: 0 }
                    }));
                    card.children.push(createNode('label', {
                        name: `ItemName_${catIdx}_${idx + 1}`,
                        rect: { anchorMin: '0 0', anchorMax: '1 0', offsetMin: '10 48', offsetMax: '-10 76', rotation: 0, pivot: '0.5 0.5', setParent: '', setTransformIndex: 0 },
                        text: { enabled: true, text: it.name, fontSize: 13, font: 'assets/content/ui/fonts/robotocondensed-bold.ttf', align: 'MiddleCenter', color: '0.95 0.96 0.98 1', verticalOverflow: 'Truncate', fadeIn: 0 }
                    }));
                    const buyBtn = createNode('button', {
                        name: `BuyBtn_${catIdx}_${idx + 1}`,
                        rect: { anchorMin: '0 0', anchorMax: '1 0', offsetMin: '10 10', offsetMax: '-10 42', rotation: 0, pivot: '0.5 0.5', setParent: '', setTransformIndex: 0 },
                        button: { enabled: true, color: '0.55 0.78 0.24 1', command: `shop.buy ${it.shortname}`, close: '', sprite: 'assets/content/ui/ui.background.rounded.png', material: '', imageType: 'Sliced', normalColor: '0.55 0.78 0.24 1', highlightedColor: '0.64 0.87 0.32 1', pressedColor: '0.42 0.62 0.16 1', selectedColor: '', disabledColor: '0.3 0.3 0.3 0.5', colorMultiplier: 1, fadeDuration: 0.1, interactable: true, fadeIn: 0, switchTarget: '', tabGroup: '' },
                        text: { enabled: true, text: 'Купить', fontSize: 13, font: 'assets/content/ui/fonts/robotocondensed-bold.ttf', align: 'MiddleCenter', color: '0.08 0.10 0.06 1', verticalOverflow: 'Truncate', fadeIn: 0 }
                    });
                    buyBtn.modifiers.tooltip = { enabled: true, text: `Купить ${it.name} за ${it.price}`, tooltipType: 'Default', offset: '0 10', useCentre: true, delay: 'Short', position: 'Auto' };
                    card.children.push(buyBtn);
                    grid.children.push(card);
                });

                return grid;
            });

            root.children.push(header, tabs, ...catGrids);
            return [root];
        }

        if (templateKey === 'hud') {
            const hud = createNode('panel', {
                name: 'RaidHudWidget',
                layer: 'Hud',
                cursorEnabled: false,
                rect: { anchorMin: '1 1', anchorMax: '1 1', offsetMin: '-290 -106', offsetMax: '-18 -18', rotation: 0, pivot: '0.5 0.5', setParent: '', setTransformIndex: 0 },
                image: { enabled: true, color: '0.08 0.09 0.12 0.86', material: 'assets/content/ui/uibackgroundblur.mat', sprite: 'assets/content/ui/ui.background.rounded.png', imageType: 'Sliced', slice: '6 6 6 6', fillCenter: true, ppuMultiplier: 1, fadeIn: 0.2 }
            });
            hud.children.push(createNode('panel', {
                name: 'AccentStripe',
                rect: { anchorMin: '0 0', anchorMax: '0 1', offsetMin: '0 0', offsetMax: '4 0', rotation: 0, pivot: '0.5 0.5', setParent: '', setTransformIndex: 0 },
                image: { enabled: true, color: '0.80 0.28 0.20 1', sprite: '', material: '', imageType: 'Simple', slice: '', fillCenter: true, ppuMultiplier: 1, fadeIn: 0 }
            }));
            hud.children.push(createNode('label', {
                name: 'StatusTitle',
                rect: { anchorMin: '0 1', anchorMax: '1 1', offsetMin: '16 -34', offsetMax: '-12 -8', rotation: 0, pivot: '0.5 0.5', setParent: '', setTransformIndex: 0 },
                text: { enabled: true, text: 'РЕЙД-БЛОК АКТИВЕН', fontSize: 14, font: 'assets/content/ui/fonts/robotocondensed-bold.ttf', align: 'MiddleLeft', color: '0.95 0.38 0.30 1', verticalOverflow: 'Truncate', fadeIn: 0 }
            }));
            hud.children.push(createNode('label', {
                name: 'StatusDesc',
                rect: { anchorMin: '0 0', anchorMax: '0.62 1', offsetMin: '16 12', offsetMax: '0 -36', rotation: 0, pivot: '0.5 0.5', setParent: '', setTransformIndex: 0 },
                text: { enabled: true, text: 'Телепорт и трейд\nвременно недоступны', fontSize: 12, font: 'assets/content/ui/fonts/robotocondensed-regular.ttf', align: 'MiddleLeft', color: '0.78 0.80 0.84 1', verticalOverflow: 'Overflow', fadeIn: 0 }
            }));
            hud.children.push(createNode('countdown', {
                name: 'RaidTimer',
                rect: { anchorMin: '0.62 0', anchorMax: '1 1', offsetMin: '0 12', offsetMax: '-14 -36', rotation: 0, pivot: '0.5 0.5', setParent: '', setTransformIndex: 0 },
                text: { enabled: true, text: '03:00', fontSize: 22, font: 'assets/content/ui/fonts/droidsansmono.ttf', align: 'MiddleRight', color: '1 1 1 1', verticalOverflow: 'Truncate', fadeIn: 0 },
                countdown: { enabled: true, startTime: 180, endTime: 0, step: -1, interval: 1, timerFormat: 'MinutesSeconds', numberFormat: '', destroyIfDone: true, command: 'raidblock.end', fadeIn: 0 }
            }));
            return [hud];
        }

        if (templateKey === 'menu') {
            const root = createNode('panel', {
                name: 'InfoMenuPanel',
                layer: 'Overlay',
                cursorEnabled: true,
                keyboardEnabled: true,
                rect: { anchorMin: '0.5 0.5', anchorMax: '0.5 0.5', offsetMin: '-360 -230', offsetMax: '360 230', rotation: 0, pivot: '0.5 0.5', setParent: '', setTransformIndex: 0 },
                image: { enabled: true, color: '0.10 0.11 0.14 0.95', material: 'assets/content/ui/uibackgroundblur-ingamemenu.mat', sprite: 'assets/content/ui/ui.background.rounded.png', imageType: 'Sliced', slice: '8 8 8 8', fillCenter: true, ppuMultiplier: 1, fadeIn: 0.15 }
            });
            root.children.push(createNode('label', {
                name: 'HeaderTitle',
                rect: { anchorMin: '0 1', anchorMax: '1 1', offsetMin: '22 -54', offsetMax: '-64 -10', rotation: 0, pivot: '0.5 0.5', setParent: '', setTransformIndex: 0 },
                text: { enabled: true, text: 'ПРАВИЛА И ПРОМОКОД', fontSize: 20, font: 'assets/content/ui/fonts/robotocondensed-bold.ttf', align: 'MiddleLeft', color: '1 1 1 1', verticalOverflow: 'Truncate', fadeIn: 0 }
            }));
            root.children.push(createNode('button', {
                name: 'CloseBtn',
                rect: { anchorMin: '1 1', anchorMax: '1 1', offsetMin: '-46 -46', offsetMax: '-14 -14', rotation: 0, pivot: '0.5 0.5', setParent: '', setTransformIndex: 0 },
                button: { enabled: true, color: '0.80 0.28 0.20 0.90', command: '', close: 'InfoMenuPanel', sprite: 'assets/content/ui/ui.background.rounded.png', material: '', imageType: 'Sliced', normalColor: '0.80 0.28 0.20 0.90', highlightedColor: '0.94 0.34 0.26 1', pressedColor: '0.6 0.18 0.12 1', selectedColor: '', disabledColor: '0.2 0.2 0.2 0.5', colorMultiplier: 1, fadeDuration: 0.1, interactable: true, fadeIn: 0 },
                text: { enabled: true, text: '×', fontSize: 18, font: 'assets/content/ui/fonts/robotocondensed-bold.ttf', align: 'MiddleCenter', color: '1 1 1 1', verticalOverflow: 'Truncate', fadeIn: 0 }
            }));
            const scroll = createNode('scrollview', {
                name: 'RulesScroll',
                rect: { anchorMin: '0 0', anchorMax: '1 1', offsetMin: '20 72', offsetMax: '-20 -64', rotation: 0, pivot: '0.5 0.5', setParent: '', setTransformIndex: 0 },
                image: { enabled: true, color: '0.07 0.08 0.10 0.75', sprite: 'assets/content/ui/ui.background.rounded.png', material: '', imageType: 'Sliced', slice: '4 4 4 4', fillCenter: true, ppuMultiplier: 1, fadeIn: 0 },
                scrollView: { enabled: true, contentHeight: 420, contentWidth: 0, horizontal: false, vertical: true, movementType: 'Elastic', elasticity: 0.1, inertia: true, decelerationRate: 0.135, scrollSensitivity: 30, scrollbarSize: 5, handleColor: '0.35 0.65 0.90 0.8', highlightColor: '0.5 0.8 1 1', pressedColor: '0.2 0.5 0.8 1', trackColor: '0 0 0 0.25', autoHide: false }
            });
            ['1. Запрещено использование стороннего ПО и макросов.', '2. Максимальный размер команды на сервере — 3 игрока.', '3. Уважайте других игроков в глобальном чате.', '4. Введите промокод START в поле ниже для бонуса!'].forEach((line, idx) => {
                scroll.children.push(createNode('label', {
                    name: `RuleLine_${idx + 1}`,
                    rect: { anchorMin: '0 1', anchorMax: '1 1', offsetMin: `14 ${-48 * (idx + 1)}`, offsetMax: `-14 ${-48 * idx - 8}`, rotation: 0, pivot: '0.5 0.5', setParent: '', setTransformIndex: 0 },
                    text: { enabled: true, text: line, fontSize: 14, font: 'assets/content/ui/fonts/robotocondensed-regular.ttf', align: 'MiddleLeft', color: '0.88 0.90 0.94 1', verticalOverflow: 'Overflow', fadeIn: 0 }
                }));
            });
            const promoInput = createNode('input', {
                name: 'PromoInput',
                rect: { anchorMin: '0 0', anchorMax: '0.72 0', offsetMin: '20 18', offsetMax: '-10 56', rotation: 0, pivot: '0.5 0.5', setParent: '', setTransformIndex: 0 },
                input: { enabled: true, text: 'START2026', fontSize: 14, font: 'assets/content/ui/fonts/robotocondensed-regular.ttf', align: 'MiddleLeft', color: '1 1 1 1', charsLimit: 24, command: 'promo.apply', lineType: 'SingleLine', readOnly: false, isPassword: false, needsKeyboard: true, hudMenuInput: false, autofocus: false, placeholderId: '', interactable: true, fadeIn: 0 }
            });
            const applyBtn = createNode('button', {
                name: 'ApplyPromoBtn',
                rect: { anchorMin: '0.72 0', anchorMax: '1 0', offsetMin: '0 18', offsetMax: '-20 56', rotation: 0, pivot: '0.5 0.5', setParent: '', setTransformIndex: 0 },
                button: { enabled: true, color: '0.204 0.596 0.859 1', command: 'promo.submit', close: '', sprite: 'assets/content/ui/ui.background.rounded.png', material: '', imageType: 'Sliced', normalColor: '0.204 0.596 0.859 1', highlightedColor: '0.30 0.68 0.95 1', pressedColor: '0.14 0.44 0.68 1', selectedColor: '', disabledColor: '0.2 0.2 0.2 0.5', colorMultiplier: 1, fadeDuration: 0.1, interactable: true, fadeIn: 0 },
                text: { enabled: true, text: 'Активировать', fontSize: 14, font: 'assets/content/ui/fonts/robotocondensed-bold.ttf', align: 'MiddleCenter', color: '1 1 1 1', verticalOverflow: 'Truncate', fadeIn: 0 }
            });
            root.children.push(scroll, promoInput, applyBtn);
            return [root];
        }

        // Default blank panel
        return [createNode('panel', {
            name: 'MainPanel',
            layer: 'Overlay',
            cursorEnabled: true,
            rect: { anchorMin: '0.5 0.5', anchorMax: '0.5 0.5', offsetMin: '-320 -200', offsetMax: '320 200', rotation: 0, pivot: '0.5 0.5', setParent: '', setTransformIndex: 0 },
            image: { enabled: true, color: '0.10 0.11 0.13 0.94', material: 'assets/content/ui/uibackgroundblur.mat', sprite: 'assets/content/ui/ui.background.rounded.png', imageType: 'Sliced', slice: '8 8 8 8', fillCenter: true, ppuMultiplier: 1, fadeIn: 0.15 }
        })];
    }

    // Import standard Rust CUI JSON (CuiHelper.FromJson array) into visual tree
    function importFromRustJson(jsonText) {
        const arr = JSON.parse(jsonText);
        if (!Array.isArray(arr)) throw new Error('Ожидается JSON-массив элементов CuiElement[]');

        const byName = new Map();
        const roots = [];

        for (const el of arr) {
            const comps = Array.isArray(el.components) ? el.components : [];
            const rectC = comps.find(c => c.type === 'RectTransform') || {};
            const imgC = comps.find(c => c.type === 'UnityEngine.UI.Image');
            const rawC = comps.find(c => c.type === 'UnityEngine.UI.RawImage');
            const txtC = comps.find(c => c.type === 'UnityEngine.UI.Text');
            const btnC = comps.find(c => c.type === 'UnityEngine.UI.Button');
            const inpC = comps.find(c => c.type === 'UnityEngine.UI.InputField');
            const cntC = comps.find(c => c.type === 'Countdown');
            const scrC = comps.find(c => c.type === 'UnityEngine.UI.ScrollView');
            const hlgC = comps.find(c => c.type === 'UnityEngine.UI.HorizontalLayoutGroup');
            const vlgC = comps.find(c => c.type === 'UnityEngine.UI.VerticalLayoutGroup');
            const glgC = comps.find(c => c.type === 'UnityEngine.UI.GridLayoutGroup');
            const outC = comps.find(c => c.type === 'UnityEngine.UI.Outline');
            const tipC = comps.find(c => c.type === 'Tooltip');
            const mskC = comps.find(c => c.type === 'UnityEngine.UI.Mask');
            const cgC  = comps.find(c => c.type === 'UnityEngine.UI.CanvasGroup');
            const csfC = comps.find(c => c.type === 'UnityEngine.UI.ContentSizeFitter');
            const leC  = comps.find(c => c.type === 'UnityEngine.UI.LayoutElement');
            const drgC = comps.find(c => c.type === 'Draggable');
            const sltC = comps.find(c => c.type === 'Slot');
            const curC = comps.find(c => c.type === 'NeedsCursor');
            const kbdC = comps.find(c => c.type === 'NeedsKeyboard');

            let kind = 'panel';
            if (scrC) kind = 'scrollview';
            else if (hlgC) kind = 'hlayout';
            else if (vlgC) kind = 'vlayout';
            else if (glgC) kind = 'gridlayout';
            else if (btnC) kind = 'button';
            else if (inpC) kind = 'input';
            else if (cntC) kind = 'countdown';
            else if (imgC && Number(imgC.itemid)) kind = 'itemicon';
            else if (rawC) kind = 'rawimage';
            else if (txtC && !imgC) kind = 'label';

            const node = createNode(kind, {
                name: el.name || genId('Cui'),
                layer: ['Overlay', 'Hud', 'Hud.Menu', 'Under'].includes(el.parent) ? el.parent : 'Overlay',
                fadeOut: Number(el.fadeOut) || 0,
                destroyUi: el.destroyUi || '',
                update: Boolean(el.update),
                activeSelf: el.activeSelf ?? null,
                cursorEnabled: Boolean(curC),
                keyboardEnabled: Boolean(kbdC),
                rect: {
                    anchorMin: rectC.anchormin || '0 0',
                    anchorMax: rectC.anchormax || '1 1',
                    offsetMin: rectC.offsetmin || '0 0',
                    offsetMax: rectC.offsetmax || '0 0',
                    rotation: Number(rectC.rotation) || 0,
                    pivot: rectC.pivot || '0.5 0.5',
                    setParent: rectC.setParent || '',
                    setTransformIndex: Number(rectC.setTransformIndex) || 0
                }
            });

            if ((kind === 'button' || kind === 'label') && !txtC) {
                node.text.enabled = false;
                node.text.text = '';
            }

            if (imgC) {
                if (Number(imgC.itemid)) {
                    node.itemIcon = {
                        enabled: true,
                        itemId: Number(imgC.itemid),
                        shortname: (window.RUST_ITEMS || []).find(i => i.id === Number(imgC.itemid))?.shortname || '',
                        skinId: Number(imgC.skinid) || 0,
                        color: imgC.color || '1 1 1 1',
                        ppuMultiplier: Number(imgC.ppuMultiplier) || 1,
                        fadeIn: Number(imgC.fadeIn) || 0
                    };
                    node.image.enabled = false;
                } else {
                    node.image = {
                        enabled: true,
                        color: imgC.color || '1 1 1 1',
                        sprite: imgC.sprite || '',
                        material: imgC.material || '',
                        imageType: imgC.imagetype || 'Simple',
                        slice: imgC.slice || '',
                        fillCenter: imgC.fillCenter ?? true,
                        ppuMultiplier: Number(imgC.ppuMultiplier) || 1,
                        fadeIn: Number(imgC.fadeIn) || 0
                    };
                }
            }
            if (rawC) {
                node.rawImage = {
                    enabled: true,
                    color: rawC.color || '1 1 1 1',
                    sprite: rawC.sprite || '',
                    material: rawC.material || '',
                    url: rawC.url || '',
                    png: rawC.png || '',
                    steamId: rawC.steamid || '',
                    fadeIn: Number(rawC.fadeIn) || 0
                };
            }
            if (txtC) {
                node.text = {
                    enabled: true,
                    text: txtC.text ?? '',
                    fontSize: Number(txtC.fontSize) || 14,
                    font: txtC.font || 'assets/content/ui/fonts/robotocondensed-regular.ttf',
                    align: txtC.align || 'MiddleCenter',
                    color: txtC.color || '1 1 1 1',
                    verticalOverflow: txtC.verticalOverflow || 'Truncate',
                    fadeIn: Number(txtC.fadeIn) || 0
                };
            }
            if (btnC) {
                node.button = {
                    enabled: true,
                    color: btnC.color || btnC.normalColor || '0.4 0.4 0.4 1',
                    command: btnC.command || '',
                    close: btnC.close || '',
                    sprite: btnC.sprite || '',
                    material: btnC.material || '',
                    imageType: btnC.imagetype || 'Simple',
                    normalColor: btnC.normalColor || btnC.color || '0.4 0.4 0.4 1',
                    highlightedColor: btnC.highlightedColor || '',
                    pressedColor: btnC.pressedColor || '',
                    selectedColor: btnC.selectedColor || '',
                    disabledColor: btnC.disabledColor || '',
                    colorMultiplier: Number(btnC.colorMultiplier) || 1,
                    fadeDuration: btnC.fadeDuration ?? 0.1,
                    interactable: btnC.interactable ?? true,
                    fadeIn: Number(btnC.fadeIn) || 0
                };
            }
            if (inpC) {
                node.input = {
                    enabled: true,
                    text: inpC.text || '',
                    fontSize: Number(inpC.fontSize) || 14,
                    font: inpC.font || 'assets/content/ui/fonts/robotocondensed-regular.ttf',
                    align: inpC.align || 'MiddleLeft',
                    color: inpC.color || '1 1 1 1',
                    charsLimit: Number(inpC.characterLimit) || 128,
                    command: inpC.command || '',
                    lineType: inpC.lineType || 'SingleLine',
                    readOnly: Boolean(inpC.readOnly),
                    isPassword: Boolean(inpC.isPassword),
                    needsKeyboard: inpC.needsKeyboard ?? true,
                    hudMenuInput: Boolean(inpC.hudMenuInput),
                    autofocus: Boolean(inpC.autofocus),
                    placeholderId: inpC.placeholderId || '',
                    interactable: inpC.interactable ?? true,
                    fadeIn: Number(inpC.fadeIn) || 0
                };
            }
            if (cntC) {
                node.countdown = {
                    enabled: true,
                    startTime: Number(cntC.startTime) || 60,
                    endTime: Number(cntC.endTime) || 0,
                    step: Number(cntC.step) || -1,
                    interval: Number(cntC.interval) || 1,
                    timerFormat: cntC.timerFormat || 'MinutesSeconds',
                    numberFormat: cntC.numberFormat || '',
                    destroyIfDone: Boolean(cntC.destroyIfDone),
                    command: cntC.command || '',
                    fadeIn: Number(cntC.fadeIn) || 0
                };
            }
            if (scrC) {
                const ct = scrC.contentTransform || {};
                const [, oyMin] = parseVec2(ct.offsetmin, 0, -600);
                node.scrollView = {
                    enabled: true,
                    contentHeight: Math.max(100, Math.abs(oyMin)),
                    contentWidth: 0,
                    horizontal: Boolean(scrC.horizontal),
                    vertical: scrC.vertical ?? true,
                    movementType: scrC.movementType || 'Elastic',
                    elasticity: Number(scrC.elasticity) || 0.1,
                    inertia: scrC.inertia ?? true,
                    decelerationRate: Number(scrC.decelerationRate) || 0.135,
                    scrollSensitivity: Number(scrC.scrollSensitivity) || 30,
                    scrollbarSize: scrC.verticalScrollbar?.size ?? 4,
                    handleColor: scrC.verticalScrollbar?.handleColor || '0.7 0.7 0.7 0.5',
                    highlightColor: scrC.verticalScrollbar?.highlightColor || '1 1 1 0.5',
                    pressedColor: scrC.verticalScrollbar?.pressedColor || '0.5 0.5 0.5 0.8',
                    trackColor: scrC.verticalScrollbar?.trackColor || '0 0 0 0.2',
                    autoHide: Boolean(scrC.verticalScrollbar?.autoHide)
                };
            }
            if (hlgC || vlgC) {
                const lg = hlgC || vlgC;
                node.layoutGroup = {
                    ...node.layoutGroup,
                    enabled: true,
                    mode: hlgC ? 'Horizontal' : 'Vertical',
                    spacing: Number(lg.spacing) || 0,
                    padding: lg.padding || '0 0 0 0',
                    childAlignment: lg.childAlignment || 'MiddleLeft',
                    childControlWidth: lg.childControlWidth ?? true,
                    childControlHeight: lg.childControlHeight ?? true,
                    childForceExpandWidth: lg.childForceExpandWidth ?? false,
                    childForceExpandHeight: lg.childForceExpandHeight ?? true
                };
            }
            if (glgC) {
                node.layoutGroup = {
                    ...node.layoutGroup,
                    enabled: true,
                    mode: 'Grid',
                    cellSize: glgC.cellSize || '100 100',
                    gridSpacing: glgC.spacing || '5 5',
                    padding: glgC.padding || '0 0 0 0',
                    childAlignment: glgC.childAlignment || 'UpperLeft',
                    startCorner: glgC.startCorner || 'UpperLeft',
                    startAxis: glgC.startAxis || 'Horizontal',
                    constraint: glgC.constraint || 'FixedColumnCount',
                    constraintCount: Number(glgC.constraintCount) || 4
                };
            }
            if (outC) node.modifiers.outline = { enabled: true, color: outC.color || '0 0 0 1', distance: outC.distance || '1 -1', useGraphicAlpha: Boolean(outC.useGraphicAlpha) };
            if (tipC) node.modifiers.tooltip = { enabled: true, text: tipC.text || '', tooltipType: tipC.tooltipType || 'Default', offset: tipC.offset || '0 10', useCentre: tipC.useCentre ?? true, delay: tipC.delay || 'Short', position: tipC.position || 'Auto' };
            if (mskC) node.modifiers.mask = { enabled: true, showMaskGraphic: Boolean(mskC.showMaskGraphic) };
            if (cgC) node.modifiers.canvasGroup = { enabled: true, alpha: cgC.alpha ?? 1, blocksRaycasts: cgC.blocksRaycasts ?? true, interactable: cgC.interactable ?? true, fade: cgC.fade || '' };
            if (csfC) node.modifiers.contentSizeFitter = { enabled: true, horizontalFit: csfC.horizontalFit || 'PreferredSize', verticalFit: csfC.verticalFit || 'PreferredSize' };
            if (leC) node.modifiers.layoutElement = { enabled: true, preferredWidth: leC.preferredWidth ?? -1, preferredHeight: leC.preferredHeight ?? -1, minWidth: leC.minWidth ?? -1, minHeight: leC.minHeight ?? -1, flexibleWidth: leC.flexibleWidth ?? -1, flexibleHeight: leC.flexibleHeight ?? -1, ignoreLayout: Boolean(leC.ignoreLayout) };
            if (drgC) node.modifiers.draggable = { enabled: true, limitToParent: drgC.limitToParent ?? true, maxDistance: drgC.maxDistance ?? 0, allowSwapping: drgC.allowSwapping ?? false, dropAnywhere: drgC.dropAnywhere ?? false, dragAlpha: drgC.dragAlpha ?? 0.6, keepOnTop: drgC.keepOnTop ?? true, positionRpc: drgC.positionRPC || 'NormalizedScreen', filter: drgC.filter || '', parentPadding: drgC.parentPadding || '0 0 0 0', anchorOffset: drgC.anchorOffset || '0 0', moveToAnchor: Boolean(drgC.moveToAnchor), rebuildAnchor: Boolean(drgC.rebuildAnchor) };
            if (sltC) node.modifiers.slot = { enabled: true, filter: sltC.filter || '' };

            byName.set(node.name, { node, parentName: el.parent });
        }

        // Link hierarchy; merge pure NeedsCursor/NeedsKeyboard/Modifier-only child elements if parent exists
        for (const { node, parentName } of byName.values()) {
            if (!parentName || ['Overlay', 'Hud', 'Hud.Menu', 'Under'].includes(parentName)) {
                roots.push(node);
            } else if (byName.has(parentName)) {
                const parentNode = byName.get(parentName).node;
                const isTextOnly = node.text?.enabled && !node.image.enabled && !node.rawImage.enabled && !node.itemIcon.enabled && !node.button.enabled && !node.input.enabled && !node.countdown.enabled && !node.scrollView.enabled && !node.layoutGroup.enabled;
                if (isTextOnly && parentNode.button?.enabled) {
                    parentNode.text = JSON.parse(JSON.stringify(node.text));
                    parentNode.text.enabled = true;
                    continue; // skip adding as child
                }
                const isModifierOnly = !node.image.enabled && !node.rawImage.enabled && !node.itemIcon.enabled && !node.text.enabled && !node.button.enabled && !node.input.enabled && !node.countdown.enabled && !node.scrollView.enabled && !node.layoutGroup.enabled;
                if (isModifierOnly && (node.cursorEnabled || node.keyboardEnabled)) {
                    if (node.cursorEnabled) parentNode.cursorEnabled = true;
                    if (node.keyboardEnabled) parentNode.keyboardEnabled = true;
                } else {
                    parentNode.children.push(node);
                }
            } else {
                roots.push(node);
            }
        }
        return roots;
    }

    return {
        genId,
        parseVec2,
        fmtNum,
        fmtVec2,
        parseRgba,
        rgbaToCss,
        rgbaToHex,
        hexAlphaToRgba,
        rectToPixels,
        pixelsToOffsets,
        pixelsToAnchorsOnly,
        CONSTRAINT_PRESETS,
        createNode,
        cloneNode,
        findNode,
        findParent,
        findRootOf,
        removeNode,
        flattenNodes,
        createTemplate,
        importFromRustJson
    };
})();
