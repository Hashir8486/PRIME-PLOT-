"""Jaipur Neighborhood Clustering & Livability Explorer — Streamlit Dashboard."""

from __future__ import annotations

import html
from pathlib import Path

import folium
import pandas as pd
import plotly.express as px
import plotly.graph_objects as go
import streamlit as st
from streamlit_folium import st_folium

from jaipur_data import (
    CLUSTER_PALETTE,
    DEFAULT_RADIUS_METERS,
    JAIPUR_CENTER,
    PILLAR_MAP,
    ZONE_COLORS,
    compute_livability_scores,
    get_nearby_venues_haversine,
    load_or_fetch_overpass_pois,
    load_or_geocode_localities,
    load_wards_geojson,
    parse_pois_dataframe,
    run_clustering_pipeline,
    sample_crime_csv_bytes,
    validate_and_process_crime_csv,
)

DATA_DIR = Path(__file__).resolve().parent / "data"

st.set_page_config(
    page_title="PRIME PLOT — Jaipur Neighborhood Explorer",
    page_icon="🏰",
    layout="wide",
    initial_sidebar_state="expanded",
)

THEME_TOKENS = {
    "Midnight Neon": {
        "bg": "#090D16",
        "surface": "#111827",
        "surface_alt": "#162033",
        "border": "#26354D",
        "text": "#F1F5F9",
        "muted": "#94A3B8",
        "primary": "#22D3EE",
        "secondary": "#34D399",
        "accent": "#A78BFA",
        "rose": "#38BDF8",
        "hero_grad": "linear-gradient(125deg, #0F172A 0%, #0E7490 48%, #6D28D9 100%)",
        "plotly_template": "plotly_dark",
        "map_tiles": "OpenStreetMap",
        "map_attr": "&copy; OpenStreetMap contributors",
        "dark_map_css": ".leaflet-tile-pane { filter: invert(92%) hue-rotate(195deg) brightness(92%) contrast(92%); }",
    },
    "Daylight Cyan": {
        "bg": "#F8FAFC",
        "surface": "#FFFFFF",
        "surface_alt": "#EEF6FF",
        "border": "#CBD5E1",
        "text": "#0F172A",
        "muted": "#475569",
        "primary": "#0284C7",
        "secondary": "#059669",
        "accent": "#7C3AED",
        "rose": "#0891B2",
        "hero_grad": "linear-gradient(125deg, #0284C7 0%, #0D9488 50%, #6D28D9 100%)",
        "plotly_template": "plotly_white",
        "map_tiles": "OpenStreetMap",
        "map_attr": "&copy; OpenStreetMap contributors",
        "dark_map_css": "",
    },
}


def render_html(markup: str) -> None:
    """Render raw HTML via st.markdown without triggering Markdown indented code blocks."""
    compact = "\n".join(line.strip() for line in markup.splitlines() if line.strip())
    st.markdown(compact, unsafe_allow_html=True)


def inject_theme_css(tokens: dict[str, str]) -> None:
    """Inject responsive editorial CSS custom properties for Light Vibrant or Dark Twilight mode."""
    render_html(
        f"""
        <style>
        {tokens['dark_map_css']}
        :root {{
            --j-bg: {tokens['bg']};
            --j-surface: {tokens['surface']};
            --j-surface-alt: {tokens['surface_alt']};
            --j-border: {tokens['border']};
            --j-text: {tokens['text']};
            --j-muted: {tokens['muted']};
            --j-primary: {tokens['primary']};
            --j-secondary: {tokens['secondary']};
            --j-accent: {tokens['accent']};
            --j-rose: {tokens['rose']};
        }}
        .stApp {{
            background-color: var(--j-bg);
            color: var(--j-text);
        }}
        section[data-testid="stSidebar"] {{
            background-color: var(--j-surface-alt);
            border-right: 1px solid var(--j-border);
        }}
        section[data-testid="stSidebar"] * {{
            color: var(--j-text);
        }}
        .jaipur-hero {{
            background: {tokens['hero_grad']};
            border-radius: 18px;
            padding: 1.6rem 2rem;
            margin-bottom: 1.2rem;
            color: #FFFFFF;
            box-shadow: 0 10px 30px rgba(34, 211, 238, 0.16);
        }}
        .jaipur-hero h1 {{
            margin: 0 0 0.35rem 0;
            font-size: clamp(1.45rem, 2.5vw, 2.15rem);
            font-weight: 800;
            letter-spacing: -0.02em;
            color: #FFFFFF;
        }}
        .jaipur-hero p {{
            margin: 0;
            font-size: clamp(0.92rem, 1.2vw, 1.05rem);
            opacity: 0.95;
            max-width: 72ch;
            color: #FFFDF9;
        }}
        .kpi-grid {{
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(175px, 1fr));
            gap: 0.9rem;
            margin-bottom: 1.1rem;
        }}
        .kpi-card {{
            background: var(--j-surface);
            border: 1px solid var(--j-border);
            border-top: 4px solid var(--j-primary);
            border-radius: 14px;
            padding: 0.9rem 1.05rem;
            box-shadow: 0 4px 14px rgba(30, 27, 36, 0.05);
        }}
        .kpi-card.teal {{ border-top-color: var(--j-secondary); }}
        .kpi-card.gold {{ border-top-color: var(--j-accent); }}
        .kpi-card.rose {{ border-top-color: var(--j-rose); }}
        .kpi-label {{
            font-size: 0.78rem;
            text-transform: uppercase;
            letter-spacing: 0.05em;
            color: var(--j-muted);
            font-weight: 700;
            margin-bottom: 0.25rem;
        }}
        .kpi-value {{
            font-size: 1.55rem;
            font-weight: 800;
            color: var(--j-text);
            line-height: 1.15;
        }}
        .kpi-sub {{
            font-size: 0.82rem;
            color: var(--j-muted);
            margin-top: 0.2rem;
        }}
        .cluster-grid {{
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(250px, 1fr));
            gap: 0.9rem;
            margin-top: 0.75rem;
        }}
        .cluster-card {{
            background: var(--j-surface);
            border: 1px solid var(--j-border);
            border-radius: 14px;
            padding: 1rem 1.1rem;
            box-shadow: 0 3px 12px rgba(30, 27, 36, 0.04);
        }}
        .cluster-pill {{
            display: inline-block;
            padding: 0.18rem 0.65rem;
            border-radius: 999px;
            font-size: 0.75rem;
            font-weight: 700;
            color: #FFFFFF;
            margin-bottom: 0.45rem;
        }}
        .cluster-title {{
            font-size: 1rem;
            font-weight: 700;
            color: var(--j-text);
            margin-bottom: 0.35rem;
        }}
        .cluster-meta {{
            font-size: 0.84rem;
            color: var(--j-muted);
            line-height: 1.45;
        }}
        .podium-grid {{
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(230px, 1fr));
            gap: 1rem;
            margin: 0.8rem 0 1.2rem 0;
        }}
        .podium-card {{
            background: var(--j-surface);
            border: 1px solid var(--j-border);
            border-radius: 16px;
            padding: 1.05rem 1.15rem;
            box-shadow: 0 6px 18px rgba(30, 27, 36, 0.06);
        }}
        .podium-rank {{
            font-size: 0.78rem;
            font-weight: 800;
            text-transform: uppercase;
            letter-spacing: 0.06em;
            color: var(--j-primary);
        }}
        .podium-name {{
            font-size: 1.2rem;
            font-weight: 800;
            color: var(--j-text);
            margin: 0.2rem 0;
        }}
        .podium-score {{
            font-size: 1.4rem;
            font-weight: 800;
            color: var(--j-secondary);
            margin-bottom: 0.35rem;
        }}
        .stTabs [data-baseweb="tab-list"] {{
            gap: 0.5rem;
        }}
        .stTabs [data-baseweb="tab"] {{
            border-radius: 10px 10px 0 0;
            padding: 0.55rem 1.1rem;
            font-weight: 600;
        }}
        </style>
        """
    )


@st.cache_data(show_spinner="Loading Jaipur localities, ward polygons, and OSM POIs...")
def load_base_datasets() -> tuple[pd.DataFrame, pd.DataFrame, dict | None]:
    """Load cached neighborhoods, standardized OSM POIs, and optional JMC ward polygons."""
    neig = load_or_geocode_localities(DATA_DIR)
    raw_osm = load_or_fetch_overpass_pois(DATA_DIR)
    pois = parse_pois_dataframe(raw_osm)
    wards = load_wards_geojson(DATA_DIR)
    return neig, pois, wards


@st.cache_data(show_spinner=False)
def compute_spatial_and_clustering(
    _neig_df: pd.DataFrame,
    _pois_df: pd.DataFrame,
    radius_meters: int,
    n_clusters: int,
    weights_tuple: tuple[tuple[str, float], ...],
) -> tuple[pd.DataFrame, pd.DataFrame, dict]:
    """Compute nearby venues, weighted livability scores, and K-Means clusters."""
    venues_df = get_nearby_venues_haversine(_neig_df, _pois_df, radius_meters=radius_meters)
    weights = dict(weights_tuple)
    liv_df = compute_livability_scores(_neig_df, venues_df, weights=weights)
    cluster_out = run_clustering_pipeline(_neig_df, venues_df, liv_df, n_clusters=n_clusters)
    return venues_df, liv_df, cluster_out


def build_cluster_folium_map(
    df_view: pd.DataFrame,
    color_by: str,
    wards_geojson: dict | None,
    show_wards: bool,
    map_tiles: str,
    map_attr: str,
    cluster_profiles: list[dict],
    dark_mode: bool = False,
) -> folium.Map:
    """Create an interactive Folium map colored by Cluster, Zone, or Amenity Readiness."""
    m = folium.Map(location=list(JAIPUR_CENTER), zoom_start=11.5, tiles=map_tiles, attr=map_attr)
    if dark_mode:
        m.get_root().html.add_child(
            folium.Element("<style>.leaflet-tile-pane { filter: invert(92%) hue-rotate(180deg) brightness(95%) contrast(90%); }</style>")
        )

    if show_wards and wards_geojson and wards_geojson.get("features"):
        folium.GeoJson(
            wards_geojson,
            name="JMC Municipal Wards",
            style_function=lambda _: {"color": "#9C6644", "weight": 0.9, "fillOpacity": 0.04},
        ).add_to(m)

    legend_rows = []
    if color_by == "Cluster":
        for prof in cluster_profiles:
            c_idx = prof["Cluster"]
            col = CLUSTER_PALETTE[c_idx % len(CLUSTER_PALETTE)]
            legend_rows.append((col, f"Cluster {c_idx}: {prof['Archetype']} ({prof['Count']})"))
    elif color_by == "Geographic Zone":
        for z_name, col in ZONE_COLORS.items():
            legend_rows.append((col, z_name))
    else:
        legend_rows = [
            ("#16A34A", "High Readiness (75+)"),
            ("#F59E0B", "Moderate Readiness (50–74)"),
            ("#E0522D", "Developing Coverage (<50)"),
        ]

    for _, row in df_view.iterrows():
        cl = int(row["Cluster Labels"])
        if color_by == "Cluster":
            col = CLUSTER_PALETTE[cl % len(CLUSTER_PALETTE)]
        elif color_by == "Geographic Zone":
            col = ZONE_COLORS.get(row["Zone"], "#3B82F6")
        else:
            score = float(row["Amenity_Readiness_Index"])
            col = "#16A34A" if score >= 75 else ("#F59E0B" if score >= 50 else "#E0522D")

        popup_html = (
            f"<div style='font-family:sans-serif;font-size:13px;min-width:210px;'>"
            f"<b>{html.escape(str(row['Neighborhood']))}</b><br>"
            f"<span style='color:#666;'>{html.escape(str(row['Zone']))} • {html.escape(str(row['Cluster Archetype']))}</span><hr style='margin:5px 0;'>"
            f"<b>Cluster:</b> {cl} | <b>Readiness:</b> {row['Amenity_Readiness_Index']}/100<br>"
            f"<b>Matched POIs:</b> {int(row['Total_POIs'])}<br>"
            f"<b>Top 3:</b> {html.escape(str(row['1st Most Common Venue']))}, "
            f"{html.escape(str(row['2nd Most Common Venue']))}, "
            f"{html.escape(str(row['3rd Most Common Venue']))}"
            f"</div>"
        )
        radius = 7 + min(6, int(row["Total_POIs"] // 80))
        folium.CircleMarker(
            location=[row["Latitude"], row["Longitude"]],
            radius=radius,
            popup=folium.Popup(popup_html, max_width=280),
            tooltip=f"{row['Neighborhood']} (Cluster {cl} | Readiness {row['Amenity_Readiness_Index']})",
            color=col,
            weight=2,
            fill=True,
            fill_color=col,
            fill_opacity=0.82,
        ).add_to(m)

    legend_html_items = "".join(
        f"<div style='margin-bottom:3px;'><span style='display:inline-block;width:11px;height:11px;background:{c};border-radius:50%;margin-right:6px;'></span>{html.escape(lbl)}</div>"
        for c, lbl in legend_rows
    )
    legend_bg = "rgba(17,24,39,0.94)" if dark_mode else "rgba(255,255,255,0.94)"
    legend_fg = "#F1F5F9" if dark_mode else "#0F172A"
    legend_bd = "#26354D" if dark_mode else "#CBD5E1"
    legend_box = (
        f"<div style='position:fixed;bottom:20px;left:20px;z-index:9999;background:{legend_bg};"
        f"color:{legend_fg};padding:9px 12px;border-radius:10px;border:1px solid {legend_bd};font-size:11.5px;"
        "box-shadow:0 4px 12px rgba(0,0,0,0.22);max-width:270px;'>"
        f"<b style='display:block;margin-bottom:4px;'>Legend ({html.escape(color_by)})</b>{legend_html_items}</div>"
    )
    m.get_root().html.add_child(folium.Element(legend_box))
    if show_wards and wards_geojson:
        folium.LayerControl().add_to(m)
    return m


def apply_preset(preset_weights: dict[str, int]) -> None:
    """Update relocation priority slider session keys cleanly."""
    for pillar, val in preset_weights.items():
        st.session_state[f"w_{pillar}"] = val


def main() -> None:
    neig_df, pois_df, wards_geojson = load_base_datasets()

    # Initialize session state defaults
    if "theme_mode" not in st.session_state:
        st.session_state["theme_mode"] = "Midnight Neon"
    if "crime_df" not in st.session_state:
        st.session_state["crime_df"] = None
        st.session_state["crime_join_col"] = ""
        st.session_state["crime_is_demo"] = False
    for pillar in PILLAR_MAP:
        st.session_state.setdefault(f"w_{pillar}", 5)

    # Sidebar Controls
    with st.sidebar:
        st.markdown("## 🏰 PRIME PLOT")
        st.caption("Jaipur Neighborhood Explorer")
        theme_choice = st.radio(
            "Theme Appearance",
            options=["Midnight Neon", "Daylight Cyan"],
            index=0 if st.session_state["theme_mode"] == "Midnight Neon" else 1,
            horizontal=True,
        )
        st.session_state["theme_mode"] = theme_choice
        tokens = THEME_TOKENS[theme_choice]

        st.divider()
        radius_meters = st.slider(
            "Catchment Radius (meters)",
            min_value=500,
            max_value=2500,
            value=DEFAULT_RADIUS_METERS,
            step=250,
            help="Haversine search radius around each neighborhood center.",
        )
        n_clusters = st.slider(
            "K-Means Clusters (K)",
            min_value=3,
            max_value=8,
            value=6,
            step=1,
        )

        st.divider()
        all_zones = sorted(neig_df["Zone"].unique().tolist())
        selected_zones = st.multiselect(
            "Filter Geographic Zones",
            options=all_zones,
            default=all_zones,
        )
        show_wards = st.toggle(
            "Show JMC Municipal Wards",
            value=bool(wards_geojson),
            disabled=wards_geojson is None,
        )
        color_by = st.selectbox(
            "Map Marker Coloring",
            options=["Cluster", "Geographic Zone", "Amenity Readiness"],
            index=0,
        )

        st.divider()
        st.caption("Data: OpenStreetMap Overpass POIs + Nominatim + DataMeet JMC Wards")

    inject_theme_css(tokens)

    weights_tuple = tuple((p, float(st.session_state[f"w_{p}"])) for p in PILLAR_MAP)
    venues_df, liv_df, cluster_out = compute_spatial_and_clustering(
        neig_df, pois_df, radius_meters, n_clusters, weights_tuple
    )

    merged_df = cluster_out["merged_df"].copy()
    if st.session_state["crime_df"] is not None:
        crime_df = st.session_state["crime_df"]
        jcol = st.session_state["crime_join_col"]
        merged_df = merged_df.merge(crime_df[[jcol, "Total", "Safety_Index"]], on=jcol, how="left")
        merged_df = merged_df.rename(columns={"Total": "Zone_Crime_Total"})

    all_clusters = sorted(merged_df["Cluster Labels"].unique().tolist())
    with st.sidebar:
        selected_clusters = st.multiselect(
            "Filter Clusters",
            options=all_clusters,
            default=all_clusters,
        )

    filtered_df = merged_df[
        merged_df["Zone"].isin(selected_zones) & merged_df["Cluster Labels"].isin(selected_clusters)
    ].copy()

    # Hero Banner
    render_html(
        f"""
        <div class="jaipur-hero">
            <h1>PRIME PLOT</h1>
            <p><b>Jaipur Neighborhood Clustering & Livability Explorer</b> — Interactive urban intelligence across <b>{len(neig_df)} Jaipur localities</b> and <b>{len(pois_df):,} OpenStreetMap POIs</b>.
            Explore K-Means neighborhood clusters, tune your relocation priorities, compare localities side-by-side, or upload Police Zone crime data.</p>
        </div>
        """
    )

    # Top KPI Strip
    top_row = merged_df.sort_values("Amenity_Readiness_Index", ascending=False).iloc[0]
    render_html(
        f"""
        <div class="kpi-grid">
            <div class="kpi-card">
                <div class="kpi-label">Visible Localities</div>
                <div class="kpi-value">{len(filtered_df)} / {len(merged_df)}</div>
                <div class="kpi-sub">Across {len(selected_zones)} Jaipur zones</div>
            </div>
            <div class="kpi-card teal">
                <div class="kpi-label">Matched POIs ({radius_meters:,}m)</div>
                <div class="kpi-value">{len(venues_df[venues_df['Neighborhood'].isin(filtered_df['Neighborhood'])]):,}</div>
                <div class="kpi-sub">{venues_df['Venue Category'].nunique()} venue categories</div>
            </div>
            <div class="kpi-card gold">
                <div class="kpi-label">Clustering Quality</div>
                <div class="kpi-value">K = {cluster_out['selected_k']}</div>
                <div class="kpi-sub">Silhouette: {cluster_out['selected_silhouette']:.3f}</div>
            </div>
            <div class="kpi-card rose">
                <div class="kpi-label">Highest Readiness</div>
                <div class="kpi-value">{html.escape(str(top_row['Neighborhood']))}</div>
                <div class="kpi-sub">Score {top_row['Amenity_Readiness_Index']}/100 ({int(top_row['Total_POIs'])} POIs)</div>
            </div>
        </div>
        """
    )

    tab_map, tab_finder, tab_compare, tab_analytics = st.tabs(
        [
            "🗺️ Interactive Cluster Map",
            "🧭 Relocation Finder",
            "⚖️ Compare & Top-10 Venues",
            "📊 Zone Analytics & Crime CSV",
        ]
    )

    # ------------------------------------------------------------------
    # TAB 1: Interactive Cluster Map & Directory
    # ------------------------------------------------------------------
    with tab_map:
        if filtered_df.empty:
            st.warning("No neighborhoods match your active Zone / Cluster filters in the sidebar.")
        else:
            fmap = build_cluster_folium_map(
                filtered_df,
                color_by=color_by,
                wards_geojson=wards_geojson,
                show_wards=show_wards,
                map_tiles=tokens["map_tiles"],
                map_attr=tokens["map_attr"],
                cluster_profiles=cluster_out["cluster_profiles"],
                dark_mode=(theme_choice == "Midnight Neon"),
            )
            st_folium(fmap, use_container_width=True, height=530, returned_objects=[])

        st.subheader("Cluster Archetypes Summary")
        cards_html = []
        for prof in cluster_out["cluster_profiles"]:
            cl = prof["Cluster"]
            col = CLUSTER_PALETTE[cl % len(CLUSTER_PALETTE)]
            top_cats = ", ".join(f"{c} ({s:.0%})" for c, s in prof["Top_Categories"][:3])
            cards_html.append(
                f"""
                <div class="cluster-card">
                    <span class="cluster-pill" style="background:{col};">Cluster {cl} • {prof['Count']} localities</span>
                    <div class="cluster-title">{html.escape(prof['Archetype'])}</div>
                    <div class="cluster-meta">
                        <b>Mean Readiness:</b> {prof['Mean_Readiness']}/100 &nbsp;|&nbsp; <b>Mean POIs:</b> {prof['Mean_POIs']}<br>
                        <b>Defining Mix:</b> {html.escape(top_cats)}<br>
                        <b>Areas:</b> {html.escape(', '.join(prof['Neighborhoods']))}
                    </div>
                </div>
                """
            )
        render_html(f"<div class='cluster-grid'>{''.join(cards_html)}</div>")

        st.subheader("Neighborhood Explorer Table")
        display_cols = [
            "Neighborhood",
            "Zone",
            "Police_Zone",
            "Cluster Labels",
            "Cluster Archetype",
            "Total_POIs",
            "Amenity_Readiness_Index",
            "1st Most Common Venue",
            "2nd Most Common Venue",
            "3rd Most Common Venue",
        ]
        if "Safety_Index" in filtered_df.columns:
            display_cols.append("Safety_Index")
        st.dataframe(
            filtered_df[display_cols].sort_values("Amenity_Readiness_Index", ascending=False),
            width="stretch",
            hide_index=True,
            column_config={
                "Amenity_Readiness_Index": st.column_config.ProgressColumn(
                    "Readiness Index", min_value=0, max_value=100, format="%.1f"
                ),
                "Cluster Labels": st.column_config.NumberColumn("Cluster", format="%d"),
            },
        )

    # ------------------------------------------------------------------
    # TAB 2: Relocation Finder
    # ------------------------------------------------------------------
    with tab_finder:
        st.subheader("Tune Your Jaipur Lifestyle Priorities")
        st.write(
            "Adjust importance weights (`0` = don't care, `10` = essential) or pick a preset profile to rank Jaipur neighborhoods."
        )

        pcol1, pcol2, pcol3, pcol4 = st.columns(4)
        with pcol1:
            if st.button("👨‍👩‍👧 Family with Kids", width="stretch"):
                apply_preset({"Healthcare": 9, "Education": 10, "Green & Fitness": 9, "Transit Access": 5, "Daily Retail & Banking": 8})
                st.rerun()
        with pcol2:
            if st.button("💼 Young Professional", width="stretch"):
                apply_preset({"Healthcare": 5, "Education": 2, "Green & Fitness": 7, "Transit Access": 10, "Daily Retail & Banking": 9})
                st.rerun()
        with pcol3:
            if st.button("🌿 Peaceful & Healthcare", width="stretch"):
                apply_preset({"Healthcare": 10, "Education": 3, "Green & Fitness": 10, "Transit Access": 6, "Daily Retail & Banking": 7})
                st.rerun()
        with pcol4:
            if st.button("⚖️ Balanced All-Rounder", width="stretch"):
                apply_preset({p: 5 for p in PILLAR_MAP})
                st.rerun()

        scols = st.columns(5)
        for idx, pillar in enumerate(PILLAR_MAP):
            with scols[idx]:
                st.slider(pillar, min_value=0, max_value=10, key=f"w_{pillar}")

        finder_df = filtered_df.copy()
        if "Safety_Index" in finder_df.columns:
            safety_weight = st.slider(
                "Optional Safety Weight from Uploaded Crime CSV (%)",
                min_value=0,
                max_value=50,
                value=20,
                step=5,
            )
            sw = safety_weight / 100.0
            finder_df["Final_Finder_Score"] = (
                (1.0 - sw) * finder_df["Custom_Match_Score"] + sw * finder_df["Safety_Index"].fillna(finder_df["Custom_Match_Score"])
            ).round(1)
        else:
            finder_df["Final_Finder_Score"] = finder_df["Custom_Match_Score"]

        ranked_finder = finder_df.sort_values("Final_Finder_Score", ascending=False).reset_index(drop=True)

        if not ranked_finder.empty:
            top3 = ranked_finder.head(3)
            medals = ["🥇 #1 Top Match", "🥈 #2 Runner-Up", "🥉 #3 Strong Contender"]
            podium_cards = []
            for idx, (_, r) in enumerate(top3.iterrows()):
                podium_cards.append(
                    f"""
                    <div class="podium-card">
                        <div class="podium-rank">{medals[idx]}</div>
                        <div class="podium-name">{html.escape(str(r['Neighborhood']))}</div>
                        <div class="podium-score">{r['Final_Finder_Score']}/100</div>
                        <div class="cluster-meta">
                            <b>Zone:</b> {html.escape(str(r['Zone']))}<br>
                            <b>Cluster {int(r['Cluster Labels'])}:</b> {html.escape(str(r['Cluster Archetype']))}<br>
                            <b>POIs:</b> {int(r['Total_POIs'])} &nbsp;|&nbsp; <b>Parks/Fitness:</b> {int(r['Green & Fitness'])} &nbsp;|&nbsp; <b>Health:</b> {int(r['Healthcare'])}
                        </div>
                    </div>
                    """
                )
            render_html(f"<div class='podium-grid'>{''.join(podium_cards)}</div>")

            # Interactive bar breakdown for Top 10 matches
            top10 = ranked_finder.head(10).sort_values("Final_Finder_Score", ascending=True)
            fig_finder = px.bar(
                top10,
                x="Final_Finder_Score",
                y="Neighborhood",
                color="Zone",
                orientation="h",
                text="Final_Finder_Score",
                color_discrete_map=ZONE_COLORS,
                template=tokens["plotly_template"],
                title=f"Top {len(top10)} Matching Jaipur Neighborhoods (Weighted Score)",
            )
            fig_finder.update_traces(textposition="outside")
            fig_finder.update_layout(xaxis_range=[0, 110], height=430, margin=dict(l=10, r=20, t=45, b=20))
            st.plotly_chart(fig_finder, use_container_width=True)

            st.dataframe(
                ranked_finder[
                    [
                        "Neighborhood",
                        "Zone",
                        "Final_Finder_Score",
                        "Amenity_Readiness_Index",
                        "Total_POIs",
                        *PILLAR_MAP.keys(),
                        "Cluster Archetype",
                    ]
                ],
                width="stretch",
                hide_index=True,
            )

    # ------------------------------------------------------------------
    # TAB 3: Side-by-Side Comparison & Top-10 Venues
    # ------------------------------------------------------------------
    with tab_compare:
        st.subheader("Side-by-Side Neighborhood Comparison")
        all_names = sorted(merged_df["Neighborhood"].tolist())
        defaults = [n for n in ["Vaishali Nagar", "Malviya Nagar", "C-Scheme", "Mansarovar"] if n in all_names]
        compare_picks = st.multiselect(
            "Select 2 to 4 neighborhoods to compare",
            options=all_names,
            default=defaults[:4],
            max_selections=4,
        )

        if len(compare_picks) >= 1:
            sub_comp = merged_df[merged_df["Neighborhood"].isin(compare_picks)].copy()
            # Normalize pillars against city max for clear Radar comparison
            pillar_cols = list(PILLAR_MAP.keys())
            radar_fig = go.Figure()
            for idx, (_, row) in enumerate(sub_comp.iterrows()):
                vals = [
                    round(100.0 * float(row[p]) / max(1.0, float(merged_df[p].max())), 1)
                    for p in pillar_cols
                ]
                vals_closed = vals + [vals[0]]
                cats_closed = pillar_cols + [pillar_cols[0]]
                radar_fig.add_trace(
                    go.Scatterpolar(
                        r=vals_closed,
                        theta=cats_closed,
                        fill="toself",
                        name=row["Neighborhood"],
                        line=dict(color=CLUSTER_PALETTE[idx % len(CLUSTER_PALETTE)], width=2.5),
                    )
                )
            radar_fig.update_layout(
                polar=dict(radialaxis=dict(visible=True, range=[0, 100])),
                template=tokens["plotly_template"],
                title="Normalized Pillar Strength (0–100 Relative to City Leader)",
                height=440,
            )
            c_left, c_right = st.columns([1.15, 1.0])
            with c_left:
                st.plotly_chart(radar_fig, use_container_width=True)
            with c_right:
                st.markdown("#### Key Metrics Comparison")
                comp_table = (
                    sub_comp[
                        ["Neighborhood", "Zone", "Cluster Archetype", "Total_POIs", "Amenity_Readiness_Index", *pillar_cols]
                    ]
                    .set_index("Neighborhood")
                    .T.astype(str)
                )
                st.dataframe(comp_table, width="stretch")

        st.divider()
        st.subheader("Top-10 Most Common Venues Explorer")
        venue_table_cols = ["Neighborhood", "Zone", "Cluster Labels"] + [
            c for c in merged_df.columns if "Most Common Venue" in c
        ]
        search_hood = st.text_input("Filter table by neighborhood or venue keyword", placeholder="e.g. Raja Park or Cafe")
        v_df = filtered_df[venue_table_cols].copy()
        if search_hood.strip():
            q = search_hood.strip().lower()
            mask = v_df.apply(lambda r: r.astype(str).str.lower().str.contains(q, regex=False).any(), axis=1)
            v_df = v_df[mask]
        st.dataframe(v_df.sort_values("Neighborhood"), width="stretch", hide_index=True)

        inspect_one = st.selectbox("Inspect full POI category breakdown for a locality", options=all_names, index=0)
        one_venues = venues_df[venues_df["Neighborhood"] == inspect_one]
        if not one_venues.empty:
            cat_counts = one_venues["Venue Category"].value_counts().reset_index()
            cat_counts.columns = ["Venue Category", "Count"]
            fig_cat = px.bar(
                cat_counts.head(15).sort_values("Count", ascending=True),
                x="Count",
                y="Venue Category",
                orientation="h",
                text="Count",
                color="Count",
                color_continuous_scale=["#38BDF8", "#22D3EE", "#A78BFA"],
                template=tokens["plotly_template"],
                title=f"Top OSM Venue Categories within {radius_meters:,}m of {inspect_one} ({len(one_venues)} POIs)",
            )
            fig_cat.update_layout(coloraxis_showscale=False, height=420)
            st.plotly_chart(fig_cat, use_container_width=True)

    # ------------------------------------------------------------------
    # TAB 4: Zone Analytics & Optional Crime CSV Import
    # ------------------------------------------------------------------
    with tab_analytics:
        st.subheader("Zone-Level Amenity Density & Clustering Diagnostics")
        zone_means = merged_df.groupby("Zone")[list(PILLAR_MAP.keys())].mean().round(1).reset_index()
        zone_melt = zone_means.melt(id_vars="Zone", var_name="Livability Pillar", value_name="Mean POIs")
        fig_zone = px.bar(
            zone_melt,
            x="Zone",
            y="Mean POIs",
            color="Livability Pillar",
            barmode="group",
            color_discrete_sequence=["#22D3EE", "#34D399", "#A78BFA", "#38BDF8", "#F472B6"],
            template=tokens["plotly_template"],
            title=f"Mean Essential Amenities per Locality ({radius_meters:,}m) Across Jaipur Zones",
        )
        fig_zone.update_layout(height=400)
        st.plotly_chart(fig_zone, use_container_width=True)

        k_df = cluster_out["k_metrics_df"]
        k1, k2 = st.columns(2)
        with k1:
            fig_elbow = px.line(
                k_df, x="k", y="inertia", markers=True, template=tokens["plotly_template"],
                title="Elbow Method (Inertia vs. K)",
            )
            fig_elbow.add_vline(x=cluster_out["selected_k"], line_dash="dash", line_color=tokens["primary"])
            st.plotly_chart(fig_elbow, use_container_width=True)
        with k2:
            fig_sil = px.line(
                k_df, x="k", y="silhouette", markers=True, template=tokens["plotly_template"],
                title="Silhouette Score vs. K",
            )
            fig_sil.add_vline(x=cluster_out["selected_k"], line_dash="dash", line_color=tokens["secondary"])
            st.plotly_chart(fig_sil, use_container_width=True)

        st.divider()
        st.subheader("Optional Jaipur Police Zone Crime CSV Import")
        st.info(
            "Jaipur does not publish public ward/colony crime CSVs. You can upload your own **Police_Zone** "
            "(`North`, `South`, `East`, `West`) or **Zone** crime CSV here to integrate a Safety Index into the Explorer & Relocation Finder."
        )

        ucol1, ucol2, ucol3 = st.columns([1.4, 1.0, 1.0])
        with ucol1:
            uploaded_csv = st.file_uploader("Upload Crime CSV", type=["csv"])
        with ucol2:
            st.download_button(
                "⬇️ Download CSV Template",
                data=sample_crime_csv_bytes(),
                file_name="jaipur_zone_crime_template.csv",
                mime="text/csv",
                width="stretch",
            )
        with ucol3:
            if st.button("🧪 Load Illustrative Sample Data", width="stretch"):
                import io
                demo_df = pd.read_csv(io.BytesIO(sample_crime_csv_bytes()))
                cleaned, jcol, errs = validate_and_process_crime_csv(demo_df, neig_df)
                if cleaned is not None:
                    st.session_state["crime_df"] = cleaned
                    st.session_state["crime_join_col"] = jcol
                    st.session_state["crime_is_demo"] = True
                    st.rerun()

        if uploaded_csv is not None:
            sig = f"{uploaded_csv.name}:{uploaded_csv.size}"
            if sig != st.session_state.get("last_crime_sig"):
                try:
                    raw_up = pd.read_csv(uploaded_csv)
                    cleaned, jcol, errs = validate_and_process_crime_csv(raw_up, neig_df)
                    if errs:
                        for err in errs:
                            st.error(err)
                    elif cleaned is not None:
                        st.session_state["crime_df"] = cleaned
                        st.session_state["crime_join_col"] = jcol
                        st.session_state["crime_is_demo"] = False
                        st.session_state["last_crime_sig"] = sig
                        st.rerun()
                except Exception as exc:
                    st.error(f"Could not parse CSV: {exc}")
            elif st.session_state["crime_df"] is not None:
                st.success(f"Loaded `{uploaded_csv.name}` joined on `{st.session_state['crime_join_col']}`.")

        if st.session_state["crime_df"] is not None:
            cdf = st.session_state["crime_df"]
            jcol = st.session_state["crime_join_col"]
            if st.session_state["crime_is_demo"]:
                st.warning("Showing **illustrative sample numbers** (not official NCRB counts). Upload your own CSV to replace.")
            c1, c2 = st.columns([1.2, 1.0])
            with c1:
                fig_cr = px.bar(
                    cdf.sort_values("Total", ascending=True),
                    x="Total",
                    y=jcol,
                    orientation="h",
                    color="Safety_Index",
                    text="Total",
                    color_continuous_scale=["#16A34A", "#F59E0B", "#E0522D"],
                    template=tokens["plotly_template"],
                    title=f"Total Reported Incidents by {jcol}",
                )
                st.plotly_chart(fig_cr, use_container_width=True)
            with c2:
                st.dataframe(cdf, width="stretch", hide_index=True)
                if st.button("Clear Uploaded Crime Data"):
                    st.session_state["crime_df"] = None
                    st.session_state["crime_join_col"] = ""
                    st.session_state["crime_is_demo"] = False
                    st.rerun()


    render_html(
        """
        <div style="margin-top:1.75rem;padding-top:1rem;border-top:1px solid var(--j-border);display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:0.5rem 1rem;font-size:0.86rem;color:var(--j-muted);">
            <div><b>PRIME PLOT</b> · Jaipur Neighborhood Clustering &amp; Livability Explorer</div>
            <div style="font-weight:600;color:var(--j-text);">Developed by <span style="color:var(--j-primary);font-weight:800;">HASHIR</span> &amp; <span style="color:var(--j-primary);font-weight:800;">PEEYUSH</span></div>
        </div>
        """
    )


if __name__ == "__main__":
    main()
