# Pit Wall: Strategy and Season Explorer for F1’s Hybrid Era, 2014–2024

CS571 semester project: Ayaan Sattar, Taha Kiani, Saim Naushad.

**Live dashboard:** https://ayaansattar.github.io/PitWall/

An interactive dashboard for exploring Formula 1's hybrid era (2014–2024). It has three linked views:

- **Season overview**: headline numbers (champions, the champion team's share of points, different winners), "storylines" that link to their evidence, constructor points or wins, driver standings with a teammate head-to-head, competitive balance across seasons (the champion constructor's share of all points), and a sortable race-results table for finding standout drives.
- **Race explorer**: a podium and one-line race summary, a lap-by-lap running order with pit stops and lead changes, a timing tower with a lap slider and race replay, a pit-stop timeline and a stint chart for the whole field on the same lap axis, a "race story" list, and the official results.
- **Driver comparison**: lap-time lines for the selected laps, an optional racing-pace filter, an aligned-stint mode, flags on unusually slow laps, a gap-to-the-leader chart, a stint summary with median pace and drop-off, and a CSV download of the laps shown.

Selections (season, race, drivers, lap range) carry across all three views. Each driver keeps the same colour everywhere.

The landing view has a **Start here** guide for the three personas from our proposal: a new fan, a journalist or creator, and a strategy analyst. Each persona gets one-click questions that open the view that answers them. Other features: a plain-language glossary (the **?** button), a light/dark toggle, and **Copy link to this view**, which shares the current season, race, drivers and lap range as a URL.

## Run it

The dashboard is a static site at the root of this repository (`index.html`, `style.css`, `app.js` and `data/`): plain HTML, CSS and JavaScript, with D3 v7 loaded from cdnjs. Because the browser fetches the JSON data files, open it through a local web server rather than by double-clicking `index.html`. From the repository root:

```bash
python3 -m http.server 8000
# then open http://localhost:8000
```

On load it opens the 2024 Italian GP with Leclerc and Piastri selected. Use **Start here** for guided questions, or switch views from the top bar.

### Repository contents

| Path | What it is |
|---|---|
| `index.html` | Page shell with the three views |
| `style.css` | Layout, light/dark themes, driver colour palette |
| `app.js` | All dashboard logic and D3 charts |
| `data/meta.json` | Seasons, races, standings, results |
| `data/laps/<season>.json` | Lap-by-lap positions, lap times and pit stops |
| `prep/prep.py` | Script that builds `data/` from the Kaggle CSVs |

**Hosting:** push this repository to GitHub and turn on GitHub Pages (Settings → Pages → deploy from branch `main`, folder `/ (root)`). Netlify also works: drag the repository folder onto app.netlify.com/drop.

## Rebuild the data

`data/` is generated from the Kaggle CSVs:

```bash
pip install pandas
python3 prep/prep.py path/to/kaggle_csv_folder data
```

The script keeps the 2014–2024 seasons and writes:

- `data/meta.json`: races, final standings, race results and the champion's points share for each season
- `data/laps/<season>.json`: for each race that season, lap-by-lap position and lap time for every driver, plus pit stops

## How the derived measures work

- **Stints** are bounded by recorded pit laps: a stint ends on its pit lap and the next stint starts on the following lap.
- **Pace filter** (on by default) hides lap 1, recorded pit laps and the lap after each stop.
- **Unusually slow laps** are filtered laps more than 5% slower than that driver's median filtered lap in the race.
- **Drop-off** is the least-squares slope of lap time against lap-within-stint (s/lap) over the laps used. It needs at least 4 laps.
- **Gain** is grid position minus finishing position, for classified finishers. A pit-lane start counts as the back of the grid.
- **Competitive balance** is the champion constructor's final points divided by the total points of all constructors.

## Limitations

The dataset has no tire compound data, so stints come from pit stops and pace changes aren't labelled as tire degradation. A position change near a pit stop doesn't prove the stop caused it. A slow lap can't be attributed to traffic, a mistake or a safety car from this data alone. Pit durations are total pit-lane time, not stationary time.

## Data

Rohan Rao, *Formula 1 World Championship (1950–2024)*, Kaggle, sourced from the Ergast Developer API.
https://www.kaggle.com/datasets/rohanrao/formula-1-world-championship-1950-2020
