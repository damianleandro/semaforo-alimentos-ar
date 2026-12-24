import type { SelloLey27642 } from '../types';

export type DocumentFilterMode = 'scanner' | 'contrast' | 'original';

export interface CropMargins {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface ImageQualityReport {
  sharpness: number; // higher = sharper (Laplacian variance)
  glareRatio: number; // 0..1 fraction of clipped white pixels
  meanBrightness: number; // 0..255
  status: 'ok' | 'aviso' | 'mala';
  tips: string[];
}

export interface EnhancedDocumentResult {
  blob: Blob;
  dataUrl: string;
  width: number;
  height: number;
  quality: ImageQualityReport;
}

/**
 * Estimates image sharpness (Laplacian variance), glare/reflection ratio, and
 * overall brightness on a small sample canvas so users get immediate guidance
 * about lighting, glare, or shake before running OCR.
 */
export function analyzeCanvasQuality(canvas: HTMLCanvasElement): ImageQualityReport {
  const sampleMax = 320;
  const scale = Math.min(1, sampleMax / Math.max(canvas.width || 1, canvas.height || 1));
  const w = Math.max(16, Math.round((canvas.width || 1) * scale));
  const h = Math.max(16, Math.round((canvas.height || 1) * scale));

  const tmp = document.createElement('canvas');
  tmp.width = w;
  tmp.height = h;
  const ctx = tmp.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    return { sharpness: 100, glareRatio: 0, meanBrightness: 128, status: 'ok', tips: [] };
  }

  ctx.drawImage(canvas, 0, 0, w, h);
  const { data } = ctx.getImageData(0, 0, w, h);
  const lumas = new Float32Array(w * h);

  let sum = 0;
  let glarePixels = 0;
  for (let i = 0, p = 0; i < data.length; i += 4, p++) {
    const l = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    lumas[p] = l;
    sum += l;
    if (l >= 246) glarePixels += 1;
  }

  const total = w * h;
  const meanBrightness = sum / total;
  const glareRatio = glarePixels / total;

  // 4-neighbor Laplacian variance (focus/sharpness score)
  let lapSum = 0;
  let lapSqSum = 0;
  let count = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const idx = y * w + x;
      const lap =
        lumas[idx - 1] +
        lumas[idx + 1] +
        lumas[idx - w] +
        lumas[idx + w] -
        4 * lumas[idx];
      lapSum += lap;
      lapSqSum += lap * lap;
      count += 1;
    }
  }
  const lapMean = count > 0 ? lapSum / count : 0;
  const sharpness = count > 0 ? lapSqSum / count - lapMean * lapMean : 0;

  const tips: string[] = [];
  let status: 'ok' | 'aviso' | 'mala' = 'ok';

  if (meanBrightness < 68) {
    tips.push('Hay poca luz: prendé la linterna o acercate a una lámpara.');
    status = 'aviso';
  }
  if (glareRatio > 0.16) {
    tips.push('Se ve mucho brillo/reflejo en el envase: incliná apenas el paquete.');
    status = glareRatio > 0.28 ? 'mala' : 'aviso';
  }
  if (sharpness < 85) {
    tips.push('La imagen se ve algo borrosa o movida: apoyá el codo o acercate un poco más.');
    status = sharpness < 42 ? 'mala' : status === 'mala' ? 'mala' : 'aviso';
  }

  return {
    sharpness: Math.round(sharpness),
    glareRatio: Math.round(glareRatio * 1000) / 1000,
    meanBrightness: Math.round(meanBrightness),
    status,
    tips
  };
}

/**
 * Draws a Blob/File/Canvas into a cropped & rotated working canvas.
 */
async function loadToWorkingCanvas(
  source: Blob | File | HTMLCanvasElement,
  rotation: 0 | 90 | 180 | 270 = 0,
  crop: CropMargins = { top: 0, right: 0, bottom: 0, left: 0 },
  maxDim = 1600
): Promise<HTMLCanvasElement> {
  let imgW = 0;
  let imgH = 0;
  let drawable: CanvasImageSource;
  let closeFn: (() => void) | null = null;

  if (source instanceof HTMLCanvasElement) {
    imgW = source.width;
    imgH = source.height;
    drawable = source;
  } else {
    const bitmap = await createImageBitmap(source);
    imgW = bitmap.width;
    imgH = bitmap.height;
    drawable = bitmap;
    closeFn = () => bitmap.close();
  }

  try {
    // 1. Apply crop margins on source
    const sx = Math.round(imgW * Math.max(0, Math.min(0.4, crop.left)));
    const sy = Math.round(imgH * Math.max(0, Math.min(0.4, crop.top)));
    const sw = Math.max(16, Math.round(imgW * (1 - crop.left - crop.right)));
    const sh = Math.max(16, Math.round(imgH * (1 - crop.top - crop.bottom)));

    const rotatedSwap = rotation === 90 || rotation === 270;
    const outRawW = rotatedSwap ? sh : sw;
    const outRawH = rotatedSwap ? sw : sh;
    const scale = Math.min(1, maxDim / Math.max(outRawW, outRawH));
    const dw = Math.max(16, Math.round(sw * scale));
    const dh = Math.max(16, Math.round(sh * scale));

    const canvas = document.createElement('canvas');
    canvas.width = rotatedSwap ? dh : dw;
    canvas.height = rotatedSwap ? dw : dh;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return canvas;

    ctx.save();
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.rotate((rotation * Math.PI) / 180);
    ctx.drawImage(drawable, sx, sy, sw, sh, -dw / 2, -dh / 2, dw, dh);
    ctx.restore();
    return canvas;
  } finally {
    closeFn?.();
  }
}

/**
 * Computes a smooth local illumination map by downsampling to ~40px and
 * upsampling back with bilinear smoothing. Dividing pixel luminance by this map
 * removes shadows, lamp glare, and uneven supermarket lighting ("document scan").
 */
function flattenIllumination(lumas: Float32Array, width: number, height: number): Float32Array {
  const smallW = Math.max(8, Math.min(44, Math.round(width / 28)));
  const smallH = Math.max(8, Math.min(44, Math.round(height / 28)));

  const smallCanvas = document.createElement('canvas');
  smallCanvas.width = smallW;
  smallCanvas.height = smallH;
  const sCtx = smallCanvas.getContext('2d', { willReadFrequently: true });

  const fullCanvas = document.createElement('canvas');
  fullCanvas.width = width;
  fullCanvas.height = height;
  const fCtx = fullCanvas.getContext('2d', { willReadFrequently: true });

  if (!sCtx || !fCtx) return lumas;

  const fullImg = fCtx.createImageData(width, height);
  for (let i = 0, p = 0; i < fullImg.data.length; i += 4, p++) {
    const v = lumas[p];
    fullImg.data[i] = v;
    fullImg.data[i + 1] = v;
    fullImg.data[i + 2] = v;
    fullImg.data[i + 3] = 255;
  }
  fCtx.putImageData(fullImg, 0, 0);

  // Downsample strongly to estimate local background lighting
  sCtx.imageSmoothingEnabled = true;
  sCtx.drawImage(fullCanvas, 0, 0, smallW, smallH);

  // Upsample smoothly back to full resolution
  fCtx.imageSmoothingEnabled = true;
  fCtx.clearRect(0, 0, width, height);
  fCtx.drawImage(smallCanvas, 0, 0, width, height);
  const bgData = fCtx.getImageData(0, 0, width, height).data;

  const out = new Float32Array(width * height);
  for (let i = 0, p = 0; i < bgData.length; i += 4, p++) {
    const bg = Math.max(36, bgData[i]);
    const normalized = (lumas[p] / bg) * 232;
    out[p] = normalized > 255 ? 255 : normalized < 0 ? 0 : normalized;
  }
  return out;
}

/**
 * Fast integral-image adaptive thresholding (Bradley-Roth / document scanner B/W).
 * Turns dim/glary nutrition tables into crisp black text on pure white paper.
 */
function applyAdaptiveThreshold(lumas: Float32Array, width: number, height: number): Uint8ClampedArray {
  const integral = new Float64Array((width + 1) * (height + 1));
  for (let y = 0; y < height; y++) {
    let rowSum = 0;
    const rowOff = (y + 1) * (width + 1);
    const prevOff = y * (width + 1);
    const lumaRow = y * width;
    for (let x = 0; x < width; x++) {
      rowSum += lumas[lumaRow + x];
      integral[rowOff + x + 1] = integral[prevOff + x + 1] + rowSum;
    }
  }

  const radius = Math.max(10, Math.min(28, Math.round(Math.min(width, height) / 34)));
  const out = new Uint8ClampedArray(width * height);
  const tBias = 0.87; // slightly conservative so thin table digits stay crisp

  for (let y = 0; y < height; y++) {
    const y0 = Math.max(0, y - radius);
    const y1 = Math.min(height - 1, y + radius);
    const row0 = y0 * (width + 1);
    const row1 = (y1 + 1) * (width + 1);
    for (let x = 0; x < width; x++) {
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(width - 1, x + radius);
      const area = (x1 - x0 + 1) * (y1 - y0 + 1);
      const sum =
        integral[row1 + x1 + 1] -
        integral[row0 + x1 + 1] -
        integral[row1 + x0] +
        integral[row0 + x0];
      const localMean = sum / area;
      const val = lumas[y * width + x];
      out[y * width + x] = val < localMean * tBias ? 16 : 252;
    }
  }
  return out;
}

/**
 * Full document-scanner enhancement pipeline for nutrition tables & labels.
 * Works 100% locally in-memory on canvas.
 */
export async function enhanceDocumentImage(
  source: Blob | File | HTMLCanvasElement,
  options: {
    mode?: DocumentFilterMode;
    rotation?: 0 | 90 | 180 | 270;
    crop?: CropMargins;
    maxDim?: number;
  } = {}
): Promise<EnhancedDocumentResult> {
  const mode = options.mode ?? 'scanner';
  const rotation = options.rotation ?? 0;
  const crop = options.crop ?? { top: 0, right: 0, bottom: 0, left: 0 };
  const maxDim = options.maxDim ?? 1600;

  const canvas = await loadToWorkingCanvas(source, rotation, crop, maxDim);
  const quality = analyzeCanvasQuality(canvas);

  if (mode !== 'original') {
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (ctx) {
      const { width, height } = canvas;
      const imgData = ctx.getImageData(0, 0, width, height);
      const data = imgData.data;
      const lumas = new Float32Array(width * height);

      for (let i = 0, p = 0; i < data.length; i += 4, p++) {
        lumas[p] = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      }

      const flattened = flattenIllumination(lumas, width, height);

      if (mode === 'scanner') {
        const bw = applyAdaptiveThreshold(flattened, width, height);
        for (let i = 0, p = 0; i < data.length; i += 4, p++) {
          const v = bw[p];
          data[i] = v;
          data[i + 1] = v;
          data[i + 2] = v;
          data[i + 3] = 255;
        }
      } else {
        // High-contrast flattened grayscale (preserves anti-aliasing on glossy wrappers)
        for (let i = 0, p = 0; i < data.length; i += 4, p++) {
          let v = (flattened[p] - 128) * 1.45 + 128;
          if (v < 0) v = 0;
          if (v > 255) v = 255;
          data[i] = v;
          data[i + 1] = v;
          data[i + 2] = v;
          data[i + 3] = 255;
        }
      }

      ctx.putImageData(imgData, 0, 0);
    }
  }

  const blob =
    (await new Promise<Blob | null>((resolve) => canvas.toBlob((b) => resolve(b), 'image/png'))) ||
    new Blob();
  const dataUrl = canvas.toDataURL('image/png');

  return {
    blob,
    dataUrl,
    width: canvas.width,
    height: canvas.height,
    quality
  };
}

/**
 * Legacy helper kept for compatibility: applies high-contrast illumination flattening.
 */
export async function preprocessImageForOcr(file: File): Promise<Blob | File> {
  try {
    const res = await enhanceDocumentImage(file, { mode: 'contrast', maxDim: 1600 });
    return res.blob.size > 0 ? res.blob : file;
  } catch {
    return file;
  }
}

/**
 * Generates inverted (black-on-white) OCR candidates optimized for Argentine
 * Ley N.° 27.642 black octagons and precautionary rectangles ("EXCESO EN...").
 * Returns the full inverted scan plus up to 4 localized dark-region crops.
 */
export async function prepareSealScanImages(
  source: Blob | File | HTMLCanvasElement,
  rotation: 0 | 90 | 180 | 270 = 0,
  crop: CropMargins = { top: 0, right: 0, bottom: 0, left: 0 }
): Promise<{
  fullInverted: Blob;
  sealCrops: Blob[];
  previewDataUrl: string;
  quality: ImageQualityReport;
}> {
  const workCanvas = await loadToWorkingCanvas(source, rotation, crop, 1500);
  const quality = analyzeCanvasQuality(workCanvas);
  const w = workCanvas.width;
  const h = workCanvas.height;
  const ctx = workCanvas.getContext('2d', { willReadFrequently: true });

  const fallbackBlob =
    (await new Promise<Blob | null>((resolve) => workCanvas.toBlob((b) => resolve(b), 'image/png'))) ||
    new Blob();

  if (!ctx) {
    return {
      fullInverted: fallbackBlob,
      sealCrops: [],
      previewDataUrl: workCanvas.toDataURL('image/png'),
      quality
    };
  }

  const origData = ctx.getImageData(0, 0, w, h);
  const previewDataUrl = workCanvas.toDataURL('image/jpeg', 0.86);

  // 1. Create inverted high-contrast full canvas (white text inside black octagons -> black on white)
  const invCanvas = document.createElement('canvas');
  invCanvas.width = w;
  invCanvas.height = h;
  const invCtx = invCanvas.getContext('2d', { willReadFrequently: true })!;
  const invImg = invCtx.createImageData(w, h);
  const lumas = new Float32Array(w * h);

  for (let i = 0, p = 0; i < origData.data.length; i += 4, p++) {
    const l = 0.299 * origData.data[i] + 0.587 * origData.data[i + 1] + 0.114 * origData.data[i + 2];
    lumas[p] = l;
    // Invert so dark seal bg becomes white, bright white letters become crisp black
    const inv = 255 - l;
    let v = (inv - 155) * 2.1 + 128;
    if (v < 0) v = 0;
    if (v > 255) v = 255;
    invImg.data[i] = v;
    invImg.data[i + 1] = v;
    invImg.data[i + 2] = v;
    invImg.data[i + 3] = 255;
  }
  invCtx.putImageData(invImg, 0, 0);

  const fullInverted =
    (await new Promise<Blob | null>((resolve) => invCanvas.toBlob((b) => resolve(b), 'image/png'))) ||
    fallbackBlob;

  // 2. Locate dark connected seal regions on a coarse grid (e.g. black octagons on colored packaging)
  const gridCols = 48;
  const gridRows = Math.max(24, Math.round((h / Math.max(1, w)) * gridCols));
  const cellW = w / gridCols;
  const cellH = h / gridRows;
  const darkMask = new Uint8Array(gridCols * gridRows);

  for (let gy = 0; gy < gridRows; gy++) {
    for (let gx = 0; gx < gridCols; gx++) {
      const sx = Math.floor(gx * cellW);
      const sy = Math.floor(gy * cellH);
      const ex = Math.min(w, Math.floor((gx + 1) * cellW));
      const ey = Math.min(h, Math.floor((gy + 1) * cellH));
      let darkCount = 0;
      let cellTotal = 0;
      for (let y = sy; y < ey; y += 2) {
        const row = y * w;
        for (let x = sx; x < ex; x += 2) {
          cellTotal += 1;
          if (lumas[row + x] < 78) darkCount += 1;
        }
      }
      if (cellTotal > 0 && darkCount / cellTotal > 0.42) {
        darkMask[gy * gridCols + gx] = 1;
      }
    }
  }

  // BFS connected components
  const visited = new Uint8Array(gridCols * gridRows);
  const boxes: Array<{ x0: number; y0: number; x1: number; y1: number; area: number }> = [];

  for (let gy = 0; gy < gridRows; gy++) {
    for (let gx = 0; gx < gridCols; gx++) {
      const start = gy * gridCols + gx;
      if (!darkMask[start] || visited[start]) continue;
      const queue = [start];
      visited[start] = 1;
      let minX = gx, maxX = gx, minY = gy, maxY = gy, area = 0;

      while (queue.length > 0) {
        const cur = queue.pop()!;
        const cx = cur % gridCols;
        const cy = Math.floor(cur / gridCols);
        area += 1;
        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;

        const neighbors = [
          [cx - 1, cy],
          [cx + 1, cy],
          [cx, cy - 1],
          [cx, cy + 1]
        ];
        for (const [nx, ny] of neighbors) {
          if (nx < 0 || ny < 0 || nx >= gridCols || ny >= gridRows) continue;
          const nIdx = ny * gridCols + nx;
          if (darkMask[nIdx] && !visited[nIdx]) {
            visited[nIdx] = 1;
            queue.push(nIdx);
          }
        }
      }

      const bw = maxX - minX + 1;
      const bh = maxY - minY + 1;
      const totalCells = gridCols * gridRows;
      // Keep seal-sized dark blobs (ignore tiny specks and giant dark table backgrounds)
      if (area >= 8 && area <= totalCells * 0.48 && bw >= 3 && bh >= 2) {
        boxes.push({
          x0: Math.max(0, Math.floor((minX - 1) * cellW)),
          y0: Math.max(0, Math.floor((minY - 1) * cellH)),
          x1: Math.min(w, Math.ceil((maxX + 2) * cellW)),
          y1: Math.min(h, Math.ceil((maxY + 2) * cellH)),
          area
        });
      }
    }
  }

  boxes.sort((a, b) => b.area - a.area);
  const sealCrops: Blob[] = [];
  for (const box of boxes.slice(0, 4)) {
    const bw = box.x1 - box.x0;
    const bh = box.y1 - box.y0;
    if (bw < 24 || bh < 24) continue;
    const upscale = Math.min(2.2, 720 / Math.max(bw, bh));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(bw * upscale));
    c.height = Math.max(1, Math.round(bh * upscale));
    const cCtx = c.getContext('2d');
    if (!cCtx) continue;
    cCtx.imageSmoothingEnabled = true;
    cCtx.drawImage(invCanvas, box.x0, box.y0, bw, bh, 0, 0, c.width, c.height);
    const blob = await new Promise<Blob | null>((resolve) => c.toBlob((b) => resolve(b), 'image/png'));
    if (blob) sealCrops.push(blob);
  }

  return { fullInverted, sealCrops, previewDataUrl, quality };
}

/**
 * Typo-tolerant detector for Argentine Ley N.° 27.642 black octagons and
 * precautionary rectangles from OCR text (handles common white-on-black OCR errors).
 */
export function detectSellosFuzzy(rawText: string): SelloLey27642[] {
  const norm = rawText
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/0/g, 'o')
    .replace(/1/g, 'i')
    .replace(/[^a-z\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!norm) return [];

  // Strip negated claims so "sin sellos / no contiene edulcorantes" don't false-trigger
  const safe = norm
    .replace(/\b(?:sin|no\s+contiene|libre\s+de)\s+(?:exceso\s+en\s+)?(?:sodio|azucar(?:es)?|grasas?\s+saturadas?|grasas?\s+totales?|calorias?|edulcorantes?|cafeina)\b/g, ' ');

  const found = new Set<SelloLey27642>();

  if (/\b(?:exceso|exces[ao]|xceso)\s+(?:en\s+)?(?:sodio|sodlo|sodi[ao])\b/.test(safe) || (/\bexceso\b/.test(safe) && /\bsodio\b/.test(safe))) {
    found.add('EXCESO_SODIO');
  }
  if (/\b(?:exceso|exces[ao]|xceso)\s+(?:en\s+)?azucar[a-z]{0,3}\b/.test(safe) || /\bazucar(?:es|cs|as)\b/.test(safe)) {
    found.add('EXCESO_AZUCARES');
  }
  if (/\bgrasas?\s+satura[do]as?\b/.test(safe) || /\bsaturadas?\b/.test(safe) && /\b(?:exceso|grasa)/.test(safe)) {
    found.add('EXCESO_GRASAS_SATURADAS');
  }
  if (/\bgrasas?\s+totales?\b/.test(safe) || (/\btotales?\b/.test(safe) && /\b(?:exceso|grasa)/.test(safe))) {
    found.add('EXCESO_GRASAS_TOTALES');
  }
  if (/\b(?:exceso|exces[ao]|xceso)\s+(?:en\s+)?calori[a-z]{1,3}\b/.test(safe) || (/\bexceso\b/.test(safe) && /\bcalorias?\b/.test(safe))) {
    found.add('EXCESO_CALORIAS');
  }
  if (/\bedulcorant[a-z]{1,3}\b/.test(safe)) {
    found.add('CONTIENE_EDULCORANTES');
  }
  if (/\bcafein[a-z]{1,2}\b/.test(safe)) {
    found.add('CONTIENE_CAFEINA');
  }

  return Array.from(found);
}

/**
 * Evaluates whether raw OCR text is readable prose vs. blurry/glare gibberish
 * (like "q pro — nl __ - == O E q"). Prevents dumping garbage into form fields.
 */
export function isReadableOcrText(rawText: string, confidence: number): boolean {
  const cleaned = rawText.replace(/\s+/g, ' ').trim();
  if (cleaned.length < 12) return false;

  const tokens = cleaned.split(' ').filter(Boolean);
  if (tokens.length === 0) return false;

  const wordTokens = tokens.filter((t) => /^[a-zA-ZáéíóúüñÁÉÍÓÚÜÑ]{3,}[.,;:()]*$/.test(t));
  const wordRatio = wordTokens.length / tokens.length;

  const noiseChars = (cleaned.match(/[^a-zA-Z0-9áéíóúüñÁÉÍÓÚÜÑ\s.,:;()%/-]/g) || []).length;
  const noiseRatio = noiseChars / cleaned.length;

  if (noiseRatio > 0.12) return false;
  if (confidence < 45 && wordRatio < 0.45) return false;
  if (wordTokens.length < 3 || wordRatio < 0.32) return false;

  return true;
}

/**
 * Cleans up minor OCR line breaks/noise while keeping readable ingredient text.
 */
export function sanitizeReadableOcrText(rawText: string): string {
  return rawText
    .replace(/[|_~=<>]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}
