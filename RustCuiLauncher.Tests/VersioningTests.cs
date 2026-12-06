using Xunit;
using RustCuiLauncher;

namespace RustCuiLauncher.Tests;

public class VersioningTests
{
    [Theory]
    [InlineData("1.2.0", "1.2.0", 0)]
    [InlineData("1.2.1", "1.2.0", 1)]
    [InlineData("1.2.0", "1.2.1", -1)]
    [InlineData("1.10.0", "1.9.0", 1)]
    [InlineData("2.0.0", "1.9.9", 1)]
    [InlineData("1.2.0", "1.2.0.0", 0)]
    public void Compare_orders_versions_numerically(string a, string b, int expected)
    {
        int result = Versioning.Compare(a, b);
        Assert.Equal(Math.Sign(expected), Math.Sign(result));
    }

    [Theory]
    [InlineData("v1.2.0", "1.2.0")]
    [InlineData("1.2.0-beta", "1.2.0")]
    [InlineData("v1.2.0-rc1", "1.2.0")]
    [InlineData("  1.2.0  ", "1.2.0")]
    [InlineData("release-1.2.3", "release")]
    public void Normalize_strips_v_and_suffix(string raw, string expected)
    {
        Assert.Equal(expected, Versioning.Normalize(raw));
    }

    [Theory]
    [InlineData("1.2.3.4.5", "1.2.3.10.5", -1)]
    [InlineData("1.2.3.10.5", "1.2.3.4.5", 1)]
    [InlineData("1.10", "1.9", 1)]
    [InlineData("1.2.3", "1.2.3", 0)]
    public void CompareNumericSegments_handles_five_plus_components(string a, string b, int expected)
    {
        Assert.Equal(expected, Versioning.CompareNumericSegments(a, b));
    }

    [Fact]
    public void Compare_equal_versions_with_different_suffix_are_equal()
    {
        Assert.Equal(0, Versioning.Compare("1.2.0", "v1.2.0-release"));
    }
}
