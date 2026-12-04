using TeslaCam.Services;

namespace TeslaCam.Tests;

/// <summary>How a time-lapse export splits its range into sped-up and real-time stretches.</summary>
public class TimelapseTests
{
    [Fact]
    public void Without_a_timelapse_the_range_plays_in_real_time()
    {
        var pieces = Timelapse.Plan(10, 70, null);
        Assert.Equal([new ExportPiece(10, 70, 1)], pieces);
    }

    [Fact]
    public void The_whole_range_is_sped_up_to_the_chosen_length()
    {
        // Ten minutes into one: ten times faster.
        var pieces = Timelapse.Plan(0, 600, new TimelapseOptions(60));
        Assert.Equal([new ExportPiece(0, 600, 10)], pieces);
        Assert.Equal(60, Timelapse.Length(pieces), 3);
    }

    [Fact]
    public void Real_time_at_the_ends_is_left_out_of_the_target_length()
    {
        // 30 s at the start and 60 s at the end in real time; the 510 s between them become 51 s.
        var pieces = Timelapse.Plan(0, 600, new TimelapseOptions(51, HeadSec: 30, TailSec: 60));
        Assert.Equal(
        [
            new ExportPiece(0, 30, 1),
            new ExportPiece(30, 540, 10),
            new ExportPiece(540, 600, 1),
        ], pieces);
        Assert.Equal(30 + 51 + 60, Timelapse.Length(pieces), 3);
    }

    [Fact]
    public void A_length_close_to_real_time_is_not_sped_up()
    {
        // 90 s into 60 s would be 1.5x: not worth calling a time-lapse.
        var pieces = Timelapse.Plan(0, 90, new TimelapseOptions(60));
        Assert.Equal([new ExportPiece(0, 90, 1)], pieces);
    }

    [Fact]
    public void Real_time_longer_than_the_range_is_cut_to_fit()
    {
        var pieces = Timelapse.Plan(0, 100, new TimelapseOptions(10, HeadSec: 80, TailSec: 80));
        // The start takes 80 s, the end what is left, and nothing is left to speed up.
        Assert.Equal([new ExportPiece(0, 80, 1), new ExportPiece(80, 100, 1)], pieces);
    }

    [Fact]
    public void The_speed_has_a_ceiling()
    {
        Assert.Equal(Timelapse.MaxSpeed, Timelapse.Speed(10 * 3600, 1));
    }
}
