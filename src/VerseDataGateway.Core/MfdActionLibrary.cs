using System.Text.Json;

namespace VerseDataGateway.Core;

public sealed class MfdActionLibrary(string directory)
{
    private const int MaxActions = 4096;
    private const int MaxBytes = 1024 * 1024;
    private sealed record Entry(string ActionName, string Category, bool Holdable);
    private sealed record Document(int SchemaVersion, Entry[] Actions);
    private readonly object gate = new();
    private readonly string path = Path.Combine(directory, "mfd-actions.json");
    private Dictionary<string, Entry>? known;

    internal IReadOnlyList<MfdAction> List(MfdSnapshotStore snapshot)
    {
        lock (gate)
            return Load().Values.Select(entry => MfdActions.Describe(entry.ActionName, entry.Category, entry.Holdable, snapshot)).ToArray();
    }

    internal void Remember(IReadOnlyList<MfdAction> actions)
    {
        lock (gate)
        {
            var next = new Dictionary<string, Entry>(Load(), StringComparer.Ordinal);
            foreach (var action in actions)
                next[action.ActionName] = new(action.ActionName, action.Category, action.Holdable);
            if (next.Count > MaxActions) throw new InvalidDataException("MFD action library exceeds its action limit.");
            if (next.Count == known!.Count && next.All(item => known.TryGetValue(item.Key, out var previous) && previous == item.Value))
                return;
            var bytes = JsonSerializer.SerializeToUtf8Bytes(new Document(1, next.Values.ToArray()), WireJson.Options);
            if (bytes.Length > MaxBytes) throw new InvalidDataException("MFD action library exceeds its size limit.");
            Directory.CreateDirectory(directory);
            var temporary = path + "." + Guid.NewGuid().ToString("N") + ".tmp";
            try
            {
                using (var stream = new FileStream(temporary, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                {
                    stream.Write(bytes);
                    stream.Flush(flushToDisk: true);
                }
                File.Move(temporary, path, overwrite: true);
                known = next;
            }
            finally
            {
                if (File.Exists(temporary)) File.Delete(temporary);
            }
        }
    }

    private Dictionary<string, Entry> Load()
    {
        if (known is not null) return known;
        var result = new Dictionary<string, Entry>(StringComparer.Ordinal);
        foreach (var action in GameActionCatalog.List().Actions)
            result.Add(action.ActionName, new(action.ActionName, action.Category, action.Holdable));
        FileStream stream;
        try { stream = File.OpenRead(path); }
        catch (Exception ex) when (ex is FileNotFoundException or DirectoryNotFoundException)
        {
            return known = result;
        }
        using (stream)
        {
            if (stream.Length > MaxBytes) throw new InvalidDataException("MFD action library exceeds its size limit.");
            Document document;
            try
            {
                document = JsonSerializer.Deserialize<Document>(stream, WireJson.Options)
                    ?? throw new InvalidDataException("MFD action library cannot be null.");
            }
            catch (JsonException ex) { throw new InvalidDataException("Invalid MFD action library.", ex); }
            if (document.SchemaVersion != 1 || document.Actions is null || document.Actions.Length > MaxActions)
                throw new InvalidDataException("Invalid MFD action library.");
            var seen = new HashSet<string>(StringComparer.Ordinal);
            foreach (var entry in document.Actions)
            {
                if (entry is null || !MfdActions.ValidName(entry.ActionName) || !MfdActions.ValidName(entry.Category) || !seen.Add(entry.ActionName))
                    throw new InvalidDataException("Invalid MFD action library entry.");
                result[entry.ActionName] = entry;
            }
        }
        if (result.Count > MaxActions) throw new InvalidDataException("MFD action library exceeds its action limit.");
        return known = result;
    }
}
