using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Data.Sqlite;

// ─────────────────────────────────────────────────────────────────────────────
// RustCuiHub — self-hosted publication hub for Rust CUI Studio.
//
// A tiny ASP.NET Core minimal API that gives the desktop editor a community
// gallery: accounts, publication upload, browsing and download. Paid works are
// expressed as a `price` plus an external `paymentUrl` (Boosty / PayPal / etc.);
// the hub stores metadata only and never touches money.
//
// Run:  dotnet run --project RustCuiHub
// Env:   ASPNETCORE_URLS=http://0.0.0.0:8080  (default http://localhost:8080)
//         HUB_DATA_DIR=./data                  (SQLite file location, default ./data)
// ─────────────────────────────────────────────────────────────────────────────

var builder = WebApplication.CreateBuilder(args);
builder.Services.AddCors(o => o.AddPolicy("open", p => p.AllowAnyOrigin().AllowAnyHeader().AllowAnyMethod()));

var app = builder.Build();
app.UseCors("open");

string dataDir = Environment.GetEnvironmentVariable("HUB_DATA_DIR") ?? Path.Combine(AppContext.BaseDirectory, "data");
Directory.CreateDirectory(dataDir);
string dbPath = Path.Combine(dataDir, "hub.db");

using var conn = Open();
InitDb(conn);

// ── Health ────────────────────────────────────────────────────────────────────
app.MapGet("/api/health", () => Results.Ok(new { ok = true, name = "RustCuiHub" }));

// ── Auth ──────────────────────────────────────────────────────────────────────
app.MapPost("/api/auth/register", (AuthRequest req) =>
{
    if (!IsValidCreds(req)) return Results.BadRequest(new { error = "Логин 3–32 символа, пароль от 6 символов." });
    using var c = Open();
    if (UsernameExists(c, req.Username!))
        return Results.Conflict(new { error = "Этот логин уже занят." });

    var (hash, salt) = HashPassword(req.Password!);
    long userId = InsertUser(c, req.Username!, hash, salt);
    var token = CreateSession(c, userId);
    return Results.Ok(new { token, user = new { id = userId, username = req.Username! } });
});

app.MapPost("/api/auth/login", (AuthRequest req) =>
{
    if (string.IsNullOrWhiteSpace(req.Username) || string.IsNullOrEmpty(req.Password))
        return Results.BadRequest(new { error = "Укажите логин и пароль." });

    using var c = Open();
    var user = FindUser(c, req.Username!);
    if (user == null || !VerifyPassword(req.Password!, user.Value.Hash, user.Value.Salt))
        return Results.Unauthorized();

    var token = CreateSession(c, user.Value.Id);
    return Results.Ok(new { token, user = new { id = user.Value.Id, username = req.Username! } });
});

app.MapPost("/api/auth/logout", (HttpContext ctx) =>
{
    string? token = GetBearerToken(ctx);
    if (token == null) return Results.Unauthorized();
    using var c = Open();
    DeleteSession(c, token);
    return Results.Ok(new { ok = true });
});

app.MapGet("/api/me", (HttpContext ctx) =>
{
    var session = GetSession(ctx);
    if (session == null) return Results.Unauthorized();
    using var c = Open();
    var u = FindUserById(c, session.Value);
    return u == null ? Results.Unauthorized() : Results.Ok(new { id = u.Value.Id, username = u.Value.Username });
});

// ── Publications ──────────────────────────────────────────────────────────────
app.MapGet("/api/publications", (string? q, string? category) =>
{
    using var c = Open();
    var items = ListPublications(c, q, category);
    return Results.Ok(new { items });
});

app.MapGet("/api/publications/{id:long}", (long id) =>
{
    using var c = Open();
    var p = FindPublication(c, id);
    if (p == null) return Results.NotFound(new { error = "Публикация не найдена." });
    return Results.Ok(p);
});

app.MapPost("/api/publications", (HttpContext ctx, PublishRequest req) =>
{
    var session = GetSession(ctx);
    if (session == null) return Results.Unauthorized();
    if (!IsValidPublication(req)) return Results.BadRequest(new { error = "Заголовок и проект обязательны." });

    using var c = Open();
    long id = InsertPublication(c, session.Value, req);
    var p = FindPublication(c, id);
    return Results.Created($"/api/publications/{id}", p);
});

app.MapDelete("/api/publications/{id:long}", (HttpContext ctx, long id) =>
{
    var session = GetSession(ctx);
    if (session == null) return Results.Unauthorized();

    using var c = Open();
    var p = FindPublication(c, id);
    if (p == null) return Results.NotFound(new { error = "Публикация не найдена." });
    if (p.UserId != session.Value) return Results.Forbid();

    DeletePublication(c, id);
    return Results.NoContent();
});

// Increment the download counter and return the project payload as a file.
app.MapPost("/api/publications/{id:long}/download", (long id) =>
{
    using var c = Open();
    var p = FindPublication(c, id);
    if (p == null) return Results.NotFound(new { error = "Публикация не найдена." });
    IncrementDownloads(c, id);
    return Results.File(Encoding.UTF8.GetBytes(p.Project!.Value.GetRawText()), "application/json",
        $"{SanitizeFileName(p.Title)}.rcui.json");
});

app.Run();

// ── Data access ───────────────────────────────────────────────────────────────
static SqliteConnection Open()
{
    string dataDir = Environment.GetEnvironmentVariable("HUB_DATA_DIR") ?? Path.Combine(AppContext.BaseDirectory, "data");
    Directory.CreateDirectory(dataDir);
    var c = new SqliteConnection($"Data Source={Path.Combine(dataDir, "hub.db")}");
    c.Open();
    return c;
}

static void InitDb(SqliteConnection c)
{
    Exec(c,
        """
        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT UNIQUE NOT NULL,
            password_hash TEXT NOT NULL,
            salt TEXT NOT NULL,
            created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS sessions (
            token TEXT PRIMARY KEY,
            user_id INTEGER NOT NULL,
            created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS publications (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER NOT NULL,
            title TEXT NOT NULL,
            description TEXT,
            category TEXT,
            price REAL NOT NULL DEFAULT 0,
            payment_url TEXT,
            project_json TEXT NOT NULL,
            downloads INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL
        );
        """);
}

static void Exec(SqliteConnection c, string sql)
{
    using var cmd = c.CreateCommand();
    cmd.CommandText = sql;
    cmd.ExecuteNonQuery();
}

static bool IsValidCreds(AuthRequest req)
{
    string u = req.Username?.Trim() ?? "";
    string p = req.Password ?? "";
    return u.Length is >= 3 and <= 32
        && p.Length >= 6
        && u.All(ch => char.IsLetterOrDigit(ch) || ch is '_' or '-' or '.');
}

static (string Hash, string Salt) HashPassword(string password)
{
    byte[] salt = RandomNumberGenerator.GetBytes(16);
    byte[] hash = Rfc2898DeriveBytes.Pbkdf2(password, salt, 100_000, HashAlgorithmName.SHA256, 32);
    return (Convert.ToHexString(hash), Convert.ToHexString(salt));
}

static bool VerifyPassword(string password, string hashHex, string saltHex)
{
    byte[] salt = Convert.FromHexString(saltHex);
    byte[] expected = Convert.FromHexString(hashHex);
    byte[] actual = Rfc2898DeriveBytes.Pbkdf2(password, salt, 100_000, HashAlgorithmName.SHA256, 32);
    return CryptographicOperations.FixedTimeEquals(expected, actual);
}

static bool UsernameExists(SqliteConnection c, string username)
    => FindUser(c, username) != null;

static (long Id, string Username, string Hash, string Salt)? FindUser(SqliteConnection c, string username)
{
    using var cmd = c.CreateCommand();
    cmd.CommandText = "SELECT id, username, password_hash, salt FROM users WHERE username = $u";
    cmd.Parameters.AddWithValue("$u", username.Trim());
    using var r = cmd.ExecuteReader();
    return r.Read() ? (r.GetInt64(0), r.GetString(1), r.GetString(2), r.GetString(3)) : null;
}

static (long Id, string Username)? FindUserById(SqliteConnection c, long id)
{
    using var cmd = c.CreateCommand();
    cmd.CommandText = "SELECT id, username FROM users WHERE id = $id";
    cmd.Parameters.AddWithValue("$id", id);
    using var r = cmd.ExecuteReader();
    return r.Read() ? (r.GetInt64(0), r.GetString(1)) : null;
}

static long InsertUser(SqliteConnection c, string username, string hash, string salt)
{
    using var cmd = c.CreateCommand();
    cmd.CommandText = "INSERT INTO users (username, password_hash, salt, created_at) VALUES ($u, $h, $s, $t); SELECT last_insert_rowid();";
    cmd.Parameters.AddWithValue("$u", username.Trim());
    cmd.Parameters.AddWithValue("$h", hash);
    cmd.Parameters.AddWithValue("$s", salt);
    cmd.Parameters.AddWithValue("$t", DateTime.UtcNow.ToString("O"));
    return (long)cmd.ExecuteScalar()!;
}

static string CreateSession(SqliteConnection c, long userId)
{
    string token = Convert.ToHexString(RandomNumberGenerator.GetBytes(32));
    using var cmd = c.CreateCommand();
    cmd.CommandText = "INSERT INTO sessions (token, user_id, created_at) VALUES ($t, $u, $c)";
    cmd.Parameters.AddWithValue("$t", token);
    cmd.Parameters.AddWithValue("$u", userId);
    cmd.Parameters.AddWithValue("$c", DateTime.UtcNow.ToString("O"));
    cmd.ExecuteNonQuery();
    return token;
}

static void DeleteSession(SqliteConnection c, string token)
{
    using var cmd = c.CreateCommand();
    cmd.CommandText = "DELETE FROM sessions WHERE token = $t";
    cmd.Parameters.AddWithValue("$t", token);
    cmd.ExecuteNonQuery();
}

static string? GetBearerToken(HttpContext ctx)
{
    string? auth = ctx.Request.Headers.Authorization.FirstOrDefault();
    if (string.IsNullOrEmpty(auth) || !auth.StartsWith("Bearer ", StringComparison.OrdinalIgnoreCase))
        return null;
    return auth["Bearer ".Length..].Trim();
}

static long? GetSession(HttpContext ctx)
{
    string? token = GetBearerToken(ctx);
    if (token == null) return null;
    using var c = Open();
    using var cmd = c.CreateCommand();
    cmd.CommandText = "SELECT user_id FROM sessions WHERE token = $t";
    cmd.Parameters.AddWithValue("$t", token);
    using var r = cmd.ExecuteReader();
    return r.Read() ? r.GetInt64(0) : (long?)null;
}

static bool IsValidPublication(PublishRequest req)
{
    return !string.IsNullOrWhiteSpace(req.Title)
        && req.Project is { } project
        && project.ValueKind == JsonValueKind.Object;
}

static long InsertPublication(SqliteConnection c, long userId, PublishRequest req)
{
    using var cmd = c.CreateCommand();
    cmd.CommandText =
        """
        INSERT INTO publications (user_id, title, description, category, price, payment_url, project_json, created_at)
        VALUES ($u, $t, $d, $cat, $p, $pay, $j, $c);
        SELECT last_insert_rowid();
        """;
    cmd.Parameters.AddWithValue("$u", userId);
    cmd.Parameters.AddWithValue("$t", req.Title!.Trim());
    cmd.Parameters.AddWithValue("$d", req.Description ?? "");
    cmd.Parameters.AddWithValue("$cat", req.Category ?? "");
    cmd.Parameters.AddWithValue("$p", Math.Max(0, req.Price));
    cmd.Parameters.AddWithValue("$pay", req.PaymentUrl ?? "");
    cmd.Parameters.AddWithValue("$j", req.Project!.Value.GetRawText());
    cmd.Parameters.AddWithValue("$c", DateTime.UtcNow.ToString("O"));
    return (long)cmd.ExecuteScalar()!;
}

static void DeletePublication(SqliteConnection c, long id)
{
    using var cmd = c.CreateCommand();
    cmd.CommandText = "DELETE FROM publications WHERE id = $id";
    cmd.Parameters.AddWithValue("$id", id);
    cmd.ExecuteNonQuery();
}

static void IncrementDownloads(SqliteConnection c, long id)
{
    using var cmd = c.CreateCommand();
    cmd.CommandText = "UPDATE publications SET downloads = downloads + 1 WHERE id = $id";
    cmd.Parameters.AddWithValue("$id", id);
    cmd.ExecuteNonQuery();
}

static PublicationRecord? FindPublication(SqliteConnection c, long id)
{
    using var cmd = c.CreateCommand();
    cmd.CommandText =
        """
        SELECT p.id, p.user_id, p.title, p.description, p.category, p.price, p.payment_url,
               p.project_json, p.downloads, p.created_at, u.username
        FROM publications p JOIN users u ON u.id = p.user_id
        WHERE p.id = $id
        """;
    cmd.Parameters.AddWithValue("$id", id);
    using var r = cmd.ExecuteReader();
    if (!r.Read()) return null;
    return ReadPublication(r);
}

static List<object> ListPublications(SqliteConnection c, string? q, string? category)
{
    var list = new List<object>();
    var sql =
        """
        SELECT p.id, p.user_id, p.title, p.description, p.category, p.price, p.payment_url,
               p.project_json, p.downloads, p.created_at, u.username
        FROM publications p JOIN users u ON u.id = p.user_id
        WHERE ($q = '' OR p.title LIKE '%' || $q || '%' OR p.description LIKE '%' || $q || '%')
          AND ($cat = '' OR p.category = $cat)
        ORDER BY p.created_at DESC
        LIMIT 200
        """;
    using var cmd = c.CreateCommand();
    cmd.CommandText = sql;
    cmd.Parameters.AddWithValue("$q", q ?? "");
    cmd.Parameters.AddWithValue("$cat", category ?? "");
    using var r = cmd.ExecuteReader();
    while (r.Read()) list.Add(ReadPublication(r, includeProject: false));
    return list;
}

static PublicationRecord ReadPublication(SqliteDataReader r, bool includeProject = true)
{
    return new PublicationRecord(
        r.GetInt64(0), r.GetInt64(1), r.GetString(2), r.GetString(3), r.GetString(4),
        r.GetDouble(5), r.GetString(6),
        includeProject ? r.GetString(7) : null,
        r.GetInt64(8), r.GetString(9), r.GetString(10));
}

static string SanitizeFileName(string title)
{
    var invalid = Path.GetInvalidFileNameChars().ToHashSet();
    var sb = new StringBuilder();
    foreach (char ch in title.Trim())
    {
        if (invalid.Contains(ch) || char.IsWhiteSpace(ch)) sb.Append('_');
        else sb.Append(ch);
    }
    string result = sb.Length == 0 ? "publication" : sb.ToString();
    return result.Length > 80 ? result[..80] : result;
}

// ── Records ───────────────────────────────────────────────────────────────────
internal sealed record AuthRequest(string? Username, string? Password);
internal sealed record PublishRequest(string? Title, string? Description, string? Category, double Price, string? PaymentUrl, JsonElement? Project);

// A materialised row so JSON serialisation exposes only the intended fields.
internal sealed record PublicationRecord
{
    public long Id { get; init; }
    public long UserId { get; init; }
    public string Title { get; init; } = "";
    public string Description { get; init; } = "";
    public string Category { get; init; } = "";
    public double Price { get; init; }
    public string PaymentUrl { get; init; } = "";
    public JsonElement? Project { get; init; }
    public long Downloads { get; init; }
    public string CreatedAt { get; init; } = "";
    public string Author { get; init; } = "";

    public PublicationRecord(long id, long userId, string title, string description, string category,
        double price, string paymentUrl, string? projectJson, long downloads, string createdAt, string author)
    {
        Id = id;
        UserId = userId;
        Title = title;
        Description = description;
        Category = category;
        Price = price;
        PaymentUrl = paymentUrl;
        Project = projectJson is null ? null : JsonSerializer.Deserialize<JsonElement>(projectJson);
        Downloads = downloads;
        CreatedAt = createdAt;
        Author = author;
    }

    public bool IsPaid => Price > 0;
}
