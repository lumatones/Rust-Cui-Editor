# Rust CUI Studio

**Визуальный редактор CUI-интерфейсов для Rust (Oxide)** — рисуете макет как в Figma, получаете готовый C#-плагин или CUI JSON.

<p>
  <a href="https://github.com/lumatones/Rust-Cui-Editor/releases/latest"><img alt="Последний релиз" src="https://img.shields.io/github/v/release/lumatones/Rust-Cui-Editor?label=release"></a>
  <img alt="Платформа" src="https://img.shields.io/badge/platform-Windows%20x64-0078D6">
  <img alt=".NET" src="https://img.shields.io/badge/.NET-10%20Desktop-512BD4">
</p>

---

## Возможности

| | |
|---|---|
| 🎨 **Редактор как в Figma** | Перетаскивание, снапы, якоря Unity RectTransform, undo/redo, слои и инспектор |
| ⚡ **Анализатор слоёв** | Определяет роли элементов (кнопка, инпут, скролл, тултип), находит проблемы привязок и исправляет их |
| 🧩 **Готовые шаблоны** | Магазин, HUD и меню — стартовая точка для любого плагина |
| 👁 **Живой предпросмотр** | Реальные фон, шрифты, спрайты и разрешения Rust; вкладки, таймеры и кнопки работают |
| 💻 **5 форматов кода** | Полный Oxide-плагин, CuiBuilder, «сырой» CuiElement, CUI JSON и ImageLibrary.cs |
| 📥 **Импорт CUI и .cs** | Готовый CUI JSON, встроенный маркер студии, блоки `CuiElement`/`CuiButton` и helper-методы из Oxide-плагинов |
| 🖼 **Ресурсы Rust** | База предметов, спрайты, материалы, импорт своих фото и экспорт ImageLibrary |
| 🔄 **Автообновление** | Portable-лаунчер сам проверяет и устанавливает новые версии |

Планы развития: [ROADMAP.md](ROADMAP.md) · технический roadmap и матрица навыков: [ROADMAP_TECH.md](ROADMAP_TECH.md) · дизайн-система: [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md).

## Установка

**Вариант 1 — лаунчер (рекомендуется).** Скачайте `RustCuiLauncher.exe` со [страницы последнего релиза](https://github.com/lumatones/Rust-Cui-Editor/releases/latest), положите в любую папку и запустите. Приложение скачается само.

**Вариант 2 — portable-установщик.** Скачайте `RustCuiStudio-Portable-Setup-v*.exe` оттуда же, выберите папку установки и, при желании, ярлык на рабочем столе.

**Требования:** Windows 10/11 x64 и [.NET 10 Desktop Runtime](https://dotnet.microsoft.com/download/dotnet/10.0). Лаунчер проверяет рантайм при старте и предлагает установить.

## Автообновление

Лаунчер сверяется с GitHub Releases и манифестом `updates/latest.json`, проверяет SHA-256 архива и `RustCuiStudio.dll`, затем обновляет приложение атомарно: при любой ошибке остаётся рабочая предыдущая версия.

## Сборка из исходников

Нужны .NET 10 SDK, PowerShell и `csc.exe` из .NET Framework 4.8 (есть в Windows).

```powershell
.\build-release.ps1 -Version 1.0.3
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
RustCuiLauncher/    portable-лаунчер и автообновлятор
RustCuiInstaller/   single-file стабы: Launcher.exe и portable-установщик
updates/            опубликованные сборки и latest.json (источник автообновления)
ROADMAP.md          план развития редактора и приоритеты
build-release.ps1   полный конвейер сборки релиза
```

Как это работает: `RustCuiStudio.exe` поднимает локальный HTTP-сервер на `127.0.0.1`, отдаёт интерфейс в отдельном окне Edge/Chrome и даёт странице доступ к нативным диалогам и буферу обмена через API с одноразовым токеном сессии.
