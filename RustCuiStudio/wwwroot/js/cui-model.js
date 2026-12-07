// @ts-check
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

    // Native Rust CUI parent layers (Oxide/Carbon). Offsets are always 1280×720-based.
    const CUI_LAYERS = ['Overall', 'Overlay', 'OverlayNonScaled', 'Hud', 'Hud.Menu', 'Under', 'UnderNonScaled', 'Inventory', 'Crafting', 'Contacts', 'Clans', 'TechTree', 'Map'];
    const isCuiLayer = (name) => typeof name === 'string' && CUI_LAYERS.includes(name);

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

    // Starter template catalog — single source of truth for the "New project" dialog.
    // Every entry's `key` must resolve inside createTemplate() below.
    const TEMPLATE_CATALOG = [
        { key: 'shop',        category: 'Магазины и экономика', icon: 'shop',        title: 'Магазин сервера', desc: 'Blur-фон, шапка с балансом, табы категорий, сетка товаров с ItemIcon и Tooltip.' },
        { key: 'kit',         category: 'Магазины и экономика', icon: 'kit',         title: 'Кит-меню', desc: 'Сетка наборов с иконками, описанием, кулдауном и кнопкой получения.' },
        { key: 'bank',        category: 'Магазины и экономика', icon: 'bank',        title: 'Банк / кошелёк', desc: 'Баланс, перевод другому игроку и история последних операций.' },
        { key: 'vip',         category: 'Магазины и экономика', icon: 'vip',         title: 'VIP-привилегии', desc: 'Три тарифа с перечнем плюшек и кнопкой покупки.' },
        { key: 'menu',        category: 'Информация и статус', icon: 'menu',        title: 'Инфо-меню + промокод', desc: 'ScrollView-список правил, InputField с NeedsKeyboard и кнопка активации.' },
        { key: 'leaderboard', category: 'Информация и статус', icon: 'leaderboard', title: 'Топ игроков', desc: 'Топ-10 с медалями, никами и статистикой.' },
        { key: 'notify',      category: 'Информация и статус', icon: 'notify',      title: 'Уведомления', desc: 'Стопка toast-уведомлений в углу экрана с типами и цветами.' },
        { key: 'hud',         category: 'Информация и статус', icon: 'hud',         title: 'HUD рейд-блока', desc: 'Лёгкий угол HUD с акцентом и живым клиентским таймером Countdown.' },
        { key: 'teleport',    category: 'Игровые системы', icon: 'teleport',    title: 'Меню телепортов', desc: 'Список локаций с ценой и кнопкой телепортации.' },
        { key: 'quests',      category: 'Игровые системы', icon: 'quests',      title: 'Ежедневные задания', desc: 'Список квестов с прогресс-барами и наградой.' },
        { key: 'craft',       category: 'Игровые системы', icon: 'craft',       title: 'Крафт-меню', desc: 'Сетка рецептов с ингредиентами и кнопкой создания.' },
        { key: 'vote',        category: 'Игровые системы', icon: 'vote',        title: 'Голосование', desc: 'Варианты с прогресс-барами, счётчиком и таймером.' },
        { key: 'clan',        category: 'Игровые системы', icon: 'clan',        title: 'Кланы и команды', desc: 'Карточка клана, список участников и приглашение.' },
        { key: 'admin',       category: 'Управление', icon: 'admin',       title: 'Админ-панель', desc: 'Список игроков и действия: кик, бан, мут, телепорт, заморозка.' },
        { key: 'settings',    category: 'Управление', icon: 'settings',    title: 'Настройки игрока', desc: 'Переключатели, ползунки и поля ввода.' },
        { key: 'blank',       category: 'Старт', icon: 'blank',       title: 'Пустая панель', desc: 'Чистая центрированная панель Overlay с размытием для вашего дизайна.' }
    ];

    // Built-in professional starter templates
    function createTemplate(templateKey) {
        // ── Shared builders used by the newer templates ──
        const FONT = {
            bold: 'assets/content/ui/fonts/robotocondensed-bold.ttf',
            regular: 'assets/content/ui/fonts/robotocondensed-regular.ttf',
            mono: 'assets/content/ui/fonts/droidsansmono.ttf'
        };
        const SPR = 'assets/content/ui/ui.background.rounded.png';
        const BLUR = 'assets/content/ui/uibackgroundblur.mat';
        const BLUR_INGAME = 'assets/content/ui/uibackgroundblur-ingamemenu.mat';
        const DARK = '0.08 0.09 0.11';
        const CARD = '0.13 0.15 0.19';
        const ACCENT = '0.80 0.28 0.20';
        const ACCENT_HI = '0.94 0.34 0.25';
        const ACCENT_LO = '0.62 0.18 0.12';
        const GREEN = '0.55 0.78 0.24';
        const GREEN_HI = '0.64 0.87 0.32';
        const GREEN_LO = '0.42 0.62 0.16';
        const BLUE = '0.204 0.596 0.859';
        const BLUE_HI = '0.30 0.68 0.95';
        const BLUE_LO = '0.14 0.44 0.68';
        const GOLD = '0.95 0.77 0.20';

        const R = (anchorMin, anchorMax, offsetMin, offsetMax) => ({
            anchorMin, anchorMax, offsetMin, offsetMax, rotation: 0, pivot: '0.5 0.5', setParent: '', setTransformIndex: 0
        });
        const IMG = (color, extra = {}) => ({
            enabled: true, color, sprite: SPR, material: '', imageType: 'Sliced', slice: '6 6 6 6',
            fillCenter: true, ppuMultiplier: 1, fadeIn: 0, ...extra
        });
        const TXT = (text, extra = {}) => ({
            enabled: true, text, fontSize: 14, font: FONT.regular, align: 'MiddleCenter',
            color: '1 1 1 1', verticalOverflow: 'Truncate', fadeIn: 0, ...extra
        });
        const BTN = (color, extra = {}) => ({
            enabled: true, color, command: '', close: '', sprite: SPR, material: '', imageType: 'Sliced',
            normalColor: color, highlightedColor: '', pressedColor: '', selectedColor: '',
            disabledColor: '0.25 0.25 0.28 0.5', colorMultiplier: 1, fadeDuration: 0.1,
            interactable: true, fadeIn: 0, ...extra
        });
        const mkClose = (closeName, name = 'CloseBtn') => createNode('button', {
            name,
            rect: R('1 1', '1 1', '-46 -46', '-14 -14'),
            button: BTN(ACCENT + ' 0.90', { close: closeName, normalColor: ACCENT + ' 0.90', highlightedColor: ACCENT_HI + ' 1', pressedColor: ACCENT_LO + ' 1' }),
            text: TXT('×', { fontSize: 18, font: FONT.bold })
        });
        const mkHeader = (root, title, subtitle = '') => {
            const h = createNode('panel', {
                name: 'Header',
                rect: R('0 1', '1 1', '0 -60', '0 0'),
                image: IMG(CARD + ' 0.96', { slice: '8 8 8 8' })
            });
            h.children.push(createNode('panel', {
                name: 'HeaderDivider',
                rect: R('0 0', '1 0', '0 0', '0 2'),
                image: IMG(ACCENT + ' 0.90', { sprite: '', imageType: 'Simple' })
            }));
            h.children.push(createNode('label', {
                name: 'Title',
                rect: R('0 0', '1 1', '22 4', '-60 -4'),
                text: TXT(title, { fontSize: 20, font: FONT.bold, align: 'MiddleLeft' })
            }));
            if (subtitle) {
                h.children.push(createNode('label', {
                    name: 'Subtitle',
                    rect: R('0 0', '0.6 1', '22 0', '0 -28'),
                    text: TXT(subtitle, { fontSize: 11, font: FONT.regular, align: 'MiddleLeft', color: '0.62 0.64 0.70 1' })
                }));
            }
            h.children.push(mkClose(root.name));
            root.children.push(h);
            return h;
        };
        const mkBar = (name, fillColor, fraction, rect) => {
            const bar = createNode('panel', {
                name,
                rect,
                image: IMG('0 0 0 0.40', { sprite: '', imageType: 'Simple' })
            });
            bar.children.push(createNode('panel', {
                name: `${name}_Fill`,
                rect: R('0 0', `${clamp01(fraction)} 1`, '2 2', '-2 -2'),
                image: IMG(fillColor, { sprite: '', imageType: 'Simple' })
            }));
            return bar;
        };
        const mkInput = (name, rect, value, command = '') => createNode('input', {
            name,
            rect,
            image: IMG('0.07 0.08 0.10 0.9', { slice: '4 4 4 4' }),
            input: {
                enabled: true, text: value, fontSize: 13, font: FONT.regular, align: 'MiddleLeft',
                color: '1 1 1 1', charsLimit: 64, command, lineType: 'SingleLine', readOnly: false,
                isPassword: false, needsKeyboard: true, hudMenuInput: false, autofocus: false,
                placeholderId: '', interactable: true, fadeIn: 0
            }
        });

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
                        image: { enabled: true, color: '0.13 0.15 0.19 0.96', sprite: 'assets/content/ui/ui.background.rounded.png', material: '', imageType: 'Sliced', slice: '6 6 6 6', fillCenter: true, ppuMultiplier: 1, fadeIn: 0.12 }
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

        if (templateKey === 'kit') {
            const root = createNode('panel', {
                name: 'KitMenu', layer: 'Overlay', cursorEnabled: true,
                rect: R('0.5 0.5', '0.5 0.5', '-360 -320', '360 320'),
                image: IMG(DARK + ' 0.95', { material: BLUR_INGAME, slice: '8 8 8 8' })
            });
            mkHeader(root, 'ВЫДАЧА КИТОВ', 'Выберите набор — он появится в вашем инвентаре');
            const kits = [
                { name: 'Стартовый', desc: 'Камень, дерево и факел', icon: 'wood', id: -151838493, cd: '24ч' },
                { name: 'Оружие', desc: 'AK-47 и патроны', icon: 'rifle.ak', id: 1545779598, cd: '48ч' },
                { name: 'Строитель', desc: 'Ресурсы для постройки базы', icon: 'stones', id: -2099697608, cd: '12ч' },
                { name: 'Медик', desc: 'Аптечки и шприцы', icon: 'syringe.medical', id: 1079279582, cd: '6ч' },
                { name: 'Фермер', desc: 'Топливо и удобрения', icon: 'lowgradefuel', id: -946369541, cd: '24ч' },
                { name: 'Штурмовик', desc: 'Взрывчатка и броня', icon: 'explosive.timed', id: 1248356124, cd: '72ч' }
            ];
            const grid = createNode('gridlayout', {
                name: 'KitGrid',
                rect: R('0 0', '1 1', '18 18', '-18 -78'),
                image: IMG('0 0 0 0', { enabled: false, sprite: '', imageType: 'Simple' }),
                layoutGroup: { enabled: true, mode: 'Grid', spacing: 12, gridSpacing: '12 12', cellSize: '220 210', padding: '0 0 0 0', childAlignment: 'UpperLeft', childControlWidth: false, childControlHeight: false, childForceExpandWidth: false, childForceExpandHeight: false, startCorner: 'UpperLeft', startAxis: 'Horizontal', constraint: 'FixedColumnCount', constraintCount: 3 }
            });
            kits.forEach((k, i) => {
                const card = createNode('panel', { name: `KitCard_${i + 1}`, image: IMG(CARD + ' 0.96') });
                card.children.push(createNode('itemicon', { name: `KitIcon_${i + 1}`, rect: R('0.5 1', '0.5 1', '-40 -116', '40 -36'), itemIcon: { enabled: true, itemId: k.id, shortname: k.icon, skinId: 0, color: '1 1 1 1', ppuMultiplier: 1, fadeIn: 0 } }));
                card.children.push(createNode('label', { name: `KitName_${i + 1}`, rect: R('0 1', '1 1', '12 -132', '-12 -106'), text: TXT(k.name, { fontSize: 15, font: FONT.bold }) }));
                card.children.push(createNode('label', { name: `KitDesc_${i + 1}`, rect: R('0 0.5', '1 0.5', '12 -20', '-12 16'), text: TXT(k.desc, { fontSize: 11, color: '0.70 0.72 0.78 1' }) }));
                card.children.push(createNode('label', { name: `KitCd_${i + 1}`, rect: R('0 0', '0.52 0', '12 12', '0 32'), text: TXT('Кулдаун ' + k.cd, { fontSize: 11, align: 'MiddleLeft', color: GOLD + ' 1' }) }));
                card.children.push(createNode('button', { name: `KitClaim_${i + 1}`, rect: R('0.52 0', '1 0', '0 12', '-12 32'), button: BTN(GREEN + ' 1', { command: 'kit.claim ' + k.icon, normalColor: GREEN + ' 1', highlightedColor: GREEN_HI + ' 1', pressedColor: GREEN_LO + ' 1' }), text: TXT('Получить', { fontSize: 13, font: FONT.bold, color: '0.08 0.10 0.06 1' }) }));
                grid.children.push(card);
            });
            root.children.push(grid);
            return [root];
        }

        if (templateKey === 'bank') {
            const root = createNode('panel', {
                name: 'BankMain', layer: 'Overlay', cursorEnabled: true, keyboardEnabled: true,
                rect: R('0.5 0.5', '0.5 0.5', '-380 -260', '380 260'),
                image: IMG(DARK + ' 0.95', { material: BLUR_INGAME, slice: '8 8 8 8' })
            });
            mkHeader(root, 'БАНК СЕРВЕРА');
            root.children.push(createNode('panel', { name: 'BalanceCard', rect: R('0 1', '1 1', '18 -122', '-18 -68'), image: IMG(CARD + ' 0.9') }));
            root.children.push(createNode('label', { name: 'BalanceTitle', rect: R('0 1', '0.5 1', '34 -122', '0 -68'), text: TXT('ВАШ БАЛАНС', { fontSize: 12, align: 'MiddleLeft', color: '0.62 0.64 0.70 1' }) }));
            root.children.push(createNode('label', { name: 'BalanceValue', rect: R('0.5 1', '1 1', '0 -122', '-34 -68'), text: TXT('<color=#f2c433>125 000 ₽</color>', { fontSize: 22, font: FONT.bold, align: 'MiddleRight' }) }));
            root.children.push(mkInput('TransferTarget', R('0 0.5', '0.58 0.5', '18 -48', '0 -6'), '', ''));
            root.children.push(mkInput('TransferAmount', R('0.58 0.5', '0.82 0.5', '10 -48', '0 -6'), '', ''));
            root.children.push(createNode('button', { name: 'SendBtn', rect: R('0.82 0.5', '1 0.5', '10 -48', '-18 -6'), button: BTN(BLUE + ' 1', { command: 'bank.transfer', normalColor: BLUE + ' 1', highlightedColor: BLUE_HI + ' 1', pressedColor: BLUE_LO + ' 1' }), text: TXT('Перевести', { fontSize: 13, font: FONT.bold }) }));
            const hist = createNode('scrollview', { name: 'History', rect: R('0 0', '1 0.5', '18 18', '-18 -66'), image: IMG('0.07 0.08 0.10 0.75'), scrollView: { enabled: true, contentHeight: 260, contentWidth: 0, horizontal: false, vertical: true, movementType: 'Elastic', elasticity: 0.1, inertia: true, decelerationRate: 0.135, scrollSensitivity: 30, scrollbarSize: 5, handleColor: '0.35 0.65 0.90 0.8', highlightColor: '0.5 0.8 1 1', pressedColor: '0.2 0.5 0.8 1', trackColor: '0 0 0 0.25', autoHide: false } });
            const txs = [
                { name: 'xX_Shad0w_Xx', amount: '+2 500 ₽', kind: 'in', date: '12:40' },
                { name: 'Luma', amount: '-1 200 ₽', kind: 'out', date: '11:15' },
                { name: 'Neo', amount: '+5 000 ₽', kind: 'in', date: '09:02' },
                { name: 'Reaper', amount: '-750 ₽', kind: 'out', date: 'вчера' }
            ];
            txs.forEach((t, i) => {
                const row = createNode('panel', { name: `TxRow_${i + 1}`, rect: R('0 1', '1 1', `8 ${-40 * (i + 1)}`, `-8 ${-40 * i - 6}`), image: IMG(CARD + ' 0.5') });
                row.children.push(createNode('label', { name: `TxName_${i + 1}`, rect: R('0 0', '0.6 1', '14 0', '0 0'), text: TXT(t.name, { fontSize: 12, align: 'MiddleLeft', font: FONT.bold }) }));
                row.children.push(createNode('label', { name: `TxAmt_${i + 1}`, rect: R('0.6 0', '0.84 1', '0 0', '0 0'), text: TXT(t.amount, { fontSize: 12, align: 'MiddleRight', color: t.kind === 'in' ? GREEN + ' 1' : ACCENT_HI + ' 1' }) }));
                row.children.push(createNode('label', { name: `TxDate_${i + 1}`, rect: R('0.84 0', '1 1', '0 0', '-12 0'), text: TXT(t.date, { fontSize: 11, align: 'MiddleRight', color: '0.55 0.57 0.62 1' }) }));
                hist.children.push(row);
            });
            root.children.push(hist);
            return [root];
        }

        if (templateKey === 'vip') {
            const root = createNode('panel', {
                name: 'VipStore', layer: 'Overlay', cursorEnabled: true,
                rect: R('0.5 0.5', '0.5 0.5', '-410 -270', '410 270'),
                image: IMG(DARK + ' 0.95', { material: BLUR_INGAME, slice: '8 8 8 8' })
            });
            mkHeader(root, 'VIP-ПРИВИЛЕГИИ', 'Оформите подписку и получите бонусы');
            const tiers = [
                { name: 'BASIC', price: '199 ₽', color: BLUE, hi: BLUE_HI, lo: BLUE_LO, perks: ['2x добыча ресурсов', 'Кит каждые 24 часа', 'Цветной ник в чате'] },
                { name: 'GOLD', price: '449 ₽', color: GOLD, hi: '1 0.86 0.40', lo: '0.72 0.55 0.08', perks: ['3x добыча ресурсов', 'Кит каждые 12 часов', 'Домашний телепорт', 'Эксклюзивный скин'] },
                { name: 'ULTIMATE', price: '999 ₽', color: ACCENT, hi: ACCENT_HI, lo: ACCENT_LO, perks: ['5x добыча ресурсов', 'Кит каждые 6 часов', 'Телепорт без отката', 'Уникальный титул', 'Личный магазин'] }
            ];
            const centers = [0.176, 0.5, 0.824];
            tiers.forEach((t, i) => {
                const c = centers[i];
                const card = createNode('panel', { name: `Tier_${i + 1}`, rect: R(`${c} 0`, `${c} 1`, '-126.5 18', '126.5 -18'), image: IMG(CARD + ' 0.96') });
                const head = createNode('panel', { name: `TierHead_${i + 1}`, rect: R('0 1', '1 1', '0 -44', '0 0'), image: IMG(t.color + ' 0.9', { slice: '4 4 4 4' }) });
                head.children.push(createNode('label', { name: `TierName_${i + 1}`, rect: R('0 0', '1 1', '0 0', '0 0'), text: TXT(t.name, { fontSize: 16, font: FONT.bold }) }));
                card.children.push(head);
                card.children.push(createNode('label', { name: `TierPrice_${i + 1}`, rect: R('0 1', '1 1', '0 -88', '0 -52'), text: TXT(t.price + ' / мес', { fontSize: 15, font: FONT.bold, color: GOLD + ' 1' }) }));
                t.perks.forEach((p, pi) => {
                    card.children.push(createNode('label', { name: `Perk_${i + 1}_${pi + 1}`, rect: R('0 1', '1 1', `14 ${-120 - pi * 26}`, `-14 ${-140 - pi * 26}`), text: TXT('✓ ' + p, { fontSize: 12, align: 'MiddleLeft', color: '0.82 0.84 0.88 1' }) }));
                });
                card.children.push(createNode('button', { name: `TierBuy_${i + 1}`, rect: R('0 0', '1 0', '14 14', '-14 50'), button: BTN(t.color + ' 1', { command: 'vip.buy ' + t.name.toLowerCase(), normalColor: t.color + ' 1', highlightedColor: t.hi + ' 1', pressedColor: t.lo + ' 1' }), text: TXT('Купить', { fontSize: 13, font: FONT.bold }) }));
                root.children.push(card);
            });
            return [root];
        }

        if (templateKey === 'leaderboard') {
            const root = createNode('panel', {
                name: 'Leaderboard', layer: 'Overlay', cursorEnabled: true,
                rect: R('0.5 0.5', '0.5 0.5', '-320 -310', '320 310'),
                image: IMG(DARK + ' 0.95', { material: BLUR_INGAME, slice: '8 8 8 8' })
            });
            mkHeader(root, 'ТОП ИГРОКОВ', 'Лучшие по рейдам за неделю');
            const rows = [
                { name: 'Luma', value: '1 240', medal: GOLD },
                { name: 'Neo', value: '1 115', medal: '0.80 0.82 0.86' },
                { name: 'Reaper', value: '980', medal: '0.62 0.44 0.28' },
                { name: 'xX_Shad0w_Xx', value: '845', medal: '' },
                { name: 'Toxic', value: '720', medal: '' },
                { name: 'Warden', value: '610', medal: '' },
                { name: 'Vortex', value: '540', medal: '' },
                { name: 'Ghost', value: '480', medal: '' },
                { name: 'Apex', value: '430', medal: '' },
                { name: 'Slayer', value: '390', medal: '' }
            ];
            rows.forEach((r, i) => {
                const top = 76 + i * 50;
                const row = createNode('panel', { name: `RankRow_${i + 1}`, rect: R('0 1', '1 1', `14 ${-top - 44}`, `-14 ${-top}`), image: IMG(i < 3 ? CARD + ' 0.9' : '0.10 0.11 0.14 0.7') });
                row.children.push(createNode('label', { name: `Rank_${i + 1}`, rect: R('0 0', '0.12 1', '0 0', '0 0'), text: TXT('#' + (i + 1), { fontSize: 15, font: FONT.bold, color: r.medal ? r.medal + ' 1' : '0.55 0.57 0.62 1' }) }));
                row.children.push(createNode('label', { name: `Player_${i + 1}`, rect: R('0.12 0', '0.72 1', '8 0', '0 0'), text: TXT(r.name, { fontSize: 13, align: 'MiddleLeft', font: i < 3 ? FONT.bold : FONT.regular }) }));
                row.children.push(createNode('label', { name: `Score_${i + 1}`, rect: R('0.72 0', '1 1', '0 0', '-12 0'), text: TXT(r.value, { fontSize: 13, align: 'MiddleRight', font: FONT.bold, color: GOLD + ' 1' }) }));
                root.children.push(row);
            });
            return [root];
        }

        if (templateKey === 'notify') {
            const root = createNode('panel', {
                name: 'NotificationStack', layer: 'Hud', cursorEnabled: false,
                rect: R('1 1', '1 1', '-360 -324', '-24 -24'),
                image: IMG('0 0 0 0', { enabled: false, sprite: '', imageType: 'Simple' })
            });
            const notes = [
                { title: 'РЕЙД НАЧАЛСЯ', body: 'Вражеский отряд атакует вашу базу!', color: ACCENT },
                { title: 'Сервер перезапускается', body: 'Через 5 минут. Сохраните лут.', color: BLUE },
                { title: 'Ежедневная награда', body: 'Заберите 500 ₽ в банке.', color: GREEN }
            ];
            notes.forEach((n, i) => {
                const top = i * 92;
                const card = createNode('panel', { name: `Toast_${i + 1}`, rect: R('1 1', '1 1', `-336 ${-top - 84}`, `0 ${-top}`), image: IMG(DARK + ' 0.94', { slice: '6 6 6 6' }) });
                card.children.push(createNode('panel', { name: `ToastAccent_${i + 1}`, rect: R('0 0', '0 1', '0 0', '5 0'), image: IMG(n.color + ' 1', { sprite: '', imageType: 'Simple' }) }));
                card.children.push(createNode('label', { name: `ToastTitle_${i + 1}`, rect: R('0 1', '1 1', '18 -44', '-14 -14'), text: TXT(n.title, { fontSize: 14, font: FONT.bold, align: 'MiddleLeft' }) }));
                card.children.push(createNode('label', { name: `ToastBody_${i + 1}`, rect: R('0 0', '1 0.6', '18 8', '-14 2'), text: TXT(n.body, { fontSize: 12, align: 'UpperLeft', verticalOverflow: 'Overflow', color: '0.75 0.77 0.82 1' }) }));
                root.children.push(card);
            });
            return [root];
        }

        if (templateKey === 'teleport') {
            const root = createNode('panel', {
                name: 'TeleportMenu', layer: 'Overlay', cursorEnabled: true,
                rect: R('0.5 0.5', '0.5 0.5', '-340 -280', '340 280'),
                image: IMG(DARK + ' 0.95', { material: BLUR_INGAME, slice: '8 8 8 8' })
            });
            mkHeader(root, 'ТЕЛЕПОРТЫ', 'Мгновенное перемещение по карте');
            const spots = [
                { name: 'Дом', cost: '0 ₽', color: GREEN, icon: '🏠' },
                { name: 'Зона шопа', cost: '250 ₽', color: BLUE, icon: '🛒' },
                { name: 'Арена PvP', cost: '500 ₽', color: ACCENT, icon: '⚔' },
                { name: 'Аэродром', cost: '300 ₽', color: GOLD, icon: '🛫' },
                { name: 'Торговый форпост', cost: '150 ₽', color: BLUE, icon: '🏪' },
                { name: 'Стартовая зона', cost: '0 ₽', color: GREEN, icon: '📍' }
            ];
            spots.forEach((s, i) => {
                const top = 74 + i * 66;
                const row = createNode('panel', { name: `Spot_${i + 1}`, rect: R('0 1', '1 1', `16 ${-top - 56}`, `-16 ${-top}`), image: IMG(CARD + ' 0.9') });
                row.children.push(createNode('label', { name: `SpotIcon_${i + 1}`, rect: R('0 0', '0.14 1', '0 0', '0 0'), text: TXT(s.icon, { fontSize: 22 }) }));
                row.children.push(createNode('label', { name: `SpotName_${i + 1}`, rect: R('0.14 0', '0.62 1', '10 0', '0 0'), text: TXT(s.name, { fontSize: 14, align: 'MiddleLeft', font: FONT.bold }) }));
                row.children.push(createNode('label', { name: `SpotCost_${i + 1}`, rect: R('0.62 0', '0.8 1', '0 0', '0 0'), text: TXT(s.cost, { fontSize: 13, align: 'MiddleRight', color: GOLD + ' 1' }) }));
                row.children.push(createNode('button', { name: `SpotGo_${i + 1}`, rect: R('0.8 0', '1 1', '6 12', '-12 -12'), button: BTN(s.color + ' 1', { command: 'tp.go ' + s.name, normalColor: s.color + ' 1', highlightedColor: s.color + ' 1', pressedColor: '0.4 0.4 0.4 1' }), text: TXT('Перейти', { fontSize: 12, font: FONT.bold }) }));
                root.children.push(row);
            });
            return [root];
        }

        if (templateKey === 'quests') {
            const root = createNode('panel', {
                name: 'QuestsPanel', layer: 'Overlay', cursorEnabled: true,
                rect: R('0.5 0.5', '0.5 0.5', '-390 -300', '390 300'),
                image: IMG(DARK + ' 0.95', { material: BLUR_INGAME, slice: '8 8 8 8' })
            });
            mkHeader(root, 'ЕЖЕДНЕВНЫЕ ЗАДАНИЯ', 'Обновятся через 04:12:33');
            const quests = [
                { name: 'Добыть 500 камня', progress: 0.7, reward: '250 ₽', done: false },
                { name: 'Убить 10 игроков', progress: 0.4, reward: '500 ₽', done: false },
                { name: 'Собрать 50 древесины', progress: 1, reward: '150 ₽', done: true },
                { name: 'Посетить Аэродром', progress: 0.15, reward: '300 ₽', done: false },
                { name: 'Скрафтить 5 аптечек', progress: 0, reward: '200 ₽', done: false }
            ];
            quests.forEach((q, i) => {
                const top = 74 + i * 88;
                const card = createNode('panel', { name: `Quest_${i + 1}`, rect: R('0 1', '1 1', `16 ${-top - 76}`, `-16 ${-top}`), image: IMG(CARD + ' 0.9') });
                card.children.push(createNode('label', { name: `QuestName_${i + 1}`, rect: R('0 1', '0.7 1', '16 -34', '0 -8'), text: TXT(q.name, { fontSize: 14, align: 'MiddleLeft', font: FONT.bold }) }));
                card.children.push(createNode('label', { name: `QuestReward_${i + 1}`, rect: R('0.7 1', '1 1', '0 -34', '-16 -8'), text: TXT(q.reward, { fontSize: 13, align: 'MiddleRight', color: GOLD + ' 1' }) }));
                card.children.push(mkBar(`QuestBar_${i + 1}`, q.done ? GREEN : BLUE, q.progress, R('0 0', '0.72 0', '16 16', '-10 34')));
                card.children.push(createNode('label', { name: `QuestPct_${i + 1}`, rect: R('0.72 0', '0.82 0', '0 16', '0 34'), text: TXT(Math.round(q.progress * 100) + '%', { fontSize: 12, align: 'MiddleRight', color: '0.62 0.64 0.70 1' }) }));
                card.children.push(createNode('button', { name: `QuestClaim_${i + 1}`, rect: R('0.82 0', '1 0', '4 12', '-16 38'), button: BTN(q.done ? GREEN + ' 1' : '0.24 0.26 0.30 1', { command: 'quest.claim ' + (i + 1), interactable: q.done, normalColor: q.done ? GREEN + ' 1' : '0.24 0.26 0.30 1', highlightedColor: q.done ? GREEN_HI + ' 1' : '0.30 0.33 0.38 1', pressedColor: q.done ? GREEN_LO + ' 1' : '0.18 0.20 0.24 1' }), text: TXT(q.done ? 'Забрать' : 'В процессе', { fontSize: 12, font: FONT.bold }) }));
                root.children.push(card);
            });
            return [root];
        }

        if (templateKey === 'craft') {
            const root = createNode('panel', {
                name: 'CraftMenu', layer: 'Overlay', cursorEnabled: true,
                rect: R('0.5 0.5', '0.5 0.5', '-430 -300', '430 300'),
                image: IMG(DARK + ' 0.95', { material: BLUR_INGAME, slice: '8 8 8 8' })
            });
            mkHeader(root, 'КРАФТ', 'Создание предметов');
            const recipes = [
                { name: 'Медицинский шприц', cost: '3 ткани + 1 металл', icon: 'syringe.medical', id: 1079279582 },
                { name: 'Аптечка', cost: '2 шприца + 1 ткань', icon: 'largemedkit', id: 254522515 },
                { name: 'Бинт', cost: '2 ткани', icon: 'bandage', id: -2072273936 },
                { name: 'Взрывчатка C4', cost: '100 серы + 20 МВК', icon: 'explosive.timed', id: 1248356124 },
                { name: 'МВК', cost: '10 руды + 2 угля', icon: 'metal.refined', id: 317398316 },
                { name: 'АК-47', cost: '30 МВК + 5 дерева', icon: 'rifle.ak', id: 1545779598 },
                { name: 'Топливо', cost: '1 нефть + 1 дерево', icon: 'lowgradefuel', id: -946369541 },
                { name: 'Металлическая руда', cost: '1 кирка + 1 камень', icon: 'metal.ore', id: -4031221 }
            ];
            const grid = createNode('gridlayout', {
                name: 'RecipeGrid',
                rect: R('0 0', '1 1', '18 18', '-18 -78'),
                image: IMG('0 0 0 0', { enabled: false, sprite: '', imageType: 'Simple' }),
                layoutGroup: { enabled: true, mode: 'Grid', spacing: 12, gridSpacing: '12 12', cellSize: '196 200', padding: '0 0 0 0', childAlignment: 'UpperLeft', childControlWidth: false, childControlHeight: false, childForceExpandWidth: false, childForceExpandHeight: false, startCorner: 'UpperLeft', startAxis: 'Horizontal', constraint: 'FixedColumnCount', constraintCount: 4 }
            });
            recipes.forEach((r, i) => {
                const card = createNode('panel', { name: `Recipe_${i + 1}`, image: IMG(CARD + ' 0.96') });
                card.children.push(createNode('itemicon', { name: `RecipeIcon_${i + 1}`, rect: R('0.5 1', '0.5 1', '-36 -104', '36 -32'), itemIcon: { enabled: true, itemId: r.id, shortname: r.icon, skinId: 0, color: '1 1 1 1', ppuMultiplier: 1, fadeIn: 0 } }));
                card.children.push(createNode('label', { name: `RecipeName_${i + 1}`, rect: R('0 1', '1 1', '10 -128', '-10 -106'), text: TXT(r.name, { fontSize: 13, font: FONT.bold }) }));
                card.children.push(createNode('label', { name: `RecipeCost_${i + 1}`, rect: R('0 0', '1 0', '10 44', '-10 78'), text: TXT(r.cost, { fontSize: 11, color: '0.72 0.74 0.80 1' }) }));
                card.children.push(createNode('button', { name: `RecipeCraft_${i + 1}`, rect: R('0 0', '1 0', '10 10', '-10 44'), button: BTN(GREEN + ' 1', { command: 'craft.make ' + r.icon, normalColor: GREEN + ' 1', highlightedColor: GREEN_HI + ' 1', pressedColor: GREEN_LO + ' 1' }), text: TXT('Создать', { fontSize: 12, font: FONT.bold, color: '0.08 0.10 0.06 1' }) }));
                grid.children.push(card);
            });
            root.children.push(grid);
            return [root];
        }

        if (templateKey === 'vote') {
            const root = createNode('panel', {
                name: 'VotePanel', layer: 'Overlay', cursorEnabled: true,
                rect: R('0.5 0.5', '0.5 0.5', '-350 -240', '350 240'),
                image: IMG(DARK + ' 0.95', { material: BLUR_INGAME, slice: '8 8 8 8' })
            });
            mkHeader(root, 'ГОЛОСОВАНИЕ: КАРТА', 'Следующая карта после вайпа');
            root.children.push(createNode('countdown', { name: 'VoteTimer', rect: R('1 1', '1 1', '-146 -46', '-62 -14'), text: TXT('00:30', { fontSize: 16, font: FONT.mono, color: GOLD + ' 1' }), countdown: { enabled: true, startTime: 30, endTime: 0, step: -1, interval: 1, timerFormat: 'MinutesSeconds', numberFormat: '', destroyIfDone: false, command: 'vote.end', fadeIn: 0 } }));
            const maps = [
                { name: 'Procedural Map 4500', votes: 14, color: BLUE },
                { name: 'Barren 3000', votes: 9, color: GREEN },
                { name: 'HapisIsland', votes: 6, color: GOLD }
            ];
            const total = 29;
            maps.forEach((m, i) => {
                const top = 74 + i * 86;
                const card = createNode('panel', { name: `MapOption_${i + 1}`, rect: R('0 1', '1 1', `16 ${-top - 74}`, `-16 ${-top}`), image: IMG(CARD + ' 0.9') });
                card.children.push(createNode('label', { name: `MapName_${i + 1}`, rect: R('0 0', '1 0', '16 40', '-16 64'), text: TXT(m.name, { fontSize: 14, align: 'MiddleLeft', font: FONT.bold }) }));
                card.children.push(createNode('label', { name: `MapVotes_${i + 1}`, rect: R('0 0', '1 0', '16 14', '-16 38'), text: TXT(m.votes + ' голосов', { fontSize: 11, align: 'MiddleLeft', color: '0.62 0.64 0.70 1' }) }));
                card.children.push(mkBar(`MapBar_${i + 1}`, m.color, m.votes / total, R('0 0', '0.82 0', '16 10', '-8 22')));
                card.children.push(createNode('button', { name: `MapVote_${i + 1}`, rect: R('0.82 0', '1 0', '6 10', '-16 38'), button: BTN(m.color + ' 1', { command: 'vote.map ' + (i + 1), normalColor: m.color + ' 1', highlightedColor: m.color + ' 1', pressedColor: '0.4 0.4 0.4 1' }), text: TXT('Голос', { fontSize: 12, font: FONT.bold }) }));
                root.children.push(card);
            });
            return [root];
        }

        if (templateKey === 'clan') {
            const root = createNode('panel', {
                name: 'ClanPanel', layer: 'Overlay', cursorEnabled: true, keyboardEnabled: true,
                rect: R('0.5 0.5', '0.5 0.5', '-360 -280', '360 280'),
                image: IMG(DARK + ' 0.95', { material: BLUR_INGAME, slice: '8 8 8 8' })
            });
            mkHeader(root, 'КЛАНЫ И КОМАНДЫ');
            root.children.push(createNode('panel', { name: 'ClanInfo', rect: R('0 1', '1 1', '18 -132', '-18 -70'), image: IMG(CARD + ' 0.9') }));
            root.children.push(createNode('label', { name: 'ClanName', rect: R('0 1', '0.6 1', '32 -132', '0 -80'), text: TXT('[RUST] Империя', { fontSize: 17, align: 'MiddleLeft', font: FONT.bold, color: GOLD + ' 1' }) }));
            root.children.push(createNode('label', { name: 'ClanMeta', rect: R('0.6 1', '1 1', '0 -132', '-32 -80'), text: TXT('Уровень 4 · 12/15', { fontSize: 12, align: 'MiddleRight', color: '0.70 0.72 0.78 1' }) }));
            const roster = createNode('scrollview', { name: 'Roster', rect: R('0 0', '1 1', '18 72', '-18 -140'), image: IMG('0.07 0.08 0.10 0.75'), scrollView: { enabled: true, contentHeight: 380, contentWidth: 0, horizontal: false, vertical: true, movementType: 'Elastic', elasticity: 0.1, inertia: true, decelerationRate: 0.135, scrollSensitivity: 30, scrollbarSize: 5, handleColor: '0.35 0.65 0.90 0.8', highlightColor: '0.5 0.8 1 1', pressedColor: '0.2 0.5 0.8 1', trackColor: '0 0 0 0.25', autoHide: false } });
            const members = [
                { name: 'Luma', role: 'Лидер', color: GOLD },
                { name: 'Neo', role: 'Офицер', color: BLUE },
                { name: 'Reaper', role: 'Участник', color: '' },
                { name: 'Toxic', role: 'Участник', color: '' },
                { name: 'Ghost', role: 'Участник', color: '' },
                { name: 'Apex', role: 'Участник', color: '' },
                { name: 'Vortex', role: 'Участник', color: '' },
                { name: 'Warden', role: 'Участник', color: '' }
            ];
            members.forEach((m, i) => {
                const row = createNode('panel', { name: `Member_${i + 1}`, rect: R('0 1', '1 1', `8 ${-40 * (i + 1)}`, `-8 ${-40 * i - 6}`), image: IMG(CARD + ' 0.5') });
                row.children.push(createNode('label', { name: `MemberName_${i + 1}`, rect: R('0 0', '0.6 1', '14 0', '0 0'), text: TXT(m.name, { fontSize: 12, align: 'MiddleLeft', font: FONT.bold }) }));
                row.children.push(createNode('label', { name: `MemberRole_${i + 1}`, rect: R('0.6 0', '1 1', '0 0', '-12 0'), text: TXT(m.role, { fontSize: 12, align: 'MiddleRight', color: m.color ? m.color + ' 1' : '0.62 0.64 0.70 1' }) }));
                roster.children.push(row);
            });
            root.children.push(roster);
            root.children.push(mkInput('InviteInput', R('0 0', '0.74 0', '18 18', '0 66'), '', ''));
            root.children.push(createNode('button', { name: 'InviteBtn', rect: R('0.74 0', '1 0', '10 18', '-18 66'), button: BTN(BLUE + ' 1', { command: 'clan.invite', normalColor: BLUE + ' 1', highlightedColor: BLUE_HI + ' 1', pressedColor: BLUE_LO + ' 1' }), text: TXT('Пригласить', { fontSize: 13, font: FONT.bold }) }));
            return [root];
        }

        if (templateKey === 'admin') {
            const root = createNode('panel', {
                name: 'AdminPanel', layer: 'Overlay', cursorEnabled: true, keyboardEnabled: true,
                rect: R('0.5 0.5', '0.5 0.5', '-450 -320', '450 320'),
                image: IMG(DARK + ' 0.95', { material: BLUR_INGAME, slice: '8 8 8 8' })
            });
            mkHeader(root, 'ПАНЕЛЬ АДМИНИСТРАТОРА');
            const list = createNode('scrollview', { name: 'PlayerList', rect: R('0 0', '0.46 1', '18 74', '-2 -18'), image: IMG('0.07 0.08 0.10 0.75'), scrollView: { enabled: true, contentHeight: 620, contentWidth: 0, horizontal: false, vertical: true, movementType: 'Elastic', elasticity: 0.1, inertia: true, decelerationRate: 0.135, scrollSensitivity: 30, scrollbarSize: 5, handleColor: '0.35 0.65 0.90 0.8', highlightColor: '0.5 0.8 1 1', pressedColor: '0.2 0.5 0.8 1', trackColor: '0 0 0 0.25', autoHide: false } });
            const players = [
                { name: 'Luma', status: 'Онлайн', color: GREEN },
                { name: 'xX_Shad0w_Xx', status: 'Онлайн', color: GREEN },
                { name: 'Neo', status: 'Онлайн', color: GREEN },
                { name: 'Reaper', status: 'AFK', color: GOLD },
                { name: 'Toxic', status: 'Онлайн', color: GREEN },
                { name: 'Ghost', status: 'Оффлайн', color: '0.5 0.5 0.52' },
                { name: 'Apex', status: 'Онлайн', color: GREEN },
                { name: 'Vortex', status: 'Оффлайн', color: '0.5 0.5 0.52' },
                { name: 'Warden', status: 'Онлайн', color: GREEN },
                { name: 'Slayer', status: 'AFK', color: GOLD },
                { name: 'Nomad', status: 'Онлайн', color: GREEN },
                { name: 'Blitz', status: 'Оффлайн', color: '0.5 0.5 0.52' }
            ];
            players.forEach((p, i) => {
                const row = createNode('panel', { name: `PlayerRow_${i + 1}`, rect: R('0 1', '1 1', `6 ${-40 * (i + 1)}`, `-6 ${-40 * i - 6}`), image: IMG(CARD + ' 0.9') });
                row.children.push(createNode('label', { name: `PlayerName_${i + 1}`, rect: R('0 0', '0.68 1', '14 0', '0 0'), text: TXT(p.name, { fontSize: 12, align: 'MiddleLeft', font: FONT.bold }) }));
                row.children.push(createNode('label', { name: `PlayerStatus_${i + 1}`, rect: R('0.68 0', '1 1', '0 0', '-12 0'), text: TXT(p.status, { fontSize: 11, align: 'MiddleRight', color: p.color + ' 1' }) }));
                list.children.push(row);
            });
            root.children.push(list);
            const actions = createNode('panel', { name: 'ActionsPanel', rect: R('0.46 0', '1 1', '12 74', '-18 -18'), image: IMG('0.07 0.08 0.10 0.55') });
            actions.children.push(createNode('label', { name: 'SelectedPlayer', rect: R('0 1', '1 1', '18 -44', '-18 -12'), text: TXT('Выбран: Luma', { fontSize: 14, font: FONT.bold, align: 'MiddleLeft', color: GOLD + ' 1' }) }));
            const acts = [
                { name: 'Кикнуть', color: ACCENT, cmd: 'admin.kick' },
                { name: 'Забанить', color: ACCENT, cmd: 'admin.ban' },
                { name: 'Замутить', color: GOLD, cmd: 'admin.mute' },
                { name: 'Телепорт к себе', color: BLUE, cmd: 'admin.tphere' },
                { name: 'Заморозить', color: BLUE, cmd: 'admin.freeze' },
                { name: 'Выдать предмет', color: GREEN, cmd: 'admin.give' }
            ];
            acts.forEach((a, i) => {
                const top = 54 + i * 50;
                actions.children.push(createNode('button', { name: `Action_${i + 1}`, rect: R('0 1', '1 1', `16 ${-top - 40}`, `-16 ${-top}`), button: BTN(a.color + ' 1', { command: a.cmd, normalColor: a.color + ' 1', highlightedColor: a.color + ' 1', pressedColor: '0.4 0.4 0.4 1' }), text: TXT(a.name, { fontSize: 13, font: FONT.bold }) }));
            });
            root.children.push(actions);
            root.children.push(mkInput('SearchInput', R('0 0', '0.46 0', '18 18', '-2 66'), '', ''));
            root.children.push(createNode('button', { name: 'RefreshBtn', rect: R('0.46 0', '1 0', '12 18', '-18 66'), button: BTN(BLUE + ' 1', { command: 'admin.refresh', normalColor: BLUE + ' 1', highlightedColor: BLUE_HI + ' 1', pressedColor: BLUE_LO + ' 1' }), text: TXT('Обновить список', { fontSize: 13, font: FONT.bold }) }));
            return [root];
        }

        if (templateKey === 'settings') {
            const root = createNode('panel', {
                name: 'SettingsPanel', layer: 'Overlay', cursorEnabled: true, keyboardEnabled: true,
                rect: R('0.5 0.5', '0.5 0.5', '-350 -260', '350 260'),
                image: IMG(DARK + ' 0.95', { material: BLUR_INGAME, slice: '8 8 8 8' })
            });
            mkHeader(root, 'НАСТРОЙКИ', 'Персональные настройки интерфейса');
            const toggles = [
                { name: 'Показывать HUD', on: true },
                { name: 'Звук уведомлений', on: true },
                { name: 'Автопринятие приглашений', on: false },
                { name: 'Скрывать чат в бою', on: false },
                { name: 'Компактный инвентарь', on: true }
            ];
            toggles.forEach((t, i) => {
                const top = 74 + i * 52;
                const row = createNode('panel', { name: `Setting_${i + 1}`, rect: R('0 1', '1 1', `16 ${-top - 44}`, `-16 ${-top}`), image: IMG(CARD + ' 0.7') });
                row.children.push(createNode('label', { name: `SettingName_${i + 1}`, rect: R('0 0', '0.7 1', '16 0', '0 0'), text: TXT(t.name, { fontSize: 13, align: 'MiddleLeft', font: FONT.bold }) }));
                row.children.push(createNode('button', { name: `SettingToggle_${i + 1}`, rect: R('0.7 0', '1 1', '0 10', '-16 -10'), button: BTN(t.on ? GREEN + ' 1' : '0.24 0.26 0.30 1', { command: 'settings.toggle ' + (i + 1), normalColor: t.on ? GREEN + ' 1' : '0.24 0.26 0.30 1', highlightedColor: t.on ? GREEN_HI + ' 1' : '0.30 0.33 0.38 1', pressedColor: t.on ? GREEN_LO + ' 1' : '0.18 0.20 0.24 1' }), text: TXT(t.on ? 'ВКЛ' : 'ВЫКЛ', { fontSize: 12, font: FONT.bold, color: t.on ? '0.08 0.10 0.06 1' : '0.75 0.77 0.82 1' }) }));
                root.children.push(row);
            });
            const volRow = createNode('panel', { name: 'VolumeSetting', rect: R('0 1', '1 1', '16 -384', '-16 -336'), image: IMG(CARD + ' 0.7') });
            volRow.children.push(createNode('label', { name: 'VolumeLabel', rect: R('0 0', '0.3 1', '16 0', '0 0'), text: TXT('Громкость', { fontSize: 13, align: 'MiddleLeft', font: FONT.bold }) }));
            volRow.children.push(mkBar('VolumeBar', BLUE, 0.65, R('0.3 0.5', '0.72 0.5', '0 -4', '-12 4')));
            volRow.children.push(createNode('label', { name: 'VolumeValue', rect: R('0.72 0', '1 1', '0 0', '-16 0'), text: TXT('65%', { fontSize: 13, align: 'MiddleRight', font: FONT.mono, color: BLUE_HI + ' 1' }) }));
            root.children.push(volRow);
            const nickRow = createNode('panel', { name: 'NickSetting', rect: R('0 1', '1 1', '16 -442', '-16 -394'), image: IMG(CARD + ' 0.7') });
            nickRow.children.push(createNode('label', { name: 'NickLabel', rect: R('0 0', '0.3 1', '16 0', '0 0'), text: TXT('Никнейм', { fontSize: 13, align: 'MiddleLeft', font: FONT.bold }) }));
            nickRow.children.push(mkInput('NickInput', R('0.3 0', '1 1', '0 8', '-16 -8'), 'Luma', 'settings.nick'));
            root.children.push(nickRow);
            root.children.push(createNode('button', { name: 'SaveSettings', rect: R('0 0', '1 0', '16 20', '-16 68'), button: BTN(GREEN + ' 1', { command: 'settings.save', normalColor: GREEN + ' 1', highlightedColor: GREEN_HI + ' 1', pressedColor: GREEN_LO + ' 1' }), text: TXT('Сохранить настройки', { fontSize: 14, font: FONT.bold, color: '0.08 0.10 0.06 1' }) }));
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
                layer: CUI_LAYERS.includes(el.parent) ? el.parent : 'Overlay',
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
            if (!parentName || CUI_LAYERS.includes(parentName)) {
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
        CUI_LAYERS,
        isCuiLayer,
        createNode,
        cloneNode,
        findNode,
        findParent,
        findRootOf,
        removeNode,
        flattenNodes,
        createTemplate,
        getTemplateCatalog: () => TEMPLATE_CATALOG.map(t => ({ ...t })),
        importFromRustJson
    };
})();
