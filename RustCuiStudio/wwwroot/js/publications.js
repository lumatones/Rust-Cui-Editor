// Rust CUI Studio — "Публикации" (community publications gallery).
// Talks to a self-hosted RustCuiHub backend (see /RustCuiHub). Supports accounts,
// browsing, publishing, import and paid works (price + external payment link).
window.CuiPublications = (() => {

    const LS_URL = 'rcs_hub_url';
    const LS_TOKEN = 'rcs_hub_token';
    const LS_USER = 'rcs_hub_user';

    let host = null;        // callbacks injected by app.js
    let root = null;        // #publicationsViewport element
    let state = {
        url: localStorage.getItem(LS_URL) || '',
        token: localStorage.getItem(LS_TOKEN) || '',
        user: localStorage.getItem(LS_USER) || '',
        items: [],
        busy: false,
        error: '',
        view: 'catalog'      // 'catalog' | 'login' | 'register' | 'publish'
    };

    function esc(s) {
        return String(s ?? '')
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }

    function savePrefs() {
        localStorage.setItem(LS_URL, state.url);
        localStorage.setItem(LS_TOKEN, state.token);
        localStorage.setItem(LS_USER, state.user);
    }

    async function api(path, opts = {}) {
        if (!state.url) throw new Error('Не указан адрес хаба.');
        const headers = new Headers(opts.headers || {});
        if (opts.json !== undefined) headers.set('Content-Type', 'application/json');
        if (state.token) headers.set('Authorization', 'Bearer ' + state.token);
        const res = await fetch(state.url.replace(/\/+$/, '') + path, {
            method: opts.method || 'GET',
            headers,
            body: opts.json !== undefined ? JSON.stringify(opts.json) : undefined
        });
        if (!res.ok) {
            let msg = `Ошибка ${res.status}`;
            try { const j = await res.json(); if (j && j.error) msg = j.error; } catch {}
            throw new Error(msg);
        }
        return res.json();
    }

    function render() {
        if (!root) return;
        const connected = Boolean(state.url);
        const authed = Boolean(state.token && state.user);

        root.innerHTML = `
            <div class="pub-shell">
                <div class="pub-toolbar">
                    <div class="pub-field">
                        <label>Хаб (RustCuiHub)</label>
                        <input type="text" id="pubUrl" class="search-input" placeholder="https://hub.example.com или http://localhost:8080" value="${esc(state.url)}" />
                    </div>
                    <button class="tb-btn" id="pubRefresh" ${connected ? '' : 'disabled'}>Обновить</button>
                    <div class="divider-v"></div>
                    ${authed ? `
                        <span class="pub-user"><span class="dot dot-green"></span> ${esc(state.user)}</span>
                        <button class="tb-btn" id="pubPublish">Опубликовать</button>
                        <button class="tb-btn" id="pubLogout">Выйти</button>
                    ` : `
                        <button class="tb-btn" id="pubLogin">Войти</button>
                        <button class="tb-btn" id="pubRegister">Регистрация</button>
                    `}
                </div>

                ${state.error ? `<div class="pub-error">${esc(state.error)}</div>` : ''}

                ${state.view === 'login' || state.view === 'register' ? renderAuth() : ''}
                ${state.view === 'publish' ? renderPublish() : ''}
                ${state.view === 'catalog' ? renderCatalog() : ''}
            </div>`;

        window.CuiIcons?.hydrate(root);
        wireEvents();
    }

    function renderAuth() {
        const isRegister = state.view === 'register';
        return `
            <div class="pub-card pub-narrow">
                <h3>${isRegister ? 'Создать аккаунт' : 'Вход в хаб'}</h3>
                <p class="pub-muted">${isRegister ? 'Логин 3–32 символа, пароль от 6 символов.' : 'Войдите, чтобы публиковать свои работы.'}</p>
                <input type="text" id="pubAuthUser" class="search-input" placeholder="Логин" />
                <input type="password" id="pubAuthPass" class="search-input" placeholder="Пароль" />
                <div class="pub-actions">
                    <button class="tb-btn" data-pub-back>Назад</button>
                    <button class="tb-primary-btn" id="pubAuthGo">${isRegister ? 'Создать' : 'Войти'}</button>
                </div>
            </div>`;
    }

    function renderPublish() {
        return `
            <div class="pub-card pub-narrow">
                <h3>Опубликовать проект</h3>
                <p class="pub-muted">Ваш текущий макет будет загружен в хаб. За цену можно добавить ссылку на оплату (Boosty / PayPal и т.п.) — хаб сам деньги не обрабатывает.</p>
                <label>Название</label>
                <input type="text" id="pubTitle" class="search-input" value="${esc(host?.getProjectName?.() || '')}" />
                <label>Описание</label>
                <textarea id="pubDesc" class="insp-textarea" rows="3"></textarea>
                <label>Категория</label>
                <input type="text" id="pubCat" class="search-input" placeholder="shop, hud, menu, admin…" />
                <div class="pub-row">
                    <div class="pub-field">
                        <label>Цена (0 — бесплатно)</label>
                        <input type="number" id="pubPrice" class="search-input" min="0" step="0.01" value="0" />
                    </div>
                    <div class="pub-field">
                        <label>Ссылка на оплату (для платных)</label>
                        <input type="text" id="pubPay" class="search-input" placeholder="https://boosty.to/…" />
                    </div>
                </div>
                <div class="pub-actions">
                    <button class="tb-btn" data-pub-back>Назад</button>
                    <button class="tb-primary-btn" id="pubDoPublish">Опубликовать</button>
                </div>
            </div>`;
    }

    function renderCatalog() {
        if (state.busy) return `<div class="pub-empty">Загрузка каталога…</div>`;
        if (!state.url) {
            return `<div class="pub-empty">
                <div class="ie-icon" data-icon="globe"></div>
                <strong>Хаб не настроен</strong>
                <p>Укажите адрес RustCuiHub сверху — собственного или публичного сервера — чтобы видеть работы сообщества и публиковать свои.</p>
            </div>`;
        }
        if (!state.items.length) {
            return `<div class="pub-empty">
                <div class="ie-icon" data-icon="spark"></div>
                <strong>Пока пусто</strong>
                <p>Здесь появятся опубликованные работы. Станьте первым автором!</p>
            </div>`;
        }
        return `<div class="pub-grid">
            ${state.items.map(p => `
                <article class="pub-tile">
                    <header>
                        <h4>${esc(p.title)}</h4>
                        <span class="pub-price ${p.isPaid ? 'paid' : 'free'}">${p.isPaid ? `$${Number(p.price).toFixed(2)}` : 'Бесплатно'}</span>
                    </header>
                    <div class="pub-meta">
                        <span>${esc(p.author)}</span>
                        ${p.category ? `<span class="pub-tag">${esc(p.category)}</span>` : ''}
                        <span title="Загрузок">↓ ${p.downloads}</span>
                    </div>
                    ${p.description ? `<p class="pub-desc">${esc(p.description)}</p>` : ''}
                    <footer>
                        <button class="tb-btn" data-pub-import="${p.id}" ${p.isPaid ? 'disabled title="Сначала оплатите у автора"' : ''}>Открыть в редакторе</button>
                        ${p.isPaid ? `<button class="tb-primary-btn" data-pub-buy="${p.id}" ${p.paymentUrl ? '' : 'disabled'}>Купить</button>` : ''}
                    </footer>
                </article>`).join('')}
            </div>`;
    }

    function wireEvents() {
        root.querySelectorAll('[data-pub-back]').forEach(b => b.addEventListener('click', () => { state.view = 'catalog'; render(); }));
        root.querySelectorAll('[data-pub-import]').forEach(b => b.addEventListener('click', () => importPublication(Number(b.dataset.pubImport))));
        root.querySelectorAll('[data-pub-buy]').forEach(b => b.addEventListener('click', () => buyPublication(Number(b.dataset.pubBuy))));

        const urlInput = root.querySelector('#pubUrl');
        if (urlInput) urlInput.addEventListener('change', () => { state.url = urlInput.value.trim(); savePrefs(); refresh(); });

        const refresh = root.querySelector('#pubRefresh');
        if (refresh) refresh.addEventListener('click', refresh);

        const login = root.querySelector('#pubLogin');
        if (login) login.addEventListener('click', () => { state.view = 'login'; state.error = ''; render(); });
        const register = root.querySelector('#pubRegister');
        if (register) register.addEventListener('click', () => { state.view = 'register'; state.error = ''; render(); });
        const publish = root.querySelector('#pubPublish');
        if (publish) publish.addEventListener('click', () => { state.view = 'publish'; state.error = ''; render(); });
        const logout = root.querySelector('#pubLogout');
        if (logout) logout.addEventListener('click', doLogout);

        const authGo = root.querySelector('#pubAuthGo');
        if (authGo) authGo.addEventListener('click', doAuth);
        const doPublish = root.querySelector('#pubDoPublish');
        if (doPublish) doPublish.addEventListener('click', doPublishAction);
    }

    async function doAuth() {
        const u = root.querySelector('#pubAuthUser')?.value?.trim() || '';
        const p = root.querySelector('#pubAuthPass')?.value || '';
        if (!u || !p) { state.error = 'Укажите логин и пароль.'; render(); return; }
        state.busy = true; state.error = ''; render();
        try {
            const res = await api(state.view === 'register' ? '/api/auth/register' : '/api/auth/login', { method: 'POST', json: { username: u, password: p } });
            state.token = res.token;
            state.user = res.user.username;
            state.view = 'catalog';
            savePrefs();
            host?.toast?.(state.view === 'register' ? 'Аккаунт создан' : 'Вы вошли');
            await refresh();
        } catch (e) {
            state.error = e.message; state.busy = false; render();
        }
    }

    async function doLogout() {
        try { await api('/api/auth/logout', { method: 'POST' }); } catch {}
        state.token = ''; state.user = ''; state.view = 'catalog'; savePrefs(); render();
        host?.toast?.('Вы вышли из хаба');
    }

    async function doPublishAction() {
        const title = root.querySelector('#pubTitle')?.value?.trim() || '';
        const description = root.querySelector('#pubDesc')?.value?.trim() || '';
        const category = root.querySelector('#pubCat')?.value?.trim() || '';
        const price = Number(root.querySelector('#pubPrice')?.value || 0);
        const paymentUrl = root.querySelector('#pubPay')?.value?.trim() || '';
        if (!title) { state.error = 'Укажите название.'; render(); return; }
        if (!host?.getProject) { state.error = 'Не удалось получить проект.'; return; }
        const project = host.getProject();
        if (!project || !project.roots || !project.roots.length) { state.error = 'В редакторе нет элементов для публикации.'; render(); return; }

        state.busy = true; state.error = ''; render();
        try {
            await api('/api/publications', { method: 'POST', json: { title, description, category, price, paymentUrl, project } });
            state.view = 'catalog';
            host?.toast?.(`Опубликовано: ${title}`);
            await refresh();
        } catch (e) {
            state.error = e.message; state.busy = false; render();
        }
    }

    async function importPublication(id) {
        state.busy = true; render();
        try {
            const p = await api(`/api/publications/${id}`);
            if (!p || !p.project) throw new Error('У публикации нет проекта.');
            host?.importProject?.(p.project, p.title);
        } catch (e) {
            state.error = e.message; state.busy = false; render();
        }
    }

    function buyPublication(id) {
        const p = state.items.find(x => x.id === id);
        if (!p || !p.paymentUrl) return;
        window.open(p.paymentUrl, '_blank', 'noopener,noreferrer');
    }

    async function refresh() {
        if (!state.url) { state.items = []; state.error = ''; render(); return; }
        state.busy = true; state.error = ''; render();
        try {
            const res = await api('/api/publications');
            state.items = res.items || [];
        } catch (e) {
            state.error = e.message;
            state.items = [];
        }
        state.busy = false; render();
    }

    return {
        init(opts) {
            host = opts;
            root = document.getElementById('publicationsViewport');
            render();
        },
        setActive(active) {
            if (active) refresh();
        }
    };
})();
