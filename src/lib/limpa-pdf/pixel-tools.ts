export type FillMode = "white" | "paper";
export type RGB = [number, number, number];
export interface Img {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Black/grey lines and vivid/dark red marks are never touched. */
export function isProtected(r: number, g: number, b: number): boolean {
  if (Math.max(r, g, b) < 120) return true; // dark lines / text
  if (r > 140 && g < 90 && b < 90) return true; // vivid red
  if (r > 90 && r - g > 60 && r - b > 60 && g < 70) return true; // dark red
  return false;
}

/** Tolerance 1..40 maps to a per-channel distance. */
export function matches(r: number, g: number, b: number, t: RGB, tol: number): boolean {
  const d = tol * 2;
  return Math.abs(r - t[0]) <= d && Math.abs(g - t[1]) <= d && Math.abs(b - t[2]) <= d;
}

const isPaper = (r: number, g: number, b: number) => Math.min(r, g, b) > 150 && !isProtected(r, g, b);

/** Average of light paper pixels in a ring around (cx, cy), skipping `skip` pixels. */
export function paperAround(img: Img, cx: number, cy: number, radius: number, skip?: (r: number, g: number, b: number) => boolean): RGB {
  const { data, width, height } = img;
  let sr = 0, sg = 0, sb = 0, n = 0;
  const step = Math.max(1, Math.floor(radius / 6));
  for (let y = Math.max(0, cy - radius); y < Math.min(height, cy + radius); y += step) {
    for (let x = Math.max(0, cx - radius); x < Math.min(width, cx + radius); x += step) {
      const i = (y * width + x) * 4;
      const r = data[i]!, g = data[i + 1]!, b = data[i + 2]!;
      if (!isPaper(r, g, b) || skip?.(r, g, b)) continue;
      sr += r; sg += g; sb += b; n++;
    }
  }
  return n ? [sr / n, sg / n, sb / n] : [255, 255, 255];
}

function fillAt(img: Img, i: number, c: RGB) {
  img.data[i]! = c[0];
  img.data[i + 1]! = c[1];
  img.data[i + 2]! = c[2];
}

/** Replaces pixels matching `target` (within rect, or whole image) with white or local paper color. */
export function removeColor(img: Img, target: RGB, tol: number, fill: FillMode, rect?: Rect): number {
  const x0 = rect ? Math.max(0, Math.floor(rect.x)) : 0;
  const y0 = rect ? Math.max(0, Math.floor(rect.y)) : 0;
  const x1 = rect ? Math.min(img.width, Math.ceil(rect.x + rect.w)) : img.width;
  const y1 = rect ? Math.min(img.height, Math.ceil(rect.y + rect.h)) : img.height;
  const B = 48;
  const cache = new Map<number, RGB>();
  const skip = (r: number, g: number, b: number) => matches(r, g, b, target, tol);
  let count = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * img.width + x) * 4;
      const r = img.data[i]!, g = img.data[i + 1]!, b = img.data[i + 2]!;
      if (isProtected(r, g, b) || !matches(r, g, b, target, tol)) continue;
      let c: RGB = [255, 255, 255];
      if (fill === "paper") {
        const key = Math.floor(y / B) * 100000 + Math.floor(x / B);
        c = cache.get(key) ?? paperAround(img, Math.floor(x / B) * B + B / 2, Math.floor(y / B) * B + B / 2, B * 2, skip);
        cache.set(key, c);
      }
      fillAt(img, i, c);
      count++;
    }
  }
  return count;
}

/** Without a picked color: clears every light, tinted (non-grey) pixel inside rect. */
export function clearTintInRect(img: Img, rect: Rect, fill: FillMode): number {
  const paper = fill === "paper" ? paperAround(img, Math.round(rect.x + rect.w / 2), Math.round(rect.y + rect.h / 2), Math.max(rect.w, rect.h)) : ([255, 255, 255] as RGB);
  let count = 0;
  for (let y = Math.max(0, Math.floor(rect.y)); y < Math.min(img.height, rect.y + rect.h); y++) {
    for (let x = Math.max(0, Math.floor(rect.x)); x < Math.min(img.width, rect.x + rect.w); x++) {
      const i = (y * img.width + x) * 4;
      const r = img.data[i]!, g = img.data[i + 1]!, b = img.data[i + 2]!;
      if (isProtected(r, g, b)) continue;
      if (Math.max(r, g, b) - Math.min(r, g, b) < 18) continue; // neutral paper/grey
      fillAt(img, i, paper);
      count++;
    }
  }
  return count;
}

/** Brush: replaces non-dark pixels in a circle by the averaged surrounding paper (or white). */
export function brush(img: Img, cx: number, cy: number, radius: number, fill: FillMode, ignoreProtected = false): void {
  const c: RGB = fill === "white" ? [255, 255, 255] : paperAround(img, Math.round(cx), Math.round(cy), Math.round(radius * 3));
  const r2 = radius * radius;
  for (let y = Math.max(0, Math.floor(cy - radius)); y < Math.min(img.height, cy + radius); y++) {
    for (let x = Math.max(0, Math.floor(cx - radius)); x < Math.min(img.width, cx + radius); x++) {
      if ((x - cx) ** 2 + (y - cy) ** 2 > r2) continue;
      const i = (y * img.width + x) * 4;
      if (!ignoreProtected && isProtected(img.data[i]!, img.data[i + 1]!, img.data[i + 2]!)) continue;
      fillAt(img, i, c);
    }
  }
}

/** Solid fill in a rectangle (ignores `isProtected`), for erasing stamps/dark marks or adding opaque redactions. */
export function fillRectArea(img: Img, rect: Rect, fill: FillMode, customRgb?: RGB): number {
  const c: RGB =
    customRgb ??
    (fill === "white"
      ? [255, 255, 255]
      : paperAround(img, Math.round(rect.x + rect.w / 2), Math.round(rect.y + rect.h / 2), Math.max(24, Math.max(rect.w, rect.h))));
  let count = 0;
  for (let y = Math.max(0, Math.floor(rect.y)); y < Math.min(img.height, Math.ceil(rect.y + rect.h)); y++) {
    for (let x = Math.max(0, Math.floor(rect.x)); x < Math.min(img.width, Math.ceil(rect.x + rect.w)); x++) {
      const i = (y * img.width + x) * 4;
      fillAt(img, i, c);
      count++;
    }
  }
  return count;
}

/** Draws text onto an ImageData buffer using an offscreen 2D canvas. */
export function drawTextOnImg(
  img: Img,
  x: number,
  y: number,
  text: string,
  fontSizePx: number,
  colorHex: string,
): void {
  const clean = text.trim();
  if (!clean) return;
  const canvas = document.createElement("canvas");
  canvas.width = img.width;
  canvas.height = img.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0);
  ctx.font = `600 ${Math.max(10, fontSizePx)}px sans-serif`;
  ctx.fillStyle = colorHex;
  ctx.textBaseline = "top";
  const lines = clean.split(/\r?\n/);
  lines.forEach((line, idx) => {
    ctx.fillText(line, x, y + idx * (fontSizePx * 1.25));
  });
  const out = ctx.getImageData(0, 0, img.width, img.height);
  img.data.set(out.data);
}
