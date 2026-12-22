using System.Text.Json.Nodes;
using System.Text.Json.Serialization;
using Sc.Game.Telemetry.V1;

namespace VerseDataGateway.Core;

public sealed record MfdFieldValue(JsonNode? Value, DateTimeOffset UpdatedAt, bool LastKnown, double AgeMs);

public sealed record MfdSnapshot(
    Guid SessionId, Guid StreamId, long Sequence, string ConnectionStatus,
    DateTimeOffset PublishedAt, DateTimeOffset? LastFrameAt, double? LastFrameAgeMs,
    IReadOnlyList<string> SelectedFields, IReadOnlyDictionary<string, MfdFieldValue> Fields)
{
    public string Type => "mfd.snapshot";
    public int SchemaVersion => 1;
    public long EventsDropped { get; init; }
    public IReadOnlyList<TelemetryEvent> Events { get; init; } = [];
    public IReadOnlyList<TelemetryEvent> PageEvents { get; init; } = [];
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? LightAmplificationContext { get; init; }
}

public sealed class MfdSnapshotStore
{
    public const int MaxMessageBytes = 1024 * 1024;
    public const int MaxClients = 8;
    public const int MaxEvents = 100;

    private readonly object gate = new();
    private readonly TelemetryField[] fields;
    private readonly TimeProvider clock;
    private readonly Guid sessionId = Guid.NewGuid();
    private Guid streamId = Guid.NewGuid();
    private sealed record StoredValue(JsonNode? Value, DateTimeOffset UpdatedAt, bool LastKnown, long Timestamp);
    private readonly Dictionary<string, StoredValue> snapshot = [];
    private readonly TrackedContractState contract = new();
    internal GameTelemetryAuthenticationState GameAuthentication { get; } = new();
    private string connectionStatus = "disconnected";
    private DateTimeOffset? lastFrameAt;
    private long? lastFrameTimestamp;
    private long sequence;
    private readonly Queue<TelemetryEvent> events = new();
    private readonly Dictionary<string, TelemetryEvent> pageEvents = new(StringComparer.Ordinal);
    private long eventsDropped;
    private long eventSequence;
    private string? lightAmplificationContext;
    private readonly bool trackLightAmplificationContext;

    public MfdSnapshotStore(IEnumerable<string> selected, TimeProvider? clock = null)
    {
        fields = selected.Select(path => FieldCatalog.All[path]).ToArray();
        trackLightAmplificationContext = fields.Any(field => field.Path == "turret.light_amplification") &&
            fields.Any(field => field.Path == "vehicle.state.flight.settings.flight_light_amplification");
        this.clock = clock ?? TimeProvider.System;
    }

    public IReadOnlyList<string> SelectedFields => fields.Select(item => item.Path).ToArray();

    public void StartStream()
    {
        lock (gate)
        {
            streamId = Guid.NewGuid();
            snapshot.Clear();
            contract.Reset();
            events.Clear();
            pageEvents.Clear();
            eventsDropped = 0;
            eventSequence = 0;
            lastFrameAt = null;
            lastFrameTimestamp = null;
            lightAmplificationContext = null;
            connectionStatus = "connected";
            sequence++;
        }
    }

    public void SetPaused()
    {
        lock (gate)
        {
            snapshot.Clear();
            contract.Reset();
            events.Clear();
            pageEvents.Clear();
            eventsDropped = 0;
            eventSequence = 0;
            lastFrameAt = null;
            lastFrameTimestamp = null;
            lightAmplificationContext = null;
            connectionStatus = "paused";
            streamId = Guid.NewGuid();
            sequence++;
        }
    }

    public void Disconnected()
    {
        lock (gate)
        {
            connectionStatus = "disconnected";
            lightAmplificationContext = null;
            contract.Reset();
            foreach (var path in snapshot.Keys.ToArray())
                snapshot[path] = snapshot[path] with { LastKnown = true };
            sequence++;
        }
    }

    public void Ingest(TelemetryStreamResponse frame) => Ingest(frame, (TelemetryWirePresence?)null);

    public void Ingest(TelemetryStreamResponse frame, ReadOnlyMemory<byte> payload) =>
        Ingest(frame, TelemetryWirePresence.Parse(payload));

    private void Ingest(TelemetryStreamResponse frame, TelemetryWirePresence? presence)
    {
        lock (gate)
        {
            var now = clock.GetUtcNow();
            var timestamp = clock.GetTimestamp();
            lastFrameAt = now;
            lastFrameTimestamp = timestamp;
            connectionStatus = "connected";
            if (trackLightAmplificationContext)
                lightAmplificationContext = frame.Turret is not null ? "turret" :
                    frame.Vehicle?.State?.Flight?.Settings is not null ? "cockpit" : "unavailable";
            var contractUpdate = contract.Observe(frame);
            if (contractUpdate == ContractDetailsUpdate.Clear)
                foreach (var path in snapshot.Keys.Where(p => p.StartsWith(TrackedContractState.Prefix, StringComparison.Ordinal)).ToArray())
                    snapshot.Remove(path);
            foreach (var section in TelemetryStreamResponse.Descriptor.Fields.InFieldNumberOrder())
            {
                if (!section.Accessor.HasValue(frame))
                    continue;
                var prefix = section.Name + ".";
                if (section.Name == "events")
                {
                    const string path = "events.events.type";
                    if (fields.Any(field => field.Path == path))
                    {
                        foreach (var item in frame.Events.Events)
                        {
                            if (events.Count == MaxEvents)
                            {
                                events.Dequeue();
                                eventsDropped++;
                            }
                            var received = new TelemetryEvent(++eventSequence, now, FieldCatalog.EventType(item));
                            events.Enqueue(received);
                            if (MfdProfile.TriggerEvents.Contains(received.Type, StringComparer.Ordinal))
                                pageEvents[received.Type] = received;
                        }
                        if (frame.Events.Events.Count > 0 || !snapshot.ContainsKey(path))
                            snapshot[path] = new(new JsonArray(events.Select(value => JsonValue.Create(value.Type)).ToArray()),
                                now, false, timestamp);
                    }
                    continue;
                }
                foreach (var path in snapshot.Keys.Where(p => p.StartsWith(prefix, StringComparison.Ordinal)).ToArray())
                {
                    if (path.StartsWith(TrackedContractState.DetailsPrefix, StringComparison.Ordinal) &&
                        contractUpdate is ContractDetailsUpdate.Retain or ContractDetailsUpdate.Pending)
                        snapshot[path] = snapshot[path] with { LastKnown = contractUpdate == ContractDetailsUpdate.Pending };
                    else
                        snapshot.Remove(path);
                }
                foreach (var field in fields.Where(f => f.Path.StartsWith(prefix, StringComparison.Ordinal)))
                {
                    if (contractUpdate == ContractDetailsUpdate.Clear &&
                        field.Path.StartsWith(TrackedContractState.Prefix, StringComparison.Ordinal))
                        continue;
                    if (field.Path.StartsWith(TrackedContractState.DetailsPrefix, StringComparison.Ordinal) &&
                        contractUpdate is ContractDetailsUpdate.Retain or ContractDetailsUpdate.Pending)
                        continue;
                    var (value, invalid) = presence is null
                        ? FieldCatalog.Read(frame, field) : FieldCatalog.Read(frame, field, presence);
                    if (value is not null || invalid > 0)
                        snapshot[field.Path] = new(value, now, false, timestamp);
                }
            }
            if (frame.Actor?.State?.Locomotion == ActorLocomotionState.OnFoot ||
                frame.Events?.Events.Any(e => e.Type == GameEvent.Types.GameEventType.ActorLeaveSeat) == true)
            {
                if (trackLightAmplificationContext) lightAmplificationContext = "unavailable";
                foreach (var path in snapshot.Keys.Where(p => p.StartsWith("vehicle.", StringComparison.Ordinal)).ToArray())
                    snapshot[path] = snapshot[path] with { LastKnown = true };
            }
            sequence++;
        }
    }

    public MfdSnapshot Current()
    {
        lock (gate)
        {
            var now = clock.GetUtcNow();
            var timestamp = clock.GetTimestamp();
            var copy = snapshot.ToDictionary(
                pair => pair.Key,
                pair => new MfdFieldValue(pair.Value.Value?.DeepClone(), pair.Value.UpdatedAt, pair.Value.LastKnown,
                    Math.Max(0, clock.GetElapsedTime(pair.Value.Timestamp, timestamp).TotalMilliseconds)),
                StringComparer.Ordinal);
            var frameAge = lastFrameTimestamp is { } last
                ? Math.Max(0, clock.GetElapsedTime(last, timestamp).TotalMilliseconds)
                : (double?)null;
            return new(sessionId, streamId, sequence, connectionStatus, now, lastFrameAt, frameAge,
                fields.Select(field => field.Path).ToArray(), copy)
            {
                EventsDropped = eventsDropped, Events = [.. events],
                PageEvents = pageEvents.Values.OrderBy(item => item.Sequence).ToArray(),
                LightAmplificationContext = lightAmplificationContext
            };
        }
    }
}
