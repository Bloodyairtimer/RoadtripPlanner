namespace RoadtripPlanner;

public sealed record Trip
{
    public Guid Id { get; init; } = Guid.NewGuid();
    public int Version { get; init; }
    public string Name { get; init; } = "";
    public DateOnly? StartDate { get; init; }
    public DateOnly? EndDate { get; init; }
    public CamperProfile? Camper { get; init; }
    public Place? StartLocation { get; init; }
    public Place? EndLocation { get; init; }
    public string Notes { get; init; } = "";
    public List<Stop> Stops { get; init; } = [];
    public List<FerryCrossing> Ferries { get; init; } = [];
    public List<LegRouteChoice> LegRoutes { get; init; } = [];
    public DateTimeOffset UpdatedAt { get; init; }
}

public sealed record Stop
{
    public Guid Id { get; init; } = Guid.NewGuid();
    public string Name { get; init; } = "";
    public double? Latitude { get; init; } = 0;
    public double? Longitude { get; init; } = 0;
    public int Nights { get; init; } = 1;
    public bool IsTentative { get; init; }
    public string? Website { get; init; }
    public string Notes { get; init; } = "";
    public Campsite? Campsite { get; init; }
}

public sealed record Place(string Name, string Description, double Latitude, double Longitude, string? Website = null);
public sealed record Campsite(string Id, string Name, double Latitude, double Longitude,
    double DistanceKm, string Type, string? Website, string? Phone, string[] Facilities, string? Access = null,
    string Source = "OpenStreetMap", string? SourceUrl = null, double? Rating = null,
    int? ReviewCount = null, string? Category = null, CampsiteSourceLink[]? OtherSources = null, string[]? Aliases = null);
public sealed record CampsiteSourceLink(string Name,string Url);
public sealed record CampsiteSearchResult(Campsite[] Campsites,string[] Warnings);
public sealed record CamperProfile
{
    public double LengthM { get; init; } = 7.48;
    public double WidthM { get; init; } = 2.30;
    public double HeightM { get; init; } = 2.98;
    public int WeightKg { get; init; } = 3500;
    public int MaxSpeedKmh { get; init; } = 120;
}
// Endpoint keys are stable stop IDs (or "start" / "end"), never positional indexes.
public sealed record FerryCrossing(string FromKey, string ToKey, DateTimeOffset? Departure = null,
    DateTimeOffset? Arrival = null, int CheckInMinutes = 60, string BookingReference = "");
public sealed record FerryRouteLeg(int Index, DateTimeOffset? Departure = null, DateTimeOffset? Arrival = null, int CheckInMinutes = 60);
public sealed record RoutePreferences(string Optimization = "fastest", bool AvoidTolls = false, bool AvoidMotorways = false, bool AvoidFerries = false, int Alternative = 0);
public sealed record LegRouteChoice(string FromKey, string ToKey, RoutePreferences Preferences);
public sealed record RouteLegChoice(int Index, RoutePreferences Preferences);
public sealed record RouteOptionsRequest(List<RoutePoint> Points, CamperProfile? Camper = null, RoutePreferences? Preferences = null);
public sealed record RoadSection(string Type, string? CountryCode = null);
public sealed record RouteRequest(List<RoutePoint> Points, CamperProfile? Camper = null, List<FerryRouteLeg>? Ferries = null, List<RouteLegChoice>? Choices = null);
public sealed record RoutePoint(double Latitude, double Longitude);
public sealed record RoadRoute(double DistanceKm, double DurationHours, double[][] Coordinates, RoadLeg[] Legs, string Provider = "OSRM", double FerryHours = 0, double CheckInHours = 0, int UnscheduledFerries = 0, RoadSection[]? Sections = null);
public sealed record RoadLeg(double DistanceKm, double DurationHours, double[][] Coordinates, RoutePoint Midpoint, string Mode = "driving");

public static class TripValidation
{
    public static string? Validate(Trip trip)
    {
        if (string.IsNullOrWhiteSpace(trip.Name) || trip.Name.Length > 120)
            return "Give your trip a name of 1–120 characters.";
        if (trip.StartDate.HasValue && trip.EndDate.HasValue && trip.EndDate < trip.StartDate)
            return "End date must be on or after the start date.";
        if (ValidateCamper(trip.Camper) is { } camperError) return camperError;
        foreach (var endpoint in new[] { trip.StartLocation, trip.EndLocation })
            if (endpoint is not null && (string.IsNullOrWhiteSpace(endpoint.Name) || endpoint.Name.Length > 200
                || (endpoint.Description?.Length ?? 0) > 1000 || InvalidWebsite(endpoint.Website) || !ValidCoordinates(endpoint.Latitude, endpoint.Longitude)))
                return "Start and end locations need a name and valid coordinates.";
        if (trip.Notes is null || trip.Notes.Length > 10000) return "Trip notes can contain up to 10,000 characters.";
        if (trip.Stops is null || trip.Stops.Count > 100) return "A trip can have up to 100 stops.";
        if (trip.Stops.Any(s => s is null)) return "Stops cannot be empty.";
        if (trip.Stops.Select(s => s.Id).Distinct().Count() != trip.Stops.Count || trip.Stops.Any(s => s.Id == Guid.Empty))
            return "Each stop needs a unique ID.";
        if (trip.Ferries is null || trip.Ferries.Count > 101 || trip.Ferries.Any(f => f is null))
            return "A trip can have up to 101 ferry crossings.";
        var keys = new List<string>();
        if (trip.StartLocation is not null) keys.Add("start");
        keys.AddRange(trip.Stops.Where(s => s.Latitude is not null && s.Longitude is not null).Select(s => s.Id.ToString()));
        if (trip.EndLocation is not null) keys.Add("end");
        // Preserve dormant connections while a port is tentative, and allow active
        // connections spanning tentative suggestions. Dormant details are not routed.
        var activeKeys = keys.Where(k => !trip.Stops.Any(s => s.IsTentative && s.Id.ToString() == k)).ToList();
        var pairs = keys.Zip(keys.Skip(1)).Concat(activeKeys.Zip(activeKeys.Skip(1)))
            .Select(p => (p.First, p.Second)).ToHashSet();
        if (trip.Ferries.Any(f => !pairs.Contains((f.FromKey, f.ToKey)))
            || trip.Ferries.Select(f => (f.FromKey,f.ToKey)).Distinct().Count() != trip.Ferries.Count)
            return "Each ferry must connect two consecutive places, once per direction.";
        if (trip.LegRoutes is null || trip.LegRoutes.Count > 101 || trip.LegRoutes.Any(c => c is null || c.Preferences is null)
            || trip.LegRoutes.Any(c => !pairs.Contains((c.FromKey,c.ToKey)) || trip.Ferries.Any(f => f.FromKey == c.FromKey && f.ToKey == c.ToKey))
            || trip.LegRoutes.Select(c => (c.FromKey,c.ToKey)).Distinct().Count() != trip.LegRoutes.Count)
            return "Route choices must connect consecutive driving stops, once per direction.";
        foreach (var choice in trip.LegRoutes)
            if (ValidatePreferences(choice.Preferences) is { } choiceError) return choiceError;
        foreach (var ferry in trip.Ferries)
        {
            if (ValidateFerry(ferry.Departure,ferry.Arrival,ferry.CheckInMinutes) is { } ferryError) return ferryError;
            if (ferry.BookingReference is null || ferry.BookingReference.Length > 200)
                return "A ferry booking reference can contain up to 200 characters.";
        }
        foreach (var stop in trip.Stops)
        {
            if (string.IsNullOrWhiteSpace(stop.Name) || stop.Name.Length > 200) return "Each stop needs a name of 1–200 characters.";
            if (InvalidWebsite(stop.Website)) return "Use an optional http(s) website of up to 2,000 characters.";
            if (stop.Latitude is null && stop.Longitude is null)
            {
                if (!stop.IsTentative) return "Choose a location before including a stop in the route.";
            }
            else if (stop.Latitude is not { } latitude || stop.Longitude is not { } longitude || !ValidCoordinates(latitude, longitude))
                return "A stop has invalid coordinates.";
            if (stop.Nights is < 0 or > 365) return "Nights must be between 0 and 365.";
            if (stop.Notes is null || stop.Notes.Length > 5000) return "Stop notes can contain up to 5,000 characters.";
            if (stop.Campsite is { } camp && (!ValidCoordinates(camp.Latitude, camp.Longitude)
                || string.IsNullOrWhiteSpace(camp.Name) || camp.Name.Length > 500
                || camp.Id is null || camp.Id.Length > 200 || !double.IsFinite(camp.DistanceKm) || camp.DistanceKm < 0
                || camp.Type is not ("camp_site" or "caravan_site" or "overnight_parking" or "nature_spot") || camp.Facilities is null || camp.Facilities.Length > 30
                || camp.Facilities.Any(f => f is null || f.Length > 100)
                || (camp.Website?.Length ?? 0) > 2000 || (camp.Phone?.Length ?? 0) > 100 || (camp.Access?.Length ?? 0) > 100
                || camp.Source is not ("OpenStreetMap" or "Park4Night")
                || (camp.SourceUrl is not null && (camp.SourceUrl.Length > 2000 || MapService.SafeWebsite(camp.SourceUrl) is null))
                || (camp.Rating.HasValue && (!double.IsFinite(camp.Rating.Value) || camp.Rating.Value is < 0 or > 5))
                || camp.ReviewCount < 0 || (camp.Category?.Length ?? 0) > 120
                || (camp.Aliases is not null && (camp.Aliases.Length > 8 || camp.Aliases.Any(n=>string.IsNullOrWhiteSpace(n) || n.Length>500)))
                || (camp.OtherSources is not null && (camp.OtherSources.Length > 4
                    || camp.OtherSources.Any(link => link is null || link.Name is not ("OpenStreetMap" or "Park4Night")
                        || link.Url is null || link.Url.Length > 2000 || MapService.SafeWebsite(link.Url) is null)))))
                return "The selected campsite is invalid.";
        }
        return null;
    }

    private static bool InvalidWebsite(string? website) => website is not null && (website.Length>2000 || MapService.SafeWebsite(website) is null);

    public static string? ValidatePreferences(RoutePreferences? preferences) => preferences is not null &&
        (preferences.Optimization is not ("fastest" or "shortest") || preferences.Alternative is < 0 or > 2)
        ? "Choose fastest or shortest and a route alternative from 0 to 2." : null;

    public static string? ValidateFerry(DateTimeOffset? departure, DateTimeOffset? arrival, int checkInMinutes)
    {
        if (departure.HasValue != arrival.HasValue || arrival <= departure)
            return "Set both ferry departure and arrival, with arrival after departure, or leave both empty.";
        if (checkInMinutes is < 0 or > 1440) return "Ferry check-in must be between 0 and 1,440 minutes.";
        return null;
    }

    public static string? ValidateCamper(CamperProfile? camper) => camper is not null &&
        (!double.IsFinite(camper.LengthM) || camper.LengthM is < 2 or > 15
        || !double.IsFinite(camper.WidthM) || camper.WidthM is < 1 or > 3
        || !double.IsFinite(camper.HeightM) || camper.HeightM is < 1 or > 4.5
        || camper.WeightKg is < 500 or > 3500 || camper.MaxSpeedKmh is < 30 or > 130)
        ? "Use valid camper dimensions, a weight of 500–3,500 kg and a speed limit of 30–130 km/h. Heavy motorhomes above 3,500 kg are not supported by this profile." : null;

    public static bool ValidCoordinates(double latitude, double longitude) =>
        double.IsFinite(latitude) && double.IsFinite(longitude) && latitude is >= -90 and <= 90 && longitude is >= -180 and <= 180;
}
