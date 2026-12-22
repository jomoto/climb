# climb

## Validate Where2Climb

Run the JavaScript syntax checks and destination-data regression tests with:

```bash
npm run validate
```

## Preview the site

Run `python3 scripts/preview.py` in this directory and open
[the homepage](http://127.0.0.1:8000/) or [the climbing page](http://127.0.0.1:8000/climbing).
The preview serves the same clean URLs as GitHub Pages. Link to `/climbing` and
`/ltpo` without a trailing slash and to directory pages such as `/where2climb/`
with one. Keep the underlying HTML filenames for existing bookmarks.

The map uses MapLibre GL JS, OpenFreeMap tiles and Mapzen elevation data. Search
and the photo list also work without WebGL. The selected photo is stored in
`?photo=` using the original filename. Append `&view=tour` to open the full-size
viewer directly, as in the [Yosemite tour](https://shinojomoto.com/climbing?photo=salathe_headwall.jpg&view=tour).
Swipe or use the arrow keys to navigate. The small map opens the interactive
map, and Escape closes the viewer on the current photo. The opening sequence
in `assets/photo-catalog.js` applies when all five shots are in the current
results and the tour starts at Salathé Headwall. Existing links to
`combined-map.html` redirect to the climbing page.

## Add photos to the climbing map

For a new trip, place the original photos in one folder and run:

```bash
scripts/add-photos --input-dir "/path/to/new-trip"
```

This is a preview: it creates no uploads or map changes. It shows the title,
location, image size, and filename that each new pin will use. Every photo
needs GPS metadata; for a single photo without it, add `--coordinates LAT,LON`.
For a whole folder without GPS, create a small locations CSV with
`filename,title,lat,lon` columns, then add `--locations /path/to/locations.csv`.
Add `--only-listed` when that CSV should also limit the upload to just those
named files.

When the preview looks right, publish the photo pair and map pins with:

```bash
scripts/add-photos --input-dir "/path/to/new-trip" --publish
```

The script creates a compressed `name.jpg`, a `name-thumb.jpg` for the map card,
uploads both without overwriting existing files, and appends the matching pin to
`photos.csv`. To include a place and country in search and the country filter,
add the filename without `.jpg` to its group in `assets/photo-places.js`.
That step is optional. Photos without labels still appear automatically.
Run `npm run validate` and publish the website so the new pins appear online.

The public files do not include the date or GPS metadata from the original
photos. GPS is retained separately in `photos.csv` for the map pins. To audit
the existing public bucket for capture-date metadata, run:

```bash
scripts/check-photo-privacy
```

One-time setup: install `scripts/requirements.txt`, then copy `.env.example` to
`.env` and add the private Cloudflare R2 upload credentials. Never commit `.env`.

## Source control
This project is already initialized as a Git repository. To finish setting it up for your own account, add a remote and push:

```bash
git remote add origin <your-repo-url>
git push -u origin work
```

To save changes going forward:

```bash
git add -A
git commit -m "Describe your change"
git push
```
