using System.Net;
using System.Net.Http.Json;
using Microsoft.Extensions.Configuration;
using RoadtripPlanner;
using Xunit;

namespace RoadtripPlanner.Tests;

public sealed class FerryTests
{
    private static readonly DateTimeOffset Departure = DateTimeOffset.Parse("2027-06-01T14:00:00+02:00");
    private static readonly DateTimeOffset Arrival = DateTimeOffset.Parse("2027-06-02T10:00:00+02:00");
    private static readonly List<RoutePoint> Points = [new(52,5),new(54.3,10.1),new(59.9,10.7),new(61,11),new(54,10)];

    [Fact]
    public async Task RoadProviderOnlyReceivesContiguousDrivingSectionsAndReturnIsRetained()
    {
        List<List<RoutePoint>> calls = [];
        Task<RoadRoute?> Drive(List<RoutePoint> points, CancellationToken ct)
        {
            calls.Add(points);
            var legs = points.Skip(1).Select((p,i) => new RoadLeg(100,2,[[points[i].Latitude,points[i].Longitude],[p.Latitude,p.Longitude]],p)).ToArray();
            return Task.FromResult<RoadRoute?>(new RoadRoute(legs.Length*100,legs.Length*2,[],legs));
        }
        var route = await FerryRouting.Route(new RouteRequest(Points,new CamperProfile(),[new(1,Departure,Arrival,90)]),Drive);
        Assert.Equal(2,calls.Count);
        Assert.Equal(Points.Take(2),calls[0]); Assert.Equal(Points.Skip(2),calls[1]);
        Assert.Equal(4,route!.Legs.Length); Assert.Equal("ferry",route.Legs[1].Mode);
        Assert.Equal(300,route.DistanceKm); Assert.Equal(6,route.DurationHours);
        Assert.Equal(20,route.FerryHours); Assert.Equal(1.5,route.CheckInHours); Assert.Equal(0,route.UnscheduledFerries);
        Assert.Equal(new double[] {54,10},route.Coordinates[^1]);
        Assert.Equal(0,route.Legs[1].DistanceKm);
    }

    [Fact]
    public async Task FerryOnlyRouteDoesNotRequireTomTomKeyAndMissingTimesAreExplicit()
    {
        using var factory = new PlannerFactory(); using var client = factory.CreateClient();
        var response = await client.PostAsJsonAsync("/api/route",new RouteRequest(Points.Take(2).ToList(),new CamperProfile(),[new(0)]));
        Assert.Equal(HttpStatusCode.OK,response.StatusCode);
        var route = (await response.Content.ReadFromJsonAsync<RoadRoute>())!;
        Assert.Equal(0,route.DistanceKm); Assert.Equal(0,route.DurationHours);
        Assert.Equal(1,route.UnscheduledFerries); Assert.Equal(1,route.CheckInHours);
        Assert.Equal("ferry",Assert.Single(route.Legs).Mode);
    }

    [Fact]
    public async Task ConsecutiveFerriesNeverCallDrivingProvider()
    {
        var route = await FerryRouting.Route(new RouteRequest(Points.Take(3).ToList(),null,[new(0,Departure,Arrival,0),new(1)]),
            (_,_) => throw new InvalidOperationException("Should not call a road provider"));
        Assert.Equal(2,route!.Legs.Length); Assert.All(route.Legs,l => Assert.Equal("ferry",l.Mode));
        Assert.Equal(20,route.FerryHours); Assert.Equal(1,route.UnscheduledFerries);
    }

    [Fact]
    public async Task InvalidFerryRequestsAreRejectedBeforeRouting()
    {
        using var factory = new PlannerFactory(); using var client = factory.CreateClient();
        foreach (var ferries in new List<FerryRouteLeg>[] {
            [new(-1)],[new(4)],[new(0),new(0)],[new(0,Departure,null)],
            [new(0,Departure,Departure)],[new(0,Arrival,Departure)],[new(0,CheckInMinutes:-1)],
            [new(0,CheckInMinutes:1441)],[null!] })
        {
            Assert.Equal(HttpStatusCode.BadRequest,(await client.PostAsJsonAsync("/api/route",new RouteRequest(Points,null,ferries))).StatusCode);
        }
    }

    [Fact]
    public async Task SavedCrossingSurvivesRestartCopyAndExportRoundtrip()
    {
        var directory = Path.Combine(Path.GetTempPath(),Guid.NewGuid().ToString());
        var settings = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string,string?> { ["Data:Directory"] = directory }).Build();
        try
        {
            using var factory = new PlannerFactory(directory); using var client = factory.CreateClient();
            var kiel = new Stop { Name = "Kiel ferry port", Latitude = 54.3, Longitude = 10.1, Nights = 0 };
            var oslo = new Stop { Name = "Oslo ferry port", Latitude = 59.9, Longitude = 10.7, Nights = 0 };
            var ferry = new FerryCrossing(kiel.Id.ToString(),oslo.Id.ToString(),Departure,Arrival,90,"BOOK-123");
            var input = new Trip { Name = "Norway",Stops = [kiel,oslo],Ferries = [ferry] };
            var response = await client.PostAsJsonAsync("/api/trips",input);
            Assert.Equal(HttpStatusCode.Created,response.StatusCode);
            var created = (await response.Content.ReadFromJsonAsync<Trip>())!;
            var restarted = new TripStore(settings);
            Assert.Equal(ferry,Assert.Single((await restarted.Get(created.Id))!.Ferries));
            var export = await client.GetStringAsync($"/api/trips/{created.Id}");
            var copyResponse = await client.PostAsync("/api/trips",new StringContent(export,System.Text.Encoding.UTF8,"application/json"));
            var copy = (await copyResponse.Content.ReadFromJsonAsync<Trip>())!;
            Assert.NotEqual(created.Id,copy.Id); Assert.Equal(ferry,Assert.Single(copy.Ferries));
        }
        finally { if (Directory.Exists(directory)) Directory.Delete(directory,true); }
    }

    [Fact]
    public void TripRejectsDisconnectedDuplicateAndInvalidCrossings()
    {
        var a = new Stop { Name = "A" }; var b = new Stop { Name = "B" }; var c = new Stop { Name = "C" };
        var f = new FerryCrossing(a.Id.ToString(),b.Id.ToString());
        var trip = new Trip { Name = "Test",Stops = [a,b,c],Ferries = [f] };
        Assert.Null(TripValidation.Validate(trip));
        Assert.NotNull(TripValidation.Validate(trip with { Stops = [b,a,c] }));
        Assert.NotNull(TripValidation.Validate(trip with { Ferries = [f,f] }));
        Assert.NotNull(TripValidation.Validate(trip with { Ferries = [f with { BookingReference = new string('a',201) }] }));
        Assert.NotNull(TripValidation.Validate(trip with { Ferries = [f with { Departure = Departure }] }));
        Assert.Null(TripValidation.Validate(new Trip { Name = "Old trip" }));
    }
}
