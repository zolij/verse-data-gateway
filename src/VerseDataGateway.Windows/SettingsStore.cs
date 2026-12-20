using System.Runtime.Versioning;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using VerseDataGateway.Core;

namespace VerseDataGateway.Windows;

public sealed class SettingsStore(string? directory = null)
{
    private readonly string root = directory ?? Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "VerseDataGateway");

    [SupportedOSPlatform("windows")]
    public (GatewayOptions Options, string Key, string GamePassphrase) Load()
    {
        var path = Path.Combine(root, "settings.json");
        var options = File.Exists(path)
            ? DeserializeSettings(File.ReadAllText(path))
            : new GatewayOptions();
        options.Validate(requireDestination: false);
        var key = LoadSecret(Path.Combine(root, "api-key.bin"));
        var gamePassphrase = LoadSecret(Path.Combine(root, "game-telemetry-passphrase.bin"));
        GameTelemetryAuthorization.Validate(gamePassphrase);
        return (options, key, gamePassphrase);
    }

    internal static GatewayOptions DeserializeSettings(string json)
    {
        using var document = JsonDocument.Parse(json);
        var options = document.RootElement.Deserialize<GatewayOptions>(WireJson.Options)
            ?? throw new JsonException("Settings cannot be null.");
        return document.RootElement.TryGetProperty("remote_enabled", out _)
            ? options : options with { RemoteEnabled = true };
    }

    [SupportedOSPlatform("windows")]
    public void Save(GatewayOptions options, string key, string gamePassphrase)
    {
        options.Validate(requireDestination: false);
        if (key.Any(char.IsControl)) throw new ArgumentException("API key cannot contain control characters.");
        GameTelemetryAuthorization.Validate(gamePassphrase);
        var settings = JsonSerializer.SerializeToUtf8Bytes(options, WireJson.Options);
        Directory.CreateDirectory(root);
        var keyPath = Path.Combine(root, "api-key.bin");
        var passphrasePath = Path.Combine(root, "game-telemetry-passphrase.bin");
        var previousKey = ReadOptionalBytes(keyPath);
        var previousPassphrase = ReadOptionalBytes(passphrasePath);
        var keyWritten = false;
        var passphraseWritten = false;
        try
        {
            SaveSecret(keyPath, key);
            keyWritten = true;
            SaveSecret(passphrasePath, gamePassphrase);
            passphraseWritten = true;
            AtomicWrite(Path.Combine(root, "settings.json"), settings);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or CryptographicException)
        {
            var failures = new List<Exception>();
            if (passphraseWritten) TryRestore(passphrasePath, previousPassphrase, failures);
            if (keyWritten) TryRestore(keyPath, previousKey, failures);
            if (failures.Count > 0)
                throw new SettingsRollbackException(new AggregateException([ex, .. failures]));
            throw;
        }
    }

    private static byte[]? ReadOptionalBytes(string path)
    {
        try { return File.ReadAllBytes(path); }
        catch (FileNotFoundException) { return null; }
        catch (DirectoryNotFoundException) { return null; }
    }

    private static void TryRestore(string path, byte[]? previous, List<Exception> failures)
    {
        try
        {
            if (previous is null) File.Delete(path);
            else AtomicWrite(path, previous);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            failures.Add(ex);
        }
    }

    [SupportedOSPlatform("windows")]
    private static string LoadSecret(string path)
    {
        if (!File.Exists(path)) return "";
        var clear = ProtectedData.Unprotect(File.ReadAllBytes(path), null, DataProtectionScope.CurrentUser);
        try { return Encoding.UTF8.GetString(clear); }
        finally { CryptographicOperations.ZeroMemory(clear); }
    }

    internal sealed class SettingsRollbackException(Exception innerException)
        : IOException("The previous credentials could not be restored. Verify both credentials before starting collection.", innerException);

    [SupportedOSPlatform("windows")]
    private static void SaveSecret(string path, string value)
    {
        var clear = Encoding.UTF8.GetBytes(value);
        try
        {
            var protectedValue = ProtectedData.Protect(clear, null, DataProtectionScope.CurrentUser);
            AtomicWrite(path, protectedValue);
        }
        finally { CryptographicOperations.ZeroMemory(clear); }
    }

    private static void AtomicWrite(string path, byte[] contents)
    {
        var temporary = path + "." + Guid.NewGuid().ToString("N") + ".tmp";
        try
        {
            using (var stream = new FileStream(temporary, FileMode.CreateNew, FileAccess.Write, FileShare.None))
            {
                stream.Write(contents);
                stream.Flush(flushToDisk: true);
            }
            File.Move(temporary, path, overwrite: true);
        }
        finally
        {
            if (File.Exists(temporary)) File.Delete(temporary);
        }
    }
}
