// Loads QR-code images for every 'qr' layer in a template, from the (user-approved)
// free QR image service. Keyed by the data each code encodes; cached so a code is
// fetched once. crossOrigin 'anonymous' keeps the export canvas untainted.
import { useEffect, useMemo, useRef, useState } from 'react';
import { qrDataFor, qrImageUrl, type CreativeTemplate, type CreativeData } from './creatives';

export function useQrImages(
  template: (CreativeTemplate & { id?: string }) | null,
  data: CreativeData,
  onLoaded?: () => void
): Record<string, HTMLImageElement | null> {
  const [imgs, setImgs] = useState<Record<string, HTMLImageElement | null>>({});
  const ref = useRef(imgs); ref.current = imgs;

  const keys = useMemo(() => {
    if (!template) return [] as string[];
    const s = new Set<string>();
    template.pages.forEach((p) => p.layers.forEach((l) => {
      if (l.type === 'qr') { const k = qrDataFor(l, data); if (k) s.add(k); }
    }));
    return [...s];
  }, [template, data]);
  const keyStr = keys.join('|');

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const next = { ...ref.current }; let changed = false;
      for (const k of keys) {
        if (k in next) continue;
        try {
          const img = new Image(); img.crossOrigin = 'anonymous'; img.src = qrImageUrl(k);
          await img.decode();
          if (cancelled) return;
          next[k] = img; changed = true;
        } catch { next[k] = null; changed = true; }
      }
      if (!cancelled && changed) { setImgs(next); onLoaded?.(); }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keyStr]);

  return imgs;
}
