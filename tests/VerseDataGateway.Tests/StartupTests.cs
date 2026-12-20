using System.Runtime.Versioning;
using System.Text.Json;
using Microsoft.Win32;
using VerseDataGateway.Core;
using VerseDataGateway.Windows;

namespace VerseDataGateway.Tests;

public sealed class StartupTests
{
    [Fact]
    public void AutomaticCollectionIsOptInAndPersists()
    {
        Assert.False(new GatewayOptions().AutoStartCollection);
        var saved = new GatewayOptions { AutoStartCollection = true };
        var restored = JsonSerializer.Deserialize<GatewayOptions>(
            JsonSerializer.Serialize(saved, WireJson.Options), WireJson.Options)!;
        Assert.True(restored.AutoStartCollection);
        Assert.False(SettingsStore.DeserializeSettings("""{"game_port":2942}""").AutoStartCollection);
    }

    [WindowsFact]
    [SupportedOSPlatform("windows")]
    public void StartupRegistrationDoesNotOverwriteOtherEntries()
    {
        var path = @"Software\VerseDataGatewayTests\" + Guid.NewGuid().ToString("N");
        try
        {
            var startup = new StartupRegistration(@"C:\example path\current\VerseDataGateway.exe", path);
            Assert.False(startup.IsEnabled());
            startup.SetEnabled(true);
            Assert.True(startup.IsEnabled());
            startup.SetEnabled(false);
            Assert.False(startup.IsEnabled());
            using (var key = Registry.CurrentUser.CreateSubKey(path))
                key.SetValue("VerseDataGateway", "other program");
            Assert.Throws<IOException>(() => startup.SetEnabled(true));
            startup.SetEnabled(false);
            using var existing = Registry.CurrentUser.OpenSubKey(path);
            Assert.Equal("other program", existing!.GetValue("VerseDataGateway"));
        }
        finally
        {
            Registry.CurrentUser.DeleteSubKeyTree(path, throwOnMissingSubKey: false);
        }
    }
}
