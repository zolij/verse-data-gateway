namespace VerseDataGateway.Core;

internal sealed class FrameSequenceMonitor(TimeProvider clock)
{
    private ulong? lastSequence;
    private long lastChange;

    internal bool IsRepeating(ulong? sequence)
    {
        if (sequence is null)
        {
            lastSequence = null;
            return false;
        }
        var now = clock.GetTimestamp();
        if (sequence != lastSequence)
        {
            lastSequence = sequence;
            lastChange = now;
            return false;
        }
        return clock.GetElapsedTime(lastChange, now) >= TimeSpan.FromSeconds(5);
    }
}
