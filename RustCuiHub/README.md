# RustCuiHub

Self-hosted publication hub for **Rust CUI Studio**. A small ASP.NET Core minimal API
that powers the editor's **«Публикации»** tab: accounts, publication upload, browsing,
download and import.

Paid works are expressed as a `price` plus an external `paymentUrl` (Boosty / PayPal /
BuyMeACoffee …). The hub stores metadata and project payloads only — **it never touches
money and never processes payments**. A buyer opens the author's payment link, pays
externally, and receives the file from the author (or the author can leave it free to
enable one-click import).

## Run locally

```powershell
dotnet run --project RustCuiHub
# listens on http://localhost:8080
```

Configuration (environment variables):

| Variable | Default | Meaning |
|---|---|---|
| `ASPNETCORE_URLS` | `http://localhost:8080` | Bind address |
| `HUB_DATA_DIR` | `<base>/data` | SQLite file location |

Then in the editor's **Публикации** tab, set the hub URL to `http://localhost:8080`.

## Deploy

Publish a self-contained bundle and run it behind any HTTPS reverse proxy (Caddy,
Nginx, IIS) so the desktop app's CSP (`connect-src 'self' https: …`) permits it:

```powershell
dotnet publish RustCuiHub -c Release -o dist
```

Set `HUB_DATA_DIR` to a persistent volume. The database file is created automatically
on first start (`users`, `sessions`, `publications` tables).

## API

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/api/health` | — | Liveness |
| `POST` | `/api/auth/register` | — | `{username,password}` → `{token,user}` |
| `POST` | `/api/auth/login` | — | `{username,password}` → `{token,user}` |
| `POST` | `/api/auth/logout` | Bearer | Delete session |
| `GET` | `/api/me` | Bearer | Current user |
| `GET` | `/api/publications` | — | List (`?q=`, `?category=`) |
| `GET` | `/api/publications/{id}` | — | Detail incl. `project` |
| `POST` | `/api/publications` | Bearer | Create |
| `DELETE` | `/api/publications/{id}` | Bearer (owner) | Remove |
| `POST` | `/api/publications/{id}/download` | — | `.rcui.json` file, +1 download |

Passwords are hashed with PBKDF2-SHA256 (100k iterations). Sessions are opaque
random tokens.

> Note: `Microsoft.Data.Sqlite` transitively pins `SQLitePCLRaw.lib.e_sqlite3` ≤ 2.1.11,
> which is flagged by CVE-2025-6965 (SQLite < 3.50.2). There is no patched package yet;
> the hub only runs simple single-statement queries, so the aggregate-function memory
> corruption is not reachable. Tracked in `RustCuiHub.csproj` (`NuGetAuditSuppress`).
