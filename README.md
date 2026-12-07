# f/ebble web

A web companion to the [f/ebble](https://apps.repebble.com/a2cbbfe1528a4652a375f7b4)
Pebble watchface: a Sunny 16 light meter that runs in the browser. Two
meters, both showing an exposure figure (aperture + shutter + ISO) so
they can be compared:

- **Weather** — uses your location and Open-Meteo (no API key) to get
  the current weather and sun times, then works out the exposure with
  the Sunny 16 rule, exactly as the watchface does.
- **Camera** — samples the light through your phone's rear camera and
  works out the exposure from the measured luminance.

Static, no framework, no build step, no external JS libraries. Just
`index.html`, `app.js` and `style.css`.

## Run it locally

Any static server will do — the camera needs a secure context
(https or localhost), so don't just open the file directly if you want
to test the camera meter:

```sh
cd f-ebble-web
python3 -m http.server 8000
# open http://localhost:8000
```

To publish on GitHub Pages: push this folder to a repo and enable
Pages (or use it as the repo root). Nothing here needs a build step.

## The Weather meter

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

## The Camera meter

Tap **Use camera**. The page opens the rear camera (`facingMode:
environment`), draws frames to a small offscreen canvas, and averages
the linear Rec. 709 luma of the sampled pixels. That average luminance
is converted to an exposure value:

```
EV100 = log2(linear luma) + 17.2 + calibration offset
```

The constant 17.2 anchors the scale so an average sRGB luminance of
128 — a typical sunlit scene — reads about EV 15 at ISO 100 (the
Sunny 16 value). The measured EV is then run through the same
exposure maths as the weather meter at your chosen ISO, so the two
meters agree on a scene they both read the same way.

**Limits — read this before trusting it:**

- **This is an estimate, not a meter.** On iPhone/Safari the page
  gets no manual exposure control: the phone's auto-exposure is
  always running, so it brightens dark scenes and darkens bright
  ones. The reading shifts as the scene changes, and it will
  under-read very bright scenes (the phone has already stopped
  down) and over-read very dark ones.
- The calibration constant is a single fixed anchor, not a
  per-device calibration. Different phones and cameras will read
  differently.
- **Calibration slider (−3 to +3 EV, default 0):** point the camera
  at a scene you know — a sunlit wall or pavement should read about
  EV 15 at ISO 100 — and nudge the slider until it does. The offset
  is saved with your settings.
- The camera stops when you tap **Stop camera**, switch away, or
  close the page. If access is denied (or the browser can't open a
  camera), the page says so plainly instead of failing silently.

## Settings (shared by both meters)

Saved in `localStorage`, so they survive a reload:

- **Film speed (ISO):** 100 / 200 / 400 / 800 / 1600.
- **Exposure mode:** Auto, Aperture priority (lock the aperture, the
  app picks the shutter), Shutter priority (lock the shutter, the app
  picks the aperture).
- **F-stop limits:** widest and narrowest aperture the app will pick.
- **Shutter limits:** slowest and fastest shutter the app will pick.

The limits clamp the value the app *picks* — never a locked value. A
lock is an explicit choice, so it is always honoured.
