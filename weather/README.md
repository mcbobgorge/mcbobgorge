# natewooding.com/weather

A weather map in the spirit of Windy, for personal use. Unlisted: `noindex`, not linked, not in the
sitemap. The folder goes to the site as it is, with no server, account, key or analytics. The visitor's
browser fetches everything from the public services below.

**After any change here, run `python3 build.py` and commit `files.json` too.** That is the list of files
by which a phone notices a new version. With an old list, phones keep the version they have.

## Files

| File | What it does |
|---|---|
| `index.html`, `style.css` | The page, with the drawings on its buttons |
| `art/`, `fonts/` | The other drawings, and the page's own lettering. `tools/weather/` makes them all |
| `js/app.js` | Starts the page and connects everything else |
| `js/net.js` | Requests: the most urgent first, many small ones side by side, again when a reply does not come |
| `js/files.js` | Downloads and keeps only the needed pieces of a forecast file |
| `js/data.js`, `js/grids.js` | Models, runs and hours; turn those pieces into a map |
| `js/field.js`, `js/scales.js` | Forecast layers and what to load ahead, colours and units |
| `js/overlay.js`, `js/particles.js` | Paint a layer on the map in strokes, and the moving wind lines |
| `js/loops.js` | Radar and satellite loops |
| `js/strip.js`, `js/sky.js`, `js/clock.js` | The timeline, the sky behind it, and hours in a place's own time zone |
| `js/place.js`, `js/panel.js` | One place's forecast, model comparison, accuracy, warnings, waves and tide |
| `js/menu.js`, `js/calendar.js` | Menus, hints and a calendar of its own |
| `js/mapstyle.js`, `js/brush.js` | The base map, and its sea and land |
| `sw.js`, `manifest.webmanifest`, `icons/` | Home screen install, and a saved copy that opens at once and without a signal |
| `data/tide-stations.json` | NOAA tide prediction stations: `[id, name, lat, lon]` |
| `vendor/` | MapLibre GL JS 6.23.1 (BSD-3) and Open-Meteo's file reader (MIT), unmodified |

## Why it is quick

- Every model run is published twice: one file per hour (`data_spatial`), and one file per variable
  with all hours of a place side by side (`data_run`). The first hour comes from the small file. All
  the others come from one download of the big one, and then moving through time needs no network.
  HRRR and the NWS blend publish big files only every third hour, so those load hour by hour.
- NWS blend runs are not all alike. Past two days, most come every three hours and give rain as 6-hour
  totals. Those of 01, 07, 13 and 19 UTC go on hourly, but with little besides rain, so the page uses
  them for two days only and takes the rest from the run before.
- Once the map is there, the page loads what may be wanted next: the same hour of the main layers,
  then the other hours, the map around the view, the newest radar and satellite pictures.
  `js/field.js` sets the limits at the top, lower on a phone, for each view and for a visit. On a slow
  or data-saving connection, only the other hours, and only where they are small.
- Zoomed out, an exact ECMWF hour is about 1 MB, so a 25 km copy is shown until it is in.
- The last maps and forecasts are kept on the device and shown until newer ones are in.
- The saved copy of the page is checked against `files.json`. A changed file is fetched while the
  page is open, and the page switches to the new version as a whole.

## The look

The page is a painted house at night, after the cholets of El Alto: the map is its big window, the
timeline a panorama of the days to come beside its tower. Everything is drawn for it, from the letters
to the menus. Three rules keep it usable and quick:

- Dark glass is for what can be read or pressed, gold for what is chosen. Nothing decorative moves
  before the answer is on screen, and dusk falls on the house a moment after the map has changed.
- A map picture is painted once, onto a sheet that then slides along with the map (`js/overlay.js`).
  While the forecast plays, pictures are painted a little coarser.
- The table has thousands of cells. Its icons are cell backgrounds, its arrows letters, its colours
  are written out in `style.css`, without variables, and a line of text is exactly as tall as its row.
  Each of these saves time at every change.

## Where the data comes from

| Data | Source | Terms |
|---|---|---|
| Forecast maps | Open-Meteo's model files on AWS (`openmeteo.s3.amazonaws.com`, `data_spatial` and `data_run`) | CC BY 4.0 |
| Place forecasts, waves, past forecasts, search | Open-Meteo APIs | Free for non-commercial use, under 10,000 calls a day |
| US radar | NOAA nowCOAST for the last 6 hours, Iowa State for older | Public |
| Radar elsewhere | RainViewer, last 2 hours | Personal use, with credit |
| Satellite | NOAA GOES through NASA GIBS, about 3 months, Americas only | Public |
| Warnings, station readings, tides | National Weather Service, NOAA | Public |
| Base map | OpenFreeMap, OpenMapTiles, OpenStreetMap | Credit required |

Open-Meteo's free service is for non-commercial use. If this page ever carries ads, or the site starts
earning money, get an Open-Meteo API plan first. The credits in the map corner and the settings box must stay.

## Try it locally

```sh
python3 -m http.server 8123
```

Then open http://localhost:8123/weather/. The saved copy (`sw.js`) is only switched on over https.
