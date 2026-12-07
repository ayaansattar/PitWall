{
// ---------------------------------------------------------------------------
// F1 Race Strategy & Season Explorer: three linked views over one shared state
// ---------------------------------------------------------------------------
const MAX_DRIVERS = 6;
const S = {
  meta: null, season: 2024, raceId: null, view: "season",
  metric: "pts", team: "all", resScope: "race", resSort: { key: "gain", dir: -1 },
  drivers: [], colors: {}, range: null, pinned: null,
  mode: "race", stintSel: {}, filter: true,
};
const raceCache = new Map(), seasonLaps = new Map();
const $ = id => document.getElementById(id);
const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const sec = ms => ms == null ? "–" : (ms / 1000).toFixed(3) + " s";
const median = a => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const slope = pts => { // least-squares slope of [x,y] pairs
  if (pts.length < 4) return null;
  const mx = d3.mean(pts, p => p[0]), my = d3.mean(pts, p => p[1]);
  let num = 0, den = 0; for (const [x, y] of pts) { num += (x - mx) * (y - my); den += (x - mx) ** 2; }
  return den ? num / den : null;
};
const dName = id => S.meta.drivers[id] ? S.meta.drivers[id].last : "?";
const dCode = id => S.meta.drivers[id] ? S.meta.drivers[id].code : "?";
const dFull = id => S.meta.drivers[id] ? S.meta.drivers[id].first + " " + S.meta.drivers[id].last : "?";
const cName = id => S.meta.constructors[id] || "?";
const col = d => `var(--s${S.colors[d] || 1})`;
const season = () => S.meta.seasons[S.season];
const raceInfo = id => season().races.find(r => r.id === id);
const raceRows = id => (season().results[id] || { rows: [] }).rows;
const shortRace = n => n.replace(" Grand Prix", " GP");

// ---------- tooltip ----------
const tip = $("tip");
function showTip(html, ev) {
  tip.innerHTML = html; tip.hidden = false;
  const r = tip.getBoundingClientRect();
  let x = ev.clientX + 14, y = ev.clientY + 14;
  if (x + r.width > innerWidth - 8) x = ev.clientX - r.width - 14;
  if (y + r.height > innerHeight - 8) y = ev.clientY - r.height - 14;
  tip.style.left = x + "px"; tip.style.top = y + "px";
}
const hideTip = () => { tip.hidden = true; };

// ---------- driver selection (colour follows the driver, never the rank) ----------
function addDriver(d) {
  if (S.drivers.includes(d)) return true;
  if (S.drivers.length >= MAX_DRIVERS) { $("chipHint").textContent = `Up to ${MAX_DRIVERS} drivers at once. Remove one first.`; return false; }
  const used = new Set(Object.values(S.colors));
  let slot = 1; while (used.has(slot)) slot++;
  S.colors[d] = slot; S.drivers.push(d); return true;
}
function removeDriver(d) { S.drivers = S.drivers.filter(x => x !== d); delete S.colors[d]; delete S.stintSel[d]; if (S.pinned && S.pinned.d === d) S.pinned = null; }
function toggleDriver(d) { S.drivers.includes(d) ? removeDriver(d) : addDriver(d); render(); }

// ---------- race data ----------
async function getRace(id) {
  if (raceCache.has(id)) return raceCache.get(id);
  const yr = S.season;
  if (!seasonLaps.has(yr)) seasonLaps.set(yr, fetch(`data/laps/${yr}.json`).then(r => { if (!r.ok) throw new Error("no lap data"); return r.json(); }));
  const raw = (await seasonLaps.get(yr))[id];
  if (!raw) throw new Error("no lap data");
  const R = { id, by: {}, pits: {}, stints: {}, med: {}, maxLap: 0 };
  for (const [k, v] of Object.entries(raw.drivers)) {
    const d = +k, m = new Map();
    v.lap.forEach((l, i) => m.set(l, { pos: v.pos[i], ms: v.ms[i] }));
    R.by[d] = m; R.maxLap = Math.max(R.maxLap, d3.max(v.lap));
  }
  for (const [d, stop, lap, ms] of raw.pits) (R.pits[d] ||= []).push({ d, stop, lap, ms });
  for (const k of Object.keys(R.by)) {
    const d = +k, laps = [...R.by[d].keys()], last = d3.max(laps);
    const pl = [...new Set((R.pits[d] || []).map(p => p.lap))].sort((a, b) => a - b);
    const st = []; let start = 1;
    for (const p of pl) { if (p >= start) { st.push({ n: st.length + 1, start, end: p }); start = p + 1; } }
    if (start <= last) st.push({ n: st.length + 1, start, end: last });
    R.stints[d] = st;
    const ps = new Set(pl);
    R.by[d].retained = l => l !== 1 && !ps.has(l) && !ps.has(l - 1);
    R.by[d].pitSet = ps;
    R.med[d] = median(laps.filter(l => R.by[d].retained(l)).map(l => R.by[d].get(l).ms));
  }
  // leader by lap (lap 0 = grid)
  const rows = raceRows(id);
  const pole = rows.find(r => r.grid === 1);
  R.leaders = [];
  let prev = pole ? pole.d : null;
  if (prev != null) R.leaders.push({ lap: 0, d: prev, from: null });
  for (let l = 1; l <= R.maxLap; l++) {
    let lead = null;
    for (const [d, m] of Object.entries(R.by)) { const p = m.get(l); if (p && p.pos === 1) lead = +d; }
    if (lead != null && lead !== prev) { R.leaders.push({ lap: l, d: lead, from: prev }); prev = lead; }
  }
  raceCache.set(id, R); return R;
}
const stintOf = (R, d, lap) => (R.stints[d] || []).find(s => lap >= s.start && lap <= s.end);
const gridPos = (rows, d) => { const r = rows.find(x => x.d === d); return r ? (r.grid ?? rows.length) : null; };

// ---------- global bar ----------
function fillSelect(sel, opts, val) { sel.innerHTML = opts.map(([v, t]) => `<option value="${esc(v)}"${String(v) === String(val) ? " selected" : ""}>${esc(t)}</option>`).join(""); }
function renderBar() {
  fillSelect($("seasonSel"), Object.keys(S.meta.seasons).map(y => [y, y]), S.season);
  fillSelect($("raceSel"), season().races.map(r => [r.id, `R${r.round} · ${shortRace(r.name)}`]), S.raceId);
  $("chips").innerHTML = S.drivers.map(d => {
    const inRace = raceRows(S.raceId).some(r => r.d === d);
    return `<span class="chip" title="${esc(dFull(d))}${inRace ? "" : " (not in this race)"}" style="${inRace ? "" : "opacity:.5"}"><i style="background:${col(d)}"></i>${esc(dName(d))}<button aria-label="Remove ${esc(dName(d))}" data-rm="${d}">×</button></span>`;
  }).join("");
  const avail = raceRows(S.raceId).filter(r => !S.drivers.includes(r.d));
  fillSelect($("addDriver"), [["", "choose…"], ...avail.map(r => [r.d, `${dName(r.d)} (${cName(r.c)})`])], "");
  $("addDriver").disabled = S.drivers.length >= MAX_DRIVERS;
  if (S.drivers.length < MAX_DRIVERS) $("chipHint").textContent = S.drivers.length ? "" : "Add drivers to compare them.";
  document.querySelectorAll(".tabs a").forEach(a => a.classList.toggle("on", a.dataset.view === S.view));
}

// ---------- SEASON OVERVIEW ----------
function renderSeason() {
  const s = season(), y = S.season;
  $("seasonTitle").textContent = `${y} season`;
  const teams = s.constructors.map(c => c.c);
  if (S.team !== "all" && !teams.includes(+S.team)) S.team = "all";
  fillSelect($("teamSel"), [["all", "All teams"], ...s.constructors.map(c => [c.c, cName(c.c)])], S.team);
  document.querySelectorAll("[data-metric]").forEach(b => b.classList.toggle("on", b.dataset.metric === S.metric));

  // constructor bars (HTML rows, % width)
  const key = S.metric, cons = [...s.constructors].sort((a, b) => b[key] - a[key] || a.pos - b.pos);
  const mx = d3.max(cons, c => c[key]) || 1;
  $("consNote").textContent = `Final ${y} constructor ${key === "pts" ? "points" : "race wins"}. Click a team to filter.`;
  $("consBars").innerHTML = cons.map(c => {
    const sel = String(c.c) === String(S.team), dim = S.team !== "all" && !sel;
    return `<button class="brow${sel ? " sel" : ""}${dim ? " dim" : ""}" data-team="${c.c}"><span class="t">${esc(cName(c.c))}</span><span class="track"><span class="fill" style="display:block;width:${(c[key] / mx * 100).toFixed(2)}%"></span></span><span class="v">${c[key]}</span></button>`;
  }).join("");

  // drivers for the team filter = anyone who raced for that team this season
  const raced = new Map(); // team -> Set(drivers)
  for (const rs of Object.values(s.results)) for (const r of rs.rows) { if (!raced.has(r.c)) raced.set(r.c, new Set()); raced.get(r.c).add(r.d); }
  const rows = s.drivers.filter(r => S.team === "all" || (raced.get(+S.team) || new Set()).has(r.d));
  $("driverTable").innerHTML = `<thead><tr><th class="n">Pos</th><th>Driver</th><th>Team</th><th class="n">Points</th><th class="n">Wins</th></tr></thead><tbody>` +
    rows.map(r => `<tr class="click${S.drivers.includes(r.d) ? " sel" : ""}" data-d="${r.d}"><td class="n">${r.pos}</td><td>${S.drivers.includes(r.d) ? `<span class="sw" style="background:${col(r.d)}"></span>` : ""}${esc(dFull(r.d))}</td><td>${esc(cName(r.c))}</td><td class="n">${r.pts}</td><td class="n">${r.wins}</td></tr>`).join("") + "</tbody>";

  renderH2H(s);
  drawBalance();
  renderResults(s);
}

function renderH2H(s) {
  const box = $("h2h");
  if (S.team === "all") { box.innerHTML = `<p class="note">Pick a team to see its teammate head-to-head.</p>`; return; }
  const team = +S.team, starts = new Map();
  const perRace = [];
  for (const r of s.races) {
    const rows = raceRows(r.id).filter(x => x.c === team);
    rows.forEach(x => starts.set(x.d, (starts.get(x.d) || 0) + 1));
    perRace.push(rows);
  }
  const pair = [...starts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 2).map(e => e[0]);
  if (pair.length < 2) { box.innerHTML = ""; return; }
  const [a, b] = pair; let wa = 0, wb = 0, n = 0, pa = 0, pb = 0;
  for (const rows of perRace) {
    const ra = rows.find(x => x.d === a), rb = rows.find(x => x.d === b);
    if (ra) pa += ra.pts || 0; if (rb) pb += rb.pts || 0;
    if (ra && rb) { n++; ra.order < rb.order ? wa++ : wb++; }
  }
  const others = [...starts.keys()].filter(d => !pair.includes(d));
  box.innerHTML = `<div class="h2h"><div><div class="big">${wa}</div>${esc(dName(a))}<br><span class="note">${pa} GP pts</span></div>
    <div class="mid">finished ahead<br>in ${n} shared races</div>
    <div class="r"><div class="big">${wb}</div>${esc(dName(b))}<br><span class="note">${pb} GP pts</span></div></div>` +
    (others.length ? `<p class="caveat">Also drove for ${esc(cName(team))}: ${others.map(d => esc(dName(d))).join(", ")}.</p>` : "");
}

function drawBalance() {
  const svg = d3.select("#balanceFig svg"), el = svg.node();
  const W = el.clientWidth, H = el.clientHeight; if (!W) return;
  const m = { l: 44, r: 16, t: 14, b: 28 };
  const data = Object.entries(S.meta.seasons).map(([y, s]) => ({ y: +y, v: s.champShare.share, c: s.champShare.c }));
  const x = d3.scaleLinear().domain(d3.extent(data, d => d.y)).range([m.l, W - m.r]);
  const y = d3.scaleLinear().domain([0, Math.max(0.6, d3.max(data, d => d.v) + 0.05)]).nice().range([H - m.b, m.t]);
  svg.selectAll("*").remove();
  svg.append("g").attr("class", "gridl").attr("transform", `translate(${m.l},0)`).call(d3.axisLeft(y).ticks(4).tickSize(-(W - m.l - m.r)).tickFormat(""));
  svg.append("g").attr("class", "axis").attr("transform", `translate(${m.l},0)`).call(d3.axisLeft(y).ticks(4).tickFormat(d3.format(".0%")));
  svg.append("g").attr("class", "axis").attr("transform", `translate(0,${H - m.b})`).call(d3.axisBottom(x).ticks(W < 420 ? 4 : 11).tickFormat(d3.format("d")));
  svg.append("path").datum(data).attr("fill", "none").style("stroke", "var(--ink)").attr("stroke-width", 2).attr("d", d3.line().x(d => x(d.y)).y(d => y(d.v)));
  const g = svg.append("g");
  g.selectAll("circle.d").data(data).join("circle").attr("class", "d").attr("cx", d => x(d.y)).attr("cy", d => y(d.v))
    .attr("r", d => d.y === S.season ? 7 : 4.5).style("fill", d => d.y === S.season ? "var(--accent)" : "var(--ink)").style("stroke", "var(--bg)").attr("stroke-width", 2);
  const sel = data.find(d => d.y === S.season);
  if (sel) svg.append("text").attr("x", x(sel.y)).attr("y", y(sel.v) + 24).attr("text-anchor", sel.y > 2022 ? "end" : sel.y < 2016 ? "start" : "middle").style("fill", "var(--ink)").style("font-weight", 600)
    .text(`${cName(sel.c)} ${(sel.v * 100).toFixed(0)}%`);
  g.selectAll("circle.hit").data(data).join("circle").attr("class", "hit").attr("cx", d => x(d.y)).attr("cy", d => y(d.v)).attr("r", 14).attr("fill", "transparent").style("cursor", "pointer")
    .on("pointermove", (ev, d) => showTip(`<b>${d.y}</b><br>${esc(cName(d.c))} won the title with <b>${(d.v * 100).toFixed(1)}%</b> of all constructor points`, ev))
    .on("pointerleave", hideTip)
    .on("click", (ev, d) => { hideTip(); setSeason(d.y); });
}

function renderResults(s) {
  const scope = S.resScope; $("resScope").value = scope;
  const ri = raceInfo(S.raceId);
  const races = scope === "race" ? [ri] : s.races;
  let rows = [];
  for (const r of races) {
    const rs = s.results[r.id]; if (!rs) continue;
    for (const x of rs.rows) {
      const g = x.grid ?? rs.starters;
      rows.push({ ...x, race: shortRace(r.name), rid: r.id, round: r.round, gridShow: x.grid ?? "Pit", gain: x.pos != null ? g - x.pos : null });
    }
  }
  if (S.team !== "all") rows = rows.filter(r => r.c === +S.team);
  const { key, dir } = S.resSort;
  rows.sort((a, b) => {
    const va = a[key], vb = b[key];
    if (va == null && vb == null) return 0; if (va == null) return 1; if (vb == null) return -1;
    return (typeof va === "string" ? va.localeCompare(vb) : va - vb) * dir || a.round - b.round || a.order - b.order;
  });
  $("resNote").textContent = (scope === "race" ? `${ri.name}` : `All ${s.races.length} races of ${S.season}`) +
    `${S.team !== "all" ? ", " + cName(+S.team) + " only" : ""}. Gain = grid minus finishing position (classified finishers). Click a row to open that race.`;
  const cols = [["round", "Race", ""], ["d", "Driver", ""], ["c", "Team", ""], ["grid", "Grid", "n"], ["pos", "Finish", "n"], ["gain", "Gain", "n"], ["status", "Status", ""]];
  $("resTable").innerHTML = `<thead><tr>${cols.map(([k, t, c]) => `<th class="sort ${c}${key === k ? (dir > 0 ? " asc" : " desc") : ""}" data-sort="${k}">${t}</th>`).join("")}</tr></thead><tbody>` +
    rows.slice(0, 300).map(r => `<tr class="click${S.drivers.includes(r.d) ? " sel" : ""}" data-rid="${r.rid}" data-d="${r.d}"><td>${esc(r.race)}</td><td>${S.drivers.includes(r.d) ? `<span class="sw" style="background:${col(r.d)}"></span>` : ""}${esc(dName(r.d))}</td><td>${esc(cName(r.c))}</td><td class="n">${esc(r.gridShow)}</td><td class="n">${r.pos ?? "–"}</td><td class="n">${r.gain == null ? "–" : (r.gain > 0 ? "+" : "") + r.gain}</td><td>${esc(r.status)}</td></tr>`).join("") + "</tbody>";
}

// ---------- RACE EXPLORER ----------
let raceToken = 0;
async function renderRace() {
  const ri = raceInfo(S.raceId), tok = ++raceToken;
  $("raceTitle").textContent = `${S.season} ${ri.name}`;
  let R;
  try { R = await getRace(S.raceId); } catch (e) { $("orderFig").querySelector("svg").innerHTML = ""; $("story").innerHTML = "<li>No lap data for this race.</li>"; return; }
  if (tok !== raceToken) return;
  $("rangePill").textContent = S.range ? `Selected laps: ${S.range[0]} to ${S.range[1]}` : `Full race · ${R.maxLap} laps`;
  const sel = S.drivers.filter(d => R.by[d]);
  $("raceLegend").innerHTML = sel.map(d => `<span><i style="background:${col(d)}"></i>${esc(dName(d))}</span>`).join("") + `<span><i style="background:var(--ctx)"></i>Rest of field</span><span><b style="color:var(--accent)">▾</b>Lead change</span>`;
  drawOrder(R); drawPits(R); renderPoint(R); renderStory(R); renderRaceResults();
}

function orderScales(R, el) {
  const W = el.clientWidth, H = el.clientHeight;
  const m = { l: 36, r: 64, t: 18, b: 28 };
  const n = Math.max(raceRows(S.raceId).length, d3.max(Object.values(R.by), mm => d3.max([...mm.values()], p => p.pos)) || 20);
  return { W, H, m, n, x: d3.scaleLinear().domain([0, R.maxLap]).range([m.l, W - m.r]), y: d3.scaleLinear().domain([0.5, n + 0.5]).range([m.t, H - m.b]) };
}

function lineFor(R, d) {
  const rows = raceRows(S.raceId), pts = [];
  const g = gridPos(rows, d); if (g != null) pts.push([0, g]);
  for (const [l, p] of [...R.by[d].entries()].sort((a, b) => a[0] - b[0])) pts.push([l, p.pos]);
  return pts;
}

function drawOrder(R) {
  const svg = d3.select("#orderFig svg"), el = svg.node();
  const { W, H, m, n, x, y } = orderScales(R, el); if (!W) return;
  svg.selectAll("*").remove();
  const sel = S.drivers.filter(d => R.by[d]);
  const all = Object.keys(R.by).map(Number);
  const line = d3.line().x(p => x(p[0])).y(p => y(p[1]));
  svg.append("g").attr("class", "gridl").attr("transform", `translate(0,${H - m.b})`).call(d3.axisBottom(x).ticks(10).tickSize(-(H - m.t - m.b)).tickFormat(""));
  svg.append("g").attr("class", "axis").attr("transform", `translate(0,${H - m.b})`).call(d3.axisBottom(x).ticks(W < 500 ? 5 : 10));
  svg.append("g").attr("class", "axis").attr("transform", `translate(${m.l},0)`).call(d3.axisLeft(y).tickValues(d3.range(1, n + 1).filter(v => v === 1 || v % (H < 380 ? 5 : 2) === 1 || v === n)).tickFormat(v => "P" + v));
  svg.append("text").attr("x", W - m.r).attr("y", H - 2).attr("text-anchor", "end").text("Lap");
  // selected-range shading
  if (S.range) svg.append("rect").attr("x", x(S.range[0] - 0.5)).attr("width", x(S.range[1] + 0.5) - x(S.range[0] - 0.5)).attr("y", m.t).attr("height", H - m.t - m.b).style("fill", "var(--ink)").attr("fill-opacity", 0.05);
  // field
  svg.append("g").selectAll("path").data(all.filter(d => !sel.includes(d))).join("path").attr("fill", "none").style("stroke", "var(--ctx)").attr("stroke-width", 1.2).attr("d", d => line(lineFor(R, d)));
  // lead changes
  svg.append("g").selectAll("path").data(R.leaders.filter(l => l.lap > 0)).join("path")
    .attr("d", l => `M${x(l.lap)},${m.t - 12}l-4,-5h8z`).style("fill", "var(--accent)");
  // brush (under the selected lines so pit markers stay clickable)
  let quiet = false;
  const brush = d3.brushX().extent([[m.l, m.t], [W - m.r, H - m.b]]).on("end", ev => {
    if (quiet || !ev.sourceEvent) return;
    if (ev.selection) {
      let [a, b] = ev.selection.map(v => Math.round(x.invert(v)));
      a = Math.max(1, a); b = Math.min(R.maxLap, b);
      if (b - a >= 1) { S.range = [a, b]; S.pinned = null; }
      renderRace();
    } else { // plain click: add the nearest driver
      const [mx, my] = d3.pointer(ev.sourceEvent, el), hit = nearest(R, x, y, mx, my);
      if (hit && !S.drivers.includes(hit.d)) { if (addDriver(hit.d)) render(); }
      else if (hit) { S.pinned = hit; renderRace(); }
      else renderRace();
    }
  });
  const bg = svg.append("g").attr("class", "brush").call(brush);
  if (S.range) { quiet = true; bg.call(brush.move, [x(S.range[0] - 0.5), x(S.range[1] + 0.5)]); quiet = false; }
  // selected drivers
  const sg = svg.append("g").style("pointer-events", "none");
  sg.selectAll("path").data(sel).join("path").attr("fill", "none").style("stroke", d => col(d)).attr("stroke-width", 2.5).attr("stroke-linejoin", "round").attr("d", d => line(lineFor(R, d)));
  // direct labels at line ends, nudged apart
  const labs = sel.map(d => { const p = lineFor(R, d).at(-1); return { d, x: x(p[0]), y: y(p[1]) }; }).sort((a, b) => a.y - b.y);
  for (let i = 1; i < labs.length; i++) if (labs[i].y - labs[i - 1].y < 14) labs[i].y = labs[i - 1].y + 14;
  sg.selectAll("text").data(labs).join("text").attr("x", l => l.x + 6).attr("y", l => l.y + 4).style("fill", "var(--ink)").style("font-weight", 600).text(l => dCode(l.d));
  // pit markers (clickable)
  const pits = sel.flatMap(d => (R.pits[d] || []).filter(p => R.by[d].get(p.lap)));
  const pg = svg.append("g");
  pg.selectAll("circle.pm").data(pits).join("circle").attr("class", "pm").attr("cx", p => x(p.lap)).attr("cy", p => y(R.by[p.d].get(p.lap).pos)).attr("r", 5)
    .style("fill", "var(--bg)").style("stroke", p => col(p.d)).attr("stroke-width", 2.5).style("pointer-events", "none");
  pg.selectAll("circle.hit").data(pits).join("circle").attr("class", "hit").attr("cx", p => x(p.lap)).attr("cy", p => y(R.by[p.d].get(p.lap).pos)).attr("r", 11).attr("fill", "transparent").style("cursor", "pointer")
    .on("pointermove", (ev, p) => showTip(pointHTML(R, { d: p.d, lap: p.lap }) + "<br><i>Click to select laps around this stop</i>", ev))
    .on("pointerleave", hideTip)
    .on("click", (ev, p) => { hideTip(); selectAroundPit(R, p); });
  // hover dot + tooltip
  const hov = svg.append("circle").attr("r", 5).style("fill", "var(--ink)").style("pointer-events", "none").attr("opacity", 0);
  svg.on("pointermove", ev => {
    if (ev.target.classList.contains("hit")) return;
    const [mx, my] = d3.pointer(ev, el), h = nearest(R, x, y, mx, my);
    if (!h) { hov.attr("opacity", 0); hideTip(); return; }
    hov.attr("cx", x(h.lap)).attr("cy", y(R.by[h.d].get(h.lap).pos)).style("fill", S.drivers.includes(h.d) ? col(h.d) : "var(--muted)").attr("opacity", 1);
    showTip(pointHTML(R, h) + (S.drivers.includes(h.d) ? "" : "<br><i>Click to add this driver</i>"), ev);
    renderPoint(R, h);
  }).on("pointerleave", () => { hov.attr("opacity", 0); hideTip(); renderPoint(R); });
}

function nearest(R, x, y, mx, my) {
  const lap = Math.round(x.invert(mx)); if (lap < 1 || lap > R.maxLap) return null;
  const pos = y.invert(my); let best = null, bd = 1e9;
  for (const [k, mm] of Object.entries(R.by)) {
    const p = mm.get(lap); if (!p) continue;
    const dd = Math.abs(p.pos - pos) - (S.drivers.includes(+k) ? 0.3 : 0);
    if (dd < bd) { bd = dd; best = { d: +k, lap }; }
  }
  return bd < 1 ? best : null;
}

function pointHTML(R, h) {
  const p = R.by[h.d].get(h.lap), pit = (R.pits[h.d] || []).find(q => q.lap === h.lap), st = stintOf(R, h.d, h.lap);
  const row = raceRows(S.raceId).find(r => r.d === h.d);
  return `<b>${esc(dFull(h.d))}</b> · ${esc(cName(row ? row.c : -1))}<br>Lap ${h.lap} · P${p.pos} at lap end<br>Lap time ${sec(p.ms)}` +
    (st ? `<br>Stint ${st.n} (laps ${st.start}–${st.end})` : "") + (pit ? `<br>Pit stop ${pit.stop}: ${sec(pit.ms)} in pit lane` : "");
}

function renderPoint(R, hover) {
  const h = hover || S.pinned, box = $("pointCard");
  if (!h || !R.by[h.d] || !R.by[h.d].get(h.lap)) { box.innerHTML = `<p class="note">Hover the chart for details. Click a pit marker to pin it here.</p>`; return; }
  const p = R.by[h.d].get(h.lap), pit = (R.pits[h.d] || []).find(q => q.lap === h.lap), st = stintOf(R, h.d, h.lap);
  const items = [["Driver", dFull(h.d)], ["Lap", h.lap], ["Lap time", sec(p.ms)], ["Position at lap end", "P" + p.pos]];
  if (st) items.push(["Stint", `${st.n} (laps ${st.start}–${st.end})`]);
  if (pit) items.push(["Pit stop", `#${pit.stop}, ${sec(pit.ms)} in pit lane`]);
  box.innerHTML = `${hover ? "" : '<p class="note">Pinned</p>'}<dl>${items.map(([a, b]) => `<dt>${esc(a)}</dt><dd>${esc(b)}</dd>`).join("")}</dl>`;
}

function selectAroundPit(R, p) {
  S.range = [Math.max(1, p.lap - 3), Math.min(R.maxLap, p.lap + 5)];
  S.pinned = { d: p.d, lap: p.lap };
  renderRace();
}

function drawPits(R) {
  const svg = d3.select("#pitFig svg"), el = svg.node(), oe = $("orderFig").querySelector("svg");
  const { x, m } = orderScales(R, oe);
  const sel = S.drivers.filter(d => R.by[d]);
  const rowH = 24, H = Math.max(40, sel.length * rowH + 24);
  el.parentNode.style.minHeight = H + "px";
  const W = el.clientWidth; if (!W) return;
  svg.selectAll("*").remove();
  if (!sel.length) { svg.append("text").attr("x", m.l).attr("y", 20).text("Select drivers to see their stops."); return; }
  if (S.range) svg.append("rect").attr("x", x(S.range[0] - 0.5)).attr("width", x(S.range[1] + 0.5) - x(S.range[0] - 0.5)).attr("y", 0).attr("height", H - 20).style("fill", "var(--ink)").attr("fill-opacity", 0.05);
  svg.append("g").attr("class", "axis").attr("transform", `translate(0,${H - 20})`).call(d3.axisBottom(x).ticks(W < 500 ? 5 : 10));
  sel.forEach((d, i) => {
    const yy = 12 + i * rowH;
    svg.append("line").attr("x1", m.l).attr("x2", x(R.maxLap)).attr("y1", yy).attr("y2", yy).style("stroke", "var(--grid)");
    svg.append("text").attr("x", m.l - 6).attr("y", yy + 4).attr("text-anchor", "end").style("fill", "var(--ink)").style("font-weight", 600).text(dCode(d));
    const ps = R.pits[d] || [];
    svg.selectAll(null).data(ps).join("circle").attr("cx", p => x(p.lap)).attr("cy", yy).attr("r", 6).style("fill", col(d)).style("stroke", "var(--bg)").attr("stroke-width", 2).style("cursor", "pointer")
      .on("pointermove", (ev, p) => showTip(`<b>${esc(dName(d))}</b> stop ${p.stop}<br>Lap ${p.lap} · ${sec(p.ms)} in pit lane<br><i>Click to select laps around it</i>`, ev))
      .on("pointerleave", hideTip).on("click", (ev, p) => { hideTip(); selectAroundPit(R, p); });
    svg.selectAll(null).data(ps).join("text").attr("x", p => x(p.lap) + 9).attr("y", yy + 4).style("fill", "var(--ink)").text(p => `L${p.lap}`);
    if (!ps.length) svg.append("text").attr("x", m.l + 6).attr("y", yy + 4).text("no recorded stops");
  });
}

function renderStory(R) {
  const rows = raceRows(S.raceId), items = [];
  for (const l of R.leaders) items.push({ lap: l.lap, html: l.lap === 0 ? `<b>${esc(dName(l.d))}</b> starts from pole` : `<b>${esc(dName(l.d))}</b> takes the lead${l.from != null ? " from " + esc(dName(l.from)) : ""}` });
  for (const d of S.drivers.filter(d => R.by[d])) for (const p of R.pits[d] || []) {
    const before = p.lap > 1 ? R.by[d].get(p.lap - 1)?.pos : gridPos(rows, d), after = R.by[d].get(p.lap + 2)?.pos;
    const ch = before && after ? after - before : null;
    items.push({ lap: p.lap, pit: p, html: `<span class="sw" style="background:${col(d)}"></span><b>${esc(dName(d))}</b> pits (stop ${p.stop}): P${before ?? "?"} before → ${after ? "P" + after : "retired"} two laps later${ch ? ` (${ch > 0 ? "lost " + ch : "gained " + -ch})` : ""}` });
  }
  items.sort((a, b) => a.lap - b.lap || (a.pit ? 1 : -1));
  $("story").innerHTML = items.map((it, i) => `<li${it.pit ? ` class="click" data-i="${i}" style="cursor:pointer"` : ""}><span class="lap">Lap ${it.lap}</span> · ${it.html}</li>`).join("");
  $("story").onclick = ev => { const li = ev.target.closest("li[data-i]"); if (li) selectAroundPit(R, items[+li.dataset.i].pit); };
}

function renderRaceResults() {
  const rows = raceRows(S.raceId);
  $("raceResults").innerHTML = `<thead><tr><th class="n">Pos</th><th>Driver</th><th>Team</th><th class="n">Grid</th><th class="n">Gain</th><th>Status</th><th class="n">Points</th></tr></thead><tbody>` +
    rows.map(r => { const g = r.grid ?? rows.length, gain = r.pos != null ? g - r.pos : null;
      return `<tr class="click${S.drivers.includes(r.d) ? " sel" : ""}" data-d="${r.d}"><td class="n">${r.pos ?? "–"}</td><td>${S.drivers.includes(r.d) ? `<span class="sw" style="background:${col(r.d)}"></span>` : ""}${esc(dFull(r.d))}</td><td>${esc(cName(r.c))}</td><td class="n">${r.grid ?? "Pit"}</td><td class="n">${gain == null ? "–" : (gain > 0 ? "+" : "") + gain}</td><td>${esc(r.status)}</td><td class="n">${r.pts}</td></tr>`; }).join("") + "</tbody>";
}

// ---------- DRIVER COMPARISON ----------
async function renderCompare() {
  const ri = raceInfo(S.raceId), tok = ++raceToken;
  let R; try { R = await getRace(S.raceId); } catch (e) { return; }
  if (tok !== raceToken) return;
  const sel = S.drivers.filter(d => R.by[d]);
  $("cmpTitle").textContent = sel.length ? sel.map(dName).join(" vs ") : "Pick drivers to compare";
  document.querySelectorAll("[data-mode]").forEach(b => b.classList.toggle("on", b.dataset.mode === S.mode));
  $("paceFilter").checked = S.filter; $("filterNotice").hidden = !S.filter;
  $("cmpLegend").innerHTML = sel.map(d => `<span><i style="background:${col(d)}"></i>${esc(dName(d))}</span>`).join("");
  for (const d of sel) if (!S.stintSel[d]) S.stintSel[d] = Math.min(2, R.stints[d].length) || 1;
  if (S.mode === "stint") {
    $("paceHead").textContent = "Stint comparison";
    $("paceNote").textContent = `${S.season} ${ri.name} · whole stints, aligned by lap since the stint began. The lap range from the race view doesn't apply here; switch back to restore it.`;
    $("stintPick").innerHTML = sel.map(d => `<label><span class="sw" style="background:${col(d)}"></span>${esc(dName(d))} stint <select data-stint="${d}">${R.stints[d].map(s => `<option value="${s.n}"${s.n === S.stintSel[d] ? " selected" : ""}>${s.n} (laps ${s.start}–${s.end})</option>`).join("")}</select></label>`).join("");
  } else {
    $("paceHead").textContent = "Lap time comparison";
    $("paceNote").textContent = `${S.season} ${ri.name} · ${S.range ? `selected laps ${S.range[0]} to ${S.range[1]}` : "full race"}. Lower is faster. Drag across the chart to narrow the laps.`;
    $("stintPick").innerHTML = "";
  }
  drawPace(R, sel); renderStintTable(R, sel);
}

function seriesFor(R, d) { // [{x, lap, s, slow}]
  const mm = R.by[d], out = [];
  if (S.mode === "stint") {
    const st = R.stints[d].find(s => s.n === S.stintSel[d]); if (!st) return out;
    for (let l = st.start; l <= st.end; l++) { const p = mm.get(l); if (p) out.push({ x: l - st.start + 1, lap: l, ms: p.ms, keep: !S.filter || mm.retained(l) }); }
  } else {
    const [a, b] = S.range || [1, R.maxLap];
    for (let l = a; l <= b; l++) { const p = mm.get(l); if (p) out.push({ x: l, lap: l, ms: p.ms, keep: !S.filter || mm.retained(l) }); }
  }
  for (const o of out) o.slow = mm.retained(o.lap) && R.med[d] && o.ms > R.med[d] * 1.05;
  return out;
}

function drawPace(R, sel) {
  const svg = d3.select("#paceFig svg"), el = svg.node(), W = el.clientWidth, H = el.clientHeight; if (!W) return;
  svg.selectAll("*").remove();
  if (!sel.length) { svg.append("text").attr("x", 20).attr("y", 30).text("Add drivers from the bar above."); return; }
  const m = { l: 52, r: 56, t: 26, b: 32 };
  const ser = sel.map(d => ({ d, pts: seriesFor(R, d) }));
  const kept = ser.flatMap(s => s.pts.filter(p => p.keep));
  const xs = ser.flatMap(s => s.pts.map(p => p.x));
  if (!kept.length) { svg.append("text").attr("x", 20).attr("y", 30).text("No laps left after filtering."); return; }
  const x = d3.scaleLinear().domain(d3.extent(xs.length ? xs : [1, 2])).range([m.l, W - m.r]);
  if (x.domain()[0] === x.domain()[1]) x.domain([x.domain()[0] - 1, x.domain()[1] + 1]);
  const [lo, hi] = d3.extent(kept, p => p.ms / 1000), pad = Math.max(0.3, (hi - lo) * 0.08);
  const y = d3.scaleLinear().domain([lo - pad, hi + pad]).nice().range([H - m.b, m.t]);
  svg.append("g").attr("class", "gridl").attr("transform", `translate(${m.l},0)`).call(d3.axisLeft(y).ticks(6).tickSize(-(W - m.l - m.r)).tickFormat(""));
  svg.append("g").attr("class", "axis").attr("transform", `translate(${m.l},0)`).call(d3.axisLeft(y).ticks(6).tickFormat(v => v.toFixed(1)));
  svg.append("g").attr("class", "axis").attr("transform", `translate(0,${H - m.b})`).call(d3.axisBottom(x).ticks(Math.min(12, x.domain()[1] - x.domain()[0])).tickFormat(d3.format("d")));
  svg.append("text").attr("x", W - m.r).attr("y", H - 4).attr("text-anchor", "end").text(S.mode === "stint" ? "Lap within stint" : "Race lap");
  svg.append("text").attr("x", 4).attr("y", 10).text("Lap time (s)");
  // pit markers (race mode)
  if (S.mode === "race") {
    const [a, b] = x.domain();
    const pits = sel.flatMap(d => (R.pits[d] || []).filter(p => p.lap >= a && p.lap <= b));
    const pg = svg.append("g");
    pits.forEach((p, i) => {
      pg.append("line").attr("x1", x(p.lap)).attr("x2", x(p.lap)).attr("y1", m.t).attr("y2", H - m.b).style("stroke", col(p.d)).attr("stroke-width", 1.5).attr("stroke-dasharray", "4 3");
      pg.append("text").attr("x", x(p.lap) + 4).attr("y", m.t + 12 + (i % 3) * 13).style("fill", "var(--ink)").text(`${dCode(p.d)} pit L${p.lap}`);
    });
  }
  // brush to narrow the lap range (race mode)
  if (S.mode === "race") {
    const brush = d3.brushX().extent([[m.l, m.t], [W - m.r, H - m.b]]).on("end", ev => {
      if (!ev.sourceEvent || !ev.selection) return;
      let [a, b] = ev.selection.map(v => Math.round(x.invert(v))); a = Math.max(1, a); b = Math.min(R.maxLap, b);
      if (b - a >= 1) S.range = [a, b];
      renderCompare();
    });
    svg.append("g").attr("class", "brush").call(brush);
  }
  const line = d3.line().defined(p => p.keep).x(p => x(p.x)).y(p => y(p.ms / 1000));
  const g = svg.append("g").style("pointer-events", "none");
  for (const s of ser) {
    g.append("path").datum(s.pts).attr("fill", "none").style("stroke", col(s.d)).attr("stroke-width", 2).attr("stroke-linejoin", "round").attr("d", line);
    g.selectAll(null).data(s.pts.filter(p => p.keep)).join("circle").attr("cx", p => x(p.x)).attr("cy", p => y(p.ms / 1000)).attr("r", 2.5).style("fill", col(s.d));
    g.selectAll(null).data(s.pts.filter(p => p.keep && p.slow)).join("circle").attr("cx", p => x(p.x)).attr("cy", p => y(p.ms / 1000)).attr("r", 7).attr("fill", "none").style("stroke", col(s.d)).attr("stroke-width", 2);
  }
  const labs = ser.map(s => { const k = s.pts.filter(p => p.keep).at(-1); return k ? { d: s.d, x: x(k.x), y: y(k.ms / 1000) } : null; }).filter(Boolean).sort((a, b) => a.y - b.y);
  for (let i = 1; i < labs.length; i++) if (labs[i].y - labs[i - 1].y < 14) labs[i].y = labs[i - 1].y + 14;
  g.selectAll("text.lab").data(labs).join("text").attr("class", "lab").attr("x", l => l.x + 8).attr("y", l => l.y + 4).style("fill", "var(--ink)").style("font-weight", 600).text(l => dCode(l.d));
  // crosshair + tooltip
  const cross = svg.append("line").attr("y1", m.t).attr("y2", H - m.b).style("stroke", "var(--muted)").attr("opacity", 0).style("pointer-events", "none");
  svg.on("pointermove", ev => {
    const [mx] = d3.pointer(ev, el), xv = Math.round(x.invert(mx));
    if (xv < x.domain()[0] || xv > x.domain()[1]) { cross.attr("opacity", 0); hideTip(); return; }
    cross.attr("x1", x(xv)).attr("x2", x(xv)).attr("opacity", 1);
    const lines = ser.map(s => { const p = s.pts.find(q => q.x === xv); if (!p) return null;
      const pit = (R.pits[s.d] || []).find(q => q.lap === p.lap);
      return `<span class="sw" style="background:${col(s.d)}"></span>${esc(dCode(s.d))} L${p.lap}: <b>${sec(p.ms)}</b>${p.keep ? "" : " (hidden)"}${p.slow ? " · slow lap, " + ((p.ms / R.med[s.d] - 1) * 100).toFixed(1) + "% over median" : ""}${pit ? " · pit stop" : ""}`; }).filter(Boolean);
    if (!lines.length) { hideTip(); return; }
    showTip(`<b>${S.mode === "stint" ? "Lap " + xv + " of stint" : "Lap " + xv}</b><br>` + lines.join("<br>"), ev);
  }).on("pointerleave", () => { cross.attr("opacity", 0); hideTip(); });
}

function renderStintTable(R, sel) {
  const rows = [];
  for (const d of sel) {
    const mm = R.by[d];
    const sts = S.mode === "stint" ? R.stints[d].filter(s => s.n === S.stintSel[d]) : R.stints[d].filter(s => !S.range || (s.end >= S.range[0] && s.start <= S.range[1]));
    for (const st of sts) {
      const [a, b] = S.mode === "stint" || !S.range ? [st.start, st.end] : [Math.max(st.start, S.range[0]), Math.min(st.end, S.range[1])];
      const used = [];
      for (let l = a; l <= b; l++) { const p = mm.get(l); if (p && (!S.filter || mm.retained(l))) used.push([l - st.start + 1, p.ms / 1000]); }
      const sl = slope(used);
      rows.push({ d, st, used: used.length, med: used.length ? median(used.map(u => u[1])) : null, sl });
    }
  }
  $("sumNote").textContent = `Stints end on recorded pit laps. Median and drop-off use only the ${S.filter ? "retained " : ""}laps ${S.mode === "race" && S.range ? "inside the selected range" : "of each stint"}. Drop-off needs at least 4 laps.`;
  $("stintTable").innerHTML = `<thead><tr><th>Driver</th><th class="n">Stint</th><th class="n">Laps</th><th class="n">Total laps</th><th class="n">Laps used</th><th class="n">Median</th><th class="n">Drop-off</th></tr></thead><tbody>` +
    rows.map(r => `<tr><td><span class="sw" style="background:${col(r.d)}"></span>${esc(dName(r.d))}</td><td class="n">${r.st.n}</td><td class="n">${r.st.start}–${r.st.end}</td><td class="n">${r.st.end - r.st.start + 1}</td><td class="n">${r.used}</td><td class="n">${r.med == null ? "–" : r.med.toFixed(3) + " s"}</td><td class="n">${r.sl == null ? "–" : (r.sl >= 0 ? "+" : "") + r.sl.toFixed(3) + " s/lap"}</td></tr>`).join("") + "</tbody>";
}

// ---------- navigation ----------
function setSeason(y) {
  const prevName = raceInfo(S.raceId)?.name;
  S.season = +y;
  const rs = season().races;
  S.raceId = (rs.find(r => r.name === prevName) || rs[rs.length - 1]).id;
  onRaceChange();
  render();
}
function setRace(id) { S.raceId = +id; onRaceChange(); render(); }
function onRaceChange() {
  S.range = null; S.pinned = null; S.stintSel = {};
  const rows = raceRows(S.raceId);
  if (!S.drivers.some(d => rows.some(r => r.d === d))) rows.slice(0, 2).forEach(r => addDriver(r.d));
}
function render() {
  renderBar();
  for (const v of ["season", "race", "compare"]) $("view-" + v).hidden = v !== S.view;
  if (S.view === "season") renderSeason();
  else if (S.view === "race") renderRace();
  else renderCompare();
}
function route() {
  const h = location.hash.slice(1);
  S.view = ["season", "race", "compare"].includes(h) ? h : "season";
  render();
}

// ---------- events (delegated, bound once) ----------
$("seasonSel").onchange = e => setSeason(e.target.value);
$("raceSel").onchange = e => setRace(e.target.value);
$("addDriver").onchange = e => { if (e.target.value) { addDriver(+e.target.value); render(); } };
$("chips").onclick = e => { const b = e.target.closest("[data-rm]"); if (b) { removeDriver(+b.dataset.rm); render(); } };
document.querySelectorAll("[data-metric]").forEach(b => b.onclick = () => { S.metric = b.dataset.metric; render(); });
$("teamSel").onchange = e => { S.team = e.target.value; render(); };
$("consBars").onclick = e => { const b = e.target.closest("[data-team]"); if (b) { S.team = S.team === b.dataset.team ? "all" : b.dataset.team; render(); } };
$("driverTable").onclick = e => { const tr = e.target.closest("tr[data-d]"); if (tr) toggleDriver(+tr.dataset.d); };
$("resScope").onchange = e => { S.resScope = e.target.value; render(); };
$("resTable").onclick = e => {
  const th = e.target.closest("th[data-sort]");
  if (th) { const k = th.dataset.sort; S.resSort = { key: k, dir: S.resSort.key === k ? -S.resSort.dir : (k === "gain" ? -1 : 1) }; render(); return; }
  const tr = e.target.closest("tr[data-rid]");
  if (tr) { if (+tr.dataset.rid !== S.raceId) { S.raceId = +tr.dataset.rid; onRaceChange(); } addDriver(+tr.dataset.d); location.hash = "race"; render(); }
};
$("raceResults").onclick = e => { const tr = e.target.closest("tr[data-d]"); if (tr) toggleDriver(+tr.dataset.d); };
$("resetRange").onclick = () => { S.range = null; S.pinned = null; render(); };
document.querySelectorAll("[data-mode]").forEach(b => b.onclick = () => { S.mode = b.dataset.mode; render(); });
$("paceFilter").onchange = e => { S.filter = e.target.checked; render(); };
$("resetCmp").onclick = () => { S.range = null; S.mode = "race"; S.stintSel = {}; render(); };
$("stintPick").onchange = e => { const s = e.target.closest("[data-stint]"); if (s) { S.stintSel[+s.dataset.stint] = +s.value; render(); } };
addEventListener("hashchange", route);
let rz, lastW = 0; const ro = new ResizeObserver(() => {
  const w = document.querySelector("main").clientWidth; if (w === lastW) return; lastW = w;
  clearTimeout(rz); rz = setTimeout(() => S.meta && render(), 120);
});
ro.observe(document.querySelector("main"));

// ---------- boot ----------
fetch("data/meta.json").then(r => r.json()).then(meta => {
  S.meta = meta;
  const years = Object.keys(meta.seasons).map(Number);
  S.season = years.includes(2024) ? 2024 : d3.max(years);
  const rs = season().races;
  S.raceId = (rs.find(r => r.name === "Italian Grand Prix") || rs[rs.length - 1]).id;
  const byLast = n => +Object.keys(meta.drivers).find(k => meta.drivers[k].last === n);
  const inRace = d => raceRows(S.raceId).some(r => r.d === d);
  ["Leclerc", "Piastri"].map(byLast).filter(d => d && inRace(d)).forEach(addDriver);
  onRaceChange();
  $("loading").hidden = true;
  route();
}).catch(err => { $("loading").textContent = "Could not load data/meta.json: " + err.message; });
}
