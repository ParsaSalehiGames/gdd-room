using System.Diagnostics;
using System.IO.Pipes;
using System.Net.Http;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Threading;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace StudioLiteDesktop;

internal static class Program
{
    private const string SingleInstanceMutexName = @"Local\StudioLite_SingleInstance_v1";
    private const string ActivatePipeName = "StudioLite_Activate_Pipe_v1";

    [STAThread]
    private static void Main()
    {
        using var mutex = new Mutex(initiallyOwned: true, SingleInstanceMutexName, out bool createdNew);
        if (!createdNew)
        {
            SignalFirstInstance();
            return;
        }

        ApplicationConfiguration.Initialize();
        using var form = new MainForm();
        using var pipeCts = new CancellationTokenSource();
        _ = Task.Run(() => RunActivationPipeServerAsync(form, pipeCts.Token));
        try
        {
            Application.Run(form);
        }
        finally
        {
            pipeCts.Cancel();
            try { mutex.ReleaseMutex(); } catch { }
        }
    }

    private static void SignalFirstInstance()
    {
        try
        {
            using var client = new NamedPipeClientStream(".", ActivatePipeName, PipeDirection.Out);
            client.Connect(1500);
            using var writer = new StreamWriter(client) { AutoFlush = true };
            writer.WriteLine("ACTIVATE");
        }
        catch
        {
            // Ignore if the primary instance is currently starting up or shutting down
        }
    }

    private static async Task RunActivationPipeServerAsync(MainForm form, CancellationToken ct)
    {
        while (!ct.IsCancellationRequested)
        {
            try
            {
                await using var server = new NamedPipeServerStream(
                    ActivatePipeName,
                    PipeDirection.In,
                    NamedPipeServerStream.MaxAllowedServerInstances,
                    PipeTransmissionMode.Byte,
                    PipeOptions.Asynchronous);

                await server.WaitForConnectionAsync(ct);

                using var reader = new StreamReader(server);
                var message = await reader.ReadLineAsync(ct);
                if (string.Equals(message?.Trim(), "ACTIVATE", StringComparison.OrdinalIgnoreCase) &&
                    !form.IsDisposed &&
                    form.IsHandleCreated)
                {
                    form.BeginInvoke(form.RestoreFromTray);
                }
            }
            catch (OperationCanceledException)
            {
                break;
            }
            catch
            {
                try { await Task.Delay(200, ct); } catch (OperationCanceledException) { break; }
            }
        }
    }
}

public sealed class MainForm : Form
{
    [DllImport("dwmapi.dll")]
    private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int attrValue, int attrSize);

    private const int DWMWA_USE_IMMERSIVE_DARK_MODE = 20;
    private const int DWMWA_CAPTION_COLOR = 35;

    private const string ServerUrl = "http://127.0.0.1:3001";
    private readonly SplitContainer _split;
    private readonly WebView2 _studioView;
    private readonly WebView2 _webAiView;
    private readonly Panel _rightHeader;
    private readonly NotifyIcon _trayIcon;
    private Process? _serverProcess;
    private CoreWebView2Environment? _env;
    private bool _webAiInitialized;
    private bool _allowExit;
    private string _currentWebUrl = "https://gemini.google.com/app";

    public MainForm()
    {
        Text = "GDD Room — Game Design Studio";
        Width = 1440;
        Height = 900;
        StartPosition = FormStartPosition.CenterScreen;
        BackColor = Color.FromArgb(16, 16, 15);
        try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }

        _split = new SplitContainer
        {
            Dock = DockStyle.Fill,
            Orientation = Orientation.Vertical,
            SplitterWidth = 5,
            BackColor = Color.FromArgb(34, 34, 31),
            Panel2Collapsed = true,
        };

        _studioView = new WebView2 { Dock = DockStyle.Fill };
        _split.Panel1.Controls.Add(_studioView);

        _rightHeader = new Panel
        {
            Dock = DockStyle.Top,
            Height = 38,
            BackColor = Color.FromArgb(24, 24, 22),
            Padding = new Padding(8, 5, 8, 5),
        };

        var btnGemini = MakeHeaderBtn("Gemini", () => OpenWebPanel("https://gemini.google.com/app"));
        var btnChatGpt = MakeHeaderBtn("ChatGPT", () => OpenWebPanel("https://chatgpt.com"));
        var btnAiStudio = MakeHeaderBtn("AI Studio", () => OpenWebPanel("https://aistudio.google.com"));
        var btnReload = MakeHeaderBtn("↻", () => _webAiView?.Reload());
        var btnClose = MakeHeaderBtn("✕ Close", () => _split.Panel2Collapsed = true);
        btnClose.Dock = DockStyle.Right;

        var leftFlow = new FlowLayoutPanel
        {
            Dock = DockStyle.Left,
            AutoSize = true,
            WrapContents = false,
            BackColor = Color.Transparent,
        };
        leftFlow.Controls.Add(btnGemini);
        leftFlow.Controls.Add(btnChatGpt);
        leftFlow.Controls.Add(btnAiStudio);
        leftFlow.Controls.Add(btnReload);

        _rightHeader.Controls.Add(btnClose);
        _rightHeader.Controls.Add(leftFlow);

        _webAiView = new WebView2 { Dock = DockStyle.Fill };
        _split.Panel2.Controls.Add(_webAiView);
        _split.Panel2.Controls.Add(_rightHeader);

        Controls.Add(_split);

        var trayMenu = new ContextMenuStrip();
        trayMenu.Items.Add("Open GDD Room", null, (_, _) => RestoreFromTray());
        trayMenu.Items.Add(new ToolStripSeparator());
        trayMenu.Items.Add("Exit GDD Room", null, (_, _) => ExitCompletely());

        _trayIcon = new NotifyIcon
        {
            Text = "GDD Room — Game Design Studio",
            Icon = Icon ?? SystemIcons.Application,
            ContextMenuStrip = trayMenu,
            Visible = true,
        };
        _trayIcon.DoubleClick += (_, _) => RestoreFromTray();
        _trayIcon.MouseClick += (_, e) =>
        {
            if (e.Button == MouseButtons.Left) RestoreFromTray();
        };

        Load += async (_, _) =>
        {
            ApplyTitleBarTheme(true, "#151513");
            await InitializeAsync();
        };
        FormClosing += (_, e) =>
        {
            if (!_allowExit && e.CloseReason == CloseReason.UserClosing)
            {
                e.Cancel = true;
                Hide();
            }
        };
        FormClosed += (_, _) =>
        {
            _trayIcon.Visible = false;
            _trayIcon.Dispose();
            StopLocalServer();
        };
    }

    private void ApplyTitleBarTheme(bool dark, string? bgHex)
    {
        try
        {
            int useDark = dark ? 1 : 0;
            DwmSetWindowAttribute(Handle, DWMWA_USE_IMMERSIVE_DARK_MODE, ref useDark, sizeof(int));
            if (!string.IsNullOrWhiteSpace(bgHex))
            {
                var c = ColorTranslator.FromHtml(bgHex);
                int colorRef = c.R | (c.G << 8) | (c.B << 16); // COLORREF = 0x00BBGGRR
                DwmSetWindowAttribute(Handle, DWMWA_CAPTION_COLOR, ref colorRef, sizeof(int));
            }
        }
        catch { }
    }

    internal void RestoreFromTray()
    {
        Show();
        if (WindowState == FormWindowState.Minimized)
            WindowState = FormWindowState.Normal;
        Activate();
        BringToFront();
    }

    private void ExitCompletely()
    {
        _allowExit = true;
        _trayIcon.Visible = false;
        _trayIcon.Dispose();
        StopLocalServer();
        Application.Exit();
    }

    private static Button MakeHeaderBtn(string text, Action onClick)
    {
        var btn = new Button
        {
            Text = text,
            AutoSize = true,
            FlatStyle = FlatStyle.Flat,
            BackColor = Color.FromArgb(36, 36, 33),
            ForeColor = Color.FromArgb(242, 241, 236),
            Font = new Font("Segoe UI", 8.5f, FontStyle.Regular),
            Margin = new Padding(0, 0, 6, 0),
            Padding = new Padding(6, 2, 6, 2),
            Cursor = Cursors.Hand,
        };
        btn.FlatAppearance.BorderColor = Color.FromArgb(58, 58, 53);
        btn.Click += (_, _) => onClick();
        return btn;
    }

    private string FindAppRoot()
    {
        var dir = AppContext.BaseDirectory;
        for (int i = 0; i < 6; i++)
        {
            if (File.Exists(Path.Combine(dir, "server", "index.mjs")))
                return dir;
            var parent = Directory.GetParent(dir);
            if (parent == null) break;
            dir = parent.FullName;
        }
        return AppContext.BaseDirectory;
    }

    private const int ExpectedApiVersion = 6;

    private async Task EnsureLocalServerAsync()
    {
        using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(1) };
        try
        {
            var resp = await http.GetAsync($"{ServerUrl}/api/health");
            if (resp.IsSuccessStatusCode)
            {
                var body = await resp.Content.ReadAsStringAsync();
                using var doc = JsonDocument.Parse(body);
                if (doc.RootElement.TryGetProperty("apiVersion", out var ver) &&
                    ver.GetInt32() >= ExpectedApiVersion)
                {
                    return; // Fresh compatible server is already running
                }
                // Stale server from an older build is holding port 3001 — shut it down
                try { await http.PostAsync($"{ServerUrl}/api/shutdown", null); } catch { }
                await Task.Delay(350);
            }
        }
        catch { }

        // If a stale node server without /api/shutdown is still holding 3001, free the port
        try
        {
            var check = await http.GetAsync($"{ServerUrl}/api/health");
            if (check.IsSuccessStatusCode)
            {
                var kill = Process.Start(new ProcessStartInfo
                {
                    FileName = "powershell.exe",
                    Arguments = "-NoProfile -WindowStyle Hidden -Command \"Get-NetTCPConnection -LocalPort 3001 -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }\"",
                    UseShellExecute = false,
                    CreateNoWindow = true,
                });
                kill?.WaitForExit(3000);
                await Task.Delay(300);
            }
        }
        catch { }

        var root = FindAppRoot();
        var serverScript = Path.Combine(root, "server", "index.mjs");
        if (File.Exists(serverScript))
        {
            _serverProcess = Process.Start(new ProcessStartInfo
            {
                FileName = "node",
                Arguments = $"\"{serverScript}\"",
                WorkingDirectory = root,
                UseShellExecute = false,
                CreateNoWindow = true,
            });
        }

        for (int i = 0; i < 30; i++)
        {
            await Task.Delay(200);
            try
            {
                var resp = await http.GetAsync($"{ServerUrl}/api/health");
                if (resp.IsSuccessStatusCode) return;
            }
            catch { }
        }
    }

    private void StopLocalServer()
    {
        try
        {
            if (_serverProcess != null && !_serverProcess.HasExited)
            {
                _serverProcess.Kill(entireProcessTree: true);
                _serverProcess.Dispose();
            }
        }
        catch { }
    }

    private async Task InitializeAsync()
    {
        await EnsureLocalServerAsync();

        var userDataDir = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "StudioLite",
            "WebView2Data"
        );
        Directory.CreateDirectory(userDataDir);
        _env = await CoreWebView2Environment.CreateAsync(null, userDataDir);

        await _studioView.EnsureCoreWebView2Async(_env);
        _studioView.CoreWebView2.WebMessageReceived += (_, args) =>
        {
            try
            {
                using var doc = JsonDocument.Parse(args.WebMessageAsJson);
                var action = doc.RootElement.GetProperty("action").GetString();
                var url = doc.RootElement.TryGetProperty("url", out var u) ? u.GetString() : null;
                if (action == "openWebPanel")
                {
                    BeginInvoke(() => OpenWebPanel(url ?? _currentWebUrl));
                }
                else if (action == "setWindowTheme")
                {
                    var dark = doc.RootElement.TryGetProperty("dark", out var d) && d.GetBoolean();
                    var bgHex = doc.RootElement.TryGetProperty("bgHex", out var bg) ? bg.GetString() : null;
                    BeginInvoke(() => ApplyTitleBarTheme(dark, bgHex));
                }
                else if (action == "toggleWebPanel")
                {
                    BeginInvoke(() =>
                    {
                        if (_split.Panel2Collapsed)
                            OpenWebPanel(url ?? _currentWebUrl);
                        else
                            _split.Panel2Collapsed = true;
                    });
                }
            }
            catch { }
        };

        _studioView.Source = new Uri(ServerUrl);
    }

    private async void OpenWebPanel(string url)
    {
        _currentWebUrl = url;
        if (_split.Panel2Collapsed)
        {
            _split.Panel2Collapsed = false;
            _split.SplitterDistance = (int)(Width * 0.54);
        }

        if (!_webAiInitialized && _env != null)
        {
            await _webAiView.EnsureCoreWebView2Async(_env);
            _webAiInitialized = true;
        }

        _webAiView.Source = new Uri(url);
    }
}
