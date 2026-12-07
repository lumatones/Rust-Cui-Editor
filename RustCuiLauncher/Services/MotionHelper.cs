using System.Windows;
using System.Windows.Media;
using System.Windows.Media.Animation;

namespace RustCuiLauncher.Services;

/// <summary>Shared WPF motion primitives respecting <see cref="SystemParameters.ClientAreaAnimation"/>.</summary>
internal static class MotionHelper
{
    private static readonly CubicEase EaseOut = new() { EasingMode = EasingMode.EaseOut };

    public static DoubleAnimation Motion(double from, double to, int durationMs, int delayMs = 0, bool ease = true) => new(from, to, TimeSpan.FromMilliseconds(durationMs))
    {
        BeginTime = delayMs > 0 ? TimeSpan.FromMilliseconds(delayMs) : TimeSpan.Zero,
        EasingFunction = ease ? EaseOut : null
    };

    public static void AnimateElementIn(FrameworkElement element, double offsetY = 8, int durationMs = 180, int delayMs = 0)
    {
        if (!SystemParameters.ClientAreaAnimation) return;
        if (element.RenderTransform is not TranslateTransform)
            element.RenderTransform = new TranslateTransform();
        var tt = (TranslateTransform)element.RenderTransform;
        element.Opacity = 0;
        tt.Y = offsetY;
        element.BeginAnimation(UIElement.OpacityProperty, Motion(0, 1, durationMs, delayMs));
        tt.BeginAnimation(TranslateTransform.YProperty, Motion(offsetY, 0, durationMs, delayMs));
    }

    public static void AnimatePanelIn(FrameworkElement panel, TranslateTransform transform)
    {
        if (!SystemParameters.ClientAreaAnimation)
        {
            panel.Opacity = 1;
            transform.X = 0;
            return;
        }
        panel.BeginAnimation(UIElement.OpacityProperty, Motion(0, 1, 180));
        transform.BeginAnimation(TranslateTransform.XProperty, Motion(10, 0, 180));
    }
}
