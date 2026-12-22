/**
 * Preprocesses a smartphone photo of a nutrition label in-memory on a canvas
 * (downscale to ~1600px, grayscale + contrast stretch) so Tesseract OCR
 * reads small Argentine nutrition tables much more accurately.
 */
export async function preprocessImageForOcr(file: File): Promise<Blob | File> {
  try {
    const bitmap = await createImageBitmap(file);
    const maxDim = 1600;
    const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      bitmap.close();
      return file;
    }

    ctx.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();

    const imageData = ctx.getImageData(0, 0, width, height);
    const data = imageData.data;

    // 1. Convert to luminance grayscale and compute min/max for contrast stretching
    let minL = 255;
    let maxL = 0;
    const lumas = new Uint8Array(width * height);
    for (let i = 0, p = 0; i < data.length; i += 4, p++) {
      const l = Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
      lumas[p] = l;
      if (l < minL) minL = l;
      if (l > maxL) maxL = l;
    }

    const range = Math.max(1, maxL - minL);
    // 2. Apply contrast stretch + mild S-curve sharpening for printed text
    for (let i = 0, p = 0; i < data.length; i += 4, p++) {
      let norm = ((lumas[p] - minL) / range) * 255;
      // Boost contrast around midpoint
      norm = Math.max(0, Math.min(255, (norm - 128) * 1.35 + 128));
      data[i] = norm;
      data[i + 1] = norm;
      data[i + 2] = norm;
      data[i + 3] = 255;
    }
    ctx.putImageData(imageData, 0, 0);

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/png')
    );
    return blob || file;
  } catch {
    return file;
  }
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

  // Count tokens that look like real Spanish/alphanumeric words (>= 3 letters)
  const wordTokens = tokens.filter((t) => /^[a-zA-ZáéíóúüñÁÉÍÓÚÜÑ]{3,}[.,;:()]*$/.test(t));
  const wordRatio = wordTokens.length / tokens.length;

  // Count non-alphanumeric noise symbols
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
