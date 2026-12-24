using System.Diagnostics;
using System.IO.Pipes;
using System.Net.Http;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Threading;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace StudioLiteDesktop;

internal sealed class DesktopServerConfig
{
    public string Mode { get; set; } = "local"; // "local" | "remote"
    public string RemoteUrl { get; set; } = "";
}

internal static class Program
{
    private const string SingleInstanceMutexName = @"Local\StudioLite_SingleInstance_v1";
    private const string ActivatePipeName = "StudioLite_Activate_Pipe_v1";

    [STAThread]
    private static void Main(string[] args)
    {
        using var mutex = new Mutex(initiallyOwned: true, SingleInstanceMutexName, out bool createdNew);
        if (!createdNew)
        {
            SignalFirstInstance();
            return;
        }

        ApplicationConfiguration.Initialize();
        using var form = new MainForm(args);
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

    private const string LocalServerUrl = "http://127.0.0.1:3001";
    private const int ExpectedApiVersion = 6;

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
    private DesktopServerConfig _serverConfig;

    private static string ConfigFilePath => Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        "StudioLite",
        "desktop-server.json"
    );

    public MainForm(string[] args)
    {
        _serverConfig = LoadServerConfig();
        ApplyCliOverrides(args);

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
        trayMenu.Items.Add("Switch Server (Local / Remote VPS)...", null, async (_, _) =>
        {
            RestoreFromTray();
            await OpenServerSwitcherAsync();
        });
        trayMenu.Items.Add("Reload Workspace", null, (_, _) => _studioView?.Reload());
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

    private void ApplyCliOverrides(string[] args)
    {
        foreach (var arg in args)
        {
            if (string.Equals(arg, "--local", StringComparison.OrdinalIgnoreCase))
            {
                _serverConfig.Mode = "local";
            }
            else if (arg.StartsWith("--server=", StringComparison.OrdinalIgnoreCase))
            {
                var normalized = NormalizeServerUrl(arg.Substring("--server=".Length));
                if (!string.IsNullOrEmpty(normalized))
                {
                    _serverConfig.Mode = "remote";
                    _serverConfig.RemoteUrl = normalized;
                }
            }
        }
    }

    private static DesktopServerConfig LoadServerConfig()
    {
        try
        {
            if (File.Exists(ConfigFilePath))
            {
                var json = File.ReadAllText(ConfigFilePath);
                var parsed = JsonSerializer.Deserialize<DesktopServerConfig>(json, new JsonSerializerOptions
                {
                    PropertyNameCaseInsensitive = true,
                });
                if (parsed != null)
                {
                    parsed.Mode = string.Equals(parsed.Mode, "remote", StringComparison.OrdinalIgnoreCase)
                        ? "remote"
                        : "local";
                    parsed.RemoteUrl = NormalizeServerUrl(parsed.RemoteUrl);
                    return parsed;
                }
            }
        }
        catch { }
        return new DesktopServerConfig();
    }

    private static void SaveServerConfig(DesktopServerConfig cfg)
    {
        try
        {
            var dir = Path.GetDirectoryName(ConfigFilePath);
            if (!string.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);
            var json = JsonSerializer.Serialize(cfg, new JsonSerializerOptions { WriteIndented = true });
            File.WriteAllText(ConfigFilePath, json);
        }
        catch { }
    }

    internal static string NormalizeServerUrl(string? raw)
    {
        var s = (raw ?? "").Trim();
        if (string.IsNullOrEmpty(s)) return "";
        if (!s.StartsWith("http://", StringComparison.OrdinalIgnoreCase) &&
            !s.StartsWith("https://", StringComparison.OrdinalIgnoreCase))
        {
            s = "https://" + s;
        }
        if (Uri.TryCreate(s, UriKind.Absolute, out var uri) &&
            (uri.Scheme == Uri.UriSchemeHttp || uri.Scheme == Uri.UriSchemeHttps))
        {
            return uri.GetLeftPart(UriPartial.Authority).TrimEnd('/');
        }
        return "";
    }

    private bool IsRemoteMode =>
        string.Equals(_serverConfig.Mode, "remote", StringComparison.OrdinalIgnoreCase) &&
        !string.IsNullOrEmpty(_serverConfig.RemoteUrl);

    private string ActiveServerUrl => IsRemoteMode ? _serverConfig.RemoteUrl : LocalServerUrl;

    private void UpdateWindowTitle()
    {
        if (IsRemoteMode && Uri.TryCreate(_serverConfig.RemoteUrl, UriKind.Absolute, out var uri))
        {
            Text = $"GDD Room — Connected to {uri.Host}";
            _trayIcon.Text = $"GDD Room ({uri.Host})";
        }
        else
        {
            Text = "GDD Room — Local Studio";
            _trayIcon.Text = "GDD Room — Local Studio";
        }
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

    private async Task EnsureLocalServerAsync()
    {
        using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(1) };
        try
        {
            var resp = await http.GetAsync($"{LocalServerUrl}/api/health");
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
                try { await http.PostAsync($"{LocalServerUrl}/api/shutdown", null); } catch { }
                await Task.Delay(350);
            }
        }
        catch { }

        // If a stale node server without /api/shutdown is still holding 3001, free the port
        try
        {
            var check = await http.GetAsync($"{LocalServerUrl}/api/health");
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
                var resp = await http.GetAsync($"{LocalServerUrl}/api/health");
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
                _serverProcess = null;
            }
        }
        catch { }
    }

    private async Task ConnectToActiveServerAsync()
    {
        UpdateWindowTitle();
        if (IsRemoteMode)
        {
            StopLocalServer();
            var check = await TestServerHealthAsync(_serverConfig.RemoteUrl);
            if (!check.Ok)
            {
                var choice = MessageBox.Show(
                    this,
                    $"Could not reach remote GDD Room server:\n{_serverConfig.RemoteUrl}\n\n{check.Message}\n\nClick Yes to change server settings, or No to retry.",
                    "Remote VPS Unreachable",
                    MessageBoxButtons.YesNo,
                    MessageBoxIcon.Warning
                );
                if (choice == DialogResult.Yes)
                {
                    await OpenServerSwitcherAsync();
                    return;
                }
            }
            _studioView.Source = new Uri(_serverConfig.RemoteUrl);
        }
        else
        {
            await EnsureLocalServerAsync();
            _studioView.Source = new Uri(LocalServerUrl);
        }
    }

    internal static async Task<(bool Ok, string Message)> TestServerHealthAsync(string rawUrl)
    {
        var normalized = NormalizeServerUrl(rawUrl);
        if (string.IsNullOrEmpty(normalized))
            return (false, "Enter a valid http:// or https:// URL (e.g. https://studio.yourdomain.com).");

        try
        {
            using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(6) };
            var resp = await http.GetAsync($"{normalized}/api/health");
            if (!resp.IsSuccessStatusCode)
                return (false, $"Server responded with HTTP {(int)resp.StatusCode}.");

            var body = await resp.Content.ReadAsStringAsync();
            using var doc = JsonDocument.Parse(body);
            var ok = doc.RootElement.TryGetProperty("ok", out var okProp) && okProp.GetBoolean();
            if (!ok) return (false, "Target URL is not a valid GDD Room server.");

            var version = doc.RootElement.TryGetProperty("version", out var vProp) ? vProp.GetString() : "unknown";
            var vpsMode = doc.RootElement.TryGetProperty("vpsMode", out var mProp) && mProp.GetBoolean();
            return (true, $"Connected to GDD Room v{version}{(vpsMode ? " (Team VPS Mode)" : " (Local Mode)")}");
        }
        catch (Exception ex)
        {
            return (false, ex.Message);
        }
    }

    private async Task OpenServerSwitcherAsync()
    {
        using var dlg = new ServerSettingsDialog(_serverConfig);
        if (dlg.ShowDialog(this) == DialogResult.OK)
        {
            _serverConfig = dlg.ResultConfig;
            SaveServerConfig(_serverConfig);
            await ConnectToActiveServerAsync();
        }
    }

    private async Task InitializeAsync()
    {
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
                else if (action == "openServerSwitcher")
                {
                    BeginInvoke(async () => await OpenServerSwitcherAsync());
                }
            }
            catch { }
        };

        await ConnectToActiveServerAsync();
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

internal sealed class ServerSettingsDialog : Form
{
    private readonly RadioButton _rbLocal;
    private readonly RadioButton _rbRemote;
    private readonly TextBox _txtUrl;
    private readonly Label _lblStatus;
    private readonly Button _btnTest;
    private readonly Button _btnSave;

    public DesktopServerConfig ResultConfig { get; private set; }

    public ServerSettingsDialog(DesktopServerConfig current)
    {
        ResultConfig = new DesktopServerConfig
        {
            Mode = current.Mode,
            RemoteUrl = current.RemoteUrl,
        };

        Text = "GDD Room — Server Connection";
        Width = 490;
        Height = 290;
        FormBorderStyle = FormBorderStyle.FixedDialog;
        MaximizeBox = false;
        MinimizeBox = false;
        StartPosition = FormStartPosition.CenterParent;
        BackColor = Color.FromArgb(22, 22, 20);
        ForeColor = Color.FromArgb(242, 241, 236);
        Font = new Font("Segoe UI", 9.5f);

        var lblTitle = new Label
        {
            Text = "Choose how GDD Room Desktop connects:",
            Left = 20,
            Top = 18,
            Width = 430,
            Font = new Font("Segoe UI", 10f, FontStyle.Bold),
        };

        _rbLocal = new RadioButton
        {
            Text = "Local Studio (127.0.0.1:3001 — runs locally on this PC)",
            Left = 24,
            Top = 52,
            Width = 420,
            Checked = !string.Equals(current.Mode, "remote", StringComparison.OrdinalIgnoreCase),
        };

        _rbRemote = new RadioButton
        {
            Text = "Remote Team VPS (connect to your team's GDD Room server)",
            Left = 24,
            Top = 82,
            Width = 420,
            Checked = string.Equals(current.Mode, "remote", StringComparison.OrdinalIgnoreCase),
        };

        _txtUrl = new TextBox
        {
            Left = 44,
            Top = 112,
            Width = 396,
            Text = string.IsNullOrWhiteSpace(current.RemoteUrl) ? "https://studio.yourdomain.com" : current.RemoteUrl,
            BackColor = Color.FromArgb(34, 34, 31),
            ForeColor = Color.FromArgb(242, 241, 236),
            BorderStyle = BorderStyle.FixedSingle,
            Enabled = _rbRemote.Checked,
        };

        _lblStatus = new Label
        {
            Left = 24,
            Top = 148,
            Width = 420,
            Height = 40,
            ForeColor = Color.FromArgb(170, 170, 162),
            Text = "Tip: You can also switch servers anytime from the System Tray icon.",
        };

        _btnTest = new Button
        {
            Text = "Test Connection",
            Left = 24,
            Top = 202,
            Width = 132,
            Height = 32,
            FlatStyle = FlatStyle.Flat,
            BackColor = Color.FromArgb(40, 40, 36),
            ForeColor = Color.FromArgb(242, 241, 236),
            Enabled = _rbRemote.Checked,
            Cursor = Cursors.Hand,
        };
        _btnTest.FlatAppearance.BorderColor = Color.FromArgb(72, 72, 66);

        _btnSave = new Button
        {
            Text = "Save & Connect",
            Left = 310,
            Top = 202,
            Width = 130,
            Height = 32,
            FlatStyle = FlatStyle.Flat,
            BackColor = Color.FromArgb(232, 111, 58),
            ForeColor = Color.White,
            Cursor = Cursors.Hand,
        };
        _btnSave.FlatAppearance.BorderSize = 0;

        var btnCancel = new Button
        {
            Text = "Cancel",
            Left = 218,
            Top = 202,
            Width = 84,
            Height = 32,
            FlatStyle = FlatStyle.Flat,
            BackColor = Color.FromArgb(34, 34, 31),
            ForeColor = Color.FromArgb(210, 210, 202),
            DialogResult = DialogResult.Cancel,
            Cursor = Cursors.Hand,
        };
        btnCancel.FlatAppearance.BorderColor = Color.FromArgb(62, 62, 56);

        _rbLocal.CheckedChanged += (_, _) =>
        {
            _txtUrl.Enabled = _rbRemote.Checked;
            _btnTest.Enabled = _rbRemote.Checked;
        };
        _rbRemote.CheckedChanged += (_, _) =>
        {
            _txtUrl.Enabled = _rbRemote.Checked;
            _btnTest.Enabled = _rbRemote.Checked;
        };

        _btnTest.Click += async (_, _) =>
        {
            _btnTest.Enabled = false;
            _lblStatus.ForeColor = Color.FromArgb(245, 158, 11);
            _lblStatus.Text = "Testing connection...";
            var res = await MainForm.TestServerHealthAsync(_txtUrl.Text);
            _lblStatus.ForeColor = res.Ok ? Color.FromArgb(16, 185, 129) : Color.FromArgb(239, 68, 68);
            _lblStatus.Text = res.Message;
            _btnTest.Enabled = _rbRemote.Checked;
        };

        _btnSave.Click += (_, _) =>
        {
            if (_rbRemote.Checked)
            {
                var norm = MainForm.NormalizeServerUrl(_txtUrl.Text);
                if (string.IsNullOrEmpty(norm))
                {
                    _lblStatus.ForeColor = Color.FromArgb(239, 68, 68);
                    _lblStatus.Text = "Please enter a valid http:// or https:// server URL.";
                    return;
                }
                ResultConfig = new DesktopServerConfig { Mode = "remote", RemoteUrl = norm };
            }
            else
            {
                ResultConfig = new DesktopServerConfig
                {
                    Mode = "local",
                    RemoteUrl = MainForm.NormalizeServerUrl(_txtUrl.Text),
                };
            }
            DialogResult = DialogResult.OK;
            Close();
        };

        Controls.AddRange(new Control[]
        {
            lblTitle, _rbLocal, _rbRemote, _txtUrl, _lblStatus, _btnTest, btnCancel, _btnSave
        });
        AcceptButton = _btnSave;
        CancelButton = btnCancel;
    }
}
