namespace VerseDataGateway.Windows;

internal sealed class UpdateOfferDialog : Form
{
    public UpdateOfferDialog(string version, string previewWarning)
    {
        Text = "Application update";
        StartPosition = FormStartPosition.CenterParent;
        FormBorderStyle = FormBorderStyle.FixedDialog;
        MinimizeBox = false;
        MaximizeBox = false;
        ShowInTaskbar = false;
        ClientSize = new Size(520, 160);
        var message = new Label
        {
            Text = "Version " + version + " is available. Download it from GitHub?" + previewWarning,
            Dock = DockStyle.Fill,
            Padding = new Padding(18),
            AutoEllipsis = true
        };
        var buttons = new FlowLayoutPanel
        {
            Dock = DockStyle.Bottom, Height = 50, FlowDirection = FlowDirection.RightToLeft,
            Padding = new Padding(8)
        };
        var later = new Button { Text = "Later", AutoSize = true, DialogResult = DialogResult.Cancel };
        var skip = new Button { Text = "Skip this version", AutoSize = true, DialogResult = DialogResult.No };
        var download = new Button { Text = "Download", AutoSize = true, DialogResult = DialogResult.Yes };
        buttons.Controls.AddRange([later, skip, download]);
        Controls.Add(message);
        Controls.Add(buttons);
        AcceptButton = download;
        CancelButton = later;
    }
}
