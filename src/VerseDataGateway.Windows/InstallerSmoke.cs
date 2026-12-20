using Velopack;
using Microsoft.Win32;
using VerseDataGateway.Core;

namespace VerseDataGateway.Windows;

internal static class InstallerSmoke
{
    public static bool TryRun(string[] args, out int result)
    {
        result = 0;
        if (args is ["--isolated-ui-startup-smoke-test"])
        {
            var registryPath = @"Software\VerseDataGatewayTest-" + Guid.NewGuid().ToString("N");
            try
            {
                var startup = new StartupRegistration(@"C:\example path\current\VerseDataGateway.exe", registryPath);
                if (startup.IsEnabled()) throw new InvalidOperationException("Startup was enabled by default.");
                startup.SetEnabled(true);
                if (!startup.IsEnabled()) throw new InvalidOperationException("Startup registration failed.");
                startup.SetEnabled(false);
                if (startup.IsEnabled()) throw new InvalidOperationException("Startup registration could not be disabled.");
                using (var registry = Registry.CurrentUser.CreateSubKey(registryPath))
                    registry.SetValue("VerseDataGateway", "different command");
                try
                {
                    startup.SetEnabled(true);
                    throw new InvalidOperationException("Startup registration overwrote a different command.");
                }
                catch (IOException) { }
                startup.SetEnabled(false);
                using (var registry = Registry.CurrentUser.OpenSubKey(registryPath))
                    if (!Equals(registry?.GetValue("VerseDataGateway"), "different command"))
                        throw new InvalidOperationException("Disabling startup removed a different command.");
                ApplicationConfiguration.Initialize();
                using var settings = new SettingsForm(new GatewayOptions(), "synthetic-key", "synthetic-passphrase",
                    installed: true);
                settings.Show();
                settings.VerifySmokeTest(expectedStartupAvailable: true);
                settings.Close();
                using var portable = new SettingsForm(new GatewayOptions { AutoStartCollection = true }, "");
                portable.Show();
                portable.VerifySmokeTest(expectedStartupAvailable: false);
                portable.Close();
                using var offer = new UpdateOfferDialog("2.0.0", "");
                offer.Shown += (_, _) => offer.Controls.OfType<FlowLayoutPanel>().Single()
                    .Controls.OfType<Button>().Single(button => button.Text == "Skip this version").PerformClick();
                if (offer.ShowDialog() != DialogResult.No)
                    throw new InvalidOperationException("The update offer did not return the skip decision.");
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or
                System.Security.SecurityException or InvalidOperationException)
            {
                Console.Error.WriteLine(ex.Message);
                result = 1;
            }
            finally
            {
                Registry.CurrentUser.DeleteSubKeyTree(registryPath, throwOnMissingSubKey: false);
            }
            return true;
        }
        if (args is ["--enable-startup-smoke-test"] or ["--disable-startup-smoke-test"])
        {
            try
            {
                if (!ApplicationUpdater.Create(false).IsInstalled)
                    throw new InvalidOperationException("Startup test requires an installed application.");
                var startup = new StartupRegistration(StartupRegistration.InstalledExecutable);
                var enabled = args[0] == "--enable-startup-smoke-test";
                startup.SetEnabled(enabled);
                if (startup.IsEnabled() != enabled)
                    throw new InvalidOperationException("Windows startup registration did not match the requested state.");
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or
                System.Security.SecurityException or InvalidOperationException)
            {
                Console.Error.WriteLine(ex.Message);
                result = 1;
            }
            return true;
        }
        if (args.Length != 2 || args[0] is not ("--download-update-smoke-test" or "--apply-update-smoke-test"))
            return false;
        try
        {
            if (!Path.IsPathFullyQualified(args[1]) || !Directory.Exists(args[1]))
                throw new ArgumentException("The installer test feed must be an existing absolute local directory.");
            var manager = new UpdateManager(args[1], new UpdateOptions
            {
                ExplicitChannel = "preview", MaximumDeltasBeforeFallback = -1, AllowVersionDowngrade = false
            });
            if (!manager.IsInstalled) throw new InvalidOperationException("Installer test requires an installed application.");
            if (args[0] == "--download-update-smoke-test")
            {
                Console.WriteLine("Checking local installer test feed.");
                var update = manager.CheckForUpdatesAsync().GetAwaiter().GetResult()
                    ?? throw new InvalidOperationException("Installer test feed contains no newer update.");
                Console.WriteLine("Downloading installer test update.");
                manager.DownloadUpdatesAsync(update).GetAwaiter().GetResult();
                Console.WriteLine("Installer test update downloaded.");
            }
            else
            {
                var pending = manager.UpdatePendingRestart
                    ?? throw new InvalidOperationException("Installer test requires a downloaded update.");
                Console.WriteLine("Scheduling installer test update.");
                manager.WaitExitThenApplyUpdates(pending, restart: true, restartArgs: ["--smoke-test"]);
                Console.WriteLine("Installer test update scheduled.");
            }
        }
        catch (Exception ex) when (ex is IOException or InvalidOperationException or ArgumentException)
        {
            Console.Error.WriteLine(ex.Message);
            result = 1;
        }
        return true;
    }
}
