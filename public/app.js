/* PRIME PLOT — Client-side Jaipur Neighborhood Clustering & Livability Explorer */
(() => {
  "use strict";

  const PRESETS = {
    family: { Healthcare: 9, Education: 10, "Green & Fitness": 9, "Transit Access": 5, "Daily Retail & Banking": 8 },
    pro: { Healthcare: 5, Education: 2, "Green & Fitness": 7, "Transit Access": 10, "Daily Retail & Banking": 9 },
    peaceful: { Healthcare: 10, Education: 3, "Green & Fitness": 10, "Transit Access": 6, "Daily Retail & Banking": 7 },
    balanced: { Healthcare: 5, Education: 5, "Green & Fitness": 5, "Transit Access": 5, "Daily Retail & Banking": 5 },
  };

  const state = {
    data: null,
    wards: null,
    theme: "dark",
    radius: 1500,
    k: 6,
    colorBy: "cluster",
    showWards: true,
    selectedZones: new Set(),
    selectedClusters: new Set(),
    weights: { ...PRESETS.balanced },
    comparePicks: ["Vaishali Nagar", "Malviya Nagar", "C-Scheme", "Mansarovar"],
    venueQuery: "",
    inspectLocality: "MI Road",
    crimeData: null, // { joinCol, rows, byKey, isDemo }
    safetyWeightPct: 20,
  };

  let map = null;
  let markersLayer = null;
  let wardsLayer = null;
  const charts = {};

  function escapeHtml(val) {
    return String(val ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function themePalette() {
    const dark = state.theme === "dark";
    return {
      text: dark ? "#F1F5F9" : "#0F172A",
      muted: dark ? "#94A3B8" : "#475569",
      grid: dark ? "rgba(148,163,184,0.14)" : "rgba(15,23,42,0.08)",
      primary: dark ? "#22D3EE" : "#0284C7",
      secondary: dark ? "#34D399" : "#059669",
      accent: dark ? "#A78BFA" : "#7C3AED",
      rose: dark ? "#38BDF8" : "#0891B2",
    };
  }

  function getRadiusSlice() {
    return state.data.by_radius[String(state.radius)];
  }

  function getClusterSlice() {
    return getRadiusSlice().clusters[String(state.k)];
  }

  function getMergedLocalities() {
    const rSlice = getRadiusSlice();
    const cSlice = getClusterSlice();
    const profById = new Map(cSlice.profiles.map((p) => [p.cluster, p]));
    const totalW = Object.values(state.weights).reduce((a, b) => a + Math.max(0, b), 0);

    return state.data.localities.map((loc) => {
      const stats = rSlice.neighborhoods[loc.name] || {
        total_pois: 0,
        readiness: 0,
        pillars: {},
        pillar_scores: {},
        top_10_venues: Array(10).fill("N/A"),
        category_counts: {},
      };
      const clusterId = cSlice.labels[loc.name] ?? 0;
      const prof = profById.get(clusterId);

      let matchScore = stats.readiness;
      if (totalW > 0) {
        let weighted = 0;
        for (const p of state.data.meta.pillars) {
          weighted += (stats.pillar_scores[p] || 0) * Math.max(0, state.weights[p] || 0);
        }
        matchScore = Math.round((weighted / totalW) * 10) / 10;
      }

      let safetyIndex = null;
      if (state.crimeData) {
        const key = state.crimeData.joinCol === "Police_Zone" ? loc.police_zone : loc.zone;
        const found = state.crimeData.byKey.get(key);
        if (found) safetyIndex = found.Safety_Index;
      }

      const sw = state.crimeData ? state.safetyWeightPct / 100 : 0;
      const finalFinderScore =
        safetyIndex !== null
          ? Math.round(((1 - sw) * matchScore + sw * safetyIndex) * 10) / 10
          : matchScore;

      return {
        ...loc,
        ...stats,
        cluster: clusterId,
        archetype: prof ? prof.archetype : "Mixed Localities",
        matchScore,
        safetyIndex,
        finalFinderScore,
      };
    });
  }

  function getFilteredLocalities(merged) {
    return merged.filter(
      (item) => state.selectedZones.has(item.zone) && state.selectedClusters.has(item.cluster)
    );
  }

  function setupTabs() {
    const tabs = Array.from(document.querySelectorAll('[role="tab"]'));
    const panels = Array.from(document.querySelectorAll('[role="tabpanel"]'));

    function activateTab(tab, focusIt = false) {
      tabs.forEach((t, idx) => {
        const active = t === tab;
        t.setAttribute("aria-selected", String(active));
        t.setAttribute("tabindex", active ? "0" : "-1");
        panels[idx].hidden = !active;
      });
      if (focusIt) {
        tab.focus();
      }
      tab.scrollIntoView({ block: "nearest", inline: "nearest" });
      if (tab.id === "tab-map" && map) {
        setTimeout(() => map.invalidateSize(), 60);
      }
      Object.values(charts).forEach((ch) => ch && ch.resize());
    }

    tabs.forEach((tab, index) => {
      tab.addEventListener("click", () => activateTab(tab));
      tab.addEventListener("keydown", (e) => {
        let next = null;
        if (e.key === "ArrowRight") next = (index + 1) % tabs.length;
        else if (e.key === "ArrowLeft") next = (index - 1 + tabs.length) % tabs.length;
        else if (e.key === "Home") next = 0;
        else if (e.key === "End") next = tabs.length - 1;
        if (next !== null) {
          e.preventDefault();
          activateTab(tabs[next], true);
        }
      });
    });
  }

  function initMap() {
    const [lat, lon] = state.data.meta.center;
    map = L.map("jaipur-map", { zoomControl: true }).setView([lat, lon], 11.5);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: "&copy; OpenStreetMap contributors",
      maxZoom: 18,
    }).addTo(map);

    if (state.wards && state.wards.features) {
      wardsLayer = L.geoJSON(state.wards, {
        style: { color: "#9C6644", weight: 1, fillOpacity: 0.04 },
      });
      if (state.showWards) wardsLayer.addTo(map);
    }

    markersLayer = L.layerGroup().addTo(map);
  }

  function updateSidebarControls() {
    const zones = Array.from(new Set(state.data.localities.map((l) => l.zone))).sort();
    if (state.selectedZones.size === 0) zones.forEach((z) => state.selectedZones.add(z));

    const zoneWrap = document.getElementById("zone-filters");
    zoneWrap.innerHTML = zones
      .map(
        (z) =>
          `<button type="button" class="pill-toggle" data-zone="${escapeHtml(z)}" aria-pressed="${state.selectedZones.has(
            z
          )}">${escapeHtml(z)}</button>`
      )
      .join("");

    zoneWrap.querySelectorAll("button").forEach((btn) => {
      btn.addEventListener("click", () => {
        const z = btn.dataset.zone;
        if (state.selectedZones.has(z) && state.selectedZones.size > 1) {
          state.selectedZones.delete(z);
        } else {
          state.selectedZones.add(z);
        }
        renderAll();
      });
    });

    renderClusterFilterPills();
  }

  function renderClusterFilterPills() {
    const profiles = getClusterSlice().profiles;
    const validIds = new Set(profiles.map((p) => p.cluster));
    const kept = Array.from(state.selectedClusters).filter((id) => validIds.has(id));
    if (kept.length === 0) {
      validIds.forEach((id) => state.selectedClusters.add(id));
    } else {
      state.selectedClusters = new Set(kept);
    }

    const wrap = document.getElementById("cluster-filters");
    wrap.innerHTML = profiles
      .map(
        (p) =>
          `<button type="button" class="pill-toggle" data-cl="${p.cluster}" aria-pressed="${state.selectedClusters.has(
            p.cluster
          )}">Cluster ${p.cluster}</button>`
      )
      .join("");

    wrap.querySelectorAll("button").forEach((btn) => {
      btn.addEventListener("click", () => {
        const cl = Number(btn.dataset.cl);
        if (state.selectedClusters.has(cl) && state.selectedClusters.size > 1) {
          state.selectedClusters.delete(cl);
        } else {
          state.selectedClusters.add(cl);
        }
        renderAll();
      });
    });
  }

  function renderHeroAndKpis(merged, filtered) {
    const rSlice = getRadiusSlice();
    const cSlice = getClusterSlice();
    document.getElementById("hero-summary").innerHTML =
      `<strong>Jaipur Neighborhood Clustering &amp; Livability Explorer</strong> — Interactive urban intelligence across ` +
      `<strong>${state.data.localities.length} Jaipur localities</strong> and ` +
      `<strong>${state.data.meta.total_pois.toLocaleString()} OpenStreetMap POIs</strong>. ` +
      `Explore K-Means neighborhood clusters, tune relocation priorities, compare localities side-by-side, or load Zone crime data.`;

    const visibleMatched = filtered.reduce((acc, row) => acc + row.total_pois, 0);
    const topLeader = [...merged].sort((a, b) => b.readiness - a.readiness)[0];

    document.getElementById("kpi-grid").innerHTML = `
      <div class="kpi-card">
        <div class="kpi-label">Visible Localities</div>
        <div class="kpi-value">${filtered.length} / ${merged.length}</div>
        <div class="kpi-sub">Across ${state.selectedZones.size} Jaipur zones</div>
      </div>
      <div class="kpi-card teal">
        <div class="kpi-label">Matched POIs (${state.radius.toLocaleString()}m)</div>
        <div class="kpi-value">${visibleMatched.toLocaleString()}</div>
        <div class="kpi-sub">${rSlice.unique_categories} OSM venue categories</div>
      </div>
      <div class="kpi-card gold">
        <div class="kpi-label">Clustering Quality</div>
        <div class="kpi-value">K = ${state.k}</div>
        <div class="kpi-sub">Silhouette: ${cSlice.silhouette.toFixed(3)}</div>
      </div>
      <div class="kpi-card rose">
        <div class="kpi-label">Highest Readiness</div>
        <div class="kpi-value">${escapeHtml(topLeader.name)}</div>
        <div class="kpi-sub">Score ${topLeader.readiness}/100 (${topLeader.total_pois} POIs)</div>
      </div>
    `;
  }

  function renderMapAndExplorer(filtered) {
    const palette = state.data.meta.cluster_palette;
    const zoneColors = state.data.meta.zone_colors;
    const cSlice = getClusterSlice();

    if (wardsLayer) {
      if (state.showWards && !map.hasLayer(wardsLayer)) wardsLayer.addTo(map);
      if (!state.showWards && map.hasLayer(wardsLayer)) map.removeLayer(wardsLayer);
    }

    markersLayer.clearLayers();
    filtered.forEach((row) => {
      let col = palette[row.cluster % palette.length];
      if (state.colorBy === "zone") col = zoneColors[row.zone] || "#3B82F6";
      else if (state.colorBy === "readiness") {
        col = row.readiness >= 75 ? "#16A34A" : row.readiness >= 50 ? "#F59E0B" : "#E0522D";
      }

      const radiusPx = 7 + Math.min(6, Math.floor(row.total_pois / 80));
      const marker = L.circleMarker([row.lat, row.lon], {
        radius: radiusPx,
        color: col,
        weight: 2,
        fillColor: col,
        fillOpacity: 0.84,
      });

      const popupHtml = `
        <div style="font-family:sans-serif;font-size:13px;min-width:210px;">
          <strong>${escapeHtml(row.name)}</strong><br>
          <span style="opacity:0.78;">${escapeHtml(row.zone)} &bull; ${escapeHtml(row.archetype)}</span>
          <hr style="margin:5px 0;border:0;border-top:1px solid rgba(148,163,184,0.3);">
          <strong>Cluster:</strong> ${row.cluster} | <strong>Readiness:</strong> ${row.readiness}/100<br>
          <strong>Matched POIs:</strong> ${row.total_pois}<br>
          <strong>Top 3:</strong> ${row.top_10_venues.slice(0, 3).map(escapeHtml).join(", ")}
        </div>
      `;
      marker.bindPopup(popupHtml);
      marker.bindTooltip(`${row.name} (Cluster ${row.cluster} | Readiness ${row.readiness})`);
      marker.addTo(markersLayer);
    });

    const legendItems = [];
    if (state.colorBy === "cluster") {
      cSlice.profiles.forEach((p) => {
        legendItems.push([palette[p.cluster % palette.length], `Cluster ${p.cluster}: ${p.archetype} (${p.count})`]);
      });
    } else if (state.colorBy === "zone") {
      Object.entries(zoneColors).forEach(([z, c]) => legendItems.push([c, z]));
    } else {
      legendItems.push(["#16A34A", "High Readiness (75+)"]);
      legendItems.push(["#F59E0B", "Moderate Readiness (50–74)"]);
      legendItems.push(["#E0522D", "Developing Coverage (<50)"]);
    }

    document.getElementById("map-legend").innerHTML =
      `<strong>Legend (${escapeHtml(state.colorBy)})</strong>` +
      legendItems
        .map(
          ([c, lbl]) =>
            `<div class="legend-item"><span class="legend-dot" style="background:${c};"></span><span>${escapeHtml(lbl)}</span></div>`
        )
        .join("");

    // Cluster cards
    document.getElementById("cluster-cards").innerHTML = cSlice.profiles
      .map((p) => {
        const col = palette[p.cluster % palette.length];
        const mix = p.top_categories
          .slice(0, 3)
          .map(([c, s]) => `${c} (${Math.round(s * 100)}%)`)
          .join(", ");
        return `
          <article class="cluster-card">
            <span class="cluster-pill" style="background:${col};">Cluster ${p.cluster} &bull; ${p.count} localities</span>
            <h3 class="cluster-title">${escapeHtml(p.archetype)}</h3>
            <div class="cluster-meta">
              <strong>Mean Readiness:</strong> ${p.mean_readiness}/100 | <strong>Mean POIs:</strong> ${p.mean_pois}<br>
              <strong>Defining Mix:</strong> ${escapeHtml(mix)}<br>
              <strong>Areas:</strong> ${escapeHtml(p.neighborhoods.join(", "))}
            </div>
          </article>
        `;
      })
      .join("");

    // Explorer table
    const showSafety = state.crimeData !== null;
    document.querySelectorAll(".safety-col").forEach((el) => (el.hidden = !showSafety));
    const sorted = [...filtered].sort((a, b) => b.readiness - a.readiness);
    document.getElementById("explorer-tbody").innerHTML = sorted
      .map(
        (r) => `
        <tr>
          <th scope="row">${escapeHtml(r.name)}</th>
          <td>${escapeHtml(r.zone)}</td>
          <td>${escapeHtml(r.police_zone)}</td>
          <td>${r.cluster}</td>
          <td>${escapeHtml(r.archetype)}</td>
          <td>${r.total_pois}</td>
          <td>
            <span class="readiness-bar">
              <span class="readiness-track"><span class="readiness-fill" style="inline-size:${Math.min(100, r.readiness)}%;"></span></span>
              <span>${r.readiness.toFixed(1)}</span>
            </span>
          </td>
          <td>${escapeHtml(r.top_10_venues[0])}</td>
          <td>${escapeHtml(r.top_10_venues[1])}</td>
          <td>${escapeHtml(r.top_10_venues[2])}</td>
          ${showSafety ? `<td>${r.safetyIndex !== null ? r.safetyIndex.toFixed(1) : "—"}</td>` : ""}
        </tr>
      `
      )
      .join("");
  }

  function upsertChart(id, config) {
    if (charts[id]) {
      charts[id].destroy();
    }
    const ctx = document.getElementById(id).getContext("2d");
    charts[id] = new Chart(ctx, config);
  }

  function setupFinderSliders() {
    const wrap = document.getElementById("finder-sliders");
    wrap.innerHTML = state.data.meta.pillars
      .map(
        (p) => `
        <div class="control-group">
          <label for="slider-${escapeHtml(p)}" class="control-label">
            <span>${escapeHtml(p)}</span>
            <strong id="val-${escapeHtml(p)}">${state.weights[p]}</strong>
          </label>
          <input id="slider-${escapeHtml(p)}" data-pillar="${escapeHtml(p)}" type="range" min="0" max="10" step="1" value="${state.weights[p]}">
        </div>
      `
      )
      .join("");

    wrap.querySelectorAll('input[type="range"]').forEach((inp) => {
      inp.addEventListener("input", () => {
        const p = inp.dataset.pillar;
        state.weights[p] = Number(inp.value);
        document.getElementById(`val-${p}`).textContent = inp.value;
        renderFinder(getFilteredLocalities(getMergedLocalities()));
      });
    });

    document.querySelectorAll("[data-preset]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const preset = PRESETS[btn.dataset.preset];
        Object.assign(state.weights, preset);
        state.data.meta.pillars.forEach((p) => {
          const slider = document.getElementById(`slider-${p}`);
          const lbl = document.getElementById(`val-${p}`);
          if (slider) slider.value = state.weights[p];
          if (lbl) lbl.textContent = state.weights[p];
        });
        renderFinder(getFilteredLocalities(getMergedLocalities()));
      });
    });
  }

  function renderFinder(filtered) {
    const tp = themePalette();
    const safetyWrap = document.getElementById("safety-weight-wrap");
    safetyWrap.hidden = state.crimeData === null;

    const ranked = [...filtered].sort((a, b) => b.finalFinderScore - a.finalFinderScore);
    const medals = ["🥇 #1 Top Match", "🥈 #2 Runner-Up", "🥉 #3 Strong Contender"];

    document.getElementById("podium-grid").innerHTML = ranked
      .slice(0, 3)
      .map(
        (r, i) => `
        <article class="podium-card">
          <div class="podium-rank">${medals[i]}</div>
          <div class="podium-name">${escapeHtml(r.name)}</div>
          <div class="podium-score">${r.finalFinderScore}/100</div>
          <div class="cluster-meta">
            <strong>Zone:</strong> ${escapeHtml(r.zone)}<br>
            <strong>Cluster ${r.cluster}:</strong> ${escapeHtml(r.archetype)}<br>
            <strong>POIs:</strong> ${r.total_pois} | <strong>Parks:</strong> ${r.pillars["Green & Fitness"] || 0} | <strong>Health:</strong> ${r.pillars.Healthcare || 0}
          </div>
        </article>
      `
      )
      .join("");

    const top10 = ranked.slice(0, 10);
    const zColors = state.data.meta.zone_colors;
    upsertChart("chart-finder", {
      type: "bar",
      data: {
        labels: top10.map((r) => r.name),
        datasets: [
          {
            label: "Weighted Match Score",
            data: top10.map((r) => r.finalFinderScore),
            backgroundColor: top10.map((r) => zColors[r.zone] || tp.primary),
            borderRadius: 6,
          },
        ],
      },
      options: {
        indexAxis: "y",
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } },
        scales: {
          x: { min: 0, max: 105, ticks: { color: tp.text }, grid: { color: tp.grid } },
          y: { ticks: { color: tp.text }, grid: { display: false } },
        },
      },
    });

    document.getElementById("finder-tbody").innerHTML = ranked
      .map(
        (r, idx) => `
        <tr>
          <td>#${idx + 1}</td>
          <th scope="row">${escapeHtml(r.name)}</th>
          <td>${escapeHtml(r.zone)}</td>
          <td><strong>${r.finalFinderScore.toFixed(1)}</strong></td>
          <td>${r.readiness.toFixed(1)}</td>
          <td>${r.total_pois}</td>
          <td>${r.pillars.Healthcare || 0}</td>
          <td>${r.pillars.Education || 0}</td>
          <td>${r.pillars["Green & Fitness"] || 0}</td>
          <td>${r.pillars["Transit Access"] || 0}</td>
          <td>${r.pillars["Daily Retail & Banking"] || 0}</td>
          <td>${escapeHtml(r.archetype)}</td>
        </tr>
      `
      )
      .join("");
  }

  function setupCompareControls() {
    const names = state.data.localities.map((l) => l.name).sort();
    const selWrap = document.getElementById("compare-selector");
    selWrap.innerHTML = names
      .map(
        (n) =>
          `<button type="button" class="pill-toggle" data-cmp="${escapeHtml(n)}" aria-pressed="${state.comparePicks.includes(
            n
          )}">${escapeHtml(n)}</button>`
      )
      .join("");

    selWrap.querySelectorAll("button").forEach((btn) => {
      btn.addEventListener("click", () => {
        const name = btn.dataset.cmp;
        const idx = state.comparePicks.indexOf(name);
        if (idx >= 0) {
          if (state.comparePicks.length > 1) state.comparePicks.splice(idx, 1);
        } else if (state.comparePicks.length < 4) {
          state.comparePicks.push(name);
        } else {
          state.comparePicks.shift();
          state.comparePicks.push(name);
        }
        selWrap.querySelectorAll("button").forEach((b) => {
          b.setAttribute("aria-pressed", String(state.comparePicks.includes(b.dataset.cmp)));
        });
        renderCompareAndVenues(getMergedLocalities(), getFilteredLocalities(getMergedLocalities()));
      });
    });

    const inspectSel = document.getElementById("inspect-locality");
    inspectSel.innerHTML = names
      .map((n) => `<option value="${escapeHtml(n)}" ${n === state.inspectLocality ? "selected" : ""}>${escapeHtml(n)}</option>`)
      .join("");
    inspectSel.addEventListener("change", () => {
      state.inspectLocality = inspectSel.value;
      renderCategoryInspect(getMergedLocalities());
    });

    document.getElementById("venue-search").addEventListener("input", (e) => {
      state.venueQuery = e.target.value;
      renderTop10Table(getFilteredLocalities(getMergedLocalities()));
    });
  }

  function renderCompareAndVenues(merged, filtered) {
    const tp = themePalette();
    const palette = state.data.meta.cluster_palette;
    const pillars = state.data.meta.pillars;
    const picks = merged.filter((m) => state.comparePicks.includes(m.name));

    const maxByPillar = {};
    pillars.forEach((p) => {
      maxByPillar[p] = Math.max(1, ...merged.map((m) => m.pillars[p] || 0));
    });

    upsertChart("chart-radar", {
      type: "radar",
      data: {
        labels: pillars,
        datasets: picks.map((row, idx) => {
          const c = palette[row.cluster % palette.length];
          return {
            label: row.name,
            data: pillars.map((p) => Math.round((100 * (row.pillars[p] || 0)) / maxByPillar[p] * 10) / 10),
            borderColor: c,
            backgroundColor: `${c}2E`,
            borderWidth: 2.2,
          };
        }),
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { labels: { color: tp.text } } },
        scales: {
          r: {
            min: 0,
            max: 100,
            ticks: { backdropColor: "transparent", color: tp.muted },
            grid: { color: tp.grid },
            angleLines: { color: tp.grid },
            pointLabels: { color: tp.text, font: { size: 11 } },
          },
        },
      },
    });

    document.getElementById("compare-thead").innerHTML =
      `<tr><th scope="col">Metric</th>${picks.map((p) => `<th scope="col">${escapeHtml(p.name)}</th>`).join("")}</tr>`;
    const metricRows = [
      ["Zone", (r) => r.zone],
      ["Cluster", (r) => `${r.cluster} (${r.archetype})`],
      ["Total POIs", (r) => r.total_pois],
      ["Amenity Readiness", (r) => `${r.readiness}/100`],
      ...pillars.map((p) => [p, (r) => r.pillars[p] || 0]),
    ];
    document.getElementById("compare-tbody").innerHTML = metricRows
      .map(
        ([label, fn]) =>
          `<tr><th scope="row">${escapeHtml(label)}</th>${picks.map((r) => `<td>${escapeHtml(fn(r))}</td>`).join("")}</tr>`
      )
      .join("");

    renderTop10Table(filtered);
    renderCategoryInspect(merged);
  }

  function renderTop10Table(filtered) {
    const q = state.venueQuery.trim().toLowerCase();
    const rows = [...filtered]
      .filter((r) => {
        if (!q) return true;
        return (
          r.name.toLowerCase().includes(q) ||
          r.zone.toLowerCase().includes(q) ||
          r.top_10_venues.some((v) => v.toLowerCase().includes(q))
        );
      })
      .sort((a, b) => a.name.localeCompare(b.name));

    document.getElementById("top10-tbody").innerHTML = rows
      .map(
        (r) => `
        <tr>
          <th scope="row">${escapeHtml(r.name)}</th>
          <td>${escapeHtml(r.zone)}</td>
          <td>${r.cluster}</td>
          ${r.top_10_venues.map((v) => `<td>${escapeHtml(v)}</td>`).join("")}
        </tr>
      `
      )
      .join("");
  }

  function renderCategoryInspect(merged) {
    const tp = themePalette();
    const item = merged.find((m) => m.name === state.inspectLocality) || merged[0];
    document.getElementById("inspect-title").textContent =
      `Top OSM Venue Categories within ${state.radius.toLocaleString()}m of ${item.name} (${item.total_pois} POIs)`;

    const entries = Object.entries(item.category_counts || {}).slice(0, 15);
    upsertChart("chart-category", {
      type: "bar",
      data: {
        labels: entries.map(([k]) => k),
        datasets: [
          {
            label: "POI Count",
            data: entries.map(([, v]) => v),
            backgroundColor: tp.primary,
            borderRadius: 5,
          },
        ],
      },
      options: {
        indexAxis: "y",
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } },
        scales: {
          x: { ticks: { color: tp.text }, grid: { color: tp.grid } },
          y: { ticks: { color: tp.text }, grid: { display: false } },
        },
      },
    });
  }

  function renderAnalytics(merged) {
    const tp = themePalette();
    const rSlice = getRadiusSlice();
    const zones = Array.from(new Set(merged.map((m) => m.zone))).sort();
    const pillars = state.data.meta.pillars;
    const pColors = ["#22D3EE", "#34D399", "#A78BFA", "#38BDF8", "#F472B6"];

    upsertChart("chart-zone", {
      type: "bar",
      data: {
        labels: zones,
        datasets: pillars.map((p, idx) => ({
          label: p,
          data: zones.map((z) => {
            const sub = merged.filter((m) => m.zone === z);
            const avg = sub.reduce((a, b) => a + (b.pillars[p] || 0), 0) / Math.max(1, sub.length);
            return Math.round(avg * 10) / 10;
          }),
          backgroundColor: pColors[idx % pColors.length],
          borderRadius: 4,
        })),
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { labels: { color: tp.text } } },
        scales: {
          x: { ticks: { color: tp.text }, grid: { display: false } },
          y: { ticks: { color: tp.text }, grid: { color: tp.grid } },
        },
      },
    });

    const km = rSlice.k_metrics;
    upsertChart("chart-elbow", {
      type: "line",
      data: {
        labels: km.map((d) => `K=${d.k}`),
        datasets: [
          {
            label: "Inertia",
            data: km.map((d) => d.inertia),
            borderColor: tp.primary,
            backgroundColor: tp.primary,
            pointRadius: km.map((d) => (d.k === state.k ? 8 : 4)),
            tension: 0.2,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { labels: { color: tp.text } } },
        scales: {
          x: { ticks: { color: tp.text }, grid: { color: tp.grid } },
          y: { ticks: { color: tp.text }, grid: { color: tp.grid } },
        },
      },
    });

    upsertChart("chart-silhouette", {
      type: "line",
      data: {
        labels: km.map((d) => `K=${d.k}`),
        datasets: [
          {
            label: "Silhouette Score",
            data: km.map((d) => d.silhouette),
            borderColor: tp.secondary,
            backgroundColor: tp.secondary,
            pointRadius: km.map((d) => (d.k === state.k ? 8 : 4)),
            tension: 0.2,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { labels: { color: tp.text } } },
        scales: {
          x: { ticks: { color: tp.text }, grid: { color: tp.grid } },
          y: { ticks: { color: tp.text }, grid: { color: tp.grid } },
        },
      },
    });

    renderCrimeSection();
  }

  function parseCsvText(csvText) {
    const lines = csvText
      .replace(/\r\n/g, "\n")
      .replace(/\r/g, "\n")
      .split("\n")
      .filter((l) => l.trim().length > 0);
    if (lines.length < 2) throw new Error("CSV must contain a header row and at least one data row.");

    const splitLine = (line) => {
      const cells = [];
      let cur = "";
      let inQuotes = false;
      for (let i = 0; i < line.length; i += 1) {
        const ch = line[i];
        if (ch === '"') inQuotes = !inQuotes;
        else if (ch === "," && !inQuotes) {
          cells.push(cur.trim());
          cur = "";
        } else cur += ch;
      }
      cells.push(cur.trim());
      return cells;
    };

    const headers = splitLine(lines[0]);
    const joinCol = headers.find((h) => h === "Police_Zone" || h === "Zone");
    if (!joinCol) throw new Error("CSV must include a 'Police_Zone' (North/South/East/West) or 'Zone' column.");

    const rows = lines.slice(1).map((line) => {
      const vals = splitLine(line);
      const obj = {};
      headers.forEach((h, i) => (obj[h] = vals[i] ?? ""));
      return obj;
    });

    const numericCols = headers.filter(
      (h) => h !== joinCol && rows.every((r) => r[h] !== "" && !Number.isNaN(Number(r[h])))
    );
    if (numericCols.length === 0) throw new Error("CSV must contain at least one numeric crime count column.");

    const validKeys = new Set(
      state.data.localities.map((l) => (joinCol === "Police_Zone" ? l.police_zone : l.zone))
    );

    const agg = new Map();
    rows.forEach((r) => {
      const key = String(r[joinCol]).trim();
      if (!validKeys.has(key)) return;
      const cur = agg.get(key) || { [joinCol]: key };
      numericCols.forEach((c) => {
        cur[c] = (cur[c] || 0) + Number(r[c]);
      });
      agg.set(key, cur);
    });

    if (agg.size === 0) {
      throw new Error(`No ${joinCol} values matched expected values: ${Array.from(validKeys).join(", ")}`);
    }

    const cleaned = Array.from(agg.values());
    cleaned.forEach((r) => {
      if (!Object.hasOwn(r, "Total")) {
        r.Total = numericCols.reduce((a, c) => a + r[c], 0);
      }
    });

    const totals = cleaned.map((r) => r.Total);
    const minT = Math.min(...totals);
    const maxT = Math.max(...totals);
    const byKey = new Map();
    cleaned.forEach((r) => {
      r.Safety_Index =
        maxT > minT ? Math.round((100 - (70 * (r.Total - minT)) / (maxT - minT)) * 10) / 10 : 85.0;
      byKey.set(r[joinCol], r);
    });

    return { joinCol, rows: cleaned, byKey };
  }

  function renderCrimeSection() {
    const statusEl = document.getElementById("crime-status");
    const resEl = document.getElementById("crime-results");
    const clearBtn = document.getElementById("clear-crime-btn");

    if (!state.crimeData) {
      resEl.hidden = true;
      clearBtn.hidden = true;
      return;
    }

    const tp = themePalette();
    resEl.hidden = false;
    clearBtn.hidden = false;
    statusEl.classList.remove("is-error");
    statusEl.textContent = state.crimeData.isDemo
      ? "Showing illustrative sample numbers (not official NCRB counts). Upload your own CSV to replace."
      : `Loaded zone crime data joined on ${state.crimeData.joinCol} (${state.crimeData.rows.length} zones).`;

    const rows = [...state.crimeData.rows].sort((a, b) => a.Total - b.Total);
    const jcol = state.crimeData.joinCol;

    upsertChart("chart-crime", {
      type: "bar",
      data: {
        labels: rows.map((r) => r[jcol]),
        datasets: [
          {
            label: "Total Incidents",
            data: rows.map((r) => r.Total),
            backgroundColor: rows.map((r) =>
              r.Safety_Index >= 75 ? "#16A34A" : r.Safety_Index >= 50 ? "#F59E0B" : "#E0522D"
            ),
            borderRadius: 6,
          },
        ],
      },
      options: {
        indexAxis: "y",
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } },
        scales: {
          x: { ticks: { color: tp.text }, grid: { color: tp.grid } },
          y: { ticks: { color: tp.text }, grid: { display: false } },
        },
      },
    });

    const cols = Object.keys(rows[0]);
    document.getElementById("crime-thead").innerHTML =
      `<tr>${cols.map((c) => `<th scope="col">${escapeHtml(c)}</th>`).join("")}</tr>`;
    document.getElementById("crime-tbody").innerHTML = rows
      .map((r) => `<tr>${cols.map((c) => `<td>${escapeHtml(r[c])}</td>`).join("")}</tr>`)
      .join("");
  }

  function setupCrimeHandlers() {
    document.getElementById("download-template-btn").addEventListener("click", () => {
      const blob = new Blob([state.data.sample_crime_csv], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "jaipur_zone_crime_template.csv";
      a.click();
      URL.revokeObjectURL(url);
    });

    document.getElementById("load-sample-crime-btn").addEventListener("click", () => {
      const parsed = parseCsvText(state.data.sample_crime_csv);
      state.crimeData = { ...parsed, isDemo: true };
      renderAll();
    });

    document.getElementById("clear-crime-btn").addEventListener("click", () => {
      state.crimeData = null;
      document.getElementById("crime-status").textContent = "";
      document.getElementById("crime-file-input").value = "";
      renderAll();
    });

    document.getElementById("crime-file-input").addEventListener("change", async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const statusEl = document.getElementById("crime-status");
      try {
        const text = await file.text();
        const parsed = parseCsvText(text);
        state.crimeData = { ...parsed, isDemo: false };
        renderAll();
      } catch (err) {
        statusEl.classList.add("is-error");
        statusEl.textContent = err.message;
      }
    });

    document.getElementById("safety-weight-slider").addEventListener("input", (e) => {
      state.safetyWeightPct = Number(e.target.value);
      document.getElementById("safety-weight-value").textContent = `${state.safetyWeightPct}%`;
      renderFinder(getFilteredLocalities(getMergedLocalities()));
    });
  }

  function setupSidebarBindings() {
    document.querySelectorAll("[data-theme-choice]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.theme = btn.dataset.themeChoice;
        document.documentElement.setAttribute("data-theme", state.theme);
        document.querySelectorAll("[data-theme-choice]").forEach((b) => {
          const active = b === btn;
          b.classList.toggle("is-active", active);
          b.setAttribute("aria-pressed", String(active));
        });
        renderAll();
      });
    });

    document.getElementById("radius-slider").addEventListener("input", (e) => {
      state.radius = Number(e.target.value);
      document.getElementById("radius-value").textContent = `${state.radius.toLocaleString()} m`;
      renderAll();
    });

    document.getElementById("k-slider").addEventListener("input", (e) => {
      state.k = Number(e.target.value);
      document.getElementById("k-value").textContent = String(state.k);
      renderClusterFilterPills();
      renderAll();
    });

    document.getElementById("color-by-select").addEventListener("change", (e) => {
      state.colorBy = e.target.value;
      renderMapAndExplorer(getFilteredLocalities(getMergedLocalities()));
    });

    document.getElementById("wards-toggle").addEventListener("change", (e) => {
      state.showWards = e.target.checked;
      renderMapAndExplorer(getFilteredLocalities(getMergedLocalities()));
    });
  }

  function renderAll() {
    const merged = getMergedLocalities();
    const filtered = getFilteredLocalities(merged);
    renderHeroAndKpis(merged, filtered);
    renderMapAndExplorer(filtered);
    renderFinder(filtered);
    renderCompareAndVenues(merged, filtered);
    renderAnalytics(merged);
  }

  async function boot() {
    setupTabs();
    const dataResp = await fetch("data/prime_plot_data.json");
    if (!dataResp.ok) throw new Error("Failed to load data/prime_plot_data.json");
    state.data = await dataResp.json();

    if (state.data.meta.has_wards) {
      try {
        const wardsResp = await fetch("data/jaipur_wards.geojson");
        if (wardsResp.ok) state.wards = await wardsResp.json();
      } catch (_) {
        state.wards = null;
      }
    }

    state.radius = state.data.meta.default_radius;
    state.k = state.data.meta.default_k;

    initMap();
    updateSidebarControls();
    setupSidebarBindings();
    setupFinderSliders();
    setupCompareControls();
    setupCrimeHandlers();
    renderAll();
  }

  boot().catch((err) => {
    document.getElementById("hero-summary").textContent = `Error loading PRIME PLOT data: ${err.message}`;
  });
})();
