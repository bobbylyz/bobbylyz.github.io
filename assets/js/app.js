(function () {
  "use strict";

  const data = window.PORTFOLIO_DATA;
  if (!data || !Array.isArray(data.photos)) return;

  const all = data.photos;
  const byId = new Map(all.map((p) => [p.id, p]));
  const state = {
    filter: "all",
    sort: "desc",
    list: [],
    current: -1,
  };

  const $ = (id) => document.getElementById(id);
  const header = $("header");
  const filtersEl = $("filters");
  const galleryEl = $("gallery");
  const emptyEl = $("empty");
  const resultCount = $("resultCount");
  const sortSelect = $("sortSelect");
  const lightbox = $("lightbox");
  const lbImage = $("lbImage");
  const lbTitle = $("lbTitle");
  const lbMeta = $("lbMeta");
  const lbCounter = $("lbCounter");
  const lbBottom = $("lbBottom");
  const lbDownload = $("lbDownload");

  // Static statistics
  $("statCount").textContent = all.length;
  $("aboutCount").textContent = all.length + " 幅";
  const months = [...new Set(all.map((p) => p.month).filter(Boolean))].sort();
  $("statMonths").textContent = months.length;
  $("year").textContent = new Date().getFullYear();

  // Hero background
  const heroPhoto = byId.get(data.heroId) || all[0];
  $("heroBg").style.backgroundImage = `url("assets/hero.jpg")`;

  // Filter definitions
  const filterDefs = [
    { key: "all", label: "全部", test: () => true },
    { key: "panorama", label: "宽幅全景", test: (p) => p.frame === "panorama" },
    { key: "standard", label: "标准画幅", test: (p) => p.frame === "standard" },
    { key: "vertical", label: "竖幅 / 方幅", test: (p) => p.frame === "portrait" || p.frame === "square" },
    { key: "2026", label: "2026", test: (p) => p.year === "2026" },
    { key: "2025", label: "2025", test: (p) => p.year === "2025" },
  ];

  function renderFilters() {
    filtersEl.innerHTML = "";
    filterDefs.forEach((f) => {
      const count = all.filter(f.test).length;
      if (!count) return;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "chip" + (state.filter === f.key ? " active" : "");
      btn.innerHTML = `${f.label}<span>${count}</span>`;
      btn.addEventListener("click", () => {
        state.filter = f.key;
        renderFilters();
        renderGallery();
      });
      filtersEl.appendChild(btn);
    });
  }

  function shuffle(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  function computeList() {
    const def = filterDefs.find((f) => f.key === state.filter) || filterDefs[0];
    let list = all.filter(def.test);
    if (state.sort === "asc") {
      list.sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id);
    } else if (state.sort === "desc") {
      list.sort((a, b) => b.date.localeCompare(a.date) || a.id - b.id);
    } else {
      list = shuffle(list);
    }
    state.list = list;
  }

  function renderGallery() {
    computeList();
    galleryEl.innerHTML = "";
    resultCount.textContent = `${state.list.length} / ${all.length} 幅`;
    emptyEl.hidden = state.list.length > 0;

    const frag = document.createDocumentFragment();
    state.list.forEach((p, index) => {
      const card = document.createElement("button");
      card.type = "button";
      card.className = "card";
      card.setAttribute("aria-label", `查看 ${p.title}`);
      card.style.animationDelay = `${Math.min(index, 12) * 25}ms`;

      const img = document.createElement("img");
      img.src = p.thumb;
      img.alt = p.title;
      img.loading = index < 24 ? "eager" : "lazy";
      img.decoding = "async";
      img.width = p.thumbW;
      img.height = p.thumbH;
      img.style.aspectRatio = `${p.thumbW} / ${p.thumbH}`;

      const overlay = document.createElement("span");
      overlay.className = "card-overlay";
      overlay.innerHTML = `<strong>${p.title}</strong><small>${p.date || "珍藏影像"} · 点击放大</small>`;

      card.append(img, overlay);
      card.addEventListener("click", () => openLightbox(index));
      frag.appendChild(card);
    });
    galleryEl.appendChild(frag);
  }

  function renderMonthChart() {
    const counts = new Map();
    all.forEach((p) => {
      if (p.month) counts.set(p.month, (counts.get(p.month) || 0) + 1);
    });
    const entries = [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0]));
    const max = Math.max(1, ...entries.map((e) => e[1]));
    const chart = $("monthChart");
    entries.forEach(([ym, n]) => {
      const col = document.createElement("div");
      col.className = "month-col";
      col.title = `${ym}：${n} 幅`;
      col.innerHTML = `
        <span class="month-count">${n}</span>
        <div class="bar-wrap"><div class="bar" style="height:${Math.max(6, Math.round((n / max) * 140))}px"></div></div>
        <span class="month-label">${ym.slice(2).replace("-", ".")}</span>`;
      chart.appendChild(col);
    });
  }

  // Lightbox
  function showSlide(index) {
    const list = state.list;
    if (!list.length) return;
    state.current = (index + list.length) % list.length;
    const p = list[state.current];
    lbImage.src = p.large;
    lbImage.alt = p.title;
    lbTitle.textContent = p.title;
    const frameLabel = { panorama: "宽幅全景", standard: "标准画幅", portrait: "竖幅", square: "方幅" }[p.frame] || "影像";
    lbMeta.textContent = `${p.date || "未知日期"} · ${frameLabel} · ${p.width} × ${p.height}`;
    lbCounter.textContent = `${state.current + 1} / ${list.length}`;
    lbBottom.textContent = p.source;
    lbDownload.href = p.large;
    lbDownload.setAttribute("download", p.source.replace(/\.jpg$/i, "") + ".jpg");
    // Preload neighbours
    [state.current - 1, state.current + 1].forEach((i) => {
      const n = list[(i + list.length) % list.length];
      if (n) { const pre = new Image(); pre.src = n.large; }
    });
  }

  function openLightbox(index) {
    showSlide(index);
    lightbox.hidden = false;
    document.body.classList.add("lb-open");
    $("lbClose").focus();
  }

  function closeLightbox() {
    lightbox.hidden = true;
    document.body.classList.remove("lb-open");
    lbImage.removeAttribute("src");
  }

  $("lbClose").addEventListener("click", closeLightbox);
  $("lbPrev").addEventListener("click", () => showSlide(state.current - 1));
  $("lbNext").addEventListener("click", () => showSlide(state.current + 1));
  $("lbStage").addEventListener("click", (e) => {
    if (e.target === $("lbStage")) closeLightbox();
  });
  document.addEventListener("keydown", (e) => {
    if (lightbox.hidden) return;
    if (e.key === "Escape") closeLightbox();
    if (e.key === "ArrowLeft") showSlide(state.current - 1);
    if (e.key === "ArrowRight") showSlide(state.current + 1);
  });

  let touchX = null;
  lightbox.addEventListener("touchstart", (e) => { touchX = e.changedTouches[0].clientX; }, { passive: true });
  lightbox.addEventListener("touchend", (e) => {
    if (touchX === null) return;
    const dx = e.changedTouches[0].clientX - touchX;
    if (Math.abs(dx) > 50) showSlide(state.current + (dx < 0 ? 1 : -1));
    touchX = null;
  }, { passive: true });

  sortSelect.addEventListener("change", () => {
    state.sort = sortSelect.value;
    renderGallery();
  });

  window.addEventListener("scroll", () => {
    header.classList.toggle("scrolled", window.scrollY > 40);
  }, { passive: true });

  renderFilters();
  renderGallery();
  renderMonthChart();
})();
