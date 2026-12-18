using Sc.Game.Telemetry.V1;

namespace VerseDataGateway.Core;

internal enum ContractDetailsUpdate { Clear, Replace, Retain, Pending }

internal sealed class TrackedContractState
{
    internal const string Prefix = "actor.state.tracked_contract.";
    internal const string DetailsPrefix = Prefix + "details.";
    private uint? detailsRevision;

    internal ContractDetailsUpdate Observe(TelemetryStreamResponse frame)
    {
        var contract = frame.Actor?.State?.TrackedContract;
        if (contract is null || contract.Revision == 0)
        {
            Reset();
            return ContractDetailsUpdate.Clear;
        }
        if (contract.Details is not null)
        {
            detailsRevision = contract.Revision;
            return ContractDetailsUpdate.Replace;
        }
        return detailsRevision == contract.Revision
            ? ContractDetailsUpdate.Retain : ContractDetailsUpdate.Pending;
    }

    internal void Reset() => detailsRevision = null;
}
