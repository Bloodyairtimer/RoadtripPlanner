using System.Text.Json;
using System.Threading.RateLimiting;
using Microsoft.AspNetCore.RateLimiting;
using RoadtripPlanner;
using Microsoft.AspNetCore.Antiforgery;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.HttpOverrides;
using System.Net;

var builder = WebApplication.CreateBuilder(args);
builder.WebHost.ConfigureKestrel(o => o.Limits.MaxRequestBodySize = 1_048_576);
builder.Services.AddSingleton<TripStore>();
builder.Services.AddSingleton<RoamAccount>();
builder.Services.AddSingleton<RoamSessionStore>();
builder.Services.AddDataProtection().UseEphemeralDataProtectionProvider();
builder.Services.AddAuthentication(CookieAuthenticationDefaults.AuthenticationScheme).AddCookie(options =>
{
    options.Cookie.Name = "Roam.Session";
    options.Cookie.HttpOnly = true;
    options.Cookie.SameSite = SameSiteMode.Strict;
    options.Cookie.SecurePolicy = builder.Configuration.GetValue("Auth:SecureCookies",false) ? CookieSecurePolicy.Always : CookieSecurePolicy.SameAsRequest;
    options.ExpireTimeSpan = TimeSpan.FromHours(8);
    options.SlidingExpiration = false;
    options.LoginPath = "/login.html";
    options.Events.OnValidatePrincipal = context =>
    {
        if (!context.HttpContext.RequestServices.GetRequiredService<RoamSessionStore>().IsValid(context.Principal)) context.RejectPrincipal();
        return Task.CompletedTask;
    };
    options.Events.OnRedirectToLogin = context => { context.Response.StatusCode = 401; return Task.CompletedTask; };
    options.Events.OnRedirectToAccessDenied = context => { context.Response.StatusCode = 403; return Task.CompletedTask; };
});
builder.Services.AddOptions<CookieAuthenticationOptions>(CookieAuthenticationDefaults.AuthenticationScheme)
    .Configure<TimeProvider>((options,clock) => options.TimeProvider = clock);
builder.Services.AddAuthorization();
builder.Services.Configure<ForwardedHeadersOptions>(options =>
{
    options.ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto;
    if (builder.Configuration["Auth:TrustedProxy"] is { Length: > 0 } address)
        options.KnownProxies.Add(IPAddress.Parse(address));
});
builder.Services.AddAntiforgery(options =>
{
    options.HeaderName = "X-CSRF-TOKEN";
    options.Cookie.Name = "Roam.Csrf";
    options.Cookie.HttpOnly = true;
    options.Cookie.SameSite = SameSiteMode.Strict;
    options.Cookie.SecurePolicy = builder.Configuration.GetValue("Auth:SecureCookies",false) ? CookieSecurePolicy.Always : CookieSecurePolicy.SameAsRequest;
});
builder.Services.AddSingleton(TimeProvider.System);
builder.Services.AddSingleton<RoutingUsage>();
builder.Services.AddHttpClient("tomtom", client =>
{
    client.Timeout = TimeSpan.FromSeconds(35);
    client.DefaultRequestHeaders.Accept.ParseAdd("application/json");
}).ConfigurePrimaryHttpMessageHandler(() => new HttpClientHandler { AllowAutoRedirect = false }).RemoveAllLoggers();
builder.Services.AddSingleton(sp => new TomTomRoutingService(sp.GetRequiredService<IHttpClientFactory>().CreateClient("tomtom"),
    sp.GetRequiredService<IConfiguration>(), sp.GetRequiredService<Microsoft.Extensions.Caching.Memory.IMemoryCache>(), sp.GetRequiredService<RoutingUsage>()));
builder.Services.AddMemoryCache();
builder.Services.AddHttpClient("maps", client =>
{
    client.Timeout = TimeSpan.FromSeconds(35);
    client.DefaultRequestHeaders.Accept.ParseAdd("application/json");
    client.DefaultRequestHeaders.UserAgent.ParseAdd(builder.Configuration["Maps:UserAgent"]!);
});
builder.Services.AddSingleton(sp => new MapService(sp.GetRequiredService<IHttpClientFactory>().CreateClient("maps"),
    sp.GetRequiredService<IConfiguration>(), sp.GetRequiredService<Microsoft.Extensions.Caching.Memory.IMemoryCache>()));
builder.Services.AddHttpClient("park4night", client =>
{
    client.Timeout = TimeSpan.FromSeconds(20);
    client.DefaultRequestHeaders.Accept.ParseAdd("application/json");
    client.DefaultRequestHeaders.UserAgent.ParseAdd(builder.Configuration["Maps:UserAgent"]!);
});
builder.Services.AddSingleton(sp => new Park4NightService(sp.GetRequiredService<IHttpClientFactory>().CreateClient("park4night"),
    sp.GetRequiredService<IConfiguration>(), sp.GetRequiredService<Microsoft.Extensions.Caching.Memory.IMemoryCache>()));
builder.Services.AddSingleton<CampsiteSearchService>();
builder.Services.AddRateLimiter(options =>
{
    options.RejectionStatusCode = 429;
    options.AddFixedWindowLimiter("login", o => { o.PermitLimit = 10; o.Window = TimeSpan.FromMinutes(1); o.QueueLimit = 0; });
    options.AddFixedWindowLimiter("routing", o => { o.PermitLimit = 60; o.Window = TimeSpan.FromMinutes(1); o.QueueLimit = 0; });
    options.AddFixedWindowLimiter("discovery", o => { o.PermitLimit = 20; o.Window = TimeSpan.FromMinutes(1); o.QueueLimit = 0; });
});
var app = builder.Build();
_ = app.Services.GetRequiredService<RoamAccount>(); // Fail closed on missing/weak configuration.
app.UseForwardedHeaders();
app.Use(async (context, next) =>
{
    context.Response.Headers.XContentTypeOptions = "nosniff";
    context.Response.Headers["Referrer-Policy"] = "strict-origin-when-cross-origin";
    context.Response.Headers["X-Frame-Options"] = "DENY";
    if (context.Request.Method is "POST" or "PUT" or "DELETE")
    {
        var origin = context.Request.Headers.Origin.ToString();
        if (origin.Length > 0 && origin != $"{context.Request.Scheme}://{context.Request.Host}")
        {
            context.Response.StatusCode = 403;
            return;
        }
    }
    try { await next(context); }
    catch (RoutingException e)
    {
        await Results.Problem(e.Message, statusCode: e.StatusCode).ExecuteAsync(context);
    }
    catch (CampsiteSearchException e)
    {
        app.Logger.LogWarning(e, "Campsite providers failed");
        await Results.Problem("Campsite search could not reach any available provider. Try again shortly or use the map-search links below.", statusCode: 503).ExecuteAsync(context);
    }
    catch (TripConflictException)
    {
        await Results.Problem("This trip changed in another tab. Reload it before saving again.", statusCode: 409).ExecuteAsync(context);
    }
    catch (Exception e) when ((e is HttpRequestException or TaskCanceledException) && !context.RequestAborted.IsCancellationRequested)
    {
        app.Logger.LogWarning(e, "Map provider request failed");
        await Results.Problem("The map service is unavailable or busy. Your saved trips are safe. Try again shortly.", statusCode: 503).ExecuteAsync(context);
    }
    catch (Exception e) when (e is IOException or JsonException)
    {
        app.Logger.LogError(e, "Unable to read or write trip data");
        await Results.Problem("Unable to read or save data. Check the data directory and application logs.", statusCode: 500).ExecuteAsync(context);
    }
});
var frontendAssets = new FrontendAssets(app.Environment.WebRootFileProvider);
app.UseAuthentication();
app.Use(async (context,next) =>
{
    var path = context.Request.Path;
    var document = path.Value?.EndsWith(".html",StringComparison.OrdinalIgnoreCase) == true || path.Value?.EndsWith('/') == true;
    if (path.StartsWithSegments("/api") || document) context.Response.Headers.CacheControl = "no-store";
    // Guard document aliases too, before DefaultFiles/StaticFiles resolve the path.
    if (document && !path.Equals("/login.html",StringComparison.OrdinalIgnoreCase) && context.User.Identity?.IsAuthenticated != true)
    {
        context.Response.Redirect("/login.html"); return;
    }
    if (await frontendAssets.TryServe(context)) return;
    await next(context);
});
app.UseDefaultFiles();
app.UseStaticFiles();
app.UseAuthorization();
app.UseRateLimiter();
app.Use(async (context,next) =>
{
    if (context.Request.Path.StartsWithSegments("/api") && context.Request.Method is "POST" or "PUT" or "DELETE")
    {
        try { await context.RequestServices.GetRequiredService<IAntiforgery>().ValidateRequestAsync(context); }
        catch (AntiforgeryValidationException)
        {
            await Results.Problem("Your page has expired. Reload it and try again.",statusCode:400).ExecuteAsync(context); return;
        }
    }
    await next(context);
});
app.MapGet("/api/auth/session", (HttpContext context, IAntiforgery antiforgery) => Results.Ok(new
{
    authenticated = context.User.Identity?.IsAuthenticated == true,
    username = context.User.Identity?.Name,
    csrfToken = antiforgery.GetAndStoreTokens(context).RequestToken
}));
app.MapPost("/api/auth/login", async (LoginRequest input, RoamAccount account, RoamSessionStore sessions, HttpContext context) =>
{
    if (!account.Verify(input.Username,input.Password)) return Results.Problem("Invalid username or password.",statusCode:401);
    sessions.Revoke(context.User);
    await context.SignInAsync(CookieAuthenticationDefaults.AuthenticationScheme,account.Principal(sessions.Start()),
        new AuthenticationProperties { IsPersistent = false, AllowRefresh = false });
    return Results.Ok(new { authenticated = true });
}).RequireRateLimiting("login");
app.MapPost("/api/auth/logout", async (HttpContext context, RoamSessionStore sessions) =>
{
    sessions.Revoke(context.User);
    await context.SignOutAsync(); return Results.NoContent();
}).RequireAuthorization();
var api = app.MapGroup("/api").RequireAuthorization();
app.MapGet("/health", () => Results.Ok(new { status = "healthy" }));
api.MapGet("/trips", async (TripStore store, CancellationToken ct) => Results.Ok(await store.List(ct)));
api.MapGet("/trips/{id:guid}", async (Guid id, TripStore store, CancellationToken ct) =>
    await store.Get(id, ct) is { } trip ? Results.Ok(trip) : Results.NotFound());
api.MapPost("/trips", async (Trip input, TripStore store, CancellationToken ct) =>
{
    if (TripValidation.Validate(input) is { } error) return Results.Problem(error, statusCode: 400);
    var trip = await store.Create(input, ct);
    return Results.Created($"/api/trips/{trip.Id}", trip);
});
api.MapPut("/trips/{id:guid}", async (Guid id, Trip input, TripStore store, CancellationToken ct) =>
{
    if (TripValidation.Validate(input) is { } error) return Results.Problem(error, statusCode: 400);
    return await store.Update(id, input, ct) is { } trip ? Results.Ok(trip) : Results.NotFound();
});
api.MapDelete("/trips/{id:guid}", async (Guid id, int version, TripStore store, CancellationToken ct) =>
    await store.Delete(id, version, ct) ? Results.NoContent() : Results.NotFound());
api.MapGet("/places", async (string q, MapService maps, CancellationToken ct) =>
{
    if (string.IsNullOrWhiteSpace(q) || q.Trim().Length is < 2 or > 200) return Results.Problem("Enter a place with 2–200 characters.", statusCode: 400);
    return Results.Ok(await maps.Search(q.Trim(), ct));
}).RequireRateLimiting("discovery");
api.MapGet("/campsites", async (double latitude, double longitude, int radiusKm, CampsiteSearchService search, CancellationToken ct) =>
{
    if (!TripValidation.ValidCoordinates(latitude, longitude) || radiusKm is < 1 or > 50) return Results.Problem("Use valid coordinates and a radius between 1 and 50 km.", statusCode: 400);
    return Results.Ok((await search.Search(latitude, longitude, radiusKm, ct)).Campsites);
}).RequireRateLimiting("discovery");
api.MapGet("/campsites/search", async (double latitude, double longitude, int radiusKm, CampsiteSearchService search, CancellationToken ct, string? q = null) =>
{
    if (!TripValidation.ValidCoordinates(latitude, longitude) || radiusKm is < 1 or > 50) return Results.Problem("Use valid coordinates and a radius between 1 and 50 km.", statusCode: 400);
    if (q is not null && (q.Trim().Length is < 2 or > 200)) return Results.Problem("Enter a camping name of 2–200 characters.",statusCode:400);
    return Results.Ok(await search.Search(latitude,longitude,radiusKm,ct,q?.Trim()));
}).RequireRateLimiting("discovery");
api.MapGet("/routing/status", async (TomTomRoutingService tomtom, RoutingUsage usage, CancellationToken ct) =>
    Results.Ok(new { tomTomConfigured = tomtom.Configured, usage = await usage.Status(ct) }));
api.MapPost("/route", async (RouteRequest input, MapService maps, TomTomRoutingService tomtom, CancellationToken ct) =>
{
    if (input.Points is null || input.Points.Count is < 2 or > 102 || input.Points.Any(p => p is null || !TripValidation.ValidCoordinates(p.Latitude, p.Longitude)))
        return Results.Problem("Provide 2–102 valid route points.", statusCode: 400);
    if (TripValidation.ValidateCamper(input.Camper) is { } error) return Results.Problem(error, statusCode: 400);
    if (FerryRouting.Validate(input) is { } ferryError) return Results.Problem(ferryError, statusCode:400);
    async Task<RoadRoute?> Drive(List<RoutePoint> points, CancellationToken token) => input.Camper is { } camper
        ? await tomtom.Route(points,camper,token) : await maps.Route(points,token);
    async Task<RoadRoute?> Choose(List<RoutePoint> points, RoutePreferences preferences, CancellationToken token) => input.Camper is { } profile
        ? await tomtom.Route(points,profile,token,preferences) : await maps.Route(points,token,preferences);
    return await FerryRouting.Route(input,Drive,ct,Choose) is { } route ? Results.Ok(route) : Results.Problem("No driving route found for these stops.", statusCode: 422);
}).RequireRateLimiting("routing");
api.MapPost("/route-options", async (RouteOptionsRequest input, MapService maps, TomTomRoutingService tomtom, CancellationToken ct) =>
{
    if (input.Points is null || input.Points.Count != 2 || input.Points.Any(p => p is null || !TripValidation.ValidCoordinates(p.Latitude,p.Longitude)))
        return Results.Problem("Choose exactly two valid route endpoints.",statusCode:400);
    if (TripValidation.ValidateCamper(input.Camper) is { } error) return Results.Problem(error,statusCode:400);
    if (TripValidation.ValidatePreferences(input.Preferences) is { } prefError) return Results.Problem(prefError,statusCode:400);
    if (input.Camper is { } camper) return Results.Ok(await tomtom.Options(input.Points,camper,ct,input.Preferences));
    MapService.CheckPreferences(input.Preferences ?? new());
    return Results.Ok(await maps.Options(input.Points,ct));
}).RequireRateLimiting("routing");
api.MapGet("/travel-info", () => Results.Ok(TravelInformation.Catalog));
app.Run();

public partial class Program { }
