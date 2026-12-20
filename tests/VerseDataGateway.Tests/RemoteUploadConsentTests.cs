using VerseDataGateway.Core;
using VerseDataGateway.Windows;

namespace VerseDataGateway.Tests;

public sealed class RemoteUploadConsentTests
{
    private static GatewayOptions Enabled => new()
    {
        RemoteEnabled = true, Endpoint = "wss://receiver.example/telemetry",
        Fields = ["vehicle.state.name"]
    };

    [Fact]
    public void EnablementAndExplicitReenablementRequireApproval()
    {
        var enabled = Enabled;
        Assert.True(RemoteUploadConsent.RequiresApproval(enabled with { RemoteEnabled = false }, enabled));
        Assert.True(RemoteUploadConsent.RequiresApproval(enabled, enabled, explicitlyEnabled: true));
        Assert.True(RemoteUploadConsent.RequiresApproval(new GatewayOptions(), new GatewayOptions { RemoteEnabled = true }));
        Assert.False(RemoteUploadConsent.RequiresApproval(enabled, enabled with { RemoteEnabled = false }, explicitlyEnabled: true));
    }

    [Theory]
    [InlineData("wss://other.example/telemetry", true)]
    [InlineData("wss://receiver.example:8443/telemetry", true)]
    [InlineData("wss://receiver.example/other", true)]
    [InlineData("wss://receiver.example/Telemetry", true)]
    [InlineData("wss://RECEIVER.example:443/telemetry", false)]
    public void ComparesTheFullNormalizedDestination(string endpoint, bool required)
    {
        Assert.Equal(required, RemoteUploadConsent.RequiresApproval(Enabled, Enabled with { Endpoint = endpoint }));
    }

    [Fact]
    public void OnlyExpandedFieldSharingRequiresApproval()
    {
        var previous = Enabled with { Fields = ["vehicle.state.name", "actor.state.uec_balance"] };
        Assert.True(RemoteUploadConsent.RequiresApproval(previous,
            previous with { Fields = ["vehicle.state.name", "vehicle.state.flight.instruments.speed"] }));
        Assert.False(RemoteUploadConsent.RequiresApproval(previous, previous with { Fields = ["vehicle.state.name"] }));
        Assert.False(RemoteUploadConsent.RequiresApproval(previous, previous with { Fields = [] }));
        Assert.False(RemoteUploadConsent.RequiresApproval(previous,
            previous with { Fields = ["actor.state.uec_balance", "vehicle.state.name"] }));
    }

    [Fact]
    public void CompletingIncompleteRemoteSettingsRequiresApproval()
    {
        var incomplete = new GatewayOptions { RemoteEnabled = true };
        Assert.True(RemoteUploadConsent.RequiresApproval(incomplete, incomplete with { Endpoint = Enabled.Endpoint }));
        Assert.True(RemoteUploadConsent.RequiresApproval(incomplete, incomplete with { Fields = Enabled.Fields }));
        Assert.False(RemoteUploadConsent.RequiresApproval(incomplete, incomplete));
    }

    [Fact]
    public void UnchangedLegacyAndUnrelatedSettingsDoNotRequireApproval()
    {
        var previous = SettingsStore.DeserializeSettings(
            """{"endpoint":"wss://receiver.example/telemetry","fields":["vehicle.state.name"]}""");
        Assert.True(previous.RemoteEnabled);
        Assert.False(RemoteUploadConsent.RequiresApproval(previous, previous));
        Assert.False(RemoteUploadConsent.RequiresApproval(previous,
            previous with { AutoStartCollection = true, IntervalSeconds = 10, UsageStatisticsEnabled = false }));
        var disabled = new GatewayOptions();
        Assert.False(RemoteUploadConsent.RequiresApproval(disabled,
            disabled with { Endpoint = Enabled.Endpoint, Fields = Enabled.Fields }));
    }
}
