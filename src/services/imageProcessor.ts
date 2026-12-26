export interface CornerRadii {
  topLeft: number;
  topRight: number;
  bottomRight: number;
  bottomLeft: number;
}

export interface ImageProcessingOptions {
  width: number;
  height: number;
  format: 'image/png' | 'image/jpeg' | 'image/webp';
  quality: number; // 0.1 to 1.0
  corners: CornerRadii;
  removeTransparency: boolean;
  solidBackgroundColor: string; // hex or rgb
  crop?: {
    x: number;
    y: number;
    width: number;
    height: number;
  };
  fitMode?: 'stretch' | 'fit' | 'cover';
  smoothing?: 'high' | 'medium' | 'low' | 'pixelated';
}

export interface ProcessedImageResult {
  blob: Blob;
  dataUrl: string;
  width: number;
  height: number;
  fileSizeBytes: number;
  format: string;
  hasAlphaChannel?: boolean;
  colorType?: 'RGB' | 'RGBA';
}

// Precomputed CRC-32 lookup table for PNG chunk checksums
const CRC32_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  CRC32_TABLE[n] = c >>> 0;
}

function crc32(bytes: Uint8Array, start = 0, end = bytes.length): number {
  let crc = 0xffffffff;
  for (let i = start; i < end; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function adler32(bytes: Uint8Array): number {
  let a = 1;
  let b = 0;
  const MOD = 65521;
  for (let i = 0; i < bytes.length; i++) {
    a = (a + bytes[i]) % MOD;
    b = (b + a) % MOD;
  }
  return ((b << 16) | a) >>> 0;
}

function writeUint32BE(target: Uint8Array, offset: number, value: number) {
  target[offset] = (value >>> 24) & 0xff;
  target[offset + 1] = (value >>> 16) & 0xff;
  target[offset + 2] = (value >>> 8) & 0xff;
  target[offset + 3] = value & 0xff;
}

function createPngChunk(type: string, data: Uint8Array): Uint8Array {
  const chunk = new Uint8Array(12 + data.length);
  writeUint32BE(chunk, 0, data.length);
  chunk[4] = type.charCodeAt(0);
  chunk[5] = type.charCodeAt(1);
  chunk[6] = type.charCodeAt(2);
  chunk[7] = type.charCodeAt(3);
  chunk.set(data, 8);
  const checksum = crc32(chunk, 4, 8 + data.length);
  writeUint32BE(chunk, 8 + data.length, checksum);
  return chunk;
}

function zlibStoreFallback(raw: Uint8Array): Uint8Array {
  const MAX_BLOCK = 65535;
  const blockCount = Math.max(1, Math.ceil(raw.length / MAX_BLOCK));
  const out = new Uint8Array(2 + raw.length + blockCount * 5 + 4);
  let pos = 0;
  // Standard zlib header (CMF=0x78, FLG=0x01 for no compression / check bits valid)
  out[pos++] = 0x78;
  out[pos++] = 0x01;

  for (let offset = 0; offset < raw.length || (raw.length === 0 && offset === 0); offset += MAX_BLOCK) {
    const end = Math.min(offset + MAX_BLOCK, raw.length);
    const len = end - offset;
    const isFinal = end >= raw.length ? 1 : 0;
    const nlen = (~len) & 0xffff;

    out[pos++] = isFinal;
    out[pos++] = len & 0xff;
    out[pos++] = (len >>> 8) & 0xff;
    out[pos++] = nlen & 0xff;
    out[pos++] = (nlen >>> 8) & 0xff;
    if (len > 0) {
      out.set(raw.subarray(offset, end), pos);
      pos += len;
    }
    if (raw.length === 0) break;
  }

  writeUint32BE(out, pos, adler32(raw));
  return out;
}

async function compressZlib(raw: Uint8Array): Promise<Uint8Array> {
  if (typeof CompressionStream !== 'undefined') {
    try {
      const stream = new Blob([raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer])
        .stream()
        .pipeThrough(new CompressionStream('deflate'));
      const buffer = await new Response(stream).arrayBuffer();
      return new Uint8Array(buffer);
    } catch {
      return zlibStoreFallback(raw);
    }
  }
  return zlibStoreFallback(raw);
}

/**
 * Encodes RGBA pixel data directly into a spec-compliant 24-bit RGB PNG (Color Type 2).
 * Guarantees zero alpha channel bytes and no tRNS chunk (required by Apple App Store Connect).
 */
async function encodeRgbPngBlob(rgba: Uint8ClampedArray, width: number, height: number): Promise<Blob> {
  const stride = 1 + width * 3;
  const rawScanlines = new Uint8Array(stride * height);

  let src = 0;
  for (let y = 0; y < height; y++) {
    let dst = y * stride;
    rawScanlines[dst++] = 0; // Filter type: None
    for (let x = 0; x < width; x++) {
      rawScanlines[dst++] = rgba[src];     // R
      rawScanlines[dst++] = rgba[src + 1]; // G
      rawScanlines[dst++] = rgba[src + 2]; // B
      src += 4; // Skip A completely
    }
  }

  const compressed = await compressZlib(rawScanlines);

  const signature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

  const ihdrData = new Uint8Array(13);
  writeUint32BE(ihdrData, 0, width);
  writeUint32BE(ihdrData, 4, height);
  ihdrData[8] = 8; // Bit depth: 8
  ihdrData[9] = 2; // Color type: 2 (Truecolor RGB — NO alpha channel)
  ihdrData[10] = 0; // Compression: deflate
  ihdrData[11] = 0; // Filter: adaptive
  ihdrData[12] = 0; // Interlace: none

  const ihdr = createPngChunk('IHDR', ihdrData);
  const idat = createPngChunk('IDAT', compressed);
  const iend = createPngChunk('IEND', new Uint8Array(0));

  return new Blob(
    [
      signature.buffer as ArrayBuffer,
      ihdr.buffer as ArrayBuffer,
      idat.buffer as ArrayBuffer,
      iend.buffer as ArrayBuffer,
    ],
    { type: 'image/png' }
  );
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(new Error('Failed to encode image data URL'));
    reader.readAsDataURL(blob);
  });
}

/**
 * Load an image from a File or Data URL
 */
export function loadImage(source: File | string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = (err) => reject(new Error('Failed to load image. File may be corrupt or unsupported.'));

    if (typeof source === 'string') {
      img.src = source;
    } else {
      const reader = new FileReader();
      reader.onload = (e) => {
        img.src = e.target?.result as string;
      };
      reader.onerror = () => reject(new Error('Failed to read file'));
      reader.readAsDataURL(source);
    }
  });
}

/**
 * Draws rounded rectangle path with individual corner radii
 */
export function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radii: CornerRadii
) {
  const { topLeft, topRight, bottomRight, bottomLeft } = radii;

  // Clamp radii so they don't overlap
  const maxRadius = Math.min(width, height) / 2;
  const tl = Math.max(0, Math.min(topLeft, maxRadius));
  const tr = Math.max(0, Math.min(topRight, maxRadius));
  const br = Math.max(0, Math.min(bottomRight, maxRadius));
  const bl = Math.max(0, Math.min(bottomLeft, maxRadius));

  ctx.beginPath();
  ctx.moveTo(x + tl, y);
  ctx.lineTo(x + width - tr, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + tr);
  ctx.lineTo(x + width, y + height - br);
  ctx.quadraticCurveTo(x + width, y + height, x + width - br, y + height);
  ctx.lineTo(x + bl, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - bl);
  ctx.lineTo(x, y + tl);
  ctx.quadraticCurveTo(x, y, x + tl, y);
  ctx.closePath();
}

/**
 * Process image with resizing, cropping, corner radii, background color, alpha stripping, and format encoding
 */
export async function processImage(
  sourceImg: HTMLImageElement,
  options: ImageProcessingOptions
): Promise<ProcessedImageResult> {
  const targetWidth = Math.max(1, Math.round(options.width));
  const targetHeight = Math.max(1, Math.round(options.height));

  const canvas = document.createElement('canvas');
  canvas.width = targetWidth;
  canvas.height = targetHeight;

  const requiresSolidBg = options.removeTransparency || options.format === 'image/jpeg';
  const ctx = canvas.getContext('2d', { alpha: !requiresSolidBg });
  if (!ctx) {
    throw new Error('Canvas 2D context could not be created');
  }

  // Smoothing
  if (options.smoothing === 'pixelated') {
    ctx.imageSmoothingEnabled = false;
  } else {
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = options.smoothing || 'high';
  }

  // 1. Solid background fill BEFORE corner clipping so removing alpha leaves zero transparent corners
  if (requiresSolidBg) {
    ctx.fillStyle = options.solidBackgroundColor || '#ffffff';
    ctx.fillRect(0, 0, targetWidth, targetHeight);
  }

  // 2. Corner Radii Clipping setup
  const hasRoundedCorners =
    options.corners.topLeft > 0 ||
    options.corners.topRight > 0 ||
    options.corners.bottomRight > 0 ||
    options.corners.bottomLeft > 0;

  if (hasRoundedCorners) {
    ctx.save();
    drawRoundedRectPath(ctx, 0, 0, targetWidth, targetHeight, options.corners);
    ctx.clip();
    if (requiresSolidBg) {
      ctx.fillStyle = options.solidBackgroundColor || '#ffffff';
      ctx.fillRect(0, 0, targetWidth, targetHeight);
    }
  }

  // 3. Cropping & Drawing coordinates
  let sx = 0;
  let sy = 0;
  let sw = sourceImg.naturalWidth || sourceImg.width;
  let sh = sourceImg.naturalHeight || sourceImg.height;

  if (options.crop) {
    sx = Math.max(0, options.crop.x);
    sy = Math.max(0, options.crop.y);
    sw = Math.min(options.crop.width, (sourceImg.naturalWidth || sourceImg.width) - sx);
    sh = Math.min(options.crop.height, (sourceImg.naturalHeight || sourceImg.height) - sy);
  }

  const fit = options.fitMode || 'fit';

  if (fit === 'stretch') {
    ctx.drawImage(sourceImg, sx, sy, sw, sh, 0, 0, targetWidth, targetHeight);
  } else if (fit === 'cover') {
    const targetRatio = targetWidth / targetHeight;
    const sourceRatio = sw / sh;
    let renderSw = sw;
    let renderSh = sh;
    let renderSx = sx;
    let renderSy = sy;

    if (sourceRatio > targetRatio) {
      renderSw = sh * targetRatio;
      renderSx = sx + (sw - renderSw) / 2;
    } else {
      renderSh = sw / targetRatio;
      renderSy = sy + (sh - renderSh) / 2;
    }
    ctx.drawImage(sourceImg, renderSx, renderSy, renderSw, renderSh, 0, 0, targetWidth, targetHeight);
  } else {
    // 'fit' (contain)
    const scale = Math.min(targetWidth / sw, targetHeight / sh);
    const renderW = Math.round(sw * scale);
    const renderH = Math.round(sh * scale);
    const renderX = Math.round((targetWidth - renderW) / 2);
    const renderY = Math.round((targetHeight - renderH) / 2);

    ctx.drawImage(sourceImg, sx, sy, sw, sh, renderX, renderY, renderW, renderH);
  }

  if (hasRoundedCorners) {
    ctx.restore();
  }

  // 4. Output encoding
  const mimeType = options.format;
  const quality = (mimeType === 'image/jpeg' || mimeType === 'image/webp') ? options.quality : undefined;

  // For PNG with removeTransparency enabled, encode a true 24-bit RGB PNG (Color Type 2)
  // because browser canvas.toBlob('image/png') often emits RGBA (Color Type 6) even with alpha: false.
  if (mimeType === 'image/png' && options.removeTransparency) {
    const imageData = ctx.getImageData(0, 0, targetWidth, targetHeight);
    const rgbBlob = await encodeRgbPngBlob(imageData.data, targetWidth, targetHeight);
    const dataUrl = await blobToDataUrl(rgbBlob);
    return {
      blob: rgbBlob,
      dataUrl,
      width: targetWidth,
      height: targetHeight,
      fileSizeBytes: rgbBlob.size,
      format: mimeType,
      hasAlphaChannel: false,
      colorType: 'RGB',
    };
  }

  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error('Failed to create image blob'));
          return;
        }
        const dataUrl = canvas.toDataURL(mimeType, quality);
        resolve({
          blob,
          dataUrl,
          width: targetWidth,
          height: targetHeight,
          fileSizeBytes: blob.size,
          format: mimeType,
          hasAlphaChannel: mimeType === 'image/jpeg' ? false : !options.removeTransparency,
          colorType: (mimeType === 'image/jpeg' || options.removeTransparency) ? 'RGB' : 'RGBA',
        });
      },
      mimeType,
      quality
    );
  });
}

/**
 * Format bytes into human readable string (KB, MB)
 */
export function formatBytes(bytes: number, decimals = 1): string {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const dm = decimals < 0 ? 0 : decimals;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(dm)) + ' ' + sizes[i];
}

/**
 * Trigger browser file download
 */
export function triggerDownload(urlOrBlob: string | Blob, filename: string) {
  const link = document.createElement('a');
  let objectUrl = '';
  if (typeof urlOrBlob === 'string') {
    link.href = urlOrBlob;
  } else {
    objectUrl = URL.createObjectURL(urlOrBlob);
    link.href = objectUrl;
  }
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  if (objectUrl) {
    URL.revokeObjectURL(objectUrl);
  }
}
