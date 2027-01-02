/* 行万里路 · 足迹地图 */
(function () {
  "use strict";

  const data = window.JOURNEY_MAP;
  const portfolio = window.PORTFOLIO_DATA;
  const canvas = document.getElementById("mapCanvas");
  const status = document.getElementById("mapStatus");
  const tooltip = document.getElementById("mapTooltip");
  const statEl = document.getElementById("mapStat");
  const hintEl = document.getElementById("mapHint");
  const backBtn = document.getElementById("mapBack");
  const layout = document.getElementById("mapLayout");
  const detail = document.getElementById("mapDetail");
  if (!data || !data.geo || !canvas || !portfolio) return;

  const WEST = 73.4, EAST = 145.6, SOUTH = 3.3, NORTH = 53.6, W = 1000;
  const merc = (lat) => Math.log(Math.tan(Math.PI / 4 + Math.max(-85, Math.min(85, lat)) * Math.PI / 360));
  const M_N = merc(NORTH), M_S = merc(SOUTH);
  const H = Math.round(W * (M_N - M_S) / ((EAST - WEST) * Math.PI / 180));
  const project = (lng, lat) => ({
    x: (lng - WEST) / (EAST - WEST) * W,
    y: (M_N - merc(lat)) / (M_N - M_S) * H,
  });
  const inBounds = (lng, lat) => lng >= WEST && lng <= EAST && lat >= SOUTH && lat <= NORTH;
  const fmt = (n) => n.toFixed(1);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  function ringPath(ring, closed) {
    let d = "";
    for (let i = 0; i < ring.length; i++) {
      const pt = project(ring[i][0], ring[i][1]);
      d += (i === 0 ? "M" : "L") + fmt(pt.x) + " " + fmt(pt.y);
    }
    return d + (closed ? "Z" : "");
  }

  function geometryPath(geom) {
    const parts = [];
    switch (geom.type) {
      case "Polygon": geom.coordinates.forEach((r) => parts.push(ringPath(r, true))); break;
      case "MultiPolygon": geom.coordinates.forEach((p) => p.forEach((r) => parts.push(ringPath(r, true)))); break;
      case "LineString": parts.push(ringPath(geom.coordinates, false)); break;
      case "MultiLineString": geom.coordinates.forEach((r) => parts.push(ringPath(r, false))); break;
    }
    return parts.join("");
  }

  const photoById = new Map(portfolio.photos.map((p) => [p.id, p]));
  const albumById = new Map(portfolio.albums.map((a) => [a.id, a]));
  const regions = data.regions || [];
  const regionById = new Map(regions.map((r) => [r.id, r]));
  const byProvince = new Map(), byCountry = new Map();
  const placePhotos = new Map();

  for (const [pid, loc] of Object.entries(data.photos || {})) {
    if (!loc || !inBounds(loc.point[0], loc.point[1])) continue;
    const photo = photoById.get(Number(pid));
    if (!photo) continue;
    const entry = { photo, loc };
    if (loc.area) {
      if (!byProvince.has(loc.area)) byProvince.set(loc.area, []);
      byProvince.get(loc.area).push(entry);
    }
    const key = loc.area + "|" + Math.round(loc.point[0] * 2) + "|" + Math.round(loc.point[1] * 2);
    if (!placePhotos.has(key)) placePhotos.set(key, []);
    placePhotos.get(key).push(entry);
  }

  const pins = [...placePhotos.values()].map((entries) => {
    const first = entries[0];
    return {
      x: project(first.loc.point[0], first.loc.point[1]).x,
      y: project(first.loc.point[0], first.loc.point[1]).y,
      area: first.loc.area,
      place: first.loc.place,
      entries: entries.sort((a, b) => b.photo.id - a.photo.id),
    };
  }).sort((a, b) => b.entries.length - a.entries.length);

  const shapes = data.geo.features.map((f, idx) => {
    const p = f.properties || {};
    const list = p.kind === "province" ? (byProvince.get(p.code) || [])
      : p.kind === "country" ? (byCountry.get(p.iso) || []) : [];
    return {
      id: "shape-" + idx,
      name: p.name || "",
      kind: p.kind,
      area: p.kind === "province" ? p.code : p.kind === "country" ? p.iso : "",
      d: geometryPath(f.geometry),
      count: list.length,
      cover: list.length ? (albumById.get(list[0].photo.album)?.cover || list[0].photo.thumb) : "",
      active: list.length > 0,
    };
  });

  const litShapes = shapes.filter((s) => s.active && s.kind !== "line");
  const litCount = litShapes.length;
  const litPhotos = litShapes.reduce((sum, s) => sum + s.count, 0);
  if (statEl) {
    statEl.innerHTML = "已点亮 <strong>" + litCount + "</strong> 个地区 · 共 <strong>" + litPhotos + "</strong> 张作品";
  }

  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("class", "map__svg");
  svg.setAttribute("viewBox", "0 0 " + W + " " + H);
  svg.setAttribute("role", "group");
  svg.setAttribute("aria-label", "中国及周边地区旅行足迹地图，共 " + litPhotos + " 张作品");
  const zoomGroup = document.createElementNS(NS, "g");
  zoomGroup.setAttribute("class", "map__zoom");
  svg.appendChild(zoomGroup);

  let focused = null;      // { area, scale, x, y }
  let selectedPhoto = null;

  function hideTooltip() {
    if (tooltip) tooltip.hidden = true;
  }

  function showTooltip(html, e) {
    if (!tooltip) return;
    tooltip.innerHTML = html;
    tooltip.hidden = false;
    const r = tooltip.getBoundingClientRect();
    let x = e.clientX + 18, y = e.clientY;
    if (x + r.width > window.innerWidth - 10) x = e.clientX - r.width - 18;
    y = Math.max(r.height / 2 + 10, Math.min(window.innerHeight - r.height / 2 - 10, y));
    tooltip.style.left = x + "px";
    tooltip.style.top = y + "px";
  }

  const tooltipHtml = (cover, title, count) =>
    (cover ? '<img src="' + esc(cover) + '" alt="" />' : "") +
    '<span class="map__tooltip-text"><strong>' + esc(title) + '</strong><span>' + count + ' 张作品</span></span>';

  function selectPhoto(photo, entries) {
    selectedPhoto = photo;
    if (!detail || !focused) return;
    const preview = detail.querySelector(".map__preview");
    const label = detail.querySelector(".map__preview span");
    const img = detail.querySelector(".map__preview img");
    if (img) img.src = photo.thumb;
    if (label) label.textContent = (photo.title || "未命名作品") + " · 查看照片 →";
    if (preview) preview.dataset.photo = photo.id;
    detail.querySelectorAll(".map__places button").forEach((btn) => {
      btn.setAttribute("aria-pressed", String(Number(btn.dataset.album) === photo.album));
    });
    svg.querySelectorAll(".map__pin").forEach((g) => {
      g.classList.toggle("is-selected", Number(g.dataset.photo) === photo.id);
    });
  }

  function openPhoto(photoId) {
    location.hash = "#photo=" + photoId;
  }

  function renderDetail(area, entries) {
    if (!detail) return;
    const reg = regionById.get(area);
    const name = reg ? reg.name : (data.provinces && data.provinces[area]) || area;
    const albumMap = new Map();
    entries.forEach(({ photo }) => {
      const a = albumById.get(photo.album);
      if (!a) return;
      const cur = albumMap.get(a.id) || { album: a, count: 0, photo: photo };
      cur.count += 1;
      albumMap.set(a.id, cur);
    });
    const places = [...albumMap.values()].sort((a, b) => b.count - a.count || b.album.count - a.album.count);
    const first = places[0]?.photo || entries[0].photo;
    detail.innerHTML =
      "<h3>" + esc(name) + "</h3>" +
      '<button type="button" class="map__preview" data-photo="' + first.id + '">' +
      '<img src="' + esc(first.thumb) + '" alt="" /><span>' + esc(first.title || "未命名作品") + " · 查看照片 →</span></button>" +
      '<div class="map__places">' + places.map((p) =>
        '<button type="button" data-album="' + esc(p.album.id) + '" data-photo="' + p.photo.id + '" aria-pressed="false">' +
        "<span>" + esc(p.album.name) + "</span><span>" + p.count + " 张</span></button>").join("") +
      "</div>" +
      '<a href="#region=' + encodeURIComponent(area) + '">浏览全部 ' + entries.length + " 张作品 →</a>";

    detail.querySelector(".map__preview").addEventListener("click", () => openPhoto(Number(detail.querySelector(".map__preview").dataset.photo)));
    detail.querySelectorAll(".map__places button").forEach((btn) => {
      btn.addEventListener("click", () => {
        const target = entries.find((e) => e.photo.album === btn.dataset.album);
        if (target) selectPhoto(target.photo, entries);
      });
      btn.addEventListener("dblclick", () => openPhoto(Number(btn.dataset.photo)));
    });
    selectPhoto(first, entries);
  }

  function applyZoom() {
    zoomGroup.style.transform = focused
      ? "translate(" + focused.x + "px," + focused.y + "px) scale(" + focused.scale + ")"
      : "none";
    const inv = focused ? 1 / focused.scale : 1;
    svg.querySelectorAll(".map__pin").forEach((g) => {
      g.setAttribute("transform", "translate(" + g.dataset.x + " " + g.dataset.y + ") scale(" + inv + ")");
    });
  }

  function focusArea(shape, pathEl) {
    const entries = (byProvince.get(shape.area) || []);
    if (!entries.length) return;
    hideTooltip();
    try {
      const box = pathEl.getBBox();
      const scale = Math.min(28, W * 0.8 / box.width, H * 0.8 / box.height);
      focused = {
        area: shape.area,
        scale: scale,
        x: W / 2 - (box.x + box.width / 2) * scale,
        y: H / 2 - (box.y + box.height / 2) * scale,
      };
    } catch (e) {
      focused = { area: shape.area, scale: 1, x: 0, y: 0 };
    }
    layout.classList.add("is-focused");
    if (detail) detail.hidden = false;
    if (backBtn) backBtn.hidden = false;
    if (hintEl) hintEl.hidden = true;
    svg.querySelectorAll(".map__shape").forEach((p) => {
      p.classList.toggle("is-focused", p.dataset.area === focused.area);
    });
    svg.querySelectorAll(".map__pin").forEach((g) => {
      g.style.display = g.dataset.area === focused.area ? "" : "none";
    });
    applyZoom();
    renderDetail(focused.area, entries);
    layout.scrollIntoView({ block: "start", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
  }

  function clearFocus() {
    focused = null;
    selectedPhoto = null;
    layout.classList.remove("is-focused");
    if (detail) { detail.hidden = true; detail.innerHTML = ""; }
    if (backBtn) backBtn.hidden = true;
    if (hintEl) hintEl.hidden = false;
    svg.querySelectorAll(".map__shape").forEach((p) => p.classList.remove("is-focused", "is-hovered"));
    svg.querySelectorAll(".map__pin").forEach((g) => { g.style.display = ""; g.classList.remove("is-selected"); });
    applyZoom();
  }

  // Shapes
  shapes.forEach((s) => {
    const path = document.createElementNS(NS, "path");
    path.setAttribute("d", s.d);
    path.setAttribute("class", "map__shape" + (s.active ? " is-active" : "") + (s.kind === "line" ? " is-line" : ""));
    if (s.area) path.dataset.area = s.area;
    if (s.active) {
      path.setAttribute("tabindex", "0");
      path.setAttribute("role", "button");
      path.setAttribute("aria-label", s.name + "，" + s.count + " 张作品");
      path.addEventListener("mouseenter", (e) => {
        path.classList.add("is-hovered");
        showTooltip(tooltipHtml(s.cover, s.name, s.count), e);
      });
      path.addEventListener("mousemove", (e) => showTooltip(tooltipHtml(s.cover, s.name, s.count), e));
      path.addEventListener("mouseleave", () => { path.classList.remove("is-hovered"); hideTooltip(); });
      path.addEventListener("click", () => focusArea(s, path));
      path.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); focusArea(s, path); }
      });
    }
    zoomGroup.appendChild(path);
  });

  // Pins
  pins.forEach((pin) => {
    const g = document.createElementNS(NS, "g");
    g.setAttribute("class", "map__pin");
    g.dataset.x = pin.x;
    g.dataset.y = pin.y;
    g.dataset.area = pin.area || "";
    g.dataset.photo = pin.entries[0].photo.id;
    g.setAttribute("transform", "translate(" + pin.x + " " + pin.y + ")");
    const hit = document.createElementNS(NS, "circle");
    hit.setAttribute("r", "7");
    hit.setAttribute("fill", "transparent");
    const mark = document.createElementNS(NS, "circle");
    mark.setAttribute("class", "map__mark");
    mark.setAttribute("r", "4.2");
    g.append(hit, mark);
    const first = pin.entries[0];
    const title = (albumById.get(first.photo.album)?.name) || pin.place || first.photo.title || "未命名作品";
    const cover = albumById.get(first.photo.album)?.cover || first.photo.thumb;
    g.addEventListener("mouseenter", (e) => {
      if (focused) {
        selectPhoto(first.photo, byProvince.get(focused.area) || []);
      } else {
        showTooltip(tooltipHtml(cover, title, pin.entries.length), e);
      }
    });
    g.addEventListener("mousemove", (e) => {
      if (!focused) showTooltip(tooltipHtml(cover, title, pin.entries.length), e);
    });
    g.addEventListener("mouseleave", hideTooltip);
    g.addEventListener("click", (e) => {
      e.stopPropagation();
      if (focused) {
        openPhoto(first.photo.id);
      } else {
        const s = shapes.find((x) => x.area === pin.area && x.active);
        if (s) {
          const el = zoomGroup.querySelector('path[data-area="' + s.area + '"]');
          if (el) focusArea(s, el);
        }
      }
    });
    zoomGroup.appendChild(g);
  });

  canvas.innerHTML = "";
  canvas.appendChild(svg);
  if (backBtn) backBtn.addEventListener("click", clearFocus);
})();
