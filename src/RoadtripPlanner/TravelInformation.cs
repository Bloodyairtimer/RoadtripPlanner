namespace RoadtripPlanner;

// A dated, deliberately conditional guide; provider sections supply route-specific evidence.
// Never infer a vignette exemption from a missing provider flag or charge an estimated price.
public static class TravelInformation
{
    public static readonly object Catalog = new
    {
        checkedOn = "2026-12-12",
        scope = "Private motorhomes up to 3,500 kg. Verify the applicable mass on your vehicle papers. No trailer classification, live prices or purchase/validity checks are included. Country guides are not a complete list of restrictions.",
        countries = new[]
        {
            new CountryGuide("AUT","Austria","Vignette / section toll",
                "A vignette generally applies on motorways and expressways up to 3.5 t technically permissible maximum laden mass. Some sections have a separate section toll instead, including the Brenner A13. Connecting motorway sections can still need a vignette. Check the actual roads used.",
                "For private online purchases, the 2-month and annual digital vignette can have an 18-day waiting period; 1-day and 10-day products are excluded. Check dates for both outward and return travel.",
                [new("ASFINAG vignette rules","https://help.asfinag.at/en/vignette-and-section-tolls/vignette/"),new("Section tolls / Brenner","https://help.asfinag.at/en/vignette-and-section-tolls/section-toll/"),new("Official shop","https://shop.asfinag.at/en/")]),
            new CountryGuide("CHE","Switzerland","Motorway vignette",
                "A motorway vignette applies to motorhomes up to 3.5 t on chargeable motorways and expressways. It is an annual product; check the validity year for your trip. Trailers can need a separate vignette.",
                "A route through Switzerland alone does not establish whether a chargeable road is used. Over 3.5 t uses a different charging system.",
                [new("Swiss government rules","https://www.ch.ch/en/vehicles-and-traffic/how-to-behave-in-road-traffic/motorway-vignette/"),new("Official e-vignette shop","https://via.admin.ch/shop/config/evignette")]),
            new CountryGuide("ITA","Italy","Road toll / vehicle class",
                "Check motorway tolls with the relevant operator. On the Autostrade network, two-axle classes depend on height measured at the front axle: up to 1.30 m is A, above it is B. More axles use different classes.",
                "The camper's overall height alone cannot determine this measurement. No toll amount or class is calculated by Roam. Check city access and local restrictions separately.",
                [new("Autostrade toll classes","https://www.autostrade.it/en/web/autostrade/servizi-al-cliente/pedaggio/classi-di-pedaggio")]),
            new CountryGuide("DEU","Germany","Environmental zones",
                "An emissions sticker can be required when entering a signed Umweltzone, including for foreign vehicles. It is not required merely for crossing the German border.",
                "Check local access rules and your vehicle's emissions class before entering a zone; vehicle dimensions do not determine emissions eligibility.",
                [new("Federal environment ministry","https://www.bundesumweltministerium.de/en/topics/air/emissions-control-sticker-and-low-emission-zone")]),
            new CountryGuide("FRA","France","Crit'Air / local access",
                "Check local low-emission zone and temporary pollution restrictions. Crit'Air certifies the vehicle's emissions category; foreign vehicles can apply online through the official service.",
                "Roam does not know your fuel type, Euro class or city-specific eligibility. A route flag is a prompt to check the local rules, not an access permit.",
                [new("Government Crit'Air guide","https://www.service-public.gouv.fr/particuliers/vosdroits/F33371"),new("Official foreign-vehicle application","https://www.certificat-air.gouv.fr/certificat/demande/ext")]),
            new CountryGuide("SVN","Slovenia","E-vignette",
                "For chargeable roads, registered motorhomes up to 3,500 kg fall in vignette category 2A regardless of height above the front axle. Confirm that your registration identifies the vehicle as a motorhome.",
                "Other vans may have a different category. Check your travel dates and any separately charged sections with DARS.",
                [new("DARS official e-vignette service","https://evinjeta.dars.si/en"),new("DARS vehicle classification","https://www.dars.si/Content/doc/seznam%20izmerjenih%20vozil/Seznam%20izmerjenih%20vozil_The%20list%20of%20measured%20vehicles.pdf")])
        }
    };
}
public sealed record OfficialSource(string Name,string Url);
public sealed record CountryGuide(string Code,string Name,string Title,string Description,string Reminder,OfficialSource[] Sources);
