using Google.Protobuf;
using Grpc.Core;
using Grpc.Net.Client;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;
using Microsoft.Extensions.DependencyInjection;
using Sc.Game.Telemetry.V1;
using VerseDataGateway.Core;
using VerseDataGateway.TelemetryMock;

namespace VerseDataGateway.Tests;

public sealed class TelemetryMockTests
{
    [Fact]
    public void MockRejectsInvalidPassphraseAtStartup()
    {
        Assert.Throws<ArgumentException>(() => MockHost.Build(0, "invalid\nvalue"));
        Assert.Throws<ArgumentException>(() => MockHost.Build(0, new string('x', 513)));
    }

    [Fact]
    public async Task ConfiguredPassphraseProtectsEveryRpcAndSupportsGatewayClients()
    {
        const string passphrase = "mock-test-passphrase";
        using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(15));
        await using var app = MockHost.Build(0, passphrase);
        await app.StartAsync(deadline.Token);
        var addresses = app.Services.GetRequiredService<IServer>().Features.Get<IServerAddressesFeature>()!;
        var address = Assert.Single(addresses.Addresses);
        using var channel = GrpcChannel.ForAddress(address);
        var client = new GameTelemetryService.GameTelemetryServiceClient(channel);

        foreach (var headers in new Metadata?[]
        {
            null, new() { { "authorization", "Bearer incorrect" } },
            new() { { "authorization", "Bearer " + passphrase }, { "authorization", "Bearer " + passphrase } }
        })
        {
            using var stream = client.TelemetryStream(new(), headers, cancellationToken: deadline.Token);
            var streamError = await Assert.ThrowsAsync<RpcException>(
                async () => await stream.ResponseStream.MoveNext(deadline.Token));
            Assert.Equal(StatusCode.Unauthenticated, streamError.StatusCode);
            var catalogError = await Assert.ThrowsAsync<RpcException>(
                async () => await client.ListTriggerableActionsAsync(new(), headers, cancellationToken: deadline.Token));
            Assert.Equal(StatusCode.Unauthenticated, catalogError.StatusCode);
            var triggerError = await Assert.ThrowsAsync<RpcException>(
                async () => await client.TriggerGameActionAsync(new() { ActionName = "v_lights_on" },
                    headers, cancellationToken: deadline.Token));
            Assert.Equal(StatusCode.Unauthenticated, triggerError.StatusCode);
        }
        Assert.False(app.Services.GetRequiredService<MockState>().Frame().Vehicle.State.LightsEnabled);

        var valid = GameTelemetryAuthorization.CreateHeaders(passphrase);
        using var authorized = client.TelemetryStream(new(), valid, cancellationToken: deadline.Token);
        Assert.True(await authorized.ResponseStream.MoveNext(deadline.Token));
        var snapshot = new MfdSnapshotStore(["vehicle.state.lights_enabled"]);
        snapshot.StartStream();
        snapshot.Ingest(authorized.ResponseStream.Current);
        using var actions = new MfdActions(new Uri(address).Port, snapshot, passphrase);
        Assert.Contains(await actions.ListAsync(deadline.Token), action => action.ActionName == "v_lights_on");
        var result = await actions.TriggerAsync("v_lights_on", null, dispatch => { dispatch(); return true; }, deadline.Token);
        Assert.Equal(TriggerGameActionStatus.Ok, result.Status);
        await NextMatching(authorized.ResponseStream, frame => frame.Vehicle?.State.LightsEnabled == true, deadline.Token);
    }

    [Fact]
    public async Task GameProtocolStreamsChangingStateAndValidatesActions()
    {
        using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(15));
        await using var app = MockHost.Build(0);
        await app.StartAsync(deadline.Token);
        var addresses = app.Services.GetRequiredService<IServer>().Features.Get<IServerAddressesFeature>()!;
        using var channel = GrpcChannel.ForAddress(Assert.Single(addresses.Addresses));
        var client = new GameTelemetryService.GameTelemetryServiceClient(channel);
        var catalog = await client.ListTriggerableActionsAsync(new(), cancellationToken: deadline.Token);
        var catalogWithHeader = await client.ListTriggerableActionsAsync(new(),
            GameTelemetryAuthorization.CreateHeaders("unused"), cancellationToken: deadline.Token);
        Assert.Equal(catalog.Actions.Count, catalogWithHeader.Actions.Count);
        Assert.Equal(191, catalog.Actions.Count);
        Assert.Equal(191, catalog.Actions.Select(action => action.ActionName).Distinct().Count());
        var documentation = await File.ReadAllTextAsync(Path.Combine(AppContext.BaseDirectory, "GAME-TELEMETRY.md"), deadline.Token);
        var catalogSection = documentation.Split("## Observed action catalogue", StringSplitOptions.None)[1];
        var lines = catalogSection.Split("```text", StringSplitOptions.None)[1]
            .Split("```", StringSplitOptions.None)[0].Split('\n', StringSplitOptions.RemoveEmptyEntries);
        var documented = new Dictionary<string, string>(StringComparer.Ordinal);
        var category = "";
        foreach (var rawLine in lines)
        {
            var line = rawLine.TrimEnd('\r');
            if (string.IsNullOrWhiteSpace(line)) continue;
            if (!char.IsWhiteSpace(line[0])) category = line.Split(' ')[0];
            else documented.Add(line.Trim(), category);
        }
        Assert.Equal(documented.Count, catalog.Actions.Count);
        foreach (var action in catalog.Actions)
            Assert.Equal(documented[action.ActionName], action.Category);
        Assert.Equal(new[]
        {
            "foip_viewownplayer", "v_ifcs_speed_limiter_down", "v_ifcs_speed_limiter_up",
            "v_invoke_ping", "v_scanning_trigger_scan"
        }, catalog.Actions.Where(action => action.Holdable).Select(action => action.ActionName).Order());
        Assert.Contains(catalog.Actions, action => action.ActionName == "v_lights_on" && action.Category == "lights_controller");

        using var stream = client.TelemetryStream(new(), cancellationToken: deadline.Token);
        Assert.True(await stream.ResponseStream.MoveNext(deadline.Token));
        var first = stream.ResponseStream.Current;
        Assert.NotNull(first.Vehicle);
        Assert.NotNull(first.Weapons);
        Assert.False(first.Vehicle.State.LightsEnabled);
        Assert.Equal(GameState.InGame, first.Game.State);
        Assert.Equal("Synthetic pilot", first.Actor.State.PlayerName);
        Assert.Equal(2, first.Actor.State.Location.Hierarchy.Count);
        Assert.Equal("Synthetic objective", first.Actor.State.TrackedContract.Details.CurrentObjective.Text);
        Assert.Equal(QuantumTravelState.Aligning, first.Vehicle.State.QuantumTravel.State);
        Assert.Equal(1234567.5, first.Vehicle.State.QuantumTravel.RemainingDistanceM);
        Assert.True(first.Header.Sequence > 0);
        Assert.True(first.Game.Debug.HasGpuMs);
        var mfd = new MfdSnapshotStore(["game.debug.fps", "vehicle.state.quantum_travel.remaining_distance_m",
            "actor.state.location.hierarchy.display_name"]);
        mfd.Ingest(first, first.ToByteArray());
        var fields = mfd.Current().Fields;
        Assert.Equal(60, fields["game.debug.fps"].Value!.GetValue<float>());
        Assert.Equal(1234567.5, fields["vehicle.state.quantum_travel.remaining_distance_m"].Value!.GetValue<double>());
        Assert.Equal("[\"Synthetic system\",\"Synthetic station\"]",
            fields["actor.state.location.hierarchy.display_name"].Value!.ToJsonString());
        Assert.DoesNotContain("actor.state.player_name", fields.Keys);

        var unknown = await client.TriggerGameActionAsync(new() { ActionName = "not_a_game_action" }, cancellationToken: deadline.Token);
        Assert.Equal(TriggerGameActionStatus.UnknownAction, unknown.Status);
        var hold = await client.TriggerGameActionAsync(new() { ActionName = "v_lights_on", HoldMs = 100 }, cancellationToken: deadline.Token);
        Assert.Equal(TriggerGameActionStatus.HoldNotAllowed, hold.Status);
        var invalidHold = await client.TriggerGameActionAsync(new() { ActionName = "v_invoke_ping", HoldMs = 0 }, cancellationToken: deadline.Token);
        Assert.Equal(TriggerGameActionStatus.Failed, invalidHold.Status);
        var pingResponse = await client.TriggerGameActionAsync(new() { ActionName = "v_invoke_ping", HoldMs = 500 }, cancellationToken: deadline.Token);
        Assert.Equal(TriggerGameActionStatus.Ok, pingResponse.Status);
        Assert.Contains("not simulated", pingResponse.Message);
        var changed = await client.TriggerGameActionAsync(new() { ActionName = "v_lights_on" }, cancellationToken: deadline.Token);
        Assert.Equal(TriggerGameActionStatus.Ok, changed.Status);
        var lit = await NextMatching(stream.ResponseStream, frame => frame.Vehicle?.State.LightsEnabled == true, deadline.Token);
        Assert.True(lit.Vehicle.State.LightsEnabled);
        var later = await NextMatching(stream.ResponseStream,
            frame => frame.Actor.Vitals.HeartRate != first.Actor.Vitals.HeartRate, deadline.Token);
        Assert.NotEqual(first.Actor.Vitals.HeartRate, later.Actor.Vitals.HeartRate);

        var off = await client.TriggerGameActionAsync(new() { ActionName = "v_power_set_weapons_off" }, cancellationToken: deadline.Token);
        Assert.Equal(TriggerGameActionStatus.Ok, off.Status);
        var noWeaponsPower = await NextMatching(stream.ResponseStream, frame => frame.Vehicle?.State.Power.Weapons == false, deadline.Token);
        Assert.False(Assert.Single(noWeaponsPower.Weapons.Weapons).IsPowered);
        var core = await client.TriggerGameActionAsync(new() { ActionName = "v_ifcs_core_off" }, cancellationToken: deadline.Token);
        Assert.Equal(TriggerGameActionStatus.Ok, core.Status);
        await NextMatching(stream.ResponseStream, frame => frame.Vehicle?.State.Flight.Settings.IfcsCore.Active == false, deadline.Token);
        var pips = await client.TriggerGameActionAsync(new() { ActionName = "v_weapon_pip_fade_on" }, cancellationToken: deadline.Token);
        Assert.Equal(TriggerGameActionStatus.Ok, pips.Status);
        await NextMatching(stream.ResponseStream, frame => frame.Weapons?.Settings.UseFadingPips == true, deadline.Token);
    }

    [Fact]
    public async Task EventsReachActiveStreamsOnceAndSeatChangesAreVisible()
    {
        using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(15));
        await using var app = MockHost.Build(0);
        await app.StartAsync(deadline.Token);
        var addresses = app.Services.GetRequiredService<IServer>().Features.Get<IServerAddressesFeature>()!;
        using var channel = GrpcChannel.ForAddress(Assert.Single(addresses.Addresses));
        var client = new GameTelemetryService.GameTelemetryServiceClient(channel);
        var state = app.Services.GetRequiredService<MockState>();
        state.Emit(GameEvent.Types.GameEventType.ActorSpawn);
        using var first = client.TelemetryStream(new(), cancellationToken: deadline.Token);
        using var second = client.TelemetryStream(new(), cancellationToken: deadline.Token);
        Assert.True(await first.ResponseStream.MoveNext(deadline.Token));
        Assert.True(await second.ResponseStream.MoveNext(deadline.Token));
        Assert.Null(first.ResponseStream.Current.Events);
        Assert.Null(second.ResponseStream.Current.Events);
        Assert.Contains("on foot", MockConsole.Execute(state, "foot"));
        foreach (var reader in new[] { first.ResponseStream, second.ResponseStream })
        {
            var frame = await NextMatching(reader,
                item => item.Events?.Events.Any(e => e.Type == GameEvent.Types.GameEventType.ActorLeaveSeat) == true, deadline.Token);
            Assert.Null(frame.Vehicle);
            Assert.Equal(ActorLocomotionState.OnFoot, frame.Actor.State.Locomotion);
            Assert.Single(frame.Events.Events);
            for (var i = 0; i < 3; i++)
            {
                Assert.True(await reader.MoveNext(deadline.Token));
                Assert.Null(reader.Current.Events);
            }
        }
        var inactive = await client.TriggerGameActionAsync(new() { ActionName = "v_lights_on" }, cancellationToken: deadline.Token);
        Assert.Equal(TriggerGameActionStatus.MapInactive, inactive.Status);
        var unsupported = await client.TriggerGameActionAsync(new() { ActionName = "emote_wave" }, cancellationToken: deadline.Token);
        Assert.Equal(TriggerGameActionStatus.Failed, unsupported.Status);
        Assert.Contains("not simulated", unsupported.Message);
        Assert.Contains("Invalid", MockConsole.Execute(state, "event no-such-event"));
        Assert.Contains("Emitted", MockConsole.Execute(state, "event downed"));
        var downed = await NextMatching(first.ResponseStream,
            item => item.Events?.Events.Any(e => e.Type == GameEvent.Types.GameEventType.ActorDowned) == true, deadline.Token);
        Assert.Single(downed.Events.Events);
        using var newStream = client.TelemetryStream(new(), cancellationToken: deadline.Token);
        Assert.True(await newStream.ResponseStream.MoveNext(deadline.Token));
        Assert.Null(newStream.ResponseStream.Current.Events);
        MockConsole.Execute(state, "seat");
        var seated = await NextMatching(newStream.ResponseStream,
            item => item.Events?.Events.Any(e => e.Type == GameEvent.Types.GameEventType.ActorEnterSeat) == true, deadline.Token);
        Assert.Equal(ActorLocomotionState.Seated, seated.Actor.State.Locomotion);
        Assert.NotNull(seated.Vehicle);
    }

    [Fact]
    public void VehicleControlsChangeTheAssociatedSyntheticFields()
    {
        var state = new MockState();
        void Trigger(string name) =>
            Assert.Equal(TriggerGameActionStatus.Ok, state.Trigger(new() { ActionName = name }).Status);

        Trigger("v_deploy_landing_system");
        Trigger("v_vtol_on");
        Trigger("v_transform_deploy");
        Trigger("v_ifcs_gsafe_off");
        Trigger("v_master_mode_set_nav");
        Trigger("v_power_set_shields_off");
        var ship = state.Frame().Vehicle.State;
        Assert.Equal(VehicleComponentDeploymentState.Deploying, ship.Flight.State.Gear);
        Assert.Equal(VehicleComponentDeploymentState.Deployed, ship.Flight.State.Vtol);
        Assert.Equal(VehicleComponentDeploymentState.Deployed, ship.Flight.State.Transformation);
        Assert.False(ship.Flight.Settings.IfcsGSafe.Active);
        Assert.Equal(VehicleMasterMode.Navigation, ship.MasterMode.Mode);
        Assert.False(ship.Power.ShieldGenerators);
        Assert.All(ship.Shields.Faces, face => Assert.Equal(0, face));
        Trigger("v_power_set_shields_on");
        Assert.True(state.Frame().Vehicle.State.Power.ShieldEmitters);
    }

    [Fact]
    public void ScanAndUnavailableEquipmentFollowSimulatedOperatorContext()
    {
        var state = new MockState();
        TriggerGameActionResponse Trigger(string name, uint? holdMs = null)
        {
            var request = new TriggerGameActionRequest { ActionName = name };
            if (holdMs.HasValue) request.HoldMs = holdMs.Value;
            return state.Trigger(request);
        }

        Assert.Equal(TriggerGameActionStatus.MapInactive, Trigger("v_scanning_trigger_scan", 500).Status);
        Assert.Equal(TriggerGameActionStatus.Ok, Trigger("v_set_scan_mode").Status);
        Assert.Equal(ActorOperatorMode.Scanning, state.Frame().Actor.State.OperatorMode);
        foreach (var name in new[] { "v_dec_scan_focus_level", "v_inc_scan_focus_level", "v_scanning_trigger_scan" })
        {
            var response = Trigger(name);
            Assert.Equal(TriggerGameActionStatus.Ok, response.Status);
            Assert.Contains("not simulated", response.Message);
        }
        Assert.Equal(TriggerGameActionStatus.Ok, Trigger("v_scanning_trigger_scan", 500).Status);
        var catalog = ActionCatalog.List().Actions;
        var mining = catalog.Where(action => action.Category == "spaceship_mining").ToArray();
        var salvage = catalog.Where(action => action.Category == "spaceship_salvage").ToArray();
        Assert.Equal(6, mining.Length);
        Assert.Equal(16, salvage.Length);
        foreach (var action in mining.Concat(salvage))
            Assert.Equal(TriggerGameActionStatus.MapInactive, Trigger(action.ActionName).Status);
        Assert.Equal(TriggerGameActionStatus.Ok, Trigger("v_set_mining_mode").Status);
        Assert.Equal(ActorOperatorMode.Mining, state.Frame().Actor.State.OperatorMode);
        Assert.Equal(TriggerGameActionStatus.MapInactive, Trigger("v_mining_use_consumable1").Status);
        Assert.Equal(TriggerGameActionStatus.Ok, Trigger("v_set_salvage_mode").Status);
        Assert.Equal(ActorOperatorMode.Salvage, state.Frame().Actor.State.OperatorMode);
        Assert.Equal(TriggerGameActionStatus.MapInactive, Trigger("v_salvage_focus_left").Status);
        Assert.Equal(TriggerGameActionStatus.Ok, Trigger("v_set_flight_mode").Status);
        Assert.Equal(ActorOperatorMode.Flight, state.Frame().Actor.State.OperatorMode);
        Assert.Equal(TriggerGameActionStatus.MapInactive, Trigger("v_scanning_trigger_scan").Status);

        Assert.Equal(TriggerGameActionStatus.Ok, Trigger("v_emergency_exit").Status);
        Assert.Equal(ActorLocomotionState.OnFoot, state.Frame().Actor.State.Locomotion);
        Assert.Null(state.Frame().Vehicle);
        Assert.Equal(TriggerGameActionStatus.MapInactive, Trigger("v_set_scan_mode").Status);
    }

    [Fact]
    public void FlightAndWeaponControlsUpdateSyntheticTelemetry()
    {
        var state = new MockState();
        var controls = new (string Off, string On, string Toggle, Func<TelemetryStreamResponse, bool> Value)[]
        {
            ("v_ifcs_gravity_compensation_off", "v_ifcs_gravity_compensation_on", "v_ifcs_gravity_compensation_toggle",
                frame => frame.Vehicle.State.Flight.Settings.IfcsGravityCompensation.Active),
            ("v_ifcs_stability_off", "v_ifcs_stability_on", "v_ifcs_stability_toggle",
                frame => frame.Vehicle.State.Flight.Settings.IfcsStability.Active),
            ("v_ifcs_core_off", "v_ifcs_core_on", "v_ifcs_core_toggle",
                frame => frame.Vehicle.State.Flight.Settings.IfcsCore.Active),
            ("v_ifcs_wind_compensation_off", "v_ifcs_wind_compensation_on", "v_ifcs_wind_compensation_toggle",
                frame => frame.Vehicle.State.Flight.Settings.IfcsWindCompensation.Active),
            ("v_ifcs_command_off", "v_ifcs_command_on", "v_ifcs_command_toggle",
                frame => frame.Vehicle.State.Flight.Settings.IfcsCommandBehaviour.Active),
            ("v_ifcs_speed_limiter_off", "v_ifcs_speed_limiter_on", "v_ifcs_speed_limiter_toggle",
                frame => frame.Vehicle.State.Flight.Settings.IfcsSpeedLimiter.Active),
            ("v_weapon_gimbals_state_set_unlocked", "v_weapon_gimbals_state_set_locked", "v_weapon_gimbals_state_toggle",
                frame => frame.Weapons.Settings.GimbalsLocked),
            ("v_weapon_pip_combination_type_set_combined_weapon_group", "v_weapon_pip_combination_type_set_single",
                "v_weapon_pip_combination_type_toggle", frame => frame.Weapons.Settings.UseSinglePips),
            ("v_weapon_pip_fade_off", "v_weapon_pip_fade_on", "v_weapon_pip_fade_toggle",
                frame => frame.Weapons.Settings.UseFadingPips),
            ("v_weapon_pip_prec_line_off", "v_weapon_pip_prec_line_on", "v_weapon_pip_prec_line_toggle",
                frame => frame.Weapons.Settings.PrecisionLines),
            ("v_weapon_pip_set_lead", "v_weapon_pip_set_lag", "v_weapon_pip_toggle_lead_lag",
                frame => frame.Weapons.Settings.UseLagPips),
            ("v_weapon_staggered_fire_off", "v_weapon_staggered_fire_on", "v_weapon_staggered_fire_toggle",
                frame => frame.Weapons.Settings.StaggeredFire)
        };
        foreach (var control in controls)
        {
            Assert.Equal(TriggerGameActionStatus.Ok, state.Trigger(new() { ActionName = control.Off }).Status);
            Assert.False(control.Value(state.Frame()));
            Assert.Equal(TriggerGameActionStatus.Ok, state.Trigger(new() { ActionName = control.On }).Status);
            Assert.True(control.Value(state.Frame()));
            Assert.Equal(TriggerGameActionStatus.Ok, state.Trigger(new() { ActionName = control.Toggle }).Status);
            Assert.False(control.Value(state.Frame()));
        }

        state.SetSeated(false);
        Assert.Equal(TriggerGameActionStatus.MapInactive, state.Trigger(new() { ActionName = "v_ifcs_core_on" }).Status);
        state.SetSeated(true);
        Assert.False(state.Frame().Vehicle.State.Flight.Settings.IfcsCore.Active);
    }

    [Fact]
    public void SpeedLimiterFilteringAndHoldResponsesCanBeExercised()
    {
        var state = new MockState();
        TriggerGameActionResponse Trigger(string name, uint? holdMs = null)
        {
            var request = new TriggerGameActionRequest { ActionName = name };
            if (holdMs.HasValue) request.HoldMs = holdMs.Value;
            return state.Trigger(request);
        }

        Assert.Contains("filtered", MockConsole.Execute(state, "limiter filtered"));
        foreach (var name in new[] { "v_ifcs_speed_limiter_on", "v_ifcs_speed_limiter_off", "v_ifcs_speed_limiter_toggle",
                     "v_ifcs_speed_limiter_up", "v_ifcs_speed_limiter_down" })
            Assert.Equal(TriggerGameActionStatus.Filtered, Trigger(name).Status);
        foreach (var name in new[] { "v_ifcs_speed_limiter_up", "v_ifcs_speed_limiter_down" })
            Assert.Equal(TriggerGameActionStatus.Filtered, Trigger(name, 500).Status);
        Assert.True(state.Frame().Vehicle.State.Flight.Settings.IfcsSpeedLimiter.Active);
        Assert.Contains("active", MockConsole.Execute(state, "limiter active"));
        foreach (var name in new[] { "v_ifcs_speed_limiter_up", "v_ifcs_speed_limiter_down" })
        {
            var response = Trigger(name, 500);
            Assert.Equal(TriggerGameActionStatus.Ok, response.Status);
            Assert.Contains("not simulated", response.Message);
        }
        Assert.Contains("Invalid", MockConsole.Execute(state, "limiter invalid"));
        Assert.Equal(TriggerGameActionStatus.Ok, Trigger("v_invoke_ping", 500).Status);
        state.SetSeated(false);
        Assert.Equal(TriggerGameActionStatus.MapInactive, Trigger("v_invoke_ping", 500).Status);
        Assert.Equal(TriggerGameActionStatus.MapInactive, Trigger("v_ifcs_speed_limiter_down", 500).Status);
    }

    [Fact]
    public void CompositeCardStatesCanBeExercisedIndependently()
    {
        var clock = new ManualTimeProvider();
        var state = new MockState(clock);
        void Trigger(string name) =>
            Assert.Equal(TriggerGameActionStatus.Ok, state.Trigger(new() { ActionName = name }).Status);

        Trigger("v_toggle_landing_system");
        Assert.Equal(VehicleComponentDeploymentState.Deploying, state.Frame().Vehicle.State.Flight.State.Gear);
        clock.Advance(TimeSpan.FromSeconds(2));
        Assert.Equal(VehicleComponentDeploymentState.Deployed, state.Frame().Vehicle.State.Flight.State.Gear);
        Trigger("v_toggle_landing_system");
        Assert.Equal(VehicleComponentDeploymentState.Retracting, state.Frame().Vehicle.State.Flight.State.Gear);
        clock.Advance(TimeSpan.FromSeconds(2));
        Assert.Equal(VehicleComponentDeploymentState.Retracted, state.Frame().Vehicle.State.Flight.State.Gear);

        Trigger("v_flight_advanced_hud_toggle");
        Trigger("v_master_mode_cycle");
        var settings = state.Frame().Vehicle.State.Flight.Settings;
        Assert.True(settings.AdvancedHudEnabledScm);
        Assert.False(settings.AdvancedHudEnabledNav);
        Trigger("v_flight_advanced_hud_toggle");
        Trigger("v_master_mode_cycle");
        Trigger("v_flight_advanced_hud_toggle");
        settings = state.Frame().Vehicle.State.Flight.Settings;
        Assert.False(settings.AdvancedHudEnabledScm);
        Assert.True(settings.AdvancedHudEnabledNav);

        Assert.Contains("mixed", MockConsole.Execute(state, "shields mixed"));
        var power = state.Frame().Vehicle.State.Power;
        Assert.True(power.ShieldGenerators);
        Assert.False(power.ShieldEmitters);
        Trigger("v_power_toggle_shields");
        power = state.Frame().Vehicle.State.Power;
        Assert.True(power.ShieldGenerators);
        Assert.True(power.ShieldEmitters);
        Trigger("v_power_toggle_shields");
        power = state.Frame().Vehicle.State.Power;
        Assert.False(power.ShieldGenerators);
        Assert.False(power.ShieldEmitters);
        Assert.Contains("Invalid", MockConsole.Execute(state, "shields invalid"));
        Assert.Contains("on", MockConsole.Execute(state, "shields on"));
        Assert.True(state.Frame().Vehicle.State.Power.ShieldEmitters);
        Assert.Contains("off", MockConsole.Execute(state, "shields off"));
        Assert.False(state.Frame().Vehicle.State.Power.ShieldGenerators);

        Trigger("v_ifcs_vector_decoupling_on");
        Assert.False(state.Frame().Vehicle.State.Flight.Settings.IfcsCoupled.Active);
        Trigger("v_ifcs_vector_decoupling_off");
        Assert.True(state.Frame().Vehicle.State.Flight.Settings.IfcsCoupled.Active);
    }

    private sealed class ManualTimeProvider : TimeProvider
    {
        private long ticks;
        public override long TimestampFrequency => TimeSpan.TicksPerSecond;
        public override long GetTimestamp() => ticks;
        public void Advance(TimeSpan duration) => ticks += duration.Ticks;
    }

    [Fact]
    public async Task SlowEventSubscriberFailsExplicitlyInsteadOfDroppingEvents()
    {
        var state = new MockState();
        using var subscription = state.Subscribe();
        for (var i = 0; i < 257; i++)
            state.Emit(GameEvent.Types.GameEventType.ActorDowned);
        while (subscription.Events.TryRead(out _)) { }
        var error = await Assert.ThrowsAsync<RpcException>(async () => await subscription.Events.Completion);
        Assert.Equal(StatusCode.ResourceExhausted, error.StatusCode);
    }

    [Fact]
    public async Task GatewayReaderConsumesMockStreamAndStops()
    {
        using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(15));
        const string passphrase = "reader-test-passphrase";
        await using var app = MockHost.Build(0, passphrase);
        await app.StartAsync(deadline.Token);
        var addresses = app.Services.GetRequiredService<IServer>().Features.Get<IServerAddressesFeature>()!;
        var port = new Uri(Assert.Single(addresses.Addresses)).Port;
        var snapshot = new MfdSnapshotStore(["vehicle.state.lights_enabled", "actor.vitals.heart_rate",
            "vehicle.state.flight.state.gear", "vehicle.state.power.shield_generators",
            "vehicle.state.power.shield_emitters", "vehicle.state.flight.settings.advanced_hud_enabled_scm",
            "vehicle.state.flight.settings.advanced_hud_enabled_nav", "vehicle.state.master_mode.mode"]);
        var received = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        using var stop = CancellationTokenSource.CreateLinkedTokenSource(deadline.Token);
        var reader = new GameTelemetryReader(port, passphrase);
        var run = reader.RunAsync([], _ => { }, stop.Token, snapshot.Disconnected, snapshot.StartStream, (frame, payload) =>
        {
            snapshot.Ingest(frame, payload);
            received.TrySetResult();
        });
        try
        {
            await received.Task.WaitAsync(deadline.Token);
            Assert.Equal("connected", snapshot.Current().ConnectionStatus);
            Assert.True(snapshot.Current().Fields.ContainsKey("actor.vitals.heart_rate"));
            app.Services.GetRequiredService<MockState>().Trigger(new() { ActionName = "v_lights_on" });
            while (!snapshot.Current().Fields.TryGetValue("vehicle.state.lights_enabled", out var value) ||
                   value.Value?.GetValue<bool>() != true)
                await Task.Delay(20, deadline.Token);
            var state = app.Services.GetRequiredService<MockState>();
            state.SetShields(true, false);
            Assert.Equal(TriggerGameActionStatus.Ok, state.Trigger(new() { ActionName = "v_flight_advanced_hud_toggle" }).Status);
            Assert.Equal(TriggerGameActionStatus.Ok, state.Trigger(new() { ActionName = "v_master_mode_cycle" }).Status);
            Assert.Equal(TriggerGameActionStatus.Ok, state.Trigger(new() { ActionName = "v_toggle_landing_system" }).Status);
            while (true)
            {
                var fields = snapshot.Current().Fields;
                if (fields.TryGetValue("vehicle.state.flight.state.gear", out var gear) &&
                    gear.Value?.GetValue<string>() == "VEHICLE_COMPONENT_DEPLOYMENT_STATE_DEPLOYING" &&
                    fields["vehicle.state.power.shield_generators"].Value?.GetValue<bool>() == true &&
                    fields["vehicle.state.power.shield_emitters"].Value?.GetValue<bool>() == false &&
                    fields["vehicle.state.flight.settings.advanced_hud_enabled_scm"].Value?.GetValue<bool>() == true &&
                    fields["vehicle.state.flight.settings.advanced_hud_enabled_nav"].Value?.GetValue<bool>() == false &&
                    fields["vehicle.state.master_mode.mode"].Value?.GetValue<string>() == "VEHICLE_MASTER_MODE_NAVIGATION") break;
                await Task.Delay(20, deadline.Token);
            }
        }
        finally
        {
            await stop.CancelAsync();
            try { await run; }
            catch (OperationCanceledException) when (stop.IsCancellationRequested) { }
        }
    }

    private static async Task<TelemetryStreamResponse> NextMatching(
        IAsyncStreamReader<TelemetryStreamResponse> stream, Func<TelemetryStreamResponse, bool> predicate,
        CancellationToken cancellationToken)
    {
        while (await stream.MoveNext(cancellationToken))
            if (predicate(stream.Current)) return stream.Current;
        throw new InvalidOperationException("The mock stream ended before the expected frame.");
    }
}
