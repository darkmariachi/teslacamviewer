using Microsoft.EntityFrameworkCore;
using TeslaCam.Data;
using TeslaCam.Services;

namespace TeslaCam.Api;

public static class CarApi
{
    public static void MapCarApi(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/car").RequireAuthorization();

        group.MapGet("", async (AppDb db, CarLogService car, TeslaMateService teslaMate, SettingsService settings, CancellationToken ct) =>
        {
            if ((await teslaMate.SettingsAsync()).Enabled)
            {
                var overview = new CarOverview(null, []);
                string? problem = null;
                try
                {
                    overview = await teslaMate.OverviewAsync(ct);
                }
                catch (CarSourceException ex)
                {
                    problem = ex.Message;
                }
                var seen = new[] { overview.Now?.Battery?.At, overview.Now?.Drive?.At }.Max();
                return Results.Ok(new
                {
                    source = "teslamate",
                    configured = true,
                    // Kept in the menu while the database is unreachable, so the page can say what is wrong.
                    hasData = true,
                    url = (string?)null,
                    home = false,
                    lastHome = (DateTime?)null,
                    lastSync = (DateTime?)null,
                    error = problem,
                    readings = 0,
                    lastReading = seen,
                    now = overview.Now,
                    battery = overview.Battery,
                });
            }

            var s = settings.Current;
            var url = s.TeslausbEnabled == true ? CarLogService.LoggerUrl(s.ArchiverUrl) : null;
            var configured = url != null && s.CarLoggerToken != null;
            // car-logger is only reachable while teslausb is: while the car is away, readings simply wait on the Pi.
            var visit = await db.ArchiverSessions.AsNoTracking().OrderByDescending(v => v.Id).FirstOrDefaultAsync(ct);
            var home = visit is { Open: true } && DateTime.UtcNow - visit.LastSeenAt < TimeSpan.FromMinutes(3);
            var readings = await db.CarReadings.CountAsync(ct);
            var (now, battery) = await car.OverviewAsync(ct);
            return Results.Ok(new
            {
                source = "carLogger",
                configured,
                hasData = configured && readings > 0,
                url,
                home,
                lastHome = Dto.Utc(visit?.LastSeenAt),
                lastSync = Dto.Utc(car.LastSync),
                error = home ? car.LastError : null,
                readings,
                lastReading = Dto.Utc(await db.CarReadings.MaxAsync(r => r.CarTime, ct)),
                now,
                battery,
            });
        });

        group.MapGet("/drives", (CarLogService car, TeslaMateService teslaMate, int? days, CancellationToken ct) =>
            Answer(async () => Results.Ok(await (await SourceAsync(car, teslaMate)).DrivesAsync(Math.Clamp(days ?? 30, 1, 365), ct))));

        group.MapGet("/drives/{id:long}", (CarLogService car, TeslaMateService teslaMate, long id, CancellationToken ct) =>
            Answer(async () => await (await SourceAsync(car, teslaMate)).DriveAsync(id, ct) is { } drive ? Results.Ok(drive) : Results.NotFound()));

        group.MapPost("/sync", async (CarLogService car, CancellationToken ct) =>
        {
            var added = await car.SyncAsync(ct);
            return car.LastError is { } error ? Results.Json(new { error }, statusCode: 502) : Results.Ok(new { added });
        });

        group.MapGet("/teslamate", async (TeslaMateService teslaMate) => Results.Ok(Shown(await teslaMate.SettingsAsync())));

        group.MapPost("/teslamate/test", (TeslaMateService teslaMate, TeslaMateSettings input, CancellationToken ct) =>
            Answer(async () => Results.Ok(new { cars = await TeslaMateService.TestAsync(await CompleteAsync(teslaMate, input), ct) }), 400));

        group.MapPut("/teslamate", (TeslaMateService teslaMate, TeslaMateSettings input, CancellationToken ct) =>
            Answer(async () =>
            {
                var value = await CompleteAsync(teslaMate, input);
                // Turning it on only sticks once it works, so the pages never switch to a source that can't answer.
                var cars = await TeslaMateService.TestAsync(value, ct);
                value = value with { Enabled = true, CarId = cars.Any(c => c.Id == value.CarId) ? value.CarId : cars[0].Id };
                await teslaMate.SaveAsync(value);
                return Results.Ok(Shown(value));
            }, 400));

        // Turning it off forgets the login too.
        group.MapDelete("/teslamate", async (TeslaMateService teslaMate) =>
        {
            await teslaMate.SaveAsync(new TeslaMateSettings());
            return Results.NoContent();
        });
    }

    private static async Task<ICarSource> SourceAsync(CarLogService car, TeslaMateService teslaMate) =>
        (await teslaMate.SettingsAsync()).Enabled ? teslaMate : car;

    private static async Task<IResult> Answer(Func<Task<IResult>> work, int errorStatus = 502)
    {
        try
        {
            return await work();
        }
        catch (CarSourceException ex)
        {
            return Results.Json(new { error = ex.Message }, statusCode: errorStatus);
        }
    }

    /// <summary>The connection as the browser sees it: everything except the password.</summary>
    private static object Shown(TeslaMateSettings s) =>
        new { s.Enabled, s.Host, s.Port, s.Database, s.User, s.CarId, hasPassword = s.Password.Length > 0 };

    /// <summary>
    /// Tidies what was typed. An empty password means the saved one, but only for the same server and login: it must
    /// not be sent to another address just because someone changed the host.
    /// </summary>
    private static async Task<TeslaMateSettings> CompleteAsync(TeslaMateService teslaMate, TeslaMateSettings input)
    {
        var saved = await teslaMate.SettingsAsync();
        var value = input with
        {
            Host = (input.Host ?? "").Trim(),
            Database = string.IsNullOrWhiteSpace(input.Database) ? "teslamate" : input.Database.Trim(),
            User = string.IsNullOrWhiteSpace(input.User) ? "teslamate" : input.User.Trim(),
            Password = input.Password ?? "",
        };
        // Npgsql reads a comma as a list of servers and a slash as a local socket.
        if (value.Host.Length == 0 || value.Host.IndexOfAny([',', '/', '\\', ' ']) >= 0)
            throw new CarSourceException("Enter the address of TeslaMate's database, for example 192.168.1.20.");
        if (value.Port is < 1 or > 65535) throw new CarSourceException("The port is a number from 1 to 65535; TeslaMate's database normally uses 5432.");
        if (value.Password.Length == 0 && value.Host == saved.Host && value.Port == saved.Port && value.User == saved.User)
            value = value with { Password = saved.Password };
        return value;
    }
}
