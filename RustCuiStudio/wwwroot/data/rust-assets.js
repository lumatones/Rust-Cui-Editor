// Authentic Facepunch Rust / Oxide CUI Assets Catalog (2026)
window.RUST_ASSETS = {
    fonts: [
        { label: 'Roboto Condensed Regular', value: 'assets/content/ui/fonts/robotocondensed-regular.ttf', css: "'Roboto Condensed', 'Segoe UI', sans-serif", weight: 400 },
        { label: 'Roboto Condensed Bold', value: 'assets/content/ui/fonts/robotocondensed-bold.ttf', css: "'Roboto Condensed', 'Segoe UI', sans-serif", weight: 700 },
        { label: 'Droid Sans Mono', value: 'assets/content/ui/fonts/droidsansmono.ttf', css: "'Consolas', 'Cascadia Mono', monospace", weight: 400 },
        { label: 'Permanent Marker', value: 'assets/content/ui/fonts/permanentmarker.ttf', css: "'Comic Sans MS', 'Segoe Print', cursive", weight: 700 }
    ],

    layers: [
        { label: 'Overall (поверх всего)', value: 'Overall' },
        { label: 'Overlay (меню)', value: 'Overlay' },
        { label: 'OverlayNonScaled', value: 'OverlayNonScaled' },
        { label: 'Hud (игровой HUD)', value: 'Hud' },
        { label: 'Hud.Menu (игровое меню)', value: 'Hud.Menu' },
        { label: 'Under (под HUD)', value: 'Under' },
        { label: 'UnderNonScaled', value: 'UnderNonScaled' },
        { label: 'Inventory (инвентарь)', value: 'Inventory' },
        { label: 'Crafting (крафт)', value: 'Crafting' },
        { label: 'Contacts (контакты)', value: 'Contacts' },
        { label: 'Clans (кланы)', value: 'Clans' },
        { label: 'TechTree (технологии)', value: 'TechTree' },
        { label: 'Map (карта)', value: 'Map' }
    ],

    sprites: [
        { label: 'Без спрайта (Сплошной)', value: '', preview: 'solid' },
        { label: 'UI Rounded (Скруглённый)', value: 'assets/content/ui/ui.background.rounded.png', preview: 'rounded' },
        { label: 'UI Rounded TGA', value: 'assets/content/ui/ui.rounded.tga', preview: 'rounded' },
        { label: 'UI Background Tile (Плитка)', value: 'assets/content/ui/ui.background.tile.psd', preview: 'tile' },
        { label: 'UI Background TileTex', value: 'assets/content/ui/ui.background.tiletex.psd', preview: 'tile' },
        { label: 'Gradient Up (Градиент вверх)', value: 'assets/content/ui/ui.gradient.up.psd', preview: 'grad-up' },
        { label: 'Transparent Linear', value: 'assets/content/ui/ui.background.transparent.linear.psd', preview: 'grad-linear' },
        { label: 'Transparent Linear LTR', value: 'assets/content/ui/ui.background.transparent.linearltr.tga', preview: 'grad-ltr' },
        { label: 'Transparent Radial', value: 'assets/content/ui/ui.background.transparent.radial.psd', preview: 'grad-radial' },
        { label: 'Circle Gradient', value: 'assets/content/ui/ui.circlegradient.png', preview: 'circle' },
        { label: 'White TGA', value: 'assets/content/ui/ui.white.tga', preview: 'solid' },
        { label: 'Icon: Close (Крестик)', value: 'assets/icons/close.png', preview: 'icon', iconKey: 'close' },
        { label: 'Icon: Check (Галочка)', value: 'assets/icons/check.png', preview: 'icon', iconKey: 'check' },
        { label: 'Icon: Gear (Настройки)', value: 'assets/icons/gear.png', preview: 'icon', iconKey: 'gear' },
        { label: 'Icon: Store (Магазин)', value: 'assets/icons/store.png', preview: 'icon', iconKey: 'store' },
        { label: 'Icon: Info (Инфо)', value: 'assets/icons/info.png', preview: 'icon', iconKey: 'info' },
        { label: 'Icon: Warning (Внимание)', value: 'assets/icons/warning.png', preview: 'icon', iconKey: 'warning' },
        { label: 'Icon: Lock (Замок)', value: 'assets/icons/lock.png', preview: 'icon', iconKey: 'lock' },
        { label: 'Icon: Unlock (Открыто)', value: 'assets/icons/unlock.png', preview: 'icon', iconKey: 'unlock' },
        { label: 'Icon: Upgrade (Улучшить)', value: 'assets/icons/upgrade.png', preview: 'icon', iconKey: 'upgrade' },
        { label: 'Icon: Refresh (Обновить)', value: 'assets/icons/refresh.png', preview: 'icon', iconKey: 'refresh' },
        { label: 'Icon: Tools (Инструменты)', value: 'assets/icons/tools.png', preview: 'icon', iconKey: 'tools' },
        { label: 'Icon: Stopwatch (Таймер)', value: 'assets/icons/stopwatch.png', preview: 'icon', iconKey: 'stopwatch' },
        { label: 'Icon: Power (Питание)', value: 'assets/icons/power.png', preview: 'icon', iconKey: 'power' },
        { label: 'Icon: Star Active', value: 'assets/icons/favourite_active.png', preview: 'icon', iconKey: 'star' },
        { label: 'Icon: Rust Logo', value: 'assets/content/ui/ui.icon.rust.png', preview: 'icon', iconKey: 'rust' },
        { label: 'Icon: Skull', value: 'assets/icons/bite.png', preview: 'icon', iconKey: 'skull' },
        { label: 'Icon: Explosion', value: 'assets/icons/explosion.png', preview: 'icon', iconKey: 'explosion' },
        { label: 'Icon: Radiation / Warning', value: 'assets/icons/bleeding.png', preview: 'icon', iconKey: 'drop' }
    ],

    materials: [
        { label: 'Стандартный (Нет)', value: '' },
        { label: 'UI Background Blur (Размытие)', value: 'assets/content/ui/uibackgroundblur.mat' },
        { label: 'UI Blur IngameMenu (Сильное размытие)', value: 'assets/content/ui/uibackgroundblur-ingamemenu.mat' },
        { label: 'Icon Material (Иконки)', value: 'assets/icons/iconmaterial.mat' },
        { label: 'Grey Out Material (Ч/Б)', value: 'assets/icons/greyout.mat' },
        { label: 'Name Font Material', value: 'assets/content/ui/namefontmaterial.mat' }
    ],

    imageTypes: ['Simple', 'Sliced', 'Tiled', 'Filled'],
    textAligns: [
        'UpperLeft', 'UpperCenter', 'UpperRight',
        'MiddleLeft', 'MiddleCenter', 'MiddleRight',
        'LowerLeft', 'LowerCenter', 'LowerRight'
    ],
    verticalOverflows: ['Truncate', 'Overflow'],
    lineTypes: ['SingleLine', 'MultiLineSubmit', 'MultiLineNewline'],
    timerFormats: [
        'None', 'SecondsHundreth', 'MinutesSeconds', 'MinutesSecondsHundreth',
        'HoursMinutes', 'HoursMinutesSeconds', 'HoursMinutesSecondsMilliseconds',
        'HoursMinutesSecondsTenths', 'DaysHoursMinutes', 'DaysHoursMinutesSeconds', 'Custom'
    ],
    movementTypes: ['Elastic', 'Clamped', 'Unrestricted'],
    fitModes: ['Unconstrained', 'MinSize', 'PreferredSize'],
    gridCorners: ['UpperLeft', 'UpperRight', 'LowerLeft', 'LowerRight'],
    gridAxes: ['Horizontal', 'Vertical'],
    gridConstraints: ['Flexible', 'FixedColumnCount', 'FixedRowCount'],
    tooltipTypes: ['Default', 'AlwaysOnTop', 'AlwaysOnTopEmoji'],
    tooltipDelays: ['Short', 'Long'],
    tooltipPositions: ['Auto', 'Top', 'Bottom', 'Left', 'Right', 'TopLeft'],
    draggablePositionRpcs: ['NormalizedScreen', 'NormalizedParent', 'Relative', 'RelativeAnchor'],

    colorPresets: [
        { name: 'Rust Dark BG', rgba: '0.11 0.11 0.13 0.94', hex: '#1c1c21' },
        { name: 'Rust Card', rgba: '0.16 0.17 0.20 0.92', hex: '#292b33' },
        { name: 'Rust Overlay', rgba: '0.05 0.05 0.06 0.72', hex: '#0d0d0f' },
        { name: 'Rust Red', rgba: '0.80 0.28 0.20 1.00', hex: '#cd4632' },
        { name: 'Rust Green', rgba: '0.55 0.78 0.24 1.00', hex: '#8cc83c' },
        { name: 'Rust Blue', rgba: '0.204 0.596 0.859 1.00', hex: '#3498db' },
        { name: 'Rust Orange', rgba: '0.90 0.49 0.13 1.00', hex: '#e67e22' },
        { name: 'Rust Gold', rgba: '0.95 0.77 0.20 1.00', hex: '#f2c433' },
        { name: 'White', rgba: '1 1 1 1', hex: '#ffffff' },
        { name: 'Muted Text', rgba: '0.68 0.70 0.75 1', hex: '#adb3bf' },
        { name: 'Transparent', rgba: '0 0 0 0', hex: '#000000' }
    ],

    resolutions: [
        { label: '1920 × 1080 (Full HD 16:9)', w: 1920, h: 1080 },
        { label: '1280 × 720 (HD 16:9)', w: 1280, h: 720 },
        { label: '2560 × 1440 (QHD 16:9)', w: 2560, h: 1440 },
        { label: '2560 × 1080 (Ultrawide 21:9)', w: 2560, h: 1080 },
        { label: '1024 × 768 (4:3)', w: 1024, h: 768 }
    ],

    iconSvgs: {
        close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M18 6L6 18M6 6l12 12"/></svg>',
        check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M20 6L9 17l-5-5"/></svg>',
        gear: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 00.33 1.82l.06.06a2 2 0 01-2.83 2.83l-.06-.06a1.65 1.65 0 00-1.82-.33 1.65 1.65 0 00-1 1.51V21a2 2 0 01-4 0v-.09A1.65 1.65 0 009 19.4a1.65 1.65 0 00-1.82.33l-.06.06a2 2 0 01-2.83-2.83l.06-.06a1.65 1.65 0 00.33-1.82 1.65 1.65 0 00-1.51-1H3a2 2 0 010-4h.09A1.65 1.65 0 004.6 9a1.65 1.65 0 00-.33-1.82l-.06-.06a2 2 0 012.83-2.83l.06.06a1.65 1.65 0 001.82.33H9a1.65 1.65 0 001-1.51V3a2 2 0 014 0v.09a1.65 1.65 0 001 1.51 1.65 1.65 0 001.82-.33l.06-.06a2 2 0 012.83 2.83l-.06.06a1.65 1.65 0 00-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 010 4h-.09c-.66 0-1.25.4-1.51 1z"/></svg>',
        store: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 2L3 6v14a2 2 0 002 2h14a2 2 0 002-2V6l-3-4zM3 6h18"/><path d="M16 10a4 4 0 01-8 0"/></svg>',
        info: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/></svg>',
        warning: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0zM12 9v4M12 17h.01"/></svg>',
        lock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0110 0v4"/></svg>',
        unlock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 019.9-1"/></svg>',
        upgrade: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M12 19V5M5 12l7-7 7 7"/></svg>',
        refresh: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M23 4v6h-6M1 20v-6h6"/><path d="M3.51 9a9 9 0 0114.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0020.49 15"/></svg>',
        tools: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14.7 6.3a1 1 0 000 1.4l1.6 1.6a1 1 0 001.4 0l3.77-3.77a6 6 0 01-7.94 7.94l-6.91 6.91a2.12 2.12 0 01-3-3l6.91-6.91a6 6 0 017.94-7.94l-3.76 3.76z"/></svg>',
        stopwatch: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l2 2M5 3L2 6M22 6l-3-3M10 2h4"/></svg>',
        power: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18.36 6.64a9 9 0 11-12.73 0M12 2v10"/></svg>',
        star: '<svg viewBox="0 0 24 24" fill="currentColor"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>',
        rust: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2L2 7v10l10 5 10-5V7L12 2zm0 2.5l6.5 3.25L12 11 5.5 7.75 12 4.5zM4 9.5l7 3.5v6.5l-7-3.5V9.5zm9 10V13l7-3.5V16l-7 3.5z"/></svg>',
        skull: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="10" r="7"/><circle cx="9.5" cy="9.5" r="1" fill="currentColor"/><circle cx="14.5" cy="9.5" r="1" fill="currentColor"/><path d="M9 17v3h6v-3"/></svg>',
        explosion: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="12 2 15 8 22 6 17 12 22 18 15 16 12 22 9 16 2 18 7 12 2 6 9 8 12 2"/></svg>',
        drop: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2.69l5.66 5.66a8 8 0 11-11.31 0z"/></svg>'
    }
};
