using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using TeslaCam.Data;
using TeslaCam.Services;

namespace TeslaCam.Tests;

/// <summary>
/// Needs a PostgreSQL server to make a throwaway database on, given as TESLACAM_TEST_POSTGRES
/// ("Host=localhost;Username=postgres;Password=..."). The checks on GitHub have one.
/// </summary>
public sealed class PostgresFactAttribute : FactAttribute
{
    public static readonly string? Server = Environment.GetEnvironmentVariable("TESLACAM_TEST_POSTGRES");

    public PostgresFactAttribute()
    {
        if (string.IsNullOrEmpty(Server)) Skip = "Set TESLACAM_TEST_POSTGRES to run this.";
    }
}

public sealed class TeslaMateTests : IAsyncLifetime
{
    private readonly string _root = Path.Combine(Path.GetTempPath(), "teslacam-tests", Guid.NewGuid().ToString("N"));
    private readonly string _database = "tcv_test_" + Guid.NewGuid().ToString("N");
    private ServiceProvider _services = null!;

    // The parts of TeslaMate 4.5's tables the app reads, with TeslaMate's own column types.
    private const string Schema = """
        create type preferred_range as enum ('ideal', 'rated');
        create type states_status as enum ('online', 'offline', 'asleep');
        create table settings (id bigserial, preferred_range preferred_range not null default 'rated');
        create table cars (id smallserial, name text, model varchar(255), efficiency double precision, display_priority smallint not null default 1);
        create table geofences (id serial, name varchar(255));
        create table addresses (id serial, name varchar(255), road varchar(255), house_number varchar(255), city varchar(255));
        create table positions (id serial, car_id smallint, drive_id integer, date timestamp, latitude numeric(8,6), longitude numeric(9,6),
          elevation smallint, speed smallint, power smallint, odometer double precision, battery_level smallint,
          rated_battery_range_km numeric(6,2), ideal_battery_range_km numeric(6,2), outside_temp numeric(4,1), inside_temp numeric(4,1), is_climate_on boolean,
          tpms_pressure_fl numeric(4,1), tpms_pressure_fr numeric(4,1), tpms_pressure_rl numeric(4,1), tpms_pressure_rr numeric(4,1));
        create table drives (id serial, car_id smallint, start_date timestamp, end_date timestamp, distance double precision, speed_max smallint,
          outside_temp_avg numeric(4,1), ascent smallint, descent smallint, start_position_id integer, end_position_id integer,
          start_address_id integer, end_address_id integer, start_geofence_id integer, end_geofence_id integer,
          start_rated_range_km numeric(6,2), end_rated_range_km numeric(6,2), start_ideal_range_km numeric(6,2), end_ideal_range_km numeric(6,2));
        create table charging_processes (id serial, car_id smallint, start_date timestamp, end_date timestamp);
        create table charges (id serial, charging_process_id integer, date timestamp, battery_level smallint, rated_battery_range_km numeric(6,2),
          ideal_battery_range_km numeric(6,2), charger_power smallint, charge_energy_added numeric(8,2));
        create table updates (id serial, car_id smallint, start_date timestamp, version varchar(255));
        create table states (id serial, car_id smallint, state states_status, start_date timestamp, end_date timestamp);
        insert into settings default values;
        """;

    public async Task InitializeAsync()
    {
        Directory.CreateDirectory(Path.Combine(_root, "clips"));
        var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["TESLACAM_ROOT"] = Path.Combine(_root, "clips"),
            ["TESLACAM_DATA"] = Path.Combine(_root, "data"),
        }).Build();
        var paths = new AppPaths(config);
        var services = new ServiceCollection();
        services.AddDbContextFactory<AppDb>(o => o.UseSqlite($"Data Source={paths.DbFile};Pooling=False"));
        services.AddSingleton<SettingsService>();
        services.AddSingleton<TeslaMateService>();
        _services = services.BuildServiceProvider();
        await using (var db = await _services.GetRequiredService<IDbContextFactory<AppDb>>().CreateDbContextAsync()) await db.Database.MigrateAsync();
        if (string.IsNullOrEmpty(PostgresFactAttribute.Server)) return;
        await Sql($"create database {_database}", server: true);
        await Sql(Schema);
    }

    public async Task DisposeAsync()
    {
        await _services.DisposeAsync();
        if (!string.IsNullOrEmpty(PostgresFactAttribute.Server)) await Sql($"drop database {_database} with (force)", server: true);
        try { Directory.Delete(_root, true); } catch (IOException) { }
    }

    private TeslaMateService TeslaMate => _services.GetRequiredService<TeslaMateService>();

    private async Task Sql(string sql, bool server = false)
    {
        var target = new NpgsqlConnectionStringBuilder(PostgresFactAttribute.Server) { Pooling = false };
        if (!server) target.Database = _database;
        await using var db = new NpgsqlConnection(target.ConnectionString);
        await db.OpenAsync();
        await using var cmd = new NpgsqlCommand(sql, db);
        await cmd.ExecuteNonQueryAsync();
    }

    private TeslaMateSettings Connection
    {
        get
        {
            var server = new NpgsqlConnectionStringBuilder(PostgresFactAttribute.Server);
            return new TeslaMateSettings
            {
                Enabled = true, Host = server.Host!, Port = server.Port, Database = _database, User = server.Username!, Password = server.Password ?? "", CarId = 1,
            };
        }
    }

    private static string At(DateTime utc) => utc.ToString("yyyy-MM-dd HH:mm:ss");

    private static string Point(DateTime at, int? drive, double lon, int speed, int power, int battery, double? range) =>
        $"""
         insert into positions (car_id, drive_id, date, latitude, longitude, elevation, speed, power, odometer, battery_level, rated_battery_range_km, ideal_battery_range_km,
           outside_temp, inside_temp, is_climate_on, tpms_pressure_fl, tpms_pressure_fr, tpms_pressure_rl, tpms_pressure_rr)
         values (1, {drive?.ToString() ?? "null"}, '{At(at)}', 30.267, {lon}, 150, {speed}, {power}, 16093.44, {battery}, {range?.ToString() ?? "null"}, {(range + 10)?.ToString() ?? "null"},
           12.5, 21, true, 2.9, 2.9, 2.8, 2.8);
         """;

    [PostgresFact]
    public async Task Lists_cars_by_name_or_model()
    {
        await Sql("insert into cars (name, model) values ('Blue', '3'), (null, 'Y')");
        Assert.Equal([new TeslaMateCar(1, "Blue"), new TeslaMateCar(2, "Model Y")], await TeslaMateService.TestAsync(Connection, default));
    }

    [PostgresFact]
    public async Task Tells_a_missing_password_from_a_wrong_one()
    {
        var missing = await Assert.ThrowsAsync<CarSourceException>(() => TeslaMateService.TestAsync(Connection with { Password = "" }, default));
        Assert.Contains("asks for a password", missing.Message);
        var wrong = await Assert.ThrowsAsync<CarSourceException>(() => TeslaMateService.TestAsync(Connection with { Password = "wrong" }, default));
        Assert.Contains("refused", wrong.Message);
    }

    [PostgresFact]
    public async Task Says_what_is_missing_when_the_tables_changed()
    {
        await Sql("insert into cars (name) values ('Blue'); alter table drives drop column speed_max");
        var error = await Assert.ThrowsAsync<CarSourceException>(() => TeslaMateService.TestAsync(Connection, default));
        Assert.Contains("drives.speed_max", error.Message);
    }

    [PostgresFact]
    public async Task An_empty_database_is_not_taken_for_TeslaMate()
    {
        await Sql("drop schema public cascade; create schema public");
        var error = await Assert.ThrowsAsync<CarSourceException>(() => TeslaMateService.TestAsync(Connection, default));
        Assert.Contains("no TeslaMate tables", error.Message);
    }

    [PostgresFact]
    public async Task Reads_drives_in_miles_and_utc()
    {
        var start = DateTime.UtcNow.Date.AddDays(-1).AddHours(10);
        await Sql($"""
            insert into cars (name, efficiency) values ('Blue', 0.15), ('Other', 0.15);
            insert into geofences (name) values ('Home');
            insert into addresses (road, house_number, city) values ('Oak Avenue', '220', 'Riverside');
            {Point(start, 1, -97.78, 0, 0, 80, 400)}
            {Point(start.AddMinutes(10), 1, -97.70, 80, 20, 79, null)}
            {Point(start.AddMinutes(20), 1, -97.60, 0, -10, 76, 380)}
            insert into drives (car_id, start_date, end_date, distance, speed_max, outside_temp_avg, start_position_id, end_position_id, start_geofence_id, end_address_id,
              start_rated_range_km, end_rated_range_km, start_ideal_range_km, end_ideal_range_km)
            values (1, '{At(start)}', '{At(start.AddMinutes(20))}', 16.09344, 100, 12.5, 1, 3, 1, 1, 400, 380, 410, 380),
                   (1, '{At(start.AddHours(2))}', null, null, null, null, null, null, null, null, null, null, null, null),
                   (2, '{At(start)}', '{At(start.AddMinutes(20))}', 5, 50, null, null, null, null, null, null, null, null, null);
            """);
        await TeslaMate.SaveAsync(Connection);

        // The drive still going and the other car's drive are left out.
        var drive = Assert.Single(await TeslaMate.DrivesAsync(30, default));
        Assert.Equal(1, drive.Id);
        Assert.Equal(start, drive.Start);
        Assert.Equal(DateTimeKind.Utc, drive.Start.Kind);
        Assert.Equal(10, drive.Miles);
        Assert.Equal(62.1, drive.MaxSpeedMph);
        Assert.Equal(30, drive.AvgSpeedMph);
        Assert.Equal((80, 76), (drive.BatteryStart, drive.BatteryEnd));
        Assert.Equal(3, drive.EnergyKwh);
        Assert.Equal(("Home", "Oak Avenue 220, Riverside"), (drive.From, drive.To));
        Assert.Equal([[-97.78, 30.267], [-97.7, 30.267], [-97.6, 30.267]], drive.Route);

        var detail = await TeslaMate.DriveAsync(1, default);
        Assert.Equal(3, detail!.Samples.Count);
        Assert.Equal(300, detail.Stats.WhPerMile);
        Assert.Equal(12.5, detail.Stats.OutsideC);
        Assert.Null(await TeslaMate.DriveAsync(3, default));
        Assert.Null(await TeslaMate.DriveAsync(long.MaxValue, default));
    }

    [PostgresFact]
    public async Task A_long_drive_is_thinned_out_and_keeps_its_end()
    {
        var start = DateTime.UtcNow.AddDays(-1);
        await Sql($"""
            insert into cars (name) values ('Blue');
            insert into positions (car_id, drive_id, date, latitude, longitude)
              select 1, 1, timestamp '{At(start)}' + n * interval '3 seconds', 30.267, -97.78 + n * 0.0001 from generate_series(0, 2000) n;
            insert into drives (car_id, start_date, end_date, distance) values (1, '{At(start)}', '{At(start.AddMinutes(100))}', 20);
            """);
        await TeslaMate.SaveAsync(Connection);
        var route = Assert.Single(await TeslaMate.DrivesAsync(30, default)).Route;
        Assert.InRange(route.Count, 200, 300);
        Assert.Equal(-97.78, route[0][0]);
        Assert.Equal(-97.58, route[^1][0]);
    }

    [PostgresFact]
    public async Task Shows_the_last_state_and_an_ongoing_charge()
    {
        var now = DateTime.UtcNow;
        await Sql($"""
            insert into cars (name) values ('Blue');
            {Point(now.AddHours(-3), null, -97.78, 0, 0, 50, 250)}
            {Point(now.AddHours(-2.9), null, -97.78, 0, 0, 49, null)}
            insert into charging_processes (car_id, start_date) values (1, '{At(now.AddHours(-2))}');
            insert into charges (charging_process_id, date, battery_level, rated_battery_range_km, ideal_battery_range_km, charger_power, charge_energy_added)
              values (1, '{At(now.AddMinutes(-2))}', 70, 321.8688, 330, 7, 12.5);
            insert into updates (car_id, start_date, version) values (1, '{At(now.AddDays(-9))}', '2026.2.6 abcdef123456');
            insert into states (car_id, state, start_date) values (1, 'online', '{At(now.AddHours(-4))}');
            """);
        await TeslaMate.SaveAsync(Connection);

        var (state, history) = await TeslaMate.OverviewAsync(default);
        Assert.Equal((70, "Charging", 7.0, 200.0), (state!.Battery!.Level, state.Battery.Charging, state.Battery.ChargerPowerKw, state.Battery.RangeMiles));
        Assert.Equal(10000, state.Drive!.OdometerMiles);
        Assert.Equal(2.8, state.Tires!.RearLeft);
        Assert.True(state.Climate!.ClimateOn);
        Assert.Equal("2026.2.6", state.Software!.Version);
        Assert.Null(state.Body!.Locked);
        Assert.Null(state.Closures);
        Assert.Equal([50, 70], history.Select(h => h.Level));

        // Once unplugged and asleep, neither the charge nor the climate is still going.
        await Sql($"update charging_processes set end_date = '{At(now)}'; update states set state = 'asleep'");
        state = (await TeslaMate.OverviewAsync(default)).Now;
        Assert.Equal((70, null), (state!.Battery!.Level, state.Battery.Charging));
        Assert.False(state.Climate!.ClimateOn);
        Assert.True(state.Body!.Asleep);
    }

    [Fact]
    public async Task Is_off_until_set_up_and_survives_a_restart()
    {
        Assert.False((await TeslaMate.SettingsAsync()).Enabled);
        await TeslaMate.SaveAsync(new TeslaMateSettings { Enabled = true, Host = "db.example", Password = "secret", CarId = 2 });
        using var again = new TeslaMateService(_services.GetRequiredService<SettingsService>());
        Assert.Equal(("db.example", "secret", 2), ((await again.SettingsAsync()).Host, (await again.SettingsAsync()).Password, (await again.SettingsAsync()).CarId));
        // The login is not part of the settings the browser reads and writes.
        Assert.DoesNotContain("secret", System.Text.Json.JsonSerializer.Serialize(_services.GetRequiredService<SettingsService>().Current));
    }

    [Fact]
    public async Task Says_so_when_the_database_cannot_be_reached()
    {
        // Port 1 has nothing on it.
        var error = await Assert.ThrowsAsync<CarSourceException>(() => TeslaMateService.TestAsync(new TeslaMateSettings { Host = "127.0.0.1", Port = 1, Password = "x" }, default));
        Assert.Contains("reach", error.Message);
    }
}
