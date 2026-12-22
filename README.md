> [!IMPORTANT]
> The PTU telemetry service was available in the last checked session and
> required a passphrase. Some controls could not be functionally verified
> without a mining or salvage vehicle; see the [live test](docs/GAME-TELEMETRY.md#authenticated-live-check).

<p align="center"><img src="src/VerseDataGateway.Windows/mfd/assets/app-icon.png" alt="Verse Data Gateway icon" width="160"></p>

# Verse Data Gateway

Verse Data Gateway is an unofficial, independent community project for
Star Citizen. This Windows telemetry gateway turns selected game data into a
customizable phone or tablet MFD (multi-function display), with optional
game-supported controls.
Optionally, it forwards separately selected, aggregated telemetry to a
WebSocket receiver.

**Documentation: [Project wiki](https://github.com/zolij/verse-data-gateway/wiki)** —
setup, local MFD, troubleshooting, and privacy guides.

**Independent community project.** Not affiliated with, endorsed by, sponsored
by, or supported by Cloud Imperium Games.
Star Citizen and related marks belong to their respective owners.

**Use at your own risk.** The software is provided "AS IS" without warranties,
and the authors and contributors disclaim liability to the fullest extent
permitted by law. See the [disclaimer](docs/DISCLAIMER.md).

## Compatibility

The game interface definitions come from the official **SDK sc-5.0.4** for
Star Citizen Alpha **5.0.0**. Runtime compatibility with that release has not
yet been verified. A PTU installation checked on December 18, 2026 reported
build `5.0.205.26720`; its descriptors matched the previously reconstructed
definitions, and authenticated telemetry and controls were exercised in one
session. This does not establish that every control had a visible effect.
The API may change between game releases. See [NOTICE](NOTICE) and the
[game telemetry protocol reference](docs/GAME-TELEMETRY.md) for provenance,
licensing and compatibility limits.

## Design

- Native Windows x64 tray application, self-contained .NET 10 distribution.
- Loopback-only gRPC telemetry and game-supported action RPCs.
- Local MFD with approved devices and a separate, initially empty field allowlist.
- Optional remote upload with its own initially empty field allowlist; automatic collection is opt-in.
- Remote delivery uses five-second aggregation windows and WSS/JSON batch acknowledgements.
- Provider-neutral receiver endpoint and bounded in-memory buffering; no raw gameplay logs or disk telemetry queue.
- Remote API key protected with Windows DPAPI for the current user.
- Per-user Windows installer and approval-gated built-in updates.
- Separate, configurable application usage statistics with first-run notice.

## Windows quick start

The PTU 5.0.205.26720 local `GameTelemetryService` was tested with a custom
port at `127.0.0.1:29420`. Results and limitations are in the
[live test](docs/GAME-TELEMETRY.md#authenticated-live-check).

1. Download `Setup.exe` from [Releases](https://github.com/zolij/verse-data-gateway/releases),
   install it for your Windows user, then launch it from the Start menu/tray.
   Supported target: Windows 11 x64. No separate .NET runtime is required.
   Preview builds are explicitly **unsigned**; Windows may warn or block
   installation and execution. Check the release notes for signing status and
   read the [Windows warning guidance](docs/INSTALLATION.md#windows-trust-and-warnings).
   Stable releases require local signing and verification before publication.
   The ZIP from a successful [Actions run](https://github.com/zolij/verse-data-gateway/actions)
   remains available for portable use; extract all files before running the EXE.
2. In the game's **Options > Comms, FOIP, VR & Head Tracking**, set
   **Game Telemetry** to **Yes**, leave **Local Services Access** on
   **Local Only**, and copy **Game Telemetry Passphrase**. To permit controls,
   also enable **Game Telemetry Actions**. The official default address is
   `127.0.0.1:2942`; the service starts when enabled.

   As an alternative, the game documents these settings in its installation
   folder's `user.cfg` (for example `StarCitizen\LIVE\user.cfg`):

   ```text
   server.game.telemetry.enabled = 1
   server.game.telemetry.passphrase = <your-passphrase>
   ```

   The optional `server.game.telemetry.trigger.actions.enabled = 1` enables
   game controls. A passphrase in `user.cfg` is stored as plaintext; protect
   the file. See the [official service documentation](https://developers.robertsspaceindustries.com/sc/sdk/5.0.0/telemetry/)
   for console commands and other settings. The gateway defaults to game port
   `2942`; saved custom ports are not changed by updates.

3. Open **Settings** in the dashboard. Under **Local MFD**, choose a network
   interface and port on a trusted network and enable local MFD access. The
   default MFD port is `29421`. Under **MFD fields**, select the values to share.
   Under **Game**, set the game port and enter the telemetry passphrase when
   the game requires authentication. It is protected for the current Windows
   account and used for both telemetry and game-control requests. Apply the
   settings. The **Telemetry passphrase** and remote **API key** fields each
   have an independent **Show password** checkbox; both start masked.

   In the tested PTU build, the game profile stored the value in the
   `GameTelemetryPassphrase` attribute of
   `PTU\USER\client\0\Profiles\default\attributes.xml`. Treat the value and
   files containing it as secrets; do not share them. If the game changes it,
   update the gateway setting too.
4. Choose **Start collection** explicitly. Open the dashboard's browser URL on
   a phone or tablet on the same network. Create a pairing code and scan its QR
   code with the phone camera, or enter the one-use code in the browser. Scanning
   or entering the code immediately authorizes the display.
5. Create an MFD profile in the browser and add instruments and game controls.
   Closing the dashboard leaves the tray running; double-click the tray icon to
   reopen it. Use **Pause and clear buffer** or the tray **Exit** to stop collection.

The local MFD uses unencrypted HTTP and WebSocket traffic: anyone on the network
may observe or modify the page, pairing codes, credentials, telemetry and game
commands. **Existing and newly paired displays can trigger game actions**, with
no separate gateway control switch. Use only a trusted network, configure
Windows Firewall yourself, and do not forward the port on your router. For
optional remote delivery, see [Receiver](#receiver).

Windows startup and automatic collection are off by default and can be enabled
independently in **Settings > Startup**. Windows startup requires an installed
copy; automatic collection also works in portable copies and after updates.
If enabled, saved destinations may receive telemetry without another prompt.
Remote-sharing changes require approval when applying settings, not on every
collection start or reconnect. Existing enabled remote configurations remain
enabled when unchanged.
Local MFD access and remote upload are disabled on a fresh install; no network
interface or fields are selected automatically. Each field tab offers **Select all** and
**Clear all** for that destination only. Fields can include player names,
locations, contract details and shard identifiers: review selections before
enabling access. An empty selection can be saved,
but an enabled and configured destination with no selected fields cannot start.
Applying settings stops the current run, clears its window/queue and disconnects
local displays; Start again when ready. If saving fails, the application
attempts to restore the previous encrypted credentials and warns if restoration
also fails. Already sent data cannot be recalled.
If the game rejects the passphrase, collection stops retrying that passphrase;
update it in settings and start collection again. The dashboard warns if the
game repeatedly sends the same frame sequence for at least five seconds; the
warning clears when the sequence changes.
Receiver protocol or authentication errors are shown in collection status; when
the MFD is also enabled, remote delivery stops without stopping the local MFD.

Settings live in `%LOCALAPPDATA%\VerseDataGateway\settings.json`;
the separately DPAPI-encrypted key is `api-key.bin`, and approved local display
permissions are in `mfd-devices.json` (the file contains token hashes, not the
display credentials). Do not share these files.
Loss of the Windows user profile/key material may make the key unrecoverable;
enter it again instead of disabling protection. Corrupt settings are reported,
not silently replaced. Approved local displays remain authorized across
collection and application restarts until revoked. No telemetry values are
written to disk.

## Local phone/tablet MFD

Pairing codes are single-use and expire after two minutes. Scanning the QR code
automatically pairs the display; entering the code manually is also supported.
The browser retains its pairing token across browser and gateway restarts;
each browser also receives a stable generated identifier shown in the approved
device list. Approved devices can be revoked in the dashboard. The unencrypted
local interface does not use WSS, secure-context-only PWA features or remote
upload credentials. The generated identifier belongs to the browser's
storage for this gateway origin, not to the physical device; clearing that
storage resets it. Scanning a new QR code attempts a fresh pairing even if a
previous token is stored. Re-pairing the same browser replaces its earlier
permission and disconnects its old sessions. On gateway startup, duplicate
records for the same generated identifier are reduced to the most recent
permission; if the browser no longer has that token, pair it again.

Choose **Create a display** to start with a Flight deck, Life support or empty
layout. The preview lists fields not shared in the PC settings. Templates do not
enable fields, and even shared fields may not have a value in the game. The
chosen layout is a draft until saved. For another display, open
**Manage displays > New display**.
New Flight deck and Life support layouts use full-width, wrapping instrument
groups and compact controls where appropriate. Library templates also start
with sizes suited to their contents. These defaults are editable and do not
rewrite saved profiles.

Use **Edit layout** to customize named pages. Search the library to add value
tiles, status indicators, lists or controls; **Add instruments** jumps to it.
Select a card to configure it, drag it to rearrange it, or use Alt+arrow keys.
Reorder pages by dragging their tabs or using the move buttons in page settings.
Configure labels, decimal precision and card sizes from mini to full width.
Combined cards also offer vertical or wrapping horizontal item layouts.
Status indicators map exact raw values to your own
labels and a fixed color palette. No graphs or arbitrary formulas are included;
measurement units are not inferred.

Use **COMBINE** on a tile to turn it into a combined card, then select that card
to add more library items, or move existing tiles into it. Each card can contain
up to 16 independently configured values, status indicators, lists and controls.
The library also offers editable combined templates for observed relationships.
Each template describes its purpose and shows how many fields are shared on the
PC. Open **Fields and setup** to see the exact field paths, including additional
fields needed for percentages or seat context. Templates do not enable fields; they can
be added before setup, and unavailable components remain visible. Sharing a
field does not guarantee that the game currently supplies it. Use the library
section links to jump directly to templates, shared fields or game controls.
SDK-based Quantum travel, Thruster boost, Actor vitals, Fuel reserves, Vehicle
condition, Flight instruments, Actor environment and Tracked contract templates
are also available. Select each needed field in PC MFD settings; vitals shown
as a percentage also require the corresponding maximum field. Shield face lists
name the bubble or the front, back, left and right faces according to the SDK;
the number of faces depends on the ship. Optional fields may not be available
in every situation.
Observations are correlations, not proof that a command caused a state change.
Combined cards show values and controls together, with shared availability
warnings and separate feedback for each control. Routine update ages and
accepted-command messages are hidden by default; enable **Manage displays >
Diagnostics** to see them. Errors, stale data and uncertain command outcomes
remain visible. This preference is stored on the current browser.
Existing combined profiles
also use this compact display. The built-in templates use short control labels
and show Boolean state as On/Off or Active/Inactive in automatic format.
G-safe and Coupled flight show whether the setting is available separately from
whether it is active; Master mode also shows spool completion. The Coupled
flight switch represents **Decoupling**, the inverse of the coupled field.
Select both IFCS fields on the PC. Existing saved cards are not rewritten.
Templates use a single Toggle control where available. Recognizable older
built-in templates are converted once when the profile store is loaded.
Customized cards and profiles that would exceed size limits are left unchanged.

The editor lists known controls by category even when the game is unavailable.
The library includes a documented PTU snapshot and controls learned from the
game; it may be outdated and does not authorize actions. Live controls remain
usable if the saved library cannot be updated; the editor reports the error.
Individual components either display one telemetry field or trigger one game
action. Controls with known
field associations require at least one associated field to be shared in PC MFD
settings. Toggle-to-state associations follow the official SDK field catalogue;
other associations may be based on names and need not represent the same state.
Vehicle lights on/off were additionally verified against live PTU telemetry.
Availability depends on the game,
active action map and game-side trigger setting; an unavailable saved control
is retained but disabled. A game response is shown on the tile, including in
display mode. An accepted request is not proof of a state change. If a response
is lost, check the game before retrying.

SDK-matched fields and toggle controls in a combined card use telemetry-backed
switches, including IFCS, VTOL, doors and weapon settings. IFCS switches require
fresh availability and activity; an unavailable setting cannot be toggled.
Landing gear and VTOL controls are disabled when their state is unknown or in
transition. The inverted gimbal switch represents **Gimbals free**.

Advanced HUD shows SCM and NAV settings independently; its control is a
separate button, not a mirrored switch. System Power shows generator and emitter
readings separately; its shield toggle follows the generator. Shield generator
power must be selected on the PC for that toggle. A combined card containing
all nine power fields and the all-power toggle shows **All on** or **Not all
on**, not an assumed all-off state.

Light amplification follows the occupied turret when a turret frame is present,
otherwise the cockpit. Select both `turret.light_amplification` and
`vehicle.state.flight.settings.flight_light_amplification` on the PC; without
current seat context the switch remains unknown and disabled. Switches follow
received telemetry, not command acceptance. A dashed switch means the current
state is unknown; a centered indicator means a deployment is in transition or
not all power systems are on.

Some actions can be held for a configured 1–5000 ms; the request runs for that
duration, not until the screen is released. Editing never triggers controls.
The interface asks for confirmation before eject, emergency exit or
self-destruct, but the game still decides whether any action is permitted.

**Value format** defaults to **Automatic**, including for existing profiles.
Shield level/faces, hydrogen fuel and quantum fuel use SDK 0–1 ratios
(`0.75` → `75%`). Quantum fuel was absent in the earlier sampled PTU stream;
the current build has not been sampled.
Force-feedback intensities and axis values are also shown as percentages;
network packet loss uses its SDK percentage scale. SDK Unix-millisecond
timestamps are shown as UTC dates when representable, or as unavailable.
Actor health, oxygen, hunger and thirst use
`current / max`: enable both the `current` and `max` fields in gateway MFD
settings. A missing, nonpositive or mismatched maximum is marked unavailable,
not replaced with an assumed scale. Other fields remain raw values.
Each tile can override this with **Raw value**, either percentage scale, or
**current divided by max** for a gauge; the speed field also offers an m/s to
km/h conversion. The Flight instruments template uses that conversion, while
the Thruster boost template displays its output
and reserves as raw 0–1 ratios, following the SDK viewer. Existing profiles
keep their formats. Overrides are saved/exported with the profile; status rules
still match the original raw values.

In **Edit layout**, open **Page settings and automatic switching** to select one
or more known game events. An event can belong to only one page within a profile; assigning it
elsewhere asks for confirmation before moving it from the previous page.
Changes take effect after **Save display**, and triggers are included in exports.
Enable `events.events.type` in PC MFD settings and restart collection to receive
events; the editor warns when this is not enabled.

Only the active saved profile switches pages, and only on new events. Initial
connection/reconnection does not replay history. Automatic switching pauses
while editing; events received during editing are not replayed afterwards.
If several matching events arrive together, the last one wins.
Manual page selection remains available.

Select **Open display mode** on a saved profile to show only its instruments and,
for multi-page profiles, the page switcher. Editing and management controls, headings
and other page chrome are hidden; telemetry freshness/unknown markers inside
tiles and automatic page triggers continue to work. **Exit display** remains
available as a touch-friendly escape, and Escape or the browser's fullscreen
exit restores the normal view. Display mode is unavailable while editing and is
not remembered across reloads.

While display mode is active, the display tries to stay awake. It uses the
browser's Screen Wake Lock API when available and otherwise plays a subtle,
silent local video background as a best-effort fallback for the HTTP MFD.
Some browsers or power-saving settings may still turn the screen off; successful playback does
not guarantee wakefulness. A failed or interrupted request is reported in
display mode. The attempt ends on exit and is retried when the page becomes
visible again.

Entering display mode requests full screen directly from the button tap, including
on supported phone/tablet browsers. Some browsers, notably iPhone browsers, do
not support fullscreen for arbitrary page elements; display mode still works and
shows an explicit notice instead of claiming full screen. On iPhone/iPad, use
Safari's **Add to Home Screen**, launch the page from there, then select
**Open display mode** for a standalone display without browser bars. Browser/platform
restrictions cannot be overridden by the gateway.

Select **Save display** to publish a layout, or **Discard draft** to discard it.
Profiles are stored in `mfd-profiles.json` under
`%LOCALAPPDATA%\VerseDataGateway`, survive gateway restarts, and are
shared by all approved displays. Each browser chooses its own active profile
and page; when only one profile exists, it is selected automatically. Every
approved display can edit or delete shared profiles. If another
display saves first, your draft is retained: reload the saved profile or save
your changes as a new profile instead of overwriting it.

Under **Manage displays**, **Duplicate**, **Export** and **Import** let you
reuse layouts; **Delete** removes a saved profile. While editing,
**More draft options > Export draft** downloads the unsaved draft. Imports create
new profiles and never enable additional telemetry fields. Up to 32 profiles,
16 pages per profile and 64 tiles per page are supported, subject to a 512 KiB profile/import limit and a
16 MiB total store limit. Back up exported profiles before moving to another PC.

The field library includes enabled fields even before game values arrive.
Fields no longer selected in gateway MFD settings are marked as such.
Numbers omitted from the protobuf payload are shown as **Unknown**, not zero.
Proto3 can also omit genuine zeros, so those are unknown too unless explicitly
encoded. Boolean defaults remain false. Text values retain their exact spelling;
empty strings are shown as **Empty**, distinct from missing values.
Stale, offline and last-known values remain visibly marked. Most lists show
the latest received repeated values.
The event list retains the current stream's last 100 events, including
duplicates, in a scrollable tile and reports how many older events were dropped.
Restarting the game stream or pausing clears this history. The layout adapts to tablet and
monitor widths.

Installed copies check GitHub at startup and every 24 hours (configurable).
Downloading and installation each require confirmation; downloaded updates
never auto-install on startup. You can skip a version until a newer one is
available; a manual check can still offer the skipped version.
Unsigned preview updates require an explicit
Settings opt-in. See [installation and update privacy](docs/INSTALLATION.md)
and the [local signing and release procedure](docs/SIGNING.md).

The installer asks whether to send usage statistics before installation.
Portable copies and silent installations ask on first launch instead.
The default choice is enabled; clear **Send application usage statistics**
in the installer, select **No** at first launch, or turn it off in
Settings > Privacy to disable it. When enabled, it sends
a random installation ID, app version and collection-running state to the
project's Cloudflare-hosted usage service. No game telemetry, receiver URL,
API key or game telemetry passphrase is included. Cloudflare sees network
metadata, including IP addresses.
See [usage statistics](docs/USAGE-STATISTICS.md) for retention, limitations and
operator setup.

## Receiver

Remote upload is optional and independent of the MFD. In **Settings > Remote
upload**, enable it and configure the WSS URL, API key and interval. Choose the
fields to upload under **Remote fields**; this selection does not change the
MFD fields. Only checked leaf fields are shared: checking a group selects every
field in it. **Select all** includes potentially private fields; **Clear all**
clears only the remote selection. The allowlist starts empty, and new protocol
fields are not automatically selected. An empty selection can be saved but
cannot start a configured remote upload.

**Send only to a receiver whose operator you trust.** Selected data can include
player and vehicle names, locations, contract details, shard/game identifiers,
vehicle state, actor vitals and events, depending on your selection and what
the game supplies. The receiver can read, store and share received data; its
operator controls retention, access and further use. WSS encrypts traffic in
transit, not against the receiver or a TLS-terminating proxy. Already sent data
cannot be recalled.

Every telemetry batch also carries application/schema versions, generated
session/stream/batch IDs, sequence numbers, UTC window/receive timestamps,
received-frame counts and loss counters. Field selection does **not** exclude
these technical metadata. The configured API key is sent to the receiver for
authentication, and the receiver and hosting/network providers can observe
network metadata such as your source IP address. The local game passphrase
is not forwarded. See [the data-sharing details](docs/PROTOCOL.md#data-sharing-and-approval).

**Apply settings** asks for explicit approval when enabling remote upload
(including switching it off and back on), changing the enabled receiver's full
URL, or adding remote fields. The confirmation shows the final receiver,
selected field paths and data/trust notices. Check the acknowledgement and
choose **Approve remote upload** to proceed; Cancel or closing the dialog
leaves the settings editor open without applying changes or stopping an
existing collection. Removing fields or disabling upload needs no new approval.
Unchanged previously enabled configurations keep working without a new prompt.
Apply settings and start collection, or opt in to automatic collection under
**Settings > Startup**; subsequent starts and reconnects use saved settings
without another approval.

**Game-data sharing is one-way: game > gateway > remote receiver.**
The remote receiver cannot send instructions to the game or trigger game
actions through this connection. Acknowledgements, delivery errors/rate limits
and WebSocket ping/pong are protocol responses, not game commands.
Paired local MFD displays use a separate interface and can trigger
game-supported actions.

Bring your own server implementing [the protocol and ACK contract](docs/PROTOCOL.md).
An example is [Verse Data Server](https://github.com/zolij/verse-data-server).
The app sends selected last-known snapshots, window statistics and buffered
events every 5 seconds by default (configurable from 1 to 300 seconds).
Remote receivers cannot trigger game actions or send arbitrary commands.

The [deployment guide](docs/DEPLOYMENT.md) covers direct TLS, reverse proxies
and optional Cloudflare Tunnel. The [JSON Schema](docs/telemetry.schema.json)
and synthetic example describe the wire format independently of server technology.

The RAM queue holds at most 60 batches / 10 MiB. Events are capped at 1024 per
window and each batch at 1 MiB. Overflow, oversize, exit and pause can lose data;
the dashboard reports drops during a run. Reconnect retries preserve batch
IDs for server-side deduplication, but do not guarantee lossless delivery.
Forwarding data to a receiver is a separate privacy decision; its operator
controls retention and access after receipt.

## Security checks

CodeQL scans the C# and JavaScript/TypeScript code on pushes, pull requests and
a weekly schedule. Dependency review rejects pull requests that introduce
moderate-or-higher severity vulnerable dependencies. Dependabot checks weekly
for NuGet, npm and GitHub Actions updates.

To receive alerts for existing dependencies, ensure the repository's dependency
graph and Dependabot alerts are enabled under GitHub's security settings.
Dependabot update schedules do not enable those repository-level alerts.

## Development

Install the SDK selected in [global.json](global.json), then:

```sh
dotnet run --project tools/TelemetryMock
dotnet test tests/VerseDataGateway.Tests
RUN_PROXY_TESTS=1 dotnet test tests/VerseDataGateway.Tests
dotnet publish src/VerseDataGateway.Windows -c Release -r win-x64 --self-contained true -o artifacts/win-x64
```

The standalone mock replaces the game's local gRPC service with synthetic,
interactive telemetry for development. It listens only on `127.0.0.1:2942`
by default; run it on the same OS as the gateway and configure matching game
ports. Optional passphrase protection can exercise authenticated requests.
It cannot share a port with the game. It is not included in the
installer and does not prove PTU compatibility. For commands, simulated
controls and limitations, see [the mock guide](docs/GAME-TELEMETRY.md#developer-game-mock).

The proxy-test command requires Docker and runs a temporary Nginx reverse proxy;
the test removes its own container and temporary files. On unusual Docker/WSL
networks, `TEST_PROXY_ORIGIN_HOST` can override the address the container uses to
reach the test host. The default is `host.docker.internal`.

The Windows application requires Windows to run. Linux builds can validate the
core and cross-compile the Windows target, but cannot prove Windows runtime
behavior or live game compatibility. CI runs core/integration tests on Linux and
Windows, the Docker proxy test on Linux, and DPAPI tests and a self-contained
application startup smoke test on Windows. Windows CI also installs Setup,
verifies an actual approved upgrade, confirms downloaded updates do not apply
without approval, preserves settings/the DPAPI key, and uninstalls the app.

Live Star Citizen and an actual Cloudflare Tunnel require the deployment
checklist; passing synthetic tests is not a claim that those live tests ran.
All code comments, documentation and commit messages are written in English.

## License

Project-authored code is licensed under [Apache-2.0](LICENSE).
Required third-party notices and protocol provenance are preserved in [NOTICE](NOTICE).
The license does not grant trademark rights or rights to third-party game assets.
