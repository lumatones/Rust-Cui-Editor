// Rust CUI Studio — icon system.
// Consistent 24px stroke icons (1.6px, round caps) rendered as inline SVG.
// Replaces the emoji used previously; color follows `currentColor`.
window.CuiIcons = (() => {
    const S = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">';

    const P = {
        panel: '<rect x="3.5" y="3.5" width="17" height="17" rx="2"/>',
        button: '<rect x="3" y="3" width="18" height="18" rx="4"/><circle cx="12" cy="12" r="2.2"/>',
        label: '<path d="M5 5l7 14 7-14"/><path d="M8.5 10h7"/>',
        image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.4"/><path d="M21 15.5l-4.5-4.5L6 21"/>',
        rawimage: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M8 21l6-8 3 3"/>',
        itemicon: '<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3z"/><path d="M12 12l8-4.5M12 12v9M12 12L4 7.5"/>',
        input: '<rect x="3" y="6" width="18" height="12" rx="2"/><path d="M7 9.5h6M7 14.5h3"/>',
        countdown: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
        scrollview: '<path d="M8 6h12M8 12h12M8 18h12"/><path d="M4 6h.01M4 12h.01M4 18h.01"/>',
        hlayout: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M12 4v16"/>',
        vlayout: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 12h18"/>',
        gridlayout: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M12 4v16M3 12h18"/>',
        layers: '<path d="M12 3l9 5-9 5-9-5 9-5z"/><path d="M3 13l9 5 9-5"/>',
        elements: '<rect x="4" y="4" width="7" height="7" rx="1"/><circle cx="16.5" cy="7.5" r="3.5"/><path d="M6 20l4.5-7L15 20z"/>',
        assets: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M9 13h6"/>',
        photos: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M21 15.5l-4.5-4.5L6 21"/><circle cx="8.5" cy="8.5" r="1.4"/>',
        undo: '<path d="M9 14L4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 010 11H11"/>',
        redo: '<path d="M15 14l5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 000 11H13"/>',
        plus: '<path d="M12 5v14M5 12h14"/>',
        open: '<path d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2V7z"/>',
        save: '<path d="M19 21H5a2 2 0 01-2-2V5a2 2 0 012-2h11l5 5v11a2 2 0 01-2 2z"/><path d="M17 21v-8H7v8M7 3v5h8"/>',
        import: '<path d="M12 16V4M7 9l5-5 5 5"/><path d="M5 20h14"/>',
        close: '<path d="M18 6L6 18M6 6l12 12"/>',
        copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 012-2h10"/>',
        download: '<path d="M12 4v11M7 11l5 5 5-5"/><path d="M5 20h14"/>',
        edit: '<path d="M17 3l4 4L8 20l-5 1 1-5L17 3z"/><path d="M14 6l4 4"/>',
        reset: '<path d="M3 12a9 9 0 109-9"/><path d="M3 4v5h5"/>',
        analyze: '<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z"/>',
        zoomIn: '<circle cx="11" cy="11" r="7"/><path d="M21 21l-4-4M11 8v6M8 11h6"/>',
        zoomOut: '<circle cx="11" cy="11" r="7"/><path d="M21 21l-4-4M8 11h6"/>',
        fit: '<path d="M8 3H5a2 2 0 00-2 2v3M16 3h3a2 2 0 012 2v3M8 21H5a2 2 0 01-2-2v-3M16 21h3a2 2 0 002-2v-3"/>',
        chevron: '<path d="M6 9l6 6 6-6"/>',
        // Template / semantic icons
        shop: '<circle cx="9" cy="20" r="1.4"/><circle cx="17" cy="20" r="1.4"/><path d="M3 4h2l2.4 12h11.2L21 8H6"/>',
        menu: '<path d="M14 3H7a2 2 0 00-2 2v14a2 2 0 002 2h10a2 2 0 002-2V8l-5-5z"/><path d="M14 3v5h5M9 13h6M9 17h6"/>',
        hud: '<path d="M12 15l3.5-5"/><path d="M4 18a8 8 0 1116 0"/>',
        blank: '<rect x="4" y="4" width="16" height="16" rx="2" stroke-dasharray="3 3"/>',
        kit: '<rect x="3" y="8" width="18" height="4" rx="1"/><path d="M5 12v7h14v-7M12 8v11"/>',
        bank: '<rect x="3" y="6" width="18" height="13" rx="2"/><path d="M3 10h18M16 15h.01"/>',
        vip: '<path d="M3 8l4.5 4L12 6l4.5 6L21 8v9H3V8z"/>',
        leaderboard: '<path d="M8 4h8v6a4 4 0 01-8 0V4z"/><path d="M8 6H5a3 3 0 003 4M16 6h3a3 3 0 01-3 4M12 14v3M8 20h8M9 17h6"/>',
        notify: '<path d="M6 9a6 6 0 0112 0c0 5 2 6 2 6H4s2-1 2-6"/><path d="M10 20a2 2 0 004 0"/>',
        teleport: '<path d="M12 21s7-6.1 7-11a7 7 0 10-14 0c0 4.9 7 11 7 11z"/><circle cx="12" cy="10" r="2.4"/>',
        quests: '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V3h6v1M9 9.5h6M9 13.5h6M9 17h4"/>',
        craft: '<path d="M14 6l4-4 4 4-4 4-4-4z"/><path d="M3 21l9-9"/><path d="M12 9l3 3"/>',
        vote: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
        clan: '<circle cx="9" cy="8" r="3.4"/><path d="M3 20a6 6 0 0112 0"/><path d="M16 5.5a3.4 3.4 0 010 6.8M17 20a6 6 0 00-4-5.6"/>',
        admin: '<path d="M12 3l8 3v6c0 4.4-3.4 7.4-8 9-4.6-1.6-8-4.6-8-9V6l8-3z"/><path d="M9 12l2 2 4-4"/>',
        settings: '<path d="M4 6h16M4 12h16M4 18h16"/><circle cx="9" cy="6" r="2" fill="var(--bg-panel, #131518)"/><circle cx="15" cy="12" r="2" fill="var(--bg-panel, #131518)"/><circle cx="7" cy="18" r="2" fill="var(--bg-panel, #131518)"/>',
        eye: '<path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12z"/><circle cx="12" cy="12" r="2.8"/>',
        eyeOff: '<path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12z"/><path d="M4 4l16 16"/>',
        lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 018 0v3"/>',
        unlock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 017.5-1.6"/>',
        duplicate: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 012-2h10"/>',
        trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6"/>',
        warning: '<path d="M12 3l10 18H2L12 3z"/><path d="M12 10v4M12 17.5h.01"/>',
        check: '<path d="M4 12l5 5L20 7"/>',
        folder: '<path d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2V7z"/>',
        spark: '<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z"/>',
        globe: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.6 2.4 2.6 14.6 0 17M12 3.5c-2.6 2.4-2.6 14.6 0 17"/>',
        search: '<circle cx="11" cy="11" r="7"/><path d="M21 21l-4-4"/>'
    };

    function svg(name, cls) {
        const body = P[name] || '';
        return `${S}${body}</svg>`;
    }

    // Hydrate any element with [data-icon="name"] (replaces its children).
    function hydrate(root) {
        const scope = root || document;
        scope.querySelectorAll('[data-icon]').forEach(el => {
            const name = el.getAttribute('data-icon');
            el.innerHTML = svg(name);
        });
    }

    // Re-run after dynamic DOM updates that may include [data-icon] placeholders.
    document.addEventListener('DOMContentLoaded', () => hydrate(document));

    return { svg, hydrate, names: Object.keys(P) };
})();
