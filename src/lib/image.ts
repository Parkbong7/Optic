// The shop logo is kept inside the company settings record, so it is made small first.

const MAX_SIDE = 480;
/** Longest data URL kept as PNG. A bigger one (a photo, not a drawing) is saved as JPG instead. */
const MAX_PNG = 150_000;

/** Shrinks an image file to logo size and returns it as a data URL. Throws if it is not a readable image. */
export async function logoDataUrl(file: File): Promise<string> {
  const src = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = src;
    await img.decode();
    const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const ctx = canvas.getContext('2d')!;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const png = canvas.toDataURL('image/png');
    if (png.length <= MAX_PNG) return png;
    // JPG has no transparency: put white behind the picture.
    ctx.globalCompositeOperation = 'destination-over';
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.85);
  } finally {
    URL.revokeObjectURL(src);
  }
}

/** Longest reminder picture kept: it sits in the WhatsApp settings record, which every device loads. */
const MAX_PICTURE = 400_000;

/** Makes a picture small enough for the settings and returns it as a JPG data URL, the format WhatsApp takes. Throws if it is not readable. */
export async function pictureDataUrl(file: File): Promise<string> {
  const src = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = src;
    await img.decode();
    for (const [side, quality] of [[1200, 0.85], [1000, 0.75], [800, 0.7], [600, 0.6]] as const) {
      const k = Math.min(1, side / Math.max(img.naturalWidth, img.naturalHeight));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.naturalWidth * k));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * k));
      const ctx = canvas.getContext('2d')!;
      ctx.imageSmoothingQuality = 'high';
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const url = canvas.toDataURL('image/jpeg', quality);
      if (url.length <= MAX_PICTURE) return url;
    }
    throw new Error('Picture too large');
  } finally {
    URL.revokeObjectURL(src);
  }
}

/** The logo as a JPG on white, for a PDF. Null when there is none or it cannot be read: the bill then goes without it. */
export async function logoJpeg(url: string): Promise<{ bytes: Uint8Array; width: number; height: number } | null> {
  if (!url) return null;
  try {
    const img = new Image();
    // Logos saved before they were kept in the settings are files on another address.
    if (!url.startsWith('data:')) img.crossOrigin = 'anonymous';
    img.src = url;
    await img.decode();
    const k = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    const width = (canvas.width = Math.max(1, Math.round(img.naturalWidth * k)));
    const height = (canvas.height = Math.max(1, Math.round(img.naturalHeight * k)));
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);
    const data = atob(canvas.toDataURL('image/jpeg', 0.92).split(',')[1]!);
    return { bytes: Uint8Array.from(data, (c) => c.charCodeAt(0)), width, height };
  } catch {
    return null;
  }
}
