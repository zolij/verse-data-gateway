using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Diagnostics;
using VerseDataGateway.Core;

namespace VerseDataGateway.Windows;

internal sealed class SettingsForm : Form
{
    private readonly NumericUpDown port = new() { Minimum = 1024, Maximum = 65535, Width = 120 };
    private readonly NumericUpDown interval = new() { Minimum = 1, Maximum = 300, Width = 120 };
    private readonly TextBox endpoint = new() { Dock = DockStyle.Fill, PlaceholderText = "wss://receiver.example/telemetry" };
    private readonly TextBox apiKey = new() { Dock = DockStyle.Fill, UseSystemPasswordChar = true };
    private readonly TextBox gamePassphrase = new()
    {
        Dock = DockStyle.Fill,
        UseSystemPasswordChar = true,
        MaxLength = GameTelemetryAuthorization.MaxPassphraseLength
    };
    private readonly TreeView fields = new() { Dock = DockStyle.Fill, CheckBoxes = true, HideSelection = false };
    private readonly TreeView mfdFields = new() { Dock = DockStyle.Fill, CheckBoxes = true, HideSelection = false };
    private readonly CheckBox remoteEnabled = new() { Text = "Enable remote upload", AutoSize = true };
    private readonly CheckBox mfdEnabled = new() { Text = "Enable local MFD access", AutoSize = true };
    private readonly ComboBox mfdAddress = new() { Dock = DockStyle.Fill, DropDownStyle = ComboBoxStyle.DropDownList };
    private readonly NumericUpDown mfdPort = new() { Minimum = 1024, Maximum = 65535, Width = 120 };
    private readonly CheckBox automaticUpdates = new() { Text = "Check for updates automatically (GitHub)", AutoSize = true };
    private readonly CheckBox previewUpdates = new() { Text = "Include unsigned preview updates (not recommended)", AutoSize = true };
    private readonly CheckBox usageStatistics = new() { Text = "Send application usage statistics", AutoSize = true };
    private readonly CheckBox startWithWindows = new() { Text = "Start application when I sign in to Windows", AutoSize = true };
    private readonly CheckBox autoStartCollection = new() { Text = "Start collection when the application starts", AutoSize = true };

    public GatewayOptions Options { get; private set; }
    public string ApiKey => apiKey.Text;
    public string GamePassphrase => gamePassphrase.Text;
    public bool StartWithWindows => startWithWindows.Checked;

    public SettingsForm(GatewayOptions options, string key, string telemetryPassphrase = "",
        bool collectionRunning = false, bool installed = false, bool windowsStartupEnabled = false,
        Func<GatewayOptions, bool>? remoteUploadApproval = null)
    {
        Options = options;
        Text = "Settings - " + TrayContext.ProductName;
        Size = new Size(840, 700);
        MinimumSize = new Size(650, 540);
        StartPosition = FormStartPosition.CenterParent;
        port.Value = options.GamePort;
        interval.Value = options.IntervalSeconds;
        endpoint.Text = options.Endpoint;
        apiKey.Text = key;
        gamePassphrase.Text = telemetryPassphrase;
        remoteEnabled.Checked = options.RemoteEnabled;
        var explicitlyEnabled = false;
        remoteEnabled.CheckedChanged += (_, _) =>
        {
            if (remoteEnabled.Checked) explicitlyEnabled = true;
        };
        mfdEnabled.Checked = options.MfdEnabled;
        mfdPort.Value = options.MfdPort;
        automaticUpdates.Checked = options.AutomaticUpdateChecks;
        previewUpdates.Checked = options.IncludePreviewUpdates;
        usageStatistics.Checked = options.UsageStatisticsEnabled;
        startWithWindows.Enabled = installed;
        startWithWindows.Checked = installed && windowsStartupEnabled;
        autoStartCollection.Checked = options.AutoStartCollection;

        foreach (var adapter in NetworkInterface.GetAllNetworkInterfaces()
                     .Where(n => n.OperationalStatus == OperationalStatus.Up && n.NetworkInterfaceType != NetworkInterfaceType.Loopback))
            foreach (var unicast in adapter.GetIPProperties().UnicastAddresses
                         .Where(a => a.Address.AddressFamily == AddressFamily.InterNetwork &&
                                     !IPAddress.IsLoopback(a.Address) && !a.Address.Equals(IPAddress.Any)))
                mfdAddress.Items.Add(new AddressItem(unicast.Address.ToString(), adapter.Name));
        if (options.MfdAddress.Length > 0 &&
            !mfdAddress.Items.Cast<AddressItem>().Any(item => item.Address == options.MfdAddress))
            mfdAddress.Items.Add(new AddressItem(options.MfdAddress, "Not currently available"));
        for (var i = 0; i < mfdAddress.Items.Count; i++)
            if (((AddressItem)mfdAddress.Items[i]!).Address == options.MfdAddress) mfdAddress.SelectedIndex = i;

        var tabs = new TabControl { Dock = DockStyle.Fill };
        var local = CreatePage("Local MFD");
        AddText(local, "Local phone and tablet display", true);
        AddText(local, "Choose a trusted network interface and port, select fields on the MFD fields tab, then enable local MFD access. Apply settings and start collection from the dashboard.");
        local.Controls.Add(mfdEnabled);
        AddRow(local, "Local IPv4 interface", mfdAddress);
        AddRow(local, "MFD port", mfdPort);
        AddText(local, "WARNING: HTTP and WebSocket traffic are unencrypted. Paired displays can trigger game actions. Anyone on the network may observe or modify the page, pairing codes, credentials, telemetry and commands. Use only on a trusted network.");
        AddText(local, "Windows Firewall may require a rule you create yourself. Do not forward this port on your router.");
        tabs.TabPages.Add(Page("Local MFD", local));

        tabs.TabPages.Add(FieldPage("MFD fields", mfdFields, options.MfdFields,
            "Only checked fields are shared with approved local devices. This selection is independent of remote upload."));

        var connection = CreatePage("Game");
        AddText(connection, "Game connection", true);
        AddText(connection, "The game service is accessed on this PC. Enter its passphrase when authentication is enabled. The passphrase is protected for this Windows account. Paired MFD displays can trigger actions supported and enabled by the game.");
        AddRow(connection, "Game port", port);
        AddPasswordRow(connection, "Telemetry passphrase", gamePassphrase);
        tabs.TabPages.Add(Page("Game", connection));

        var remote = CreatePage("Remote upload");
        AddText(remote, "Optional remote upload", true);
        remote.Controls.Add(remoteEnabled);
        AddText(remote, RemoteUploadConsent.TrustNotice);
        AddText(remote, RemoteUploadConsent.DataNotice);
        AddText(remote, "Choose individual fields on the Remote fields tab. Selecting a group selects all its fields; " +
            "Select all and Clear all affect only remote sharing. The allowlist starts empty and new protocol fields are not " +
            "automatically selected. This selection is independent of local MFD fields.");
        AddText(remote, RemoteUploadConsent.MetadataNotice);
        AddText(remote, RemoteUploadConsent.DirectionNotice);
        AddText(remote, "Apply settings asks for explicit approval when enabling remote upload, changing its receiver or adding remote fields.");
        AddRow(remote, "Receiver WSS URL", endpoint);
        AddPasswordRow(remote, "API key", apiKey);
        AddRow(remote, "Interval (seconds)", interval);
        var exampleServer = new LinkLabel
        {
            Name = "exampleServer",
            Text = "Example server: github.com/zolij/verse-data-server",
            AutoSize = true, Margin = new Padding(3, 5, 3, 10)
        };
        exampleServer.LinkClicked += (_, _) =>
        {
            try
            {
                Process.Start(new ProcessStartInfo("https://github.com/zolij/verse-data-server")
                {
                    UseShellExecute = true
                });
            }
            catch (Exception ex) when (ex is System.ComponentModel.Win32Exception or InvalidOperationException)
            {
                MessageBox.Show(this, "Could not open the example server link.\n\n" + ex.Message,
                    Text, MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
        };
        remote.Controls.Add(exampleServer);
        tabs.TabPages.Add(Page("Remote upload", remote));
        tabs.TabPages.Add(FieldPage("Remote fields", fields, options.Fields,
            "Only checked game-data fields are sent to the remote receiver. Technical batch metadata is always included. " +
            "Review the Remote upload tab for transmitted data and trust warnings. This selection is independent of the MFD."));

        var startup = CreatePage("Startup");
        AddText(startup, "Startup options", true);
        startup.Controls.Add(startWithWindows);
        if (!installed) AddText(startup, "Install the application using Setup to enable Windows sign-in startup.");
        startup.Controls.Add(autoStartCollection);
        AddText(startup, "Automatic collection uses your saved destinations and field selections, including after an update. " +
            "Remote upload can start without another confirmation when enabled.");
        tabs.TabPages.Add(Page("Startup", startup));

        var updates = CreatePage("Updates");
        AddText(updates, "Application updates", true);
        updates.Controls.Add(automaticUpdates);
        updates.Controls.Add(previewUpdates);
        AddText(updates, "Updates are never installed without your approval.");
        tabs.TabPages.Add(Page("Updates", updates));

        var privacy = CreatePage("Privacy");
        AddText(privacy, "Usage statistics", true);
        privacy.Controls.Add(usageStatistics);
        AddText(privacy, "When enabled, the application sends a random installation ID, application version and whether collection is running to the project usage service hosted by Cloudflare. No game telemetry, receiver URL, API key or game telemetry passphrase is sent.");
        AddText(privacy, "Cloudflare can see network metadata including your IP address. Usage records become eligible for hourly cleanup after 30 days. Disabling deletes the local ID and stops further reports; previously sent records remain until cleanup.");
        tabs.TabPages.Add(Page("Privacy", privacy));

        var footer = new FlowLayoutPanel { Dock = DockStyle.Bottom, Height = 52, Padding = new Padding(8), FlowDirection = FlowDirection.RightToLeft };
        var save = new Button { Name = "applySettings", Text = "Apply settings", AutoSize = true };
        var cancel = new Button { Text = "Cancel", DialogResult = DialogResult.Cancel, AutoSize = true };
        save.Click += (_, _) =>
        {
            try
            {
                var next = options with
                {
                    GamePort = (int)port.Value, IntervalSeconds = (int)interval.Value,
                    Endpoint = endpoint.Text.Trim(), AutomaticUpdateChecks = automaticUpdates.Checked,
                    IncludePreviewUpdates = previewUpdates.Checked, Fields = Selected(fields),
                    AutoStartCollection = autoStartCollection.Checked,
                    UsageStatisticsEnabled = usageStatistics.Checked, UsageNoticeShown = options.UsageNoticeShown,
                    RemoteEnabled = remoteEnabled.Checked, MfdEnabled = mfdEnabled.Checked,
                    MfdAddress = (mfdAddress.SelectedItem as AddressItem)?.Address ?? "",
                    MfdPort = (int)mfdPort.Value, MfdFields = Selected(mfdFields)
                };
                next.Validate(requireDestination: false);
                if (ApiKey.Any(char.IsControl)) throw new ArgumentException("API key cannot contain control characters.");
                GameTelemetryAuthorization.Validate(GamePassphrase);
                if (RemoteUploadConsent.RequiresApproval(options, next, explicitlyEnabled))
                {
                    var approved = false;
                    if (remoteUploadApproval is not null) approved = remoteUploadApproval(next);
                    else
                    {
                        using var consent = new RemoteUploadConsentForm(next);
                        approved = consent.ShowDialog(this) == DialogResult.OK;
                    }
                    if (!approved) return;
                }
                if (collectionRunning && MessageBox.Show(this,
                        "Applying settings stops collection, clears the remote queue, and disconnects local devices. Continue?",
                        Text, MessageBoxButtons.YesNo, MessageBoxIcon.Warning) != DialogResult.Yes)
                    return;
                Options = next;
                DialogResult = DialogResult.OK;
            }
            catch (ArgumentException ex) { MessageBox.Show(this, ex.Message, Text, MessageBoxButtons.OK, MessageBoxIcon.Warning); }
        };
        footer.Controls.Add(save);
        footer.Controls.Add(cancel);
        Controls.Add(tabs);
        Controls.Add(footer);
        AcceptButton = save;
        CancelButton = cancel;
    }

    private static FlowLayoutPanel CreatePage(string name)
    {
        var page = new FlowLayoutPanel
        {
            Name = name, Dock = DockStyle.Fill, AutoScroll = true, FlowDirection = FlowDirection.TopDown,
            WrapContents = false, Padding = new Padding(20)
        };
        page.SizeChanged += (_, _) =>
        {
            var width = Math.Max(200, page.ClientSize.Width - page.Padding.Horizontal - SystemInformation.VerticalScrollBarWidth - 8);
            foreach (Control child in page.Controls)
            {
                if (child is TableLayoutPanel row)
                {
                    row.MinimumSize = new Size(width, 0);
                    row.MaximumSize = new Size(width, 0);
                    row.Width = width;
                }
                else if (child is Label label) label.MaximumSize = new Size(width, 0);
            }
        };
        return page;
    }

    private static TabPage Page(string title, Control content)
    {
        var page = new TabPage(title);
        page.Controls.Add(content);
        return page;
    }

    private static void AddText(FlowLayoutPanel page, string text, bool heading = false)
    {
        var label = new Label
        {
            Text = text, AutoSize = true, MaximumSize = new Size(700, 0),
            Margin = new Padding(3, heading ? 12 : 5, 3, 10)
        };
        if (heading) label.Font = new Font(label.Font, FontStyle.Bold);
        page.Controls.Add(label);
    }

    private static void AddRow(FlowLayoutPanel page, string title, Control control, Control? trailing = null)
    {
        var row = new TableLayoutPanel
        {
            Width = 680, MinimumSize = new Size(680, 0), MaximumSize = new Size(680, 0),
            AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink,
            ColumnCount = trailing is null ? 2 : 3, RowCount = 1, Margin = new Padding(0, 3, 0, 3)
        };
        row.ColumnStyles.Add(new(SizeType.AutoSize));
        row.ColumnStyles.Add(new(SizeType.Percent, 100));
        if (trailing is not null) row.ColumnStyles.Add(new(SizeType.AutoSize));
        row.RowStyles.Add(new(SizeType.AutoSize));
        row.Controls.Add(new Label
        {
            Name = title + " label", Text = title, AutoSize = true, Anchor = AnchorStyles.Left
        }, 0, 0);
        row.Controls.Add(control, 1, 0);
        if (trailing is not null) row.Controls.Add(trailing, 2, 0);
        page.Controls.Add(row);
    }

    private static void AddPasswordRow(FlowLayoutPanel page, string title, TextBox input)
    {
        input.AccessibleName = title;
        var show = new CheckBox
        {
            Name = title, Text = "Show password", AccessibleName = "Show " + title,
            AutoSize = true, Anchor = AnchorStyles.Left
        };
        show.CheckedChanged += (_, _) => input.UseSystemPasswordChar = !show.Checked;
        AddRow(page, title, input, show);
    }

    internal void VerifySmokeTest(bool? expectedStartupAvailable = null)
    {
        var gameShow = Controls.Find("Telemetry passphrase", true).OfType<CheckBox>().Single();
        var keyShow = Controls.Find("API key", true).OfType<CheckBox>().Single();
        var originalPassphrase = gamePassphrase.Text;
        var originalKey = apiKey.Text;
        if (!gamePassphrase.UseSystemPasswordChar || !apiKey.UseSystemPasswordChar ||
            Controls.Find("exampleServer", true).OfType<LinkLabel>().Count() != 1 ||
            autoStartCollection.Checked != Options.AutoStartCollection ||
            (expectedStartupAvailable.HasValue && startWithWindows.Enabled != expectedStartupAvailable.Value))
            throw new InvalidOperationException("Settings password controls or example link are invalid.");
        gameShow.Checked = true;
        if (gamePassphrase.UseSystemPasswordChar || !apiKey.UseSystemPasswordChar)
            throw new InvalidOperationException("Game passphrase visibility is not independent.");
        keyShow.Checked = true;
        gameShow.Checked = false;
        if (!gamePassphrase.UseSystemPasswordChar || apiKey.UseSystemPasswordChar)
            throw new InvalidOperationException("API key visibility is not independent.");
        keyShow.Checked = false;
        if (gamePassphrase.Text != originalPassphrase || apiKey.Text != originalKey)
            throw new InvalidOperationException("Changing password visibility altered a credential.");
        VerifyLayoutSmokeTest();
    }

    private void VerifyLayoutSmokeTest()
    {
        var tabs = Controls.OfType<TabControl>().Single();
        var originalTab = tabs.SelectedTab;
        var originalSize = Size;
        var originalFont = Font;
        using var largerFont = new Font(originalFont.FontFamily, originalFont.Size * 1.5f);
        try
        {
            foreach (var font in new[] { originalFont, largerFont })
            {
                Font = font;
                foreach (var size in new[] { MinimumSize, originalSize })
                {
                    Size = size;
                    foreach (var input in new[] { gamePassphrase, apiKey })
                    {
                        var row = (TableLayoutPanel)input.Parent!;
                        var page = (FlowLayoutPanel)row.Parent!;
                        tabs.SelectedTab = (TabPage)page.Parent!;
                        page.ScrollControlIntoView(row);
                        PerformLayout();
                        var label = (Label)row.GetControlFromPosition(0, 0)!;
                        var show = (CheckBox)row.GetControlFromPosition(2, 0)!;
                        if (!label.Visible || !input.Visible || !show.Visible ||
                            label.Width < label.PreferredSize.Width || show.Width < show.PreferredSize.Width ||
                            input.Width < 100 || label.Right > input.Left || input.Right > show.Left ||
                            show.Right + show.Margin.Right > row.ClientSize.Width ||
                            row.Height < Math.Max(input.Bottom, show.Bottom))
                            throw new InvalidOperationException("A password label, input or Show password control is clipped.");
                    }
                    foreach (var title in new[] { "Remote fields", "MFD fields" })
                    {
                        tabs.SelectedTab = tabs.TabPages.Cast<TabPage>().Single(tab => tab.Text == title);
                        PerformLayout();
                        var description = tabs.SelectedTab.Controls.Find("fieldDescription", true).OfType<Label>().Single();
                        var layout = (TableLayoutPanel)description.Parent!;
                        var width = layout.ClientSize.Width - layout.Padding.Horizontal - description.Margin.Horizontal;
                        if (description.Width > width || description.MaximumSize.Width != width ||
                            description.Height < description.GetPreferredSize(new Size(width, 0)).Height)
                            throw new InvalidOperationException("A field-selection description is not wrapped to the available width.");
                    }
                }
            }
        }
        finally
        {
            Font = originalFont;
            Size = originalSize;
            tabs.SelectedTab = originalTab;
        }
    }

    internal static void VerifyRemoteUploadSmokeTest()
    {
        RemoteUploadConsentForm.VerifySmokeTest();
        var original = new GatewayOptions();
        var attempts = new List<GatewayOptions>();
        using var settings = new SettingsForm(original, "synthetic-secret-key", "synthetic-secret-passphrase",
            collectionRunning: true, remoteUploadApproval: next => { attempts.Add(next); return false; });
        settings.Show();
        settings.remoteEnabled.Checked = true;
        settings.endpoint.Text = "wss://first.synthetic.example/telemetry";
        settings.fields.Nodes[0].Checked = true;
        var save = settings.Controls.Find("applySettings", true).OfType<Button>().Single();
        save.PerformClick();
        if (settings.DialogResult == DialogResult.OK || settings.Options != original || attempts.Count != 1)
            throw new InvalidOperationException("Declining consent committed settings or bypassed the approval gate.");
        settings.endpoint.Text = "wss://second.synthetic.example/telemetry";
        save.PerformClick();
        if (attempts.Count != 2 || attempts[1].Endpoint != settings.endpoint.Text ||
            attempts[1].Fields.Count == 0 || settings.Options != original)
            throw new InvalidOperationException("Remote upload consent reused stale settings.");
        settings.Close();

        using var approved = new SettingsForm(original, "", remoteUploadApproval: _ => true);
        approved.Show();
        approved.remoteEnabled.Checked = true;
        approved.endpoint.Text = "wss://approved.synthetic.example/telemetry";
        approved.Controls.Find("applySettings", true).OfType<Button>().Single().PerformClick();
        if (approved.DialogResult != DialogResult.OK || !approved.Options.RemoteEnabled ||
            approved.Options.Endpoint != approved.endpoint.Text || original.RemoteEnabled)
            throw new InvalidOperationException("Approving remote upload did not apply only the proposed settings.");
        approved.Close();
    }

    private static TabPage FieldPage(string title, TreeView tree, HashSet<string> selected, string description)
    {
        var page = new TabPage(title);
        var layout = new TableLayoutPanel { Dock = DockStyle.Fill, Padding = new Padding(16), ColumnCount = 1, RowCount = 4 };
        layout.ColumnStyles.Add(new(SizeType.Percent, 100));
        layout.RowStyles.Add(new(SizeType.AutoSize));
        layout.RowStyles.Add(new(SizeType.AutoSize));
        layout.RowStyles.Add(new(SizeType.AutoSize));
        layout.RowStyles.Add(new(SizeType.Percent, 100));
        var descriptionLabel = new Label
        {
            Name = "fieldDescription",
            Text = description + "\nSelecting a group selects every field in it. Names and other values may be private.",
            AutoSize = true, Dock = DockStyle.Fill, Padding = new Padding(0, 0, 0, 8)
        };
        void WrapDescription() => descriptionLabel.MaximumSize = new Size(
            Math.Max(1, layout.ClientSize.Width - layout.Padding.Horizontal - descriptionLabel.Margin.Horizontal), 0);
        layout.SizeChanged += (_, _) => WrapDescription();
        WrapDescription();
        layout.Controls.Add(descriptionLabel, 0, 0);
        var count = new Label { AutoSize = true, Padding = new Padding(0, 0, 0, 8) };
        layout.Controls.Add(count, 0, 1);
        var actions = new FlowLayoutPanel { AutoSize = true, Dock = DockStyle.Fill };
        var selectAll = new Button { Text = "Select all", AutoSize = true };
        var clearAll = new Button { Text = "Clear all", AutoSize = true };
        actions.Controls.AddRange([selectAll, clearAll]);
        layout.Controls.Add(actions, 0, 2);
        layout.Controls.Add(tree, 0, 3);
        page.Controls.Add(layout);

        foreach (var path in FieldCatalog.All.Keys.Order(StringComparer.Ordinal))
        {
            var nodes = tree.Nodes;
            TreeNode? current = null;
            foreach (var part in path.Split('.'))
            {
                current = nodes.Cast<TreeNode>().FirstOrDefault(n => n.Name == part);
                if (current is null)
                {
                    current = new TreeNode(part.Replace('_', ' ')) { Name = part };
                    nodes.Add(current);
                }
                nodes = current.Nodes;
            }
            current!.Tag = path;
            current.Checked = selected.Contains(path);
        }
        void SetParents(TreeNode node)
        {
            foreach (TreeNode child in node.Nodes) SetParents(child);
            if (node.Nodes.Count > 0) node.Checked = node.Nodes.Cast<TreeNode>().All(child => child.Checked);
        }
        foreach (TreeNode root in tree.Nodes) SetParents(root);
        void UpdateCount() => count.Text = $"{Selected(tree).Count} fields selected";
        UpdateCount();
        var checking = false;
        tree.AfterCheck += (_, e) =>
        {
            if (checking || e.Node is null) return;
            checking = true;
            try
            {
                void SetChildren(TreeNode node, bool value)
                {
                    foreach (TreeNode child in node.Nodes) { child.Checked = value; SetChildren(child, value); }
                }
                SetChildren(e.Node, e.Node.Checked);
                for (var parent = e.Node.Parent; parent is not null; parent = parent.Parent)
                    parent.Checked = parent.Nodes.Cast<TreeNode>().All(child => child.Checked);
                UpdateCount();
            }
            finally { checking = false; }
        };
        void SetAll(bool value)
        {
            void SetNode(TreeNode node)
            {
                node.Checked = value;
                foreach (TreeNode child in node.Nodes) SetNode(child);
            }
            tree.BeginUpdate();
            checking = true;
            try
            {
                foreach (TreeNode root in tree.Nodes) SetNode(root);
                UpdateCount();
            }
            finally { checking = false; tree.EndUpdate(); }
        }
        selectAll.Click += (_, _) => SetAll(true);
        clearAll.Click += (_, _) => SetAll(false);
        return page;
    }

    private static HashSet<string> Selected(TreeView tree)
    {
        var result = new HashSet<string>(StringComparer.Ordinal);
        void Visit(TreeNode node)
        {
            if (node.Tag is string path && node.Checked) result.Add(path);
            foreach (TreeNode child in node.Nodes) Visit(child);
        }
        foreach (TreeNode root in tree.Nodes) Visit(root);
        return result;
    }

    private sealed record AddressItem(string Address, string InterfaceName)
    {
        public override string ToString() => Address + "  -  " + InterfaceName;
    }
}
