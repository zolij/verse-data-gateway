# Receiver protocol v1

The receiver is **not included**. Any implementation can accept this protocol,
directly or through a WebSocket-capable reverse proxy. Cloudflare is optional.
The [JSON Schema](telemetry.schema.json) is the normative message shape.

## Data sharing and approval

**Send only to a receiver whose operator you trust.** Depending on the checked
fields and game availability, telemetry can disclose player/vehicle names,
locations, contract details, shard/game identifiers, vehicle state, actor
vitals and events. The receiver operator controls retention, access and further
use, including sharing received data. WSS protects traffic in transit, but the
receiver and any TLS-terminating proxy can read it. Previously sent data cannot
be recalled by the gateway.

In **Settings > Remote fields**, select individual leaf fields. Checking a group
selects every field in it; **Select all** can include private values, and
**Clear all** clears the remote selection only. This allowlist is independent
of **MFD fields**, starts empty and does not automatically include new protocol
fields. Only selected known paths are read into remote snapshots/statistics;
selected repeated leaves are arrays, not whole objects or implicitly selected
names. Selecting `events.events.type` enables the event list.

Each batch includes the following disclosure:

- **Selected game data:** latest snapshots with receive timestamps and
  last-known markers; applicable numeric window statistics (count, minimum,
  maximum, mean, last value and invalid count); selected event types with
  local sequence numbers and receive timestamps.
- **Technical batch metadata, not selectable:** type, application/schema
  versions, generated session/stream/batch IDs, batch sequence, UTC window
  times, received-frame counts and batch/event loss counters. Frame counts
  include frames without selected values, but not their unselected values.
- **Connection data:** the configured API key in the receiver's Bearer
  authentication header, plus normal network metadata such as the source IP
  address visible to the receiver and hosting/network providers. The local
  game passphrase is never forwarded to the remote receiver.

**Apply settings** requires explicit approval when enabling remote upload,
including an off/on toggle in the same settings session, changing its enabled
receiver's full URL, or adding remote fields. The dialog shows the final
receiver, a scrollable full list of selected field paths and data/trust notices.
The acknowledgement is initially unchecked; choose **Approve remote upload**
to proceed. Cancel or closing the dialog does not apply settings or stop an
existing collection. Removing fields, disabling upload and unrelated changes
do not require new approval. Incomplete settings may be saved, but collection
cannot upload until the receiver, API key and at least one field are configured.
Completing the receiver or expanding the field selection requests approval.
Existing enabled configurations remain enabled when unchanged; collection
starts, automatic startup and reconnects do not ask again.

**Game-data sharing is one-way: game > gateway > remote receiver.** The remote
receiver cannot send instructions to the game or trigger game actions through
this connection. Receiver acknowledgements, errors/rate limits and WebSocket
ping/pong are delivery-protocol responses, not a game-control channel.
Unexpected message types are rejected. Paired local MFD displays have a
separate interface that can trigger game-supported actions.

## Connection and authentication

The user configures a full `wss://` URL, for example
`wss://telemetry.example.org/v1/telemetry/stream`. The path is not hardcoded.
Credentials, query parameters and fragments are not accepted in endpoint URLs.
The native client sends `Authorization: Bearer <api-key>` on the HTTP Upgrade.
The receiver must authenticate **before** accepting the WebSocket. Use 401/403
to reject authentication/authorization. API keys must be revocable.

No browser login, JavaScript challenge, provider cookie, Cloudflare SDK,
SignalR negotiation, HTTP fallback, or Access service token is required/supported.
TLS certificate validation is never disabled. Redirects are rejected.

## Messages

Each UTF-8 text message contains one JSON object. Client batches are at most
1 MiB; receiver control messages are at most 16 KiB, including all fragments.
Both peers must handle WebSocket fragmentation. Binary messages are not used.

```json
{
  "type": "telemetry.batch",
  "schema_version": 1,
  "app_version": "0.1.0",
  "session_id": "00000000-0000-4000-8000-000000000001",
  "stream_id": "00000000-0000-4000-8000-000000000002",
  "batch_id": "00000000-0000-4000-8000-000000000003",
  "sequence": 1,
  "window_started_at": "2026-01-01T00:00:00Z",
  "window_ended_at": "2026-01-01T00:00:05Z",
  "frames_received": 2,
  "snapshot": {
    "vehicle.state.flight.instruments.speed": {
      "value": 20,
      "updated_at": "2026-01-01T00:00:04Z",
      "last_known": false
    }
  },
  "statistics": {
    "vehicle.state.flight.instruments.speed": {
      "count": 2, "min": 0, "max": 20, "mean": 10, "last": 20,
      "invalid_count": 0
    }
  },
  "events": [],
  "loss": { "batches_dropped": 0, "events_dropped": 0 }
}
```

This example is synthetic. Field paths use protobuf snake_case names, without
list indices. Snapshot values are flattened **leaves**, not whole unfiltered
protobuf objects. Repeated leaves are arrays in source order; optional absent
list values can be null. Names are not implicitly selected alongside list values.
Only explicitly selected, known paths are sent. New/unknown fields are denied.
Player names, location, contract details and shard identifiers can be
sensitive; select them separately for each destination.

Batch and snapshot timestamps are local UTC receive/window times, **not server
simulation ticks**. Selected `header` and `game` fields are game-provided
values, not gateway timestamps; see the official SDK for their meanings.
The collection schedule is monotonic; wall-clock corrections may affect UTC
timestamps. A missing section retains its last snapshot with its original
`updated_at`; `last_known` marks disconnection, known inactive vehicle state,
or contract details awaiting a new revision.
Even `last_known: false` is not a freshness guarantee: always inspect `updated_at`.
A newly received section replaces its previous snapshot, including absent fields.
No prior stream snapshot survives a new game connection.

Tracked contract details are an exception: the game sends details only once per
revision. The gateway retains selected details with their original receive time.
While a new revision's details are pending, the previous details are marked
`last_known`. Stopping tracking, a missing actor or revision zero clears them;
new details also replace optional fields omitted from that revision.
Clearing the only selected contract fields may produce a batch with an empty
snapshot; receivers should treat each batch snapshot as the complete current
gateway snapshot rather than merging it into the previous one.

Statistics cover only new valid samples in this window. `mean` is sample-weighted,
not time-weighted. No invented units or scaling. Absent optional values do not
become zero; protobuf scalars without presence can legitimately be zero/false.
NaN, infinity and float32 maximum sentinel become null and increase
`invalid_count`. An all-invalid statistic has count zero and null aggregates.
Enums use descriptor names (unknown values use numeric strings). int64/uint64
are decimal strings. Enums, booleans, int64, heading and repeated fields do not
receive numeric statistics. Repeated values remain snapshots.

Events have local monotonic `sequence`, `received_at` and `type`; source duplicates
are retained because the source has no event identity. At most 1024 events are
retained per window, dropping oldest on overflow. Loss counters are cumulative
within this collection run. Batch loss is captured when the batch is sealed;
loss caused by later enqueue/transmission appears in a subsequent batch, if any.
Metadata counts received frames, including frames without selected data; it
does not reveal their unselected field values.

## Acknowledgement and replay

After accepting the **whole** batch under its documented persistence/queueing
guarantee, the receiver sends:

```json
{
  "type": "telemetry.ack",
  "schema_version": 1,
  "batch_id": "00000000-0000-4000-8000-000000000003"
}
```

Only one batch is in flight. ACK timeout is 30 seconds; the connection is
aborted and retried on timeout. A completed socket send or HTTP 101 is not an ACK.
Wrong/duplicate/out-of-order ACKs are protocol errors, not permission to remove
queued data. The receiver must not emit unsolicited or duplicate ACKs.

After reconnect the same batch ID and exact serialized payload are replayed.
The receiver must deduplicate atomically by API principal and batch ID, including
across backend instances and server restarts, for its entire replay retention
period. ACK lost after commit must result in the same ACK on replay, without
reapplying the data. ACK means accepted, not that downstream analytics completed.
There is **no exactly-once delivery guarantee**: bounded RAM, exit, pause and
configuration changes can discard unacknowledged batches.

The queue holds at most 60 batches and 10 MiB serialized bytes, including the
reserved in-flight batch. Overflow evicts oldest waiting batches, never the
in-flight batch. A batch over 1 MiB is discarded and counted. Backlog is paced
to at most one send per configured interval, including after reconnect.

## Errors and liveness

The server can reply to the pending batch with:

```json
{
  "type": "telemetry.error",
  "schema_version": 1,
  "code": "rate_limited",
  "retry_after_seconds": 30
}
```

`rate_limited` delays reconnect; delay must be 1..86400 seconds. Other application
error codes stop collection/delivery and require user intervention. Error text
from the receiver is not displayed or logged. Unexpected message types, schema
versions, binary or oversized replies are fatal protocol errors.

Handshake 408/429/5xx, network faults, ordinary connection closes and ACK timeouts
retry with exponential backoff and jitter (base 1..60 seconds). Handshake
`Retry-After` seconds or HTTP dates are respected, capped at one day.
Other 3xx/4xx, including 401/403, stop delivery with a visible error; 403 may also
mean a proxy/WAF policy, not only an incorrect key. Close codes 1003/1007/1008/1009
stop delivery (as does protocol close 1002). No tight reconnect loop or automatic downgrade to plaintext.
When local MFD and remote upload are both enabled, permanent remote rejection
clears the remote queue and disables remote ingestion while the MFD continues.

The client uses WebSocket ping/pong (20-second interval, 10-second pong timeout).
This is transport liveness, not an empty telemetry batch or a remote-command
channel. The server must answer control frames. No game-control messages exist.
All telemetry fields start disabled; automatic collection is opt-in.
Remote-sharing approval is requested when applying the changes described above,
not on subsequent collection starts.

## Local MFD protocol

The optional phone/tablet MFD uses a separate unencrypted HTTP and WebSocket
interface on an explicitly selected LAN IPv4 address. It is off by default and
does not use the remote `telemetry.batch` protocol or API key.

MFD settings have an independent field allowlist. Static browser assets are
bundled with the Windows application. No CDN, analytics, external fonts or
runtime network downloads are used.

The browser receives `mfd.snapshot` schema v1 text messages. Each message is a
full replaceable snapshot and is published at a target cadence of 4 Hz
(250 ms). The message contains `session_id`, `stream_id`, `sequence`,
`connection_status`, `published_at`, `last_frame_at`, `last_frame_age_ms`,
`selected_fields`, `events`, `page_events`, `events_dropped`, and the available
selected `fields`.

When both `turret.light_amplification` and
`vehicle.state.flight.settings.flight_light_amplification` are selected and a
frame has arrived, `light_amplification_context` is `turret`, `cockpit`, or
`unavailable` for that frame. Turret takes precedence; leaving the seat marks
the context unavailable. It is omitted if either field is not selected, on
disconnect or pause, and before the first frame of a stream. Context is subject
to the same frame age checks as other live data.

Field entries contain `value`, `updated_at`, `last_known`, and `age_ms`. Invalid numbers
are represented as unavailable (`null`) values. Missing fields remain absent
from an otherwise complete snapshot; the `selected_fields` list distinguishes
unselected from selected-but-unavailable fields. The MFD checks numeric field
presence in the original protobuf payload: omitted numbers are unknown, not
zero, including numeric leaves inside repeated messages and 64-bit integers.
An explicitly encoded zero remains zero. Proto3 producers can omit genuine
zero values too; those cannot be distinguished from unavailable exports.
Boolean defaults remain `false`; remote batches retain their existing protobuf
default semantics. Ages are measured using the
server's monotonic clock at publication; the browser adds elapsed monotonic time
since receipt. A stream change or pause clears the
snapshot, and disconnection marks retained values as `last_known`. The browser
marks data stale after 2 seconds and labels disconnected and paused separately.

HTTP and WebSocket access are not confidential or authenticated by TLS.
Untrusted LAN clients must not be able to reach the interface. The gateway
requires explicit pairing: a valid one-use code immediately authorizes the
display without a separate PC approval. It supports at most 8 active approved
browser sessions; unauthenticated connections also reserve a slot. Fragmented
authentication messages are limited to 512 bytes and a 10-second deadline,
including a failed-authentication close handshake. Pairing request bodies are
limited to 4096 bytes, including chunked requests. Pairing codes are single-use
and expire after 2 minutes. The dashboard's QR code contains the MFD URL with
the code in its fragment; the browser removes the fragment and sends the code
to the pairing endpoint. A browser-generated identifier is included as the
display label. The browser stores its token and identifier in local storage,
scoped to the gateway origin; the PC persists approved device records and
SHA-256 token hashes in `mfd-devices.json`. Grants survive collection and
application restarts until revoked; revocation disconnects active sockets.
Re-pairing a generated browser identifier replaces its previous token and
disconnects its old sockets. When loading existing duplicate records for a
generated identifier, only the most recently approved permission is retained.
Other display labels are not treated as unique identifiers.
These mechanisms do not protect the unencrypted connection.

Each display has its own sender with at most one replaceable pending snapshot.
A send exceeding 5 seconds disconnects only that display; slow displays cannot
block updates to other clients. When selected, `events.events.type` contains
the latest 100 events in the current game stream, oldest first, including
duplicates. Empty event sections do not erase history. Its field timestamp
tracks the last event update; the browser labels this tile as history rather
than stale live data. `events_dropped` counts older events removed by this cap,
and the browser displays overflow warnings. Stream restarts and pauses clear
both the history and counter; disconnection retains them as last-known data.
The additive `events` array exposes the same retained history as
`{sequence, received_at, type}` records. Event sequence numbers increase for
each occurrence, including identical event types, and reset with `stream_id`.
They remain stable across repeated snapshots. If `events.events.type` is not
selected, this array is empty and event data is not exposed.
`page_events` contains the most recent occurrence of each known nonzero game
event type, ordered by event sequence. This small, schema-bounded list survives
history overflow, so page triggers do not depend on the 100-event history cap.
It follows the same selection, stream-reset and pause rules as `events`.

### Custom MFD profiles

Pages may contain an optional `trigger_events` array of known game-event names;
old profiles without it remain manual pages. Multiple events can target one
page, but an event may appear only once within a profile. Different profiles
can reuse the same events. Unknown, unspecified, null and duplicate trigger
configurations are rejected. Triggers persist and travel with profile
imports/exports, independently of telemetry field selection.

`GET /api/mfd/events` returns the known, nonzero protobuf game-event names to
approved displays, even when event telemetry is not selected. It uses the same
authentication and origin checks as the profile API and does not subscribe to
data or expose game-control RPCs.

Browsers apply page triggers only to the active saved profile. They baseline
the `page_events` occurrences on each WebSocket connection, then consume each new
per-stream event sequence once. A new game stream resets the cursor; initial
events in that new stream can trigger a page when the display is already
connected. Events consumed while editing, busy, inactive or disconnected do
not replay when switching resumes. If multiple new events match, the last
matching event chooses the page. Manual selection does not reset the cursor.
The editor requests confirmation before moving an assigned event to another
page, and cancelling leaves both pages unchanged. Moves are draft changes
until saved; no game commands or subscription changes are sent.

The browser has no built-in layouts. The editor offers optional combined-card
templates based on observed PTU correlations, not proof of causation.
Named, multi-page profiles are separate
from the telemetry snapshot and the gateway's field allowlist. Profile editing
does not change subscriptions, enable fields or send game commands.

The following same-origin HTTP endpoints require
`Authorization: Bearer <session_token>` using the token granted by the existing
pairing flow. Every paired display has profile read/write access; revoking
a device also revokes its profile API access. Tokens are never part of URLs or
profile files. Write requests require the gateway's exact `Origin`, and all
requests require its exact `Host`; foreign origins are rejected without CORS.
Responses use `Cache-Control: no-store`.

| Method | Path | Result |
| --- | --- | --- |
| GET | `/api/mfd/fields` | Enabled-field metadata, independent of whether values have arrived |
| GET | `/api/mfd/events` | Known nonzero game-event names for page triggers, independent of field selection |
| GET | `/api/mfd/actions` | Game action catalogue and local field eligibility |
| GET | `/api/mfd/action-library` | Known controls for editing, even when the game is unavailable |
| POST | `/api/mfd/actions/trigger` | Trigger a currently listed, eligible game action |
| GET | `/api/mfd/profiles` | Array of `{id, name, revision}` summaries |
| GET | `/api/mfd/profiles/{id}` | Full profile and revision ETag |
| POST | `/api/mfd/profiles` | Create a new profile; returns 201 and the saved document |
| PUT | `/api/mfd/profiles/{id}` | Replace an existing profile with revision precondition |
| DELETE | `/api/mfd/profiles/{id}` | Delete with revision precondition; returns 204 |

### Game controls

The action endpoints use the same host, origin and paired-device checks as the
profile API. Existing and newly paired devices can trigger game actions without
a separate gateway enable switch. HTTP is unencrypted: a network observer or
attacker may obtain credentials or alter commands. Use only a trusted LAN.
Remote telemetry receivers have no game-control channel.

`GET /api/mfd/action-library` returns known controls for editing, not a game
authorization list. It combines the documented PTU 5.0.205.26720 snapshot
with controls learned from successful live queries, saved in
`mfd-actions.json` under the gateway data directory. Entries may be outdated.
The editor can add them even if the corresponding field is not selected;
execution still requires the live checks described below. An unreadable or
unwritable action library is reported as an error rather than discarded.
Live controls remain available if remembering the catalogue fails: the live
response includes `X-Mfd-Action-Library-Error: unavailable`, and the editor
reports the problem. A failed library read falls back to live entries only.

`GET /api/mfd/actions` queries the game over loopback and returns entries
`{action_name, category, holdable, fields, enabled, mapping_verified}`.
`fields` lists the gateway's corresponding fields. A mapped action is enabled
when at least one of its corresponding fields is selected in MFD settings.
Unmapped actions do not require a field. `mapping_verified` is
`true` for the light on/off actions observed against live PTU telemetry,
`false` for associations not live-verified, and `null` for
unmapped actions. Other listed actions are available as standalone controls.
The list and game-side allowlist can change independently of gateway profiles.
Only one catalogue query, including the trigger-time eligibility check, can be
in flight at a time; concurrent requests receive HTTP 429 `action_busy`.

The [official SDK field catalogue](https://github.com/cig-oss/starcitizen-sdk/blob/sc-5.0.4/crates/sc-field-catalog/fields.toml)
specifies the mirrored toggle bindings for lights, deployment, doors, IFCS,
power, light amplification and weapon settings. Other associations, including
non-toggle actions, can be name-based and are not proof of a state transition.
The shield toggle requires the generator power field. Refer to the action
catalogue for each exact association. Related values need not represent the
same state: shield charge is not the on/off state of a shield generator.

Recognizable, unmodified built-in combined templates from earlier versions are
converted once on profile store load and persisted atomically with a new profile
revision. Customized cards and profiles that would exceed size limits are left
unchanged. SDK-matched field and toggle pairs in combined cards use fresh
telemetry for their switch state. IFCS switches require fresh `enabled` and
`active` values and disable when unavailable; coupled flight and gimbals invert
the field for the explicitly labelled decoupling and gimbals-free switches.
Landing gear and VTOL switches are disabled for unknown and transition states.
SCM and NAV HUD readings remain independent of the separate HUD action.
System Power displays generator and emitter separately and its shield switch
follows the generator alone. When all nine power fields are combined with the
all-power toggle, only nine true values mean “All on”; any false value means
“Not all on”. Light amplification uses the current seat context described above
and requires both fields. Stale, unavailable or last-known data cannot establish
a current switch state. These display rules do not change game-side
authorization.

`POST /api/mfd/actions/trigger` accepts `{"action_name":"v_invoke_ping",
"hold_ms":500}`. Omit `hold_ms` for an ordinary press. If supplied, it must be
an integer from 1 through 5000 and the game must list that action as holdable.
The 5000 ms limit is a gateway safety limit, not a verified game maximum;
a 500 ms radar ping was observed in PTU `5.0.202.10025` and
`5.0.205.26720`.
The gateway re-reads the game catalogue and checks eligibility, active
telemetry, approval, one concurrent request and a 250 ms minimum between
dispatches. Writes require the exact Origin. Bodies are limited to 4096 bytes;
requests have deadlines and are not automatically retried.

An HTTP 200 response contains `{status, message}` from the game, including
non-success statuses such as `UnknownAction`, `MapInactive`, `RateLimited`,
`Failed`, `HoldNotAllowed` or `Filtered`. `Ok` means the game accepted the
request, not that a particular telemetry state was observed. Gateway validation,
authorization, busy and game/RPC failures use HTTP errors with `{error,
message}`. A timeout, disconnect or device revocation cannot undo a dispatched
action; a lost response leaves its outcome unknown. A hold is an interval
requested from the game, not a separately cancellable press/release stream.
The game must itself permit external actions via
`server.game.telemetry.trigger.actions.enabled`.

Field metadata entries contain `path`, `type` (lowercase protobuf scalar type),
`repeated`, `enum_values`, `numeric`, `display_format`, and `maximum_field`.
`numeric` identifies scalar types that can be safely percentage-formatted;
int64/uint64 wire strings are excluded. `maximum_field` identifies a gauge's
companion maximum, if applicable; it does not enable that field.
`display_format` may also be `timestamp_utc` for SDK Unix-millisecond fields.
Only fields enabled in the MFD allowlist are
listed. Existing field-value entries and the 4 Hz snapshot cadence are unchanged.

Profile GET, POST and PUT responses use a strong revision ETag such as `"2"`.
PUT and DELETE require `If-Match: "2"`; PUT also requires the same profile
`id` and `revision` in the body. Revision checking and persistence are
serialized. The final saved document, including its incremented revision, must
also fit the 512 KiB profile limit; rejection leaves the previous file intact.
An outdated/deleted profile returns 412; a missing precondition
returns 428. No last-writer-wins or automatic overwrite is supported.
The summary list has a content ETag and accepts `If-None-Match`, returning 304
when unchanged. A 304 confirms only the cached summaries, not that the active
profile revision has been applied. Browsers reconcile that revision on every
poll, retrying failed or superseded profile fetches even when the list is unchanged.
Browsers poll it independently of telemetry, preserve editing
drafts on remote changes, and keep active profile/page selection per browser.

Example saved profile:

```json
{
  "schema_version": 1,
  "id": "d30f41f2-4869-4dc6-8199-b6cffb7ce421",
  "revision": 1,
  "name": "My MFD",
  "pages": [{
    "id": "8beaa358-5dac-4ea5-bb5e-cab25d9d974d",
    "name": "Flight",
    "trigger_events": ["GAME_EVENT_TYPE_ACTOR_ENTER_SEAT"],
    "tiles": [{
      "id": "b5930bd3-c044-4a72-9512-9938af8d0b13",
      "field": "vehicle.state.flight.instruments.speed",
      "label": "Speed",
      "widget": "value",
      "size": "large",
      "decimals": 2,
      "format": "auto",
      "rules": []
    }]
  }]
}
```

`schema_version` must be present and equal to 1. Page and tile identifiers are
unique nonempty UUIDs within a profile; creation/import assigns fresh profile,
page and tile IDs and starts the revision at 1. Names and tile labels contain
1–80 characters without control characters. Profiles have 1–16 pages, each
with 0–64 tiles; at most 32 profiles can be stored.

Widgets are `value` or `status` for scalar fields, `list` for repeated fields,
`action` for a standalone control, and `combined` for a card containing 1–16
ordered `components`. A combined card has an empty `field`, no action or rules,
and components use the same schema as individual non-combined tiles. An optional
`layout` of `vertical` or `horizontal` controls the arrangement of combined-card
items; when omitted, the existing template-specific default applies. Horizontal
items wrap on narrower displays. Other widgets cannot specify `layout`. Nested
combined cards are not supported. Component IDs are unique within the profile.
An action tile has an empty `field` and
one `action` name; telemetry tiles cannot have an action. Optional `hold_ms`
is bounded as described above. Saved actions that are absent from the current
game catalogue remain in the profile but cannot be triggered.
Older gateway versions do not recognize combined cards and cannot open profiles
containing them; export a backup before downgrading.
Sizes are measured in cells of an 8-column grid (4 columns on narrow
screens): `mini` (1×1), `compact` (2×1), `normal` (2×2), `wide` (4×2) or
`large` (4×4), `extra-wide` (6×2), or `full` (8×2). Extra-wide and full
cards span all columns on narrow screens. Older gateway versions do not support
`extra-wide`, `full` or `layout`; export a backup before downgrading. Tiles flow in array order and
smaller tiles may fill earlier gaps. Decimal precision is 0–6; int64/uint64 wire strings are not
converted to imprecise JavaScript numbers. A status tile can have at most 32
rules: `{value, label, color}`. Values are exact raw scalar text (e.g. `false`
or an enum name), unique within the tile, with a 128-character limit. Rule
labels have the same 80-character limit; colors are `neutral`, `green`,
`amber`, `red` or `blue`. Unmatched values remain visible; stale/offline
values do not keep a misleading live status color. Lists show values from one
repeated field, without inferring relationships between separate field arrays.

The optional tile `format` defaults to `auto`, including when reading older
profiles/imports. Supported values are `auto`, `number` (raw override),
`percent_fraction` (0–1 ratio), `percent` (0–100 value) and `percent_max`
(`current / max`, for non-repeated gauges only), plus `speed_kmh` for
`vehicle.state.flight.instruments.speed` (m/s multiplied by 3.6, displayed
with a km/h suffix). Explicit percentage formats
require a supported numeric field. The selected decimal precision applies
to the displayed percentage, not the raw fraction.

Automatic field formats are:

| Field | Interpretation |
| --- | --- |
| `vehicle.state.shields.level`, `vehicle.state.shields.faces` | 0–1 ratios |
| `vehicle.state.flight.instruments.hydrogen_fuel` | 0–1 ratio |
| `vehicle.state.flight.instruments.quantum_fuel` | 0–1 ratio |
| `vehicle.state.health`, boost output and reserves, quantum spool and calibration ratios | 0–1 ratios |
| `force_feedback` axis resistance and damping, gunfire and stick shaker | 0–1 ratios |
| `game.debug.network.packet_loss_percent` | 0–100 percentage |
| `actor.vitals.health.current`, `actor.vitals.oxygen.current`, `actor.vitals.hunger.current`, `actor.vitals.thirst.current` | Current divided by the corresponding `.max` |
| `header.game_time_unix_ms`, `game.debug.universe_time_unix_ms`, `actor.state.tracked_contract.details.ends_at_unix_ms` | Unix milliseconds displayed in UTC |
| Other fields, including temperature | Raw values |

New Flight instruments templates explicitly use `speed_kmh`; new Thruster
boost templates explicitly use `number` for output and reserves, as in the
SDK viewer. Existing profiles retain their formats.

UTC timestamps are converted only when the integer is exactly representable and
within the JavaScript date range; otherwise they display as unavailable. The
`number` override retains the original wire string.

For `percent_max`, both fields must be shared and received. The maximum must
be finite, positive, and have the same `updated_at` and `last_known` status as
the current value. Missing/invalid/mismatched maxima display an explicit
unavailable percentage, never an assumed denominator. Percentages are not
clamped to 0–100, missing values are not replaced with zeros, and status rules
continue to match raw values before display formatting. Neither the snapshot
schema nor the gateway allowlist is changed by a formatting choice.

Only fields identified as enums by the catalogue have human-readable enum
labels applied. String fields retain their exact spelling and capitalization.
An empty string displays `Empty`, distinct from absent/null values (`Unknown`).

Profiles are limited to 512 KiB serialized JSON; request/import bodies,
including chunked requests, have the same byte limit. The complete versioned
store is limited to 16 MiB. Invalid schema/fields/settings return 400,
oversized bodies 413, count/store capacity limits 422, authentication failures
401, and origin violations 403. Storage failures return 503 and are logged on
the PC. Errors have `{error, message}` bodies. Unknown JSON properties are
rejected; imported documents cannot contain executable HTML, CSS or scripts.
Known fields that are no longer enabled may remain in saved/imported profiles,
but their values are not transmitted and their tiles are marked unselected.

The PC stores `{schema_version: 1, profiles: [...]}` in `mfd-profiles.json`
under its existing application-data directory. Writes use flush and atomic
replacement; success is returned only after persistence. Invalid or unsupported
stores are reported, never silently discarded or replaced with an empty store.
Profiles and approved device records survive gateway restarts. Profile errors
do not disable the independent telemetry transport.

Browser export produces one profile with `schema_version`, `name`, and
`pages`, omitting the server profile ID, revision and credentials. POST accepts
that format as an import and creates a new profile rather than overwriting one
with the same name. Export/import carries layout only, not telemetry values.
Like telemetry, profiles travel over **unencrypted LAN HTTP** and must only be
used on a trusted network.
