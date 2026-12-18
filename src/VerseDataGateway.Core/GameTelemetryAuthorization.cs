using Grpc.Core;

namespace VerseDataGateway.Core;

public static class GameTelemetryAuthorization
{
    public const int MaxPassphraseLength = 512;

    public static Metadata? CreateHeaders(string passphrase)
    {
        Validate(passphrase);
        if (passphrase.Length == 0) return null;
        var headers = new Metadata();
        headers.Add("authorization", "Bearer " + passphrase);
        return headers;
    }

    public static void Validate(string passphrase)
    {
        ArgumentNullException.ThrowIfNull(passphrase);
        if (passphrase.Length > MaxPassphraseLength ||
            passphrase.Any(character => !char.IsAscii(character) || char.IsControl(character)))
            throw new ArgumentException(
                $"Game telemetry passphrase must contain at most {MaxPassphraseLength} printable ASCII characters.");
    }
}

internal sealed class GameTelemetryAuthenticationState
{
    private readonly object gate = new();
    private bool rejected;

    internal void Reject()
    {
        lock (gate) rejected = true;
    }

    internal void ThrowIfRejected()
    {
        lock (gate)
            if (rejected) throw new GameTelemetryAuthenticationRejectedException();
    }

    internal T StartCall<T>(Func<T> start)
    {
        lock (gate)
        {
            if (rejected) throw new GameTelemetryAuthenticationRejectedException();
            return start();
        }
    }
}

internal sealed class GameTelemetryAuthenticationRejectedException : Exception;
