# Slop New York Ultra

A hyper-realistic graphics fork of [Slop New York](https://github.com/mrdoob/slop-newyork) by [Mr.doob](https://mrdoob.com). All of the city, gameplay and engine work is his; this fork only turns the rendering up:

- Native-resolution rendering instead of 75% upscaled, with a frame-rate governor that lowers it when needed
- Crash damage: dents, crumpled panels, scraped paint, dead lamps, engine smoke and wrecks (R repairs the taxi)
- 4096 px sun-shadow cascades reaching 320 m, with soft PCF penumbrae
- Longer, sharper screen-space reflections on more surfaces
- Full-resolution ambient occlusion with a wider radius and more samples
- Denser aerial haze and wetter streets in every time of day
- Props kept visible further away
- Lens chromatic aberration, warm film halation in the bloom, stronger vignette and animated film grain

It needs a fast GPU and a WebGPU browser (recent Chrome, Edge or Safari).

## Slop Flight & War (`/flight/`)

A whole-Earth flight and combat simulator in the same repo:

- **The planet:** a streamed quadtree globe with real elevation (Terrain Tiles on AWS) and cloudless satellite imagery (EOX Sentinel-2 cloudless, CC BY-NC-SA 4.0), an atmosphere that fades to space, and Manhattan's real buildings from this repo's data.
- **Flight physics:** lift and drag from angle of attack, stall, transonic drag rise, thrust lapse with altitude and ram/scramjet gains, the standard atmosphere, gravity weakening with height, fly-by-wire G and AoA protection with flight-path hold, carrier catapults and arrestor wires.
- **Aircraft (original designs):** Kestrel stealth fighter, Nightglass Mach 3.3 spy plane, Halcyon Mach 6 strike jet, Umbra flying-wing bomber, Atlas Heavy airliner.
- **War:** AI fighters, homing missiles and flares, guns, guided bombs, tanks, howitzers, AA guns, SAM sites, a carrier group, and eight missions.

---

# Slop New York

A New York City simulation built with [three.js](https://threejs.org/), WebGPURenderer, and TSL. Explore Manhattan on foot, by car, by bicycle, or by helicopter.

[Try it live](https://mrdoob.github.io/slop-newyork/)

## Make it your own

Fork it, remix it, improve it, break it. Make games, animations, films, experiments, or something completely different. Use it as a starting point and take it wherever you want. Have fun!

Bringing it to your own city? [PORTING.md](PORTING.md) maps out what's reusable, what reads replaceable data, and what's New York through and through.

Explore other cities and community remixes in [Slop Cities](https://github.com/zz85/slop-cities).

## License and data

The project code is available under the [MIT License](LICENSE).

Geographic data: NYC Open Data (including [building footprints and heights](https://data.cityofnewyork.us/City-Government/BUILDING/5zhs-2jue) and [tree locations](https://data.cityofnewyork.us/Environment/Forestry-Tree-Points/hn5i-inap)), [MTA subway entrances](https://data.ny.gov/Transportation/MTA-Subway-Entrances-and-Exits-2024/i9wp-a4ja), and © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) (ODbL). Third-party data and dependencies retain their respective licenses.
