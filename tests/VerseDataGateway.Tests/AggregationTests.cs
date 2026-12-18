using Google.Protobuf;
using Sc.Game.Telemetry.V1;
using VerseDataGateway.Core;

namespace VerseDataGateway.Tests;

public sealed class AggregationTests
{
    private const string Speed = "vehicle.state.flight.instruments.speed";
    private static TelemetryStreamResponse Vehicle(float speed) => new()
    {
        Vehicle = new() { State = new() { Name = "Private name", Flight = new() { Instruments = new() { Speed = speed } } } }
    };

    [Fact]
    public void FiltersBeforeAggregatingAndCountsZero()
    {
        var store = new TelemetryAggregator([Speed], Guid.NewGuid());
        store.Ingest(Vehicle(0));
        store.Ingest(Vehicle(20));
        var batch = Assert.IsType<TelemetryBatch>(store.CloseWindow(0));
        Assert.Single(batch.Snapshot);
        Assert.Equal(2, batch.Statistics[Speed].Count);
        Assert.Equal(10, batch.Statistics[Speed].Mean);
        Assert.Equal(0, batch.Statistics[Speed].Min);
        Assert.Equal(20, batch.Statistics[Speed].Max);
        Assert.DoesNotContain("Private name", System.Text.Encoding.UTF8.GetString(WireJson.Serialize(batch)));
        Assert.Null(store.CloseWindow(0));
    }

    [Fact]
    public void ExcludesSentinelsAndPreservesInt64AndFalse()
    {
        var fields = new[] { Speed, "actor.state.uec_balance", "vehicle.state.lights_enabled" };
        var store = new TelemetryAggregator(fields, Guid.NewGuid());
        store.Ingest(Vehicle(float.MaxValue));
        store.Ingest(Vehicle(float.NaN));
        store.Ingest(new() { Actor = new() { State = new() { UecBalance = long.MaxValue } } });
        var batch = Assert.IsType<TelemetryBatch>(store.CloseWindow(0));
        Assert.Equal(2, batch.Statistics[Speed].InvalidCount);
        Assert.Equal(0, batch.Statistics[Speed].Count);
        Assert.Equal(long.MaxValue.ToString(), batch.Snapshot["actor.state.uec_balance"].Value!.GetValue<string>());
        Assert.False(batch.Snapshot["vehicle.state.lights_enabled"].Value!.GetValue<bool>());
    }

    [Fact]
    public void OptionalAbsenceReplacesSectionAndReconnectClearsState()
    {
        const string gear = "vehicle.state.flight.state.gear";
        var store = new TelemetryAggregator([gear], Guid.NewGuid());
        var frame = new TelemetryStreamResponse
        {
            Vehicle = new() { State = new() { Flight = new() { State = new() { Gear = VehicleComponentDeploymentState.Deployed } } } }
        };
        store.Ingest(frame);
        Assert.Single(store.CloseWindow(0)!.Snapshot);
        frame.Vehicle.State.Flight.State.ClearGear();
        store.Ingest(frame);
        Assert.Null(store.CloseWindow(0));
        store.StartStream();
        store.Ingest(new() { Actor = new() });
        Assert.Null(store.CloseWindow(0));
    }

    [Fact]
    public void RetainsDuplicateEventsAndReportsOverflow()
    {
        var store = new TelemetryAggregator(["events.events.type"], Guid.NewGuid());
        var frame = new TelemetryStreamResponse { Events = new() };
        for (var i = 0; i < TelemetryAggregator.MaxEvents + 1; i++)
            frame.Events.Events.Add(new GameEvent { Type = GameEvent.Types.GameEventType.ActorLeaveSeat });
        store.Ingest(frame);
        var batch = store.CloseWindow(0)!;
        Assert.Equal(TelemetryAggregator.MaxEvents, batch.Events.Count);
        Assert.Equal(1, batch.Loss.EventsDropped);
        Assert.Equal(2, batch.Events[0].Sequence);
    }

    [Fact]
    public void RepeatedLeavesDoNotIncludeSiblingNamesAndUnknownWireFieldsAreIgnored()
    {
        var store = new TelemetryAggregator(["weapons.weapons.is_powered"], Guid.NewGuid());
        var frame = new TelemetryStreamResponse { Weapons = new() };
        frame.Weapons.Weapons.Add(new WeaponState { Name = "Secret", IsPowered = true });
        var bytes = frame.ToByteArray().Concat(new byte[] { 0x98, 0x06, 0x01 }).ToArray();
        store.Ingest(TelemetryStreamResponse.Parser.ParseFrom(bytes));
        var batch = store.CloseWindow(0)!;
        Assert.Equal("[true]", batch.Snapshot["weapons.weapons.is_powered"].Value!.ToJsonString());
        Assert.Empty(batch.Statistics);
        Assert.DoesNotContain("Secret", System.Text.Encoding.UTF8.GetString(WireJson.Serialize(batch)));
    }

    [Fact]
    public void ContractDetailsPersistPerRevisionAndClearForBothDestinations()
    {
        const string title = "actor.state.tracked_contract.details.title";
        const string count = "actor.state.tracked_contract.details.objectives_completed";
        var mfd = new MfdSnapshotStore([title, count]);
        var remote = new TelemetryAggregator([title, count], Guid.NewGuid());

        static TelemetryStreamResponse Frame(uint revision, ContractDetails? details) => new()
        {
            Actor = new() { State = new() { TrackedContract = new() { Revision = revision, Details = details } } }
        };
        void Ingest(TelemetryStreamResponse frame)
        {
            var payload = frame.ToByteArray();
            mfd.Ingest(TelemetryStreamResponse.Parser.ParseFrom(payload), payload);
            remote.Ingest(frame);
        }

        Ingest(Frame(1, new() { Title = "First", ObjectivesCompleted = 2, GiverName = "not selected" }));
        var firstMfd = mfd.Current().Fields[title];
        var firstRemote = remote.CloseWindow(0)!.Snapshot[title];
        Ingest(Frame(1, null));
        Assert.Equal("First", mfd.Current().Fields[title].Value!.GetValue<string>());
        Assert.Equal(2u, mfd.Current().Fields[count].Value!.GetValue<uint>());
        Assert.Equal(firstMfd.UpdatedAt, mfd.Current().Fields[title].UpdatedAt);
        var retained = remote.CloseWindow(0)!;
        Assert.Equal(firstRemote.UpdatedAt, retained.Snapshot[title].UpdatedAt);
        Assert.Empty(retained.Statistics);
        Assert.False(retained.Snapshot[title].LastKnown);

        Ingest(Frame(2, null));
        Assert.True(mfd.Current().Fields[title].LastKnown);
        Assert.True(remote.CloseWindow(0)!.Snapshot[title].LastKnown);
        Ingest(Frame(2, new() { Title = "Second", ObjectivesCompleted = 3 }));
        Assert.Equal("Second", mfd.Current().Fields[title].Value!.GetValue<string>());
        Assert.False(mfd.Current().Fields[title].LastKnown);
        Assert.Equal("Second", remote.CloseWindow(0)!.Snapshot[title].Value!.GetValue<string>());

        Ingest(new() { Actor = new() { State = new() } });
        Assert.Empty(mfd.Current().Fields);
        Assert.Empty(remote.CloseWindow(0)!.Snapshot);
        Ingest(Frame(3, null));
        Assert.Empty(mfd.Current().Fields);
        Assert.Null(remote.CloseWindow(0));
        Ingest(Frame(3, new() { Title = "Third" }));
        remote.CloseWindow(0);
        Ingest(new());
        Assert.Empty(mfd.Current().Fields);
        Assert.Empty(remote.CloseWindow(0)!.Snapshot);

        Ingest(Frame(4, new() { Title = "Fourth" }));
        mfd.StartStream();
        remote.StartStream();
        Ingest(Frame(4, null));
        Assert.Empty(mfd.Current().Fields);
        Assert.Null(remote.CloseWindow(0));
    }

    [Fact]
    public void ContractRevisionZeroClearsSelectedDetails()
    {
        const string title = "actor.state.tracked_contract.details.title";
        var mfd = new MfdSnapshotStore([title]);
        var remote = new TelemetryAggregator([title], Guid.NewGuid());
        var frame = new TelemetryStreamResponse
        {
            Actor = new() { State = new() { TrackedContract = new()
                { Revision = 1, Details = new() { Title = "Tracked" } } } }
        };
        mfd.Ingest(frame);
        remote.Ingest(frame);
        remote.CloseWindow(0);
        frame.Actor.State.TrackedContract.Revision = 0;
        mfd.Ingest(frame);
        remote.Ingest(frame);
        Assert.Empty(mfd.Current().Fields);
        Assert.Empty(remote.CloseWindow(0)!.Snapshot);
    }

    [Fact]
    public void ContractReplacementSignalsRemovalOfTheOnlySelectedOptionalField()
    {
        const string objective = "actor.state.tracked_contract.details.current_objective.text";
        var remote = new TelemetryAggregator([objective], Guid.NewGuid());
        var tracked = new ActorContract
        {
            Revision = 1,
            Details = new() { CurrentObjective = new() { Text = "Deliver cargo" } }
        };
        var frame = new TelemetryStreamResponse { Actor = new() { State = new() { TrackedContract = tracked } } };
        remote.Ingest(frame);
        Assert.Equal("Deliver cargo", remote.CloseWindow(0)!.Snapshot[objective].Value!.GetValue<string>());

        tracked.Revision = 2;
        tracked.Details = new() { Title = "New revision without an objective" };
        remote.Ingest(frame);
        var cleared = Assert.IsType<TelemetryBatch>(remote.CloseWindow(0));
        Assert.Empty(cleared.Snapshot);
        tracked.Details = null;
        remote.Ingest(frame);
        Assert.Null(remote.CloseWindow(0));
    }
}
