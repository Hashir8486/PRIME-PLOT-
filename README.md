# PRIME PLOT

**PRIME PLOT** is an interactive geospatial neighborhood clustering and livability explorer for **Jaipur, Rajasthan, India**, built by adapting the *Battle of the Neighborhoods* data science workflow with OpenStreetMap Overpass POIs, K-Means clustering, a Streamlit dashboard, and a Vercel-ready static web app.

## Highlights

- **32 Jaipur Localities Across 5 Zones:** Covers `Central / Heritage`, `South`, `East`, `West`, and `North` using bounded Nominatim geocoding with a `3,000m` anchor sanity guard.
- **OpenStreetMap Overpass POIs:** Replaces the deprecated Foursquare v2 API with `4,090` standardized Jaipur POIs across `27` urban venue categories, matched via vectorized Haversine distance (`500m–2,500m`).
- **5-Pillar Livability Scoring:** Computes a balanced `0–100` Amenity Readiness Index across `Healthcare`, `Education`, `Green & Fitness`, `Transit Access`, and `Daily Retail & Banking`.
- **K-Means Clustering:** Evaluates `K = 2..8` via Elbow Inertia & Silhouette Score (`K = 6` default, Silhouette `0.268`) and profiles distinct Jaipur neighborhood archetypes.
- **4 Interactive Web Modules:**
  1. **Interactive Cluster Map:** Leaflet (`OpenStreetMap` tiles) + optional JMC municipal ward boundary overlay (`77` polygons from DataMeet).
  2. **Relocation Finder:** Custom `0–10` priority sliders and lifestyle presets (`Family with Kids`, `Young Professional`, `Peaceful & Healthcare`, `Balanced All-Rounder`).
  3. **Compare & Top-10 Venues:** Side-by-side Radar comparison across 2–4 localities, searchable Top-10 common venues table, and full category breakdown.
  4. **Zone Analytics & Crime CSV Import:** Zone amenity breakdown, Elbow/Silhouette diagnostics, and client-side upload for custom Jaipur Police Zone crime CSVs.

## Project Structure

```text
.
├── public/                        # Vercel static site (HTML/CSS/JS + Leaflet + Chart.js)
│   ├── index.html
│   ├── styles.css
│   ├── app.js
│   └── data/
│       ├── prime_plot_data.json   # Precomputed scikit-learn clusters across radii 500m-2500m
│       └── jaipur_wards.geojson   # DataMeet JMC ward polygons
├── vercel.json                    # Static Vercel deployment configuration
├── app.py                         # Interactive Python Streamlit dashboard
├── jaipur_data.py                 # Shared geocoding, Overpass, livability, clustering & export module
├── Jaipur_Neighborhood_Clustering.ipynb  # Full executed Jupyter notebook
├── JAIPUR_PROJECT_PLAN.md         # Architecture & adaptation blueprint
├── requirements.txt               # Python dependencies
└── data/                          # Cached Jaipur localities, raw Overpass POIs & ward boundaries
```

## Deploy to Vercel

1. Import this GitHub repository in [Vercel](https://vercel.com/new).
2. Leave build settings at default — `vercel.json` serves `public/` directly as a static site (`framework: null`, `buildCommand: ""`).
3. Click **Deploy**.

Or deploy via CLI:

```bash
npx vercel --prod
```

## Run Locally

### Static Site (Vercel Build)
```bash
python3 -m http.server 4173 --directory public
```

### Python Streamlit Dashboard & Jupyter Notebook
```bash
uv venv .venv
uv pip install --python .venv/bin/python -r requirements.txt

# Run Streamlit web dashboard
.venv/bin/streamlit run app.py --server.port 8501

# Re-execute notebook or refresh static JSON bundle
.venv/bin/jupyter nbconvert --to notebook --execute --inplace Jaipur_Neighborhood_Clustering.ipynb
.venv/bin/python -c "from pathlib import Path; from jaipur_data import export_web_bundle; export_web_bundle(Path('data'), Path('public'))"
```
