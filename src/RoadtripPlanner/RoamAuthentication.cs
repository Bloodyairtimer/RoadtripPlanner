using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.WebUtilities;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Options;

namespace RoadtripPlanner;

public sealed class RoamAccount
{
    public string Username { get; }
    private readonly string passwordHash;
    private readonly byte[] usernameHash;
    private readonly PasswordHasher<string> hasher = new(Options.Create(new PasswordHasherOptions { IterationCount = 210_000 }));

    public RoamAccount(IConfiguration config)
    {
        Username = config["Auth:Username"]?.Trim() ?? "";
        var password = config["Auth:Password"] ?? "";
        if (Username.Length is < 1 or > 80 || Username.Any(char.IsControl) || password.Length is < 12 or > 128)
            throw new InvalidOperationException("Configure Auth:Username (1–80 characters) and Auth:Password (12–128 characters). For Docker, set ROAM_USERNAME and ROAM_PASSWORD in your local .env file. Roam will not start without valid login credentials.");
        passwordHash = hasher.HashPassword(Username,password);
        usernameHash = SHA256.HashData(Encoding.UTF8.GetBytes(Username));
    }
    public bool Verify(string? username, string? password)
    {
        if (username is null || password is null || username.Length > 80 || password.Length > 128) return false;
        // Verify the password even for a wrong username, with one generic error response.
        var passwordOk = hasher.VerifyHashedPassword(Username,passwordHash,password) != PasswordVerificationResult.Failed;
        var nameOk = CryptographicOperations.FixedTimeEquals(usernameHash,SHA256.HashData(Encoding.UTF8.GetBytes(username)));
        return passwordOk && nameOk;
    }
    public ClaimsPrincipal Principal(string sessionId) => new(new ClaimsIdentity([new Claim(ClaimTypes.Name,Username),new Claim("roam-session",sessionId)],CookieAuthenticationDefaults.AuthenticationScheme));
}

// The protected auth cookie carries a random reference to a server-side session.
// Logout removes that reference; sign-in always creates a fresh one.
public sealed class RoamSessionStore(IMemoryCache cache, TimeProvider clock)
{
    public string Start()
    {
        var key = "session:" + WebEncoders.Base64UrlEncode(RandomNumberGenerator.GetBytes(32));
        cache.Set(key,true,clock.GetUtcNow().AddHours(8)); return key;
    }
    public bool IsValid(ClaimsPrincipal? principal) => principal?.FindFirst("roam-session")?.Value is { } key && cache.TryGetValue<bool>(key,out var valid) && valid;
    public void Revoke(ClaimsPrincipal principal)
    {
        if (principal.FindFirst("roam-session")?.Value is { } key) cache.Remove(key);
    }
}
public sealed record LoginRequest(string? Username, string? Password);
