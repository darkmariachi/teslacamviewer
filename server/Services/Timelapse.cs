namespace TeslaCam.Services;

/// <summary>
/// A time-lapse export: the middle of the range is sped up to last <see cref="TargetSec"/>, with optional stretches at
/// normal speed at the start and the end (a drive sped up until the view at the end, say).
/// </summary>
public record TimelapseOptions(double TargetSec, double HeadSec = 0, double TailSec = 0);

/// <summary>One stretch of an export, in seconds on the event's timeline, and how many times faster than real time it plays.</summary>
public record ExportPiece(double From, double To, double Speed);

public static class Timelapse
{
    // Below twice as fast it is barely a time-lapse; past this the frames are minutes apart and the result is a slideshow.
    public const double MinSpeed = 2;
    public const double MaxSpeed = 1000;

    /// <summary>Splits [start, end] into the stretches to encode, each with its speed (1 is real time).</summary>
    public static List<ExportPiece> Plan(double start, double end, TimelapseOptions? options)
    {
        var length = Math.Max(0, end - start);
        if (options == null) return [new ExportPiece(start, end, 1)];
        var head = Math.Clamp(options.HeadSec, 0, length);
        var tail = Math.Clamp(options.TailSec, 0, length - head);
        var middle = length - head - tail;
        var speed = Speed(middle, options.TargetSec);

        var pieces = new List<ExportPiece>();
        void Add(double from, double to, double s)
        {
            if (to - from >= 0.05) pieces.Add(new ExportPiece(from, to, s));
        }
        Add(start, start + head, 1);
        Add(start + head, end - tail, speed);
        Add(end - tail, end, 1);
        return pieces;
    }

    /// <summary>How much faster the middle plays so it lasts <paramref name="targetSec"/>: 1 when that would be barely faster.</summary>
    public static double Speed(double sourceSec, double targetSec)
    {
        var speed = sourceSec / Math.Max(1, targetSec);
        return speed < MinSpeed ? 1 : Math.Min(MaxSpeed, speed);
    }

    /// <summary>How long the finished video runs.</summary>
    public static double Length(IEnumerable<ExportPiece> pieces) => pieces.Sum(p => (p.To - p.From) / p.Speed);
}
