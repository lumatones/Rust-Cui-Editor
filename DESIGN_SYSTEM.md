# Rust CUI Studio — Design System

Единая визуальная система для редактора (`wwwroot/css/design-system.css`), WPF-лаунчера (`MainWindow.xaml`) и portable-установщика.

## 1. Принципы

- **Инструмент, не декорация.** Motion подчёркивает изменение состояния, а не отвлекает от работы.
- **Rust identity + нейтральная рабочая поверхность.** Брендовый rust-красный используется точечно, синий accent — для выбора и интерактива.
- **Иерархия через поверхность.** Рабочая область темнее панелей, elevated-карточки немного светлее, модалки имеют явный контур.
- **Доступность обязательна.** Focus-visible, читаемый текст, reduced motion.
- **Скорость важнее анимации.** 120–300 мс, никаких длинных «вау»-анимаций.

## 2. Цветовые токены

| Токен | Значение | Использование |
|---|---|---|
| `bg-root` | `#0E1014` | Фон приложения |
| `bg-panel` | `#171A20` | Панели, sidebar, нижний dock |
| `bg-elevated` | `#20242C` | Карточки, кнопки, elevated UI |
| `bg-input` | `#11141A` | Инпуты, поиск, кодовые поверхности |
| `border` | `#2A2F39` | Обычный контур |
| `border-strong` | `#3B4250` | Hover/выделенный контур |
| `text-main` | `#F2F5FA` | Основной текст |
| `text-muted` | `#9AA3B2` | Вторичный текст |
| `text-dim` | `#697283` | Подписи, подсказки |
| `accent` | `#38A8FF` | Выбор, фокус, активные элементы |
| `rust-red` | `#D4553F` | Бренд, CTA, warning |
| `rust-green` | `#9AD64A` | Успех, предметы |
| `rust-gold` | `#F5CA45` | Медиа, предупреждения |
| `danger` | `#EF5B60` | Ошибки и удаление |

В WPF те же токены объявлены как `SolidColorBrush` ресурсы: `BgRootBrush`, `BgPanelBrush`, `AccentBrush`, `RustRedBrush`, `SuccessBrush` и т.д.

## 3. Типографика

- UI: `Segoe UI Variable` → `Segoe UI` → system fallback.
- Код: `Cascadia Code` → `Consolas` → monospace.
- Базовый текст редактора: 12–13 px.
- Подписи: 10–11 px, не ниже читаемого минимума.
- Заголовки: semibold, не злоупотреблять uppercase.

## 4. Отступы и формы

Ритм: **4 / 6 / 8 / 10 / 12 / 14 / 16 / 20 / 24 px**.

Радиусы:
- input / small control: 2 px;
- button / panel: 2 px;
- card / modal: 2–4 px;
- без pill-форм; статусные индикаторы — точка + текст, SHA-бейдж — нейтральный прямоугольник.

Тени используются для иерархии, не как декоративный эффект на каждом элементе.

## 5. Motion

### Токены

| Токен | Значение | Использование |
|---|---|---|
| `motion-fast` | 120 ms | Hover, focus, мелкие состояния |
| `motion-base` | 180 ms | Панели, tabs, toast |
| `motion-slow` | 300 ms | Вход окна, hero, большие переходы |
| `ease-standard` | `cubic-bezier(0.2, 0.8, 0.2, 1)` | Общие переходы |
| `ease-enter` | `cubic-bezier(0.16, 1, 0.3, 1)` | Появление элементов |

### Редактор (CSS)

- **Motion Studio 2.0:** floating glass-панели, центрированный mode switch с скользящим glider, canvas chrome, editorial inspector cards и topbar с dropdown-импортом.
- Вход: topbar slide-down, sidebars slide-in, center stage scale/fade, canvas chrome fade-up; задержки 40–120 ms.
- Mode switch: glider 340 ms spring; смена Editor/Preview/Code — view fade + 7 px lift.
- Buttons: hover lift + sheen, press scale 0.985, focus ring; панельные вкладки — анимированный underline.
- Selection: пульсирующий cyan glow; handles и snap guides остаются мгновенными.
- `ds-fade-up` — появление панелей, toast, preview HUD.
- `ds-scale-in` — модалки и контекстные меню.
- `ds-pulse` — live/status indicator.
- `prefers-reduced-motion` — отключает анимации.
- Не анимируются постоянно перерисовываемые ноды CUI и canvas-transform, чтобы не было мерцания и лага.

### Лаунчер (WPF)

Реализация: `MainWindow.xaml` + `MainWindow.xaml.cs`.

- Вход окна: fade + slide 14 px, 360 ms.
- Hero glow: мягкое появление тёплой aurora-подсветки.
- **3D hero:** аирдроп supply crate Rust — военно-зелёный корпус с утопленными панелями, заклёпками, вентиляцией, угловыми накладками, латчами, боковыми ручками, hazard-полосой и трафаретными R на фронте и крышке. Сверху — пульсирующий cyan-маячок.
- 3D motion: вращение 28 s, наклон 6°, покачивание 5.2 s, парение 3.4 s, пульс маячка 2.6 s, mouse tilt до 14°/10°. Всё отключается при reduced motion.
- Hero background: два медленно дрейфующих aurora-поля, виньетка и мягкий световой контакт под ящиком. Никакой сетки, HUD-засечек, орбит и технических бейджей.
- Hero layout: status-индикатор без плашки (точка + текст), eyebrow + версия, крупный display-заголовок с mixed weight, градиентная линейка, tagline, meta-строка и большая 3D-сцена.
- Hero stage упакован в `Viewbox` (`DownOnly`), поэтому сцена корректно уменьшается при минимальном размере окна.
- Lower deck: редакционный блок LATEST RELEASE (крупная версия, stable channel, scroll notes) + компактный системный список Editor / Runtime / Updates без одинаковых карточек.
- Settings: двухколоночный «Центр управления» — обновления и пути слева, диагностика и About справа; aurora-фон и крупный водяной знак RUST.
- Вход: hero identity, lower deck и command dock появляются каскадом (fade + 10–18 px slide).
- Вкладки Обзор/Настройки: fade + 10 px slide, 180 ms.
- Busy/status dot: пульс масштаба и opacity, 850 ms.
- Появление кнопки обновления и уведомления «Настройки сохранены» — fade/slide.
- CTA «Запустить Studio»: rust-gradient, мягкая тень, hover scale 1.025, press scale 0.975 и клавиша `ENTER`; Enter запускает, Esc закрывает/возвращает из настроек, F5 проверяет обновления.
- **Contamination system:** пока лаунчер занят (проверка/загрузка обновления) по окну расползается процедурная «инфекция» — органические вены с glow-подложкой, дрейфующие споры, пульсирующие узлы и светящийся «фронт» у головы прогресс-бара. Прогресс-бар и 3D-маячок заливаются токсично-зелёным, статус глитчит посимвольно. По завершении работы заражение само «рассасывается» за 620 ms.
- Ambient: 26 частиц пыли дрейфуют в фоне, вертикальный scan-band проходит по окну каждые 6 s (усиливается при заражении).
- `SystemParameters.ClientAreaAnimation` отключает motion, если пользователь выключил анимации Windows.

### Reduced motion

- CSS: `@media (prefers-reduced-motion: reduce)`.
- WPF: `SystemParameters.ClientAreaAnimation`.
- Никакой бесконечной декоративной анимации в фоне редактора.

## 6. Компоненты

### Кнопки

- Primary: rust-gradient, заметный CTA.
- Secondary: elevated surface, hover по border/background.
- Icon: 30–34 px, tooltip обязателен.
- Active/pressed: scale 0.985 или изменение поверхности, без резких скачков.

### Панели

- Sidebar: тёмная поверхность, активная вкладка подчёркивается accent-линией.
- Inspector: секции как карточки, не сплошная простыня полей.
- Layers: выбранная строка — accent-tinted фон + левая линия.
- Code: тёмная поверхность, monospace, ясные формат-tabs.

### Модалки и toast

- Backdrop: затемнение + blur.
- Dialog: radius 14, shadow, быстрый scale/fade.
- Toast: 180 ms fade-up, автоматическое исчезновение, без блокировки работы.

## 7. Что не делать

- Не использовать большие bounce-анимации.
- Не анимировать каждую строку дерева при каждом render.
- Не анимировать `canvas-world` во время drag/pan.
- Не делать белые placeholder-блоки вместо изображений.
- Не использовать accent на каждом тексте.
- Не добавлять вечную пульсацию к обычным статусам «готово».

## 8. Проверка

- Editor: открыть `wwwroot/index.html` и проверить responsive/animation в узком и широком окне.
- Launcher: собрать `RustCuiLauncher`, проверить startup, переходы, busy pulse, update CTA.
- Reduced motion: отключить анимации в Windows и проверить, что интерфейс остаётся рабочим.
- Контраст: основной текст и подписи должны читаться без увеличения.
