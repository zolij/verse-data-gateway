using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Json.Schema;
using Sc.Game.Telemetry.V1;
using VerseDataGateway.Core;
using VerseDataGateway.Windows;

namespace VerseDataGateway.Tests;

public sealed class ContractTests
{
    private static readonly JsonSchema PublishedSchema =
        JsonSchema.FromText(File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "telemetry.schema.json")));

    [Fact]
    public void MissingPortsUseDefaultsAndSavedPortsRemainUnchanged()
    {
        var defaults = new GatewayOptions();
        Assert.Equal(2942, defaults.GamePort);
        Assert.Equal(29421, defaults.MfdPort);
        Assert.False(defaults.RemoteEnabled);
        Assert.False(defaults.MfdEnabled);
        Assert.Empty(defaults.Fields);
        Assert.Empty(defaults.MfdFields);
        Assert.True(defaults.AutomaticUpdateChecks);
        Assert.False(defaults.IncludePreviewUpdates);
        Assert.False(defaults.AutoStartCollection);

        var saved = JsonSerializer.Deserialize<GatewayOptions>(
            """{"game_port":29420,"mfd_port":50052}""", WireJson.Options)!;
        Assert.Equal(29420, saved.GamePort);
        Assert.Equal(50052, saved.MfdPort);
    }

    [Fact]
    public void GameTelemetryPassphraseCreatesBearerMetadataAndRejectsUnsafeValues()
    {
        Assert.Null(GameTelemetryAuthorization.CreateHeaders(""));
        Assert.Equal("Bearer synthetic-game-passphrase",
            Assert.Single(GameTelemetryAuthorization.CreateHeaders("synthetic-game-passphrase")!).Value);
        Assert.Throws<ArgumentException>(() => GameTelemetryAuthorization.CreateHeaders("bad\nvalue"));
        Assert.Throws<ArgumentException>(() =>
            GameTelemetryAuthorization.CreateHeaders(new string('x', GameTelemetryAuthorization.MaxPassphraseLength + 1)));
    }

    [Fact]
    public void SerializedBatchesAndAcksMatchPublishedSchema()
    {
        var store = new TelemetryAggregator(["actor.state.uec_balance", "actor.vitals.heart_rate"], Guid.NewGuid());
        store.Ingest(new() { Actor = new() { State = new() { UecBalance = long.MaxValue }, Vitals = new() { HeartRate = float.NaN } } });
        var node = JsonNode.Parse(WireJson.Serialize(store.CloseWindow(0)!))!;
        Assert.True(PublishedSchema.Evaluate(JsonSerializer.SerializeToElement(node)).IsValid);
        using var ack = JsonDocument.Parse($$"""{"type":"telemetry.ack","schema_version":1,"batch_id":"{{Guid.NewGuid()}}"}""");
        Assert.True(PublishedSchema.Evaluate(ack.RootElement).IsValid);
        node["surprise"] = true;
        Assert.False(PublishedSchema.Evaluate(JsonSerializer.SerializeToElement(node)).IsValid);
    }

    [Fact]
    public void NewPtuSectionsRespectSelectionAndMatchPublishedSchema()
    {
        var store = new TelemetryAggregator(["header.sequence", "game.debug.fps", "actor.state.location.hierarchy.display_name"],
            Guid.NewGuid());
        var frame = new TelemetryStreamResponse
        {
            Header = new() { Sequence = ulong.MaxValue },
            Game = new() { GameMode = "private mode", Debug = new() { Fps = 60, ShardName = "private shard" } },
            Actor = new() { State = new() { PlayerName = "private player", Location = new() } }
        };
        frame.Actor.State.Location.Hierarchy.Add(new LocationName { Id = "private id", DisplayName = "Station" });
        store.Ingest(frame);
        var batch = store.CloseWindow(0)!;
        var text = Encoding.UTF8.GetString(WireJson.Serialize(batch));
        Assert.True(PublishedSchema.Evaluate(JsonSerializer.SerializeToElement(JsonNode.Parse(text))).IsValid);
        Assert.Equal(ulong.MaxValue.ToString(), batch.Snapshot["header.sequence"].Value!.GetValue<string>());
        Assert.Equal(60, batch.Statistics["game.debug.fps"].Mean);
        Assert.Equal("[\"Station\"]", batch.Snapshot["actor.state.location.hierarchy.display_name"].Value!.ToJsonString());
        Assert.DoesNotContain("private", text);
    }

    [Theory]
    [InlineData("ws://receiver.example/path")]
    [InlineData("https://receiver.example/path")]
    [InlineData("wss://user:secret@receiver.example/path")]
    [InlineData("wss://receiver.example/path?key=secret")]
    [InlineData("wss://receiver.example/path#fragment")]
    public void RejectsInsecureOrCredentialBearingEndpoints(string url) =>
        Assert.Throws<ArgumentException>(() => new GatewayOptions { Endpoint = url, RemoteEnabled = true }.Validate(false));

    [Fact]
    public void EmptyRemoteSelectionCanBeSavedButCannotBeStarted()
    {
        var options = new GatewayOptions { Endpoint = "wss://example.org/telemetry", RemoteEnabled = true };
        options.Validate(requireDestination: false);
        var error = Assert.Throws<ArgumentException>(() => options.Validate());
        Assert.Contains("remote telemetry field", error.Message);
        (options with { Fields = ["actor.state.locomotion"] }).Validate();
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void ClearingOneDestinationPreservesTheOtherAcrossSettingsRoundTrip(bool clearMfd)
    {
        var options = new GatewayOptions
        {
            Endpoint = "wss://example.org/telemetry", RemoteEnabled = true,
            Fields = clearMfd ? ["actor.state.locomotion"] : [],
            MfdEnabled = true, MfdAddress = "127.0.0.1",
            MfdFields = clearMfd ? [] : ["actor.vitals.heart_rate"]
        };
        options.Validate(requireDestination: false);
        var loaded = JsonSerializer.Deserialize<GatewayOptions>(
            JsonSerializer.Serialize(options, WireJson.Options), WireJson.Options)!;
        loaded.Validate(requireDestination: false);
        Assert.Equal(options.Fields, loaded.Fields);
        Assert.Equal(options.MfdFields, loaded.MfdFields);
        var error = Assert.Throws<ArgumentException>(() => loaded.Validate());
        Assert.Contains(clearMfd ? "MFD telemetry field" : "remote telemetry field", error.Message);
    }

    [Fact]
    public void RejectsUnknownAndNullConfigurationRatherThanUsingDefaults()
    {
        var options = JsonSerializer.Deserialize<GatewayOptions>("""{"fields":null}""", WireJson.Options)!;
        Assert.Throws<ArgumentException>(() => options.Validate(false));
        var skippedVersion = JsonSerializer.Deserialize<GatewayOptions>("""{"skipped_update_version":null}""", WireJson.Options)!;
        var error = Assert.Throws<ArgumentException>(() => skippedVersion.Validate(false));
        Assert.Contains("skipped update version", error.Message);
        Assert.Throws<ArgumentException>(() => new GatewayOptions { Fields = ["actor.future.secret"] }.Validate(false));
        Assert.Throws<JsonException>(() => JsonSerializer.Deserialize<GatewayOptions>("""{"unknown":true}""", WireJson.Options));
    }

    [Fact]
    public void MalformedSettingsAreReportedAsJsonErrors() =>
        Assert.ThrowsAny<JsonException>(() => SettingsStore.DeserializeSettings("{bad"));

    [WindowsFact]
    [System.Runtime.Versioning.SupportedOSPlatform("windows")]
    public void SavesProtectedKeyAndSurfacesCorruption()
    {
        if (!OperatingSystem.IsWindows()) throw new PlatformNotSupportedException();
        var path = Path.Combine(Path.GetTempPath(), "vdg-settings-" + Guid.NewGuid().ToString("N"));
        try
        {
            var store = new SettingsStore(path);
            const string key = "synthetic-secret-for-dpapi-test";
            const string gamePassphrase = "synthetic-game-passphrase";
            var options = new GatewayOptions { Endpoint = "wss://example.org/custom", Fields = ["actor.state.locomotion"] };
            store.Save(options, key, gamePassphrase);
            Assert.Equal(key, store.Load().Key);
            Assert.Equal(gamePassphrase, store.Load().GamePassphrase);
            Assert.DoesNotContain(key, File.ReadAllText(Path.Combine(path, "settings.json")));
            Assert.DoesNotContain(gamePassphrase, File.ReadAllText(Path.Combine(path, "settings.json")));
            Assert.DoesNotContain(key, Encoding.UTF8.GetString(File.ReadAllBytes(Path.Combine(path, "api-key.bin"))));
            Assert.DoesNotContain(gamePassphrase,
                Encoding.UTF8.GetString(File.ReadAllBytes(Path.Combine(path, "game-telemetry-passphrase.bin"))));
            File.Delete(Path.Combine(path, "game-telemetry-passphrase.bin"));
            Assert.Equal("", store.Load().GamePassphrase);
            store.Save(options, key, gamePassphrase);
            File.WriteAllBytes(Path.Combine(path, "game-telemetry-passphrase.bin"), [1, 2, 3]);
            Assert.Throws<CryptographicException>(() => store.Load());
            File.Delete(Path.Combine(path, "game-telemetry-passphrase.bin"));
            File.WriteAllBytes(Path.Combine(path, "api-key.bin"), [1, 2, 3]);
            Assert.Throws<CryptographicException>(() => store.Load());
            File.Delete(Path.Combine(path, "api-key.bin"));
            File.WriteAllText(Path.Combine(path, "settings.json"), "{bad");
            Assert.ThrowsAny<JsonException>(() => store.Load());
        }
        finally
        {
            if (Directory.Exists(path))
            {
                foreach (var file in Directory.GetFiles(path)) File.Delete(file);
                Directory.Delete(path);
            }
        }

    }

    [WindowsFact]
    [System.Runtime.Versioning.SupportedOSPlatform("windows")]
    public void FailedSettingsSaveRestoresBothCredentials()
    {
        static void AssertSaveFailure(Action save)
        {
            var error = Record.Exception(save);
            Assert.NotNull(error);
            Assert.IsNotType<SettingsStore.SettingsRollbackException>(error);
            Assert.True(error is IOException or UnauthorizedAccessException, error.ToString());
        }

        var path = Path.Combine(Path.GetTempPath(), "vdg-settings-" + Guid.NewGuid().ToString("N"));
        try
        {
            var store = new SettingsStore(path);
            var original = new GatewayOptions { GamePort = 29420 };
            const string originalKey = "old-test-key";
            const string originalPassphrase = "old-test-passphrase";
            store.Save(original, originalKey, originalPassphrase);
            var keyPath = Path.Combine(path, "api-key.bin");
            var passphrasePath = Path.Combine(path, "game-telemetry-passphrase.bin");
            var keyBytes = File.ReadAllBytes(keyPath);
            var passphraseBytes = File.ReadAllBytes(passphrasePath);

            using (new FileStream(Path.Combine(path, "settings.json"), FileMode.Open, FileAccess.Read, FileShare.Read))
                AssertSaveFailure(() => store.Save(original with { GamePort = 2942 }, "new-test-key", "new-test-passphrase"));
            Assert.Equal(keyBytes, File.ReadAllBytes(keyPath));
            Assert.Equal(passphraseBytes, File.ReadAllBytes(passphrasePath));
            var restored = store.Load();
            Assert.Equal(29420, restored.Options.GamePort);
            Assert.Equal(originalKey, restored.Key);
            Assert.Equal(originalPassphrase, restored.GamePassphrase);

            using (new FileStream(passphrasePath, FileMode.Open, FileAccess.Read, FileShare.Read))
                AssertSaveFailure(() => store.Save(original with { GamePort = 2942 }, "new-test-key", "new-test-passphrase"));
            Assert.Equal(keyBytes, File.ReadAllBytes(keyPath));
            Assert.Equal(passphraseBytes, File.ReadAllBytes(passphrasePath));
            Assert.Equal(29420, store.Load().Options.GamePort);

            var newPath = Path.Combine(path, "new");
            Directory.CreateDirectory(Path.Combine(newPath, "settings.json"));
            AssertSaveFailure(() => new SettingsStore(newPath).Save(new GatewayOptions(), "new-test-key", "new-test-passphrase"));
            Assert.False(File.Exists(Path.Combine(newPath, "api-key.bin")));
            Assert.False(File.Exists(Path.Combine(newPath, "game-telemetry-passphrase.bin")));
            Directory.Delete(Path.Combine(newPath, "settings.json"));
            Directory.Delete(newPath);
        }
        finally
        {
            if (Directory.Exists(path))
            {
                foreach (var file in Directory.GetFiles(path)) File.Delete(file);
                var newPath = Path.Combine(path, "new");
                if (Directory.Exists(Path.Combine(newPath, "settings.json"))) Directory.Delete(Path.Combine(newPath, "settings.json"));
                if (Directory.Exists(newPath)) Directory.Delete(newPath);
                Directory.Delete(path);
            }
        }
    }
}

public sealed class WindowsFactAttribute : FactAttribute
{
    public WindowsFactAttribute()
    {
        if (!OperatingSystem.IsWindows()) Skip = "Requires Windows DPAPI.";
    }
}
