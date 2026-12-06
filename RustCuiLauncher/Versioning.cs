using System;

namespace RustCuiLauncher;

/// <summary>
/// Pure version-string helpers, extracted from <see cref="MainWindow"/> so the update
/// decision logic can be unit-tested without a UI or network.
/// </summary>
public static class Versioning
{
    /// <summary>Strips a leading "v"/"V" and any "-suffix" (e.g. "v1.2.0-beta" → "1.2.0").</summary>
    public static string Normalize(string raw)
        => (raw ?? "").Trim().TrimStart('v', 'V').Split('-')[0];

    public static int Compare(string a, string b)
        => CompareNumericSegments(Normalize(a), Normalize(b));

    /// <summary>
    /// Numeric fallback for version strings <see cref="Version"/> cannot parse
    /// (five-plus components or embedded suffixes). Compares each dot-separated
    /// segment's leading digits numerically so "1.10" still sorts after "1.9".
    /// </summary>
    public static int CompareNumericSegments(string a, string b)
    {
        int[] Segments(string s)
        {
            var parts = s.Split('.');
            var list = new int[parts.Length];
            for (int i = 0; i < parts.Length; i++)
            {
                int num = 0;
                int j = 0;
                while (j < parts[i].Length && char.IsDigit(parts[i][j]))
                {
                    num = num * 10 + (parts[i][j] - '0');
                    j++;
                }
                list[i] = num;
            }
            return list;
        }

        int[] sa = Segments(a);
        int[] sb = Segments(b);
        int count = Math.Max(sa.Length, sb.Length);
        for (int i = 0; i < count; i++)
        {
            int x = i < sa.Length ? sa[i] : 0;
            int y = i < sb.Length ? sb[i] : 0;
            if (x != y) return x.CompareTo(y);
        }
        return 0;
    }
}
