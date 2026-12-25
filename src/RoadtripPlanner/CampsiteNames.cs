using System.Globalization;
using System.Text;

namespace RoadtripPlanner;

// Verified rebrands supplement provider names; coordinates and IDs remain provider data.
public sealed class CampsiteNames(IConfiguration config)
{
    private readonly KnownCampsiteName[] entries = config.GetSection("CampsiteNames").Get<KnownCampsiteName[]>() ?? [];
    public string? AlternateQuery(string query) => entries.FirstOrDefault(e =>
        new[] {e.Name}.Concat(e.Aliases).Any(name => Key(name) == Key(query)))?.SearchQuery;
    public Campsite Enrich(Campsite campsite)
    {
        var entry=entries.FirstOrDefault(e=>e.OsmId==campsite.Id);
        if(entry is null) return campsite;
        return campsite with {Name=entry.Name,Website=MapService.SafeWebsite(entry.Website) ?? campsite.Website,
            Aliases=new[] {campsite.Name}.Concat(campsite.Aliases ?? []).Concat(entry.Aliases)
                .Where(n=>n!=entry.Name).Distinct(StringComparer.OrdinalIgnoreCase).Take(8).ToArray()};
    }
    public Place Place(System.Text.Json.JsonElement row,string query)
    {
        var id=MapService.OsmId(row);
        var name=MapService.Text(row,"name") ?? MapService.Text(row,"display_name")?.Split(',')[0] ?? query;
        var entry=entries.FirstOrDefault(e=>e.OsmId==id);
        return new Place(entry?.Name ?? name,(entry is null ? "" : $"Also listed as {name}. ")+(MapService.Text(row,"display_name") ?? query),
            double.Parse(row.GetProperty("lat").GetString()!,CultureInfo.InvariantCulture),double.Parse(row.GetProperty("lon").GetString()!,CultureInfo.InvariantCulture),
            MapService.SafeWebsite(entry?.Website ?? (row.TryGetProperty("extratags",out var tags) && tags.ValueKind==System.Text.Json.JsonValueKind.Object ? MapService.Text(tags,"website") ?? MapService.Text(tags,"contact:website") : null)));
    }
    public static bool Matches(Campsite camp,string query) => Key(camp.Name).Contains(Key(query)) || (camp.Aliases ?? []).Any(n=>Key(n).Contains(Key(query)));
    public static string Key(string value) => string.Concat(value.Normalize(NormalizationForm.FormD)
        .Where(c=>CharUnicodeInfo.GetUnicodeCategory(c)!=UnicodeCategory.NonSpacingMark)).ToLowerInvariant().Replace("ß","ss").Trim();
}
public sealed record KnownCampsiteName(string OsmId,string Name,string SearchQuery,string Website,string[] Aliases,string SourceUrl,string CheckedOn);
