"""Build the dashboard's JSON data from the Kaggle "Formula 1 World Championship
(1950-2024)" CSVs (Rohan Rao, sourced from Ergast).

Usage:  python3 prep/prep.py <folder with the Kaggle CSVs> <output data folder>

Writes:
  meta.json            seasons 2014-2024: races, final standings, race results,
                       champion constructor points share
  laps/<season>.json   per race: lap-by-lap position and lap time per driver, pit stops
"""
import json
import os
import sys

import pandas as pd

FIRST, LAST = 2014, 2024


def load(folder, name):
    return pd.read_csv(os.path.join(folder, name + ".csv"), na_values=["\\N"],
                       keep_default_na=True)


def num(v):
    return None if pd.isna(v) else (int(v) if float(v).is_integer() else float(v))


def main(src, out):
    races = load(src, "races")
    races = races[(races.year >= FIRST) & (races.year <= LAST)].sort_values(["year", "round"])
    race_ids = set(races.raceId)

    drivers = load(src, "drivers")
    constructors = load(src, "constructors")
    circuits = load(src, "circuits")
    status = load(src, "status").set_index("statusId")["status"].to_dict()
    results = load(src, "results")
    results = results[results.raceId.isin(race_ids)]
    laps = load(src, "lap_times")
    laps = laps[laps.raceId.isin(race_ids)]
    pits = load(src, "pit_stops")
    pits = pits[pits.raceId.isin(race_ids)]
    dstand = load(src, "driver_standings")
    cstand = load(src, "constructor_standings")

    circ = circuits.set_index("circuitId")
    used_d = set(results.driverId)
    used_c = set(results.constructorId)

    meta = {
        "source": "Rohan Rao, Formula 1 World Championship (1950-2024), Kaggle; sourced from Ergast",
        "drivers": {},
        "constructors": {},
        "seasons": {},
    }
    for r in drivers[drivers.driverId.isin(used_d)].itertuples():
        code = r.code if isinstance(r.code, str) else r.surname[:3].upper()
        meta["drivers"][int(r.driverId)] = {"code": code, "first": r.forename,
                                            "last": r.surname}
    for r in constructors[constructors.constructorId.isin(used_c)].itertuples():
        meta["constructors"][int(r.constructorId)] = r.name

    for year, yr in races.groupby("year"):
        season = {"races": [], "constructors": [], "drivers": [], "results": {}}
        for r in yr.itertuples():
            c = circ.loc[r.circuitId]
            season["races"].append({
                "id": int(r.raceId), "round": int(r.round), "name": r.name,
                "date": str(r.date), "circuit": c["name"], "country": c["country"],
            })
            rr = results[results.raceId == r.raceId].sort_values("positionOrder")
            starters = len(rr)
            rows = []
            for x in rr.itertuples():
                grid = int(x.grid) if not pd.isna(x.grid) else 0
                rows.append({
                    "d": int(x.driverId), "c": int(x.constructorId),
                    "grid": grid if grid > 0 else None,   # None = pit-lane start
                    "pos": num(x.position),                # None = not classified
                    "order": int(x.positionOrder),
                    "status": status.get(x.statusId, ""),
                    "pts": num(x.points), "laps": num(x.laps),
                })
            season["results"][int(r.raceId)] = {"starters": starters, "rows": rows}

        # final standings = standings after the last race of the season
        last_race = int(yr.raceId.iloc[-1])
        ds = dstand[dstand.raceId == last_race].sort_values("position")
        # each driver's team = the constructor they raced for most often that year
        yres = results[results.raceId.isin(yr.raceId)]
        team_of = (yres.groupby(["driverId", "constructorId"]).size().reset_index(name="n")
                   .sort_values("n").groupby("driverId").tail(1)
                   .set_index("driverId")["constructorId"].to_dict())
        for x in ds.itertuples():
            season["drivers"].append({"d": int(x.driverId), "pos": int(x.position),
                                      "pts": num(x.points), "wins": int(x.wins),
                                      "c": int(team_of.get(x.driverId, -1))})
        cs = cstand[cstand.raceId == last_race].sort_values("position")
        for x in cs.itertuples():
            season["constructors"].append({"c": int(x.constructorId), "pos": int(x.position),
                                           "pts": num(x.points), "wins": int(x.wins)})
        total = cs.points.sum()
        champ = cs.iloc[0]
        season["champShare"] = {"c": int(champ.constructorId),
                                "share": float(champ.points / total) if total else None}
        meta["seasons"][int(year)] = season

    os.makedirs(os.path.join(out, "laps"), exist_ok=True)
    with open(os.path.join(out, "meta.json"), "w") as f:
        json.dump(meta, f, separators=(",", ":"))

    n_laps = 0
    year_of = races.set_index("raceId")["year"].to_dict()
    by_year = {}
    for rid, rl in laps.groupby("raceId"):
        payload = {"drivers": {}, "pits": []}
        for d, dl in rl.sort_values("lap").groupby("driverId"):
            payload["drivers"][int(d)] = {
                "lap": dl.lap.astype(int).tolist(),
                "pos": dl.position.astype(int).tolist(),
                "ms": dl.milliseconds.astype(int).tolist(),
            }
            n_laps += len(dl)
        for p in pits[pits.raceId == rid].sort_values(["lap", "driverId"]).itertuples():
            payload["pits"].append([int(p.driverId), int(p.stop), int(p.lap),
                                    num(p.milliseconds)])
        by_year.setdefault(int(year_of[rid]), {})[int(rid)] = payload
    for y, payloads in by_year.items():
        with open(os.path.join(out, "laps", f"{y}.json"), "w") as f:
            json.dump(payloads, f, separators=(",", ":"))

    print(f"races {len(races)}  drivers {len(used_d)}  lap rows {n_laps}  "
          f"pit stops {len(pits)}  race files {laps.raceId.nunique()}")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
