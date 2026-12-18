using VerseDataGateway.TelemetryMock;
using VerseDataGateway.Core;

if (args.Length > 1 || (args.Length == 1 &&
    (!int.TryParse(args[0], out var parsed) || parsed is < 1024 or > 65535)))
{
    Console.Error.WriteLine("Usage: TelemetryMock [port (1024-65535)]");
    return 1;
}

var port = args.Length == 0 ? GatewayOptions.DefaultGamePort : int.Parse(args[0]);
var passphrase = Environment.GetEnvironmentVariable("VERSE_DATA_GATEWAY_GAME_PASSPHRASE") ?? "";
try { GameTelemetryAuthorization.Validate(passphrase); }
catch (ArgumentException ex)
{
    Console.Error.WriteLine($"Invalid mock passphrase: {ex.Message}");
    return 1;
}
await using var app = MockHost.Build(port, passphrase);
try { await app.StartAsync(); }
catch (IOException ex)
{
    Console.Error.WriteLine($"Unable to start the mock server: {ex.Message}");
    return 1;
}
Console.WriteLine($"Synthetic game telemetry mock on 127.0.0.1:{port}. Stop with Ctrl+C.");
Console.WriteLine(passphrase.Length == 0 ? "Mock authentication is disabled." : "Mock authentication is required.");
Console.WriteLine(MockConsole.Help);
var state = app.Services.GetRequiredService<MockState>();
_ = Task.Run(() => MockConsole.RunAsync(state, app.Lifetime.ApplicationStopping));
await app.WaitForShutdownAsync();
return 0;
