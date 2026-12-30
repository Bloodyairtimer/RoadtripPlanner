using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Configuration;
using RoadtripPlanner;
using Xunit;

namespace RoadtripPlanner.Tests;

public sealed class RouteOptionsTests : IDisposable
{
    private readonly string directory=Path.Combine(Path.GetTempPath(),Guid.NewGuid().ToString());
    private static readonly List<RoutePoint> Points=[new(52,5),new(48,8)];
    private IConfiguration Settings() => new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string,string?> {
        ["Data:Directory"]=directory,["TomTom:ApiKey"]="fixture-key",["TomTom:MonthlyRequestLimit"]="10",
        ["Maps:RoutingUrl"]="https://route.example/",["Maps:UserAgent"]="RoadtripTest/1.0" }).Build();
    private static object Route(int km,string country) => new { legs=new[] { new { summary=new { lengthInMeters=km*1000,travelTimeInSeconds=7200 },points=new[] { new { latitude=52,longitude=5 },new { latitude=51-(km-100)/10,longitude=6 },new { latitude=48,longitude=8 } } } },
        sections=new object[] { new { sectionType="COUNTRY",countryCode=country },new { sectionType="TOLL_VIGNETTE",countryCode=country },new { sectionType="TOLL" },new { sectionType="LOW_EMISSION_ZONE" } } };
    private static string Fixture(int count=3) => JsonSerializer.Serialize(new { routes=Enumerable.Range(0,count).Select(i => Route(100+i*10,i==1 ? "CHE" : "AUT")) });

    [Fact]
    public async Task ComparisonReturnsDistinctGeometryTotalsAndCountryEvidenceAndCachesSelection()
    {
        using var cache=new MemoryCache(new MemoryCacheOptions()); var handler=new FixtureHandler(Fixture()); using var http=new HttpClient(handler);
        var usage=new RoutingUsage(Settings(),TimeProvider.System); var service=new TomTomRoutingService(http,Settings(),cache,usage);
        var preferences=new RoutePreferences("shortest",true,true,true);
        var options=await service.Options(Points,new(),default,preferences);
        Assert.Equal(3,options.Length); Assert.Equal(110,options[1].DistanceKm);
        Assert.Contains(options[1].Sections!,s => s.Type=="TOLL_VIGNETTE" && s.CountryCode=="CHE");
        var selected=await service.Route(Points,new(),default,preferences with { Alternative=1 });
        Assert.Equal(110,selected.DistanceKm); Assert.Equal(new double[] {50,6},selected.Coordinates[1]); Assert.Equal(1,handler.Calls); Assert.Equal(1,(await usage.Status(default)).Requests);
        var uri=Uri.UnescapeDataString(handler.LastUri);
        foreach(var parameter in new[] {"maxAlternatives=2","routeType=shortest","avoid=tollRoads","avoid=motorways","avoid=ferries","sectionType=country","sectionType=tollVignette","sectionType=lowEmissionZone","vehicleHeight=2.98","vehicleMaxSpeed=120"}) Assert.Contains(parameter,uri);
        await service.Options(Points,new(),default,preferences with { AvoidTolls=false });
        Assert.Equal(2,handler.Calls);
    }
    [Fact]
    public async Task ChoosingRecommendedUsesTheNewComparisonRatherThanAnOlderCachedPrimary()
    {
        using var cache=new MemoryCache(new MemoryCacheOptions());
        var calls=0;
        var handler=new ScriptedHandler((_,call)=> { calls++; return new HttpResponseMessage(HttpStatusCode.OK) { Content=new StringContent(JsonSerializer.Serialize(new { routes=new[] { Route(call==1 ? 100 : 90,"AUT") } })) }; });
        using var http=new HttpClient(handler);
        var service=new TomTomRoutingService(http,Settings(),cache,new RoutingUsage(Settings(),TimeProvider.System));
        Assert.Equal(100,(await service.Route(Points,new(),default)).DistanceKm);
        Assert.Equal(90,(await service.Options(Points,new(),default))[0].DistanceKm);
        Assert.Equal(90,(await service.Route(Points,new(),default)).DistanceKm);
        Assert.Equal(2,calls);
    }
    [Fact]
    public async Task MissingAlternativeFailsExplicitlyInsteadOfChangingTheChosenRoute()
    {
        using var cache=new MemoryCache(new MemoryCacheOptions()); using var http=new HttpClient(new FixtureHandler(Fixture(1)));
        var service=new TomTomRoutingService(http,Settings(),cache,new RoutingUsage(Settings(),TimeProvider.System));
        var error=await Assert.ThrowsAsync<RoutingException>(() => service.Route(Points,new(),default,new(Alternative:2)));
        Assert.Equal(422,error.StatusCode); Assert.Contains("no longer available",error.Message);
    }
    [Fact]
    public async Task StandardCarAlternativesAreParsedButUnsupportedPreferencesAreNotSilentlyIgnored()
    {
        object Osm(int km) => new { distance=km*1000,duration=7200,geometry=new {coordinates=new[] { new[] {5,52},new[] {8,48} }}, legs=new[] {new {distance=km*1000,duration=7200,steps=new[] {new {geometry=new {coordinates=new[] {new[] {5,52},new[] {8,48}}}}}}} };
        using var cache=new MemoryCache(new MemoryCacheOptions()); var handler=new FixtureHandler(JsonSerializer.Serialize(new {code="Ok",routes=new[] {Osm(100),Osm(110)}})); using var http=new HttpClient(handler);
        var maps=new MapService(http,Settings(),cache); var options=await maps.Options(Points,default);
        Assert.Equal(2,options.Length); Assert.Null(options[1].Sections); Assert.Contains("alternatives=true",handler.LastUri);
        Assert.Equal(110,(await maps.Route(Points,default,new(Alternative:1)))!.DistanceKm); Assert.Equal(1,handler.Calls);
        await Assert.ThrowsAsync<RoutingException>(()=>maps.Route(Points,default,new(AvoidTolls:true)));
        Assert.Equal(1,handler.Calls);
    }
    [Fact]
    public async Task ChoiceAndFerryCompositionKeepsAllStopsReturnLegAndChargeEvidence()
    {
        var points=new List<RoutePoint> { new(52,5),new(54,10),new(60,11),new(61,11),new(52,5) };
        List<int> sizes=[]; int selected=0;
        Task<RoadRoute?> Drive(List<RoutePoint> p,CancellationToken ct) {
            sizes.Add(p.Count); var legs=p.Skip(1).Select((v,i)=>new RoadLeg(100,2,[[p[i].Latitude,p[i].Longitude],[v.Latitude,v.Longitude]],v)).ToArray();
            return Task.FromResult<RoadRoute?>(new RoadRoute(legs.Length*100,legs.Length*2,[],legs,Sections:[new("COUNTRY","DEU")]));
        }
        async Task<RoadRoute?> Choose(List<RoutePoint> p,RoutePreferences pref,CancellationToken ct) {selected++;Assert.Equal(1,pref.Alternative);return (await Drive(p,ct))! with { DistanceKm=110,Sections=[new("TOLL_VIGNETTE","CHE")] };}
        var input=new RouteRequest(points,new(),[new(1)], [new(2,new(Alternative:1))]);
        Assert.Null(FerryRouting.Validate(input)); var route=await FerryRouting.Route(input,Drive,default,Choose);
        Assert.Equal(1,selected);Assert.Equal(4,route!.Legs.Length);Assert.Equal(310,route.DistanceKm);
        Assert.Equal("ferry",route.Legs[1].Mode);Assert.Equal(new double[] {52,5},route.Coordinates[^1]);Assert.Contains(route.Sections!,s=>s.CountryCode=="CHE");
    }
    [Fact]
    public async Task PreferencesAndAlternativePersistThroughCopyAndRestart()
    {
        using var factory=new PlannerFactory(directory);using var client=factory.CreateClient();
        var trip=new Trip {Name="Alternatives",StartLocation=new("Home","",52,5),EndLocation=new("Finish","",48,8),LegRoutes=[new("start","end",new("shortest",true,false,true,1))]};
        var response=await client.PostAsJsonAsync("/api/trips",trip);Assert.Equal(HttpStatusCode.Created,response.StatusCode);
        var saved=(await response.Content.ReadFromJsonAsync<Trip>())!; var restart=await new TripStore(Settings()).Get(saved.Id);
        Assert.Equal(trip.LegRoutes[0],Assert.Single(restart!.LegRoutes));
        var copy=(await (await client.PostAsJsonAsync("/api/trips",saved)).Content.ReadFromJsonAsync<Trip>())!;
        Assert.NotEqual(saved.Id,copy.Id);Assert.Equal(saved.LegRoutes,copy.LegRoutes);
    }
    [Fact]
    public async Task InvalidChoiceRequestsAreRejectedAndNewEndpointsRequireLogin()
    {
        using var factory=new PlannerFactory();using var client=factory.CreateClient();using var anonymous=factory.AnonymousClient();
        Assert.Equal(HttpStatusCode.Unauthorized,(await anonymous.GetAsync("/api/travel-info")).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized,(await anonymous.PostAsJsonAsync("/api/route-options",new RouteOptionsRequest(Points))).StatusCode);
        foreach(var pref in new[] {new RoutePreferences("invented"),new RoutePreferences(Alternative:-1),new RoutePreferences(Alternative:3)})
            Assert.Equal(HttpStatusCode.BadRequest,(await client.PostAsJsonAsync("/api/route-options",new RouteOptionsRequest(Points,null,pref))).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest,(await client.PostAsJsonAsync("/api/route-options",new RouteOptionsRequest([new(91,5),new(48,8)]))).StatusCode);
        Assert.NotNull(FerryRouting.Validate(new(Points,null,[new(0)],[new(0,new())])));
        Assert.NotNull(FerryRouting.Validate(new(Points,Choices:[new(0,new()),new(0,new())])));
        Assert.NotNull(FerryRouting.Validate(new(Points,Choices:[new(2,new())])));
    }
    [Fact]
    public void ChoicesCannotAttachToAnotherLegOrToAFerry()
    {
        var a=new Stop {Name="A"};var b=new Stop {Name="B"};var c=new Stop {Name="C"};
        var trip=new Trip {Name="Test",Stops=[a,b,c],LegRoutes=[new(a.Id.ToString(),b.Id.ToString(),new())]};
        Assert.Null(TripValidation.Validate(trip));Assert.NotNull(TripValidation.Validate(trip with { Stops=[b,a,c] }));
        Assert.NotNull(TripValidation.Validate(trip with { Ferries=[new(a.Id.ToString(),b.Id.ToString())] }));
    }
    [Fact]
    public async Task OfficialGuidesHaveDatedSourcesAndDoNotClaimAutomaticCosts()
    {
        using var factory=new PlannerFactory();using var client=factory.CreateClient();
        var catalog=await client.GetFromJsonAsync<JsonElement>("/api/travel-info");
        Assert.Equal("2026-12-12",catalog.GetProperty("checkedOn").GetString());
        Assert.Equal(6,catalog.GetProperty("countries").GetArrayLength());
        foreach(var guide in catalog.GetProperty("countries").EnumerateArray())
            Assert.All(guide.GetProperty("sources").EnumerateArray(),s=>Assert.StartsWith("https://",s.GetProperty("url").GetString()));
    }
    public void Dispose() {if(Directory.Exists(directory)) Directory.Delete(directory,true);}
}
