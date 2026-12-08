{
// ---------------------------------------------------------------------------
// Pit Wall: three linked views over one shared state
// ---------------------------------------------------------------------------
const MAX_DRIVERS = 6;
const S = {
  meta: null, season: 2024, raceId: null, view: "season",
  metric: "pts", team: "all", resScope: "race", resSort: { key: "gain", dir: -1 },
  drivers: [], colors: {}, range: null, pinned: null,
  mode: "race", stintSel: {}, filter: true,
  lap: null, autoplay: false, // timing-tower lap (null = final lap)
};
let curR = null; // the loaded race the current view is showing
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
const byLast = n => { const k = Object.keys(S.meta.drivers).find(k => S.meta.drivers[k].last === n); return k ? +k : null; };
const teamId = n => { const k = Object.keys(S.meta.constructors).find(k => S.meta.constructors[k] === n); return k ? +k : null; };
const ordinal = n => n + (["th", "st", "nd", "rd"][(n % 100 - 20) % 10] || ["th", "st", "nd", "rd"][n % 100] || "th");
const signed = v => (v > 0 ? "+" : "") + v;
const gridTxt = g => g == null ? "the pit lane" : "P" + g;
const fmtDate = s => { const d = new Date(s + "T12:00:00"); return isNaN(d) ? s : d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" }); };
function toast(msg) { const t = $("toast"); t.textContent = msg; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => { t.hidden = true; }, 3200); }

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
  R.leaders = []; R.leadAt = {};
  let prev = pole ? pole.d : null;
  if (prev != null) R.leaders.push({ lap: 0, d: prev, from: null });
  for (let l = 1; l <= R.maxLap; l++) {
    let lead = null;
    for (const [d, m] of Object.entries(R.by)) { const p = m.get(l); if (p && p.pos === 1) lead = +d; }
    if (lead != null) R.leadAt[l] = lead;
    if (lead != null && lead !== prev) { R.leaders.push({ lap: l, d: lead, from: prev }); prev = lead; }
  }
  // cumulative race time per driver (stops at the first missing lap) -> gaps
  R.cum = {};
  for (const k of Object.keys(R.by)) {
    const d = +k, c = new Map(); let t = 0;
    for (let l = 1; l <= R.maxLap; l++) { const p = R.by[d].get(l); if (!p) break; t += p.ms; c.set(l, t); }
    R.cum[d] = c;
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

  renderHeadlines(s);
  renderH2H(s);
  drawBalance();
  renderResults(s);
}

// one row of season headlines, each linking to its evidence (new fan + journalist)
let headActs = [];
function renderHeadlines(s) {
  const all = [];
  for (const r of s.races) { const rs = s.results[r.id]; if (!rs) continue; for (const x of rs.rows) all.push({ ...x, race: r, gain: x.pos != null ? (x.grid ?? rs.starters) - x.pos : null }); }
  const climb = all.filter(x => x.gain != null).sort((a, b) => b.gain - a.gain || a.race.round - b.race.round)[0];
  const poles = s.races.map(r => raceRows(r.id).find(x => x.grid === 1)).filter(Boolean);
  const poleWins = poles.filter(x => x.pos === 1).length;
  const [p1, p2] = s.drivers;
  // champion's share across the era, for the rank and the sparkline
  const era = Object.entries(S.meta.seasons).map(([yy, ss]) => ({ y: +yy, v: ss.champShare.share })).filter(d => d.v != null).sort((a, b) => a.y - b.y);
  const asc = [...era].sort((a, b) => a.v - b.v), rank = asc.findIndex(d => d.y === S.season), span = `${era[0].y}–${era.at(-1).y}`;
  const rankTxt = rank === 0 ? `the lowest of ${span}` : rank === era.length - 1 ? `the highest of ${span}` : `${ordinal(era.length - rank)} highest of ${span}`;
  const sw = 84, sh = 28, sx = d3.scaleLinear().domain([era[0].y, era.at(-1).y]).range([3, sw - 3]), sy = d3.scaleLinear().domain(d3.extent(era, d => d.v)).range([sh - 4, 4]);
  const cur = era.find(d => d.y === S.season);
  const spark = `<svg class="spark" width="${sw}" height="${sh}" aria-hidden="true"><path d="${d3.line().x(d => sx(d.y)).y(d => sy(d.v))(era)}" fill="none" style="stroke:var(--ctx)" stroke-width="2" stroke-linejoin="round"/>${cur ? `<circle cx="${sx(cur.y)}" cy="${sy(cur.v)}" r="4" style="fill:var(--accent);stroke:var(--bg)" stroke-width="2"/>` : ""}</svg>`;
  const cards = [];
  if (p1) cards.push({ n: dName(p1.d), t: "Drivers' champion", s: `${p1.pts} points${p2 ? `, ${p1.pts - p2.pts} ahead of ${dName(p2.d)}` : ""}.`, go: "See the standings",
    act: () => { S.team = "all"; render(); scrollToId("standCard"); } });
  if (s.champShare.share != null) cards.push({ n: (s.champShare.share * 100).toFixed(1) + "%", t: `${cName(s.champShare.c)}'s share of all points`, s: `${rankTxt[0].toUpperCase() + rankTxt.slice(1)}. Lower is more open.`, go: "Compare seasons", extra: spark,
    act: () => scrollToId("balanceCard") });
  if (climb) cards.push({ n: signed(climb.gain), t: `places gained by ${dName(climb.d)}`, s: `${gridTxt(climb.grid)} to P${climb.pos} at the ${shortRace(climb.race.name)}, the biggest climb of the season.`, go: "Open that race",
    act: () => { if (climb.race.id !== S.raceId) { S.raceId = climb.race.id; onRaceChange(); } addDriver(climb.d); navigate("race"); } });
  if (poles.length) cards.push({ n: `${poleWins}/${poles.length}`, t: "races won from pole", s: `The driver starting P1 won ${Math.round(poleWins / poles.length * 100)}% of the time.`, go: "Sort results by grid",
    act: () => { S.team = "all"; S.resScope = "season"; S.resSort = { key: "grid", dir: 1 }; render(); scrollToId("resCard"); } });
  headActs = cards.map(c => c.act);
  $("headlines").innerHTML = cards.map((c, i) => `<button class="headline${i === 0 ? " lead" : ""}" data-h="${i}">${c.extra || ""}<span class="hn">${esc(c.n)}</span><span class="ht">${esc(c.t)}</span><span class="hs">${esc(c.s)}</span><span class="go">${esc(c.go)} ›</span></button>`).join("");
}
function scrollToId(id) { setTimeout(() => $(id)?.scrollIntoView({ behavior: "smooth", block: "start" }), 60); }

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
    <div class="r"><div class="big">${wb}</div>${esc(dName(b))}<br><span class="note">${pb} GP pts</span></div>
    <div class="h2hbar" aria-hidden="true"><span style="flex:${wa}"></span><span style="flex:${wb}"></span></div></div>` +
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
    `${S.team !== "all" ? ", " + cName(+S.team) + " only" : ""}. Gain = grid − finish. Click a row to open the race.`;
  const cols = [["round", "Race", ""], ["d", "Driver", ""], ["c", "Team", ""], ["grid", "Grid", "n"], ["pos", "Finish", "n"], ["gain", "Gain", "n"], ["status", "Status", ""]];
  $("resTable").innerHTML = `<thead><tr>${cols.map(([k, t, c]) => `<th class="sort ${c}${key === k ? (dir > 0 ? " asc" : " desc") : ""}" data-sort="${k}">${t}</th>`).join("")}</tr></thead><tbody>` +
    rows.slice(0, 300).map(r => `<tr class="click${S.drivers.includes(r.d) ? " sel" : ""}" data-rid="${r.rid}" data-d="${r.d}"><td>${esc(r.race)}</td><td>${S.drivers.includes(r.d) ? `<span class="sw" style="background:${col(r.d)}"></span>` : ""}${esc(dName(r.d))}</td><td>${esc(cName(r.c))}</td><td class="n">${esc(r.gridShow)}</td><td class="n">${r.pos ?? "–"}</td><td class="n">${r.gain == null ? "–" : (r.gain > 0 ? "+" : "") + r.gain}</td><td>${esc(r.status)}</td></tr>`).join("") + "</tbody>";
}

// ---------- RACE EXPLORER ----------
let raceToken = 0;
async function renderRace() {
  const ri = raceInfo(S.raceId), tok = ++raceToken;
  $("raceTitle").textContent = `${S.season} ${ri.name}`;
  $("raceMeta").textContent = `Round ${ri.round} · ${ri.circuit}, ${ri.country} · ${fmtDate(ri.date)}`;
  let R;
  try { R = await getRace(S.raceId); } catch (e) { curR = null; $("orderFig").querySelector("svg").innerHTML = ""; $("raceHero").innerHTML = ""; $("tower").innerHTML = ""; $("story").innerHTML = "<li>No lap data for this race.</li>"; renderRaceResults(); return; }
  if (tok !== raceToken) return;
  curR = R;
  $("rangePill").textContent = S.range ? `Selected laps: ${S.range[0]} to ${S.range[1]}` : `Full race · ${R.maxLap} laps`;
  const sel = S.drivers.filter(d => R.by[d]);
  $("raceLegend").innerHTML = sel.map(d => `<span><i style="background:${col(d)}"></i>${esc(dName(d))}</span>`).join("") + `<span><i style="background:var(--ctx)"></i>Rest of field</span><span><b style="color:var(--accent)">▾</b>Lead change</span>`;
  renderRaceHero(R);
  drawOrder(R); drawPits(R); renderPoint(R); renderStory(R); renderTower(R); drawStrategy(R); renderRaceResults();
  if (S.autoplay) { S.autoplay = false; startPlay(); }
}

// podium, one-sentence summary and race-at-a-glance tiles (new fan)
function renderRaceHero(R) {
  const rows = raceRows(S.raceId), win = rows.find(r => r.pos === 1);
  const pod = [2, 1, 3].map(p => rows.find(r => r.pos === p));
  const changes = R.leaders.filter(l => l.lap > 0).length;
  const stops = d3.sum(Object.values(R.pits), p => p.length);
  const climbers = rows.filter(r => r.pos != null).map(r => ({ ...r, gain: (r.grid ?? rows.length) - r.pos })).sort((a, b) => b.gain - a.gain || a.pos - b.pos);
  const top = climbers[0];
  const led = win ? Object.values(R.leadAt).filter(d => d === win.d).length : 0;
  const winStops = win ? (R.pits[win.d] || []).length : 0;
  const lede = win ? `<b>${esc(dFull(win.d))}</b> (${esc(cName(win.c))}) won from ${gridTxt(win.grid)}, leading ${led} of ${R.maxLap} laps with ${winStops} recorded pit stop${winStops === 1 ? "" : "s"}. ` +
    `The lead changed hands ${changes} time${changes === 1 ? "" : "s"}, the field made ${stops} pit stops${top && top.gain > 0 && top.d !== win.d ? `, and ${esc(dName(top.d))} made the biggest climb, ${gridTxt(top.grid)} to P${top.pos}` : ""}.` : "No classified winner in the data.";
  const step = r => r ? `<button class="step p${r.pos}" data-d="${r.d}" title="Add or remove ${esc(dName(r.d))}">
      <span class="who">${S.drivers.includes(r.d) ? `<i style="background:${col(r.d)}"></i>` : ""}${esc(dName(r.d))}</span>
      <span class="team">${esc(cName(r.c))}</span>
      <span class="block"><b>${r.pos}</b><span>from ${r.grid ? "P" + r.grid : "pit lane"}</span></span></button>` : "<span></span>";
  $("raceHero").innerHTML = `<div class="podiumcard"><h3>Podium</h3><div class="podium">${pod.map(step).join("")}</div></div>
    <div class="lede"><p class="eyebrow">The race in one line</p><p>${lede}</p></div>`;
}

// ---------- timing tower + replay ----------
let playTimer = null, orderCursor = null;
const towerLap = R => S.lap == null ? R.maxLap : Math.max(0, Math.min(S.lap, R.maxLap));
function renderTower(R) {
  const lap = towerLap(R), rows = raceRows(S.raceId);
  const sl = $("lapSlider"); sl.max = R.maxLap; sl.value = lap;
  $("lapLabel").textContent = lap === 0 ? "Starting grid" : lap === R.maxLap ? `Lap ${lap} of ${R.maxLap} · finish` : `Lap ${lap} of ${R.maxLap}`;
  let order;
  if (lap === 0) order = rows.map(r => ({ d: r.d, g: r.grid ?? 99, o: r.order })).sort((a, b) => a.g - b.g || a.o - b.o).map((r, i) => ({ d: r.d, pos: i + 1 }));
  else order = Object.keys(R.by).map(Number).filter(d => R.by[d].get(lap)).map(d => ({ d, pos: R.by[d].get(lap).pos })).sort((a, b) => a.pos - b.pos);
  const lead = order[0];
  // drivers with no record for this lap: lapped cars that already took the flag, or retirements
  if (lap > 0) {
    const seen = new Set(order.map(o => o.d));
    for (const r of [...rows].sort((a, b) => a.order - b.order)) {
      if (seen.has(r.d)) continue;
      const finished = r.pos != null && /^(Finished|\+)/.test(r.status) && (r.laps ?? 0) < lap;
      if (finished) order.push({ d: r.d, pos: order.filter(o => !o.out).length + 1, note: r.status });
      else order.push({ d: r.d, pos: "", note: "Out", out: true });
    }
  }
  const html = order.map(o => {
    if (o.note) {
      const on = S.drivers.includes(o.d);
      return `<li class="${on ? "sel" : ""}" data-d="${o.d}" title="${esc(dFull(o.d))}" style="${o.out ? "opacity:.55" : ""}"><span class="tp">${o.pos}</span><i style="background:${on ? col(o.d) : "transparent"}"></i><span class="tc">${esc(dCode(o.d))}</span><span class="tt">${esc(o.note)}</span><span></span><span class="tg"></span></li>`;
    }
    const before = lap === 0 ? null : lap === 1 ? gridPos(rows, o.d) : R.by[o.d].get(lap - 1)?.pos;
    const ch = before != null ? before - o.pos : 0;
    let gap = "";
    if (lap > 0 && lead) {
      const c = R.cum[o.d].get(lap), cl = R.cum[lead.d].get(lap);
      gap = o.d === lead.d ? "Leader" : c != null && cl != null ? "+" + ((c - cl) / 1000).toFixed(1) : "";
    }
    const pit = lap > 0 && R.by[o.d].pitSet.has(lap);
    const on = S.drivers.includes(o.d), row = rows.find(r => r.d === o.d);
    return `<li class="${on ? "sel" : ""}" data-d="${o.d}" title="${esc(dFull(o.d))}"><span class="tp">${o.pos}</span><i style="background:${on ? col(o.d) : "transparent"}"></i><span class="tc">${esc(dCode(o.d))}</span><span class="tt">${pit ? '<span class="tpit">PIT</span> ' : ""}${lap > 0 ? gap : esc(cName(row ? row.c : -1))}</span><span></span><span class="tg ${ch > 0 ? "up" : ch < 0 ? "dn" : ""}">${ch > 0 ? "▲" + ch : ch < 0 ? "▼" + -ch : ""}</span></li>`;
  }).join("");
  $("tower").innerHTML = html;
  $("towerNote").textContent = lap === 0 ? "Pit-lane starters are listed last." :
    "Gaps to the leader from summed lap times; arrows compare with the lap before.";
  moveCursor(R);
}
function moveCursor(R) {
  if (!orderCursor) return;
  const { g, x } = orderCursor;
  if (S.lap == null) { g.attr("opacity", 0); return; }
  const l = towerLap(R);
  g.attr("opacity", 1).attr("transform", `translate(${x(l)},0)`);
  g.select("text").text(l === 0 ? "Grid" : "Lap " + l);
}
function setPlayLabel() { $("playBtn").textContent = playTimer ? "❚❚ Pause" : "▶ Replay"; }
function stopPlay() { clearInterval(playTimer); playTimer = null; setPlayLabel(); }
function startPlay() {
  const R = curR; if (!R || S.view !== "race") return;
  stopPlay();
  if (S.lap == null || S.lap >= R.maxLap) S.lap = 0;
  playTimer = setInterval(() => {
    if (S.view !== "race" || curR !== R) return stopPlay();
    S.lap = Math.min(R.maxLap, S.lap + 1); renderTower(R);
    if (S.lap >= R.maxLap) stopPlay();
  }, 230);
  setPlayLabel(); renderTower(R);
}

// ---------- strategy: stints for the whole field ----------
function stintMedian(R, d, st) {
  const ms = []; for (let l = st.start; l <= st.end; l++) { const p = R.by[d].get(l); if (p && R.by[d].retained(l)) ms.push(p.ms); }
  return median(ms);
}
function drawStrategy(R) {
  const svg = d3.select("#stratFig svg"), el = svg.node();
  const { x, m } = orderScales(R, $("orderFig").querySelector("svg"));
  const rows = raceRows(S.raceId).filter(r => R.by[r.d]);
  const rowH = 19, top = 4, H = rows.length * rowH + top + 24;
  el.parentNode.style.minHeight = H + "px";
  const W = el.clientWidth; if (!W) return;
  svg.selectAll("*").remove();
  if (S.range) svg.append("rect").attr("x", x(S.range[0] - 0.5)).attr("width", x(S.range[1] + 0.5) - x(S.range[0] - 0.5)).attr("y", 0).attr("height", H - 20).style("fill", "var(--ink)").attr("fill-opacity", 0.05);
  svg.append("g").attr("class", "gridl").attr("transform", `translate(0,${H - 20})`).call(d3.axisBottom(x).ticks(10).tickSize(-(H - 20 - top)).tickFormat(""));
  svg.append("g").attr("class", "axis").attr("transform", `translate(0,${H - 20})`).call(d3.axisBottom(x).ticks(W < 500 ? 5 : 10));
  rows.forEach((r, i) => {
    const d = r.d, on = S.drivers.includes(d), yy = top + i * rowH;
    const g = svg.append("g").style("cursor", "pointer").on("click", () => { hideTip(); toggleDriver(d); });
    g.append("text").attr("x", m.l - 6).attr("y", yy + rowH / 2 + 4).attr("text-anchor", "end").style("fill", on ? "var(--ink)" : "var(--muted)").style("font-weight", on ? 700 : 400).text(dCode(d));
    for (const st of R.stints[d]) {
      const x0 = x(st.start - 0.5) + 1, x1 = x(st.end + 0.5) - 1;
      g.append("rect").attr("x", x0).attr("width", Math.max(1, x1 - x0)).attr("y", yy + 3).attr("height", rowH - 6).attr("rx", 3).style("fill", on ? col(d) : "var(--ctx)");
      const pit = (R.pits[d] || []).find(p => p.lap === st.end);
      g.append("rect").attr("x", x0).attr("width", Math.max(1, x1 - x0)).attr("y", yy).attr("height", rowH).attr("fill", "transparent")
        .on("pointermove", ev => showTip(`<b>${esc(dFull(d))}</b> · ${esc(cName(r.c))}<br>Stint ${st.n}: laps ${st.start}–${st.end} (${st.end - st.start + 1} laps)<br>Median racing lap ${sec(stintMedian(R, d, st))}` +
          (pit ? `<br>Pitted on lap ${pit.lap}, ${sec(pit.ms)} in pit lane` : "") + `<br><i>Click to ${on ? "remove" : "add"} this driver</i>`, ev))
        .on("pointerleave", hideTip);
    }
    g.append("text").attr("x", x(R.maxLap) + 8).attr("y", yy + rowH / 2 + 4).style("fill", on ? "var(--ink)" : "var(--muted)").style("font-weight", on ? 700 : 400).text(r.pos != null ? "P" + r.pos : "Out");
  });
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
  // replay cursor (moved by the timing tower)
  const cg = svg.append("g").style("pointer-events", "none").attr("opacity", 0);
  cg.append("line").attr("y1", m.t).attr("y2", H - m.b).style("stroke", "var(--accent)").attr("stroke-width", 2);
  cg.append("text").attr("x", 5).attr("y", H - m.b - 6).style("fill", "var(--accent)").style("font-weight", 700);
  orderCursor = { g: cg, x };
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
  $("cmpMeta").textContent = `Driver comparison · ${S.season} ${ri.name}`;
  let R; try { R = await getRace(S.raceId); } catch (e) { curR = null; $("cmpTitle").textContent = "No lap data for this race"; return; }
  if (tok !== raceToken) return;
  curR = R;
  const sel = S.drivers.filter(d => R.by[d]);
  $("cmpTitle").textContent = sel.length ? sel.map(dName).join(" vs ") : "Pick drivers to compare";
  document.querySelectorAll("[data-mode]").forEach(b => b.classList.toggle("on", b.dataset.mode === S.mode));
  $("paceFilter").checked = S.filter; $("filterNotice").hidden = !S.filter;
  $("cmpLegend").innerHTML = sel.map(d => `<span><i style="background:${col(d)}"></i>${esc(dName(d))}</span>`).join("");
  for (const d of sel) if (!S.stintSel[d]) S.stintSel[d] = Math.min(2, R.stints[d].length) || 1;
  if (S.mode === "stint") {
    $("paceHead").textContent = "Stint comparison";
    $("paceNote").textContent = `Whole stints, aligned by lap within the stint. The lap range doesn't apply in this mode.`;
    $("stintPick").innerHTML = sel.map(d => `<label><span class="sw" style="background:${col(d)}"></span>${esc(dName(d))} stint <select data-stint="${d}">${R.stints[d].map(s => `<option value="${s.n}"${s.n === S.stintSel[d] ? " selected" : ""}>${s.n} (laps ${s.start}–${s.end})</option>`).join("")}</select></label>`).join("");
  } else {
    $("paceHead").textContent = "Lap time comparison";
    $("paceNote").textContent = `${S.range ? `Laps ${S.range[0]} to ${S.range[1]}` : "Full race"}. Lower is faster; drag to narrow the laps.`;
    $("stintPick").innerHTML = "";
  }
  drawPace(R, sel); drawGap(R, sel); renderStintTable(R, sel);
}

// ---------- gap to the leader (cumulative lap times) ----------
function drawGap(R, sel) {
  const svg = d3.select("#gapFig svg"), el = svg.node(), W = el.clientWidth, H = el.clientHeight; if (!W) return;
  svg.selectAll("*").remove();
  const [a, b] = S.range || [1, R.maxLap];
  $("gapNote").textContent = `${S.range ? `Laps ${a} to ${b}` : "Whole race"}, from summed lap times. Up means closing on the leader; the data doesn't say why. Hollow dots are pit laps.`;
  $("gapLegend").innerHTML = sel.map(d => `<span><i style="background:${col(d)}"></i>${esc(dName(d))}</span>`).join("");
  if (!sel.length) { svg.append("text").attr("x", 20).attr("y", 30).text("Add drivers from the bar above."); return; }
  const m = { l: 60, r: 56, t: 16, b: 32 };
  const ser = sel.map(d => ({ d, pts: d3.range(a, b + 1).map(l => {
    const c = R.cum[d].get(l), ld = R.leadAt[l], cl = ld != null ? R.cum[ld].get(l) : null;
    return { l, g: c != null && cl != null ? (c - cl) / 1000 : null };
  }) }));
  const vals = ser.flatMap(s => s.pts.filter(p => p.g != null).map(p => p.g));
  if (!vals.length) { svg.append("text").attr("x", 20).attr("y", 30).text("No gap data for these laps."); return; }
  const x = d3.scaleLinear().domain(a === b ? [a - 1, b + 1] : [a, b]).range([m.l, W - m.r]);
  const y = d3.scaleLinear().domain([0, Math.max(1, d3.max(vals) * 1.05)]).nice().range([m.t, H - m.b]); // leader at the top
  svg.append("g").attr("class", "gridl").attr("transform", `translate(${m.l},0)`).call(d3.axisLeft(y).ticks(5).tickSize(-(W - m.l - m.r)).tickFormat(""));
  svg.append("g").attr("class", "axis").attr("transform", `translate(${m.l},0)`).call(d3.axisLeft(y).ticks(5).tickFormat(v => v === 0 ? "Leader" : "+" + v + " s"));
  svg.append("g").attr("class", "axis").attr("transform", `translate(0,${H - m.b})`).call(d3.axisBottom(x).ticks(Math.min(12, x.domain()[1] - x.domain()[0])).tickFormat(d3.format("d")));
  svg.append("text").attr("x", W - m.r).attr("y", H - 4).attr("text-anchor", "end").text("Race lap");
  const line = d3.line().defined(p => p.g != null).x(p => x(p.l)).y(p => y(p.g));
  const g = svg.append("g").style("pointer-events", "none");
  for (const s of ser) {
    g.append("path").datum(s.pts).attr("fill", "none").style("stroke", col(s.d)).attr("stroke-width", 2).attr("stroke-linejoin", "round").attr("d", line);
    const pits = s.pts.filter(p => p.g != null && R.by[s.d].pitSet.has(p.l));
    g.selectAll(null).data(pits).join("circle").attr("cx", p => x(p.l)).attr("cy", p => y(p.g)).attr("r", 4.5).style("fill", "var(--bg)").style("stroke", col(s.d)).attr("stroke-width", 2);
  }
  const labs = ser.map(s => { const k = s.pts.filter(p => p.g != null).at(-1); return k ? { d: s.d, x: x(k.l), y: y(k.g) } : null; }).filter(Boolean).sort((p, q) => p.y - q.y);
  for (let i = 1; i < labs.length; i++) if (labs[i].y - labs[i - 1].y < 14) labs[i].y = labs[i - 1].y + 14;
  g.selectAll("text.lab").data(labs).join("text").attr("class", "lab").attr("x", l => l.x + 8).attr("y", l => l.y + 4).style("fill", "var(--ink)").style("font-weight", 600).text(l => dCode(l.d));
  const cross = svg.append("line").attr("y1", m.t).attr("y2", H - m.b).style("stroke", "var(--muted)").attr("opacity", 0).style("pointer-events", "none");
  svg.on("pointermove", ev => {
    const [mx] = d3.pointer(ev, el), l = Math.round(x.invert(mx));
    if (l < a || l > b) { cross.attr("opacity", 0); hideTip(); return; }
    cross.attr("x1", x(l)).attr("x2", x(l)).attr("opacity", 1);
    const lines = ser.map(s => { const p = s.pts.find(q => q.l === l); if (!p || p.g == null) return null;
      return `<span class="sw" style="background:${col(s.d)}"></span>${esc(dCode(s.d))}: <b>${p.g === 0 ? "leading" : "+" + p.g.toFixed(3) + " s"}</b>${R.by[s.d].pitSet.has(l) ? " · pit lap" : ""}`; }).filter(Boolean);
    if (!lines.length) { hideTip(); return; }
    showTip(`<b>Lap ${l}</b> · leader ${esc(dName(R.leadAt[l]))}<br>` + lines.join("<br>"), ev);
  }).on("pointerleave", () => { cross.attr("opacity", 0); hideTip(); });
}

// ---------- CSV export of the laps on screen (analyst) ----------
function downloadCSV() {
  const R = curR; if (!R) return;
  const sel = S.drivers.filter(d => R.by[d]); if (!sel.length) { toast("Add a driver first."); return; }
  const ri = raceInfo(S.raceId), out = [["season", "race", "driver", "code", "lap", "lap_in_stint", "stint", "position", "lap_time_s", "pit_lap", "kept_by_pace_filter", "slow_lap"]];
  for (const d of sel) for (const p of seriesFor(R, d)) {
    const st = stintOf(R, d, p.lap);
    out.push([S.season, ri.name, dFull(d), dCode(d), p.lap, st ? p.lap - st.start + 1 : "", st ? st.n : "", R.by[d].get(p.lap).pos, (p.ms / 1000).toFixed(3), R.by[d].pitSet.has(p.lap) ? 1 : 0, p.keep ? 1 : 0, p.slow ? 1 : 0]);
  }
  const csv = out.map(r => r.map(v => /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : v).join(",")).join("\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  a.download = `pitwall_${S.season}_${shortRace(ri.name).replace(/\W+/g, "_")}_laps.csv`;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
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
  $("sumNote").textContent = `Median and drop-off use the ${S.filter ? "retained " : ""}laps ${S.mode === "race" && S.range ? "in the selected range" : "of each stint"}; drop-off needs at least 4.`;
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
  S.range = null; S.pinned = null; S.stintSel = {}; S.lap = null; stopPlay();
  const rows = raceRows(S.raceId);
  if (!S.drivers.some(d => rows.some(r => r.d === d))) rows.slice(0, 2).forEach(r => addDriver(r.d));
}
function render() {
  renderBar();
  for (const v of ["season", "race", "compare"]) $("view-" + v).hidden = v !== S.view;
  if (S.view !== "race") stopPlay();
  if (S.view === "season") renderSeason();
  else if (S.view === "race") renderRace();
  else renderCompare();
}
const VIEWS = ["season", "race", "compare"];
function route() {
  const [h, ...kv] = location.hash.slice(1).split("&");
  S.view = VIEWS.includes(h) ? h : "season";
  if (kv.length) { applyParams(new URLSearchParams(kv.join("&"))); history.replaceState(null, "", "#" + S.view); }
  render();
}
function navigate(v) { if (location.hash.slice(1) === v) render(); else location.hash = v; }

// ---------- shareable links: #view&y=2024&r=1136&d=844,857&l=30-42 ----------
function applyParams(p) {
  if (p.has("y") && S.meta.seasons[p.get("y")]) S.season = +p.get("y");
  const rs = season().races;
  if (p.has("r") && rs.some(r => r.id === +p.get("r"))) S.raceId = +p.get("r");
  else if (!rs.some(r => r.id === S.raceId)) S.raceId = rs.at(-1).id;
  S.range = null; S.pinned = null; S.stintSel = {}; S.lap = null;
  if (p.has("d")) { S.drivers = []; S.colors = {}; p.get("d").split(",").map(Number).filter(d => S.meta.drivers[d]).forEach(addDriver); }
  if (p.has("l")) { const [a, b] = p.get("l").split("-").map(Number); if (a >= 1 && b > a) S.range = [a, b]; }
  S.mode = p.get("m") === "stint" ? "stint" : "race";
  S.filter = p.get("f") !== "0";
  S.team = p.has("t") ? p.get("t") : "all";
}
function shareURL() {
  const p = new URLSearchParams({ y: S.season, r: S.raceId, d: S.drivers.join(",") });
  if (S.range) p.set("l", S.range.join("-"));
  if (S.mode !== "race") p.set("m", S.mode);
  if (!S.filter) p.set("f", "0");
  if (S.team !== "all") p.set("t", S.team);
  return location.href.split("#")[0] + "#" + S.view + "&" + p.toString().replace(/%2C/g, ",");
}

// ---------- persona shortcuts (the "Start here" guide) ----------
const MONZA = { y: 2024, race: "Italian Grand Prix", drivers: ["Leclerc", "Piastri"] };
const GO = {
  fanReplay: { ...MONZA, view: "race", play: true },
  fanWin: { ...MONZA, view: "race" },
  fanWords: "glossary",
  jrBalance: { view: "season", scroll: "balanceCard" },
  jrClimb: { y: 2024, view: "season", team: null, resScope: "season", sort: { key: "gain", dir: -1 }, scroll: "resCard" },
  jrMates: { y: 2024, view: "season", team: "McLaren", scroll: "standCard" },
  anPit: { ...MONZA, view: "race", range: [35, 43], pin: ["Piastri", 38] },
  anPace: { ...MONZA, view: "compare", range: [30, 42], filter: true },
  anStint: { ...MONZA, view: "compare", mode: "stint", filter: true },
};
function go(o) {
  if (o === "glossary") { $("glossDlg").showModal(); return; }
  stopPlay(); setGuide(false); // once used, the guide folds to a one-line strip
  if (o.y && S.meta.seasons[o.y]) S.season = o.y;
  const rs = season().races;
  if (o.race) { const r = rs.find(r => r.name === o.race); if (r) S.raceId = r.id; }
  if (!rs.some(r => r.id === S.raceId)) S.raceId = rs.at(-1).id;
  if (o.drivers) { S.drivers = []; S.colors = {}; o.drivers.map(byLast).filter(d => d != null && raceRows(S.raceId).some(r => r.d === d)).forEach(addDriver); }
  if (o.race || o.y) onRaceChange(); // resets laps; picks the top two only if no selected driver raced
  if (o.range) S.range = o.range;
  if (o.pin) { const d = byLast(o.pin[0]); if (d != null) S.pinned = { d, lap: o.pin[1] }; }
  if (o.view !== "season") S.mode = o.mode || "race";
  if (o.filter != null) S.filter = o.filter;
  if ("team" in o) { const t = o.team ? teamId(o.team) : null; S.team = t != null && season().constructors.some(c => c.c === t) ? String(t) : "all"; }
  if (o.resScope) S.resScope = o.resScope;
  if (o.sort) S.resSort = o.sort;
  S.autoplay = !!o.play;
  navigate(o.view);
  if (o.scroll) scrollToId(o.scroll); else scrollTo({ top: 0, behavior: "smooth" });
}

// ---------- theme ----------
const THEME_KEY = "pitwall-theme";
const store = { get: k => { try { return localStorage.getItem(k); } catch (e) { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} } };
function applyTheme(t) { if (t === "light" || t === "dark") document.documentElement.dataset.theme = t; }
applyTheme(store.get(THEME_KEY));
function setGuide(open) {
  $("guide").classList.toggle("closed", !open);
  $("guideToggle").textContent = open ? "Hide" : "Show";
  $("guideToggle").setAttribute("aria-expanded", open);
  store.set("pitwall-guide", open ? "1" : "0");
}
setGuide(store.get("pitwall-guide") !== "0");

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
$("csvBtn").onclick = downloadCSV;
$("personas").onclick = e => { const b = e.target.closest("[data-go]"); if (b && S.meta) go(GO[b.dataset.go]); };
$("guideToggle").onclick = () => setGuide($("guide").classList.contains("closed"));
$("headlines").onclick = e => { const b = e.target.closest("[data-h]"); if (b) headActs[+b.dataset.h]?.(); };
$("raceHero").onclick = e => { const b = e.target.closest(".step[data-d]"); if (b) toggleDriver(+b.dataset.d); };
$("tower").onclick = e => { const li = e.target.closest("li[data-d]"); if (li) toggleDriver(+li.dataset.d); };
$("playBtn").onclick = () => playTimer ? stopPlay() : startPlay();
$("lapSlider").oninput = e => { stopPlay(); S.lap = +e.target.value; if (curR) renderTower(curR); };
$("helpBtn").onclick = () => $("glossDlg").showModal();
$("glossClose").onclick = () => $("glossDlg").close();
$("glossDlg").onclick = e => { if (e.target === $("glossDlg")) $("glossDlg").close(); }; // click on the backdrop
$("themeBtn").onclick = () => {
  const cur = document.documentElement.dataset.theme || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
  const next = cur === "dark" ? "light" : "dark"; applyTheme(next); store.set(THEME_KEY, next);
};
$("shareBtn").onclick = async () => {
  const url = shareURL();
  try { await navigator.clipboard.writeText(url); toast("Link copied. It opens this view with the same season, race, drivers and laps."); }
  catch (e) { toast(url); }
};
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
  const inRace = d => raceRows(S.raceId).some(r => r.d === d);
  ["Leclerc", "Piastri"].map(byLast).filter(d => d && inRace(d)).forEach(addDriver);
  onRaceChange();
  $("loading").hidden = true;
  route();
}).catch(err => { $("loading").textContent = "Could not load data/meta.json: " + err.message; });
}
