using System.Security.Cryptography;
using System.Text;
using Microsoft.Extensions.FileProviders;

namespace RoadtripPlanner;

// Serve HTML, scripts and styles from one versioned snapshot. A fresh HTML page
// must never import an older cached planner module after a container update.
public sealed class FrontendAssets
{
    public const string VersionMarker = "__ROAM_ASSET_VERSION__";
    private readonly Dictionary<string,string> files = new(StringComparer.OrdinalIgnoreCase);
    public string Version { get; }

    public FrontendAssets(IFileProvider provider)
    {
        var names = new[] {"index.html","login.html","app.js","planner.mjs","poster.mjs","login.js","app.css"};
        foreach (var name in names)
        {
            using var reader = new StreamReader(provider.GetFileInfo(name).CreateReadStream());
            files.Add(name,reader.ReadToEnd());
        }
        var content = string.Join('\0',names.Select(name => name + '\0' + files[name]));
        Version = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(content)))[..16].ToLowerInvariant();
        foreach (var name in names) files[name] = files[name].Replace(VersionMarker,Version,StringComparison.Ordinal);
    }

    public async Task<bool> TryServe(HttpContext context)
    {
        if (!HttpMethods.IsGet(context.Request.Method) && !HttpMethods.IsHead(context.Request.Method)) return false;
        var name = (context.Request.Path.Value ?? "").Trim('/');
        if (name.Length == 0) name = "index.html";
        if (!files.TryGetValue(name,out var content)) return false;
        var html = name.EndsWith(".html",StringComparison.OrdinalIgnoreCase);
        context.Response.Headers.CacheControl = html ? "no-store" : "no-cache, must-revalidate";
        context.Response.Headers["X-Roam-Frontend-Version"] = Version;
        context.Response.ContentType = html ? "text/html; charset=utf-8" : name.EndsWith(".css",StringComparison.OrdinalIgnoreCase)
            ? "text/css; charset=utf-8" : "text/javascript; charset=utf-8";
        context.Response.ContentLength = Encoding.UTF8.GetByteCount(content);
        if (!HttpMethods.IsHead(context.Request.Method)) await context.Response.WriteAsync(content,context.RequestAborted);
        return true;
    }
}
