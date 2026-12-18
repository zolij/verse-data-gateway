using Google.Protobuf;
using Grpc.Core;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;
using Microsoft.AspNetCore.Server.Kestrel.Core;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Sc.Game.Telemetry.V1;
using System.Net;
using System.Text.Json;
using VerseDataGateway.Core;
using VerseDataGateway.TelemetryDebug;

namespace VerseDataGateway.Tests;

public sealed class TelemetryDebugTests
{
    [Fact]
    public void DisplaysWirePresenceAndExplicitDefaultValues()
    {
        byte[] payload = [0x32, 0x04, 0x12, 0x02, 0x08, 0x00];
        var view = new TelemetryDebugView();
        view.Ingest(TelemetryStreamResponse.Parser.ParseFrom(payload), payload);
        var output = view.Render(DateTimeOffset.UtcNow);

        Assert.Contains("locomotion=ACTOR_LOCOMOTION_STATE_UNSPECIFIED (0)", output);
        Assert.Contains("crew_role=<omitted>", output);
        Assert.Contains("vitals=<omitted>", output);
        Assert.Contains("[vehicle] waiting", output);
    }

    [Fact]
    public void PreservesRawNumbersListsAndStrings()
    {
        var frame = new TelemetryStreamResponse
        {
            Vehicle = new() { State = new()
            {
                Name = "Ship \"A\"",
                Flight = new() { Instruments = new() { Speed = float.MaxValue } },
                Shields = new() { Faces = { 0.25f, 0.75f } }
            } },
            Actor = new() { State = new() { UecBalance = 9007199254740993 } }
        };
        var payload = frame.ToByteArray();
        var view = new TelemetryDebugView();
        view.Ingest(TelemetryStreamResponse.Parser.ParseFrom(payload), payload);
        var output = view.Render(DateTimeOffset.UtcNow);

        Assert.Contains("name=" + JsonSerializer.Serialize("Ship \"A\""), output);
        Assert.Contains("speed=3.4028235E+38", output);
        Assert.Contains("faces=[0.25, 0.75]", output);
        Assert.Contains("uec_balance=9007199254740993", output);
    }

    [Fact]
    public void RetainsOtherSectionsUntilStreamIsCleared()
    {
        var view = new TelemetryDebugView();
        var actor = new TelemetryStreamResponse { Actor = new() { Vitals = new() { HeartRate = 72 } } };
        var vehicle = new TelemetryStreamResponse { Vehicle = new() { State = new() { Name = "Ship" } } };
        view.Ingest(actor, actor.ToByteArray());
        view.Ingest(vehicle, vehicle.ToByteArray());
        var output = view.Render(DateTimeOffset.UtcNow);
        Assert.Contains("heart_rate=72", output);
        Assert.Contains("name=\"Ship\"", output);

        output = view.Render(DateTimeOffset.UtcNow, "actor");
        Assert.Contains("heart_rate=72", output);
        Assert.DoesNotContain("[vehicle]", output);

        view.Clear();
        output = view.Render(DateTimeOffset.UtcNow);
        Assert.DoesNotContain("heart_rate=72", output);
        Assert.Contains("[actor] waiting", output);
        Assert.Contains("[vehicle] waiting", output);
    }

    [Fact]
    public async Task ReadsDirectlyFromGameStream()
    {
        using var stop = new CancellationTokenSource(TimeSpan.FromSeconds(10));
        var builder = WebApplication.CreateSlimBuilder();
        builder.Logging.ClearProviders();
        builder.WebHost.ConfigureKestrel(options => options.Listen(IPAddress.Loopback, 0,
            listen => listen.Protocols = HttpProtocols.Http2));
        builder.Services.AddGrpc();
        var game = new DebugGame();
        builder.Services.AddSingleton(game);
        await using var app = builder.Build();
        app.MapGrpcService<DebugGame>();
        await app.StartAsync(stop.Token);
        var addresses = app.Services.GetRequiredService<IServer>().Features.Get<IServerAddressesFeature>()!;
        var port = new Uri(Assert.Single(addresses.Addresses)).Port;
        var view = new TelemetryDebugView();
        var received = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var reader = new GameTelemetryReader(port, "synthetic-game-passphrase");
        var task = reader.RunAsync([], view.SetStatus, stop.Token, view.Clear, view.Clear, (frame, payload) =>
        {
            view.Ingest(frame, payload);
            received.TrySetResult();
        });
        try
        {
            await received.Task.WaitAsync(stop.Token);
            Assert.Contains("heart_rate=72", view.Render(DateTimeOffset.UtcNow));
            Assert.Equal("Bearer synthetic-game-passphrase", game.Authorization);
        }
        finally
        {
            await stop.CancelAsync();
            try { await task; }
            catch (OperationCanceledException) when (stop.IsCancellationRequested) { }
        }
    }

    [Fact]
    public async Task ReportsGameAuthenticationFailure()
    {
        using var stop = new CancellationTokenSource(TimeSpan.FromSeconds(10));
        var builder = WebApplication.CreateSlimBuilder();
        builder.Logging.ClearProviders();
        builder.WebHost.ConfigureKestrel(options => options.Listen(IPAddress.Loopback, 0,
            listen => listen.Protocols = HttpProtocols.Http2));
        builder.Services.AddGrpc();
        var game = new DebugGame { RequireAuthorization = true };
        builder.Services.AddSingleton(game);
        await using var app = builder.Build();
        app.MapGrpcService<DebugGame>();
        await app.StartAsync(stop.Token);
        var addresses = app.Services.GetRequiredService<IServer>().Features.Get<IServerAddressesFeature>()!;
        var port = new Uri(Assert.Single(addresses.Addresses)).Port;
        var failure = new TaskCompletionSource<string>(TaskCreationOptions.RunContinuationsAsynchronously);
        var reader = new GameTelemetryReader(port, "wrong-passphrase");
        var disconnected = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var task = reader.RunAsync([], status =>
        {
            if (status.Contains("authentication failed")) failure.TrySetResult(status);
        }, stop.Token, () => disconnected.TrySetResult());
        try
        {
            Assert.Contains("check the telemetry passphrase", await failure.Task.WaitAsync(stop.Token));
            await disconnected.Task.WaitAsync(stop.Token);
            await Assert.ThrowsAsync<TimeoutException>(() => game.SecondAttempt.Task.WaitAsync(TimeSpan.FromSeconds(2.5)));
            Assert.False(task.IsCompleted);

            var received = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            var replacement = new GameTelemetryReader(port, "synthetic-game-passphrase").RunAsync([],
                status => { if (status == "Game connected") received.TrySetResult(); }, stop.Token);
            await received.Task.WaitAsync(stop.Token);
            await stop.CancelAsync();
            try { await replacement; }
            catch (OperationCanceledException) when (stop.IsCancellationRequested) { }
        }
        finally
        {
            await stop.CancelAsync();
            try { await task; }
            catch (OperationCanceledException) when (stop.IsCancellationRequested) { }
        }
    }

    [Fact]
    public void RepeatedFrameWarningUsesMonotonicTimeAndClearsOnProgressOrMissingHeader()
    {
        var clock = new SequenceClock();
        var monitor = new FrameSequenceMonitor(clock);
        Assert.False(monitor.IsRepeating(10));
        clock.Advance(TimeSpan.FromMilliseconds(4999));
        Assert.False(monitor.IsRepeating(10));
        clock.Advance(TimeSpan.FromMilliseconds(1));
        Assert.True(monitor.IsRepeating(10));
        Assert.False(monitor.IsRepeating(11));
        clock.Advance(TimeSpan.FromSeconds(5));
        Assert.True(monitor.IsRepeating(11));
        Assert.False(monitor.IsRepeating(null));
        clock.Advance(TimeSpan.FromSeconds(30));
        Assert.False(monitor.IsRepeating(11));
        Assert.False(monitor.IsRepeating(9));
    }

    [Fact]
    public async Task ReaderReportsRepeatingFrameAndRecovery()
    {
        using var stop = new CancellationTokenSource(TimeSpan.FromSeconds(10));
        var builder = WebApplication.CreateSlimBuilder();
        builder.Logging.ClearProviders();
        builder.WebHost.ConfigureKestrel(options => options.Listen(IPAddress.Loopback, 0,
            listen => listen.Protocols = HttpProtocols.Http2));
        builder.Services.AddGrpc();
        var frames = System.Threading.Channels.Channel.CreateUnbounded<ulong?>();
        builder.Services.AddSingleton(new DebugGame { Frames = frames });
        await using var app = builder.Build();
        app.MapGrpcService<DebugGame>();
        await app.StartAsync(stop.Token);
        var addresses = app.Services.GetRequiredService<IServer>().Features.Get<IServerAddressesFeature>()!;
        var port = new Uri(Assert.Single(addresses.Addresses)).Port;
        var clock = new SequenceClock();
        var first = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var warning = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var recovered = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var reader = new GameTelemetryReader(port, clock: clock);
        var task = reader.RunAsync([], status =>
        {
            if (status.Contains("repeating")) warning.TrySetResult();
            if (status == "Game connected")
            {
                if (warning.Task.IsCompleted) recovered.TrySetResult();
                else first.TrySetResult();
            }
        }, stop.Token);
        try
        {
            await frames.Writer.WriteAsync(10, stop.Token);
            await first.Task.WaitAsync(stop.Token);
            clock.Advance(TimeSpan.FromSeconds(5));
            await frames.Writer.WriteAsync(10, stop.Token);
            await warning.Task.WaitAsync(stop.Token);
            await frames.Writer.WriteAsync(11, stop.Token);
            await recovered.Task.WaitAsync(stop.Token);
        }
        finally
        {
            await stop.CancelAsync();
            try { await task; }
            catch (OperationCanceledException) when (stop.IsCancellationRequested) { }
        }
    }

    private sealed class SequenceClock : TimeProvider
    {
        private long timestamp;
        public override long TimestampFrequency => TimeSpan.TicksPerSecond;
        public override long GetTimestamp() => timestamp;
        public void Advance(TimeSpan value) => timestamp += value.Ticks;
    }

    public sealed class DebugGame : GameTelemetryService.GameTelemetryServiceBase
    {
        public string? Authorization { get; private set; }
        public bool RequireAuthorization { get; init; }
        public System.Threading.Channels.Channel<ulong?>? Frames { get; init; }
        public TaskCompletionSource SecondAttempt { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        private int attempts;

        public override async Task TelemetryStream(TelemetryStreamRequest request,
            IServerStreamWriter<TelemetryStreamResponse> responseStream, ServerCallContext context)
        {
            if (Interlocked.Increment(ref attempts) > 1) SecondAttempt.TrySetResult();
            Authorization = context.RequestHeaders.FirstOrDefault(header => header.Key == "authorization")?.Value;
            if (RequireAuthorization && Authorization != "Bearer synthetic-game-passphrase")
                throw new RpcException(new Status(StatusCode.Unauthenticated, "Authentication failed"));
            if (Frames is not null)
            {
                await foreach (var sequence in Frames.Reader.ReadAllAsync(context.CancellationToken))
                    await responseStream.WriteAsync(new() { Header = sequence is null ? null : new() { Sequence = sequence.Value } });
                return;
            }
            await responseStream.WriteAsync(new() { Actor = new() { Vitals = new() { HeartRate = 72 } } });
            try { await Task.Delay(Timeout.Infinite, context.CancellationToken); }
            catch (OperationCanceledException) when (context.CancellationToken.IsCancellationRequested) { }
        }
    }
}
