using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using RustCuiLauncher;
using Xunit;

namespace RustCuiLauncher.Tests;

public class ReleaseManifestClientTests
{
    [Fact]
    public void ParseManifest_returns_null_when_download_url_missing()
    {
        Assert.Null(ReleaseManifestClient.ParseManifest("{\"version\":\"1.2.0\"}"));
    }

    [Fact]
    public void ParseManifest_normalizes_version_and_builds_default_asset_name()
    {
        string json = JsonSerializer.Serialize(new
        {
            version = "v1.3.1",
            downloadUrl = "https://example.com/studio.zip",
            zipSha256 = "abc",
            appSha256 = "def"
        });

        var info = ReleaseManifestClient.ParseManifest(json);
        Assert.NotNull(info);
        Assert.Equal("1.3.1", info!.Version);
        Assert.Equal("RustCuiStudio-Portable-v1.3.1.zip", info.AssetName);
        Assert.Equal("abc", info.ZipSha256);
        Assert.Equal("def", info.AppSha256);
    }

    [Fact]
    public void ParseManifest_verifies_ecdsa_signature_when_public_key_given()
    {
        using var ecdsa = ECDsa.Create(ECCurve.NamedCurves.nistP256);
        string pubPem = ecdsa.ExportSubjectPublicKeyInfoPem();

        string payload = ReleaseManifestClient.BuildCanonicalPayload("1.3.1", "ziphash", "apphash", "https://example.com/studio.zip");
        string sig = Convert.ToBase64String(ecdsa.SignData(Encoding.UTF8.GetBytes(payload), HashAlgorithmName.SHA256));

        string validJson = JsonSerializer.Serialize(new
        {
            version = "1.3.1",
            downloadUrl = "https://example.com/studio.zip",
            zipSha256 = "ziphash",
            appSha256 = "apphash",
            signature = sig
        });

        Assert.NotNull(ReleaseManifestClient.ParseManifest(validJson, pubPem));

        string tamperedJson = JsonSerializer.Serialize(new
        {
            version = "1.3.1",
            downloadUrl = "https://evil.example.com/studio.zip",
            zipSha256 = "ziphash",
            appSha256 = "apphash",
            signature = sig
        });

        Assert.Null(ReleaseManifestClient.ParseManifest(tamperedJson, pubPem));
    }
}
