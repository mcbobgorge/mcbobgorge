# Drawings and lettering of /weather

Everything that is painted on the weather page comes from these scripts. They need nothing but Python,
and for the letters the Swift compiler that comes with Apple's command line tools. Run them in this
folder, and `python3 build.py` afterwards, because `weather/files.json` lists every file.

| To change | Edit | Then run |
|---|---|---|
| Pictures on the buttons, weather signs, the eye, the ledges | `sprite.py` | `python3 sprite.py ../../weather/index.html` |
| Wall, stars, landscape, tower, poster | `scenery.py` | `python3 scenery.py ../../weather/art`, then delete the two icon files from that folder |
| Home screen icon | `scenery.py` | The same. Save `icon.svg` as PNG in 180, 192 and 512 pixels and `icon-round.svg` in 512 in `weather/icons` |
| Letters | `letters.swift` | See below |

```sh
swiftc -O letters.swift -o /tmp/letters
/tmp/letters text > /tmp/text.json && python3 font.py /tmp/text.json "Weather" ../../weather/fonts/weather.woff
/tmp/letters sign > /tmp/sign.json && python3 font.py /tmp/sign.json "Weather Heavy" ../../weather/fonts/weather-heavy.woff
```

The strokes on the map are painted by `weather/js/overlay.js`, the sky behind the hours by `weather/js/sky.js`,
and sea and land by `weather/js/brush.js`, all of them while the page runs.
