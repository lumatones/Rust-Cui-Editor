# Rust CUI Studio

**Визуальный редактор CUI-интерфейсов для Rust (Oxide/Carbon)** — рисуете макет как в Figma, получаете готовый C#-плагин или CUI JSON.

<p align="left">
  <a href="https://github.com/lumatones/Rust-Cui-Editor/releases/latest"><img alt="Последний релиз" src="https://img.shields.io/github/v/release/lumatones/Rust-Cui-Editor?label=release"></a>
  <img alt="Платформа" src="https://img.shields.io/badge/platform-Windows%20x64-0078D6">
  <img alt=".NET" src="https://img.shields.io/badge/.NET-10%20Desktop-512BD4">
  <img alt="Лицензия" src="https://img.shields.io/badge/license-MIT-8A8A8A">
</p>

---

## Что это

Rust CUI Studio — десктопный инструмент, который убирает ручную возню с `CuiElement`, координатами и `RectTransform`. Вы собираете интерфейс на холсте (как в Figma), а студия генерирует компилируемый Oxide-плагин, `CuiBuilder`, «сырой» `CuiElement` или CUI JSON — и импортирует чужие плагины обратно в редактируемый макет.

## Возможности

| Категория | Что умеет |
|---|---|
| 🎨 **Редактор** | Перетаскивание элементов на холст (drag-and-drop из палитры), снапы, якоря Unity `RectTransform`, undo/redo, дерево слоёв и глубокий инспектор |
| 🧩 **16 шаблонов** | Магазин, HUD, инфо-меню, киты, банк, VIP, топ игроков, телепорты, квесты, крафт, голосование, кланы, админ-панель, настройки, уведомления и пустой холст |
| 👁 **Живой предпросмотр** | Реальные фон/шрифты/спрайты Rust, работающие вкладки, таймеры, кнопки и fade-переходы между вкладками (нативный `FadeIn`) |
| 💻 **5 форматов кода** | Полный Oxide-плагин, CuiBuilder, «сырой» CuiElement, CUI JSON и `ImageLibrary.cs` |
| 📥 **Импорт CUI и `.cs`** | CUI JSON, встроенный маркер студии, блоки `CuiElement`/`CuiButton`, helper-методы и конфиги из Oxide-плагинов |
| 🖼 **Фото и ImageLibrary** | Свои логотипы/фоны/баннеры: вставляются в `RawImage`, подключаются к ImageLibrary и экспортируются как `Png = GetImage(...)` |
| ⚡ **Авто-анализ** | Определяет роли слоёв (кнопка, инпут, скролл, тултип), находит проблемы привязок и исправляет их в один клик |
| 🔄 **Автообновление** | Лаунчер сам обновляет и приложение, и **себя** — перекачивать вручную не нужно |

Полные планы: [ROADMAP.md](ROADMAP.md) · технический roadmap: [ROADMAP_TECH.md](ROADMAP_TECH.md) · дизайн-система: [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md).

## Установка

**Вариант 1 — лаунчер (рекомендуется).** Скачайте `RustCuiLauncher.exe` со [страницы последнего релиза](https://github.com/lumatones/Rust-Cui-Editor/releases/latest), положите в любую папку и запустите. Приложение скачается само, а дальше и оно, и лаунчер обновляются автоматически.

**Вариант 2 — portable-установщик.** Скачайте `RustCuiStudio-Portable-Setup-v*.exe` оттуда же, выберите папку установки и, при желании, ярлык на рабочем столе.

**Требования:** Windows 10/11 x64 и [.NET 10 Desktop Runtime](https://dotnet.microsoft.com/download/dotnet/10.0). Лаунчер проверяет рантайм при старте и предлагает установить.

## Автообновление

Лаунчер сверяется с GitHub Releases и манифестом `updates/latest.json`, проверяет SHA-256 архива и `RustCuiStudio.dll`, затем обновляет приложение атомарно: при любой ошибке остаётся рабочая предыдущая версия. Сам лаунчер также заменяет себя на новую версию при выходе обновления — ручная переустановка не требуется.

## Сборка из исходников

Нужны .NET 10 SDK, PowerShell и `csc.exe` из .NET Framework 4.8 (есть в Windows).

```powershell
.\build-release.ps1 -Version 1.1.0
```

Скрипт собирает и тестирует оба приложения, шифрует ассеты в vault (это защита от простого копирования: ключ хранится в сборке, а не криптографическая тайна), компилирует single-file `RustCuiLauncher.exe` и установщик, а результат складывает в `Release/` и `updates/`. Без `-Version` версия берётся из `updates/latest.json`.

Релиз публикуется автоматически workflow `.github/workflows/release.yml` на `windows-latest`: node-тесты редактора → сборка → self-test всех exe → GitHub Release с заметками из `updates/latest.json`.

### Тесты

```powershell
cd RustCuiStudio\tests
npm test
```

Покрыты математика якорей, шаблоны, импорт CUI JSON и `.cs`, безопасный вычислитель выражений и генераторы кода.

## Структура репозитория

```
RustCuiStudio/      редактор: WPF-хост + локальный веб-UI (wwwroot/js, css, data) + шифрованный vault
RustCuiLauncher/    portable-лаунчер и автообновлятор (себя и приложения)
RustCuiInstaller/   single-file стабы: Launcher.exe и portable-установщик
updates/            опубликованные сборки и latest.json (источник автообновления)
ROADMAP.md          план развития редактора и приоритеты
build-release.ps1   полный конвейер сборки релиза
```

## Как это работает

`RustCuiStudio.exe` поднимает локальный HTTP-сервер на `127.0.0.1`, отдаёт интерфейс в отдельном окне Edge/Chrome и даёт странице доступ к нативным диалогам и буферу обмена через API с одноразовым токеном сессии. Интерфейс — ванильный JS без сборщика (модель → анализатор → рендерер → кодоген → импортёр), собранный в зашифрованный in-memory vault в Release.
