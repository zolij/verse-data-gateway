using Grpc.Core;
using Sc.Game.Telemetry.V1;

namespace VerseDataGateway.TelemetryMock;

internal sealed class MockAuthorization(string passphrase)
{
    public void Check(ServerCallContext context)
    {
        if (passphrase.Length == 0) return;
        var headers = context.RequestHeaders.Where(entry => entry.Key == "authorization").Take(2).ToArray();
        if (headers.Length != 1 || !string.Equals(headers[0].Value, "Bearer " + passphrase, StringComparison.Ordinal))
            throw new RpcException(new Status(StatusCode.Unauthenticated, "Mock telemetry authentication failed."));
    }
}

internal sealed class MockTelemetryService(MockState state, MockAuthorization authorization) : GameTelemetryService.GameTelemetryServiceBase
{
    public override async Task TelemetryStream(TelemetryStreamRequest request,
        IServerStreamWriter<TelemetryStreamResponse> responseStream, ServerCallContext context)
    {
        authorization.Check(context);
        using var subscription = state.Subscribe();
        using var timer = new PeriodicTimer(TimeSpan.FromMilliseconds(52));
        try
        {
            do
            {
                var frame = state.FrameWithEvents(subscription);
                if (subscription.Events.Completion.IsCompleted)
                    await subscription.Events.Completion;
                await responseStream.WriteAsync(frame, context.CancellationToken);
            } while (await timer.WaitForNextTickAsync(context.CancellationToken));
        }
        catch (OperationCanceledException) when (context.CancellationToken.IsCancellationRequested) { }
    }

    public override Task<ListTriggerableActionsResponse> ListTriggerableActions(
        ListTriggerableActionsRequest request, ServerCallContext context)
    {
        authorization.Check(context);
        return Task.FromResult(ActionCatalog.List());
    }

    public override Task<TriggerGameActionResponse> TriggerGameAction(
        TriggerGameActionRequest request, ServerCallContext context)
    {
        authorization.Check(context);
        return Task.FromResult(state.Trigger(request));
    }
}
