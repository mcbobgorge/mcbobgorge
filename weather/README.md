# natewooding.com/weather

A weather map in the spirit of Windy, for personal use. Unlisted: `noindex`, not linked, not in the
sitemap. `build.py` copies this folder to the site as it is; there is no build step, server, account,
key or analytics. The visitor's browser fetches everything from the public services below.

## Files

| File | What it does |
|---|---|
| `index.html`, `style.css` | The page |
| `js/app.js` | Starts the page and connects everything else |
| `js/data.js`, `js/grids.js` | Read slices of the forecast files and put them on the map |
| `js/field.js`, `js/overlay.js`, `js/particles.js`, `js/scales.js` | Forecast layers, wind lines, colours and units |
| `js/loops.js` | Radar and satellite loops |
| `js/strip.js`, `js/clock.js` | The timeline, and hours in a place's own time zone |
| `js/place.js`, `js/panel.js` | One place's forecast, model comparison, accuracy, warnings, waves and tide |
| `js/mapstyle.js` | The base map |
| `sw.js`, `manifest.webmanifest`, `icons/` | Home screen install, and a saved copy for when there is no signal |
| `data/tide-stations.json` | NOAA tide prediction stations: `[id, name, lat, lon]` |
| `vendor/` | MapLibre GL JS 6.23.1 (BSD-3) and Open-Meteo's file reader (MIT), unmodified |

## Where the data comes from

| Data | Source | Terms |
|---|---|---|
| Forecast maps | Open-Meteo's model files on AWS (`openmeteo.s3.amazonaws.com/data_spatial`) | CC BY 4.0 |
| Place forecasts, waves, past forecasts, search | Open-Meteo APIs | Free for non-commercial use, under 10,000 calls a day |
| US radar | NOAA nowCOAST for the last 7 hours, Iowa State for older | Public |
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
