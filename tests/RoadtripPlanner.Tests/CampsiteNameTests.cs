using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Configuration;
using RoadtripPlanner;
using Xunit;

namespace RoadtripPlanner.Tests;

public sealed class CampsiteNameTests
{
    private const string Name="Falkensteiner Camping Wörthersee";
    private const string OldName="Campingplatz Klagenfurt am Wörthersee";
    private const string Row="""[{"osm_type":"way","osm_id":43578192,"name":"Campingplatz Klagenfurt am Wörthersee","display_name":"Campingplatz Klagenfurt am Wörthersee, Klagenfurt, Austria","type":"camp_site","lat":"46.6179776","lon":"14.2573604","extratags":{"website":"https://www.camping-woerthersee.at/"}}]""";
    private static IConfiguration Settings() => new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string,string?> {
        ["Maps:NominatimUrl"]="https://geo.example/",["Maps:OverpassUrl"]="https://overpass.example/",
        ["CampsiteNames:0:OsmId"]="way/43578192",["CampsiteNames:0:Name"]=Name,["CampsiteNames:0:SearchQuery"]="Camping Klagenfurt",
        ["CampsiteNames:0:Website"]="https://www.falkensteinercamping.com/woerthersee",["CampsiteNames:0:Aliases:0"]=OldName,
        ["CampsiteNames:0:Aliases:1"]="Falkensteiner Camping Woerthersee",["CampsiteNames:0:SourceUrl"]="https://www.stw.at/",["CampsiteNames:0:CheckedOn"]="2026-12-23"}).Build();
    [Fact]
    public async Task VerifiedNewNameFallsBackToProviderNameAndPreservesRealIdAndCoordinates()
    {
        var handler=new ScriptedHandler((r,_)=>new(HttpStatusCode.OK) {Content=new StringContent(r.RequestUri!.Query.Contains("Camping%20Klagenfurt") ? Row : "[]")});
        using var http=new HttpClient(handler);using var cache=new MemoryCache(new MemoryCacheOptions());var maps=new MapService(http,Settings(),cache);
        var sites=await maps.NamedCampsites(Name,46.62,14.25,10,default);var site=Assert.Single(sites);
        Assert.Equal(Name,site.Name);Assert.Equal("way/43578192",site.Id);Assert.Equal(46.6179776,site.Latitude);Assert.Contains(OldName,site.Aliases!);
        Assert.Equal("OpenStreetMap",site.Source);Assert.Equal("https://www.falkensteinercamping.com/woerthersee",site.Website);
        var place=Assert.Single(await maps.Search(Name,default));Assert.Equal(Name,place.Name);Assert.Contains(OldName,place.Description);
        Assert.Equal(2,handler.Requests.Count); // shared cached original/fallback lookups
        Assert.True(CampsiteNames.Matches(site,"Worthersee"));Assert.True(CampsiteNames.Matches(site,"Klagenfurt"));
    }
    [Fact]
    public async Task NamedSearchDoesNotTurnHotelsClosedOrDistantPlacesIntoNearbyCampings()
    {
        var json="""
        [
          {"osm_type":"node","osm_id":1,"name":"Hotel","type":"hotel","lat":"52","lon":"5"},
          {"osm_type":"way","osm_id":2,"name":"Far camping","type":"camp_site","lat":"50","lon":"5"},
          {"osm_type":"way","osm_id":3,"name":"Closed camping","type":"camp_site","lat":"52","lon":"5","extratags":{"access":"no"}},
          {"osm_type":"way","osm_id":4,"name":"Nearby camping","type":"camp_site","lat":"52.01","lon":"5","extratags":{"old_name":"Camping Dörfchen"}},
          {"osm_type":"node","osm_id":"bad","name":"Bad ID","type":"camp_site","lat":"52","lon":"5"}
        ]
        """;
        using var http=new HttpClient(new FixtureHandler(json));using var cache=new MemoryCache(new MemoryCacheOptions());var maps=new MapService(http,Settings(),cache);
        var site=Assert.Single(await maps.NamedCampsites("Camping",52,5,10,default));Assert.Equal("way/4",site.Id);Assert.Contains("Camping Dörfchen",site.Aliases!);
    }
    [Fact]
    public void RebrandedListingsMergeOnlyWhenLocationTypeAndKnownNameAgree()
    {
        var names=new CampsiteNames(Settings());
        var osm=names.Enrich(new Campsite("way/43578192",OldName,46.618,14.257,0,"camp_site",null,null,[]));
        var park=new Campsite("park4night/1",OldName,46.6181,14.257,0,"camp_site",null,null,[],Source:"Park4Night",SourceUrl:"https://park4night.com/en/place/1");
        var merged=Assert.Single(CampsiteSearchService.Merge([osm,park]));Assert.Equal(Name,merged.Name);Assert.Contains(OldName,merged.Aliases!);
        Assert.Equal(2,CampsiteSearchService.Merge([osm,park with {Latitude=47}]).Length);
        Assert.Equal(2,CampsiteSearchService.Merge([osm,park with {Type="overnight_parking"}]).Length);
    }
    [Fact]
    public async Task NameSearchRetainsOtherSourcesWhenTheProviderStillUsesTheOldName()
    {
        var handler=new ScriptedHandler((r,_)=>new(HttpStatusCode.OK) {Content=new StringContent(r.RequestUri!.Query.Contains("Camping%20Klagenfurt") ? Row : "[]")});
        using var osmHttp=new HttpClient(handler);using var parkHttp=new HttpClient(new FixtureHandler("""[{"id":123,"name":"Campingplatz Klagenfurt am Wörthersee","code":"C","latitude":46.61798,"longitude":14.25736}]"""));
        using var cache=new MemoryCache(new MemoryCacheOptions());
        var service=new CampsiteSearchService(new MapService(osmHttp,Settings(),cache),new Park4NightService(parkHttp,Settings(),cache));
        var result=await service.Search(46.62,14.25,10,default,Name);var site=Assert.Single(result.Campsites);
        Assert.Equal(Name,site.Name);Assert.Contains(site.OtherSources!,source=>source.Name=="Park4Night");
    }
    [Fact]
    public async Task AliasesSurviveSavingAndOldCampsitesRemainValid()
    {
        using var factory=new PlannerFactory();using var client=factory.CreateClient();
        var site=new CampsiteNames(Settings()).Enrich(new("way/43578192",OldName,46.618,14.257,0,"camp_site",null,null,[]));
        var response=await client.PostAsJsonAsync("/api/trips",new Trip{Name="Known camping",Stops=[new Stop{Name="Klagenfurt",Latitude=46.62,Longitude=14.25,Campsite=site}]});
        Assert.Equal(HttpStatusCode.Created,response.StatusCode);var trip=(await response.Content.ReadFromJsonAsync<Trip>())!;
        var loaded=await client.GetFromJsonAsync<Trip>($"/api/trips/{trip.Id}");Assert.Contains(OldName,loaded!.Stops[0].Campsite!.Aliases!);
        Assert.Null(TripValidation.Validate(trip with {Stops=[trip.Stops[0] with {Campsite=site with {Aliases=null}}]}));
    }
    [Theory]
    [InlineData("")]
    [InlineData("x")]
    public async Task InvalidNamedSearchesAreRejectedBeforeProvidersRun(string query)
    {
        using var factory=new PlannerFactory();using var client=factory.CreateClient();
        Assert.Equal(HttpStatusCode.BadRequest,(await client.GetAsync("/api/campsites/search?latitude=52&longitude=5&radiusKm=10&q="+query)).StatusCode);
    }
}
