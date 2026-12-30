using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.Extensions.Configuration;
using RoadtripPlanner;
using Xunit;

namespace RoadtripPlanner.Tests;

public sealed class TentativeStopTests
{
    [Fact]
    public async Task TentativeStatusAndStoredDetailsSurviveRestartCopyAndReactivation()
    {
        var directory=Path.Combine(Path.GetTempPath(),Guid.NewGuid().ToString());
        try
        {
            using var factory=new PlannerFactory(directory);using var client=factory.CreateClient();
            var camp=new Campsite("node/123","Keep this camping",52,5,1,"camp_site",null,null,[]);
            var input=new Trip {Name="Ideas",Stops=[new Stop {Name="Maybe",Latitude=52,Longitude=5,Nights=4,Notes="Worth a visit",Campsite=camp,IsTentative=true}]};
            var response=await client.PostAsJsonAsync("/api/trips",input);Assert.Equal(HttpStatusCode.Created,response.StatusCode);
            var saved=(await response.Content.ReadFromJsonAsync<Trip>())!;
            var settings=new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string,string?>{["Data:Directory"]=directory}).Build();
            var loaded=(await new TripStore(settings).Get(saved.Id))!;Assert.True(loaded.Stops[0].IsTentative);Assert.Equal("Worth a visit",loaded.Stops[0].Notes);Assert.Equal(camp.Id,loaded.Stops[0].Campsite!.Id);Assert.Equal(camp.Name,loaded.Stops[0].Campsite!.Name);Assert.Equal(4,loaded.Stops[0].Nights);
            var exported=await client.GetStringAsync($"/api/trips/{saved.Id}");
            var copyResponse=await client.PostAsync("/api/trips",new StringContent(exported,System.Text.Encoding.UTF8,"application/json"));
            var copy=(await copyResponse.Content.ReadFromJsonAsync<Trip>())!;Assert.True(copy.Stops[0].IsTentative);Assert.NotEqual(saved.Id,copy.Id);
            var active=saved with {Stops=[saved.Stops[0] with {IsTentative=false}]};
            var updated=(await (await client.PutAsJsonAsync($"/api/trips/{saved.Id}",active)).Content.ReadFromJsonAsync<Trip>())!;
            Assert.False(updated.Stops[0].IsTentative);Assert.Equal("Keep this camping",updated.Stops[0].Campsite!.Name);
        }
        finally {if(Directory.Exists(directory)) Directory.Delete(directory,true);}
    }
    [Fact]
    public void DormantConnectionsAndActiveConnectionsAcrossSuggestionsRemainValid()
    {
        var a=new Stop {Name="A"};var b=new Stop {Name="B",IsTentative=true};var c=new Stop {Name="C"};
        var trip=new Trip {Name="Test",Stops=[a,b,c],Ferries=[new(a.Id.ToString(),b.Id.ToString(),BookingReference:"BOOK")],LegRoutes=[new(b.Id.ToString(),c.Id.ToString(),new())]};
        Assert.Null(TripValidation.Validate(trip));
        var spanning=trip with {Ferries=[new(a.Id.ToString(),c.Id.ToString())],LegRoutes=[]};Assert.Null(TripValidation.Validate(spanning));
        Assert.NotNull(TripValidation.Validate(spanning with {Stops=[a,b with {IsTentative=false},c]}));
        Assert.NotNull(TripValidation.Validate(trip with {Stops=[a,c]}));
    }
    [Fact]
    public void OlderTripExportsDefaultToIncludedStops()
    {
        var trip=JsonSerializer.Deserialize<Trip>("""{"name":"Old","stops":[{"name":"Included","latitude":52,"longitude":5}]}""",new JsonSerializerOptions(JsonSerializerDefaults.Web))!;
        Assert.False(trip.Stops[0].IsTentative);Assert.Null(TripValidation.Validate(trip));
    }
}
