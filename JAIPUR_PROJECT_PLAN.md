# PRIME PLOT — Jaipur Neighborhood Clustering & Livability Analysis (Project Plan)

## 1. Project Overview

This project adapts the IBM/Coursera *Battle of the Neighborhoods* methodology ([Capstone_Project_The_Battle_of_the_Neighborhoods_London_Neighborhood_Clustering.ipynb](./Capstone_Project_The_Battle_of_the_Neighborhoods_London_Neighborhood_Clustering.ipynb)) to **Jaipur, Rajasthan, India**.

**Target Audience:** Residents, families, students, and working professionals relocating to Jaipur who want an objective, data-driven comparison of major neighborhoods based on urban amenities, connectivity, and lifestyle profiles.

**Primary Deliverable:** [Jaipur_Neighborhood_Clustering.ipynb](./Jaipur_Neighborhood_Clustering.ipynb)

---

## 2. Adaptation from London to Jaipur

| Stage | Original London Notebook | Jaipur Adaptation |
| :--- | :--- | :--- |
| **Geographic Scope** | 33 London Boroughs -> 15 neighborhoods in Kingston upon Thames | **32 major Jaipur localities** across **5 zones** (`Central / Heritage`, `South`, `East`, `West`, `North`) |
| **Part 1: Safety / Readiness Filter** | Kaggle `london_crime_by_lsoa.csv` (LSOA-level crime counts) | **Livability & Essential Amenity Readiness Indicators** computed from OSM POIs (Healthcare, Education, Parks, Transit, Retail), plus an **optional CSV hook** (`data/jaipur_zone_crime.csv`) for custom Jaipur Police Zone (North/South/East/West) crime data |
| **Part 2: Regional Metadata** | Wikipedia table of London boroughs (`BeautifulSoup` + `pd.read_html`) | Wikipedia Jaipur urban context (with compliant `User-Agent` header) + optional JMC Ward boundary GeoJSON overlay (`data/Jaipur_Wards.geojson` from DataMeet) |
| **Part 3: Geocoding** | `Nominatim` (unbounded) | **Bounded `Nominatim`** constrained to Jaipur's bounding box (`[26.70, 27.10]` lat, `[75.60, 76.00]` lon) with `RateLimiter` and a `3,000m` anchor sanity guard to eliminate homonym collisions (e.g., *Malviya Nagar*, *Pratap Nagar*, *Ashok Nagar*) |
| **Part 4: Venue Data API** | Deprecated Foursquare v2 (`/v2/venues/explore`) | **OpenStreetMap Overpass API** (free, keyless) using a **single cached Jaipur bounding-box query** + local vectorized Haversine filtering (`RADIUS_METERS = 1500`) |
| **Part 5: Clustering & Validation** | Hardcoded `k=5`, `pandas 1.x` syntax, off-by-one map color index | **Elbow & Silhouette evaluation (`k = 2..8`)**, `pandas 2.x` compliant transforms, zero-count `"N/A"` masking for top-10 venues, fixed cluster palette indexing |

---

## 3. Neighborhoods & Zones Covered

The project evaluates major residential, commercial, educational, and heritage localities across Jaipur:

- **Central / Heritage:** C-Scheme, Civil Lines, Bani Park, Bapu Nagar, Ashok Nagar, Lal Kothi, MI Road, Johari Bazaar
- **South:** Mansarovar, Malviya Nagar, Jagatpura, Pratap Nagar, Sanganer, Durgapura, Shyam Nagar, Sodala, Mahesh Nagar, Sitapura
- **East:** Raja Park, Jawahar Nagar, Tilak Nagar, Bajaj Nagar, Transport Nagar
- **West:** Vaishali Nagar, Jhotwara, Chitrakoot, Nirman Nagar, Vidyadhar Nagar, Murlipura
- **North:** Shastri Nagar, Amer, Brahmpuri

---

## 4. Data Sources & Caching Architecture

To ensure fast, deterministic re-execution without hitting public API rate limits, intermediate data is cached under `data/`:

1. **`data/jaipur_neighborhoods.csv`** — Geocoded locality names, zones, validated latitudes/longitudes, and geocoding source.
2. **`data/jaipur_pois.json`** — Raw OSM Overpass elements (`amenity`, `shop`, `leisure`, `tourism`, `railway`, `public_transport`) retrieved with `out center;` inside Jaipur's bounding box (`26.74,75.65,27.02,75.95`).
3. **`data/Jaipur_Wards.geojson`** *(optional)* — Jaipur Municipal Corporation ward polygons from `datameet/Municipal_Spatial_Data` used for map context if reachable.
4. **`data/jaipur_zone_crime.csv`** *(optional user input)* — Drop-in CSV schema if incorporating official NCRB or RTI police-zone crime statistics:
   ```csv
   Zone,Burglary,Theft,Robbery,Cyber_Crime,Violent_Crime,Total
   North,120,450,35,90,60,755
   ```

---

## 5. OSM Tag Normalization Taxonomy

Raw OpenStreetMap tags are grouped into consistent, human-readable urban venue categories before one-hot encoding:

- **Dining & Social:** `Restaurant`, `Cafe`, `Fast Food / Bakery`
- **Healthcare:** `Hospital / Clinic`, `Pharmacy`
- **Education:** `School`, `College / University`
- **Green & Fitness:** `Park / Garden`, `Gym / Fitness / Sports`
- **Daily Retail & Finance:** `Grocery / Supermarket`, `Shopping / Mall`, `Bank / ATM`, `Fuel / Auto Service`
- **Transit:** `Metro / Railway Station`, `Bus Stop / Transit`
- **Hospitality & Culture:** `Hotel / Guest House`, `Temple / Place of Worship`, `Tourist / Heritage Attraction`, `Cinema / Entertainment`

---

## 6. Notebook Execution Plan & Pipeline Steps

1. **Setup & Configuration:** Load libraries, set `RANDOM_STATE = 42`, `RADIUS_METERS = 1500`, `CACHE_DIR = Path("data")`.
2. **Part 1 — Zone & Livability EDA (+ Optional Crime Hook):** Inspect essential amenity distributions across Jaipur zones (and optional crime data if present) with annotated Matplotlib bar charts.
3. **Part 2 — Jaipur Context & Ward Metadata:** Fetch Wikipedia context cleanly with `User-Agent` header and optionally load JMC ward polygons.
4. **Part 3 — Locality Geocoding & Base Map:** Geocode localities within Jaipur's bounding box, validate coordinates, and render an interactive Folium map.
5. **Part 4 — Overpass POI Extraction & Spatial Join:** Download/load cached Jaipur POIs, map tags to standardized categories, and extract nearby venues within `1500m` of each locality via Haversine distance.
6. **Part 5 — Feature Engineering & K-Means Clustering:**
   - One-hot encode venue categories and compute mean category frequency per neighborhood.
   - Generate the Top-10 Most Common Venues table (marking empty slots as `N/A`).
   - Plot Elbow Inertia and Silhouette Scores across `k = 2..8` to choose optimal `k`.
   - Train `KMeans(n_clusters=optimal_k, n_init=20, random_state=42)`.
7. **Part 6 — Cluster Visualization, Profiling & Recommendations:** Display color-coded Folium cluster map, examine cluster tables, and summarize recommendations for different mover profiles.

---

## 7. Setup & Running Locally

```bash
# 1. Create virtual environment and install dependencies
uv venv .venv
uv pip install --python .venv/bin/python -r requirements.txt

# 2. Execute the notebook end-to-end
uv run jupyter nbconvert --to notebook --execute --inplace Jaipur_Neighborhood_Clustering.ipynb

# 3. Or launch interactive Jupyter
uv run jupyter lab Jaipur_Neighborhood_Clustering.ipynb

# 4. Launch the interactive Streamlit website locally
.venv/bin/streamlit run app.py --server.port 8501

# 5. Refresh static Vercel bundle & preview static site locally
.venv/bin/python -c "from pathlib import Path; from jaipur_data import export_web_bundle; export_web_bundle(Path('data'), Path('public'))"
python3 -m http.server 4173 --directory public

# 6. Deploy to Vercel (via GitHub import or Vercel CLI)
npx vercel --prod
```
