"""PRIME PLOT — Shared data acquisition, spatial join, livability scoring, and clustering pipeline for Jaipur."""

from __future__ import annotations

import json
import time
from pathlib import Path
from typing import Any, Optional

import numpy as np
import pandas as pd
import requests
from geopy.extra.rate_limiter import RateLimiter
from geopy.geocoders import Nominatim
from sklearn.cluster import KMeans
from sklearn.metrics import silhouette_score

RANDOM_STATE = 42
DEFAULT_RADIUS_METERS = 1500
LAT_MIN, LAT_MAX = 26.70, 27.10
LON_MIN, LON_MAX = 75.60, 76.00
JAIPUR_CENTER = (26.9124, 75.7873)

USER_AGENT = "PrimePlotJaipur/1.0 (educational-data-science)"
OVERPASS_ENDPOINTS = [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
    "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
]

OVERPASS_QUERY = """
[out:json][timeout:60];
(
  node["amenity"](26.74,75.65,27.02,75.95);
  way["amenity"](26.74,75.65,27.02,75.95);
  node["shop"](26.74,75.65,27.02,75.95);
  way["shop"](26.74,75.65,27.02,75.95);
  node["leisure"~"park|garden|fitness_centre|sports_centre|playground|stadium"](26.74,75.65,27.02,75.95);
  way["leisure"~"park|garden|fitness_centre|sports_centre|playground|stadium"](26.74,75.65,27.02,75.95);
  node["tourism"~"attraction|museum|hotel|guest_house|hostel|viewpoint"](26.74,75.65,27.02,75.95);
  way["tourism"~"attraction|museum|hotel|guest_house|hostel|viewpoint"](26.74,75.65,27.02,75.95);
  node["railway"~"station|subway_entrance|halt"](26.74,75.65,27.02,75.95);
  node["highway"="bus_stop"](26.74,75.65,27.02,75.95);
  node["public_transport"="station"](26.74,75.65,27.02,75.95);
);
out center;
"""

# (Neighborhood, Geographic Zone, Police Zone, Search Alias, Fallback Lat, Fallback Lon)
JAIPUR_LOCALITIES_SEED: list[tuple[str, str, str, str, float, float]] = [
    # Central / Heritage
    ("C-Scheme", "Central / Heritage", "South", "Ahinsa Circle, C-Scheme, Jaipur", 26.9055, 75.7965),
    ("Civil Lines", "Central / Heritage", "West", "Civil Lines, Jaipur", 26.9062, 75.7834),
    ("Bani Park", "Central / Heritage", "West", "Bani Park, Jaipur", 26.9255, 75.7897),
    ("Bapu Nagar", "Central / Heritage", "East", "Bapu Nagar, Jaipur", 26.8780, 75.8058),
    ("Ashok Nagar", "Central / Heritage", "South", "Statue Circle, Ashok Nagar, Jaipur", 26.9089, 75.8035),
    ("Lal Kothi", "Central / Heritage", "East", "Lal Kothi, Jaipur", 26.8898, 75.8052),
    ("MI Road", "Central / Heritage", "North", "Mirza Ismail Road, Jaipur", 26.9154, 75.8087),
    ("Johari Bazaar", "Central / Heritage", "North", "Johari Bazaar, Jaipur", 26.9201, 75.8266),
    # South
    ("Mansarovar", "South", "South", "Mansarovar, Jaipur", 26.8549, 75.7652),
    ("Malviya Nagar", "South", "East", "Malviya Nagar, Jaipur", 26.8549, 75.8243),
    ("Jagatpura", "South", "East", "Jagatpura, Mahal Road, Jaipur", 26.8260, 75.8673),
    ("Pratap Nagar", "South", "East", "Pratap Nagar, Sanganer, Jaipur", 26.7989, 75.8229),
    ("Sanganer", "South", "East", "Sanganer, Jaipur", 26.8194, 75.7885),
    ("Durgapura", "South", "South", "Durgapura, Jaipur", 26.8473, 75.7927),
    ("Shyam Nagar", "South", "South", "Shyam Nagar, Jaipur", 26.8902, 75.7689),
    ("Sodala", "South", "South", "Sodala, Jaipur", 26.9001, 75.7747),
    ("Mahesh Nagar", "South", "South", "Mahesh Nagar, Jaipur", 26.8783, 75.7764),
    ("Sitapura", "South", "East", "Sitapura Industrial Area, Jaipur", 26.7745, 75.8442),
    # East
    ("Raja Park", "East", "East", "Raja Park, Jaipur", 26.8973, 75.8295),
    ("Jawahar Nagar", "East", "East", "Jawahar Nagar, Jaipur", 26.8878, 75.8396),
    ("Tilak Nagar", "East", "East", "Tilak Nagar, Jaipur", 26.8935, 75.8195),
    ("Bajaj Nagar", "East", "East", "Bajaj Nagar, Jaipur", 26.8698, 75.8020),
    ("Transport Nagar", "East", "East", "Transport Nagar, Jaipur", 26.9035, 75.8535),
    # West
    ("Vaishali Nagar", "West", "West", "Vaishali Nagar, Jaipur", 26.9116, 75.7438),
    ("Jhotwara", "West", "West", "Jhotwara, Jaipur", 26.9469, 75.7366),
    ("Chitrakoot", "West", "West", "Chitrakoot, Vaishali Nagar, Jaipur", 26.9022, 75.7302),
    ("Nirman Nagar", "West", "South", "Nirman Nagar, Jaipur", 26.8842, 75.7544),
    ("Vidyadhar Nagar", "West", "North", "Vidyadhar Nagar, Jaipur", 26.9609, 75.7834),
    ("Murlipura", "West", "West", "Murlipura, Jaipur", 26.9736, 75.7642),
    # North
    ("Shastri Nagar", "North", "North", "Shastri Nagar, Jaipur", 26.9422, 75.7995),
    ("Amer", "North", "North", "Amer, Jaipur", 26.9855, 75.8513),
    ("Brahmpuri", "North", "North", "Brahmpuri, Jaipur", 26.9378, 75.8271),
]

AMENITY_CATEGORY_MAP = {
    "restaurant": "Restaurant",
    "cafe": "Cafe",
    "fast_food": "Fast Food / Bakery",
    "ice_cream": "Fast Food / Bakery",
    "food_court": "Restaurant",
    "bar": "Bar / Lounge",
    "pub": "Bar / Lounge",
    "hospital": "Hospital / Clinic",
    "clinic": "Hospital / Clinic",
    "doctors": "Hospital / Clinic",
    "dentist": "Hospital / Clinic",
    "pharmacy": "Pharmacy",
    "school": "School",
    "kindergarten": "School",
    "college": "College / University",
    "university": "College / University",
    "coaching": "College / University",
    "bank": "Bank / ATM",
    "atm": "Bank / ATM",
    "fuel": "Fuel / Auto Service",
    "charging_station": "Fuel / Auto Service",
    "place_of_worship": "Temple / Place of Worship",
    "cinema": "Cinema / Entertainment",
    "theatre": "Cinema / Entertainment",
    "community_centre": "Community / Cultural Center",
    "library": "Community / Cultural Center",
    "police": "Police / Public Safety",
    "post_office": "Civic / Post Office",
    "marketplace": "Local Market",
    "bus_station": "Bus Stop / Transit",
}

SHOP_CATEGORY_MAP = {
    "supermarket": "Grocery / Supermarket",
    "convenience": "Grocery / Supermarket",
    "greengrocer": "Grocery / Supermarket",
    "department_store": "Shopping / Mall",
    "mall": "Shopping / Mall",
    "clothes": "Apparel & Jewelry Retail",
    "jewelry": "Apparel & Jewelry Retail",
    "shoes": "Apparel & Jewelry Retail",
    "electronics": "Electronics & Books",
    "mobile_phone": "Electronics & Books",
    "books": "Electronics & Books",
    "bakery": "Fast Food / Bakery",
    "confectionery": "Fast Food / Bakery",
    "chemist": "Pharmacy",
}

LEISURE_CATEGORY_MAP = {
    "park": "Park / Garden",
    "garden": "Park / Garden",
    "playground": "Park / Garden",
    "fitness_centre": "Gym / Fitness / Sports",
    "sports_centre": "Gym / Fitness / Sports",
    "stadium": "Gym / Fitness / Sports",
}

TOURISM_CATEGORY_MAP = {
    "hotel": "Hotel / Guest House",
    "guest_house": "Hotel / Guest House",
    "hostel": "Hotel / Guest House",
    "attraction": "Tourist / Heritage Attraction",
    "museum": "Tourist / Heritage Attraction",
    "viewpoint": "Tourist / Heritage Attraction",
}

PILLAR_MAP: dict[str, set[str]] = {
    "Healthcare": {"Hospital / Clinic", "Pharmacy"},
    "Education": {"School", "College / University"},
    "Green & Fitness": {"Park / Garden", "Gym / Fitness / Sports"},
    "Transit Access": {"Metro / Railway Station", "Bus Stop / Transit"},
    "Daily Retail & Banking": {"Grocery / Supermarket", "Shopping / Mall", "Bank / ATM"},
}

ZONE_COLORS: dict[str, str] = {
    "Central / Heritage": "#C85A32",
    "South": "#2B6CB0",
    "East": "#2F855A",
    "West": "#7B4B94",
    "North": "#D49B35",
}

CLUSTER_PALETTE: list[str] = [
    "#2F855A",  # Emerald Green
    "#C85A32",  # Jaipur Terracotta
    "#D49B35",  # Sandstone Gold
    "#2B6CB0",  # Royal Indigo Blue
    "#8E44AD",  # Amethyst
    "#B83260",  # Pink City Rose
    "#0D9488",  # Teal
    "#6B7280",  # Slate
]


def haversine_m(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Great-circle distance in meters between two (lat, lon) coordinates."""
    r = 6_371_000.0
    p1, l1, p2, l2 = map(np.radians, [lat1, lon1, lat2, lon2])
    dlat, dlon = p2 - p1, l2 - l1
    a = np.sin(dlat / 2.0) ** 2 + np.cos(p1) * np.cos(p2) * np.sin(dlon / 2.0) ** 2
    return float(2.0 * r * np.arcsin(np.sqrt(a)))


def is_within_jaipur(lat: float, lon: float) -> bool:
    """Validate that coordinates lie inside Jaipur's metropolitan bounding box."""
    return (LAT_MIN <= lat <= LAT_MAX) and (LON_MIN <= lon <= LON_MAX)


def load_or_geocode_localities(data_dir: Path, max_anchor_drift_m: float = 3000.0) -> pd.DataFrame:
    """Load cached geocoded Jaipur localities or geocode via bounded Nominatim with anchor guard."""
    data_dir.mkdir(exist_ok=True)
    cache_file = data_dir / "jaipur_neighborhoods.csv"
    if cache_file.exists():
        df_cached = pd.read_csv(cache_file)
        if not df_cached.empty and df_cached["Latitude"].notna().all():
            return df_cached

    geolocator = Nominatim(user_agent=USER_AGENT)
    geocode = RateLimiter(geolocator.geocode, min_delay_seconds=1.1, max_retries=2)
    viewbox = [(LAT_MAX, LON_MIN), (LAT_MIN, LON_MAX)]

    rows = []
    for name, zone, police_zone, query_alias, fb_lat, fb_lon in JAIPUR_LOCALITIES_SEED:
        lat, lon, source = fb_lat, fb_lon, "Curated Fallback"
        try:
            loc = geocode(
                f"{query_alias}, Rajasthan, India",
                viewbox=viewbox,
                bounded=True,
                country_codes="in",
                timeout=10,
            )
            if loc and is_within_jaipur(loc.latitude, loc.longitude):
                if haversine_m(loc.latitude, loc.longitude, fb_lat, fb_lon) <= max_anchor_drift_m:
                    lat, lon, source = round(loc.latitude, 6), round(loc.longitude, 6), "Nominatim"
        except Exception:
            pass

        rows.append(
            {
                "Neighborhood": name,
                "Zone": zone,
                "Police_Zone": police_zone,
                "Latitude": lat,
                "Longitude": lon,
                "Geocode_Source": source,
            }
        )

    df_loc = pd.DataFrame(rows)
    df_loc.to_csv(cache_file, index=False)
    return df_loc


def load_wards_geojson(data_dir: Path) -> Optional[dict[str, Any]]:
    """Load cached DataMeet Jaipur_Wards.geojson or fetch gracefully."""
    cache_file = data_dir / "Jaipur_Wards.geojson"
    if cache_file.exists():
        with open(cache_file, "r", encoding="utf-8") as f:
            return json.load(f)

    url = "https://raw.githubusercontent.com/datameet/Municipal_Spatial_Data/master/Jaipur/Jaipur_Wards.geojson"
    try:
        resp = requests.get(url, headers={"User-Agent": USER_AGENT}, timeout=20)
        resp.raise_for_status()
        geojson_data = resp.json()
        with open(cache_file, "w", encoding="utf-8") as f:
            json.dump(geojson_data, f)
        return geojson_data
    except Exception:
        return None


def load_or_fetch_overpass_pois(data_dir: Path) -> dict[str, Any]:
    """Load cached Jaipur OSM POIs or query Overpass API with mirror fallback."""
    cache_file = data_dir / "jaipur_pois.json"
    if cache_file.exists():
        with open(cache_file, "r", encoding="utf-8") as f:
            payload = json.load(f)
        if payload.get("elements"):
            return payload

    last_error: Optional[Exception] = None
    for endpoint in OVERPASS_ENDPOINTS:
        for attempt in range(2):
            try:
                resp = requests.post(
                    endpoint,
                    data={"data": OVERPASS_QUERY},
                    headers={"User-Agent": USER_AGENT},
                    timeout=75,
                )
                resp.raise_for_status()
                payload = resp.json()
                if payload.get("elements"):
                    with open(cache_file, "w", encoding="utf-8") as f:
                        json.dump(payload, f)
                    return payload
            except Exception as exc:
                last_error = exc
                time.sleep(2 * (attempt + 1))

    raise RuntimeError(f"Overpass API unavailable: {last_error}")


def classify_osm_element(tags: dict[str, Any]) -> Optional[str]:
    """Map raw OSM tags into a standardized urban venue category."""
    if not tags:
        return None
    if tags.get("railway") in {"station", "subway_entrance", "halt"}:
        return "Metro / Railway Station"
    if tags.get("highway") == "bus_stop" or tags.get("public_transport") == "station":
        return "Bus Stop / Transit"

    amenity = tags.get("amenity")
    if amenity in AMENITY_CATEGORY_MAP:
        return AMENITY_CATEGORY_MAP[amenity]

    leisure = tags.get("leisure")
    if leisure in LEISURE_CATEGORY_MAP:
        return LEISURE_CATEGORY_MAP[leisure]

    tourism = tags.get("tourism")
    if tourism in TOURISM_CATEGORY_MAP:
        return TOURISM_CATEGORY_MAP[tourism]

    shop = tags.get("shop")
    if shop:
        return SHOP_CATEGORY_MAP.get(shop, "Specialty Retail Shop")

    return None


def parse_pois_dataframe(osm_payload: dict[str, Any]) -> pd.DataFrame:
    """Convert Overpass JSON elements into a deduplicated POI DataFrame."""
    records = []
    for el in osm_payload.get("elements", []):
        tags = el.get("tags", {})
        category = classify_osm_element(tags)
        if not category:
            continue

        if "lat" in el and "lon" in el:
            lat, lon = el["lat"], el["lon"]
        elif "center" in el:
            lat, lon = el["center"]["lat"], el["center"]["lon"]
        else:
            continue

        name = tags.get("name") or tags.get("name:en") or f"{category} (OSM #{el['id']})"
        records.append(
            {
                "OSM_ID": f"{el['type']}/{el['id']}",
                "Venue": name,
                "Venue Latitude": float(lat),
                "Venue Longitude": float(lon),
                "Venue Category": category,
            }
        )

    return pd.DataFrame(records).drop_duplicates(subset=["OSM_ID"]).reset_index(drop=True)


def get_nearby_venues_haversine(
    neighborhoods_df: pd.DataFrame, pois_df: pd.DataFrame, radius_meters: float = DEFAULT_RADIUS_METERS
) -> pd.DataFrame:
    """Match all POIs within radius_meters of each neighborhood center using Haversine distance."""
    earth_radius_m = 6_371_000.0
    poi_lat = np.radians(pois_df["Venue Latitude"].to_numpy())
    poi_lon = np.radians(pois_df["Venue Longitude"].to_numpy())

    matched_frames = []
    for _, row in neighborhoods_df.iterrows():
        n_lat = np.radians(row["Latitude"])
        n_lon = np.radians(row["Longitude"])
        dlat = poi_lat - n_lat
        dlon = poi_lon - n_lon
        a = np.sin(dlat / 2.0) ** 2 + np.cos(n_lat) * np.cos(poi_lat) * np.sin(dlon / 2.0) ** 2
        dist_m = 2.0 * earth_radius_m * np.arcsin(np.sqrt(a))

        mask = dist_m <= radius_meters
        if mask.any():
            sub = pois_df.loc[mask].copy()
            sub.insert(0, "Neighborhood", row["Neighborhood"])
            sub.insert(1, "Zone", row["Zone"])
            sub.insert(2, "Neighborhood Latitude", row["Latitude"])
            sub.insert(3, "Neighborhood Longitude", row["Longitude"])
            sub["Distance_m"] = np.round(dist_m[mask], 1)
            matched_frames.append(sub)

    if not matched_frames:
        return pd.DataFrame(
            columns=[
                "Neighborhood",
                "Zone",
                "Neighborhood Latitude",
                "Neighborhood Longitude",
                "OSM_ID",
                "Venue",
                "Venue Latitude",
                "Venue Longitude",
                "Venue Category",
                "Distance_m",
            ]
        )
    return pd.concat(matched_frames, ignore_index=True)


def compute_livability_scores(
    neighborhoods_df: pd.DataFrame,
    venues_df: pd.DataFrame,
    weights: Optional[dict[str, float]] = None,
) -> pd.DataFrame:
    """Compute log-scaled pillar scores, Amenity Readiness Index, and optional custom match score."""
    df_score = neighborhoods_df[["Neighborhood", "Zone", "Police_Zone"]].copy().set_index("Neighborhood")

    if venues_df.empty:
        for pillar in PILLAR_MAP:
            df_score[pillar] = 0
            df_score[f"{pillar}_Score"] = 0.0
        df_score["Total_POIs"] = 0
        df_score["Amenity_Readiness_Index"] = 0.0
        df_score["Custom_Match_Score"] = 0.0
        return df_score.reset_index()

    counts = venues_df.groupby(["Neighborhood", "Venue Category"]).size().unstack(fill_value=0)
    pillar_norm_cols = []
    for pillar, cats in PILLAR_MAP.items():
        present_cats = [c for c in cats if c in counts.columns]
        raw_sum = counts[present_cats].sum(axis=1) if present_cats else pd.Series(0, index=counts.index)
        df_score[pillar] = df_score.index.map(raw_sum).fillna(0).astype(int)

        log_vals = np.log1p(df_score[pillar])
        max_log = log_vals.max()
        norm_col = f"{pillar}_Score"
        df_score[norm_col] = (100.0 * log_vals / max_log) if max_log > 0 else 0.0
        pillar_norm_cols.append(norm_col)

    df_score["Total_POIs"] = df_score.index.map(venues_df.groupby("Neighborhood").size()).fillna(0).astype(int)
    df_score["Amenity_Readiness_Index"] = df_score[pillar_norm_cols].mean(axis=1).round(1)

    if weights is None:
        df_score["Custom_Match_Score"] = df_score["Amenity_Readiness_Index"]
    else:
        total_w = sum(max(0.0, float(weights.get(p, 0.0))) for p in PILLAR_MAP)
        if total_w <= 0:
            df_score["Custom_Match_Score"] = df_score["Amenity_Readiness_Index"]
        else:
            weighted_sum = sum(
                df_score[f"{p}_Score"] * max(0.0, float(weights.get(p, 0.0))) for p in PILLAR_MAP
            )
            df_score["Custom_Match_Score"] = (weighted_sum / total_w).round(1)

    return df_score.reset_index()


def return_most_common_venues(row: pd.Series, num_top_venues: int = 10) -> list[str]:
    """Return top venue categories with strictly positive frequency; pad remaining slots with 'N/A'."""
    row_categories = row.iloc[1:].astype(float)
    positive = row_categories[row_categories > 0].sort_values(ascending=False)
    top = list(positive.index[:num_top_venues])
    if len(top) < num_top_venues:
        top.extend(["N/A"] * (num_top_venues - len(top)))
    return top


def generate_cluster_label(top_categories: list[tuple[str, float]]) -> str:
    """Assign a descriptive urban archetype label based on leading category shares."""
    cat_map = dict(top_categories)
    if not top_categories:
        return "Mixed Localities"
    top_cat, _ = top_categories[0]
    if "Apparel & Jewelry Retail" in top_cat:
        return "Heritage Walled-City Bazaars"
    if "Hotel / Guest House" in top_cat:
        return "Central Hospitality & Commercial Core"
    if "Temple / Place of Worship" in top_cat or "Tourist / Heritage Attraction" in top_cat:
        return "Cultural, Temple & Heritage Periphery"
    if cat_map.get("Specialty Retail Shop", 0.0) >= 0.30:
        return "Local Commerce & Retail Strongholds"
    if cat_map.get("Park / Garden", 0.0) >= 0.16:
        return "Green Residential & Clinic Colonies"
    return "Balanced Mixed-Use Urban Hubs"


def run_clustering_pipeline(
    neighborhoods_df: pd.DataFrame,
    venues_df: pd.DataFrame,
    livability_df: pd.DataFrame,
    n_clusters: int = 6,
    random_state: int = RANDOM_STATE,
) -> dict[str, Any]:
    """Run one-hot encoding, K evaluation (k=2..8), and K-Means clustering."""
    onehot = pd.get_dummies(venues_df[["Venue Category"]], prefix="", prefix_sep="", dtype=float)
    onehot.insert(0, "Neighborhood", venues_df["Neighborhood"].values)
    grouped = onehot.groupby("Neighborhood").mean().reset_index()

    num_top_venues = 10
    indicators = ["st", "nd", "rd"]
    columns = ["Neighborhood"] + [
        f"{i + 1}{indicators[i]} Most Common Venue" if i < 3 else f"{i + 1}th Most Common Venue"
        for i in range(num_top_venues)
    ]

    top_venues_df = pd.DataFrame(columns=columns)
    top_venues_df["Neighborhood"] = grouped["Neighborhood"]
    for idx in range(grouped.shape[0]):
        top_venues_df.iloc[idx, 1:] = return_most_common_venues(grouped.iloc[idx, :], num_top_venues)

    X = grouped.drop(columns=["Neighborhood"])
    max_k = min(8, len(X) - 1)
    k_metrics = []
    for k in range(2, max_k + 1):
        km = KMeans(n_clusters=k, n_init=20, random_state=random_state)
        labels = km.fit_predict(X)
        k_metrics.append(
            {
                "k": k,
                "inertia": round(float(km.inertia_), 4),
                "silhouette": round(float(silhouette_score(X, labels)), 4),
                "min_cluster_size": int(pd.Series(labels).value_counts().min()),
            }
        )
    k_metrics_df = pd.DataFrame(k_metrics)

    effective_k = max(2, min(n_clusters, len(X) - 1))
    kmeans = KMeans(n_clusters=effective_k, n_init=20, random_state=random_state)
    cluster_labels = kmeans.fit_predict(X)

    top_venues_df.insert(0, "Cluster Labels", cluster_labels)
    merged_df = (
        neighborhoods_df.merge(
            livability_df[["Neighborhood", "Total_POIs", "Amenity_Readiness_Index", "Custom_Match_Score", *PILLAR_MAP.keys()]],
            on="Neighborhood",
            how="left",
        )
        .merge(top_venues_df, on="Neighborhood", how="inner")
    )
    merged_df["Cluster Labels"] = merged_df["Cluster Labels"].astype(int)

    cluster_feature_means = (
        grouped.merge(merged_df[["Neighborhood", "Cluster Labels"]], on="Neighborhood")
        .drop(columns=["Neighborhood"])
        .groupby("Cluster Labels")
        .mean()
    )

    cluster_profiles = []
    label_map: dict[int, str] = {}
    for cl in range(effective_k):
        sub = merged_df[merged_df["Cluster Labels"] == cl]
        top_cats = [
            (cat, float(val))
            for cat, val in cluster_feature_means.loc[cl].sort_values(ascending=False).head(5).items()
            if val > 0
        ]
        archetype = generate_cluster_label(top_cats)
        label_map[cl] = archetype
        cluster_profiles.append(
            {
                "Cluster": cl,
                "Archetype": archetype,
                "Count": len(sub),
                "Mean_Readiness": round(float(sub["Amenity_Readiness_Index"].mean()), 1),
                "Mean_POIs": round(float(sub["Total_POIs"].mean()), 1),
                "Top_Categories": top_cats,
                "Neighborhoods": sorted(sub["Neighborhood"].tolist()),
            }
        )

    merged_df["Cluster Archetype"] = merged_df["Cluster Labels"].map(label_map)
    selected_sil = float(
        k_metrics_df.loc[k_metrics_df["k"] == effective_k, "silhouette"].iloc[0]
    ) if not k_metrics_df[k_metrics_df["k"] == effective_k].empty else 0.0

    return {
        "grouped_df": grouped,
        "merged_df": merged_df,
        "top_venues_df": top_venues_df,
        "k_metrics_df": k_metrics_df,
        "cluster_profiles": cluster_profiles,
        "selected_k": effective_k,
        "selected_silhouette": selected_sil,
    }


def sample_crime_csv_bytes() -> bytes:
    """Return a clean template CSV matching the optional Jaipur Police Zone schema."""
    template = pd.DataFrame(
        [
            {"Police_Zone": "North", "Burglary": 140, "Theft": 520, "Robbery": 38, "Cyber_Crime": 110, "Violent_Crime": 64},
            {"Police_Zone": "South", "Burglary": 165, "Theft": 610, "Robbery": 42, "Cyber_Crime": 145, "Violent_Crime": 72},
            {"Police_Zone": "East", "Burglary": 130, "Theft": 480, "Robbery": 31, "Cyber_Crime": 125, "Violent_Crime": 58},
            {"Police_Zone": "West", "Burglary": 120, "Theft": 440, "Robbery": 29, "Cyber_Crime": 98, "Violent_Crime": 51},
        ]
    )
    template["Total"] = template[["Burglary", "Theft", "Robbery", "Cyber_Crime", "Violent_Crime"]].sum(axis=1)
    return template.to_csv(index=False).encode("utf-8")


def validate_and_process_crime_csv(
    df_raw: pd.DataFrame, neighborhoods_df: pd.DataFrame
) -> tuple[Optional[pd.DataFrame], str, list[str]]:
    """Validate uploaded zone crime CSV and compute normalized Safety Index (0-100)."""
    if df_raw.empty:
        return None, "", ["Uploaded CSV is empty."]

    cols = [c.strip() for c in df_raw.columns]
    df = df_raw.copy()
    df.columns = cols

    join_col = None
    for candidate in ("Police_Zone", "Zone"):
        if candidate in df.columns:
            join_col = candidate
            break
    if not join_col:
        return None, "", ["CSV must include a 'Police_Zone' (North/South/East/West) or 'Zone' column."]

    df[join_col] = df[join_col].astype(str).str.strip()
    numeric_cols = [c for c in df.columns if c != join_col and pd.api.types.is_numeric_dtype(df[c])]
    if not numeric_cols:
        return None, join_col, ["CSV must contain at least one numeric crime count column (e.g., Total, Theft, Burglary)."]

    if "Total" not in df.columns:
        df["Total"] = df[numeric_cols].sum(axis=1)
    elif df["Total"].isna().any():
        return None, join_col, ["'Total' column contains missing values."]

    valid_keys = set(neighborhoods_df[join_col].unique())
    matched_keys = set(df[join_col].unique()) & valid_keys
    if not matched_keys:
        return None, join_col, [f"No {join_col} values matched expected values: {sorted(valid_keys)}"]

    df_clean = df.groupby(join_col, as_index=False)[numeric_cols if "Total" in numeric_cols else [*numeric_cols, "Total"]].sum()
    max_total = float(df_clean["Total"].max())
    min_total = float(df_clean["Total"].min())
    if max_total > min_total:
        df_clean["Safety_Index"] = (100.0 - 70.0 * (df_clean["Total"] - min_total) / (max_total - min_total)).round(1)
    else:
        df_clean["Safety_Index"] = 85.0

    return df_clean, join_col, []


def export_web_bundle(
    data_dir: Path,
    out_dir: Path,
    radii: tuple[int, ...] = (500, 750, 1000, 1250, 1500, 1750, 2000, 2250, 2500),
    k_values: tuple[int, ...] = (3, 4, 5, 6, 7, 8),
) -> Path:
    """Export precomputed spatial, livability, and scikit-learn cluster data for Vercel static hosting."""
    out_data_dir = out_dir / "data"
    out_data_dir.mkdir(parents=True, exist_ok=True)

    neig_df = load_or_geocode_localities(data_dir)
    pois_df = parse_pois_dataframe(load_or_fetch_overpass_pois(data_dir))
    wards = load_wards_geojson(data_dir)
    if wards:
        (out_data_dir / "jaipur_wards.geojson").write_text(json.dumps(wards), encoding="utf-8")

    localities = [
        {
            "name": str(r["Neighborhood"]),
            "zone": str(r["Zone"]),
            "police_zone": str(r["Police_Zone"]),
            "lat": float(r["Latitude"]),
            "lon": float(r["Longitude"]),
            "geocode_source": str(r["Geocode_Source"]),
        }
        for _, r in neig_df.iterrows()
    ]

    by_radius: dict[str, Any] = {}
    for rad in radii:
        venues_df = get_nearby_venues_haversine(neig_df, pois_df, radius_meters=rad)
        liv_df = compute_livability_scores(neig_df, venues_df).set_index("Neighborhood")
        cat_counts_by_hood = (
            venues_df.groupby(["Neighborhood", "Venue Category"]).size().unstack(fill_value=0)
            if not venues_df.empty
            else pd.DataFrame()
        )

        # Compute base clustering metrics & top-10 venues once for this radius
        base_out = run_clustering_pipeline(neig_df, venues_df, liv_df.reset_index(), n_clusters=k_values[0])
        top_df = base_out["top_venues_df"].set_index("Neighborhood")
        top_cols = [c for c in top_df.columns if "Most Common Venue" in c]

        hoods_payload: dict[str, Any] = {}
        for _, row in neig_df.iterrows():
            name = str(row["Neighborhood"])
            liv_row = liv_df.loc[name]
            cat_dict = {}
            if not cat_counts_by_hood.empty and name in cat_counts_by_hood.index:
                s = cat_counts_by_hood.loc[name]
                cat_dict = {str(k): int(v) for k, v in s[s > 0].sort_values(ascending=False).items()}

            top_10 = [str(top_df.loc[name, c]) for c in top_cols] if name in top_df.index else ["N/A"] * 10
            hoods_payload[name] = {
                "total_pois": int(liv_row["Total_POIs"]),
                "readiness": float(liv_row["Amenity_Readiness_Index"]),
                "pillars": {p: int(liv_row[p]) for p in PILLAR_MAP},
                "pillar_scores": {p: round(float(liv_row[f"{p}_Score"]), 2) for p in PILLAR_MAP},
                "top_10_venues": top_10,
                "category_counts": cat_dict,
            }

        clusters_by_k: dict[str, Any] = {}
        for k in k_values:
            k_out = base_out if k == k_values[0] else run_clustering_pipeline(
                neig_df, venues_df, liv_df.reset_index(), n_clusters=k
            )
            merged_k = k_out["merged_df"]
            labels_map = {str(r["Neighborhood"]): int(r["Cluster Labels"]) for _, r in merged_k.iterrows()}
            profiles = [
                {
                    "cluster": int(p["Cluster"]),
                    "archetype": str(p["Archetype"]),
                    "count": int(p["Count"]),
                    "mean_readiness": float(p["Mean_Readiness"]),
                    "mean_pois": float(p["Mean_POIs"]),
                    "top_categories": [[str(c), round(float(s), 4)] for c, s in p["Top_Categories"]],
                    "neighborhoods": list(p["Neighborhoods"]),
                }
                for p in k_out["cluster_profiles"]
            ]
            sil_row = k_out["k_metrics_df"][k_out["k_metrics_df"]["k"] == k_out["selected_k"]]
            sil_val = float(sil_row["silhouette"].iloc[0]) if not sil_row.empty else 0.0
            clusters_by_k[str(k)] = {"labels": labels_map, "silhouette": sil_val, "profiles": profiles}

        by_radius[str(rad)] = {
            "matched_pairs": int(len(venues_df)),
            "unique_categories": int(venues_df["Venue Category"].nunique()) if not venues_df.empty else 0,
            "neighborhoods": hoods_payload,
            "k_metrics": base_out["k_metrics_df"].to_dict(orient="records"),
            "clusters": clusters_by_k,
        }

    bundle = {
        "meta": {
            "title": "PRIME PLOT",
            "center": list(JAIPUR_CENTER),
            "total_pois": int(len(pois_df)),
            "radii": list(radii),
            "default_radius": DEFAULT_RADIUS_METERS,
            "k_values": list(k_values),
            "default_k": 6,
            "pillars": list(PILLAR_MAP.keys()),
            "zone_colors": ZONE_COLORS,
            "cluster_palette": CLUSTER_PALETTE,
            "has_wards": wards is not None,
        },
        "localities": localities,
        "by_radius": by_radius,
        "sample_crime_csv": sample_crime_csv_bytes().decode("utf-8"),
    }

    out_json = out_data_dir / "prime_plot_data.json"
    out_json.write_text(json.dumps(bundle, separators=(",", ":")), encoding="utf-8")
    return out_json
