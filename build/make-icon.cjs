// Renders build/logo-source.png into:
//   build/icon.ico      (256…16, PNG-compressed entries)
//   build/icon.png      (256)
//   src/assets/logo.png (512, used inside the app)
// The transparent padding around the artwork is trimmed first so the logo fills each size.
// Run with: npx electron build/make-icon.cjs   (no ImageMagick needed)
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const ICO_SIZES = [256, 128, 64, 48, 32, 16];
const APP_LOGO_SIZE = 512;
const src = fs.readFileSync(path.join(__dirname, 'logo-source.png'));

app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, width: 256, height: 256, frame: false, transparent: true, webPreferences: { offscreen: true } });
  await win.loadURL('data:text/html,' + encodeURIComponent('<body style="margin:0;background:transparent"></body>'));

  // Load once, find the opaque bounding box, then rasterise each size from the full-res source
  await win.webContents.executeJavaScript(`new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
      const g = c.getContext('2d'); g.drawImage(img, 0, 0);
      const { data } = g.getImageData(0, 0, c.width, c.height);
      let x0 = c.width, y0 = c.height, x1 = -1, y1 = -1;
      for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) {
        if (data[(y * c.width + x) * 4 + 3] > 8) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      }
      if (x1 < 0) { x0 = 0; y0 = 0; x1 = c.width - 1; y1 = c.height - 1; }
      // Square crop centred on the artwork, with a small margin
      const side = Math.round(Math.max(x1 - x0 + 1, y1 - y0 + 1) * 1.04);
      window.__crop = { img, sx: (x0 + x1 + 1) / 2 - side / 2, sy: (y0 + y1 + 1) / 2 - side / 2, side };
      res();
    };
    img.onerror = rej;
    img.src = 'data:image/png;base64,${src.toString('base64')}';
  })`);

  const render = (s) =>
    win.webContents
      .executeJavaScript(`(() => {
        const { img, sx, sy, side } = window.__crop;
        const c = document.createElement('canvas'); c.width = c.height = ${s};
        const g = c.getContext('2d'); g.imageSmoothingQuality = 'high';
        g.drawImage(img, sx, sy, side, side, 0, 0, ${s}, ${s});
        return c.toDataURL('image/png');
      })()`)
      .then((url) => Buffer.from(url.split(',')[1], 'base64'));

  const pngs = [];
  for (const s of ICO_SIZES) pngs.push(await render(s));
  fs.writeFileSync(path.join(__dirname, 'icon.png'), pngs[0]);
  fs.mkdirSync(path.join(__dirname, '..', 'src', 'assets'), { recursive: true });
  fs.writeFileSync(path.join(__dirname, '..', 'src', 'assets', 'logo.png'), await render(APP_LOGO_SIZE));

  // ICO: 6-byte header, 16-byte directory entry per image, then the PNG payloads
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); header.writeUInt16LE(1, 2); header.writeUInt16LE(pngs.length, 4);
  let offset = 6 + 16 * pngs.length;
  const dir = pngs.map((png, i) => {
    const e = Buffer.alloc(16); const s = ICO_SIZES[i];
    e.writeUInt8(s >= 256 ? 0 : s, 0); e.writeUInt8(s >= 256 ? 0 : s, 1);
    e.writeUInt8(0, 2); e.writeUInt8(0, 3); e.writeUInt16LE(1, 4); e.writeUInt16LE(32, 6);
    e.writeUInt32LE(png.length, 8); e.writeUInt32LE(offset, 12); offset += png.length;
    return e;
  });
  fs.writeFileSync(path.join(__dirname, 'icon.ico'), Buffer.concat([header, ...dir, ...pngs]));
  console.log(`icon.ico (${ICO_SIZES.join(', ')}) + icon.png + src/assets/logo.png (${APP_LOGO_SIZE}) written`);
  app.quit();
});
