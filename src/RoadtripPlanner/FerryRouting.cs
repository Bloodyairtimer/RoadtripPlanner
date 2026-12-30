namespace RoadtripPlanner;

// Only contiguous driving sections reach a road provider. Ferry links are indicative geometry.
public static class FerryRouting
{
    public static string? Validate(RouteRequest input)
    {
        if (input.Choices is { } choices && (choices.Count > input.Points.Count-1
            || choices.Any(c => c is null || c.Preferences is null || c.Index < 0 || c.Index >= input.Points.Count-1
                || TripValidation.ValidatePreferences(c.Preferences) is not null || (input.Ferries?.Any(f => f is not null && f.Index == c.Index) ?? false))
            || choices.Select(c => c.Index).Distinct().Count() != choices.Count)) return "Choose valid preferences for unique driving legs.";
        if (input.Ferries is not { } ferries) return null;
        if (ferries.Count > input.Points.Count-1 || ferries.Any(f => f is null || f.Index < 0 || f.Index >= input.Points.Count-1)
            || ferries.Select(f => f.Index).Distinct().Count() != ferries.Count)
            return "Choose unique, existing route legs for ferries.";
        return ferries.Select(f => TripValidation.ValidateFerry(f.Departure,f.Arrival,f.CheckInMinutes)).FirstOrDefault(e => e is not null);
    }

    public static async Task<RoadRoute?> Route(RouteRequest input,
        Func<List<RoutePoint>,CancellationToken,Task<RoadRoute?>> drive, CancellationToken ct = default,
        Func<List<RoutePoint>,RoutePreferences,CancellationToken,Task<RoadRoute?>>? choose = null)
    {
        if (input.Ferries is not { Count: > 0 } && input.Choices is not { Count: > 0 }) return await drive(input.Points,ct);
        var ferries = (input.Ferries ?? []).ToDictionary(f => f.Index);
        var choices = (input.Choices ?? []).ToDictionary(c => c.Index);
        List<RoadSection> sections = []; bool completeSections = true;
        List<RoadLeg> legs = [];
        double distance = 0, drivingHours = 0, ferryHours = 0, checkInHours = 0;
        int unscheduled = 0;
        for (var index = 0; index < input.Points.Count-1;)
        {
            ct.ThrowIfCancellationRequested();
            if (ferries.TryGetValue(index,out var ferry))
            {
                var a = input.Points[index]; var b = input.Points[index+1];
                var hours = ferry.Departure.HasValue && ferry.Arrival.HasValue ? (ferry.Arrival.Value-ferry.Departure.Value).TotalHours : 0;
                if (!ferry.Departure.HasValue) unscheduled++;
                ferryHours += hours; checkInHours += ferry.CheckInMinutes / 60d;
                legs.Add(new RoadLeg(0,hours,[[a.Latitude,a.Longitude],[b.Latitude,b.Longitude]],a,"ferry"));
                index++;
            }
            else
            {
                RoadRoute? route;
                if (choices.TryGetValue(index,out var choice))
                {
                    if (choose is null) throw new InvalidOperationException("Route choices require a route provider.");
                    route = await choose(input.Points.GetRange(index,2),choice.Preferences,ct); index++;
                }
                else
                {
                    var start = index;
                    while (index < input.Points.Count-1 && !ferries.ContainsKey(index) && !choices.ContainsKey(index)) index++;
                    route = await drive(input.Points.GetRange(start,index-start+1),ct);
                }
                if (route is null) return null;
                if (route.Sections is null) completeSections = false; else sections.AddRange(route.Sections);
                legs.AddRange(route.Legs); distance += route.DistanceKm; drivingHours += route.DurationHours;
            }
        }
        return new RoadRoute(distance,drivingHours,legs.SelectMany(l => l.Coordinates).ToArray(),legs.ToArray(),
            input.Camper is null ? "OSRM" : "TomTom",ferryHours,checkInHours,unscheduled,completeSections ? sections.Distinct().ToArray() : null);
    }
}
