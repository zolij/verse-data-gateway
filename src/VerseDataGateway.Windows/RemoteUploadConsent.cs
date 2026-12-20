using VerseDataGateway.Core;

namespace VerseDataGateway.Windows;

internal static class RemoteUploadConsent
{
    internal const string DataNotice =
        "Selected game data may include player and vehicle names, locations, contract details, shard and game identifiers, " +
        "vehicle state, actor vitals and events. Selected values are sent as latest snapshots, with numeric window statistics " +
        "and event types where applicable. Availability depends on the game.";

    internal const string MetadataNotice =
        "Every telemetry batch also includes application/schema versions, generated session/stream/batch IDs, sequence numbers, " +
        "UTC window and receive timestamps, received-frame counts and loss counters. These technical metadata are not controlled " +
        "by the field checkboxes. The API key is sent to the receiver for authentication. The receiver and its hosting/network " +
        "providers can see network metadata such as your source IP address. The local game passphrase is not forwarded.";

    internal const string DirectionNotice =
        "Game-data sharing is one-way: game > gateway > remote receiver. The remote receiver cannot send instructions to the game " +
        "or trigger game actions through this connection. Delivery acknowledgements, errors/rate limits and WebSocket ping/pong " +
        "are protocol responses, not game commands. Paired local MFD controls are a separate feature.";

    internal const string TrustNotice =
        "WARNING: Send only to a receiver whose operator you trust. WSS encrypts traffic in transit, but the receiver can read, " +
        "store and share received data. Its operator controls retention, access and further use. Already sent data cannot be recalled.";

    internal static bool RequiresApproval(GatewayOptions previous, GatewayOptions next, bool explicitlyEnabled = false)
    {
        if (!next.RemoteEnabled) return false;
        return explicitlyEnabled || !previous.RemoteEnabled ||
            NormalizeEndpoint(previous.Endpoint) != NormalizeEndpoint(next.Endpoint) ||
            !next.Fields.IsSubsetOf(previous.Fields);
    }

    private static string NormalizeEndpoint(string endpoint) =>
        endpoint.Length == 0 ? "" : new Uri(endpoint, UriKind.Absolute).AbsoluteUri;
}
