# Rust CUI Studio — Portable Launcher & Updates

Визуальный редактор CUI-интерфейсов в стиле Figma с автоматическим преобразованием макетов в код C# / JSON (Oxide / ImageLibrary) для серверов Rust.

## Варианты запуска
1. **Только лаунчер (автоматически скачает актуальную версию):**
   - Скачайте [updates/RustCuiLauncher.exe](updates/RustCuiLauncher.exe), положите в любую папку и запустите.
2. **Полный оффлайн-установщик:**
   - Скачайте установщик `RustCuiStudio-Portable-Setup-v*.exe` со [страницы последнего релиза](https://github.com/lumatones/Rust-Cui-Editor/releases/latest) и выберите папку установки.

Требуется [.NET 10 Desktop Runtime (x64)](https://dotnet.microsoft.com/download/dotnet/10.0) — лаунчер проверяет его наличие и предлагает установить.

## Автообновление
`RustCuiLauncher.exe` автоматически проверяет наличие новых версий при каждом запуске (через GitHub Releases и `updates/latest.json`), сверяет SHA-256 загруженного архива и `RustCuiStudio.dll` с манифестом и обновляет приложение без участия пользователя.

## Сборка

Версия берётся из `updates/latest.json` (или задаётся явно), релиз собирается workflow `.github/workflows/release.yml` на `windows-latest`:

```powershell
.\build-release.ps1 -Version 1.0.1
```
