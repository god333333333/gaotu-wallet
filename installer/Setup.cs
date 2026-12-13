// GAOTU Wallet setup: installs the wallet or updates the copy that is already
// there. It downloads the newest release from GitHub, so this one small file
// works for every version. The window copies the wallet's own look: black,
// Inter, the twinkling pixel field, settings-style cards and blue buttons.
//
//   GAOTU-Wallet-Setup.exe                  normal: finds an install or offers a folder
//   GAOTU-Wallet-Setup.exe --update <dir>   started by the wallet itself: no questions, relaunches it
//   GAOTU-Wallet-Setup.exe --uninstall      removes the app (your wallets and settings are kept)
//   --zip <file> installs from a local release zip, --auto starts without a click, --no-open skips starting the wallet (for testing)
//
// Built with the C# compiler that ships with Windows (see build.ps1). C# 5 only.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Reflection;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Media.Imaging;
using System.Windows.Shapes;
using System.Windows.Threading;
using Microsoft.Win32;
using SPath = System.Windows.Shapes.Path;

namespace GaotuSetup
{
    public class Program : Application
    {
        [STAThread]
        public static void Main(string[] args)
        {
            ServicePointManager.SecurityProtocol = (SecurityProtocolType)3072; // TLS 1.2
            var app = new Program();
            app.Run(new Installer(args));
        }
    }

    // The wallet's pixel field (src/renderer/pixels.js) redone for WPF: gold and
    // blue squares twinkle on an 8px grid, now and then a pixel "G" or a star is
    // sketched, and squares near the cursor are pulled toward it.
    public class PixelField : FrameworkElement
    {
        const double CELL = 8, SIZE = 4, DOT = 6, RATE = 0.004, MAGNET_R = 90, MAGNET_F = 0.0035, MAX_SPEED = 7;
        public const int GOLD = 0, BLUE = 1, GREEN = 2, RED = 3;
        static readonly Color[] Cols = { Color.FromRgb(253, 185, 30), Color.FromRgb(74, 124, 255), Color.FromRgb(61, 220, 151), Color.FromRgb(255, 77, 109), Color.FromRgb(241, 91, 181), Color.FromRgb(76, 201, 240), Color.FromRgb(255, 255, 255) };
        static readonly string[] G = { ".####", "#....", "#..##", "#...#", ".###." };
        class P { public double x, y, vx, vy, t, delay, life, peak, ox, oy, size, grav; public bool hasO, stick; public int color; }
        readonly List<P> parts = new List<P>();
        readonly Dictionary<int, Brush> brushes = new Dictionary<int, Brush>();
        readonly Random rng = new Random();
        readonly Stopwatch sw = Stopwatch.StartNew();
        double last, nextShape = 1200, party, nextRocket; int rockets; const double PartyLen = 2600;
        public Point Mouse = new Point(-1e4, -1e4);
        public bool PointerIn;

        public PixelField() { IsHitTestVisible = false; CompositionTarget.Rendering += delegate { InvalidateVisual(); }; }
        double Rnd(double a, double b) { return a + rng.NextDouble() * (b - a); }

        void Add(double x, double y, int color, double delay, double life, double peak, bool stick, double size)
        {
            if (parts.Count >= 900) return;
            parts.Add(new P { x = x, y = y, color = color, delay = delay, life = life > 0 ? life : Rnd(900, 1800), peak = peak > 0 ? peak : Rnd(0.35, 0.75), stick = stick, size = size > 0 ? size : DOT });
        }
        void Twinkle(double x, double y)
        {
            double c = Math.Round(x / CELL), r = Math.Round(y / CELL);
            int n = 1 + rng.Next(2), color = rng.NextDouble() < 0.6 ? GOLD : BLUE;
            for (int k = 0; k < n; k++)
            {
                Add(c * CELL, r * CELL, color, 0, 0, 0, false, 0);
                if (rng.NextDouble() < 0.5) c += rng.NextDouble() < 0.5 ? 1 : -1; else r += rng.NextDouble() < 0.5 ? 1 : -1;
            }
        }
        void SketchG(double cx, double cy)
        {
            double life = Rnd(3800, 5200); bool flip = rng.NextDouble() < 0.15;
            for (int r = 0; r < 5; r++) for (int c = 0; c < 5; c++)
            {
                if (G[r][c] != '#' || rng.NextDouble() < 0.25) continue;
                double gc = (flip ? 4 - c : c) - 2, gr = r - 2;
                if (rng.NextDouble() < 0.15) gc += rng.NextDouble() < 0.5 ? 1 : -1;
                if (rng.NextDouble() < 0.1) gr += rng.NextDouble() < 0.5 ? 1 : -1;
                Add(cx + gc * CELL, cy + gr * CELL, GOLD, Rnd(0, 700), life, Rnd(0.45, 0.9), true, SIZE);
            }
        }
        void SketchStar(double cx, double cy)
        {
            double R = (4 + rng.Next(3)) * CELL, rot = Rnd(-0.35, 0.35);
            var pts = new Point[5];
            for (int k = 0; k < 5; k++) { double a = -Math.PI / 2 + rot + k * (Math.PI * 2 / 5) + Rnd(-0.12, 0.12), rr = R * Rnd(0.85, 1.12); pts[k] = new Point(cx + Math.Cos(a) * rr, cy + Math.Sin(a) * rr); }
            int[] order = { 0, 2, 4, 1, 3, 0 };
            int start = rng.Next(5), color = rng.NextDouble() < 0.5 ? BLUE : GOLD, step = 0;
            var seen = new HashSet<string>();
            double life = Rnd(3800, 5200);
            for (int s = 0; s < 5; s++)
            {
                int j = (start + s) % 5; Point a = pts[order[j]], b = pts[order[j + 1]];
                int n = (int)Math.Ceiling(Math.Sqrt((b.X - a.X) * (b.X - a.X) + (b.Y - a.Y) * (b.Y - a.Y)) / (CELL * 0.5));
                for (int i = 0; i <= n; i++)
                {
                    double gx = Math.Round((a.X + (b.X - a.X) * i / n) / CELL), gy = Math.Round((a.Y + (b.Y - a.Y) * i / n) / CELL);
                    if (!seen.Add(gx + "," + gy)) continue;
                    step++;
                    if (rng.NextDouble() < 0.1) continue;
                    Add(gx * CELL, gy * CELL, color, step * 28 + Rnd(0, 60), life + step * 28, Rnd(0.55, 0.9), true, SIZE);
                }
            }
        }
        // Loose squares thrown from a point: the progress bar's head and the finish burst use this.
        public void Spark(double x, double y, int n, double power, int color)
        {
            for (int i = 0; i < n; i++)
            {
                double a = Rnd(0, Math.PI * 2), sp = Rnd(0.4, 1) * power;
                var p = new P { x = x, y = y, vx = Math.Cos(a) * sp, vy = Math.Sin(a) * sp - power * 0.35, color = color < 0 ? (rng.NextDouble() < 0.6 ? GOLD : BLUE) : color, life = Rnd(500, 1300), peak = Rnd(0.55, 0.95), size = rng.NextDouble() < 0.5 ? DOT : SIZE };
                if (parts.Count < 900) parts.Add(p);
            }
        }

        // The finish: confetti falls from the top while pixel fireworks pop all over the window.
        public void Party() { party = PartyLen; nextRocket = 120; rockets = 0; }
        void Firework(double x, double y)
        {
            int color = rng.Next(6), n = 16 + rng.Next(6);
            for (int i = 0; i < n; i++)
            {
                double a = i * Math.PI * 2 / n + Rnd(-0.1, 0.1), sp = Rnd(2.5, 5);
                if (parts.Count < 900) parts.Add(new P { x = x, y = y, vx = Math.Cos(a) * sp, vy = Math.Sin(a) * sp, color = rng.NextDouble() < 0.8 ? color : 6, life = Rnd(600, 1100), peak = Rnd(0.7, 1), size = rng.NextDouble() < 0.6 ? DOT : SIZE });
            }
        }

        protected override void OnRender(DrawingContext dc)
        {
            double now = sw.Elapsed.TotalMilliseconds, dt = Math.Min(48, now - (last > 0 ? last : now)); last = now;
            double W = ActualWidth, H = ActualHeight;
            if (party > 0 && W > 0)
            {
                // two confetti cannons at the sides fire up and inward for a moment, three small
                // fireworks pop around the tick, then everything flutters down and fades
                double age = PartyLen - party; party -= dt; nextRocket -= dt;
                if (rockets < 3 && nextRocket <= 0) { Firework(W / 2 + (rockets - 1) * Rnd(120, 150), Rnd(240, 300)); rockets++; nextRocket = Rnd(260, 380); }
                if (age < 620)
                    for (int side = -1; side <= 1; side += 2)
                        for (int c = 0; c < 2; c++)
                            if (parts.Count < 900) parts.Add(new P { x = side < 0 ? -4 : W + 4, y = H * 0.74 + Rnd(-10, 10), vx = -side * Rnd(3.5, 9.5), vy = -Rnd(6.5, 12.5), grav = Rnd(0.2, 0.3), color = rng.Next(6), life = Rnd(1500, 2300), peak = Rnd(0.75, 1), size = rng.NextDouble() < 0.55 ? DOT : SIZE, ox = Rnd(0, 6.28), oy = Rnd(0.004, 0.009) });
            }
            double n = dt * RATE;
            while (n > 0) { if (n < 1 && rng.NextDouble() > n) break; n--; Twinkle(Rnd(0, W), Rnd(0, H)); }
            if (now >= nextShape && W > 200 && H > 200)
            {
                if (rng.NextDouble() < 0.5) SketchG(Rnd(60, W - 60), Rnd(80, H - 60)); else SketchStar(Rnd(60, W - 60), Rnd(80, H - 60));
                nextShape = now + Rnd(8000, 14000);
            }
            for (int i = parts.Count - 1; i >= 0; i--)
            {
                var p = parts[i];
                if (p.delay > 0) { p.delay -= dt; continue; }
                p.t += dt;
                if (PointerIn)
                {
                    double d = Math.Sqrt((Mouse.X - p.x) * (Mouse.X - p.x) + (Mouse.Y - p.y) * (Mouse.Y - p.y));
                    if (d < MAGNET_R)
                    {
                        if (!p.hasO) { double a = Rnd(0, Math.PI * 2), r = Rnd(12, 30); p.ox = Math.Cos(a) * r; p.oy = Math.Sin(a) * r; p.hasO = true; }
                        p.vx += (Mouse.X + p.ox - p.x) * MAGNET_F * dt; p.vy += (Mouse.Y + p.oy - p.y) * MAGNET_F * dt; p.stick = false;
                    }
                }
                if (p.grav > 0) { p.vy += p.grav * dt / 16; p.vx *= Math.Pow(0.972, dt / 16); if (p.vy > 2.6) p.vy = 2.6; if (p.vy > 0) p.x += Math.Sin(p.ox + p.t * p.oy) * 0.9; p.x += p.vx * dt / 16; p.y += p.vy * dt / 16; if (p.y > H + 10) { parts.RemoveAt(i); continue; } }
                else if (!p.stick)
                {
                    double damp = Math.Pow(0.8, dt / 16); p.vx *= damp; p.vy *= damp;
                    double sp = Math.Sqrt(p.vx * p.vx + p.vy * p.vy);
                    if (sp > MAX_SPEED) { p.vx *= MAX_SPEED / sp; p.vy *= MAX_SPEED / sp; }
                    p.x += p.vx * dt / 16; p.y += p.vy * dt / 16;
                }
                double k = p.t / p.life;
                if (k >= 1) { parts.RemoveAt(i); continue; }
                double al = k < 0.15 ? k / 0.15 : 1 - (k - 0.15) / 0.85;       // quick in, slow out, stepped for a pixel look
                al = Math.Ceiling(al * 4) / 4 * p.peak;
                if (al <= 0) continue;
                int ab = (int)(al * 255), key = p.color * 256 + ab;
                Brush br;
                if (!brushes.TryGetValue(key, out br)) { var c = Cols[p.color]; br = new SolidColorBrush(Color.FromArgb((byte)ab, c.R, c.G, c.B)); br.Freeze(); brushes[key] = br; }
                double inset = (CELL - p.size) / 2;
                dc.DrawRectangle(br, null, new Rect(Math.Round(p.x / CELL) * CELL + inset, Math.Round(p.y / CELL) * CELL + inset, p.size, p.size));
            }
        }
    }

    public class Installer : Window
    {
        const string Repo = "god333333333/gaotu-wallet";
        const string ZipName = "GAOTU-Wallet-win-x64.zip";
        const string AppExe = "Great Architect of the Universe.exe";
        const string AppTitle = "GAOTU Wallet";
        const string RegKey = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\GAOTUWallet";

        // ---- the wallet's colours (theme.css / wallet.css)
        const string TEXT = "#F5F5F6", TEXT2 = "#A9A9B0", DIM = "#80FFFFFF", LINE = "#14FFFFFF", LINE_ROW = "#12FFFFFF", PILL_LINE = "#29FFFFFF", BLUE = "#4D8BFF";
        const string IC_FOLDER = "M3,7 a2,2 0 0 1 2,-2 h4 l2,2.5 h8 a2,2 0 0 1 2,2 V17 a2,2 0 0 1 -2,2 H5 a2,2 0 0 1 -2,-2 V7 z";
        const string IC_CHECK = "M5,12.5 l4.5,4.5 L19,7.5";

        // ---- state
        string dir, zipOverride, shot, foundVersion, latest;
        bool updateMode, uninstallMode, noOpen, auto, wantDesk = true, wantMenu = true, wantStart = true, hiddenStart, busy, failed;
        const string RunKey = @"Software\Microsoft\Windows\CurrentVersion\Run";
        double shownPct, target, sparkAcc;
        int step = -1;
        readonly Random rng = new Random();

        // ---- parts of the window
        PixelField field;
        TextBlock sub, dirText, goText, pctText, doneTitle, doneNote, openText, doneDir;
        Border doneCard;
        Border goBtn, openBtn, browseBtn, barFill, barTrack;
        FrameworkElement rowDesk, rowMenu, rowStart;
        Grid pageHome, pageWork, pageDone;
        Canvas mark;
        StepRow[] steps;
        const double CardW = 480;

        class StepRow { public TextBlock Title, Detail; public Grid State; public Border Dot; public SPath Check; public StackPanel Spin; public int Mode = -1; }

        public Installer(string[] a)
        {
            for (int i = 0; i < a.Length; i++)
            {
                if (a[i] == "--update" && i + 1 < a.Length) { updateMode = true; dir = a[++i]; }
                else if (a[i] == "--dir" && i + 1 < a.Length) dir = a[++i];
                else if (a[i] == "--zip" && i + 1 < a.Length) zipOverride = a[++i];
                else if (a[i] == "--no-open") noOpen = true;
                else if (a[i] == "--hidden") hiddenStart = true;
                else if (a[i] == "--auto") auto = true;
                else if (a[i] == "--shot" && i + 1 < a.Length) shot = a[++i];
                else if (a[i] == "--uninstall") { uninstallMode = true; if (i + 1 < a.Length && !a[i + 1].StartsWith("--")) dir = a[++i]; }
            }
            Title = AppTitle + " Setup";
            Width = 584; Height = 670;   // one size: every page fills it, the button always sits right under the content
            WindowStyle = WindowStyle.None; AllowsTransparency = true; Background = Brushes.Transparent; ResizeMode = ResizeMode.CanMinimize;
            WindowStartupLocation = WindowStartupLocation.CenterScreen;
            UseLayoutRounding = true; SnapsToDevicePixels = true;
            FontFamily = LoadInter(); FontSize = 14; Foreground = B(TEXT);
            TextOptions.SetTextFormattingMode(this, TextFormattingMode.Ideal);
            Build();

            if (uninstallMode) SetupUninstall();
            else
            {
                if (dir == null) dir = FindInstall();
                foundVersion = dir != null ? VersionAt(dir) : null;
                if (dir == null) dir = System.IO.Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", AppTitle);
                PaintHome();
            }
            Loaded += delegate
            {
                if (shot != null) { Shots(); return; }
                if (uninstallMode) return;
                FetchLatest();
                if (updateMode || auto) Start();
            };
        }

        // ---------------------------------------------------------------- small helpers
        static Brush B(string hex) { var b = (Brush)new BrushConverter().ConvertFromString(hex); b.Freeze(); return b; }
        static Color C(string hex) { return (Color)ColorConverter.ConvertFromString(hex); }
        // Inter is the wallet's font. The files are inside this exe; WPF needs them on disk.
        static FontFamily LoadInter()
        {
            try
            {
                string d = System.IO.Path.Combine(System.IO.Path.GetTempPath(), "gaotu-setup-fonts");
                Directory.CreateDirectory(d);
                var asm = Assembly.GetExecutingAssembly();
                foreach (var w in new[] { "400", "500", "600", "700" })
                {
                    string f = System.IO.Path.Combine(d, "Inter-" + w + ".ttf");
                    using (var s = asm.GetManifestResourceStream("Inter-" + w + ".ttf"))
                    {
                        if (s == null) continue;
                        if (File.Exists(f) && new FileInfo(f).Length == s.Length) continue;
                        using (var o = File.Create(f)) s.CopyTo(o);
                    }
                }
                return new FontFamily(new Uri(d + "\\"), "./#Inter, Segoe UI Variable Text, Segoe UI");
            }
            catch { return new FontFamily("Segoe UI Variable Text, Segoe UI"); }
        }
        static TextBlock T(string text, double size, FontWeight w, string color)
        {
            return new TextBlock { Text = text, FontSize = size, FontWeight = w, Foreground = B(color), TextTrimming = TextTrimming.CharacterEllipsis };
        }
        static SPath Ic(string data, double size, string color, double stroke)
        {
            return new SPath { Data = Geometry.Parse(data), Stroke = B(color), StrokeThickness = stroke, StrokeStartLineCap = PenLineCap.Round, StrokeEndLineCap = PenLineCap.Round, StrokeLineJoin = PenLineJoin.Round, Width = 24, Height = 24, LayoutTransform = new ScaleTransform(size / 24, size / 24), IsHitTestVisible = false };
        }
        static void Fade(Brush b, Color to, int ms) { ((SolidColorBrush)b).BeginAnimation(SolidColorBrush.ColorProperty, new ColorAnimation(to, TimeSpan.FromMilliseconds(ms))); }

        // The wallet's main button: blue, black bold text, 12px corners.
        Border Primary(string text, out TextBlock label, Action click)
        {
            var bg = new SolidColorBrush(C(BLUE));
            var st = new ScaleTransform(1, 1);
            label = new TextBlock { Text = text, FontSize = 15, FontWeight = FontWeights.Bold, Foreground = Brushes.Black, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center };
            var b = new Border { Height = 46, CornerRadius = new CornerRadius(12), Background = bg, Child = label, RenderTransform = st, RenderTransformOrigin = new Point(0.5, 0.5), VerticalAlignment = VerticalAlignment.Bottom, Tag = BLUE };
            b.MouseEnter += delegate { Fade(b.Background, Lighter(C((string)b.Tag), 0.14), 120); };
            b.MouseLeave += delegate { Fade(b.Background, C((string)b.Tag), 160); st.ScaleX = st.ScaleY = 1; };
            b.MouseLeftButtonDown += delegate { st.ScaleX = st.ScaleY = 0.985; };
            b.MouseLeftButtonUp += delegate { st.ScaleX = st.ScaleY = 1; click(); };
            return b;
        }
        static Color Lighter(Color c, double k) { return Color.FromRgb((byte)(c.R + (255 - c.R) * k), (byte)(c.G + (255 - c.G) * k), (byte)(c.B + (255 - c.B) * k)); }
        static void Recolor(Border b, string hex) { b.Tag = hex; b.Background = new SolidColorBrush(C(hex)); }

        // Settings-page pill button: outline, turns blue on hover.
        Border Pill(string text, string icon, Action click)
        {
            var line = new SolidColorBrush(C(PILL_LINE)); var bg = new SolidColorBrush(Colors.Transparent); var fg = new SolidColorBrush(Colors.White);
            var sp = new StackPanel { Orientation = Orientation.Horizontal, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center };
            var ic = Ic(icon, 15, "#FFFFFF", 1.7); ic.Stroke = fg; ic.Opacity = 0.8; ic.Margin = new Thickness(0, 0, 8, 0);
            sp.Children.Add(ic);
            sp.Children.Add(new TextBlock { Text = text, FontSize = 13.5, FontWeight = FontWeights.SemiBold, Foreground = fg, VerticalAlignment = VerticalAlignment.Center });
            var b = new Border { Height = 38, MinWidth = 112, Padding = new Thickness(16, 0, 16, 0), CornerRadius = new CornerRadius(19), BorderThickness = new Thickness(1), BorderBrush = line, Background = bg, Child = sp, VerticalAlignment = VerticalAlignment.Center };
            b.MouseEnter += delegate { Fade(line, Color.FromArgb(204, 77, 139, 255), 150); Fade(bg, Color.FromArgb(20, 77, 139, 255), 150); Fade(fg, C(BLUE), 150); };
            b.MouseLeave += delegate { Fade(line, C(PILL_LINE), 150); Fade(bg, Colors.Transparent, 150); Fade(fg, Colors.White, 150); };
            b.MouseLeftButtonUp += delegate { click(); };
            return b;
        }
        // The wallet's switch: 42x24, blue when on, white knob.
        Border Toggle(bool on, Action<bool> changed)
        {
            var bg = new SolidColorBrush(on ? C(BLUE) : Color.FromArgb(36, 255, 255, 255));
            var knob = new Border { Width = 18, Height = 18, CornerRadius = new CornerRadius(9), Background = Brushes.White, HorizontalAlignment = HorizontalAlignment.Left, Margin = new Thickness(3, 0, 0, 0), RenderTransform = new TranslateTransform(on ? 18 : 0, 0) };
            var b = new Border { Width = 42, Height = 24, CornerRadius = new CornerRadius(12), Background = bg, Child = knob, VerticalAlignment = VerticalAlignment.Center, Tag = on };
            b.MouseLeftButtonUp += delegate
            {
                bool v = !(bool)b.Tag; b.Tag = v;
                Fade(bg, v ? C(BLUE) : Color.FromArgb(36, 255, 255, 255), 180);
                ((TranslateTransform)knob.RenderTransform).BeginAnimation(TranslateTransform.XProperty, new DoubleAnimation(v ? 18 : 0, TimeSpan.FromMilliseconds(180)) { EasingFunction = new CubicEase { EasingMode = EasingMode.EaseOut } });
                changed(v);
            };
            return b;
        }
        // One row of a settings card: bold title, dim description, a control on the right.
        Grid Row(string title, string desc, FrameworkElement control, bool last, out TextBlock descText, double minH)
        {
            var g = new Grid { MinHeight = minH, Background = new SolidColorBrush(Colors.Transparent) };
            g.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            g.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            var txt = new StackPanel { VerticalAlignment = VerticalAlignment.Center, Margin = new Thickness(18, 12, 18, 12) };
            txt.Children.Add(T(title, 14.5, FontWeights.SemiBold, "#FFFFFF"));
            descText = T(desc, 12.5, FontWeights.Normal, DIM); descText.Margin = new Thickness(0, 3, 0, 0);
            txt.Children.Add(descText);
            g.Children.Add(txt);
            if (control != null) { control.Margin = new Thickness(0, 0, 18, 0); Grid.SetColumn(control, 1); g.Children.Add(control); }
            if (!last) { var ln = new Border { Height = 1, Background = B(LINE_ROW), VerticalAlignment = VerticalAlignment.Bottom }; Grid.SetColumnSpan(ln, 2); g.Children.Add(ln); }
            g.MouseEnter += delegate { Fade(g.Background, Color.FromArgb(8, 255, 255, 255), 150); };
            g.MouseLeave += delegate { Fade(g.Background, Colors.Transparent, 150); };
            return g;
        }
        static Border Card(StackPanel rows) { return new Border { CornerRadius = new CornerRadius(15), BorderThickness = new Thickness(1), BorderBrush = B(LINE), Child = rows, ClipToBounds = true }; }
        // Blue section label, spaced capitals, like "SECURITY" in Settings.
        static FrameworkElement Label(string text)
        {
            var sp = new StackPanel { Orientation = Orientation.Horizontal, Margin = new Thickness(2, 0, 0, 10) };
            foreach (char ch in text.ToUpperInvariant()) sp.Children.Add(new TextBlock { Text = ch.ToString(), FontSize = 11, FontWeight = FontWeights.SemiBold, Foreground = B(BLUE), Margin = new Thickness(0, 0, ch == ' ' ? 3 : 1.4, 0) });
            return sp;
        }
        Border WinBtn(string data, Action click)
        {
            var bg = new SolidColorBrush(Colors.Transparent);
            var b = new Border { Width = 46, Background = bg, Child = new SPath { Data = Geometry.Parse(data), Stroke = B(TEXT), StrokeThickness = 1, Width = 10, Height = 10, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center, SnapsToDevicePixels = true } };
            b.MouseEnter += delegate { Fade(bg, Color.FromArgb(20, 255, 255, 255), 100); };
            b.MouseLeave += delegate { Fade(bg, Colors.Transparent, 140); };
            b.MouseLeftButtonUp += delegate { click(); };
            return b;
        }

        // ---------------------------------------------------------------- the window
        void Build()
        {
            var shell = new Border { Margin = new Thickness(12), CornerRadius = new CornerRadius(10), Background = Brushes.Black, BorderBrush = B(LINE), BorderThickness = new Thickness(1) };
            shell.Effect = new System.Windows.Media.Effects.DropShadowEffect { BlurRadius = 24, ShadowDepth = 5, Opacity = 0.6, Color = Colors.Black, Direction = 270 };
            var root = new Grid();
            root.SizeChanged += delegate { root.Clip = new RectangleGeometry(new Rect(0, 0, root.ActualWidth, root.ActualHeight), 9, 9); };
            shell.Child = root; Content = shell;

            field = new PixelField(); root.Children.Add(field);
            MouseMove += delegate(object o, MouseEventArgs e) { field.Mouse = e.GetPosition(field); field.PointerIn = true; };
            MouseLeave += delegate { field.PointerIn = false; };

            // top bar: drag anywhere, Windows-style buttons on the right
            var bar = new Grid { Height = 40, VerticalAlignment = VerticalAlignment.Top, Background = B("#01000000") };
            bar.MouseLeftButtonDown += delegate { try { DragMove(); } catch { } };
            var ctl = new StackPanel { Orientation = Orientation.Horizontal, HorizontalAlignment = HorizontalAlignment.Right };
            ctl.Children.Add(WinBtn("M0,5.5 H10", delegate { WindowState = WindowState.Minimized; }));
            ctl.Children.Add(WinBtn("M0,0 L10,10 M10,0 L0,10", delegate { if (!busy) Close(); }));
            bar.Children.Add(ctl); root.Children.Add(bar);

            // logo, name and one status line, laid out like the lock screen
            var head = new StackPanel { VerticalAlignment = VerticalAlignment.Top, Margin = new Thickness(40, 58, 40, 0), IsHitTestVisible = false };
            var logo = new Image { Width = 84, Height = 84, HorizontalAlignment = HorizontalAlignment.Center };
            try
            {
                var s = Assembly.GetExecutingAssembly().GetManifestResourceStream("logo.png");
                var bmp = new BitmapImage(); bmp.BeginInit(); bmp.StreamSource = s; bmp.CacheOption = BitmapCacheOption.OnLoad; bmp.EndInit(); bmp.Freeze();
                logo.Source = bmp; Icon = bmp;
            }
            catch { }
            RenderOptions.SetBitmapScalingMode(logo, BitmapScalingMode.HighQuality);
            head.Children.Add(logo);
            var name = T("Great Architect of the Universe", 22, FontWeights.SemiBold, "#FFFFFF"); name.HorizontalAlignment = HorizontalAlignment.Center; name.Margin = new Thickness(0, 20, 0, 0);
            head.Children.Add(name);
            sub = T("Wallet setup", 14, FontWeights.Normal, TEXT2); sub.HorizontalAlignment = HorizontalAlignment.Center; sub.Margin = new Thickness(0, 6, 0, 0); sub.TextAlignment = TextAlignment.Center;
            head.Children.Add(sub);
            root.Children.Add(head);

            var pageMargin = new Thickness(40, 244, 40, 32);

            // ---- page 1: where to install
            pageHome = new Grid { Margin = pageMargin, RenderTransform = new TranslateTransform() };
            var home = new StackPanel { VerticalAlignment = VerticalAlignment.Top };
            home.Children.Add(Label("Install"));
            var rows = new StackPanel();
            browseBtn = Pill("Change", IC_FOLDER, Browse);
            rows.Children.Add(Row("Location", "", browseBtn, false, out dirText, 68));
            TextBlock d1, d2;
            rowDesk = Row("Desktop shortcut", "Put the wallet on your desktop.", Toggle(true, delegate(bool v) { wantDesk = v; }), false, out d1, 68);
            rowMenu = Row("Start menu", "Add the wallet to the Start menu.", Toggle(true, delegate(bool v) { wantMenu = v; }), false, out d2, 68);
            TextBlock d3;
            rowStart = Row("Start with Windows", "Waits in the tray and keeps itself up to date.", Toggle(true, delegate(bool v) { wantStart = v; }), true, out d3, 68);
            rows.Children.Add(rowDesk); rows.Children.Add(rowMenu); rows.Children.Add(rowStart);
            home.Children.Add(Card(rows));
            pageHome.Children.Add(home);
            goBtn = Primary("Install", out goText, delegate { if (uninstallMode) RunUninstall(); else Start(); });
            pageHome.Children.Add(goBtn);
            root.Children.Add(pageHome);

            // ---- page 2: progress
            pageWork = new Grid { Margin = pageMargin, RenderTransform = new TranslateTransform(), Visibility = Visibility.Collapsed };
            var work = new StackPanel { VerticalAlignment = VerticalAlignment.Top };
            var num = new StackPanel { Orientation = Orientation.Horizontal, HorizontalAlignment = HorizontalAlignment.Center, Margin = new Thickness(0, -10, 0, 0) };
            pctText = new TextBlock { Text = "0", FontSize = 56, FontWeight = FontWeights.Bold, Foreground = Brushes.White };
            num.Children.Add(pctText);
            num.Children.Add(new TextBlock { Text = "%", FontSize = 56, FontWeight = FontWeights.Bold, Foreground = B("#59FFFFFF") });   // dim, like the cents of the balance
            work.Children.Add(num);
            barFill = new Border { Height = 6, CornerRadius = new CornerRadius(3), Background = B(BLUE), HorizontalAlignment = HorizontalAlignment.Left, Width = 0 };
            barTrack = new Border { Height = 6, CornerRadius = new CornerRadius(3), Background = B(LINE), Margin = new Thickness(0, 8, 0, 20), Child = barFill };
            work.Children.Add(barTrack);
            var srows = new StackPanel();
            string[] names = { "Download", "Unpack", "Install", "Finish" };
            string[] descs = { "Get the newest release from GitHub", "Prepare the files", "Put the files in place", "Shortcuts and clean-up" };
            steps = new StepRow[4];
            for (int i = 0; i < 4; i++)
            {
                var st = new StepRow();
                st.State = new Grid { Width = 26, Height = 22, VerticalAlignment = VerticalAlignment.Center };
                st.Dot = new Border { Width = 7, Height = 7, CornerRadius = new CornerRadius(3.5), Background = B("#29FFFFFF"), HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center };
                st.Check = Ic(IC_CHECK, 18, "#3DDC97", 2); st.Check.HorizontalAlignment = HorizontalAlignment.Center; st.Check.VerticalAlignment = VerticalAlignment.Center; st.Check.Visibility = Visibility.Collapsed;
                st.Spin = new StackPanel { Orientation = Orientation.Horizontal, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center, Visibility = Visibility.Collapsed };
                for (int k = 0; k < 3; k++) st.Spin.Children.Add(new Rectangle { Width = 6, Height = 6, Margin = new Thickness(1), Fill = B(k == 1 ? BLUE : "#FDB91E"), Opacity = 0.2 });
                st.State.Children.Add(st.Dot); st.State.Children.Add(st.Check); st.State.Children.Add(st.Spin);
                var row = Row(names[i], descs[i], st.State, i == 3, out st.Detail, 50);
                st.Title = (TextBlock)((StackPanel)row.Children[0]).Children[0];
                ((StackPanel)row.Children[0]).Margin = new Thickness(18, 6, 18, 6);
                steps[i] = st; srows.Children.Add(row);
            }
            work.Children.Add(Card(srows));
            pageWork.Children.Add(work);
            root.Children.Add(pageWork);

            // ---- page 3: result
            pageDone = new Grid { Margin = pageMargin, RenderTransform = new TranslateTransform(), Visibility = Visibility.Collapsed };
            var done = new StackPanel { VerticalAlignment = VerticalAlignment.Top };
            mark = new Canvas { Width = 88, Height = 72, HorizontalAlignment = HorizontalAlignment.Center, Margin = new Thickness(0, 2, 0, 0) };
            done.Children.Add(mark);
            doneTitle = T("Installed", 22, FontWeights.SemiBold, "#FFFFFF"); doneTitle.HorizontalAlignment = HorizontalAlignment.Center; doneTitle.Margin = new Thickness(0, 14, 0, 0);
            done.Children.Add(doneTitle);
            doneNote = new TextBlock { FontSize = 14, Foreground = B(TEXT2), TextWrapping = TextWrapping.Wrap, TextAlignment = TextAlignment.Center, HorizontalAlignment = HorizontalAlignment.Center, Margin = new Thickness(10, 6, 10, 0), LineHeight = 21 };
            done.Children.Add(doneNote);
            var drows = new StackPanel(); drows.Children.Add(Row("Installed in", "", null, true, out doneDir, 60));
            doneCard = Card(drows); doneCard.Margin = new Thickness(0, 18, 0, 0);
            done.Children.Add(doneCard);
            pageDone.Children.Add(done);
            openBtn = Primary("Open wallet", out openText, OpenOrClose);
            pageDone.Children.Add(openBtn);
            root.Children.Add(pageDone);

            // one clock for the bar, the counting number, the head sparks and the row spinners
            var sw = Stopwatch.StartNew();
            var t = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(33) };
            t.Tick += delegate
            {
                if (!busy) return;
                shownPct += (target - shownPct) * 0.14;
                if (target - shownPct < 0.05) shownPct = target;
                PaintProgress();
                int ph = (int)(sw.ElapsedMilliseconds / 130) % 4;
                if (step >= 0 && step < 4) for (int k = 0; k < 3; k++) ((Rectangle)steps[step].Spin.Children[k]).Opacity = k == ph ? 1 : (k == (ph + 2) % 4 ? 0.5 : 0.2);
                sparkAcc += 1;
                if (sparkAcc >= 3 && shownPct > 0.5 && shownPct < 99.5)
                {
                    sparkAcc = 0;
                    try { var pt = barTrack.TranslatePoint(new Point(CardW * shownPct / 100, 3), field); field.Spark(pt.X, pt.Y, 1, 3.2, -1); } catch { }
                }
            };
            t.Start();
        }

        void Show(Grid page)
        {
            foreach (var g in new[] { pageHome, pageWork, pageDone })
            {
                if (g != page) { g.Visibility = Visibility.Collapsed; continue; }
                g.Visibility = Visibility.Visible;
                g.BeginAnimation(OpacityProperty, new DoubleAnimation(0, 1, TimeSpan.FromMilliseconds(220)));
                ((TranslateTransform)g.RenderTransform).BeginAnimation(TranslateTransform.YProperty, new DoubleAnimation(10, 0, TimeSpan.FromMilliseconds(240)) { EasingFunction = new CubicEase { EasingMode = EasingMode.EaseOut } });
            }
        }
        void SetStep(int s)
        {
            step = s;
            for (int i = 0; i < 4; i++)
            {
                int mode = i < s ? 2 : (i == s ? 1 : 0);
                var r = steps[i];
                if (r.Mode == mode) continue;
                r.Mode = mode;
                r.Dot.Visibility = mode == 0 ? Visibility.Visible : Visibility.Collapsed;
                r.Spin.Visibility = mode == 1 ? Visibility.Visible : Visibility.Collapsed;
                r.Check.Visibility = mode == 2 ? Visibility.Visible : Visibility.Collapsed;
                r.Title.Opacity = mode == 0 ? 0.45 : 1;
                if (mode == 2)
                {
                    r.Check.RenderTransformOrigin = new Point(0.5, 0.5); var sc = new ScaleTransform(0.3, 0.3); r.Check.RenderTransform = sc;
                    var an = new DoubleAnimation(0.3, 1, TimeSpan.FromMilliseconds(380)) { EasingFunction = new BackEase { Amplitude = 0.7, EasingMode = EasingMode.EaseOut } };
                    sc.BeginAnimation(ScaleTransform.ScaleXProperty, an); sc.BeginAnimation(ScaleTransform.ScaleYProperty, an);
                    try { var pt = r.State.TranslatePoint(new Point(13, 11), field); field.Spark(pt.X, pt.Y, 7, 4, PixelField.GREEN); } catch { }
                }
            }
        }
        // Called from the worker thread.
        void Progress(double pct, string stage, string detail)
        {
            Dispatcher.BeginInvoke((Action)delegate
            {
                target = Math.Max(0, Math.Min(100, pct));
                int s = stage == "Downloading" ? 0 : stage == "Unpacking" ? 1 : (stage == "Installing" || stage == "Updating") ? 2 : stage == "Finishing" ? 3 : 4;
                if (s != step) SetStep(s);
                sub.Text = stage == "Done" ? "Done" : stage + "…";
                if (s < 4 && detail != null && detail.Trim().Length > 0) steps[s].Detail.Text = detail;
            });
        }
        void PaintProgress()
        {
            pctText.Text = ((int)Math.Round(shownPct)).ToString();
            barFill.Width = Math.Max(0, CardW * shownPct / 100);
        }
        // A tick or a cross sketched square by square, the way the wallet's background draws its shapes.
        void DrawMark(bool ok)
        {
            mark.Children.Clear();
            var cells = new List<int[]>();
            if (ok) { for (int i = 0; i < 4; i++) cells.Add(new[] { i, 4 + i }); for (int i = 0; i < 7; i++) cells.Add(new[] { 4 + i, 7 - i - 1 }); }
            else { for (int i = 0; i < 8; i++) cells.Add(new[] { 1 + i, i }); for (int i = 0; i < 8; i++) cells.Add(new[] { 8 - i, i }); }
            var col = C(ok ? "#3DDC97" : "#FF4D6D");
            int n = 0;
            foreach (var c in cells)
                for (int thick = 0; thick < 2; thick++)
                {
                    var r = new Rectangle { Width = 6, Height = 6, Fill = new SolidColorBrush(col), Opacity = 0 };
                    Canvas.SetLeft(r, c[0] * 8 + 1); Canvas.SetTop(r, (c[1] + thick) * 8 + 1);
                    mark.Children.Add(r);
                    r.BeginAnimation(OpacityProperty, new DoubleAnimation(0, thick == 0 ? 1 : 0.55, TimeSpan.FromMilliseconds(90)) { BeginTime = TimeSpan.FromMilliseconds(180 + n * 34) });
                    n += thick;
                }
            try { var pt = mark.TranslatePoint(new Point(44, 36), field); field.Spark(pt.X, pt.Y, ok ? 18 : 14, 5, ok ? PixelField.GREEN : PixelField.RED); } catch { }
            if (ok && !uninstallMode) field.Party();
        }

        void PaintHome()
        {
            bool upd = IsWallet(dir);
            dirText.Text = dir; dirText.ToolTip = dir;
            string v = latest != null ? "version " + latest : "the latest version";
            if (upd)
            {
                bool same = latest != null && foundVersion == latest;
                goText.Text = same ? "Reinstall" : "Update";
                sub.Text = same ? "Version " + foundVersion + " is installed and up to date"
                                : "Wallet found" + (foundVersion != null ? " · version " + foundVersion : "") + (latest != null ? " → " + latest : "");
            }
            else { goText.Text = "Install"; sub.Text = "Ready to install " + v; }
        }

        // ---------------------------------------------------------------- install / update
        async void Start()
        {
            if (busy) return;
            if (IsOtherBuild(dir)) { MessageBox.Show(this, "That folder holds a different build of the app, so it is left alone. Pick another folder.", Title); return; }
            busy = true; failed = false; shownPct = 0; target = 0; step = -1;
            foreach (var s in steps) s.Mode = -1;
            SetStep(zipOverride != null ? 1 : 0);
            bool wasUpdate = IsWallet(dir);
            steps[2].Title.Text = wasUpdate ? "Update" : "Install";
            sub.Text = "Starting…";
            Show(pageWork);
            string err = null;
            try { await Task.Run(delegate { Install(wasUpdate); }); }
            catch (Exception e) { err = e.InnerException != null ? e.InnerException.Message : e.Message; }
            if (err != null) { busy = false; Fail(err); return; }
            shownPct = 100; target = 100; PaintProgress(); SetStep(4);
            await Task.Delay(450);
            busy = false;
            string v = VersionAt(dir);
            sub.Text = v != null ? "Version " + v : "Wallet";
            doneTitle.Text = wasUpdate ? "Updated" : "Installed";
            doneNote.Text = wasUpdate ? "Your wallets and settings are untouched." : "Open the wallet and choose your PIN.";
            openText.Text = "Open wallet"; doneDir.Text = dir; doneCard.Visibility = Visibility.Visible;
            Show(pageDone); DrawMark(true);
            if (updateMode || auto) { await Task.Delay(updateMode ? 2600 : 1500); OpenOrClose(); }
        }
        void Fail(string msg)
        {
            failed = true;
            sub.Text = "Setup stopped";
            doneTitle.Text = "That did not work";
            doneNote.Text = msg.TrimEnd('.') + ". Nothing was changed.";
            openText.Text = "Close"; doneCard.Visibility = Visibility.Collapsed;
            Show(pageDone); DrawMark(false);
        }
        void OpenOrClose()
        {
            if (!failed && !uninstallMode && !noOpen)
            {
                try { Process.Start(new ProcessStartInfo(System.IO.Path.Combine(dir, AppExe)) { WorkingDirectory = dir, UseShellExecute = true, Arguments = hiddenStart ? "--hidden" : "" }); } catch { }
            }
            Close();
        }

        // ---------------------------------------------------------------- uninstall
        void SetupUninstall()
        {
            string self = System.IO.Path.GetDirectoryName(Assembly.GetExecutingAssembly().Location);
            if (dir == null) dir = IsWallet(self) ? self : FindInstall();
            sub.Text = dir != null ? "Remove the wallet app. Your wallets and settings stay on this PC." : "No wallet app was found";
            dirText.Text = dir ?? "Nothing to remove";
            browseBtn.Visibility = Visibility.Collapsed; rowDesk.Visibility = Visibility.Collapsed; rowMenu.Visibility = Visibility.Collapsed; rowStart.Visibility = Visibility.Collapsed;
            goText.Text = dir != null ? "Remove" : "Close";
            if (dir != null) Recolor(goBtn, "#FF4D6D");
        }
        void RunUninstall()
        {
            if (dir == null || !IsWallet(dir)) { Close(); return; }
            string self = Assembly.GetExecutingAssembly().Location;
            if (self.StartsWith(System.IO.Path.GetFullPath(dir).TrimEnd('\\') + "\\", StringComparison.OrdinalIgnoreCase))
            {   // cannot delete the folder this file runs from: carry on from a copy in Temp
                string copy = System.IO.Path.Combine(System.IO.Path.GetTempPath(), "GAOTU-Wallet-Uninstall.exe");
                File.Copy(self, copy, true);
                Process.Start(new ProcessStartInfo(copy, "--uninstall \"" + dir + "\"") { UseShellExecute = false });
                Close(); return;
            }
            try
            {
                StopApp(dir);
                Retry(delegate { Directory.Delete(dir, true); });
                foreach (var l in new[] { System.IO.Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), AppTitle + ".lnk"), System.IO.Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), AppTitle + ".lnk") })
                    try { if (File.Exists(l)) File.Delete(l); } catch { }
                try { Registry.CurrentUser.DeleteSubKeyTree(RegKey, false); } catch { }
                try { using (var k = Registry.CurrentUser.OpenSubKey(RunKey, true)) if (k != null) k.DeleteValue(AppTitle, false); } catch { }
                sub.Text = "Wallet setup";
                doneTitle.Text = "Removed";
                doneNote.Text = "The app is gone. Your wallets and settings were kept.";
                openText.Text = "Close";
                failed = true;   // nothing to open
                doneCard.Visibility = Visibility.Collapsed;
                Show(pageDone); DrawMark(true);
            }
            catch (Exception e) { Fail(e.Message); }
        }

        // ---------------------------------------------------------------- finding an install
        static bool IsWallet(string d)
        {
            try
            {
                if (d == null || !File.Exists(System.IO.Path.Combine(d, AppExe))) return false;
                string main = System.IO.Path.Combine(d, "resources", "app", "src", "main.js");
                if (!File.Exists(main)) return false;
                return File.ReadAllText(main).IndexOf("listProcesses", StringComparison.Ordinal) < 0;   // the full app with the scanner is left alone
            }
            catch { return false; }
        }
        static bool IsOtherBuild(string d)
        {
            try { return d != null && File.Exists(System.IO.Path.Combine(d, AppExe)) && !IsWallet(d); } catch { return false; }
        }
        static string VersionAt(string d)
        {
            try
            {
                var m = Regex.Match(File.ReadAllText(System.IO.Path.Combine(d, "resources", "app", "package.json")), "\"version\"\\s*:\\s*\"([0-9.]+)\"");
                return m.Success ? m.Groups[1].Value : null;
            }
            catch { return null; }
        }
        static string FindInstall()
        {
            var tries = new List<string>();
            try { using (var k = Registry.CurrentUser.OpenSubKey(RegKey)) if (k != null) tries.Add(k.GetValue("InstallLocation") as string); } catch { }
            string home = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
            tries.Add(System.IO.Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", AppTitle));
            foreach (var b in new[] { Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), System.IO.Path.Combine(home, "Downloads"), Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments), Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), home })
            {
                tries.Add(System.IO.Path.Combine(b, AppTitle));
                tries.Add(System.IO.Path.Combine(b, AppTitle, AppTitle));
                tries.Add(System.IO.Path.Combine(b, "GAOTU-Wallet-win-x64", AppTitle));
            }
            foreach (var t in tries) if (!string.IsNullOrEmpty(t) && IsWallet(t)) return t;
            return null;
        }
        void Browse()
        {
            if (busy) return;
            var dlg = new System.Windows.Forms.FolderBrowserDialog { Description = "Choose the wallet's folder, or a folder to install it in.", ShowNewFolderButton = true };
            try { if (Directory.Exists(dir)) dlg.SelectedPath = dir; } catch { }
            if (dlg.ShowDialog() != System.Windows.Forms.DialogResult.OK) return;
            string p = dlg.SelectedPath;
            if (IsOtherBuild(p)) { MessageBox.Show(this, "That folder holds a different build of the app, so it is left alone. Pick another folder.", Title); return; }
            if (!IsWallet(p))
            {
                string inner = System.IO.Path.Combine(p, AppTitle);
                if (IsWallet(inner)) p = inner;
                else { bool empty = true; try { empty = Directory.GetFileSystemEntries(p).Length == 0; } catch { } if (!empty) p = inner; }   // never unpack over someone's files
            }
            dir = p; foundVersion = IsWallet(dir) ? VersionAt(dir) : null;
            PaintHome();
        }
        async void FetchLatest()
        {
            try
            {
                string json = await Task.Run(delegate
                {
                    using (var wc = new WebClient()) { wc.Headers["User-Agent"] = "gaotu-wallet-setup"; return wc.DownloadString("https://api.github.com/repos/" + Repo + "/releases/latest"); }
                });
                var m = Regex.Match(json, "\"tag_name\"\\s*:\\s*\"v?([0-9.]+)\"");
                if (m.Success) { latest = m.Groups[1].Value; if (!busy) PaintHome(); }
            }
            catch { }
        }

        // ---------------------------------------------------------------- install / update
        void Install(bool wasUpdate)
        {
            string tmpZip = System.IO.Path.Combine(System.IO.Path.GetTempPath(), "gaotu-" + Guid.NewGuid().ToString("N").Substring(0, 8) + ".zip");
            string fresh = dir.TrimEnd('\\') + ".new", old = dir.TrimEnd('\\') + ".old";
            try
            {
                // 1. download
                string zip = zipOverride;
                if (zip == null)
                {
                    Progress(1, "Downloading", "Contacting GitHub");
                    Download("https://github.com/" + Repo + "/releases/latest/download/" + ZipName, tmpZip);
                    zip = tmpZip;
                }
                // 2. unpack beside the target
                Progress(70, "Unpacking", "Preparing files");
                if (Directory.Exists(fresh)) Directory.Delete(fresh, true);
                Directory.CreateDirectory(fresh);
                string full = System.IO.Path.GetFullPath(fresh) + "\\";
                using (var za = ZipFile.OpenRead(zip))
                {
                    int n = za.Entries.Count, i = 0;
                    foreach (var e in za.Entries)
                    {
                        i++;
                        string name = e.FullName.Replace('/', '\\');
                        int cut = name.IndexOf('\\');                         // drop the zip's top folder
                        if (cut < 0) continue;
                        name = name.Substring(cut + 1);
                        if (name.Length == 0) continue;
                        string dest = System.IO.Path.GetFullPath(System.IO.Path.Combine(fresh, name));
                        if (!dest.StartsWith(full, StringComparison.OrdinalIgnoreCase)) throw new Exception("The download contains an unsafe path.");
                        if (name.EndsWith("\\")) { Directory.CreateDirectory(dest); continue; }
                        Directory.CreateDirectory(System.IO.Path.GetDirectoryName(dest));
                        e.ExtractToFile(dest, true);
                        if (i % 40 == 0) Progress(70 + 24.0 * i / n, "Unpacking", i + " of " + n + " files");
                    }
                }
                if (!File.Exists(System.IO.Path.Combine(fresh, AppExe))) throw new Exception("The download is not the wallet.");
                // 3. close the running wallet and swap folders
                Progress(95, wasUpdate ? "Updating" : "Installing", "Putting files in place");
                StopApp(dir);
                if (Directory.Exists(old)) Directory.Delete(old, true);
                bool had = Directory.Exists(dir);
                if (had)
                {
                    if (Directory.GetFileSystemEntries(dir).Length > 0 && !IsWallet(dir)) throw new Exception("The folder is not empty.");
                    Retry(delegate { Directory.Move(dir, old); });
                }
                else Directory.CreateDirectory(System.IO.Path.GetDirectoryName(dir.TrimEnd('\\')));
                try { Retry(delegate { Directory.Move(fresh, dir); }); }
                catch { if (had && !Directory.Exists(dir)) Directory.Move(old, dir); throw; }
                for (int t = 0; t < 10 && Directory.Exists(old); t++) { try { Directory.Delete(old, true); } catch { Thread.Sleep(600); } }   // files of the app that just closed can stay locked for a moment
                // 4. shortcuts and the uninstall entry
                Progress(98, "Finishing", "Shortcuts");
                try { File.Copy(Assembly.GetExecutingAssembly().Location, System.IO.Path.Combine(dir, "Setup.exe"), true); } catch { }
                string exe = System.IO.Path.Combine(dir, AppExe);
                if (!updateMode)
                {
                    if (wantDesk) Shortcut(System.IO.Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), AppTitle + ".lnk"), exe);
                    if (wantMenu) Shortcut(System.IO.Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), AppTitle + ".lnk"), exe);
                }
                else
                {
                    foreach (var l in new[] { System.IO.Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), AppTitle + ".lnk"), System.IO.Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), AppTitle + ".lnk") })
                        if (File.Exists(l)) Shortcut(l, exe);
                }
                // Start with Windows (hidden, in the tray). A fresh install follows the switch on the first page;
                // an update turns it on unless it was switched off before (at install or in the tray menu).
                try
                {
                    bool start = wantStart;
                    if (updateMode)
                    {
                        start = true;
                        using (var k = Registry.CurrentUser.OpenSubKey(RegKey)) { object v = k != null ? k.GetValue("AutoStart") : null; if (v is int && (int)v == 0) start = false; }
                    }
                    using (var k = Registry.CurrentUser.CreateSubKey(RunKey))
                    {
                        if (start) k.SetValue(AppTitle, "\"" + exe + "\" --hidden"); else k.DeleteValue(AppTitle, false);
                    }
                    using (var k = Registry.CurrentUser.CreateSubKey(RegKey)) k.SetValue("AutoStart", start ? 1 : 0, RegistryValueKind.DWord);
                }
                catch { }
                try
                {
                    using (var k = Registry.CurrentUser.CreateSubKey(RegKey))
                    {
                        k.SetValue("DisplayName", AppTitle); k.SetValue("DisplayVersion", VersionAt(dir) ?? "");
                        k.SetValue("Publisher", "GAOTU"); k.SetValue("InstallLocation", dir); k.SetValue("DisplayIcon", exe);
                        k.SetValue("UninstallString", "\"" + System.IO.Path.Combine(dir, "Setup.exe") + "\" --uninstall");
                        k.SetValue("NoModify", 1, RegistryValueKind.DWord); k.SetValue("NoRepair", 1, RegistryValueKind.DWord);
                    }
                }
                catch { }
                Progress(100, "Done", " ");
            }
            finally
            {
                try { if (File.Exists(tmpZip)) File.Delete(tmpZip); } catch { }
                try { if (Directory.Exists(fresh)) Directory.Delete(fresh, true); } catch { }
            }
        }
        void Download(string url, string to)
        {
            var req = (HttpWebRequest)WebRequest.Create(url);
            req.UserAgent = "gaotu-wallet-setup"; req.Timeout = 30000; req.ReadWriteTimeout = 60000;
            using (var res = (HttpWebResponse)req.GetResponse())
            {
                if (res.ResponseUri.Host != "github.com" && !res.ResponseUri.Host.EndsWith(".githubusercontent.com")) throw new Exception("The download came from an unexpected place.");
                long total = res.ContentLength, got = 0; int n; var buf = new byte[1 << 16]; var sw = Stopwatch.StartNew(); long lastT = 0;
                using (var s = res.GetResponseStream())
                using (var f = File.Create(to))
                    while ((n = s.Read(buf, 0, buf.Length)) > 0)
                    {
                        f.Write(buf, 0, n); got += n;
                        if (sw.ElapsedMilliseconds - lastT > 90)
                        {
                            lastT = sw.ElapsedMilliseconds;
                            double mb = got / 1048576.0, sp = mb / Math.Max(0.2, sw.Elapsed.TotalSeconds);
                            Progress(total > 0 ? 1 + 68.0 * got / total : 20, "Downloading", total > 0 ? string.Format("{0:0} of {1:0} MB  \u00B7  {2:0.0} MB/s", mb, total / 1048576.0, sp) : string.Format("{0:0} MB", mb));
                        }
                    }
                if (total > 0 && got != total) throw new Exception("The download was cut short.");
            }
        }
        static void Retry(Action a)
        {
            for (int i = 0; ; i++) { try { a(); return; } catch { if (i >= 12) throw; Thread.Sleep(500); } }
        }
        // Closes the wallet only if it is running from this folder.
        static void StopApp(string d)
        {
            string prefix; try { prefix = System.IO.Path.GetFullPath(d).TrimEnd('\\') + "\\"; } catch { return; }
            for (int round = 0; round < 2; round++)
            {
                bool any = false;
                foreach (var p in Process.GetProcessesByName(System.IO.Path.GetFileNameWithoutExtension(AppExe)))
                {
                    try
                    {
                        if (!p.MainModule.FileName.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)) continue;
                        any = true;
                        if (round == 0) { if (!p.WaitForExit(2500)) p.Kill(); } else p.Kill();
                        p.WaitForExit(4000);
                    }
                    catch { }
                }
                if (!any) break;
            }
        }
        static void Shortcut(string lnk, string exe)
        {
            try
            {
                Type t = Type.GetTypeFromProgID("WScript.Shell"); object sh = Activator.CreateInstance(t);
                object sc = t.InvokeMember("CreateShortcut", BindingFlags.InvokeMethod, null, sh, new object[] { lnk });
                Type st = sc.GetType();
                st.InvokeMember("TargetPath", BindingFlags.SetProperty, null, sc, new object[] { exe });
                st.InvokeMember("WorkingDirectory", BindingFlags.SetProperty, null, sc, new object[] { System.IO.Path.GetDirectoryName(exe) });
                st.InvokeMember("Description", BindingFlags.SetProperty, null, sc, new object[] { AppTitle });
                st.InvokeMember("Save", BindingFlags.InvokeMethod, null, sc, null);
            }
            catch { }
        }


        // ---------------------------------------------------------------- test: save a picture of each page and exit
        async void Shots()
        {
            await Task.Delay(2600); Snap("1-home");
            busy = true; SetStep(0); Show(pageWork); Progress(42, "Downloading", "55 of 131 MB  ·  9.4 MB/s"); await Task.Delay(1500);
            Progress(83, "Unpacking", "3,920 of 7,013 files"); await Task.Delay(1500); Snap("2-work");
            busy = false; sub.Text = "Version 0.5.0"; doneDir.Text = dir; doneTitle.Text = "Installed"; doneNote.Text = "Open the wallet and choose your PIN.";
            Show(pageDone); DrawMark(true); await Task.Delay(650); Snap("3-done-a"); await Task.Delay(700); Snap("3-done-b"); await Task.Delay(1500); Snap("3-done-c");
            Close();
        }
        void Snap(string name)
        {
            var rt = new RenderTargetBitmap((int)ActualWidth, (int)ActualHeight, 96, 96, PixelFormats.Pbgra32);
            rt.Render(this);
            var enc = new PngBitmapEncoder(); enc.Frames.Add(BitmapFrame.Create(rt));
            using (var f = File.Create(shot + name + ".png")) enc.Save(f);
        }
    }
}
