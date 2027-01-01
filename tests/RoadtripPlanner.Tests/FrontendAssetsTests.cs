using System.Net;
using System.Text.RegularExpressions;
using Microsoft.Extensions.FileProviders;
using RoadtripPlanner;
using Xunit;

namespace RoadtripPlanner.Tests;

public sealed class FrontendAssetsTests
{
    [Fact]
    public async Task HtmlAndItsImportedModulesUseTheSameContentVersion()
    {
        using var factory=new PlannerFactory();using var client=factory.CreateClient();
        var response=await client.GetAsync("/");var html=await response.Content.ReadAsStringAsync();
        var version=Assert.Single(response.Headers.GetValues("X-Roam-Frontend-Version"));
        Assert.Matches("^[0-9a-f]{16}$",version);
        Assert.Contains($"/app.js?v={version}",html);Assert.Contains($"/app.css?v={version}",html);
        Assert.DoesNotContain(FrontendAssets.VersionMarker,html);Assert.True(response.Headers.CacheControl!.NoStore);
        var script=await client.GetAsync($"/app.js?v={version}");
        var scriptText=await script.Content.ReadAsStringAsync();
        Assert.Contains($"./planner.mjs?v={version}",scriptText);Assert.Contains($"./poster.mjs?v={version}",scriptText);
        var poster=await client.GetAsync($"/poster.mjs?v={version}");
        Assert.Equal(version,Assert.Single(poster.Headers.GetValues("X-Roam-Frontend-Version")));
        Assert.Contains($"./planner.mjs?v={version}",await poster.Content.ReadAsStringAsync());
        Assert.True(script.Headers.CacheControl!.NoCache);Assert.True(script.Headers.CacheControl.MustRevalidate);
        var planner=await client.GetAsync($"/planner.mjs?v={version}");Assert.Equal(HttpStatusCode.OK,planner.StatusCode);
        Assert.Equal(version,Assert.Single(planner.Headers.GetValues("X-Roam-Frontend-Version")));
        var login=await client.GetStringAsync("/login.html");Assert.Contains($"/login.js?v={version}",login);
    }

    [Fact]
    public void AnyFrontendChangeInvalidatesTheVersionWithoutChangingBackendCode()
    {
        var directory=Path.Combine(Path.GetTempPath(),Guid.NewGuid().ToString());Directory.CreateDirectory(directory);
        try
        {
            foreach(var name in new[] {"index.html","login.html","app.js","planner.mjs","poster.mjs","login.js","app.css"})
                File.WriteAllText(Path.Combine(directory,name),name+FrontendAssets.VersionMarker);
            using var provider=new PhysicalFileProvider(directory);
            var first=new FrontendAssets(provider);var unchanged=new FrontendAssets(provider);Assert.Equal(first.Version,unchanged.Version);
            File.AppendAllText(Path.Combine(directory,"app.css")," /* new map style */");
            var changedStyle=new FrontendAssets(provider);Assert.NotEqual(first.Version,changedStyle.Version);
            File.AppendAllText(Path.Combine(directory,"planner.mjs")," /* new route filter */");
            var changedPlanner=new FrontendAssets(provider);Assert.NotEqual(changedStyle.Version,changedPlanner.Version);
            File.AppendAllText(Path.Combine(directory,"poster.mjs")," /* new print layout */");
            Assert.NotEqual(changedPlanner.Version,new FrontendAssets(provider).Version);
        }
        finally {Directory.Delete(directory,true);}
    }

    [Fact]
    public async Task HeadRequestsAndOldCacheValidatorsDoNotReturnAnObsoleteDocument()
    {
        using var factory=new PlannerFactory();using var client=factory.CreateClient();
        using var head=await client.SendAsync(new HttpRequestMessage(HttpMethod.Head,"/app.js"));
        Assert.Equal(HttpStatusCode.OK,head.StatusCode);Assert.True(head.Content.Headers.ContentLength>0);Assert.Empty(await head.Content.ReadAsStringAsync());
        using var request=new HttpRequestMessage(HttpMethod.Get,"/index.html");request.Headers.TryAddWithoutValidation("If-None-Match","\"old-page\"");
        using var response=await client.SendAsync(request);Assert.Equal(HttpStatusCode.OK,response.StatusCode);
        Assert.DoesNotContain(FrontendAssets.VersionMarker,await response.Content.ReadAsStringAsync());
        using var anonymous=factory.AnonymousClient();Assert.Equal(HttpStatusCode.Redirect,(await anonymous.GetAsync("/index.html")).StatusCode);
    }
}
