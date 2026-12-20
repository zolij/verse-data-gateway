using VerseDataGateway.Core;

namespace VerseDataGateway.Windows;

internal sealed class RemoteUploadConsentForm : Form
{
    private readonly CheckBox acknowledgement = new()
    {
        Text = "I trust this receiver's operator and approve sharing the selected data and technical metadata.",
        AutoSize = true, Dock = DockStyle.Fill
    };
    private readonly Button approve = new() { Text = "Approve remote upload", AutoSize = true, Enabled = false };
    private readonly Button cancel = new() { Text = "Cancel", AutoSize = true, DialogResult = DialogResult.Cancel };

    internal RemoteUploadConsentForm(GatewayOptions options)
    {
        Text = "Approve remote telemetry sharing";
        Size = new Size(760, 740);
        MinimumSize = new Size(650, 540);
        StartPosition = FormStartPosition.CenterParent;
        ShowInTaskbar = false;
        MinimizeBox = false;
        MaximizeBox = false;
        var layout = new TableLayoutPanel
        {
            Dock = DockStyle.Fill, Padding = new Padding(16), ColumnCount = 1, RowCount = 5
        };
        layout.ColumnStyles.Add(new(SizeType.Percent, 100));
        layout.RowStyles.Add(new(SizeType.AutoSize));
        layout.RowStyles.Add(new(SizeType.Percent, 60));
        layout.RowStyles.Add(new(SizeType.AutoSize));
        layout.RowStyles.Add(new(SizeType.Percent, 40));
        layout.RowStyles.Add(new(SizeType.AutoSize));
        var receiver = new TextBox
        {
            Name = "consentReceiver", ReadOnly = true, Dock = DockStyle.Fill,
            Text = options.Endpoint.Length == 0 ? "(No receiver configured; upload cannot start.)" : options.Endpoint
        };
        layout.Controls.Add(receiver, 0, 0);
        var notice = new TextBox
        {
            Name = "consentNotice", ReadOnly = true, Multiline = true, ScrollBars = ScrollBars.Vertical,
            Dock = DockStyle.Fill,
            Text = string.Join(Environment.NewLine + Environment.NewLine, RemoteUploadConsent.TrustNotice,
                RemoteUploadConsent.DataNotice, RemoteUploadConsent.MetadataNotice, RemoteUploadConsent.DirectionNotice,
                "Automatic collection may use these saved settings without another prompt. " +
                "Approval is required again when you enable remote upload, change the receiver or add remote fields.")
        };
        layout.Controls.Add(notice, 0, 1);
        layout.Controls.Add(new Label
        {
            Text = $"Selected remote fields: {options.Fields.Count}", AutoSize = true, Margin = new Padding(3, 8, 3, 8)
        }, 0, 2);
        layout.Controls.Add(new TextBox
        {
            Name = "consentFields", ReadOnly = true, Multiline = true, ScrollBars = ScrollBars.Both,
            WordWrap = false, Dock = DockStyle.Fill,
            Text = options.Fields.Count == 0
                ? "(No fields selected; select at least one remote field before starting upload.)"
                : string.Join(Environment.NewLine, options.Fields.Order(StringComparer.Ordinal))
        }, 0, 3);
        var footer = new TableLayoutPanel { AutoSize = true, Dock = DockStyle.Fill, ColumnCount = 1 };
        footer.ColumnStyles.Add(new(SizeType.Percent, 100));
        footer.SizeChanged += (_, _) =>
            acknowledgement.MaximumSize = new Size(Math.Max(200, footer.ClientSize.Width - 6), 0);
        footer.Controls.Add(acknowledgement);
        var buttons = new FlowLayoutPanel
        {
            AutoSize = true, Dock = DockStyle.Fill, FlowDirection = FlowDirection.RightToLeft
        };
        buttons.Controls.AddRange([cancel, approve]);
        footer.Controls.Add(buttons);
        layout.Controls.Add(footer, 0, 4);
        acknowledgement.CheckedChanged += (_, _) => approve.Enabled = acknowledgement.Checked;
        approve.Click += (_, _) =>
        {
            if (acknowledgement.Checked) DialogResult = DialogResult.OK;
        };
        Controls.Add(layout);
        AcceptButton = cancel;
        CancelButton = cancel;
        ActiveControl = cancel;
    }

    internal static void VerifySmokeTest()
    {
        var options = new GatewayOptions
        {
            Endpoint = "wss://synthetic.example/telemetry", Fields = FieldCatalog.All.Keys.ToHashSet()
        };
        using (var form = new RemoteUploadConsentForm(options))
        {
            form.Shown += (_, _) =>
            {
                var notice = form.Controls.Find("consentNotice", true).OfType<TextBox>().Single().Text;
                var selected = form.Controls.Find("consentFields", true).OfType<TextBox>().Single();
                if (form.approve.Enabled || form.acknowledgement.Checked || form.AcceptButton != form.cancel ||
                    form.CancelButton != form.cancel || !notice.Contains(RemoteUploadConsent.DirectionNotice) ||
                    selected.Lines.Length != options.Fields.Count || selected.ScrollBars != ScrollBars.Both)
                    throw new InvalidOperationException("Remote upload consent disclosure or safe defaults are invalid.");
                form.approve.PerformClick();
                if (form.DialogResult == DialogResult.OK)
                    throw new InvalidOperationException("Remote upload was approved without acknowledgement.");
                form.cancel.PerformClick();
            };
            if (form.ShowDialog() != DialogResult.Cancel)
                throw new InvalidOperationException("Remote upload consent did not cancel.");
        }
        using (var form = new RemoteUploadConsentForm(options))
        {
            form.Shown += (_, _) => form.Close();
            if (form.ShowDialog() == DialogResult.OK)
                throw new InvalidOperationException("Closing remote upload consent approved sharing.");
        }
        using (var form = new RemoteUploadConsentForm(options))
        {
            form.Shown += (_, _) =>
            {
                form.acknowledgement.Checked = true;
                form.approve.PerformClick();
            };
            if (form.ShowDialog() != DialogResult.OK)
                throw new InvalidOperationException("Explicit remote upload approval failed.");
        }
    }
}
