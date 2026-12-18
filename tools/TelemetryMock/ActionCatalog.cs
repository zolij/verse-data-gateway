using Sc.Game.Telemetry.V1;
using VerseDataGateway.Core;

namespace VerseDataGateway.TelemetryMock;

public static class ActionCatalog
{
    private static readonly IReadOnlyDictionary<string, TriggerableAction> Actions =
        GameActionCatalog.List().Actions.ToDictionary(action => action.ActionName, StringComparer.Ordinal);

    public static ListTriggerableActionsResponse List() => GameActionCatalog.List();

    public static bool TryGet(string name, out TriggerableAction? action) => Actions.TryGetValue(name, out action);
}
