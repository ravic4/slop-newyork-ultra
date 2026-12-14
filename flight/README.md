# Slop Flight

Choose a plane in the hangar, set a departure and press **Start flight**. Try **Missions → Alpine Run** for a short course over the mountains. Roll gently toward each ring, then level the wings before passing through it. A ring counts when you cross its plane inside the rim.

Serve the repository root with `python3 -m http.server 8000` and open [the flight deck](http://localhost:8000/flight/). The source build loads the pinned Three.js modules from jsDelivr. Use a WebGL 2 browser with graphics acceleration enabled. The game also supports gamepad flight controls. Touch provides basic pitch, roll and throttle.

## Flight controls

| Action | Keys |
| --- | --- |
| Pitch down or up | W or S |
| Roll left or right | A or D |
| Rudder | Q or E |
| Power up or down | Shift or Ctrl, or + and − |
| Gear, flaps, brakes | G, K, Z |
| Camera | C, drag to look, scroll to zoom |
| Hide instruments | I |
| Navigation map | Tab |
| Pause | Esc or P |
| Change hour or simulation speed | N or T |

Use **Settings** to change graphics quality, sound, pitch inversion and performance readout. The logbook holds the last 80 flights locally if browser storage is available.

## Scenery and assets

The map covers the globe. The departure picker accepts latitudes within 85 degrees of the equator. Default flight conditions use approximate local solar time. Weather presets are artistic conditions. This game is unsuitable for real-world navigation or flight training.

- [EOX Sentinel-2 cloudless](https://cloudless.eox.at/) by EOX IT Services GmbH contains modified Copernicus Sentinel data 2020. The satellite layer uses [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/) with rendering adjustments for lighting and cloud cover. This build is intended for noncommercial play.
- [Terrain Tiles on AWS](https://registry.opendata.aws/terrain-tiles/) supply Terrarium height data. Tile access and resolution depend on coverage and network availability.
- Offline elevation uses [NOAA ETOPO1](https://doi.org/10.7289/V5C8276M) downsampled by [Contourlines](https://github.com/linad3d/contourlines) with illustrative local detail, approximate shorelines and summit profiles. The base map comes from the [Three.js planet textures](https://github.com/mrdoob/three.js/tree/1d3772857eb8970ce24b3757980c5e9d46c0d6ff/examples/textures/planets). The hangar uses an AI-generated alpine background. Flight uses a 3D Earth.
- [NYC Open Data](https://data.cityofnewyork.us/resource/5zhs-2jue.json) supplies the Manhattan footprint dataset. Outside Manhattan, no worldwide 3D building coverage is implied.
- The Space Shuttle and X-57 use the repository's adapted [NASA 3D Resources](https://github.com/nasa/NASA-3D-Resources) models. NASA does not endorse this game. The other five player designs are fictional. Cockpit instruments use simulated telemetry and many individual switches are decorative.
- Based on Mr.doob's Slop New York. Three.js, Contourlines, Inter, Barlow Condensed and JetBrains Mono license notices are under `assets/`.

## Regression tests

With Node 22.12+ and the `three` package installed locally, run `node --test flight/tests/flight.test.mjs` at the repository root. The course tests use the flight dynamics, automatic steering inputs and a flat ground fixture. They check gate crossing and timer logic independently of the map services.
