using System.Runtime.Versioning;
using Microsoft.Win32;

namespace VerseDataGateway.Windows;

[SupportedOSPlatform("windows")]
internal sealed class StartupRegistration(string executablePath, string? registryPath = null)
{
    private const string ValueName = "VerseDataGateway";
    private readonly string registryPath = registryPath ?? @"Software\Microsoft\Windows\CurrentVersion\Run";
    private readonly string command = "\"" + executablePath + "\"";

    public static string InstalledExecutable => Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        "Spaceling.VerseDataGateway", "current", "VerseDataGateway.exe");

    public bool IsEnabled()
    {
        using var key = Registry.CurrentUser.OpenSubKey(registryPath);
        return string.Equals(key?.GetValue(ValueName) as string, command, StringComparison.OrdinalIgnoreCase);
    }

    public void SetEnabled(bool enabled)
    {
        using var key = Registry.CurrentUser.CreateSubKey(registryPath, writable: true)
            ?? throw new IOException("Cannot open the Windows startup registry key.");
        var existing = key.GetValue(ValueName, null, RegistryValueOptions.DoNotExpandEnvironmentNames);
        var ours = existing is string value && string.Equals(value, command, StringComparison.OrdinalIgnoreCase);
        if (enabled)
        {
            if (existing is not null && !ours)
                throw new IOException("The Windows startup entry is already used by a different command.");
            key.SetValue(ValueName, command, RegistryValueKind.String);
        }
        else if (ours)
            key.DeleteValue(ValueName);
    }
}
