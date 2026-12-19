# Battery QR Logger

Installable web app (PWA). Scan battery QR codes with the phone camera, each code is saved with a date/time stamp, then export the list as CSV.

- Live continuous scanning (camera stays open, logs each new code, ignores the same code while it stays in view)
- Optional location / cabinet field stamped on every scan
- Duplicate detection, optional serial-extraction regex, handheld scanner support (types into the box, Enter to log)
- Read QR codes from photos as a backup
- Export: Download CSV (UTF-8 with BOM for Excel), Share CSV, Copy CSV
- Works offline once installed; data stays on the device (localStorage)

CSV columns: `No, Timestamp, Code, Location, Source` (plus `Raw QR` when a serial pattern changed the code).

## Hosting (GitHub Pages)

Settings > Pages > Build and deployment > Source: **Deploy from a branch**, Branch: **main**, folder **/ (root)**. The app then lives at `https://<user>.github.io/<repo>/`.

Camera access needs https, which GitHub Pages provides.

## Updating

Edit the files, then bump `CACHE` in `sw.js` (for example `battery-qr-v2`) so installed copies pick up the change.

## Credits

QR decoding by [jsQR](https://github.com/cozmo/jsQR) (Apache-2.0, see `LICENSE-jsQR.txt`). Uses the browser's built-in `BarcodeDetector` first where available.
