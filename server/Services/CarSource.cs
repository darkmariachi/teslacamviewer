namespace TeslaCam.Services;

public record BatteryPoint(DateTime At, int Level, double? RangeMiles);

/// <summary>The car's latest state and its battery over the last two weeks, whichever source they came from.</summary>
public record CarOverview(CarNow? Now, List<BatteryPoint> Battery);

/// <summary>Where the Car and Drives pages get their data: car-logger's readings, or a TeslaMate database.</summary>
public interface ICarSource
{
    Task<CarOverview> OverviewAsync(CancellationToken ct);

    /// <summary>Drives over the last days, newest first.</summary>
    Task<List<DriveSummary>> DrivesAsync(int days, CancellationToken ct);

    /// <summary>One drive in full, or null when there is no such drive.</summary>
    Task<DriveDetail?> DriveAsync(long id, CancellationToken ct);
}

/// <summary>A car source that can't answer right now, with a message for the person looking at the page.</summary>
public class CarSourceException(string message, Exception? inner = null) : Exception(message, inner);
