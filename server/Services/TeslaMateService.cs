using System.Collections.Concurrent;
using System.Net.Sockets;
using System.Text.Json;
using Npgsql;

namespace TeslaCam.Services;

/// <summary>
/// How to reach a TeslaMate database. Kept apart from <see cref="AppSettings"/> because those go to the browser
/// and back as a whole, and this has a password in it.
/// </summary>
public record TeslaMateSettings
{
    /// <summary>When on, the Car and Drives pages show TeslaMate's data instead of car-logger's.</summary>
    public bool Enabled { get; init; }
    public string Host { get; init; } = "";
    public int Port { get; init; } = 5432;
    public string Database { get; init; } = "teslamate";
    public string User { get; init; } = "teslamate";
    public string Password { get; init; } = "";
    public int? CarId { get; init; }
}

public record TeslaMateCar(int Id, string Name);

/// <summary>
/// Reads drives, battery and the car's last state straight from a TeslaMate database. It only ever reads: every
/// connection is opened read-only, so it works with, and is best given, a login that can't write either.
/// </summary>
public sealed class TeslaMateService(SettingsService settings) : ICarSource, IDisposable
{
    private const string SettingsKey = "teslamate";
    private const double MilesPerKm = 0.621371;
    private const int MaxRoutePoints = 300;
    private const int HistoryDays = 14;
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    /// <summary>Everything the queries below use, checked when connecting so a TeslaMate that changed gets a clear message.</summary>
    private static readonly Dictionary<string, string[]> Needed = new()
    {
        ["cars"] = ["id", "name", "model", "efficiency", "display_priority"],
        ["drives"] =
        [
            "id", "car_id", "start_date", "end_date", "distance", "speed_max", "outside_temp_avg", "ascent", "descent",
            "start_position_id", "end_position_id", "start_address_id", "end_address_id", "start_geofence_id", "end_geofence_id",
            "start_rated_range_km", "end_rated_range_km", "start_ideal_range_km", "end_ideal_range_km",
        ],
        ["positions"] =
        [
            "id", "car_id", "drive_id", "date", "latitude", "longitude", "elevation", "speed", "power", "odometer", "battery_level",
            "rated_battery_range_km", "ideal_battery_range_km", "outside_temp", "inside_temp", "is_climate_on",
            "tpms_pressure_fl", "tpms_pressure_fr", "tpms_pressure_rl", "tpms_pressure_rr",
        ],
        ["addresses"] = ["id", "name", "road", "house_number", "city"],
        ["geofences"] = ["id", "name"],
        ["charging_processes"] = ["id", "car_id", "start_date", "end_date"],
        ["charges"] = ["charging_process_id", "date", "battery_level", "rated_battery_range_km", "ideal_battery_range_km", "charger_power", "charge_energy_added"],
        ["updates"] = ["car_id", "start_date", "version"],
        ["states"] = ["car_id", "state", "start_date", "end_date"],
        ["settings"] = ["preferred_range"],
    };

    private readonly SemaphoreSlim _gate = new(1, 1);
    private TeslaMateSettings? _settings;
    private NpgsqlDataSource? _source;
    // A finished drive's route never changes, and reading a year of them is the slow part of the list.
    private ConcurrentDictionary<int, List<double[]>> _routes = new();

    public async Task<TeslaMateSettings> SettingsAsync()
    {
        if (_settings is { } cached) return cached;
        var raw = await settings.GetRawAsync(SettingsKey);
        return _settings = raw == null ? new TeslaMateSettings() : JsonSerializer.Deserialize<TeslaMateSettings>(raw, Json) ?? new TeslaMateSettings();
    }

    public async Task SaveAsync(TeslaMateSettings value)
    {
        await _gate.WaitAsync();
        try
        {
            await settings.SetRawAsync(SettingsKey, JsonSerializer.Serialize(value, Json));
            _settings = value;
            _routes = new();
            _source?.Dispose();
            _source = null;
        }
        finally
        {
            _gate.Release();
        }
    }

    /// <summary>Connects, checks that everything needed can be read, and lists the cars.</summary>
    public static Task<List<TeslaMateCar>> TestAsync(TeslaMateSettings value, CancellationToken ct) => Guard(async () =>
    {
        await using var source = Source(value);
        await using var db = await source.OpenConnectionAsync(ct);
        // information_schema only lists columns this login may read, so this finds missing permissions too.
        var readable = new HashSet<string>();
        await using (var cmd = new NpgsqlCommand("select table_name, column_name from information_schema.columns where table_schema = 'public'", db))
        await using (var r = await cmd.ExecuteReaderAsync(ct))
            while (await r.ReadAsync(ct)) readable.Add($"{r.GetString(0)}.{r.GetString(1)}");
        var missing = Needed.SelectMany(t => t.Value.Select(c => $"{t.Key}.{c}")).Where(c => !readable.Contains(c)).ToList();
        if (missing.Count == Needed.Sum(t => t.Value.Length))
            throw new CarSourceException("Connected, but there are no TeslaMate tables this login can read. Check the database name and the login's permissions.");
        if (missing.Count > 0)
            throw new CarSourceException($"Connected, but this login can't find or read {string.Join(", ", missing.Take(6))}{(missing.Count > 6 ? $" and {missing.Count - 6} more" : "")}. " +
                                         "Check that it may read every table, and that TeslaMate is up to date.");

        var cars = new List<TeslaMateCar>();
        await using (var cmd = new NpgsqlCommand("select id::int, name, model from cars order by display_priority, id", db))
        await using (var r = await cmd.ExecuteReaderAsync(ct))
            while (await r.ReadAsync(ct))
                cars.Add(new TeslaMateCar(r.GetInt32(0), Text(r, 1) ?? (Text(r, 2) is { } model ? $"Model {model}" : $"Car {r.GetInt32(0)}")));
        if (cars.Count == 0) throw new CarSourceException("Connected, but TeslaMate doesn't have a car yet. Sign in to Tesla in TeslaMate first.");
        return cars;
    });

    public Task<CarOverview> OverviewAsync(CancellationToken ct) => QueryAsync(async (db, car) =>
    {
        // Positions without a range come from streaming while driving and lack the temperatures and tires.
        CarBattery? battery = null;
        CarClimate? climate = null;
        CarTires? tires = null;
        CarDrive? drive = null;
        await using (var cmd = Command(db, """
            select p.date, p.battery_level::int, (case when s.ideal then p.ideal_battery_range_km else p.rated_battery_range_km end)::float8,
                   p.inside_temp::float8, p.outside_temp::float8, p.is_climate_on,
                   p.tpms_pressure_fl::float8, p.tpms_pressure_fr::float8, p.tpms_pressure_rl::float8, p.tpms_pressure_rr::float8,
                   p.odometer::float8, p.speed::float8,
                   exists (select 1 from drives d where d.car_id = @car and d.end_date is null and d.start_date > @day)
            from positions p, (select coalesce(bool_or(preferred_range::text = 'ideal'), false) as ideal from settings) s
            where p.car_id = @car and p.ideal_battery_range_km is not null
            order by p.date desc limit 1
            """, ("car", (short)car), ("day", Db(DateTime.UtcNow.AddDays(-1)))))
        await using (var r = await cmd.ExecuteReaderAsync(ct))
            if (await r.ReadAsync(ct))
            {
                var at = At(r, 0);
                battery = new CarBattery(at, Int(r, 1), Miles(Num(r, 2)), null, null, null, null, null, null);
                climate = new CarClimate(at, Num(r, 3), Num(r, 4), r.IsDBNull(5) ? null : r.GetBoolean(5));
                if (Num(r, 6) != null || Num(r, 7) != null || Num(r, 8) != null || Num(r, 9) != null)
                    tires = new CarTires(at, Num(r, 6), Num(r, 7), Num(r, 8), Num(r, 9), []);
                var driving = r.GetBoolean(12);
                drive = new CarDrive(at, Miles(Num(r, 10)), driving ? "D" : null, driving ? Miles(Num(r, 11)) : null);
            }

        // While charging, TeslaMate writes charges rather than positions.
        await using (var cmd = Command(db, """
            select c.date, c.battery_level::int, (case when s.ideal then c.ideal_battery_range_km else c.rated_battery_range_km end)::float8,
                   c.charger_power::float8, c.charge_energy_added::float8, p.end_date is null
            from charging_processes p join charges c on c.charging_process_id = p.id,
                 (select coalesce(bool_or(preferred_range::text = 'ideal'), false) as ideal from settings) s
            where p.id = (select id from charging_processes where car_id = @car order by start_date desc limit 1)
            order by c.date desc limit 1
            """, ("car", (short)car)))
        await using (var r = await cmd.ExecuteReaderAsync(ct))
            if (await r.ReadAsync(ct) && (battery?.At == null || At(r, 0) > battery.At))
                // A charge that TeslaMate never saw end (it was stopped meanwhile) is not still going days later.
                battery = r.GetBoolean(5) && DateTime.UtcNow - At(r, 0) < TimeSpan.FromHours(1)
                    ? new CarBattery(At(r, 0), Int(r, 1), Miles(Num(r, 2)), "Charging", null, Num(r, 3), null, Num(r, 4), null)
                    : new CarBattery(At(r, 0), Int(r, 1), Miles(Num(r, 2)), null, null, null, null, null, null);

        CarSoftware? software = null;
        await using (var cmd = Command(db, "select start_date, version from updates where car_id = @car and version is not null order by start_date desc limit 1", ("car", (short)car)))
        await using (var r = await cmd.ExecuteReaderAsync(ct))
            if (await r.ReadAsync(ct))
                // TeslaMate adds the build's hash after the version people know.
                software = new CarSoftware(At(r, 0), null, r.GetString(1).Split(' ')[0]);

        CarBody? body = null;
        await using (var cmd = Command(db, "select start_date, state::text from states where car_id = @car and end_date is null order by start_date desc limit 1", ("car", (short)car)))
        await using (var r = await cmd.ExecuteReaderAsync(ct))
            if (await r.ReadAsync(ct))
                body = new CarBody(At(r, 0), null, r.GetString(1) == "asleep", null);
        // The last position was written while the car was awake; a sleeping car has its climate off.
        if (body is { Asleep: true }) climate = climate == null ? null : climate with { ClimateOn = false };

        var history = new List<BatteryPoint>();
        // One point per 50 minutes is 400 over two weeks.
        await using (var cmd = Command(db, """
            select distinct on (bucket) date, level, (case when s.ideal then ideal_km else rated_km end)::float8
            from (
              select floor(extract(epoch from date) / 3000) as bucket, date, battery_level::int as level, ideal_battery_range_km as ideal_km, rated_battery_range_km as rated_km
              from positions where car_id = @car and ideal_battery_range_km is not null and battery_level is not null and date >= @since
              union all
              select floor(extract(epoch from c.date) / 3000), c.date, c.battery_level::int, c.ideal_battery_range_km, c.rated_battery_range_km
              from charges c join charging_processes p on p.id = c.charging_process_id
              where p.car_id = @car and c.battery_level is not null and c.date >= @since
            ) x, (select coalesce(bool_or(preferred_range::text = 'ideal'), false) as ideal from settings) s
            order by bucket, date
            """, ("car", (short)car), ("since", Db(DateTime.UtcNow.AddDays(-HistoryDays)))))
        await using (var r = await cmd.ExecuteReaderAsync(ct))
            while (await r.ReadAsync(ct)) history.Add(new BatteryPoint(At(r, 0), r.GetInt32(1), Miles(Num(r, 2))));

        var now = battery == null && software == null && body == null
            ? null
            : new CarNow { Battery = battery, Climate = climate, Tires = tires, Software = software, Drive = drive, Body = body };
        return new CarOverview(now, history);
    }, ct);

    private record DriveRow(int Id, DriveSummary Summary, double? OutsideC, double? AscentM, double? DescentM);

    public Task<List<DriveSummary>> DrivesAsync(int days, CancellationToken ct) => QueryAsync(async (db, car) =>
    {
        var routes = _routes;
        var rows = await RowsAsync(db, "d.car_id = @car and d.start_date >= @since", ct, ("car", (short)car), ("since", Db(DateTime.UtcNow.AddDays(-days))));
        foreach (var ids in rows.Select(r => r.Id).Where(id => !routes.ContainsKey(id)).Chunk(100))
        {
            var found = ids.ToDictionary(id => id, _ => new List<double[]>());
            await using var cmd = Command(db, $"""
                select drive_id, longitude::float8, latitude::float8 from (
                  select drive_id, longitude, latitude, row_number() over w as n, count(*) over (partition by drive_id) as total
                  from positions where drive_id = any(@ids) window w as (partition by drive_id order by date, id)
                ) p where (n - 1) % greatest(1, ceil(total / {MaxRoutePoints - 1}.0)::int) = 0 or n = total
                order by drive_id, n
                """, ("ids", ids));
            await using var r = await cmd.ExecuteReaderAsync(ct);
            while (await r.ReadAsync(ct)) found[r.GetInt32(0)].Add([Math.Round(r.GetDouble(1), 6), Math.Round(r.GetDouble(2), 6)]);
            foreach (var (id, route) in found) routes[id] = route;
        }
        return rows.Select(r => r.Summary with { Route = routes[r.Id] }).ToList();
    }, ct);

    public Task<DriveDetail?> DriveAsync(long id, CancellationToken ct) => QueryAsync(async (db, car) =>
    {
        if (id is < 1 or > int.MaxValue) return null;
        var row = (await RowsAsync(db, "d.car_id = @car and d.id = @id", ct, ("car", (short)car), ("id", (int)id))).FirstOrDefault();
        if (row == null) return null;
        var samples = new List<DriveSample>();
        var points = new List<DrivePoint>();
        await using (var cmd = Command(db, """
            select date, longitude::float8, latitude::float8, elevation::float8, speed::float8, power::float8
            from positions where drive_id = @id order by date, id
            """, ("id", (int)id)))
        await using (var r = await cmd.ExecuteReaderAsync(ct))
            while (await r.ReadAsync(ct))
            {
                samples.Add(new DriveSample(At(r, 0), Miles(Num(r, 4)), Num(r, 5)));
                points.Add(new DrivePoint(At(r, 0), Math.Round(r.GetDouble(1), 6), Math.Round(r.GetDouble(2), 6), Num(r, 3)));
            }
        var s = row.Summary;
        var stats = CarDrives.Stats(s.Start, s.End, s.Miles, samples, points, row.OutsideC);
        // TeslaMate's own numbers win where it has them, so both apps say the same.
        var energy = s.EnergyKwh ?? stats.EnergyKwh;
        stats = stats with
        {
            MaxSpeedMph = s.MaxSpeedMph ?? stats.MaxSpeedMph,
            EnergyKwh = energy,
            WhPerMile = energy is { } kwh && s.Miles is > 0.2 ? Math.Round(kwh * 1000 / s.Miles.Value) : null,
            ClimbM = row.AscentM ?? stats.ClimbM,
            DescentM = row.DescentM ?? stats.DescentM,
        };
        return new DriveDetail(s with { EnergyKwh = energy, Route = CarDrives.Thin(points.Select(p => new[] { p.Lon, p.Lat }).ToList()) }, stats, samples, points);
    }, ct);

    private static async Task<List<DriveRow>> RowsAsync(NpgsqlConnection db, string where, CancellationToken ct, params (string, object)[] parameters)
    {
        // Places are named the way TeslaMate's own dashboards name them. Energy is the range lost times the car's
        // consumption, also TeslaMate's way; the end position can be missing on a drive it closed after a restart.
        await using var cmd = Command(db, $"""
            select d.id, d.start_date, d.end_date, d.distance::float8, d.speed_max::float8,
                   sp.battery_level::int, ep.battery_level::int,
                   ((case when s.ideal then d.start_ideal_range_km - d.end_ideal_range_km else d.start_rated_range_km - d.end_rated_range_km end) * c.efficiency)::float8,
                   coalesce(sg.name, nullif(concat_ws(', ', coalesce(sa.name, nullif(concat_ws(' ', sa.road, sa.house_number), '')), sa.city), '')),
                   coalesce(eg.name, nullif(concat_ws(', ', coalesce(ea.name, nullif(concat_ws(' ', ea.road, ea.house_number), '')), ea.city), '')),
                   d.outside_temp_avg::float8, d.ascent::float8, d.descent::float8
            from drives d
            join cars c on c.id = d.car_id
            cross join (select coalesce(bool_or(preferred_range::text = 'ideal'), false) as ideal from settings) s
            left join positions sp on sp.id = d.start_position_id
            left join positions ep on ep.id = d.end_position_id
            left join addresses sa on sa.id = d.start_address_id
            left join addresses ea on ea.id = d.end_address_id
            left join geofences sg on sg.id = d.start_geofence_id
            left join geofences eg on eg.id = d.end_geofence_id
            where {where} and d.end_date is not null
            order by d.start_date desc
            """, parameters);
        var rows = new List<DriveRow>();
        await using var r = await cmd.ExecuteReaderAsync(ct);
        while (await r.ReadAsync(ct))
        {
            var (start, end) = (At(r, 1), At(r, 2));
            var miles = Miles(Num(r, 3));
            var hours = (end - start).TotalHours;
            rows.Add(new DriveRow(r.GetInt32(0),
                new DriveSummary(r.GetInt32(0), start, end, miles, Int(r, 5), Int(r, 6), Miles(Num(r, 4)),
                    Num(r, 3) is { } km && hours > 0 ? Math.Round(km * MilesPerKm / hours, 1) : null,
                    // The range moves in steps, so a short drive can show none lost or even some gained.
                    Num(r, 7) is > 0 and var kwh ? Math.Round(kwh, 2) : null,
                    Text(r, 8), Text(r, 9), []),
                Num(r, 10) is { } c ? Math.Round(c, 1) : null, Num(r, 11), Num(r, 12)));
        }
        return rows;
    }

    private Task<T> QueryAsync<T>(Func<NpgsqlConnection, int, Task<T>> query, CancellationToken ct) => Guard(async () =>
    {
        var value = await SettingsAsync();
        if (value.CarId is not { } car) throw new CarSourceException("TeslaMate isn't set up. See Admin → Settings.");
        NpgsqlDataSource source;
        await _gate.WaitAsync(ct);
        try
        {
            source = _source ??= Source(value);
        }
        finally
        {
            _gate.Release();
        }
        await using var db = await source.OpenConnectionAsync(ct);
        return await query(db, car);
    });

    private static NpgsqlDataSource Source(TeslaMateSettings value) => NpgsqlDataSource.Create(new NpgsqlConnectionStringBuilder
    {
        Host = value.Host,
        Port = value.Port,
        Database = value.Database,
        Username = value.User,
        Password = value.Password,
        ApplicationName = "TeslaCam Viewer",
        Options = "-c default_transaction_read_only=on",
        Timeout = 5,
        CommandTimeout = 30,
        MaxPoolSize = 4,
    });

    /// <summary>Turns database errors into something a person can act on.</summary>
    private static async Task<T> Guard<T>(Func<Task<T>> work)
    {
        try
        {
            return await work();
        }
        catch (PostgresException ex)
        {
            throw new CarSourceException(ex.SqlState switch
            {
                PostgresErrorCodes.InvalidPassword or PostgresErrorCodes.InvalidAuthorizationSpecification => "TeslaMate's database refused the user name or password.",
                PostgresErrorCodes.InvalidCatalogName => "There is no database with that name on TeslaMate's server.",
                PostgresErrorCodes.InsufficientPrivilege => $"The login may not read everything it needs from TeslaMate: {ex.MessageText}.",
                PostgresErrorCodes.UndefinedTable or PostgresErrorCodes.UndefinedColumn =>
                    $"TeslaMate's database isn't laid out as expected ({ex.MessageText}). It may be newer or older than this app knows.",
                _ => $"TeslaMate's database answered with an error: {ex.MessageText}.",
            }, ex);
        }
        catch (NpgsqlException ex) when (ex.Message.StartsWith("No password", StringComparison.Ordinal))
        {
            throw new CarSourceException("TeslaMate's database asks for a password. Enter the one for this user.", ex);
        }
        catch (Exception ex) when (ex is NpgsqlException or SocketException or TimeoutException)
        {
            throw new CarSourceException((ex.InnerException is TimeoutException || ex is TimeoutException
                ? "TeslaMate's database took too long to answer."
                : "Couldn't reach TeslaMate's database. Check the address and port, and that the database accepts connections from this computer.") + SameHostHint, ex);
        }
    }

    // A container usually can't reach a port published on its own host's LAN address: the connection just hangs. That is
    // the common mistake when both run in Docker on one machine, so say so there. Microsoft's .NET images set this variable.
    private static string SameHostHint =>
        Environment.GetEnvironmentVariable("DOTNET_RUNNING_IN_CONTAINER") == "true"
            ? " If TeslaMate runs in Docker on the same machine as this app, the machine's own address won't work from here: join TeslaMate's Docker network and use the address database and port 5432 (see Help)."
            : "";

    private static NpgsqlCommand Command(NpgsqlConnection db, string sql, params (string Name, object Value)[] parameters)
    {
        var cmd = new NpgsqlCommand(sql, db);
        foreach (var (name, value) in parameters) cmd.Parameters.AddWithValue(name, value);
        return cmd;
    }

    // TeslaMate keeps UTC in columns without a time zone; Npgsql insists that such a value isn't marked as UTC.
    private static DateTime Db(DateTime utc) => DateTime.SpecifyKind(utc, DateTimeKind.Unspecified);
    private static DateTime At(NpgsqlDataReader r, int i) => DateTime.SpecifyKind(r.GetDateTime(i), DateTimeKind.Utc);
    private static double? Num(NpgsqlDataReader r, int i) => r.IsDBNull(i) ? null : r.GetDouble(i);
    private static int? Int(NpgsqlDataReader r, int i) => r.IsDBNull(i) ? null : r.GetInt32(i);
    private static string? Text(NpgsqlDataReader r, int i) => r.IsDBNull(i) || string.IsNullOrWhiteSpace(r.GetString(i)) ? null : r.GetString(i);
    private static double? Miles(double? km) => km is { } v ? Math.Round(v * MilesPerKm, 1) : null;

    public void Dispose()
    {
        _source?.Dispose();
        _gate.Dispose();
    }
}
