# Game telemetry protocol

This is a development reference for the **game's local gRPC interface**, not
the gateway's [MFD and receiver APIs](PROTOCOL.md). The repository's
[`api.proto`](../proto/sc/game/telemetry/v1/api.proto) and
[`types.proto`](../proto/sc/game/telemetry/v1/types.proto) are unchanged
copies from the [official SDK sc-5.0.4](https://github.com/cig-oss/starcitizen-sdk/tree/sc-5.0.4),
commit `6142464dc436238ea2b69ba714de5605272742ea`, for Star Citizen Alpha
5.0.0. They are subject to the
[Star Citizen Developer Terms and Licence](licenses/StarCitizen-Developer-Terms.txt).
This document includes historical PTU observations, not a guarantee of
compatibility with the released game.

The official definitions were compared with the previously reconstructed
PTU 5.0.205.26720 definitions. Their package, imports, message and enum
definitions, field names, numbers, types, labels and explicit presence,
reserved ranges and names, and RPC input/output and streaming flags match.
Declaration order and method options were excluded from that comparison.
This does not establish runtime compatibility.

The SDK says the default stream interval is 50 ms (20 Hz), while the generated
API reference describes approximately 30 Hz; consumers should not assume a
fixed frequency. `header.sequence` identifies the built frame and increases
while the game runs. The dashboard warns after five seconds of repeated
sequence values and clears the warning when a different sequence arrives.
The warning does not by itself prove why the frame stopped changing.

The game sends tracked contract details once per revision. Selected details
are retained until the next details arrive or tracking ends; details from an
earlier revision are marked last known while the new revision is pending.
When authentication fails, MFD live-action requests stop sending the rejected
passphrase and report the failure; the offline action library remains available.
Update the setting and restart collection to try again.

An earlier descriptor-checked PTU manifest reported `5.0.202.46035` (changelist
`13284307`, build date 2026-11-25). On 2026-11-30 both repository definitions
were checked against the corresponding descriptors embedded in that build's
`Bin64/StarCitizen.exe`. The then-reconstructed definitions' package, syntax, imports, message and nested enum
definitions, field names, numbers, types, labels and explicit presence,
reserved ranges and names, enum values, and service method input/output and
streaming flags matched. This comparison does not establish runtime semantics
or compatibility with other builds. Recheck descriptors and test against the
running game after an update. See [NOTICE](../NOTICE).

Compared with the previously checked `5.0.202.10025` schema, this build adds
`header` and `game` sections, actor location, operator mode and tracked contract
data, vehicle quantum-travel data, and game debug data. Vehicle health, quantum
fuel and altitude now have explicit scalar presence. The service methods and
action messages are unchanged. The descriptors do not specify which data is
actually emitted or which actions are available.

The PTU `5.0.205.26720` manifest and local game log were checked on 2026-12-18.
The log records `sc.game.telemetry.v1.GameTelemetryService` registered at the
custom port `127.0.0.1:29420` with one gRPC service configured. It also reports a
game-telemetry passphrase being generated and the local services server being
used. This confirms the game-side service is configured, unlike the earlier
2026-11-26 log. On 2026-12-18, the embedded descriptors in that build's
`Bin64/StarCitizen.exe` were compared with the then-reconstructed descriptors.
Packages, syntax, dependencies, message and enum names, field names, numbers,
types, labels, presence and oneofs, reserved ranges and names, enum values,
and service methods and streaming flags matched. The descriptors are not
byte-for-byte identical: declaration order and method-option presence differ.
This comparison does not establish runtime semantics or compatibility with
other builds.

On 2026-12-18, calls to both `TelemetryStream` and `ListTriggerableActions`
without authorization returned gRPC `UNAUTHENTICATED`. The service requires
`authorization: Bearer <passphrase>`. The gateway protects the configured
passphrase for the current Windows user and sends it only to the local game
service. Game-control calls also depend on
`server.game.telemetry.trigger.actions.enabled`.

## Authenticated live check

On 2026-12-18, a read-only gRPC client using the configured passphrase received
77 telemetry frames in four seconds. The first frame contained `header`,
`vehicle`, `weapons`, `actor` and `game`. The updated gateway telemetry reader
also connected and decoded a header using the configured passphrase. A paired
MFD client read and validated a catalogue of 191 actions; an unpaired request
was rejected.

With the vehicle lights initially off, the paired MFD sent `v_lights_on` and
the game returned `OK`; telemetry then reported the lights on. The test sent
`v_lights_off` to restore the initial state, received `OK`, and observed the
lights off again in telemetry.

A subsequent paired-MFD test attempted all 190 advertised actions other than
`v_self_destruct`. It included pilot-seat and on-foot contexts, scanning mode,
SCM flight and 500 ms holds for each of the five holdable actions. Across 401
requests, including retries in different contexts, all MFD responses had HTTP
status 200. At least one game response was `OK` for 168 distinct actions; the
other 22 returned `MAP_INACTIVE`: six mining and 16 salvage actions. An
appropriately equipped mining or salvage vehicle was not available for
follow-up. Five speed-limiter actions initially returned `FILTERED`, then
returned `OK` in flight. All five holdable actions returned `OK` for a 500 ms
hold in at least one context.

Telemetry changed for mapped fields after 24 distinct actions. The emergency
exit returned `OK` and the actor was subsequently observed on foot. Ejection
also returned `OK`, but a later observation still showed the actor seated as
pilot, so its physical effect was not confirmed. These are observations from
one session: game responses do not prove that every action had a visible
effect, and telemetry changes can be time-correlated rather than caused by an
action. `v_self_destruct` was not sent.

## Five-minute stream observation

On 2026-11-23, starting at 14:18:24 UTC, a read-only direct gRPC capture of
PTU `5.0.202.10025` ran for 300.02 seconds. The recording contains original
protobuf response payloads with local monotonic receive timestamps; no actions
were sent by the recorder. These figures describe **this one session**, not
guaranteed behavior or universal value ranges. The raw capture is not included
in the repository because telemetry can contain player and vehicle data.
The local JSONL recording has a `start` record, one `frame` record per payload
(`elapsed_ns` and base64-encoded `payload`), and an `end` record with duration,
frame count and completion status. Each payload decodes as a
`TelemetryStreamResponse`, without the gRPC transport framing.

- The stream delivered 5,792 frames. The first and last arrived at 0.004 and
  299.966 seconds after capture start. Inter-frame intervals had a median of
  51.764 ms, 95th percentile of 53.070 ms, and maximum of 57.507 ms; none
  exceeded 100 ms. This is roughly 19.3 frames per second for this capture,
  measured at the client rather than as an in-game simulation rate.
- Every frame contained `actor`. `vehicle` and `weapons` appeared together in
  5,594 frames; the remaining 198 contained only `actor`. `events`,
  `force_feedback` and `turret` were absent throughout. No conclusion about
  their general availability or event delivery can be drawn from one session.
- Actor locomotion was `ON_FOOT` in 53 frames and `SEATED` in 5,739. The first
  seated frame arrived at 2.74 seconds, while the first frame containing a
  vehicle arrived at 10.24 seconds. Consumers should therefore not assume that
  a seat transition and vehicle telemetry arrive simultaneously.
- In the 5,594 vehicle frames, `speed` was encoded 5,593 times, `heading`
  2,008 times, `vertical_speed_indicator` 1,663 times and
  `atmospheric_density` 1,996 times. `quantum_fuel` was never encoded.
  `ifcs_esp.active` and `ifcs_g_safe.active` were each encoded 2,233 times.
  These are **wire-presence counts**: an omitted ordinary proto3 scalar can
  represent its default, so absence does not prove a sensor is unavailable.
- Both altitude fields were encoded in every vehicle frame. The raw float32
  maximum (`3.4028235e+38`) occurred in `altitude` 4,022 times and
  `radar_altitude` 3,598 times. This pattern is consistent with a sentinel,
  but the schema does not define its meaning. The gateway treats that value
  as invalid; a raw viewer should preserve it.
- Encoded hydrogen fuel values were approximately 0.9831–0.9920, and encoded
  shield level values approximately 0.00188–1.0; neither establishes a
  guaranteed scale. Four shield-face values and two countermeasure entries
  appeared in every vehicle frame. The weapons list contained one entry in
  seven frames and two entries in 5,587 frames.
- No unknown protobuf field tags were observed in the captured payloads.
  This does not rule out additional fields in other situations or builds.

The analysis counts a field at most once per frame, even when it occurs in
multiple repeated entries. The raw protobuf payload, not a JSON conversion, was
used to determine presence. Receive times are local and are not game timestamps.

## Action and stream observations

On 2026-11-23, PTU `5.0.202.10025` was tested directly through the local game
gRPC service. The test did not exercise gateway authorization, pairing, field
selection or MFD clients. The game advertised 112 actions; all but `v_eject`,
`v_emergency_exit` and `v_self_destruct` were tested without `hold_ms`.
The combined results below use the on-foot results for player actions and the
seated results for all other actions. The responses had an empty `message`:

| Response | Count | Actions |
|---|---:|---|
| `OK` | 97 | All attempted actions except those listed below, including all 38 player and emote actions |
| `FAILED` | 9 | `v_close_all_doors`, `v_open_all_doors`, `v_lock_all_doors`, `v_unlock_all_doors`, `v_toggle_all_doors`, `v_toggle_all_doorlocks`, `v_lock_all_ports`, `v_unlock_all_ports`, `v_toggle_all_portlocks` |
| `FILTERED` | 3 | `v_enter_remote_turret_1`, `v_enter_remote_turret_2`, `v_enter_remote_turret_3` |

The seated recording contained 4,268 frames over 221.11 seconds, all with actor
locomotion `SEATED`, `vehicle` and `weapons`. Actions were sent sequentially
with about two seconds of stream observation after each.

After the user manually left the seat, all 34 emotes and all four player
actions (`mobiglas`, `toggle_flashlight`, `v_starmap` and `visor_wipe`)
returned `OK` without `hold_ms`. The on-foot observations included 1,553 frames,
all with actor locomotion `ON_FOOT` and no other sections. All response messages
were empty. No `events` section was observed. The previously observed 500 ms
`v_invoke_ping` hold was a separate test.

Notable decoded changes during the seated actions' observation windows were:

| Actions | Observed telemetry changes |
|---|---|
| `v_lights`, `v_lights_off`, `v_lights_on` | `vehicle.state.lights_enabled`: false → true, true → false, false → true respectively |
| `v_deploy_landing_system`, `v_retract_landing_system` | `vehicle.state.flight.state.gear`: RETRACTED → DEPLOYING and DEPLOYED → RETRACTING respectively |
| `v_flight_advanced_hud_on`, `v_flight_advanced_hud_toggle` | `advanced_hud_enabled_scm`: false → true and true → false |
| `v_ifcs_gsafe_off`, `v_ifcs_gsafe_on`, `v_ifcs_toggle_gforce_safety` | `ifcs_g_safe.enabled` and `.active`: true → false, false → true, true → false respectively |
| `v_ifcs_proximity_assist_toggle` | `ifcs_proximity_assist.enabled`: true → false |
| `v_ifcs_vector_decoupling_off`, `_on`, `_toggle` | `ifcs_coupled.enabled` and `.active`: true → false, false → true, true → false respectively |
| `v_master_mode_cycle`, `v_master_mode_set_scm` | `master_mode.mode`: SCM → NAVIGATION and NAVIGATION → SCM respectively; shield power and annunciators also changed |
| `v_power_set_off`, `v_power_set_on`, `v_power_toggle` | Several `vehicle.state.power` fields, annunciators and weapon power/readiness changed |
| `v_power_set_shields_off`, `_on` | Shield generator/emitter power and shield annunciator changed |
| `v_power_set_weapons_off`, `_on`, `v_power_toggle_weapons` | Weapon power and the two observed weapons' power/readiness changed |
| `v_light_amplification_on`, `_toggle` | `flight_light_amplification`: false → true and true → false |
| `v_operator_mode_cycle_back`, `_forward`, `v_set_scan_mode` | Both observed weapons' `ready_to_fire` changed; the earlier schema had no separate operator-mode state |

Unqualified field names in the table are under `vehicle.state.flight.settings`,
except `master_mode.mode`, which is under `vehicle.state`. During the on-foot
run, no discrete decoded field changes were observed in the action windows;
actor hunger, thirst and heart rate changed throughout both runs. Other numeric
fields also changed in some seated windows. These values can change naturally,
so they cannot be attributed to an action merely from timing.

The table reports time correlation, **not proof of causation**: adjacent actions
can have delayed effects. For example, gear DEPLOYING → DEPLOYED occurred during
the subsequent `v_ifcs_gsafe_off` window, and gear RETRACTING → RETRACTED
occurred during `v_transform_retract`. A response of `OK` does not prove a
visible or persistent state change; an unchanged decoded field does not prove
the action did nothing. Values were compared when the same decoded field was
available in successive section snapshots; absent messages and repeated-entry
additions/removals are not interpreted as value changes. Ordinary proto3
scalars decode to defaults when omitted, so a decoded `false` is not proof of
an explicitly transmitted false value. Empty response messages do not explain
the `FAILED` or `FILTERED` results. The raw recordings remain local because
they may contain player and vehicle data.

## Developer terminal viewer

For local development, run the separate terminal tool from the repository root:

```sh
dotnet run --project tools/TelemetryDebug
dotnet run --project tools/TelemetryDebug -- 2942
dotnet run --project tools/TelemetryDebug -- 2942 vehicle
```

The optional arguments are the game gRPC port (default `2942`) and a section
filter: `header`, `vehicle`, `weapons`, `events`, `actor`, `force_feedback`,
`turret` or `game`.
When authentication is required, set `VERSE_DATA_GATEWAY_GAME_PASSPHRASE` in
the tool's environment; the passphrase is deliberately not accepted as a
command-line argument. The tool connects directly to `127.0.0.1`, independently
of the gateway and its MFD field selection. It requires the .NET SDK and the
game's telemetry service to be enabled; see [setup](../README.md#windows-quick-start).
Stop with Ctrl+C. It is a development tool, not bundled in the application.

The display refreshes once per second and retains the most recent message for
each section, with its receive age. A newer section replaces the entire previous
section; it is not a history and may miss intermediate values and events.
Disconnects clear the display before reconnecting. Raw scalar values are shown
without MFD scaling, including non-finite floats and numeric enum values.
`<omitted>` means the field was not encoded in that section: proto3 can omit
actual default values, so it does not prove that the game value is unavailable.
Empty repeated fields appear as `[]`; unknown protobuf fields are not displayed.
The output can include sensitive in-game information; it is not written to a
file by the tool, but terminal scrollback or redirection can retain it.

## Developer game mock

The standalone mock provides synthetic game-side gRPC telemetry and controls
without running Star Citizen. Install the .NET SDK selected by
[`global.json`](../global.json), then run from the repository root:

```sh
dotnet run --project tools/TelemetryMock
dotnet run --project tools/TelemetryMock -- 29422
```

The optional argument is the port (`1024`–`65535`, default `2942`). Configure
the gateway's **Game** port to match and explicitly start collection as usual.
Keep the game service stopped or use a different port: only one process can
listen on the same address and port. The mock listens exclusively on
`127.0.0.1` using unencrypted HTTP/2. Run it on the same operating system as
the gateway: WSL/Linux loopback is not the Windows gateway's loopback. It is a
developer tool, not bundled with the Windows installer.

The mock accepts unauthenticated calls by default. To exercise the protected
PTU path, set `VERSE_DATA_GATEWAY_GAME_PASSPHRASE` in the mock process
environment before starting it, and enter the same value under **Settings >
Game > Telemetry passphrase** in the gateway. The mock requires the Bearer
header on all three RPCs and returns `UNAUTHENTICATED` for a missing, incorrect
or duplicated authorization header. Restart it after changing the variable.
The [terminal viewer](#developer-terminal-viewer) uses the same variable in
its own process environment. An unset or empty variable disables mock
authentication; the gateway can send a passphrase even in that mode.
Environment variables can be visible to local processes or inherited by child
processes, so use a separate test passphrase and clear it afterward.

The mock starts with a seated synthetic pilot, a fictional ship and changing
flight and actor values. It streams roughly every 52 ms, accepts multiple
clients, and shares state across them. On foot, vehicle and weapon sections
are omitted. It also generates synthetic frame headers, game/debug, location,
contract and quantum-travel data. Values, timing, action effects and the included extra sections
are synthetic, not a game recording or claims about game behavior. Proto3
ordinary scalar defaults may be omitted on the wire, so the gateway may show
zero numeric values as **Unknown**, as with a real game stream.

Enter these commands in the mock's terminal; `help` repeats the list:

| Command | Effect |
|---|---|
| `seat` | Set the simulated pilot seated; emit `ACTOR_ENTER_SEAT` on a transition. |
| `foot` | Set the simulated pilot on foot; emit `ACTOR_LEAVE_SEAT` on a transition. |
| `shields on`, `shields off`, `shields mixed` | Set both shield power fields on or off, or set generator on and emitter off. |
| `limiter active`, `limiter filtered` | Allow or filter simulated speed-limiter actions; does not change the limiter state. |
| `event spawn`, `event dead`, `event respawn`, `event downed` | Emit the corresponding actor event. |
| `event enter-seat`, `event leave-seat` | Emit that event without changing the simulated seat state. |

Events reach streams active at the time of the command once each; new streams
do not receive past events. If a client cannot consume its bounded event
queue, its stream fails explicitly and must reconnect. Console EOF leaves the
server running without interactive commands. Stop with Ctrl+C.

The mock lists the 191 actions from the observed catalogue below. It models
lights, gear, VTOL, transformation, doors and door locks, IFCS G-safe, ESP,
proximity assist, coupling, speed limiter, gravity and wind compensation, stability, core and
command behavior, master mode, advanced HUD, light amplification, weapon
gimbals, PIP settings and staggered fire, and whole-ship, weapon, thruster and
shield power. Their state changes are
visible in subsequent telemetry while seated. The mock simulates a two-second
landing-gear transition and independently retains the SCM and NAV HUD states.
Shield toggles turn both fields off when both are on, and otherwise turn both
on. The flight, scan, mining and salvage mode controls set a synthetic operator
mode. Scanning actions return `MAP_INACTIVE` outside scan mode; in scan mode
they return `OK` with a message that scan results are not simulated. Mining and
salvage actions return `MAP_INACTIVE` because the mock has no such equipment.
Speed-limiter actions can be switched between `OK` and `FILTERED` with the
`limiter` console command; this is a test control, not a model of the game's
filter conditions. On/off/toggle affect synthetic telemetry, while up/down
accept presses and holds without simulating a numeric limit. Radar ping also
accepts presses and holds while seated, but produces no simulated radar result.
The mock emergency-exit action sets the actor on foot and emits its synthetic
seat-leave event; the live check did not establish game event delivery.
These are deliberately simplified simulations, not evidence that the game
behaves identically. Other listed
actions return `FAILED` with a message that they are not simulated; they do
not pretend to succeed. Unknown actions return `UNKNOWN_ACTION`, holds on
non-holdable actions return `HOLD_NOT_ALLOWED`, and simulated vehicle actions
on foot return `MAP_INACTIVE`. FOIP view remains unsimulated. The mock
validates a supplied hold as 1–5000 ms, matching the gateway's limits rather
than asserting game limits.

Use the gateway's normal local MFD field selection and pairing to exercise the
full path, or connect the [terminal viewer](#developer-terminal-viewer) to
the mock's port. Telemetry and simulated actions stay in memory; no game
telemetry or player data is loaded from the PTU installation. The existing
MFD network and privacy warnings still apply. The mock cannot establish
compatibility with the current PTU; repeat live tests when available.

## Service and wire contract

The proto3 package is `sc.game.telemetry.v1`; the service is
`GameTelemetryService`. The gRPC paths are:

| Method | Request | Response | Shape |
|---|---|---|---|
| `/sc.game.telemetry.v1.GameTelemetryService/TelemetryStream` | `TelemetryStreamRequest` (empty) | `TelemetryStreamResponse` | unary request, server stream |
| `/sc.game.telemetry.v1.GameTelemetryService/ListTriggerableActions` | `ListTriggerableActionsRequest` (empty) | `ListTriggerableActionsResponse` | unary |
| `/sc.game.telemetry.v1.GameTelemetryService/TriggerGameAction` | `TriggerGameActionRequest` | `TriggerGameActionResponse` | unary |

Numbers below are **protobuf field tags**, not values or indexes. Message fields
have presence. `optional` scalars and enums have explicit presence; ordinary
proto3 scalars do not distinguish an absent value from the default at the
generated API level. `repeated` fields are lists. A wire-omitted ordinary
scalar is not proof that the game measured a default value. Units, ranges,
freshness, ordering semantics, server timestamps and action-to-field mappings
are not specified by these descriptors.

### Telemetry envelope

`TelemetryStreamResponse` reserves tag 2 and has message fields:

| Tag | Field | Type |
|---:|---|---|
| 1 | `header` | `FrameHeader` |
| 3 | `vehicle` | `VehicleFrame` |
| 4 | `weapons` | `WeaponsFrame` |
| 5 | `events` | `EventsFrame` |
| 6 | `actor` | `ActorFrame` |
| 7 | `force_feedback` | `ForceFeedbackFrame` |
| 8 | `turret` | `TurretFrame` |
| 9 | `game` | `GameFrame` |

The schema does not require every section in every response. `VehicleFrame`
reserves tag 1 and has `state: VehicleState` at tag 2.

### Actions

`ListTriggerableActionsResponse` has `repeated TriggerableAction actions = 1`.
Each `TriggerableAction` contains `string action_name = 1`, `string category
= 2`, and `bool holdable = 3`. The descriptor does **not** enumerate valid
action names or categories, bind actions to telemetry fields, or guarantee that
a listed action can be executed in the current game context.

`TriggerGameActionRequest` has `string action_name = 1` and `optional uint32
hold_ms = 2`. The optional duration can be absent, distinct from present zero;
the proto does not specify a permitted range. `TriggerGameActionResponse` has
`TriggerGameActionStatus status = 1` and `string message = 2`. Status values:

| Number | Full enum name |
|---:|---|
| 0 | `TRIGGER_GAME_ACTION_STATUS_UNSPECIFIED` |
| 1 | `TRIGGER_GAME_ACTION_STATUS_OK` |
| 2 | `TRIGGER_GAME_ACTION_STATUS_UNKNOWN_ACTION` |
| 3 | `TRIGGER_GAME_ACTION_STATUS_MAP_INACTIVE` |
| 4 | `TRIGGER_GAME_ACTION_STATUS_RATE_LIMITED` |
| 5 | `TRIGGER_GAME_ACTION_STATUS_FAILED` |
| 6 | `TRIGGER_GAME_ACTION_STATUS_HOLD_NOT_ALLOWED` |
| 7 | `TRIGGER_GAME_ACTION_STATUS_FILTERED` |

These are names, not a complete specification of their causes. A response
status must be inspected; a successful RPC transport alone does not establish a
game-state change. The gateway's duration, authorization and dispatch limits
are separate from the game schema and are documented in
[PROTOCOL.md](PROTOCOL.md#game-controls).

## Telemetry message inventory

In the tables, `?` denotes a field explicitly marked `optional` in the
SDK source; all message fields also have protobuf presence. Names,
tags and type declarations remain definitive in
[`types.proto`](../proto/sc/game/telemetry/v1/types.proto).

### Vehicle

| Message | Fields: `tag name: type` |
|---|---|
| `VehicleState` | `1 name: string`, `2 class_name: string`, `3 manufacturer: string`, `4 type: VehicleType`, `5 lights_enabled: bool`, `6 doors: VehicleDoorState?`, `7 annunciators: VehicleAnnunciator?`, `8 flight: VehicleFlight?`, `9 power: VehiclePowerState?`, `10 shields: VehicleShields?`, `11 health: float?`, `12 master_mode: VehicleMasterModeState?`, `13 quantum_travel: VehicleQuantumTravel?` |
| `VehicleDoorState` | `1 open_state: DoorOpenState`, `2 lock_state: DoorLockState` |
| `VehicleFlight` | `1 state: VehicleFlightState`, `2 settings: VehicleFlightSettings`, `3 instruments: VehicleFlightInstruments` |
| `VehicleFlightState` | `1 is_landed: bool`, `2 gear: VehicleComponentDeploymentState?`, `3 vtol: VehicleComponentDeploymentState?`, `4 transformation: VehicleComponentDeploymentState?` |
| `VehicleFlightSettings` | `1 ifcs_coupled: Availability`, `2 ifcs_esp: Availability`, `3 ifcs_gravity_compensation: Availability`, `4 ifcs_g_safe: Availability`, `5 ifcs_cruise_mode: Availability`, `6 ifcs_spacebreak_enables_boost: bool`, `7 ifcs_speed_limiter: Availability`, `8 ifcs_proximity_assist: Availability`, `9 ifcs_proximity_assist_landing: Availability`, `10 ifcs_stability: Availability`, `11 ifcs_core: Availability`, `12 advanced_hud_enabled_scm: bool`, `13 advanced_hud_enabled_nav: bool`, `14 advanced_hud_labels: bool`, `15 course_prediction: bool`, `16 ifcs_wind_compensation: Availability`, `17 ifcs_g_safe_disabled_by_boost: bool`, `18 ifcs_command_behaviour: Availability`, `19 flight_light_amplification: bool` |
| `VehicleFlightInstruments` | `1 speed: float`, `2 hydrogen_fuel: float`, `3 quantum_fuel: float?`, `4 g_meter: Gauge?`, `5 boost: VehicleThrusterBoost`, `6 altitude: float?`, `7 radar_altitude: float`, `8 vertical_speed_indicator: float`, `9 atmospheric_density: float`, `10 heading: float` |
| `VehicleThrusterBoost` | `1 engaged: bool`, `2 output: float`, `3 reserves: float`, `4 critical: bool` |
| `VehiclePowerState` | `1 powerplants: bool`, `2 engines: bool`, `3 weapons: bool`, `4 coolers: bool`, `5 life_support: bool`, `6 gravity_generators: bool`, `7 sensors: bool`, `8 shield_generators: bool`, `9 shield_emitters: bool` |
| `VehicleAnnunciator` | `1 pwr`, `2 wpn`, `3 thr`, `4 shld`, `5 cool`, `6 qdrv`, `7 radr`, `8 prox`, `9 hit`, `10 misl`: all `AnnunciatorState` |
| `VehicleShields` | `1 level: float`, `2 faces: repeated float` |
| `VehicleMasterModeState` | `1 mode: VehicleMasterMode`, `2 spooled: bool` |
| `VehicleQuantumTravel` | `1 state: QuantumTravelState`, `2 spool_ratio: float`, `3 calibration_ratio: float`, `4 destination: LocationName?`, `5 eta_seconds: float?`, `6 remaining_distance_m: double?` |
| `Availability` | `1 enabled: bool`, `2 active: bool` |
| `Gauge` | `1 current: float`, `2 max: float` |

### Weapons, events, actor, force feedback and turret

| Message | Fields: `tag name: type` |
|---|---|
| `WeaponsFrame` | `1 settings: WeaponsSettings`, `2 preset_index: uint32`, `3 preset_name: string`, `4 weapons: repeated WeaponState`, `5 countermeasures: repeated Countermeasures` |
| `WeaponsSettings` | `1 fallback_convergence_distance: bool`, `2 magnified_ui: bool`, `3 precision_lines: bool`, `4 staggered_fire: bool`, `5 use_lag_pips: bool`, `6 use_single_pips: bool`, `7 use_fading_pips: bool`, `8 gimbals_locked: bool` |
| `WeaponState` | `1 name: string`, `2 is_powered: bool`, `3 ready_to_fire: bool`, `4 contained_in_preset: bool` |
| `Countermeasures` | `1 type: CountermeasureType`, `2 amount: uint32` |
| `EventsFrame` | `1 events: repeated GameEvent` |
| `GameEvent` | `1 type: GameEventType` |
| `ActorFrame` | `1 vitals: ActorVitals`, `2 state: ActorState`, `3 environment: ActorEnvironment` |
| `ActorVitals` | `1 health: Gauge`, `2 oxygen: Gauge`, `3 hunger: Gauge`, `4 thirst: Gauge`, `5 body_temperature: Gauge`, tag 6 reserved, `7 heart_rate: float`, `8 gravity: float`, `9 pressure: float`, `10 intoxication_level: int32` |
| `ActorState` | `1 locomotion: ActorLocomotionState`, `2 crew_role: ActorCrewRole`, `3 seat_name: string`, `4 uec_balance: int64`, `5 operator_mode: ActorOperatorMode?`, `6 location: ActorLocation?`, `7 tracked_contract: ActorContract?`, `8 crime_stat: uint32`, `9 player_name: string` |
| `ActorEnvironment` | `1 external_temperature: float`, `2 ambient_radiation_rate: float`, `3 breathable_atmosphere: bool` |
| `ActorLocation` | `1 hierarchy: repeated LocationName`, `2 jurisdiction: LocationName?`, `3 armistice_zone: bool` |
| `LocationName` | `1 id: string`, `2 display_name: string` |
| `ActorContract` | `1 revision: uint32`, `2 details: ContractDetails?` |
| `ContractDetails` | `1 contract_id: string`, `2 title: string`, `3 giver_name: string`, `4 current_objective: ContractObjective?`, `5 objectives_completed: uint32`, `6 objectives_total: uint32`, `7 ends_at_unix_ms: int64?` |
| `ContractObjective` | `1 text: string` |
| `ForceFeedbackFrame` | tag 1 reserved, `2 angular: FeedbackAxes`, `3 linear: FeedbackAxes`, `4 gunfire: float`, `5 stick_shaker: float` |
| `FeedbackAxes` | `1 x: AxisFeedback`, `2 y: AxisFeedback`, `3 z: AxisFeedback` |
| `AxisFeedback` | `1 resistance: float`, `2 damping: float` |
| `TurretFrame` | `1 light_amplification: bool` |

### Frame header and game

| Message | Fields: `tag name: type` |
|---|---|
| `FrameHeader` | `1 sequence: uint64`, `2 game_time_unix_ms: int64` |
| `GameFrame` | `1 state: GameState`, `2 menu_open: bool`, `3 game_mode: string`, tag 4 reserved, `5 debug: GameDebugInfo?` |
| `GameDebugInfo` | `1 fps: float`, `2 frame_time_ms: float`, `3 main_thread_ms: float`, `4 render_thread_ms: float`, `5 gpu_ms: float?`, `6 vram: VideoMemory?`, `7 network: NetworkStats?`, `8 server: ServerPerformance?`, `9 universe_time_unix_ms: int64`, `10 shard_id: string?`, `11 shard_name: string?` |
| `VideoMemory` | `1 used_mb: uint32`, `2 budget_mb: uint32` |
| `NetworkStats` | `1 ping_ms: float`, `2 packet_loss_percent: float`, `3 bits_per_second_in: uint32`, `4 bits_per_second_out: uint32` |
| `ServerPerformance` | `1 fps: float`, `2 min_frame_time_ms: float`, `3 max_frame_time_ms: float`, `4 hitch_count: uint32` |

### Telemetry enums

Enum names below omit the common prefix shown in each row; numbers are wire
values. Nested enum names are qualified by their containing message.

| Enum | Prefix | Suffixes and numbers |
|---|---|---|
| `VehicleComponentDeploymentState` | `VEHICLE_COMPONENT_DEPLOYMENT_STATE_` | `UNSPECIFIED=0`, `RETRACTED=1`, `DEPLOYING=2`, `DEPLOYED=3`, `RETRACTING=4` |
| `VehicleType` | `VEHICLE_TYPE_` | `UNSPECIFIED=0`, `SPACESHIP=1`, `GROUND=2`, `GRAVLEV=3`, `BOAT=4` |
| `VehicleMasterMode` | `VEHICLE_MASTER_MODE_` | `UNSPECIFIED=0`, `NAVIGATION=1`, `SCM=2`, `STEALTH=3` |
| `ActorLocomotionState` | `ACTOR_LOCOMOTION_STATE_` | `UNSPECIFIED=0`, `ON_FOOT=1`, `EVA=2`, `SEATED=3` |
| `ActorCrewRole` | `ACTOR_CREW_ROLE_` | `UNSPECIFIED=0`, `PILOT=1`, `GUNNER=2`, `CREW=3` |
| `ActorOperatorMode` | `ACTOR_OPERATOR_MODE_` | `UNSPECIFIED=0`, `INACTIVE=1`, `FLIGHT=2`, `COMBAT=3`, `TURRET=4`, `MISSILE=5`, `SCANNING=6`, `MINING=7`, `QUANTUM_NAVIGATION=8`, `REFUEL=9`, 10 reserved, `SALVAGE=11` |
| `QuantumTravelState` | `QUANTUM_TRAVEL_STATE_` | `UNSPECIFIED=0`, `OFF=1`, `IDLE=2`, `ALIGNING=3`, `TRAVELING=4`, `COOLDOWN=5` |
| `GameState` | `GAME_STATE_` | `UNSPECIFIED=0`, `FRONT_END=1`, `LOADING=2`, `IN_GAME=3` |
| `VehicleDoorState.DoorOpenState` | `DOOR_OPEN_STATE_` | `UNSPECIFIED=0`, `OPENED=1`, `CLOSED=2` |
| `VehicleDoorState.DoorLockState` | `DOOR_LOCK_STATE_` | `UNSPECIFIED=0`, `UNLOCKED=1`, `LOCKED=2` |
| `VehicleAnnunciator.AnnunciatorState` | `ANNUNCIATOR_STATE_` | `UNSPECIFIED=0`, `NOMINAL=1`, `OFF=2`, `MINOR_FLASHING=3`, `MINOR_ON=4`, `MAJOR_FLASHING=5`, `MAJOR_ON=6` |
| `Countermeasures.CountermeasureType` | `COUNTERMEASURE_TYPE_` | `UNSPECIFIED=0`, `DECOY=1`, `NOISE=2` |
| `GameEvent.GameEventType` | `GAME_EVENT_TYPE_` | `UNSPECIFIED=0`, `ACTOR_SPAWN=1`, `ACTOR_DEAD=2`, `ACTOR_ENTER_SEAT=3`, `ACTOR_LEAVE_SEAT=4`, `ACTOR_RESPAWN=5`, `ACTOR_DOWNED=6` |

The SDK schema exposes both vehicle master mode and actor
operator mode. The action API does not establish that an action and a
similarly named telemetry field represent the same state.

## Observed action catalogue (not part of the proto)

The following is a snapshot from `ListTriggerableActions` on PTU
`5.0.205.26720`, captured on 2026-12-18. It contains 191 actions in 17
categories. This is a runtime observation, **not an enum or allowlist defined
by the descriptor**, and may change with the build or game context. Query the
running game rather than relying on this snapshot. The five holdable actions
were `foip_viewownplayer`, `v_ifcs_speed_limiter_down`,
`v_ifcs_speed_limiter_up`, `v_invoke_ping`, and `v_scanning_trigger_scan`;
all other entries were reported as not holdable.

```text
lights_controller (3)
  v_lights
  v_lights_off
  v_lights_on

player (5)
  mobiglas
  toggle_flashlight
  toggleEquipHelmet
  v_starmap
  visor_wipe

player_choice (1)
  pc_pit_inventory

player_emotes (34)
  emote_agree
  emote_angry
  emote_atease
  emote_attention
  emote_blah
  emote_bored
  emote_bow
  emote_burp
  emote_cheer
  emote_chicken
  emote_clap
  emote_come
  emote_cry
  emote_dance
  emote_disagree
  emote_failure
  emote_flex
  emote_flirt
  emote_gasp
  emote_gloat
  emote_greet
  emote_laugh
  emote_launch
  emote_point
  emote_rude
  emote_salute
  emote_sit
  emote_sleep
  emote_smell
  emote_taunt
  emote_threaten
  emote_wait
  emote_wave
  emote_whistle

player_input_optical_tracking (7)
  foip_cyclechannel
  foip_viewownplayer
  headtrack_enabled
  headtrack_recenter_device
  hmd_recenter
  hmd_theater_mode_toggle
  hmd_toggle

seat_general (26)
  v_close_all_doors
  v_eject
  v_emergency_exit
  v_enter_remote_turret_1
  v_enter_remote_turret_2
  v_enter_remote_turret_3
  v_light_amplification_off
  v_light_amplification_on
  v_light_amplification_toggle
  v_lock_all_doors
  v_lock_all_ports
  v_open_all_doors
  v_operator_mode_cycle_back
  v_operator_mode_cycle_forward
  v_set_flight_mode
  v_set_guns_mode
  v_set_mining_mode
  v_set_quantum_mode
  v_set_refuel_mode
  v_set_salvage_mode
  v_set_scan_mode
  v_toggle_all_doorlocks
  v_toggle_all_doors
  v_toggle_all_portlocks
  v_unlock_all_doors
  v_unlock_all_ports

spaceship_docking (1)
  v_toggle_docking_request

spaceship_general (2)
  v_flightready
  v_self_destruct

spaceship_mining (6)
  v_jettison_volatile_cargo
  v_mining_use_consumable1
  v_mining_use_consumable2
  v_mining_use_consumable3
  v_mining_use_permanent_modifier
  v_toggle_mining_laser_type

spaceship_movement (51)
  v_atc_loading_area_request
  v_atc_request
  v_toggle_landing_system
  v_deploy_landing_system
  v_retract_landing_system
  v_flight_advanced_hud_off
  v_flight_advanced_hud_on
  v_flight_advanced_hud_toggle
  v_ifcs_command_off
  v_ifcs_command_on
  v_ifcs_command_toggle
  v_ifcs_core_off
  v_ifcs_core_on
  v_ifcs_core_toggle
  v_ifcs_gravity_compensation_off
  v_ifcs_gravity_compensation_on
  v_ifcs_gravity_compensation_toggle
  v_ifcs_toggle_gforce_safety
  v_ifcs_gsafe_on
  v_ifcs_gsafe_off
  v_ifcs_proximity_assist_off
  v_ifcs_proximity_assist_on
  v_ifcs_proximity_assist_toggle
  v_ifcs_reset_gmeter_max
  v_ifcs_speed_limiter_down
  v_ifcs_speed_limiter_off
  v_ifcs_speed_limiter_on
  v_ifcs_speed_limiter_toggle
  v_ifcs_speed_limiter_up
  v_ifcs_stability_off
  v_ifcs_stability_on
  v_ifcs_stability_toggle
  v_ifcs_throttle_set_normal
  v_ifcs_throttle_set_sticky
  v_ifcs_throttle_swap_mode
  v_ifcs_toggle_esp
  v_ifcs_vector_decoupling_off
  v_ifcs_vector_decoupling_on
  v_ifcs_vector_decoupling_toggle
  v_ifcs_wind_compensation_off
  v_ifcs_wind_compensation_on
  v_ifcs_wind_compensation_toggle
  v_master_mode_cycle
  v_master_mode_set_nav
  v_master_mode_set_scm
  v_transform_cycle
  v_transform_deploy
  v_transform_retract
  v_vtol_off
  v_vtol_on
  v_vtol_toggle

spaceship_power (12)
  v_power_set_off
  v_power_set_on
  v_power_set_shields_off
  v_power_set_shields_on
  v_power_set_thrusters_off
  v_power_set_thrusters_on
  v_power_set_weapons_off
  v_power_set_weapons_on
  v_power_toggle
  v_power_toggle_shields
  v_power_toggle_thrusters
  v_power_toggle_weapons

spaceship_quantum (1)
  v_toggle_qdrive_engagement

spaceship_radar (1)
  v_invoke_ping

spaceship_salvage (16)
  tractor_beam_vehicle_decrease_distance
  tractor_beam_vehicle_increase_distance
  v_salvage_cycle_modifiers_focused
  v_salvage_cycle_modifiers_left
  v_salvage_cycle_modifiers_right
  v_salvage_cycle_modifiers_structural
  v_salvage_decrease_beam_spacing
  v_salvage_focus_all_heads
  v_salvage_focus_disintegrate
  v_salvage_focus_fracture
  v_salvage_focus_left
  v_salvage_focus_right
  v_salvage_increase_beam_spacing
  v_salvage_reset_gimbal
  v_salvage_toggle_beam_spacing_axis
  v_salvage_toggle_gimbal_mode

spaceship_scanning (3)
  v_dec_scan_focus_level
  v_inc_scan_focus_level
  v_scanning_trigger_scan

spaceship_target_hailing (1)
  v_target_hail

spaceship_weapons (21)
  v_weapon_gimbals_state_set_locked
  v_weapon_gimbals_state_set_unlocked
  v_weapon_gimbals_state_toggle
  v_weapon_pip_combination_type_set_combined_weapon_group
  v_weapon_pip_combination_type_set_single
  v_weapon_pip_combination_type_toggle
  v_weapon_pip_fade_off
  v_weapon_pip_fade_on
  v_weapon_pip_fade_toggle
  v_weapon_pip_prec_line_off
  v_weapon_pip_prec_line_on
  v_weapon_pip_prec_line_toggle
  v_weapon_pip_set_lag
  v_weapon_pip_set_lead
  v_weapon_pip_toggle_lead_lag
  v_weapon_staggered_fire_off
  v_weapon_staggered_fire_on
  v_weapon_staggered_fire_toggle
  v_weapon_ui_scale_off
  v_weapon_ui_scale_on
  v_weapon_ui_scale_toggle
```

For live test results and their limitations, see
[Authenticated live check](#authenticated-live-check). The game
controls permission and other operational constraints are described in the
[setup guide](../README.md#windows-quick-start) and
[gateway protocol](PROTOCOL.md#game-controls).
