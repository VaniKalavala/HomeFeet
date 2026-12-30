// Turn a project brochure (PDF via pdf.js, or a single image) into page pictures, and cut a
// region out of a rendered page. Shared by the listing form (PostProperty) to find listing
// photos and unit details inside a brochure. pdf.js is loaded only when a PDF is opened.

export const BROCHURE_MAX_PAGES = 24;

export type BrochureBox = { x: number; y: number; w: number; h: number }; // all 0..1 of page size

// Open a brochure: count pages and render page i (0-based) to a canvas no larger than `max`.
export const openBrochure = async (
  blob: Blob
): Promise<{ count: number; render: (i: number, max: number) => Promise<HTMLCanvasElement>; close: () => void }> => {
  const head = new Uint8Array(await blob.slice(0, 5).arrayBuffer());
  const isPdf = blob.type === 'application/pdf' || String.fromCharCode(...head) === '%PDF-';
  if (!isPdf) {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.src = url;
    try { await img.decode(); } finally { URL.revokeObjectURL(url); }
    const c = document.createElement('canvas');
    c.width = img.naturalWidth; c.height = img.naturalHeight;
    c.getContext('2d')?.drawImage(img, 0, 0);
    return {
      count: 1,
      render: async (_i, max) => {
        const k = Math.min(1, max / Math.max(c.width, c.height));
        const d = document.createElement('canvas');
        d.width = Math.round(c.width * k); d.height = Math.round(c.height * k);
        d.getContext('2d')?.drawImage(c, 0, 0, d.width, d.height);
        return d;
      },
      close: () => {}
    };
  }
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
  const task = pdfjs.getDocument({ data: new Uint8Array(await blob.arrayBuffer()) });
  const doc = await task.promise;
  return {
    count: Math.min(BROCHURE_MAX_PAGES, doc.numPages),
    render: async (i, max) => {
      const page = await doc.getPage(i + 1);
      const v1 = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: Math.min(4, max / Math.max(v1.width, v1.height)) });
      const c = document.createElement('canvas');
      c.width = Math.round(viewport.width); c.height = Math.round(viewport.height);
      const ctx = c.getContext('2d'); if (!ctx) return c;
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
      await page.render({ canvasContext: ctx, canvas: c, viewport }).promise;
      return c;
    },
    close: () => { task.destroy().catch(() => {}); }
  };
};

// A rendered page as a JPEG data URL, scaled to fit `max` (for sending to the AI).
export const pageJpeg = (c: HTMLCanvasElement, max = 1280): string => {
  const k = Math.min(1, max / Math.max(c.width, c.height));
  const d = document.createElement('canvas');
  d.width = Math.round(c.width * k); d.height = Math.round(c.height * k);
  d.getContext('2d')?.drawImage(c, 0, 0, d.width, d.height);
  return d.toDataURL('image/jpeg', 0.8);
};

// Cut `box` (0..1 of the page) out of a rendered page canvas and return it as a JPEG File.
// A little padding keeps the whole picture even when the box is a touch tight. Returns null if
// the region is too small.
export const cropBoxToFile = async (
  c: HTMLCanvasElement,
  box: BrochureBox,
  name = 'brochure-photo.jpg',
  maxPx = 1920,
  pad = 0.02
): Promise<File | null> => {
  const x0 = Math.max(0, (box.x - pad) * c.width), y0 = Math.max(0, (box.y - pad) * c.height);
  const x1 = Math.min(c.width, (box.x + box.w + pad) * c.width), y1 = Math.min(c.height, (box.y + box.h + pad) * c.height);
  const w = Math.round(x1 - x0), h = Math.round(y1 - y0);
  if (w < 40 || h < 40) return null;
  const k = Math.min(1, maxPx / Math.max(w, h));
  const d = document.createElement('canvas');
  d.width = Math.round(w * k); d.height = Math.round(h * k);
  const dx = d.getContext('2d'); if (!dx) return null;
  dx.fillStyle = '#fff'; dx.fillRect(0, 0, d.width, d.height);
  dx.drawImage(c, x0, y0, w, h, 0, 0, d.width, d.height);
  const blob = await new Promise<Blob | null>((res) => d.toBlob(res, 'image/jpeg', 0.9));
  return blob ? new File([blob], name, { type: 'image/jpeg' }) : null;
};
