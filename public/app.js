/* PRIME PLOT — Interactive Jaipur Neighborhood Clustering & Livability Explorer */
(() => {
  "use strict";

  const THEME_STORAGE_KEY = "prime-plot-theme";

  const PRESETS = {
    family: { Healthcare: 9, Education: 10, "Green & Fitness": 9, "Transit Access": 5, "Daily Retail & Banking": 8 },
    pro: { Healthcare: 5, Education: 2, "Green & Fitness": 7, "Transit Access": 10, "Daily Retail & Banking": 9 },
    peaceful: { Healthcare: 10, Education: 3, "Green & Fitness": 10, "Transit Access": 6, "Daily Retail & Banking": 7 },
    balanced: { Healthcare: 5, Education: 5, "Green & Fitness": 5, "Transit Access": 5, "Daily Retail & Banking": 5 },
  };

  const state = {
    data: null,
    wards: null,
    theme: document.documentElement.getAttribute("data-theme") === "light" ? "light" : "dark",
    radius: 1500,
    k: 6,
    colorBy: "cluster",
    showWards: true,
    selectedZones: new Set(),
    selectedClusters: new Set(),
    weights: { ...PRESETS.balanced },
    activePreset: "balanced",
    comparePicks: ["Vaishali Nagar", "Malviya Nagar", "C-Scheme", "Mansarovar"],
    venueQuery: "",
    inspectLocality: "MI Road",
    spotlightName: "MI Road",
    focusedCluster: null,
    sortState: { key: "readiness", dir: "desc" },
    activeDialogName: null,
    insightMode: "catchments",
    crimeData: null,
    safetyWeightPct: 20,
  };

  let map = null;
  let markersLayer = null;
  let wardsLayer = null;
  let markerByName = new Map();
  let toastTimer = null;
  let revealObserver = null;
  let nudgeGlobeOnScroll = null;
  let activeTabIndex = 0;
  let tabAnimCounter = 0;
  let supportsDisplayTransition;
  const charts = {};

  function escapeHtml(val) {
    return String(val ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function showToast(message) {
    const el = document.getElementById("toast-live");
    el.textContent = message;
    el.hidden = false;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.hidden = true;
    }, 2800);
  }

  function themePalette() {
    const dark = state.theme === "dark";
    return {
      text: dark ? "#F4F4F7" : "#09090B",
      muted: dark ? "#8E8E93" : "#6E6E73",
      grid: dark ? "rgba(255, 255, 255, 0.08)" : "rgba(9, 9, 11, 0.08)",
      primary: dark ? "#F4F4F7" : "#18181B",
      secondary: dark ? "#A1A1AA" : "#52525B",
      accent: dark ? "#60A5FA" : "#2563EB",
      rose: dark ? "#F43F5E" : "#E11D48",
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

  function activateTabById(tabId, focusIt = false) {
    const tabs = Array.from(document.querySelectorAll('[role="tab"]'));
    const panels = Array.from(document.querySelectorAll('[role="tabpanel"]'));
    const target = document.getElementById(tabId);
    if (!target) return;

    const nextIdx = tabs.indexOf(target);
    const prevIdx = activeTabIndex;
    const isTabSwitch = nextIdx !== prevIdx && prevIdx >= 0;
    const dirClass = nextIdx >= prevIdx ? "is-entering-forward" : "is-entering-backward";
    if (nextIdx >= 0) activeTabIndex = nextIdx;

    tabs.forEach((t, idx) => {
      const active = t === target;
      t.setAttribute("aria-selected", String(active));
      t.setAttribute("tabindex", active ? "0" : "-1");
      if (panels[idx]) {
        panels[idx].classList.remove("is-entering-forward", "is-entering-backward");
        panels[idx].hidden = !active;
      }
    });

    const activePanel = panels[nextIdx];
    const motionOk = !window.matchMedia || window.matchMedia("(prefers-reduced-motion: no-preference)").matches;
    if (activePanel && isTabSwitch && motionOk) {
      const token = String(++tabAnimCounter);
      activePanel.dataset.tabAnimToken = token;
      void activePanel.offsetWidth;
      activePanel.classList.add(dirClass);
      const clearAnim = () => {
        if (activePanel.dataset.tabAnimToken === token) {
          activePanel.classList.remove("is-entering-forward", "is-entering-backward");
        }
      };
      const inner = activePanel.querySelector ? activePanel.querySelector(".panel-inner") : null;
      if (inner && typeof inner.getAnimations === "function") {
        inner.addEventListener("animationend", clearAnim, { once: true });
      }
      setTimeout(clearAnim, 500);
    }

    document.querySelectorAll("#site-menu a[data-nav-tab]").forEach((link) => {
      if (link.dataset.navTab === tabId) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    });
    if (focusIt) target.focus();
    target.scrollIntoView({ block: "nearest", inline: "nearest" });
    if (tabId === "tab-map" && map) {
      requestAnimationFrame(() => map.invalidateSize({ pan: false }));
      setTimeout(() => map.invalidateSize({ pan: false }), 60);
    }
    Object.values(charts).forEach((ch) => {
      if (ch) {
        try {
          ch.resize();
        } catch (_) {}
      }
    });
    observeScrollReveals();
  }

  function setupTabs() {
    const tabs = Array.from(document.querySelectorAll('[role="tab"]'));
    tabs.forEach((tab, index) => {
      tab.addEventListener("click", () => activateTabById(tab.id));
      tab.addEventListener("keydown", (e) => {
        let next = null;
        if (e.key === "ArrowRight") next = (index + 1) % tabs.length;
        else if (e.key === "ArrowLeft") next = (index - 1 + tabs.length) % tabs.length;
        else if (e.key === "Home") next = 0;
        else if (e.key === "End") next = tabs.length - 1;
        if (next !== null) {
          e.preventDefault();
          activateTabById(tabs[next].id, true);
        }
      });
    });
  }

  function initMap() {
    const [lat, lon] = state.data.meta.center;
    map = L.map("jaipur-map", {
      zoomControl: true,
      zoomSnap: 0.25,
      zoomDelta: 0.5,
    }).setView([lat, lon], 11.75);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: "&copy; OpenStreetMap contributors",
      maxZoom: 18,
    }).addTo(map);

    if (state.wards && state.wards.features) {
      wardsLayer = L.geoJSON(state.wards, {
        style: { color: "#F97316", weight: 1, opacity: 0.48, fillOpacity: 0.04 },
      });
      if (state.showWards) wardsLayer.addTo(map);
    }

    markersLayer = L.layerGroup().addTo(map);

    const mapEl = document.getElementById("jaipur-map");
    if (mapEl && typeof ResizeObserver !== "undefined") {
      const mapRo = new ResizeObserver(() => {
        if (map) map.invalidateSize({ pan: false });
      });
      mapRo.observe(mapEl);
    }
  }

  function flyToLocality(name) {
    const merged = getMergedLocalities();
    const loc = merged.find((m) => m.name.toLowerCase() === name.trim().toLowerCase());
    if (!loc) {
      showToast(`No locality matched "${name}". Try choosing from the list.`);
      return;
    }

    state.selectedZones.add(loc.zone);
    state.selectedClusters.add(loc.cluster);
    state.spotlightName = loc.name;
    activateTabById("tab-map");
    updateSidebarControls();
    renderAll();

    if (map) {
      map.flyTo([loc.lat, loc.lon], 13.8, { duration: 0.65 });
      setTimeout(() => {
        const marker = markerByName.get(loc.name);
        if (marker) marker.openPopup();
      }, 300);
    }
    showToast(`Focused ${loc.name} (${loc.zone})`);
  }

  function fitMapToLocalities(items, animate = true) {
    if (!map || !items.length) return;
    const bounds = L.latLngBounds(items.map((r) => [r.lat, r.lon]));
    const mapEl = document.getElementById("jaipur-map");
    const wideMap = mapEl && mapEl.clientWidth >= 600;
    map.fitBounds(bounds, {
      paddingTopLeft: wideMap ? [175, 28] : [28, 28],
      paddingBottomRight: [28, 32],
      animate,
      maxZoom: 13.5,
    });
  }

  function toggleCompareLocality(name) {
    const idx = state.comparePicks.indexOf(name);
    if (idx >= 0) {
      if (state.comparePicks.length > 1) {
        state.comparePicks.splice(idx, 1);
        showToast(`Removed ${name} from Compare`);
      } else {
        showToast("Keep at least 1 locality in Compare");
      }
    } else if (state.comparePicks.length < 4) {
      state.comparePicks.push(name);
      showToast(`Added ${name} to Compare (${state.comparePicks.length}/4)`);
    } else {
      const removed = state.comparePicks.shift();
      state.comparePicks.push(name);
      showToast(`Replaced ${removed} with ${name} in Compare`);
    }
    document.querySelectorAll("[data-cmp]").forEach((b) => {
      b.setAttribute("aria-pressed", String(state.comparePicks.includes(b.dataset.cmp)));
    });
    const merged = getMergedLocalities();
    renderSpotlight(getFilteredLocalities(merged));
    renderCompareAndVenues(merged, getFilteredLocalities(merged));
    if (state.activeDialogName === name) {
      updateDialogCompareButton(name);
    }
  }

  function updateDialogCompareButton(name) {
    const cmpBtn = document.getElementById("dlg-compare-btn");
    const inCmp = state.comparePicks.includes(name);
    cmpBtn.textContent = inCmp ? "✓ In Compare (Remove)" : "⚖️ Add to Compare";
  }

  function openLocalityDialog(name) {
    const merged = getMergedLocalities();
    const loc = merged.find((m) => m.name === name);
    if (!loc) return;

    state.activeDialogName = loc.name;
    state.spotlightName = loc.name;

    const palette = state.data.meta.cluster_palette;
    const badge = document.getElementById("dlg-badge");
    badge.style.background = palette[loc.cluster % palette.length];
    badge.textContent = `Cluster ${loc.cluster} • ${loc.archetype}`;

    document.getElementById("dlg-title").textContent = loc.name;
    document.getElementById("dlg-subtitle").textContent =
      `${loc.zone} Zone • Police Zone: ${loc.police_zone} • (${loc.lat.toFixed(4)}, ${loc.lon.toFixed(4)})`;

    const pillars = state.data.meta.pillars;
    const pillarHtml = pillars
      .map((p) => {
        const score = Math.round(loc.pillar_scores[p] || 0);
        const count = loc.pillars[p] || 0;
        return `
          <div class="pillar-bar-row">
            <div class="pillar-bar-head"><span>${escapeHtml(p)} (${count} POIs)</span><strong>${score}/100</strong></div>
            <div class="pillar-track"><div class="pillar-fill" style="inline-size:${score}%;"></div></div>
          </div>
        `;
      })
      .join("");

    const topCats = Object.entries(loc.category_counts || {})
      .slice(0, 8)
      .map(([cat, cnt]) => `<span class="venue-chip">${escapeHtml(cat)}: ${cnt}</span>`)
      .join("");

    const top10Chips = loc.top_10_venues
      .filter((v) => v && v !== "N/A")
      .map((v, i) => `<span class="venue-chip">#${i + 1} ${escapeHtml(v)}</span>`)
      .join("");

    document.getElementById("dlg-body").innerHTML = `
      <div class="spotlight-score-row">
        <div class="spot-metric">
          <div class="spot-metric-label">Amenity Readiness</div>
          <div class="spot-metric-val">${loc.readiness}/100</div>
        </div>
        <div class="spot-metric">
          <div class="spot-metric-label">POIs (${state.radius.toLocaleString()}m)</div>
          <div class="spot-metric-val">${loc.total_pois}</div>
        </div>
      </div>
      <div>
        <div class="spot-metric-label" style="margin-bottom:0.4rem;">5-Pillar Livability Breakdown</div>
        <div class="pillar-bars">${pillarHtml}</div>
      </div>
      <div>
        <div class="spot-metric-label" style="margin-bottom:0.4rem;">Top Ranked Venues</div>
        <div class="venue-chip-list">${top10Chips || "<span class='venue-chip'>No venues</span>"}</div>
      </div>
      <div>
        <div class="spot-metric-label" style="margin-bottom:0.4rem;">Leading OSM Category Counts</div>
        <div class="venue-chip-list">${topCats || "<span class='venue-chip'>No data</span>"}</div>
      </div>
    `;

    updateDialogCompareButton(loc.name);
    const dialog = document.getElementById("locality-dialog");
    dialog.removeAttribute("data-closing");
    dialog.showModal();
  }

  function canTransitionDisplay() {
    if (supportsDisplayTransition !== undefined) return supportsDisplayTransition;
    if (
      typeof window.CSS === "undefined"
      || typeof CSS.supports !== "function"
      || !CSS.supports("transition-behavior", "allow-discrete")
      || !document.body
      || typeof getComputedStyle !== "function"
      || typeof document.body.appendChild !== "function"
    ) {
      supportsDisplayTransition = false;
      return false;
    }
    const probe = document.createElement("div");
    probe.style.cssText = "transition: display 1s allow-discrete !important; display: block;";
    document.body.appendChild(probe);
    getComputedStyle(probe).display;
    probe.style.display = "none";
    supportsDisplayTransition = getComputedStyle(probe).display === "block";
    if (typeof probe.remove === "function") probe.remove();
    return supportsDisplayTransition;
  }

  function supportsTopLayerExit() {
    return typeof window.CSS !== "undefined"
      && typeof CSS.supports === "function"
      && CSS.supports("overlay", "auto")
      && canTransitionDisplay();
  }

  async function closeTopLayer(element) {
    if (!element || !element.open) return;
    if (!supportsTopLayerExit() && typeof element.getAnimations === "function") {
      element.setAttribute("data-closing", "");
      const animations = element.getAnimations({ subtree: true });
      if (animations.length > 0) {
        await Promise.race([
          Promise.allSettled(animations.map((a) => a.finished)),
          new Promise((r) => setTimeout(r, 360)),
        ]);
      }
      if (!element.hasAttribute("data-closing") || !element.open) return;
      element.removeAttribute("data-closing");
    }
    element.close();
  }

  function wireDialogLightDismiss(dialog) {
    if (!dialog) return;
    dialog.addEventListener("cancel", (e) => {
      e.preventDefault();
      closeTopLayer(dialog);
    });
    dialog.addEventListener("submit", (e) => {
      if (e.target && e.target.getAttribute && e.target.getAttribute("method") === "dialog") {
        e.preventDefault();
        closeTopLayer(dialog);
      }
    });
    // Safari fallback for closedby="any" per dialog guidance
    if (!("closedBy" in HTMLDialogElement.prototype)) {
      const outside = (e) => {
        const r = dialog.getBoundingClientRect();
        return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
      };
      let pressedOutside = false;
      dialog.addEventListener("pointerdown", (e) => {
        pressedOutside = outside(e);
      });
      dialog.addEventListener("pointerup", (e) => {
        if (pressedOutside && outside(e)) closeTopLayer(dialog);
      });
    }
    dialog.addEventListener("close", () => {
      dialog.removeAttribute("data-closing");
      dialog.returnValue = "";
    });
  }

  function setupDialog() {
    const dialog = document.getElementById("locality-dialog");
    const aboutDialog = document.getElementById("about-dialog");
    wireDialogLightDismiss(dialog);
    wireDialogLightDismiss(aboutDialog);

    document.querySelectorAll("[data-open-about]").forEach((trigger) => {
      trigger.addEventListener("click", () => {
        const menu = document.getElementById("site-menu");
        if (isPopoverOpen(menu) && typeof menu.hidePopover === "function") {
          menu.hidePopover();
        }
        if (aboutDialog && !aboutDialog.open) {
          aboutDialog.removeAttribute("data-closing");
          aboutDialog.showModal();
        }
      });
    });

    document.getElementById("dlg-fly-btn").addEventListener("click", () => {
      const target = state.activeDialogName;
      closeTopLayer(dialog);
      if (target) flyToLocality(target);
    });

    document.getElementById("dlg-compare-btn").addEventListener("click", () => {
      if (state.activeDialogName) toggleCompareLocality(state.activeDialogName);
    });
  }

  function syncSidebarPillStates() {
    document.querySelectorAll("#zone-filters [data-zone]").forEach((btn) => {
      btn.setAttribute("aria-pressed", String(state.selectedZones.has(btn.dataset.zone)));
    });
    document.querySelectorAll("#cluster-filters [data-cl]").forEach((btn) => {
      btn.setAttribute("aria-pressed", String(state.selectedClusters.has(Number(btn.dataset.cl))));
    });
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
        if (state.selectedZones.has(z)) {
          if (state.selectedZones.size <= 1) {
            showToast("Keep at least 1 geographic zone selected");
            return;
          }
          state.selectedZones.delete(z);
          showToast(`Hidden ${z} (${state.selectedZones.size} zones active)`);
        } else {
          state.selectedZones.add(z);
          showToast(`Showing ${z} (${state.selectedZones.size} zones active)`);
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
        if (state.selectedClusters.has(cl)) {
          if (state.selectedClusters.size <= 1) {
            showToast("Keep at least 1 cluster selected");
            return;
          }
          state.selectedClusters.delete(cl);
          showToast(`Hidden Cluster ${cl} (${state.selectedClusters.size} clusters active)`);
        } else {
          state.selectedClusters.add(cl);
          showToast(`Showing Cluster ${cl} (${state.selectedClusters.size} clusters active)`);
        }
        renderAll();
      });
    });
  }

  function renderStitchTelemetry(merged, filtered, visibleMatched, topLeader, cSlice) {
    const codeEl = document.getElementById("stitch-telemetry-code");
    const readinessEl = document.getElementById("stitch-stat-readiness");
    const poisEl = document.getElementById("stitch-stat-pois");
    const silEl = document.getElementById("stitch-stat-silhouette");
    const stampEl = document.getElementById("stitch-telemetry-stamp");
    const barsEl = document.getElementById("stitch-telemetry-bars");
    if (!codeEl || !readinessEl || !poisEl || !silEl || !stampEl || !barsEl) return;

    const modeTags = {
      catchments: "CATCHMENTS",
      clustering: "CLUSTERS",
      validate: "VALIDATION",
    };
    const tag = modeTags[state.insightMode] || "ANALYTICS";
    codeEl.textContent = `${tag}_JAIPUR_K${state.k}`;
    readinessEl.textContent = topLeader ? `${topLeader.readiness}` : "—";
    poisEl.textContent = visibleMatched.toLocaleString();
    silEl.textContent = cSlice ? cSlice.silhouette.toFixed(3) : "—";
    stampEl.textContent = `JPR-R${state.radius}-K${state.k}`;

    const rows = filtered.length ? filtered : merged;
    const pillars = state.data.meta.pillars;
    const shortLabels = ["Health", "Edu", "Green", "Transit", "Retail"];
    const means = pillars.map((p) => {
      if (!rows.length) return 0;
      const sum = rows.reduce((acc, r) => acc + (r.pillar_scores[p] || 0), 0);
      return Math.round(sum / rows.length);
    });
    const peakFocusByMode = { catchments: 3, clustering: 0, validate: 4 };
    const highestIdx = means.reduce((best, val, i) => (val > means[best] ? i : best), 0);
    const activeBarIdx = state.insightMode === "catchments" ? highestIdx : (peakFocusByMode[state.insightMode] ?? highestIdx);

    barsEl.innerHTML = means
      .map((val, idx) => {
        const pct = Math.max(16, Math.min(100, val));
        const peak = idx === activeBarIdx ? " is-peak" : "";
        return `
          <div class="telemetry-bar-col" title="${escapeHtml(pillars[idx])}: ${val}/100 mean">
            <div class="telemetry-bar${peak}" style="height: ${pct}%"></div>
            <span class="telemetry-bar-label">${shortLabels[idx] || escapeHtml(pillars[idx])}</span>
          </div>
        `;
      })
      .join("");
  }

  function renderHeroAndKpis(merged, filtered) {
    const rSlice = getRadiusSlice();
    const cSlice = getClusterSlice();
    document.getElementById("hero-summary").innerHTML =
      `This platform strips away the guesswork, focusing on core urban principles across ` +
      `<strong>${state.data.localities.length} Jaipur localities</strong> and ` +
      `<strong>${state.data.meta.total_pois.toLocaleString()} OpenStreetMap POIs</strong>.`;

    const visibleMatched = filtered.reduce((acc, row) => acc + row.total_pois, 0);
    const topLeader = [...merged].sort((a, b) => b.readiness - a.readiness)[0];
    renderStitchTelemetry(merged, filtered, visibleMatched, topLeader, cSlice);

    document.getElementById("kpi-grid").innerHTML = `
      <div class="kpi-card">
        <div class="kpi-head">
          <div>
            <div class="kpi-label">Visible Localities</div>
            <div class="kpi-value">${filtered.length} / ${merged.length}</div>
          </div>
          <span class="kpi-icon-ring" aria-hidden="true">
            <svg class="ui-icon" viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"></path><circle cx="12" cy="10" r="3"></circle></svg>
          </span>
        </div>
        <div class="kpi-sub">Across ${state.selectedZones.size} Jaipur zones</div>
      </div>
      <div class="kpi-card teal">
        <div class="kpi-head">
          <div>
            <div class="kpi-label">Matched POIs (${state.radius.toLocaleString()}m)</div>
            <div class="kpi-value">${visibleMatched.toLocaleString()}</div>
          </div>
          <span class="kpi-icon-ring kpi-icon-ring--emerald" aria-hidden="true">
            <svg class="ui-icon" viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"></circle><path d="M12 7v5l3 2"></path></svg>
          </span>
        </div>
        <div class="kpi-sub">${rSlice.unique_categories} OSM venue categories</div>
      </div>
      <div class="kpi-card gold">
        <div class="kpi-head">
          <div>
            <div class="kpi-label">Clustering Quality</div>
            <div class="kpi-value">K = ${state.k}</div>
          </div>
          <span class="kpi-icon-ring kpi-icon-ring--blue" aria-hidden="true">
            <svg class="ui-icon" viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><circle cx="7" cy="8" r="3"></circle><circle cx="17" cy="8" r="3"></circle><circle cx="12" cy="17" r="3"></circle><line x1="9.5" y1="9.5" x2="11" y2="14.5"></line><line x1="14.5" y1="9.5" x2="13" y2="14.5"></line></svg>
          </span>
        </div>
        <div class="kpi-sub">Silhouette: ${cSlice.silhouette.toFixed(3)}</div>
      </div>
      <div class="kpi-card rose">
        <div class="kpi-head">
          <div>
            <div class="kpi-label">Highest Readiness</div>
            <div class="kpi-value">${escapeHtml(topLeader.name)}</div>
          </div>
          <span class="kpi-icon-ring kpi-icon-ring--rose" aria-hidden="true">
            <svg class="ui-icon" viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"></polygon></svg>
          </span>
        </div>
        <div class="kpi-sub">Score ${topLeader.readiness}/100 (${topLeader.total_pois} POIs)</div>
      </div>
    `;
  }

  function renderSpotlight(filtered) {
    const card = document.getElementById("map-spotlight");
    const loc =
      filtered.find((f) => f.name === state.spotlightName) ||
      [...filtered].sort((a, b) => b.readiness - a.readiness)[0];

    if (!loc) {
      card.innerHTML = `
        <div class="spotlight-eyebrow">Locality Spotlight</div>
        <h3 class="spotlight-title">No localities selected</h3>
        <p class="spotlight-sub">Adjust Zone or Cluster filters in the sidebar to explore Jaipur neighborhoods.</p>
      `;
      return;
    }

    state.spotlightName = loc.name;
    const pillars = state.data.meta.pillars;
    const inCmp = state.comparePicks.includes(loc.name);

    const barsHtml = pillars
      .map((p) => {
        const sc = Math.round(loc.pillar_scores[p] || 0);
        return `
          <div class="pillar-bar-row">
            <div class="pillar-bar-head"><span>${escapeHtml(p)}</span><strong>${sc}</strong></div>
            <div class="pillar-track"><div class="pillar-fill" style="inline-size:${sc}%;"></div></div>
          </div>
        `;
      })
      .join("");

    const top3Html = loc.top_10_venues
      .slice(0, 3)
      .filter((v) => v !== "N/A")
      .map((v) => `<span class="venue-chip">${escapeHtml(v)}</span>`)
      .join("");

    card.innerHTML = `
      <div>
        <div class="spotlight-eyebrow">Locality Spotlight</div>
        <h3 class="spotlight-title">${escapeHtml(loc.name)}</h3>
        <p class="spotlight-sub">${escapeHtml(loc.zone)} &bull; Cluster ${loc.cluster} (${escapeHtml(loc.archetype)})</p>
      </div>
      <div class="spotlight-score-row">
        <div class="spot-metric">
          <div class="spot-metric-label">Readiness</div>
          <div class="spot-metric-val">${loc.readiness}/100</div>
        </div>
        <div class="spot-metric">
          <div class="spot-metric-label">Matched POIs</div>
          <div class="spot-metric-val">${loc.total_pois}</div>
        </div>
      </div>
      <div class="pillar-bars">${barsHtml}</div>
      <div>
        <div class="spot-metric-label" style="margin-bottom:0.35rem;">Top Venues</div>
        <div class="venue-chip-list">${top3Html}</div>
      </div>
      <div class="spotlight-actions">
        <button type="button" id="spot-inspect-btn" class="btn-primary btn-sm">
          <svg class="ui-icon" aria-hidden="true" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg>
          <span>Full Profile</span>
        </button>
        <button type="button" id="spot-compare-btn" class="btn-outline btn-sm">${inCmp ? "✓ In Compare" : "+ Compare"}</button>
      </div>
    `;

    document.getElementById("spot-inspect-btn").addEventListener("click", () => openLocalityDialog(loc.name));
    document.getElementById("spot-compare-btn").addEventListener("click", () => toggleCompareLocality(loc.name));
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
    markerByName = new Map();

    filtered.forEach((row) => {
      let col = palette[row.cluster % palette.length];
      if (state.colorBy === "zone") col = zoneColors[row.zone] || "#F5A65B";
      else if (state.colorBy === "readiness") {
        col = row.readiness >= 75 ? "#34D399" : row.readiness >= 50 ? "#F59E0B" : "#F43F5E";
      }

      const isSpot = row.name === state.spotlightName;
      const isClusterFocused = state.focusedCluster !== null && row.cluster === state.focusedCluster;
      const dimmed = state.focusedCluster !== null && row.cluster !== state.focusedCluster;

      const radiusPx = 7 + Math.min(6, Math.floor(row.total_pois / 80)) + (isSpot || isClusterFocused ? 3 : 0);
      const marker = L.circleMarker([row.lat, row.lon], {
        radius: radiusPx,
        color: isSpot || isClusterFocused ? "#FFFFFF" : col,
        weight: isSpot || isClusterFocused ? 3 : 2,
        fillColor: col,
        fillOpacity: dimmed ? 0.25 : 0.88,
      });

      const popupHtml = `
        <div style="font-family:sans-serif;font-size:13px;min-width:210px;">
          <strong>${escapeHtml(row.name)}</strong><br>
          <span style="opacity:0.78;">${escapeHtml(row.zone)} &bull; ${escapeHtml(row.archetype)}</span>
          <hr style="margin:5px 0;border:0;border-top:1px solid rgba(148,163,184,0.3);">
          <strong>Cluster:</strong> ${row.cluster} | <strong>Readiness:</strong> ${row.readiness}/100<br>
          <strong>Matched POIs:</strong> ${row.total_pois}<br>
          <strong>Top 3:</strong> ${row.top_10_venues.slice(0, 3).map(escapeHtml).join(", ")}<br>
          <button type="button" data-popup-inspect="${escapeHtml(row.name)}" style="margin-top:6px;padding:5px 10px;border-radius:8px;border:0;background:linear-gradient(135deg,#FF731D,#EA580C);color:#FFFFFF;font-weight:700;cursor:pointer;">Inspect Full Profile</button>
        </div>
      `;
      marker.bindPopup(popupHtml);
      marker.bindTooltip(`${row.name} (Cluster ${row.cluster} | Readiness ${row.readiness})`);
      marker.on("click", () => {
        state.spotlightName = row.name;
        renderSpotlight(filtered);
      });
      marker.on("popupopen", (e) => {
        const btn = e.popup.getElement().querySelector("[data-popup-inspect]");
        if (btn) {
          btn.addEventListener("click", () => openLocalityDialog(btn.dataset.popupInspect));
        }
      });
      marker.addTo(markersLayer);
      markerByName.set(row.name, marker);
    });

    const legendItems = [];
    if (state.colorBy === "cluster") {
      cSlice.profiles.forEach((p) => {
        legendItems.push([palette[p.cluster % palette.length], `Cluster ${p.cluster}: ${p.archetype} (${p.count})`]);
      });
    } else if (state.colorBy === "zone") {
      Object.entries(zoneColors).forEach(([z, c]) => legendItems.push([c, z]));
    } else {
      legendItems.push(["#34D399", "High Readiness (75+)"]);
      legendItems.push(["#F59E0B", "Moderate Readiness (50–74)"]);
      legendItems.push(["#F43F5E", "Developing Coverage (<50)"]);
    }

    document.getElementById("map-legend").innerHTML =
      `<strong>Legend (${escapeHtml(state.colorBy)})</strong>` +
      legendItems
        .map(
          ([c, lbl]) =>
            `<div class="legend-item"><span class="legend-dot" style="background:${c};"></span><span>${escapeHtml(lbl)}</span></div>`
        )
        .join("");

    renderSpotlight(filtered);

    // Interactive Cluster Cards
    const cardsEl = document.getElementById("cluster-cards");
    cardsEl.innerHTML = cSlice.profiles
      .map((p) => {
        const col = palette[p.cluster % palette.length];
        const mix = p.top_categories
          .slice(0, 3)
          .map(([c, s]) => `${c} (${Math.round(s * 100)}%)`)
          .join(", ");
        const isFocused = state.focusedCluster === p.cluster;
        return `
          <article class="cluster-card ${isFocused ? "is-focused" : ""}" data-card-cluster="${p.cluster}">
            <span class="cluster-pill" style="background:${col};">Cluster ${p.cluster} &bull; ${p.count} localities</span>
            <h3 class="cluster-title">${escapeHtml(p.archetype)}</h3>
            <div class="cluster-meta">
              <strong>Mean Readiness:</strong> ${p.mean_readiness}/100 | <strong>Mean POIs:</strong> ${p.mean_pois}<br>
              <strong>Defining Mix:</strong> ${escapeHtml(mix)}<br>
              <strong>Areas:</strong> ${escapeHtml(p.neighborhoods.join(", "))}
            </div>
            <div class="card-action-row">
              <button type="button" class="btn-outline btn-sm" data-focus-cl="${p.cluster}">
                <svg class="ui-icon" aria-hidden="true" viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"></path><circle cx="12" cy="10" r="3"></circle></svg>
                <span>Focus on Map</span>
              </button>
              <button type="button" class="btn-outline btn-sm" data-filter-cl="${p.cluster}">Filter Only #${p.cluster}</button>
            </div>
          </article>
        `;
      })
      .join("");

    cardsEl.querySelectorAll("[data-card-cluster]").forEach((card) => {
      const clId = Number(card.dataset.cardCluster);
      card.addEventListener("mouseenter", () => {
        state.focusedCluster = clId;
        renderMarkersOnly(filtered);
      });
      card.addEventListener("mouseleave", () => {
        state.focusedCluster = null;
        renderMarkersOnly(filtered);
      });
    });

    cardsEl.querySelectorAll("[data-focus-cl]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const cl = Number(btn.dataset.focusCl);
        state.selectedClusters.add(cl);
        const items = getFilteredLocalities(getMergedLocalities()).filter((r) => r.cluster === cl);
        if (items.length) {
          state.spotlightName = items[0].name;
          fitMapToLocalities(items);
          renderAll();
          showToast(`Zoomed to Cluster ${cl} (${items.length} localities)`);
        }
      });
    });

    cardsEl.querySelectorAll("[data-filter-cl]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const cl = Number(btn.dataset.filterCl);
        state.selectedClusters = new Set([cl]);
        renderClusterFilterPills();
        const items = getFilteredLocalities(getMergedLocalities());
        fitMapToLocalities(items);
        renderAll();
        showToast(`Showing only Cluster ${cl}`);
      });
    });

    renderExplorerTable(filtered);
  }

  function renderMarkersOnly(filtered) {
    const palette = state.data.meta.cluster_palette;
    const zoneColors = state.data.meta.zone_colors;
    filtered.forEach((row) => {
      const marker = markerByName.get(row.name);
      if (!marker) return;
      let col = palette[row.cluster % palette.length];
      if (state.colorBy === "zone") col = zoneColors[row.zone] || "#F5A65B";
      else if (state.colorBy === "readiness") {
        col = row.readiness >= 75 ? "#34D399" : row.readiness >= 50 ? "#F59E0B" : "#F43F5E";
      }
      const isSpot = row.name === state.spotlightName;
      const isFocused = state.focusedCluster !== null && row.cluster === state.focusedCluster;
      const dimmed = state.focusedCluster !== null && row.cluster !== state.focusedCluster;
      marker.setStyle({
        color: isSpot || isFocused ? "#FFFFFF" : col,
        weight: isSpot || isFocused ? 3 : 2,
        fillOpacity: dimmed ? 0.25 : 0.88,
      });
      marker.setRadius(7 + Math.min(6, Math.floor(row.total_pois / 80)) + (isSpot || isFocused ? 3 : 0));
    });
  }

  function renderExplorerTable(filtered) {
    const showSafety = state.crimeData !== null;
    document.querySelectorAll(".safety-col").forEach((el) => (el.hidden = !showSafety));

    const { key, dir } = state.sortState;
    const mult = dir === "asc" ? 1 : -1;
    const sorted = [...filtered].sort((a, b) => {
      const va = a[key];
      const vb = b[key];
      if (typeof va === "string" && typeof vb === "string") return mult * va.localeCompare(vb);
      return mult * ((Number(va) || 0) - (Number(vb) || 0));
    });

    const tbody = document.getElementById("explorer-tbody");
    tbody.innerHTML = sorted.length
      ? sorted
          .map(
            (r) => `
        <tr>
          <th scope="row"><button type="button" class="link-btn" data-inspect-locality="${escapeHtml(r.name)}">${escapeHtml(r.name)}</button></th>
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
          .join("")
      : `<tr><td colspan="${showSafety ? 11 : 10}">No neighborhoods match the active Zone + Cluster filters.</td></tr>`;

    tbody.querySelectorAll("[data-inspect-locality]").forEach((btn) => {
      btn.addEventListener("click", () => openLocalityDialog(btn.dataset.inspectLocality));
    });
  }

  function setupTableSorting() {
    document.querySelectorAll('[data-sort-table="explorer"]').forEach((btn) => {
      btn.addEventListener("click", () => {
        const key = btn.dataset.sortKey;
        if (state.sortState.key === key) {
          state.sortState.dir = state.sortState.dir === "desc" ? "asc" : "desc";
        } else {
          state.sortState = { key, dir: key === "name" || key === "zone" ? "asc" : "desc" };
        }

        document.querySelectorAll('[data-sort-table="explorer"]').forEach((b) => {
          const th = b.closest("th");
          const k = b.dataset.sortKey;
          const active = k === state.sortState.key;
          b.classList.toggle("is-sorted", active);
          const labelBase = b.textContent.replace(/[↑↓⇅]/g, "").trim();
          b.textContent = active ? `${labelBase} ${state.sortState.dir === "asc" ? "↑" : "↓"}` : `${labelBase} ⇅`;
          if (th) th.setAttribute("aria-sort", active ? (state.sortState.dir === "asc" ? "ascending" : "descending") : "none");
        });

        renderExplorerTable(getFilteredLocalities(getMergedLocalities()));
      });
    });
  }

  function upsertChart(id, config) {
    if (charts[id]) charts[id].destroy();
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
        state.activePreset = "";
        document.querySelectorAll(".preset-btn").forEach((b) => b.classList.remove("is-active"));
        document.getElementById(`val-${p}`).textContent = inp.value;
        renderFinder(getFilteredLocalities(getMergedLocalities()));
      });
    });

    document.querySelectorAll("[data-preset]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const presetKey = btn.dataset.preset;
        state.activePreset = presetKey;
        Object.assign(state.weights, PRESETS[presetKey]);
        document.querySelectorAll(".preset-btn").forEach((b) => b.classList.toggle("is-active", b === btn));
        state.data.meta.pillars.forEach((p) => {
          const slider = document.getElementById(`slider-${p}`);
          const lbl = document.getElementById(`val-${p}`);
          if (slider) slider.value = state.weights[p];
          if (lbl) lbl.textContent = state.weights[p];
        });
        renderFinder(getFilteredLocalities(getMergedLocalities()));
        showToast(`Applied "${btn.textContent.trim()}" weights`);
      });
    });

    document.getElementById("export-shortlist-btn").addEventListener("click", () => {
      const ranked = [...getFilteredLocalities(getMergedLocalities())].sort(
        (a, b) => b.finalFinderScore - a.finalFinderScore
      );
      const headers = ["Rank", "Neighborhood", "Zone", "Police_Zone", "Cluster", "Archetype", "Match_Score", "Readiness", "Total_POIs"];
      const csvCell = (val) => `"${String(val ?? "").replace(/"/g, '""')}"`;
      const lines = [
        headers.join(","),
        ...ranked.map((r, i) =>
          [i + 1, r.name, r.zone, r.police_zone, r.cluster, r.archetype, r.finalFinderScore, r.readiness, r.total_pois]
            .map(csvCell)
            .join(",")
        ),
      ];
      const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "prime_plot_ranked_jaipur.csv";
      a.click();
      URL.revokeObjectURL(url);
      showToast("Exported ranked Jaipur shortlist CSV");
    });
  }

  function renderFinder(filtered) {
    const tp = themePalette();
    document.getElementById("safety-weight-wrap").hidden = state.crimeData === null;

    const ranked = [...filtered].sort((a, b) => b.finalFinderScore - a.finalFinderScore);
    const medals = ["🥇 #1 Top Match", "🥈 #2 Runner-Up", "🥉 #3 Strong Contender"];

    const podiumEl = document.getElementById("podium-grid");
    podiumEl.innerHTML = ranked.length
      ? ranked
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
          <div class="card-action-row">
            <button type="button" class="btn-outline btn-sm" data-podium-inspect="${escapeHtml(r.name)}">
              <svg class="ui-icon" aria-hidden="true" viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg>
              <span>Profile</span>
            </button>
            <button type="button" class="btn-outline btn-sm" data-podium-fly="${escapeHtml(r.name)}">
              <svg class="ui-icon" aria-hidden="true" viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"></path><circle cx="12" cy="10" r="3"></circle></svg>
              <span>Map</span>
            </button>
          </div>
        </article>
      `
          )
          .join("")
      : `<article class="podium-card"><div class="podium-rank">No Match</div><p class="cluster-meta">No neighborhoods match the active Zone + Cluster filters in the sidebar.</p></article>`;

    podiumEl.querySelectorAll("[data-podium-inspect]").forEach((btn) => {
      btn.addEventListener("click", () => openLocalityDialog(btn.dataset.podiumInspect));
    });
    podiumEl.querySelectorAll("[data-podium-fly]").forEach((btn) => {
      btn.addEventListener("click", () => flyToLocality(btn.dataset.podiumFly));
    });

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

    const ftbody = document.getElementById("finder-tbody");
    ftbody.innerHTML = ranked
      .map(
        (r, idx) => `
        <tr>
          <td>#${idx + 1}</td>
          <th scope="row"><button type="button" class="link-btn" data-inspect-locality="${escapeHtml(r.name)}">${escapeHtml(r.name)}</button></th>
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

    ftbody.querySelectorAll("[data-inspect-locality]").forEach((btn) => {
      btn.addEventListener("click", () => openLocalityDialog(btn.dataset.inspectLocality));
    });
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
      btn.addEventListener("click", () => toggleCompareLocality(btn.dataset.cmp));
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
        datasets: picks.map((row) => {
          const c = palette[row.cluster % palette.length];
          return {
            label: row.name,
            data: pillars.map((p) => Math.round(((100 * (row.pillars[p] || 0)) / maxByPillar[p]) * 10) / 10),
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

    const tbody = document.getElementById("top10-tbody");
    tbody.innerHTML = rows
      .map(
        (r) => `
        <tr>
          <th scope="row"><button type="button" class="link-btn" data-inspect-locality="${escapeHtml(r.name)}">${escapeHtml(r.name)}</button></th>
          <td>${escapeHtml(r.zone)}</td>
          <td>${r.cluster}</td>
          ${r.top_10_venues.map((v) => `<td>${escapeHtml(v)}</td>`).join("")}
        </tr>
      `
      )
      .join("");

    tbody.querySelectorAll("[data-inspect-locality]").forEach((btn) => {
      btn.addEventListener("click", () => openLocalityDialog(btn.dataset.inspectLocality));
    });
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
    const pColors = ["#F5A65B", "#E87A64", "#8E9BE2", "#FCD34D", "#F28482"];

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
              r.Safety_Index >= 75 ? "#34D399" : r.Safety_Index >= 50 ? "#F59E0B" : "#F43F5E"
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
      showToast("Loaded sample Police Zone safety data");
    });

    document.getElementById("clear-crime-btn").addEventListener("click", () => {
      state.crimeData = null;
      document.getElementById("crime-status").textContent = "";
      document.getElementById("crime-file-input").value = "";
      renderAll();
      showToast("Cleared crime data");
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
        showToast(`Loaded ${file.name}`);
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

  function syncRadiusChips() {
    document.querySelectorAll("[data-radius-preset]").forEach((btn) => {
      btn.classList.toggle("is-selected", Number(btn.dataset.radiusPreset) === state.radius);
    });
  }

  function syncThemeControl(theme) {
    const btn = document.getElementById("theme-toggle");
    if (!btn) return;
    const isDark = theme === "dark";
    btn.setAttribute("aria-pressed", String(isDark));
    btn.title = isDark
      ? "Theme Appearance: Stitch Obsidian (switch to Clean Daylight)"
      : "Theme Appearance: Clean Daylight (switch to Stitch Obsidian)";
  }

  function applyTheme(theme, { persist = false, render = true } = {}) {
    const next = theme === "light" ? "light" : "dark";
    state.theme = next;
    document.documentElement.setAttribute("data-theme", next);
    const meta = document.querySelector('meta[name="color-scheme"]');
    if (meta) meta.content = next;
    if (persist) {
      try {
        localStorage.setItem(THEME_STORAGE_KEY, next);
      } catch (_) {}
    }
    syncThemeControl(next);
    if (render && state.data) renderAll();
  }

  function setupThemeToggle() {
    applyTheme(state.theme, { persist: false, render: false });
    const btn = document.getElementById("theme-toggle");
    if (btn) {
      btn.addEventListener("click", () => {
        const next = state.theme === "dark" ? "light" : "dark";
        applyTheme(next, { persist: true, render: true });
        showToast(`Theme set to ${next === "dark" ? "Stitch Obsidian" : "Clean Daylight"}`);
      });
    }
    window.addEventListener("storage", (e) => {
      if (e.key === THEME_STORAGE_KEY) {
        const next = e.newValue === "light" ? "light" : "dark";
        applyTheme(next, { persist: false, render: true });
      }
    });
  }

  function setupSidebarAndQuickJump() {
    document.getElementById("radius-slider").addEventListener("input", (e) => {
      state.radius = Number(e.target.value);
      document.getElementById("radius-value").textContent = `${state.radius.toLocaleString()} m`;
      syncRadiusChips();
      renderAll();
    });

    document.querySelectorAll("[data-radius-preset]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.radius = Number(btn.dataset.radiusPreset);
        document.getElementById("radius-slider").value = String(state.radius);
        document.getElementById("radius-value").textContent = `${state.radius.toLocaleString()} m`;
        syncRadiusChips();
        renderAll();
        showToast(`Catchment radius set to ${state.radius.toLocaleString()}m`);
      });
    });

    document.getElementById("k-slider").addEventListener("input", (e) => {
      state.k = Number(e.target.value);
      document.getElementById("k-value").textContent = String(state.k);
      state.focusedCluster = null;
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

    document.getElementById("reset-filters-btn").addEventListener("click", () => {
      state.radius = state.data.meta.default_radius;
      state.k = state.data.meta.default_k;
      state.colorBy = "cluster";
      state.showWards = true;
      state.focusedCluster = null;
      state.selectedZones = new Set(state.data.localities.map((l) => l.zone));
      state.selectedClusters = new Set(getClusterSlice().profiles.map((p) => p.cluster));
      document.getElementById("radius-slider").value = String(state.radius);
      document.getElementById("radius-value").textContent = `${state.radius.toLocaleString()} m`;
      document.getElementById("k-slider").value = String(state.k);
      document.getElementById("k-value").textContent = String(state.k);
      document.getElementById("color-by-select").value = "cluster";
      document.getElementById("wards-toggle").checked = true;
      syncRadiusChips();
      updateSidebarControls();
      renderAll();
      fitMapToLocalities(getMergedLocalities());
      showToast("Reset all filters");
    });

    document.getElementById("reset-zoom-btn").addEventListener("click", () => {
      state.focusedCluster = null;
      const items = getFilteredLocalities(getMergedLocalities());
      fitMapToLocalities(items);
      renderMapAndExplorer(items);
    });

    // Quick-jump datalist + form
    const dl = document.getElementById("jaipur-locality-list");
    dl.innerHTML = state.data.localities
      .map((l) => `<option value="${escapeHtml(l.name)}"></option>`)
      .join("");

    document.getElementById("quick-jump-form").addEventListener("submit", (e) => {
      e.preventDefault();
      const val = document.getElementById("quick-jump-input").value.trim();
      if (val) flyToLocality(val);
    });
  }

  function renderAll() {
    syncSidebarPillStates();
    const merged = getMergedLocalities();
    const filtered = getFilteredLocalities(merged);
    renderHeroAndKpis(merged, filtered);
    renderMapAndExplorer(filtered);
    renderFinder(filtered);
    renderCompareAndVenues(merged, filtered);
    renderAnalytics(merged);
    observeScrollReveals();
  }

  function isPopoverOpen(el) {
    if (!el || !el.hasAttribute("popover")) return false;
    try {
      return el.matches(":popover-open");
    } catch (_) {
      return false;
    }
  }

  function setupNavbar() {
    if (!Object.hasOwn(HTMLElement.prototype, "popover")) {
      import("https://unpkg.com/@oddbird/popover-polyfill@latest/dist/popover.min.js").catch(() => {});
    }

    const header = document.getElementById("site-header");
    const inner = document.getElementById("header-inner");
    const menu = document.getElementById("site-menu");
    if (!header || !inner || !menu) return;

    let lastHeaderWidth = 0;

    function updateNavLayout(force = false) {
      const currentWidth = header.clientWidth;
      const isCurrentlyWide = header.classList.contains("is-wide");
      if (!force && !isCurrentlyWide && currentWidth <= lastHeaderWidth) return;
      lastHeaderWidth = currentWidth;

      const wasOpen = isPopoverOpen(menu);
      header.classList.add("is-measuring", "is-wide");
      menu.removeAttribute("popover");

      const fits = inner.scrollWidth <= inner.clientWidth;
      if (fits) {
        header.classList.add("is-wide");
      } else {
        header.classList.remove("is-wide");
        menu.setAttribute("popover", "auto");
        if (wasOpen && typeof menu.showPopover === "function") {
          try {
            menu.showPopover();
          } catch (_) {}
        }
      }

      requestAnimationFrame(() => header.classList.remove("is-measuring"));
    }

    const themeToggle = document.getElementById("theme-toggle");
    const ro = new ResizeObserver(() => updateNavLayout(false));
    ro.observe(header);
    ro.observe(menu);
    if (themeToggle) ro.observe(themeToggle);
    updateNavLayout(true);

    function navigateToTab(tabId) {
      const aboutDialog = document.getElementById("about-dialog");
      if (aboutDialog && aboutDialog.open) closeTopLayer(aboutDialog);
      activateTabById(tabId);
      if (isPopoverOpen(menu) && typeof menu.hidePopover === "function") {
        menu.hidePopover();
      }
      const shell = document.querySelector(".tabs-shell");
      if (shell) shell.scrollIntoView({ behavior: "smooth", block: "start" });
    }

    document.querySelectorAll("[data-nav-tab]").forEach((trigger) => {
      trigger.addEventListener("click", (e) => {
        if (trigger.tagName === "A") e.preventDefault();
        navigateToTab(trigger.dataset.navTab);
      });
    });

    const navCta = document.getElementById("nav-cta-btn");
    if (navCta) navCta.addEventListener("click", () => navigateToTab("tab-finder"));

    const heroExplore = document.getElementById("hero-explore-btn");
    if (heroExplore) heroExplore.addEventListener("click", () => navigateToTab("tab-map"));

    setupHeroGlobe3D();
  }

  function setupHeroGlobe3D() {
    const canvas = document.getElementById("hero-globe-canvas");
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const size = 200;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = size * dpr;
    canvas.height = size * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const cx = size / 2;
    const cy = size / 2;
    const radius = 82;

    // 180 Fibonacci lattice points on unit sphere
    const goldenAngle = Math.PI * (3 - Math.sqrt(5));
    const lattice = [];
    const totalPts = 180;
    for (let i = 0; i < totalPts; i += 1) {
      const y = 1 - (i / (totalPts - 1)) * 2;
      const r = Math.sqrt(Math.max(0, 1 - y * y));
      const theta = goldenAngle * i;
      lattice.push({ x: Math.cos(theta) * r, y, z: Math.sin(theta) * r });
    }

    // Highlighted spatial cluster beacons on the sphere surface
    const beacons = [
      { lat: 0.46, lon: 1.32, color: "#F4F4F7", size: 3.1 },
      { lat: 0.52, lon: 1.48, color: "#D4D4D8", size: 2.5 },
      { lat: -0.35, lon: 2.6, color: "#60A5FA", size: 2.6 },
      { lat: 0.72, lon: -0.6, color: "#E4E4E7", size: 2.5 },
      { lat: -0.62, lon: -1.1, color: "#F4F4F7", size: 2.8 },
      { lat: 0.15, lon: -2.4, color: "#60A5FA", size: 2.4 },
      { lat: 0.25, lon: 0.2, color: "#A1A1AA", size: 2.5 },
      { lat: -0.18, lon: 0.9, color: "#F4F4F7", size: 2.4 },
      { lat: 0.85, lon: 2.1, color: "#93C5FD", size: 2.2 },
      { lat: -0.78, lon: 1.9, color: "#E4E4E7", size: 2.3 },
      { lat: 0.05, lon: 3.1, color: "#60A5FA", size: 2.5 },
      { lat: -0.42, lon: -2.2, color: "#D4D4D8", size: 2.4 },
    ].map((b) => ({
      x: Math.cos(b.lat) * Math.cos(b.lon),
      y: -Math.sin(b.lat),
      z: Math.cos(b.lat) * Math.sin(b.lon),
      color: b.color,
      size: b.size,
    }));

    const motionQuery = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;
    let reducedMotion = Boolean(motionQuery && motionQuery.matches);
    let yaw = 0.8;
    let pitch = 0.34;
    let scrollSpinVelocity = 0;
    let dragging = false;
    let dragX = 0;
    let dragY = 0;
    let rafId = null;

    function project(x0, y0, z0) {
      const cyRot = Math.cos(yaw);
      const syRot = Math.sin(yaw);
      const x1 = x0 * cyRot + z0 * syRot;
      const z1 = -x0 * syRot + z0 * cyRot;

      const cp = Math.cos(pitch);
      const sp = Math.sin(pitch);
      const y2 = y0 * cp - z1 * sp;
      const z2 = y0 * sp + z1 * cp;

      // Subtle -15 deg planetary axial roll
      const cr = 0.9659;
      const sr = -0.2588;
      const x3 = x1 * cr - y2 * sr;
      const y3 = x1 * sr + y2 * cr;

      return { px: cx + x3 * radius, py: cy + y3 * radius, z: z2 };
    }

    function drawWireRing(latRad, isMeridian, lonOffset) {
      const steps = 48;
      for (let s = 0; s < steps; s += 1) {
        const a0 = (s / steps) * Math.PI * 2;
        const a1 = ((s + 1) / steps) * Math.PI * 2;
        const pt = (a) => {
          if (isMeridian) {
            return project(Math.cos(a) * Math.cos(lonOffset), Math.sin(a), Math.cos(a) * Math.sin(lonOffset));
          }
          const cr = Math.cos(latRad);
          return project(Math.cos(a) * cr, -Math.sin(latRad), Math.sin(a) * cr);
        };
        const p0 = pt(a0);
        const p1 = pt(a1);
        const zMid = (p0.z + p1.z) * 0.5;
        ctx.beginPath();
        ctx.moveTo(p0.px, p0.py);
        ctx.lineTo(p1.px, p1.py);
        if (zMid >= 0) {
          ctx.strokeStyle = `rgba(147, 197, 253, ${(0.08 + 0.16 * zMid).toFixed(3)})`;
          ctx.lineWidth = 0.95;
        } else {
          ctx.strokeStyle = "rgba(148, 163, 184, 0.045)";
          ctx.lineWidth = 0.7;
        }
        ctx.stroke();
      }
    }

    function renderFrame() {
      ctx.clearRect(0, 0, size, size);

      // Outer subtle silver atmospheric glow behind sphere
      const aura = ctx.createRadialGradient(cx - radius * 0.25, cy - radius * 0.25, radius * 0.2, cx, cy, radius * 1.18);
      aura.addColorStop(0, "rgba(255, 255, 255, 0.12)");
      aura.addColorStop(0.65, "rgba(96, 165, 250, 0.06)");
      aura.addColorStop(1, "rgba(9, 9, 11, 0)");
      ctx.fillStyle = aura;
      ctx.beginPath();
      ctx.arc(cx, cy, radius * 1.18, 0, Math.PI * 2);
      ctx.fill();

      // Volumetric 3D obsidian shaded globe body
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.clip();

      const bodyGrad = ctx.createRadialGradient(cx - radius * 0.36, cy - radius * 0.36, radius * 0.08, cx, cy, radius * 1.05);
      bodyGrad.addColorStop(0, "rgba(82, 82, 91, 0.42)");
      bodyGrad.addColorStop(0.45, "rgba(24, 24, 29, 0.88)");
      bodyGrad.addColorStop(0.84, "rgba(12, 12, 15, 0.96)");
      bodyGrad.addColorStop(1, "rgba(6, 6, 8, 0.99)");
      ctx.fillStyle = bodyGrad;
      ctx.fillRect(cx - radius, cy - radius, radius * 2, radius * 2);

      // 3D Latitude & Meridian grid wrapping around the volume
      for (const latDeg of [-52, -26, 0, 26, 52]) {
        drawWireRing((latDeg * Math.PI) / 180, false, 0);
      }
      for (let m = 0; m < 6; m += 1) {
        drawWireRing(0, true, (m * Math.PI) / 6);
      }

      // Depth-sorted 3D lattice dots + beacon nodes
      const items = [];
      for (const pt of lattice) {
        const p = project(pt.x, pt.y, pt.z);
        items.push({ kind: "dot", ...p });
      }
      const frontBeacons = [];
      for (const b of beacons) {
        const p = project(b.x, b.y, b.z);
        items.push({ kind: "beacon", color: b.color, size: b.size, ...p });
        if (p.z > 0.12) frontBeacons.push({ ...p, color: b.color });
      }

      // Great-circle style connecting arcs on front hemisphere
      for (let i = 0; i < frontBeacons.length - 1; i += 2) {
        const a = frontBeacons[i];
        const b = frontBeacons[i + 1];
        const mx = (a.px + b.px) * 0.5;
        const my = (a.py + b.py) * 0.5;
        const lift = 0.84;
        ctx.beginPath();
        ctx.moveTo(a.px, a.py);
        ctx.quadraticCurveTo(cx + (mx - cx) * (2 - lift), cy + (my - cy) * (2 - lift), b.px, b.py);
        ctx.strokeStyle = "rgba(244, 244, 247, 0.24)";
        ctx.lineWidth = 1;
        ctx.stroke();
      }

      items.sort((a, b) => a.z - b.z);
      for (const it of items) {
        if (it.kind === "dot") {
          const front = it.z >= 0;
          const alpha = front ? 0.20 + 0.52 * it.z : 0.05 + 0.07 * (1 + it.z);
          const rDot = front ? 1.0 + 0.8 * it.z : 0.75;
          ctx.fillStyle = front
            ? `rgba(228, 228, 231, ${alpha.toFixed(3)})`
            : `rgba(113, 113, 122, ${alpha.toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(it.px, it.py, rDot, 0, Math.PI * 2);
          ctx.fill();
        } else {
          const frontAlpha = it.z >= 0 ? 0.55 + 0.45 * it.z : 0.14;
          const haloR = it.size * (it.z >= 0 ? 3.0 : 1.5);
          const halo = ctx.createRadialGradient(it.px, it.py, 0.5, it.px, it.py, haloR);
          halo.addColorStop(0, it.color);
          halo.addColorStop(1, "rgba(0,0,0,0)");
          ctx.globalAlpha = frontAlpha * 0.6;
          ctx.fillStyle = halo;
          ctx.beginPath();
          ctx.arc(it.px, it.py, haloR, 0, Math.PI * 2);
          ctx.fill();

          ctx.globalAlpha = frontAlpha;
          ctx.fillStyle = it.color;
          ctx.beginPath();
          ctx.arc(it.px, it.py, it.z >= 0 ? it.size : it.size * 0.6, 0, Math.PI * 2);
          ctx.fill();
          ctx.globalAlpha = 1;
        }
      }

      // Inner specular monochrome rim highlight
      const rim = ctx.createLinearGradient(cx - radius, cy - radius, cx + radius, cy + radius);
      rim.addColorStop(0, "rgba(244, 244, 247, 0.36)");
      rim.addColorStop(0.5, "rgba(161, 161, 170, 0.12)");
      rim.addColorStop(1, "rgba(255, 255, 255, 0.22)");
      ctx.strokeStyle = rim;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(cx, cy, radius - 0.8, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    function tick() {
      if (!reducedMotion && !dragging && !document.hidden) {
        yaw += 0.0052 + scrollSpinVelocity;
        scrollSpinVelocity *= 0.9;
        if (Math.abs(scrollSpinVelocity) < 0.0001) scrollSpinVelocity = 0;
      }
      renderFrame();
      if (!reducedMotion || dragging) {
        rafId = requestAnimationFrame(tick);
      } else {
        rafId = null;
      }
    }

    function startLoop() {
      if (rafId === null) rafId = requestAnimationFrame(tick);
    }

    canvas.addEventListener("pointerdown", (e) => {
      dragging = true;
      dragX = e.clientX;
      dragY = e.clientY;
      if (typeof canvas.setPointerCapture === "function") {
        try {
          canvas.setPointerCapture(e.pointerId);
        } catch (_) {}
      }
      startLoop();
    });

    canvas.addEventListener("pointermove", (e) => {
      if (!dragging) return;
      const dx = e.clientX - dragX;
      const dy = e.clientY - dragY;
      dragX = e.clientX;
      dragY = e.clientY;
      yaw += dx * 0.01;
      pitch = Math.max(-0.85, Math.min(0.85, pitch + dy * 0.008));
      renderFrame();
    });

    const endDrag = () => {
      dragging = false;
    };
    canvas.addEventListener("pointerup", endDrag);
    canvas.addEventListener("pointercancel", endDrag);

    if (motionQuery && typeof motionQuery.addEventListener === "function") {
      motionQuery.addEventListener("change", (e) => {
        reducedMotion = e.matches;
        if (reducedMotion) renderFrame();
        else startLoop();
      });
    }

    document.addEventListener("visibilitychange", () => {
      if (!document.hidden && !reducedMotion) startLoop();
    });

    renderFrame();
    if (!reducedMotion) startLoop();

    nudgeGlobeOnScroll = (deltaY) => {
      if (reducedMotion || dragging) return;
      scrollSpinVelocity = Math.max(-0.08, Math.min(0.08, scrollSpinVelocity + deltaY * 0.00028));
      startLoop();
    };
  }

  const REVEAL_SELECTOR = [
    ".stitch-editorial-row",
    ".stitch-marquee-strip",
    ".stitch-cap-left",
    ".stitch-telemetry-card",
    ".stitch-tools-section",
    ".stitch-closing-cta",
    ".kpi-card",
    ".map-frame-wrap",
    ".spotlight-card",
    ".section-header-row",
    ".cluster-card",
    ".podium-card",
    ".finder-sliders-grid",
    ".chart-card",
    ".table-wrapper",
    ".dev-card",
    ".pipeline-card",
    ".pipeline-step",
    ".info-banner",
    ".app-footer",
  ].join(", ");

  function setupStitchAccordion() {
    const acc = document.getElementById("stitch-insights-accordion");
    if (!acc) return;
    const supportsNativeName = typeof HTMLDetailsElement !== "undefined"
      && Object.hasOwn(HTMLDetailsElement.prototype, "name");

    acc.addEventListener("click", (e) => {
      const target = e.target && typeof e.target.closest === "function" ? e.target : null;
      if (target && target.closest(".stitch-accordion.always-open details[open] > summary")) {
        e.preventDefault();
      }
    });

    acc.addEventListener(
      "toggle",
      (e) => {
        const details = e.target;
        if (!details || details.tagName !== "DETAILS") return;
        const summary = details.querySelector ? details.querySelector(":scope > summary") : null;
        if (summary) summary.setAttribute("aria-disabled", String(Boolean(details.open)));

        if (details.open) {
          if (!supportsNativeName && details.hasAttribute("name")) {
            acc.querySelectorAll("details[name]").forEach((other) => {
              if (other !== details && other.open) other.open = false;
            });
          }
          if (details.dataset && details.dataset.insightMode) {
            state.insightMode = details.dataset.insightMode;
            if (state.data) {
              const merged = getMergedLocalities();
              const filtered = getFilteredLocalities(merged);
              const visibleMatched = filtered.reduce((sum, r) => sum + r.total_pois, 0);
              const topLeader = [...merged].sort((a, b) => b.readiness - a.readiness)[0];
              renderStitchTelemetry(merged, filtered, visibleMatched, topLeader, getClusterSlice());
            }
          }
        }
      },
      { capture: true }
    );
  }

  function observeScrollReveals() {
    if (!revealObserver) return;
    const targets = document.querySelectorAll(REVEAL_SELECTOR);
    const parentGroupCounts = new Map();
    targets.forEach((el) => {
      const rect = typeof el.getBoundingClientRect === "function" ? el.getBoundingClientRect() : null;
      if (rect && rect.width === 0 && rect.height === 0) return;
      const groupKey = el.parentElement || document.documentElement;
      const groupIdx = parentGroupCounts.get(groupKey) || 0;
      parentGroupCounts.set(groupKey, groupIdx + 1);
      if (el.classList.contains("is-inview")) return;
      if (!el.dataset.revealDelaySet) {
        const delayMs = Math.min(300, (groupIdx % 4) * 75);
        el.style.setProperty("--reveal-delay", `${delayMs}ms`);
        el.dataset.revealDelaySet = "1";
      }
      if (rect && rect.top < (window.innerHeight || 900) * 0.96) {
        requestAnimationFrame(() => el.classList.add("is-inview"));
      } else {
        revealObserver.observe(el);
      }
    });
  }

  function setupScrollInteractions() {
    const header = document.getElementById("site-header");
    const progressEl = document.getElementById("scroll-progress-bar");
    const backdropEl = document.querySelector(".bg-backdrop");
    const topBtn = document.getElementById("scroll-top-btn");

    const motionOk = !window.matchMedia || window.matchMedia("(prefers-reduced-motion: no-preference)").matches;
    const supportsCssScroll = typeof CSS !== "undefined" && typeof CSS.supports === "function"
      && CSS.supports("(animation-timeline: scroll()) and (animation-range: 0% 100%)");

    if (motionOk && typeof IntersectionObserver !== "undefined") {
      document.documentElement.classList.add("has-reveal-io");
      revealObserver = new IntersectionObserver(
        (entries) => {
          entries.forEach((entry) => {
            if (entry.isIntersecting) {
              entry.target.classList.add("is-inview");
              revealObserver.unobserve(entry.target);
            }
          });
        },
        { rootMargin: "0px 0px -48px 0px", threshold: 0.08 }
      );
      observeScrollReveals();
    }

    let lastY = window.scrollY || 0;
    let scrollTicking = false;

    function updateOnScroll() {
      scrollTicking = false;
      const y = window.scrollY || window.pageYOffset || 0;
      const delta = y - lastY;
      lastY = y;

      if (header) header.classList.toggle("is-scrolled", y > 24);
      if (topBtn) topBtn.classList.toggle("is-visible", y > 320);

      const docEl = document.documentElement;
      const maxScroll = Math.max(1, (docEl.scrollHeight || 0) - (window.innerHeight || 0));
      const pct = Math.min(1, Math.max(0, y / maxScroll));

      if (!supportsCssScroll) {
        if (progressEl) progressEl.style.setProperty("--scroll-progress", pct.toFixed(4));
        if (backdropEl && motionOk) {
          const shift = (-24 * pct).toFixed(2);
          const scale = (1.04 - 0.04 * pct).toFixed(4);
          backdropEl.style.transform = `translate3d(0, ${shift}px, 0) scale(${scale})`;
        }
      }

      if (nudgeGlobeOnScroll && Math.abs(delta) > 0) {
        nudgeGlobeOnScroll(Math.max(-80, Math.min(80, delta)));
      }
    }

    window.addEventListener(
      "scroll",
      () => {
        if (!scrollTicking) {
          scrollTicking = true;
          requestAnimationFrame(updateOnScroll);
        }
      },
      { passive: true }
    );

    if (topBtn) {
      topBtn.addEventListener("click", () => {
        window.scrollTo({ top: 0, behavior: motionOk ? "smooth" : "auto" });
      });
    }

    updateOnScroll();
  }

  async function boot() {
    setupThemeToggle();
    setupNavbar();
    setupTabs();
    setupDialog();
    setupTableSorting();
    setupStitchAccordion();
    setupScrollInteractions();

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
    setupSidebarAndQuickJump();
    setupFinderSliders();
    setupCompareControls();
    setupCrimeHandlers();
    renderAll();
    requestAnimationFrame(() => {
      if (map) {
        map.invalidateSize({ pan: false });
        fitMapToLocalities(getFilteredLocalities(getMergedLocalities()), false);
      }
    });
  }

  boot().catch((err) => {
    document.getElementById("hero-summary").textContent = `Error loading PRIME PLOT data: ${err.message}`;
  });
})();
