# Rust CUI Studio & Launcher — Полный план работы (Work Plan)

> Базовая версия аудита: **v1.1.2 / 1.1.3** (`updates/latest.json` → `1.1.2`, `.csproj` → `1.1.3`).  
> Юнит-тесты на момент составления плана: **33 / 33** (`node --test RustCuiStudio/tests/tests/*.test.js`).

Этот документ объединяет практический план развития **Лаунчера** (`RustCuiLauncher`, `RustCuiInstaller`) и **Студии** (`RustCuiStudio` + `wwwroot`) с конкретными задачами, затрагиваемыми файлами и критериями готовности (DoD).

---

## 1. Сводка аудита (точка старта)

### Что уже работает хорошо
- Единая версия `1.1.3` в `RustCuiLauncher/RustCuiLauncher.csproj` и `RustCuiStudio/RustCuiStudio.csproj`.
- Надёжный апдейтер в `RustCuiLauncher/MainWindow.xaml.cs`: проверка SHA-256 архива и `RustCuiStudio.dll`, атомарная замена, self-update стаба лаунчера, учёт `SystemParameters.ClientAreaAnimation`.
- Локальный сервер в `RustCuiStudio/App.xaml.cs`: строгий CSP, `X-Frame-Options: DENY`, проверка `Origin` и `X-Session-Token` через `FixedTimeEquals`.
- Безопасный вычислитель выражений в `RustCuiStudio/wwwroot/js/cui-importer.js` (без `eval`).
- 33 зелёных unit-теста на модель, кодоген и импортёр.

### Главные проблемы, которые закрывает этот план
| Область | Проблема сейчас | Где в коде |
|---|---|---|
| Лаунчер | Монолитный code-behind (1009 строк), нет отмены загрузки, Rollback и Repair | `RustCuiLauncher/MainWindow.xaml.cs` |
| Инсталлятор | Устаревший плоский WinForms UI, выбивается из дизайн-системы | `RustCuiInstaller/PortableSetup.cs` |
| Хост Студии | Внешний `msedge.exe`/`chrome.exe` вместо WebView2, токен `?t=` в URL, TOCTOU-окно в `GetFreeTcpPort` | `RustCuiStudio/App.xaml.cs` |
| Фронтенд | Монолит `app.js` (146 КБ), глобальные `window.*`, нет TypeScript и сборщика | `RustCuiStudio/wwwroot/js/app.js` |
| Рендерер | Падение на системные шрифты (`Segoe UI`), полная перерисовка `innerHTML = ''`, нет 1280×720 scaling | `RustCuiStudio/wwwroot/js/cui-renderer.js` |
| Ресурсы | Иконки предметов грузятся с внешнего домена `czechrust.eu` | `RustCuiStudio/wwwroot/data/rust-items.js` |
| Импорт / Кодоген | Импорт C# на регулярках + глобальный `CURRENT_SCOPE`; нет compile-validation C# | `cui-importer.js`, `cui-codegen.js` |

---

## 2. План работ: Лаунчер и Инсталлятор

### Фаза L1 — Декомпозиция и надёжность (1–2 недели)
**Цель:** убрать монолит из `MainWindow.xaml.cs`, дать пользователю контроль над загрузкой и восстановлением.

- [x] **Вынести логику из `RustCuiLauncher/MainWindow.xaml.cs` в сервисы:**
  - `Versioning.cs` — сравнение версий (извлечено и покрыто тестами).
  - `ReleaseManifestClient.cs` — загрузка/парсинг `latest.json`/`beta.json`, changelog и проверка ECDSA-подписи манифеста (извлечено и покрыто тестами).
  - `Services/LauncherConfigStore.cs`, `Services/ShortcutService.cs`, `Services/MotionHelper.cs`, `Services/UpdateService.cs` — конфигурация, недавние проекты, ярлык, анимации, атомарные обновления, откат и диагностический ZIP вынесены из code-behind.
- [x] **Отмена загрузки и телеметрия прогресса:**
  - `CancellationTokenSource` в `DownloadAndApplyUpdateAsync`, кнопка «Отмена», скорость (МБ/с) и примерное оставшееся время.
- [x] **Кнопка «Проверить и починить» (Repair):**
  - Проверка наличия и SHA-256 `app/RustCuiStudio.dll`, перекачка при сбое.
- [x] **Сбор диагностического архива:**
  - Кнопка «Собрать отчёт»: `launcher.log`, `studio.log`, `version.json`, `launcher.config.json` в ZIP.
- [x] **Unit-тесты для лаунчера (`RustCuiLauncher.Tests`):**
  - xUnit: `Versioning.Compare` / `Normalize` / `CompareNumericSegments` (16 тестов), запускаются в CI.

**Definition of Done (L1):** `MainWindow.xaml.cs` содержит только UI-привязку (< 350 строк); загрузку можно безопасно отменить; кнопка Repair восстанавливает удалённый или повреждённый `app/`.

---

### Фаза L2 — Управление версиями, каналы и проекты (2–3 недели)
**Цель:** сделать лаунчер полноценным хабом управления версиями и проектами.

- [x] **UI-откат версии (Rollback):**
  - [x] Перед обновлением сохранять предыдущую папку `app/` в `app.bak` (хранить 1 последнюю рабочую версию).
  - [x] В настройках кнопка «Откатиться» (восстановление `app.bak`).
- [x] **Каналы обновлений (`Stable` / `Beta`):**
  - [x] `UpdateChannel` в `LauncherConfig` + переключатель «Бета-канал» в настройках.
  - [x] Для `Beta` читается `updates/beta.json` (публикуется отдельно).
- [x] **История изменений (Changelog):**
  - [x] Подгрузка последних 5 релизов и отображение в разделе «История версий».
- [x] **Быстрый запуск недавних проектов из лаунчера:**
  - [x] Сканирование папки `Projects/` и показ 5 последних `.rcui.json` на вкладке «Обзор».
  - [x] Запуск `RustCuiStudio.exe --open "<path>"` (аргумент поддержан в студии).

**Definition of Done (L2):** пользователь может переключить канал, посмотреть историю последних релизов, откатиться на предыдущую версию в 1 клик и открыть недавний проект прямо из лаунчера.

---

### Фаза L3 — Инсталлятор и доверие к релизам (3–4 недели)
**Цель:** выровнять первое впечатление от установки и защитить цепочку доставки.

- [x] **Редизайн `RustCuiInstaller/PortableSetup.cs`:**
  - [x] Перевести инсталлятор на WPF в едином стиле с лаунчером (тёмная палитра, `#D4553F` CTA, кастомный прогресс-бар).
  - [x] Ассоциация файлов `.rcui.json` (двойной клик → `RustCuiStudio.exe --open`).
  - [x] Проверка прав записи в выбранную папку (предупреждение для `Program Files` без прав администратора) — реализовано в `PortableSetup.cs` (`HasWritePermission`).
- [ ] **Подпись кода и манифестов:**
  - [x] Подготовить шаг подписи Authenticode в `build-release.ps1` (опция `-SignThumbprint`).
  - [x] Проверка подписи манифеста (`signature`) в `ReleaseManifestClient.cs` (реализована через встроенный в .NET 10 ECDSA-SHA256; при необходимости Ed25519 потребует внешней криптобиблиотеки).

**Definition of Done (L3):** инсталлятор визуально неотличим от лаунчера, а клиент проверяет не только целостность (SHA-256), но и подлинность манифеста.

---

## 3. План работ: Rust CUI Studio

### Фаза S1 — Автономность и базовая точность превью (1–2 недели)
**Цель:** убрать внешние зависимости, починить мелкие архитектурные огрехи хоста и сделать шрифты похожими на игру.

- [x] **Локальные шрифты Rust:**
  - [x] `RobotoCondensed` (variable, 300–700) в `RustCuiStudio/wwwroot/fonts/`.
  - [x] `@font-face` в `design-system.css`, MIME `font/ttf` в хосте, упаковка в vault.
  - [x] `DroidSansMono` и `PermanentMarker` — `@font-face` с локальными fallback-алиасами в `design-system.css` (без внешних запросов).
- [x] **Локальный кэш / прокси иконок предметов (`rust-items.js`):**
  - Эндпоинт `/item-icon/{shortname}.png` в `App.xaml.cs` с дисковым кэшем в `%LOCALAPPDATA%/RustCuiStudio/icon-cache/` и `getRustItemIconUrl` в `cui-renderer.js` / `app.js`.
- [x] **Устранение утечки токена в URL и гонки порта (`App.xaml.cs`):**
  - [x] Токен передаётся через `<meta name="session-token">` при первом открытии `/` вместо `?t=`.
  - [x] `StartEmbeddedServer` с retry при занятии порта (`HttpListenerException`).
- [x] **Поддержка аргумента `--open <path>` и защита от потери данных:**
  - [x] `--open <path>` → `/api/initial-project` → автозагрузка в редактор.
  - [x] `beforeunload` + `state.dirty` при несохранённых изменениях.

**Definition of Done (S1):** студия полностью работает без интернета (шрифты и закэшированные иконки на месте), токен не светится в списке процессов ОС.

---

### Фаза S2 — Модульный TypeScript-фронтенд, производительность и тесты (3–4 недели)
**Цель:** распилить монолит `app.js` (146 КБ), ввести строгую типизацию и защититься автотестами.

- [x] **Внедрение сборщика (`esbuild`):**
  - [x] Сборка `tests/bundle-entry.js` → `wwwroot/dist/bundle.js` (единый IIFE-бандл), подключена в `index.html`, `build-release.ps1` и через `npm run build:js`.
  - [x] Строгий TypeScript IR (`wwwroot/src/types/cui-ir.ts`: `CuiDocument`, `CuiScreen`, `CuiNode`, `ImportWarning`, `SourceSpan`, `CuiPrefab`) и `tsconfig.ts.json` (`strict: true`).
- [x] **Декомпозиция `wwwroot/js/app.js` на модули (`wwwroot/src/`):**
  - `state/store.ts` (проект, история Undo/Redo с названиями действий).
  - `state/selection.ts` (multi-select).
  - `canvas/drag-resize.ts` (геометрия и smart-snap).
  - `panels/layers-tree.ts` (плоское представление дерева и фильтр).
  - `panels/inspector.ts` (чтение/запись свойств по пути).
  - `panels/import-modal.ts` & `panels/export-modal.ts` (Roslyn/Worker импорт и validateCodegen).
  - `services/host-api.ts` (общение с `App.xaml.cs` с `X-Session-Token`).
  - Подключены через `wwwroot/src/index.ts` → `window.__CuiModules` в едином `bundle.js`.
- [x] **Устранение глобального состояния в `cui-importer.js`:**
  - [x] Убран глобальный `CURRENT_SCOPE` — scope теперь передаётся явно (`buildNodeFromRaw` через локальные `S`/`N`, `makeArgAccessor`, `parseCuiBuilder`).
  - [x] Убран `allowUnknownApprox` — флаг `approx` передаётся явно через `evalExpr` → `evalInterp` / `evaluateTokens` → `lookupIdentifier`.
  - [x] Вынесен импорт/анализ в Web Worker (`wwwroot/js/import-worker.js` + `runImportInWorker` в `import-modal.ts` с fallback для Node-тестов).
- [x] **Оптимизация `cui-renderer.js` и дерева слоёв:**
  - [x] Дерево слоёв (`renderLayersTree`): инкрементальная сверка по `node.id` + делегирование событий (без `innerHTML = ''` и без per-row листенеров).
  - [x] Канвас `renderTree`: инкрементальный diff по `node.id` с кэшированием неизменившихся DOM-узлов и `<img>`.
  - [x] Виртуализация списка предметов (`renderItemsBrowser` через `IntersectionObserver` + делегирование кликов).
- [x] **Golden-корпус и E2E-тесты (Playwright):** корпус из 5 фикстур + snapshot-тесты импорта + 3 E2E-теста Playwright.

**Definition of Done (S2):** фронтенд собирается из TypeScript без ошибок `tsc --noEmit`, `app.js` разбит на модули, 1000+ нод на канвасе не вызывают фризов при drag, Playwright E2E и golden-тесты проходят в CI.

---

### Фаза S3 — Roslyn Import 2.0 и компиляционная проверка C# (4–6 недель)
**Цель:** перейти от regex-эвристик к настоящему синтаксическому анализу C# и гарантировать компиляцию экспорта.

- [x] **Подключить `Microsoft.CodeAnalysis.CSharp` (Roslyn) в `RustCuiStudio.csproj`.**
- [x] **Серверный эндпоинт `POST /api/import/csharp`:**
  - [x] Парсинг через `CSharpSyntaxTree.ParseText` (без компиляции/запуска чужого кода).
  - [x] Символический интерпретатор: `const`, `static readonly`, локальные переменные, enum, конфиг-объекты (вложенные классы + конструкторы + цепочки `_config.Ui.X`).
  - [x] Строковая интерполяция `$"..."`, тернарники, бинарные выражения (`+`, сравнения), `switch`-выражения, доступ по индексу/`Dictionary` — теперь в Roslyn-импортёре.
  - [x] Разворачивание циклов в Roslyn-импортёре: числовые `for` + `foreach` по inline-массивам (`new[] { ... }`).
  - [x] Вызовы helper-методов (`ExpandHelperInvocation`) и `foreach` по переменным-коллекциям (`ResolveForEachCollection`) реализованы в `CSharpCuiImporter.cs` и покрыты тестами.
  - [x] Возврат JSON-массива элементов + предупреждения; JS-импортёр как fallback, UI пробует хост первым.
- [x] **Интеграция с Import Report / Screen Picker** (клик по warning подсвечивает элемент на канвасе и в дереве слоёв).
- [x] **Серверный эндпоинт `POST /api/codegen/validate`:**
  - [x] Stub-типы Oxide/CUI/Unity (`CuiElement`, `CuiHelper`, `RustPlugin`, компоненты) встроены в `CodegenValidator`.
  - [x] `CSharpCompilation` → список диагностик (ошибки/варнинги с номерами строк) + кнопка «Проверить компиляцию» в окне кода.
- [x] **Безопасное обновление существующего плагина (Region / Diff export):** `CuiCodegen.patchExistingPlugin` в `cui-codegen.js` обновляет `#region RustCuiStudio` / `#region Constants` / `#region UI Rendering` и маркер `RUST_CUI_STUDIO_JSON`, сохраняя пользовательские хуки.

**Definition of Done (S3):** ≥ 80% плагинов из golden-корпуса импортируются через Roslyn без потери иерархии; любой сгенерированный плагин проверяется компилятором прямо перед сохранением.

---

### Фаза S4 — Встроенный WebView2 и нативный Desktop UX (3–4 недели)
**Цель:** избавиться от запуска внешнего Edge/Chrome и превратить Студию в цельное десктоп-приложение.

- [x] **Окно `StudioWindow.xaml` на базе `Microsoft.Web.WebView2`:**
  - [x] Встроить WebView2 в WPF-окно с кастомным titlebar в стиле лаунчера.
  - [x] `CoreWebView2Settings`: отключены devtools/status/context-menu; внешняя навигация заблокирована (`NavigationStarting` + `NewWindowRequested`).
  - [x] Fallback на Edge/Chrome, если WebView2 Runtime не установлен.
- [x] **Ассоциация файлов `.rcui.json`:** двойной клик открывает студию (`RustCuiStudio.exe --open "%1"`, регистрируется инсталлятором в HKCU).
  - [x] drag-файл прямо в окно студии (WPF `DragOver`/`Drop` + `FileDropped` в `StudioWindow.xaml.cs` и `App.xaml.cs` для `.rcui.json`/`.json`/`.cs`).

**Definition of Done (S4):** Студия открывается в собственном окне WPF без адресной строки и привязки к профилю системного браузера; корректно работает иконка, закрытие и загрузка файлов.

---

### Фаза S5 — Редактор Pro-уровня и 1:1 соответствие Rust (1–2 месяца)
**Цель:** закрыть разрыв между визуальным редактором и реальным рендером в клиенте Rust.

- [x] **Точная геометрия 1280×720:**
  - [x] Дизайн-пространство зафиксировано на `1280×720` (offsets всегда в reference-единицах), переключатель разрешений теперь задаёт целевую `previewScale` (uniform).
  - [x] Переключатель разрешений/соотношений сторон (`16:9`, `16:10`, `21:9`, `4:3`) на канвасе.
- [x] **Полный охват CUI-компонентов и слоёв:**
  - [x] Codegen корректно эмитит `Image.Type.Sliced` + `slice` + `PixelsPerUnitMultiplier` (визуальный 9-slice — placeholder, реальных спрайтов в репо нет).
  - [x] Поддержка всех слоёв (`Overall`, `Overlay`, `OverlayNonScaled`, `Hud.Menu`, `Hud`, `Under`, `UnderNonScaled`).
  - [x] Предпросмотр состояний кнопок (`Normal` / `Hovered` / `Pressed` / `Disabled`) — в рендере уже реализован.
- [x] **Инструменты продуктивности в редакторе:**
  - [x] **Multi-select** (`Shift+Click`), групповое перемещение, выравнивание и распределение (Align / Distribute).
  - [x] **Умные направляющие (Smart Guides)** при перетаскивании относительно родителя и соседей (уже были; подтверждено).
  - [x] **Компоненты / Префабы:** сохранение группы слоёв в переиспользуемый компонент с вариантами (`V+`, `prefabs.ts`, `saveAsComponent`/`insertComponent` с `prefabId`/`prefabVariant`, интеграция с `AddUiItem_*` в `cui-codegen.js`).
  - [x] **Command Palette (`Ctrl+K`):** быстрый доступ к слоям, действиям, шаблонам и экспорту.
  - [x] **Проверка контраста и читаемости:** предупреждения о слишком мелком шрифте или выходе текста за границы блока.

**Definition of Done (S5):** дизайнер может собирать сложные сетки с multi-select и smart guides, а макет на канвасе совпадает с игрой на разных соотношениях сторон.

---

### Фаза S6 — Экосистема Carbon и Live-связь с сервером (долгосрочно)
- [x] **Carbon export:** генерация `CarbonPlugin` + `Carbon.Components.LUI` (вкладка «Carbon (LUI)» в code-viewport; `CreatePanel/CreateText/CreateButton/CreateSprite/CreateImageFromDb/CreateItemIcon/CreateUrlImage/CreateInput/CreateCountdown/CreateScrollView` + `LuiPosition`/`LuiOffset`).
  - [x] Carbon `ImageDatabase` export (`ImageDatabaseModule` + `BaseModule.GetModule<ImageDatabaseModule>()` + `Queue`/`AddImage` при наличии ассетов или `imageLibKey`).
  - [x] Compile-валидация Carbon-кода (включая `ImageDatabaseModule`) против Carbon-стабов в `/api/codegen/validate` (`CodegenValidator.cs`).
- [x] **Менеджер ImageLibrary / Assets:** вкладка «Фото» с ключами, дедупликацией (`_1`), пакетным импортом PNG и выгрузкой `ImageLibrary.cs`.
- [ ] **Live-preview мост (v2.0):**
  - Мини-плагин для тестового локального сервера Rust + WebSocket/RCON-подключение из Студии.
  - Кнопка «Отправить на сервер» (hot-reload UI у админа в игре без перезагрузки плагина).
  - Импорт активного CUI напрямую с тестового сервера.

---

## 4. Сводная дорожная карта по времени

| Период | Фокус Лаунчера | Фокус Rust CUI Studio |
|---|---|---|
| **Недели 1–2** | **L1:** Сервисы в `RustCuiLauncher`, кнопка «Отмена», Repair, диагностический ZIP | **S1:** Локальные шрифты Rust, кэш иконок, фикс `?t=` и порта, `--open` |
| **Недели 3–6** | **L2:** Rollback на прошлую версию, каналы `Stable`/`Beta`, список недавних проектов | **S2:** TypeScript + сборка, разбиение `app.js`, инкрементальный рендер, Golden-корпус + Playwright |
| **Недели 7–12** | **L3:** WPF-инсталлятор вместо WinForms, подпись релизов и манифеста | **S3 + S4:** Roslyn-импорт `/api/import/csharp`, `/api/codegen/validate`, встроенный `WebView2` |
| **Месяцы 4–5** | Полировка UX и телеметрия локальных сбоев | **S5:** 1280×720 scaling, 9-slice, Multi-select, Smart Guides, Компоненты, `Ctrl+K` |
| **Месяц 6+** | — | **S6:** Carbon LUI, Asset Manager, Live-preview с тестовым сервером |

---

## 5. Целевые метрики успеха

1. **Надёжность обновлений:** 0 невосстановимых поломок `app/` (благодаря атомарному обновлению, Rollback и кнопке Repair).
2. **Точность импорта:** ≥ 85% реальных плагинов из golden-корпуса импортируются через Roslyn с корректной иерархией и отчётом по неразрешённым выражениям.
3. **Качество экспорта:** ≥ 95% сгенерированных плагинов проходят `/api/codegen/validate` без единой ошибки компиляции.
4. **Отзывчивость редактора:** импорт среднего плагина < 3 сек, работа на канвасе с 500+ элементами при стабильных 60 fps.
