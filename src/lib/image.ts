const MAX_INPUT_BYTES = 5 * 1024 * 1024;

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('That image could not be read. Try a PNG or JPG.'));
    img.src = src;
  });
}

/** Centre-crops an uploaded image to `width`×`height` and downsizes it for storage. */
async function fileToCroppedDataUrl(file: File, width: number, height: number): Promise<string> {
  if (!file.type.startsWith('image/')) throw new Error('Choose an image file (PNG, JPG or WebP).');
  if (file.size > MAX_INPUT_BYTES) throw new Error('Images need to be under 5 MB.');
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await loadImage(objectUrl);
    const scale = Math.max(width / img.naturalWidth, height / img.naturalHeight);
    const sw = width / scale;
    const sh = height / scale;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Your browser could not process that image.');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, (img.naturalWidth - sw) / 2, (img.naturalHeight - sh) / 2, sw, sh, 0, 0, width, height);
    return canvas.toDataURL('image/jpeg', width > 600 ? 0.8 : 0.86);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/** Square logo / profile image. */
export const fileToSquareDataUrl = (file: File, size = 320) => fileToCroppedDataUrl(file, size, size);

/** Wide cover photo for a host's public page. */
export const fileToCoverDataUrl = (file: File) => fileToCroppedDataUrl(file, 1280, 560);
