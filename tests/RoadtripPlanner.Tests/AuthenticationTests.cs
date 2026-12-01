using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.Extensions.Configuration;
using Microsoft.AspNetCore.Hosting;
using RoadtripPlanner;
using Xunit;

namespace RoadtripPlanner.Tests;

public sealed class AuthenticationTests
{
    [Theory]
    [InlineData("/api/trips")]
    [InlineData("/api/places?q=Nice")]
    [InlineData("/api/campsites?latitude=52&longitude=5&radiusKm=20")]
    [InlineData("/api/campsites/search?latitude=52&longitude=5&radiusKm=20")]
    [InlineData("/api/routing/status")]
    public async Task PrivateApisRequireALogin(string path)
    {
        using var factory = new PlannerFactory(); using var client = factory.AnonymousClient();
        var response = await client.GetAsync(path);
        Assert.Equal(HttpStatusCode.Unauthorized,response.StatusCode);
        Assert.Null(response.Headers.Location);
        Assert.Contains("no-store",response.Headers.CacheControl!.ToString());
    }
    [Theory]
    [InlineData("/")]
    [InlineData("/index.html")]
    [InlineData("http://localhost//index.html")]
    [InlineData("http://localhost//")]
    public async Task PlannerPagesRedirectToLoginAndPublicLoginAssetsWork(string path)
    {
        using var factory = new PlannerFactory(); using var client = factory.AnonymousClient();
        var response = await client.GetAsync(path);
        Assert.Equal(HttpStatusCode.Redirect,response.StatusCode);
        Assert.Equal("/login.html",response.Headers.Location!.ToString());
        foreach (var asset in new[] {"/login.html","/login.js","/app.css","/assets/roam-adventure.png","/health"})
            Assert.Equal(HttpStatusCode.OK,(await client.GetAsync(asset)).StatusCode);
    }
    [Fact]
    public async Task AnonymousWritesAndRouteRequestsAreBlockedBeforeWorkStarts()
    {
        using var factory = new PlannerFactory(); using var client = factory.AnonymousClient();
        Assert.Equal(HttpStatusCode.Unauthorized,(await client.PostAsJsonAsync("/api/trips",new Trip { Name = "Anonymous" })).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized,(await client.PostAsJsonAsync("/api/route",new RouteRequest([new(52,5),new(48,8)],new()))).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized,(await client.PostAsync("/api/auth/logout",null)).StatusCode);
    }
    [Fact]
    public async Task HttpsConfigurationSetsSecureCookies()
    {
        using var factory = new PlannerFactory();
        using var https = factory.WithWebHostBuilder(builder=>builder.UseSetting("Auth:SecureCookies","true"));
        using var client = https.CreateClient(new Microsoft.AspNetCore.Mvc.Testing.WebApplicationFactoryClientOptions { BaseAddress = new Uri("https://localhost"),AllowAutoRedirect = false });
        var response = await PlannerFactory.Authenticate(client);
        Assert.Contains(response.Headers.GetValues("Set-Cookie"),cookie=>cookie.StartsWith("Roam.Session=") && cookie.Contains("secure",StringComparison.OrdinalIgnoreCase));
        Assert.Equal(HttpStatusCode.OK,(await client.GetAsync("/api/trips")).StatusCode);
    }
    [Fact]
    public async Task LoginSetsPrivateCookieAndLogoutRevokesEvenACopiedCookie()
    {
        using var factory = new PlannerFactory(); using var client = factory.AnonymousClient();
        var login = await PlannerFactory.Authenticate(client);
        var cookie = login.Headers.GetValues("Set-Cookie").Single(h=>h.StartsWith("Roam.Session="));
        Assert.Contains("httponly",cookie,StringComparison.OrdinalIgnoreCase);
        Assert.Contains("samesite=strict",cookie,StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain(PlannerFactory.Password,cookie);
        var session = await client.GetFromJsonAsync<JsonElement>("/api/auth/session");
        Assert.True(session.GetProperty("authenticated").GetBoolean());
        Assert.Equal(PlannerFactory.Username,session.GetProperty("username").GetString());
        Assert.False(session.TryGetProperty("password",out _));
        Assert.Equal(HttpStatusCode.OK,(await client.GetAsync("/api/trips")).StatusCode);
        using var replay = factory.AnonymousClient();
        replay.DefaultRequestHeaders.Add("Cookie",cookie.Split(';')[0]);
        Assert.Equal(HttpStatusCode.OK,(await replay.GetAsync("/api/trips")).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent,(await client.PostAsync("/api/auth/logout",null)).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized,(await client.GetAsync("/api/trips")).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized,(await replay.GetAsync("/api/trips")).StatusCode);
    }
    [Fact]
    public async Task ReauthenticationRotatesTheSessionAndRevokesTheOldCookie()
    {
        using var factory = new PlannerFactory(); using var client = factory.AnonymousClient();
        var first = await PlannerFactory.Authenticate(client);
        var oldCookie = first.Headers.GetValues("Set-Cookie").Single(h=>h.StartsWith("Roam.Session=")).Split(';')[0];
        await PlannerFactory.Authenticate(client);
        Assert.Equal(HttpStatusCode.OK,(await client.GetAsync("/api/trips")).StatusCode);
        using var replay = factory.AnonymousClient(); replay.DefaultRequestHeaders.Add("Cookie",oldCookie);
        Assert.Equal(HttpStatusCode.Unauthorized,(await replay.GetAsync("/api/trips")).StatusCode);
    }
    [Fact]
    public async Task MissingAndIncorrectCsrfCannotLoginWriteOrLogout()
    {
        using var factory = new PlannerFactory(); using var client = factory.AnonymousClient();
        var login = new { username = PlannerFactory.Username,password = PlannerFactory.Password };
        Assert.Equal(HttpStatusCode.BadRequest,(await client.PostAsJsonAsync("/api/auth/login",login)).StatusCode);
        await PlannerFactory.Authenticate(client);
        client.DefaultRequestHeaders.Remove("X-CSRF-TOKEN");
        Assert.Equal(HttpStatusCode.BadRequest,(await client.PostAsJsonAsync("/api/trips",new Trip { Name = "Blocked" })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest,(await client.PostAsync("/api/auth/logout",null)).StatusCode);
        client.DefaultRequestHeaders.Add("X-CSRF-TOKEN","invalid");
        Assert.Equal(HttpStatusCode.BadRequest,(await client.PostAsJsonAsync("/api/trips",new Trip { Name = "Blocked" })).StatusCode);
        Assert.Empty((await client.GetFromJsonAsync<Trip[]>("/api/trips"))!);
        await PlannerFactory.RefreshCsrf(client);
        Assert.Equal(HttpStatusCode.Created,(await client.PostAsJsonAsync("/api/trips",new Trip { Name = "Allowed" })).StatusCode);
    }
    [Fact]
    public async Task WrongCredentialsAreGenericAndAttemptsAreLimited()
    {
        using var factory = new PlannerFactory(); using var client = factory.AnonymousClient();
        await PlannerFactory.RefreshCsrf(client);
        string? first = null;
        for (var i = 0; i < 10; i++)
        {
            var response = await client.PostAsJsonAsync("/api/auth/login",new { username = i%2 == 0 ? "wrong" : PlannerFactory.Username,password = "wrong-password" });
            Assert.Equal(HttpStatusCode.Unauthorized,response.StatusCode);
            var body = await response.Content.ReadFromJsonAsync<JsonElement>();
            var message = body.GetProperty("detail").GetString(); first ??= message;
            Assert.Equal(first,message);
        }
        Assert.Equal(HttpStatusCode.TooManyRequests,(await client.PostAsJsonAsync("/api/auth/login",new { username = PlannerFactory.Username,password = PlannerFactory.Password })).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized,(await client.GetAsync("/api/trips")).StatusCode);
    }
    [Fact]
    public async Task CrossOriginRequestsAreRejectedEvenWithValidSessionAndCsrf()
    {
        using var factory = new PlannerFactory(); using var client = factory.CreateClient();
        client.DefaultRequestHeaders.Add("Origin","https://another-site.example");
        Assert.Equal(HttpStatusCode.Forbidden,(await client.PostAsync("/api/auth/logout",null)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden,(await client.PostAsJsonAsync("/api/auth/login",new { username = PlannerFactory.Username,password = PlannerFactory.Password })).StatusCode);
    }
    [Fact]
    public async Task AbsoluteEightHourExpiryRequiresLoginAgain()
    {
        var clock = new TestClock();
        using var factory = new PlannerFactory(clock:clock); using var client = factory.CreateClient();
        Assert.Equal(HttpStatusCode.OK,(await client.GetAsync("/api/trips")).StatusCode);
        clock.Now = clock.Now.AddHours(9);
        Assert.Equal(HttpStatusCode.Unauthorized,(await client.GetAsync("/api/trips")).StatusCode);
    }
    [Theory]
    [InlineData("admin","")]
    [InlineData("admin","short")]
    [InlineData("","long-enough-password")]
    public void MissingOrWeakConfigurationFailsClosed(string username,string password)
    {
        var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string,string?> {
            ["Auth:Username"] = username,["Auth:Password"] = password
        }).Build();
        Assert.Throws<InvalidOperationException>(()=>new RoamAccount(config));
    }
    [Fact]
    public void PasswordVerificationDoesNotTrimOrIgnoreCase()
    {
        var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string,string?> {
            ["Auth:Username"] = "Christiaan",["Auth:Password"] = "my-long-password "
        }).Build();
        var account = new RoamAccount(config);
        Assert.True(account.Verify("Christiaan","my-long-password "));
        Assert.False(account.Verify("Christiaan","my-long-password"));
        Assert.False(account.Verify("christiaan","my-long-password "));
    }
    private sealed class TestClock : TimeProvider
    {
        public DateTimeOffset Now { get; set; } = DateTimeOffset.UtcNow;
        public override DateTimeOffset GetUtcNow() => Now;
    }
}
