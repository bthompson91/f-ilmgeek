# f/ebble web

A web companion to the [f/ebble](https://apps.repebble.com/a2cbbfe1528a4652a375f7b4)
Pebble watchface: a Sunny 16 light meter that runs in the browser. One
screen, two figures side by side (aperture + shutter + ISO each) so
they can be compared:

- **Sunny 16 Rule** — uses your location and Open-Meteo (no API key)
  to get the current weather and sun times, then works out the
  exposure with the Sunny 16 rule, exactly as the watchface does.
- **Camera EXIF** — takes a still photo with your phone's rear camera
  and reads the exposure the camera itself used from the photo's
  EXIF data, for a true reading.

Static, no framework, no build step, no external JS libraries. Just
`index.html`, `app.js` and `style.css`.

## Run it locally

Any static server will do — the camera needs a secure context
(https or localhost), so don't just open the file directly if you want
to test the camera figure:

```sh
cd f-ebble-web
python3 -m http.server 8000
# open http://localhost:8000
```

To publish on GitHub Pages: push this folder to a repo and enable
Pages (or use it as the repo root). Nothing here needs a build step.

## The Sunny 16 Rule figure

Geolocation (falling back to Melbourne, −37.8136, 144.9631, when it
fails) plus Open-Meteo's current weather and today's sunrise/sunset.
The condition ladder and exposure maths are a direct port of the
watchface's C code (`prv_condition` / `prv_exposure`):

| Condition | Aperture |
|---|---|
| SNOW (bright snow) | f/22 |
| SUNNY (clear) | f/16 |
| HAZY / GOLDEN HOUR (clear) | f/11 |
| CLOUDY / OVERCAST | f/8 |
| DULL / FOG / RAIN / STORM | f/5.6 |
| SUNSET / SUNRISE | f/4 |
| DUSK / DAWN (near) | f/2.8 |
| DUSK / DAWN (far) | f/2 |
| NIGHT | f/1.4 |

Sun-position windows: sunset/sunrise ±15 min, dusk/dawn 15–45 and
45–90 min after sunset / before sunrise, golden hour 15–60 min after
sunrise / before sunset. The shutter is 1/ISO in Auto. Weather is
refetched every 30 minutes; the condition is recomputed every minute
as the sun moves.

## Camera EXIF

Tap **Use camera**. The page opens the rear camera (`facingMode:
environment`) so you can aim the photo, then tap **Meter with
photo**. The preview is full width, below the two figures, with the
camera controls under it. All four camera buttons (Use camera, Stop
camera, Meter with photo, Poll) are always visible in a single row of
four, all the same size; the ones that don't apply right now are greyed out —
Use camera while the camera runs, the other three while it is
stopped. The Camera EXIF figure slot is already at
the top of its panel before any photo is taken, aligned with the
Sunny 16 Rule figure. The page uses `ImageCapture.takePhoto()` to capture a still
JPEG and reads the exposure the camera actually used — shutter speed,
aperture and ISO — from the photo's EXIF data (parsed in plain JS, no
libraries). From those three numbers it works out the scene's
exposure value:

```
EV100 = log2(N² / t) + log2(ISO / 100)
```

and runs it through the same exposure maths as the Sunny 16 figure
at your chosen ISO, mode and limits. The raw reading is shown too,
e.g. "Camera used f/1.8, 1/60, ISO 100". This is a true reading
from the camera's own exposure, not an estimate.

It needs a browser with ImageCapture (iOS 18.4 or later). If the
browser doesn't have it, or the photo carries no exposure data, the
page says so plainly instead of failing silently. The camera stops
when you tap **Stop camera**, switch away, or close the page. If
access is denied (or the browser can't open a camera), the page
says so plainly instead of failing silently.

Turn on **Poll** and the page re-takes the photo and re-reads the
EXIF every 3 seconds until you turn it off. Each poll is a full
photo capture, so it is a slow poll, not a smooth live feed.

## Settings (shared by both figures)

Saved in `localStorage`, so they survive a reload:

- **Film speed (ISO):** 100 / 200 / 400 / 800 / 1600.
- **Exposure mode:** Auto, Aperture priority (lock the aperture, the
  app picks the shutter), Shutter priority (lock the shutter, the app
  picks the aperture).
- **F-stop limits:** widest and narrowest aperture the app will pick.
- **Shutter limits:** slowest and fastest shutter the app will pick.

The limits clamp the value the app *picks* — never a locked value. A
lock is an explicit choice, so it is always honoured.
