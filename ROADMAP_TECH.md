# Rust CUI Studio — технический ROADMAP

Документ описывает **инженерное развитие** проекта: какие навыки нужны команде, какой технический долг закрывать в первую очередь и в каком порядке развивать импорт, кодогенерацию, UI, безопасность и релизы.

Продуктовый roadmap: [ROADMAP.md](ROADMAP.md).

## 1. Текущая техническая картина

### Что уже работает

- WPF-хост на .NET 10, локальный `HttpListener`, сессионный токен, CSP и security-заголовки.
- Шифрованный in-memory vault для `wwwroot` в Release.
- Ванильный JS-редактор без сборщика: модель, renderer, analyzer, codegen, importer.
- Импорт CUI JSON и `.cs`: helper-методы, локальный scope, `if/else`, конфиги, enum, словари.
- Экспорт: Oxide C# plugin, CuiBuilder, raw `CuiElement`, CUI JSON, `ImageLibrary.cs`.
- Portable launcher с SHA-256 проверкой, атомарным обновлением и self-test.
- Node-тесты (28), Release-сборка, GitHub Actions, portable ZIP/Setup.

### Главный технический долг

| Проблема | Почему это важно | Приоритет |
|---|---|---|
| Импорт `.cs` построен на regex + эвристиках | Ломается на новых стилях плагинов, сложно отлаживать | P0 |
| Нет проверки сгенерированного C# | Пользователь может получить некомпилируемый плагин | P0 |
| Нет типизации и сборщика фронтенда | `app.js` 122 KB, глобальные `window.*`, риск регрессий | P1 |
| Нет E2E/визуальных тестов | Импорт и drag&drop проверяются вручную | P1 |
| Неполная модель CUI | Нет части слоёв, компонентов и полей Oxide/Carbon | P1 |
| Масштаб координат CUI | Offset в CUI привязан к reference-разрешению 1280×720, редактор рисует в пикселях выбранного viewport | P1 |
| Нет Carbon LUI / Image Database | Carbon — крупная часть экосистемы | P2 |
| Нет code signing | Обновления защищены хешем, но не подписью | P2 |
| Vault — обфускация, не секрет | Ключ находится в сборке | P3 |

---

## 2. Матрица навыков

Обозначения: **P0** — критично сейчас, **P1** — нужно для следующего этапа, **P2** — усиливает продукт, **P3** — nice-to-have.

### 2.1. C# / .NET / Oxide / Carbon

| Навык | Зачем | Уровень | Приоритет |
|---|---|---|---|
| C# 12–14, .NET 10 | Хост, импорт, codegen, API | Advanced | P0 |
| Oxide: `RustPlugin`, hooks, commands, permissions, config/data | Понимать, что генерируем | Advanced | P0 |
| Carbon: `CarbonPlugin`, Carbon hooks, permissions, Image Database | Второй крупный рантайм | Intermediate → Advanced | P1 |
| `CuiElement`, `CuiElementContainer`, `CuiHelper`, `DestroyUi`, `Update`, `ActiveSelf` | Ядро предметной области | Advanced | P0 |
| `CuiRectTransform`, anchors/offsets/pivot/rotation | Точность импорта и редактора | Advanced | P0 |
| CUI layers: `Overall`, `Overlay`, `OverlayNonScaled`, `Hud.Menu`, `Hud`, `Under`, `UnderNonScaled`, view-слои | Сейчас поддержаны только 4 слоя | Advanced | P1 |
| UI scale и reference resolution 1280×720 | CUI offset масштабируется, редактор должен учитывать это | Advanced | P1 |
| LayoutGroup, ContentSizeFitter, LayoutElement | Сложные меню и списки | Advanced | P1 |
| ScrollView, Mask, CanvasGroup, Tooltip, Outline, Draggable, Slot | Полнота CUI | Advanced | P1 |
| Carbon LUI (`Carbon.Components.LUI`) | Новый формат экспорта и потенциальный импорт | Intermediate | P2 |
| ImageLibrary / Carbon Image Database | Картинки, PNG, ключи, кэш | Intermediate | P1 |

### 2.2. Frontend

| Навык | Зачем | Уровень | Приоритет |
|---|---|---|---|
| JavaScript ES2022+, DOM, события, async | Текущий редактор | Advanced | P0 |
| TypeScript, strict mode | Типизация модели/импорта/codegen | Advanced | P1 |
| Vite/esbuild, ESM, bundling | Сборка фронтенда и контроль размера | Intermediate | P1 |
| CSS: Grid/Flex, responsive, design tokens, accessibility | Текущий редизайн и дальнейшее развитие | Advanced | P1 |
| State management без фреймворка | Undo/redo, selection, preview, inspectors | Advanced | P1 |
| Canvas/DOM performance, виртуализация | Большие проекты и деревья слоёв | Intermediate | P2 |
| Web Workers | Тяжёлый импорт/анализ без фризов | Intermediate | P2 |
| Accessibility: keyboard, focus, contrast, ARIA | Профессиональный инструмент | Intermediate | P2 |

### 2.3. Компиляторы и кодогенерация

| Навык | Зачем | Уровень | Приоритет |
|---|---|---|---|
| Roslyn Syntax API (`SyntaxTree`, `SyntaxNode`) | Надёжный парсер C# вместо regex | Advanced | P0 |
| Roslyn semantic model / lightweight abstract interpretation | Вычисление констант, локальных переменных, helper-цепочек | Advanced | P0 |
| `CSharpCompilation`, diagnostics, references | Проверка, что сгенерированный плагин компилируется | Advanced | P0 |
| C# code formatting / deterministic output | Стабильные диффы и читаемый код | Intermediate | P1 |
| Compiler safety | Не исполнять код плагина, только анализировать | Advanced | P0 |
| IR/DSL для CUI | Единая модель для импорта, редактора, codegen | Advanced | P1 |

### 2.4. Desktop, WebView2, безопасность

| Навык | Зачем | Уровень | Приоритет |
|---|---|---|---|
| WPF + .NET 10 | Хост приложения | Advanced | P0 |
| WebView2 (`CoreWebView2Settings`, navigation filtering, IPC) | Заменить внешний Edge/Chrome, ужесточить безопасность | Intermediate | P1 |
| `HttpListener`, CSP, CORS, token auth, file dialogs | Текущий локальный API | Advanced | P0 |
| Threat modeling | Импорт недоверенного `.cs`, локальный API, updater | Intermediate | P1 |
| Authenticode code signing | Доверие к exe/updater | Intermediate | P2 |
| Secure update manifest / signature | Хеш проверяет целостность, но не авторство | Intermediate | P2 |
| SBOM, dependency scanning, Dependabot | Supply chain | Intermediate | P2 |
| Windows packaging: portable, MSIX, single-file | Доставка пользователю | Intermediate | P1 |

### 2.5. QA / DevOps / Product

| Навык | Зачем | Уровень | Приоритет |
|---|---|---|---|
| Node test runner / Vitest | Unit-тесты модулей | Advanced | P0 |
| Playwright | E2E: импорт, drag, undo, экспорт, модалки | Intermediate | P1 |
| Visual regression / screenshot diff | Не ломать дизайн и превью | Intermediate | P2 |
| Golden corpus из реальных плагинов | Регрессии импорта | Advanced | P0 |
| Fuzzing parser | Устойчивость к битому `.cs` | Intermediate | P2 |
| GitHub Actions, PowerShell, caching | CI/CD | Intermediate | P1 |
| Performance budgets | 10k нод, импорт < 10 сек | Intermediate | P2 |
| UX/design systems, Figma workflow | Редактор должен быть удобным | Intermediate | P1 |
| Локализация RU/EN | Рост аудитории | Intermediate | P2 |

### 2.6. Минимальная команда

Для устойчивого развития достаточно **2–3 сильных инженеров**:

1. **C#/Oxide/Carbon + Roslyn** — импорт, IR, codegen, компиляционная проверка.
2. **Frontend/TypeScript + UX** — редактор, состояние, рендер, дизайн, тесты.
3. **Desktop/Security/Release (part-time)** — WPF/WebView2, локальный API, подпись, updater, CI.

Если один человек — порядок: C#/CUI → Roslyn → TypeScript → WebView2/security → QA automation.

---

## 3. Целевая архитектура

```text
RustCuiStudio.exe (WPF/.NET 10)
  ├─ Local Host
  │   ├─ static vault assets
  │   ├─ session token + CSP
  │   ├─ /api/import/csharp   ← Roslyn parser + IR
  │   ├─ /api/codegen/validate ← CSharpCompilation
  │   └─ native dialogs / clipboard / files
  └─ WebView2 (или Edge --app fallback)
        ├─ TypeScript UI
        ├─ CuiDocument store
        ├─ Renderer
        ├─ Inspector
        ├─ Import Report
        └─ Codegen client
```

Ключевая идея: **C#-импорт и проверка кода должны жить в .NET-хосте**, где есть Roslyn и реальные reference assemblies. Frontend остаётся быстрым и безопасным, но не пытается парсить C# регулярками.

### Единый IR

```ts
type CuiDocument = {
  version: 1;
  screens: CuiScreen[];
  assets: CuiAsset[];
  warnings: ImportWarning[];
  sourceMap: SourceSpan[];
};

type CuiScreen = {
  id: string;
  name: string;
  layer: CuiLayer;
  root: CuiNode;
  variants?: CuiScreenVariant[];
};

type CuiNode = {
  id: string;
  name: string;
  kind: CuiNodeKind;
  rect: CuiRect;
  components: CuiComponent[];
  modifiers: CuiModifier[];
  children: CuiNode[];
  source?: SourceSpan;
  confidence: 'exact' | 'approx' | 'unknown';
};
```

IR нужен, чтобы импорт, редактор и codegen не расходились. Сейчас модель есть, но импорт и codegen частично работают с разными представлениями.

---

## 4. Технический roadmap по фазам

### Фаза 0 — Стабилизация и защита от регрессий (1–2 недели)

Цель: сделать текущее поведение предсказуемым.

- [ ] Добавить `npm run lint` / `format` (ESLint/Prettier или Biome).
- [ ] Ввести TypeScript в режиме `checkJs` или полноценный TS-спайк.
- [ ] Разбить `app.js` на модули: `state`, `selection`, `drag`, `inspector`, `importer-ui`, `codegen-ui`, `files`.
- [ ] Добавить golden corpus из реальных плагинов (TrollTax, EnchantedCup, RaidBlock, RFTeleports, Trade, VRMainMenu).
- [ ] Сделать snapshot-тесты IR/дерева для корпуса.
- [ ] Добавить E2E-сценарий Playwright: импорт `.cs` → экран → экспорт.
- [ ] Ввести performance budget: импорт < 10 сек, UI не блокируется > 200 мс.
- [ ] Добавить `import report` с source span и confidence.

**Готово, когда:** любой импорт из корпуса либо даёт ожидаемое дерево, либо явно объясняет, что не разобрано.

### Фаза 1 — Import 2.0 на Roslyn (3–5 недель)

Цель: убрать regex-хрупкость.

- [ ] `/api/import/csharp`: Roslyn `SyntaxTree` + лёгкий интерпретатор констант/локальных переменных.
- [ ] Поддержка helper-методов, tuple-return, object initializer, collection initializer, `switch`, `foreach`, `if/else`.
- [ ] Разрешение `const`, `static readonly`, `Dictionary`, `DefaultConfig`, простых config-объектов.
- [ ] Не исполнять код плагина: только syntax tree + безопасная символическая оценка.
- [ ] Разделение экранов/вариантов по root-именам и source span.
- [ ] Импорт `CuiBuilder`, Carbon LUI, `CuiHelper.AddUi(player, json)`.
- [ ] Импорт `ImageLibrary` / `Carbon Image Database` ключей и локальных `oxide/data/<Plugin>/Images`.
- [ ] Fallback на текущий JS-импортёр, если хост недоступен.

**Готово, когда:** ≥ 80% корпуса импортируется без ручных правок, а неподдержанное попадает в отчёт.

### Фаза 2 — Compile-safe codegen (2–4 недели)

Цель: экспорт, который компилируется.

- [ ] `/api/codegen/validate`: `CSharpCompilation` с reference assemblies Oxide/Carbon/Unity.
- [ ] Набор reference assemblies: `Assembly-CSharp.dll`, `Oxide.Game.Rust.dll`, `UnityEngine.*.dll`, Carbon LUI.
- [ ] Диагностика в UI: ошибка, строка, подсказка.
- [ ] Golden-тесты: сгенерированный код компилируется для 20+ сценариев.
- [ ] Форматирование через Roslyn `Formatter` или собственный pretty-printer.
- [ ] Carbon LUI export: `CUI`, `CreatePanel`, `SetText`, `SetButton`, `SetOutline`, `SetScrollView`.
- [ ] Carbon Image Database export.
- [ ] Проверка уникальности имён, пустых `Parent`, невалидных anchors/offsets.

**Готово, когда:** CI компилирует все golden-сценарии и падает при регрессии.

### Фаза 3 — Frontend architecture (3–5 недель)

Цель: редактор, который можно развивать годами.

- [ ] TypeScript strict + ESM + Vite/esbuild.
- [ ] Типизированный store: selection, history, viewport, preview, import, codegen.
- [ ] Command layer: undo/redo, keyboard, context menu, drag — через команды.
- [ ] Renderer abstraction: DOM-renderer и canvas-renderer (если понадобится).
- [ ] Виртуализация дерева слоёв и списка предметов.
- [ ] Web Worker для импорта/анализа/тяжёлых вычислений.
- [ ] Error boundary для UI: падение панели не убивает редактор.
- [ ] Accessibility: focus trap, keyboard navigation, ARIA, контраст.
- [ ] Локализация RU/EN через словари, без hardcode.

**Готово, когда:** `app.js` разбит, strict TS проходит, E2E и Lighthouse/accessibility зелёные.

### Фаза 4 — Точность CUI (3–4 недели)

Цель: предпросмотр 1:1.

- [ ] Reference resolution 1280×720 и UI scale.
- [ ] Все слои: `Overall`, `Overlay`, `OverlayNonScaled`, `Hud.Menu`, `Hud`, `Under`, `UnderNonScaled`, `Inventory`, `Crafting`, `Contacts`, `Clans`, `TechTree`, `Map`.
- [ ] Полная схема компонентов: все поля `CuiImage`, `CuiRawImage`, `CuiButton`, `CuiInputField`, `CuiText`, `CuiScrollView`, `CuiScrollbar`, `CuiLayoutGroup`, `CuiCanvasGroup`, `CuiMask`, `CuiTooltip`, `CuiDraggable`, `CuiSlot`, `CuiCountdown`.
- [ ] `BlocksRaycast`, `Enabled`, `Fade`, `ParentLimitIndex`, `ChildScale*`, `HorizontalNormalizedPosition`, `VerticalNormalizedPosition`.
- [ ] Реальные шрифты Rust и метрики текста.
- [ ] 9-slice, sprite, material, mask, scroll view 1:1.
- [ ] `Update=true` / `ActiveSelf` / `DestroyUi` / `FadeOut` как отдельные состояния.
- [ ] Визуальные состояния кнопок: normal/highlighted/pressed/selected/disabled.

**Готово, когда:** screenshot diff с эталонным CUI-плагином в пределах допустимого порога.

### Фаза 5 — Desktop, WebView2 и безопасность (3–4 недели)

Цель: меньше зависимостей и больше контроля.

- [ ] Спайк WebView2 vs Edge `--app`: startup, память, lifecycle, безопасность.
- [ ] Если WebView2: custom scheme/virtual host, отключение навигации, запрет host objects, отключение devtools в Release.
- [ ] Единый IPC: типизированные сообщения, валидация, allowlist.
- [ ] Rate limiting и таймауты локального API.
- [ ] Проверка путей файловых операций.
- [ ] Authenticode-подпись exe и updater.
- [ ] Подпись manifest/обновлений публичным ключом.
- [ ] SBOM, Dependabot, `npm audit`, обновление зависимостей.
- [ ] Threat model: импорт недоверенного `.cs`, локальный API, updater, vault.

**Готово, когда:** подписанный билд, обновление проверяет и хеш, и подпись, есть отчёт threat model.

### Фаза 6 — Release/DevOps и качество (параллельно)

- [ ] CI: lint → typecheck → unit → golden → E2E → build → compile tests → sign → smoke → publish.
- [ ] Кэширование .NET/npm, pin SDK/Node версий.
- [ ] Smoke-test на чистой Windows VM.
- [ ] Каналы stable/beta, версионирование manifest schema.
- [ ] Rollback и delta updates.
- [ ] Crash/diagnostic bundle: логи, версия, импортируемый файл (с согласия).
- [ ] Issue templates: bug, import failure, feature request.
- [ ] ADR (Architecture Decision Records) для ключевых решений.

### Фаза 7 — Экосистема

- [ ] Публичный каталог шаблонов и компонентов.
- [ ] Plugin corpus как сервис: загрузка плагина → отчёт совместимости.
- [ ] API для внешних шаблонов.
- [ ] Carbon LUI / Oxide / JSON — три равноправных target format.
- [ ] AI-помощник для адаптива, code review и миграции.

---

## 5. Приоритеты на 30 / 60 / 90 дней

### 30 дней

1. Golden corpus + snapshot-тесты импорта.
2. TypeScript/checkJs + lint + CI-гейты.
3. Roslyn-спайк: `/api/import/csharp` на 5 реальных плагинах.
4. Import report и confidence.
5. Playwright-сценарий импорта.

### 60 дней

1. Roslyn-импорт как основной путь с fallback.
2. Compile validation через `CSharpCompilation`.
3. TypeScript strict + модульный фронтенд.
4. Полная схема CUI-компонентов и слоёв.
5. Performance budget и виртуализация дерева.

### 90 дней

1. Carbon LUI export.
2. WebView2-спайк/внедрение.
3. Code signing и подпись обновлений.
4. Visual regression.
5. Стабильный релиз с import report и compile-safe codegen.

---

## 6. KPI

- ≥ 80% корпуса реальных плагинов импортируются без ручных правок.
- ≥ 95% golden-сценариев компилируются.
- Импорт 5 000 нод < 10 секунд.
- Нет UI-фризов > 200 мс при импорте/анализе.
- 0 критических уязвимостей в dependency scan.
- 100% релизов подписаны.
- < 1% ошибок импорта без понятного отчёта.

---

## 7. Источники

- Oxide CUI library: https://docs.oxidemod.com/guides/developers/basic-cui/
- Oxide CUI class/components: https://docs.oxidemod.com/guides/developers/basic-cui/basic-cui
- Oxide Countdown + Update + ActiveSelf: https://docs.oxidemod.com/guides/developers/basic-cui/example-countdown
- Carbon documentation: https://docs.carbonmod.gg/
- Carbon LUI: https://docs.carbonmod.gg/devs/features/lightweight-ui
- Carbon modifiers (не путать с CUI-модификаторами): https://docs.carbonmod.gg/devs/features/modifiers
- WebView2: https://learn.microsoft.com/en-us/microsoft-edge/webview2/
- WebView2 security: https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/security
- Roslyn SDK: https://learn.microsoft.com/en-us/dotnet/csharp/roslyn-sdk/
- Локальная база знаний проекта: `rust-template-main/.knowlenge/Docs/CUI.md`
