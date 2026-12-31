// Built-in starter templates + the theme list for the Banner & Brochure studio.
// Templates are fractional (0..1) so one banner layout fits every size; brochure
// templates are multi-page A4. Admins add more via the Admin Panel builder.
import { THEMES, BROCHURE_PAGE, type CreativeTemplate, type Layer, type LayerType, type TemplatePage } from './creatives';

export const THEME_LIST: { key: string; label: string; swatch: string }[] = [
  { key: 'teal', label: 'Teal', swatch: THEMES.teal.accent },
  { key: 'darkGold', label: 'Gold on dark', swatch: THEMES.darkGold.accent },
  { key: 'royalBlue', label: 'Royal blue', swatch: THEMES.royalBlue.accent },
  { key: 'emerald', label: 'Emerald', swatch: THEMES.emerald.accent },
  { key: 'sunset', label: 'Sunset', swatch: THEMES.sunset.accent },
  { key: 'magenta', label: 'Magenta', swatch: THEMES.magenta.accent },
  { key: 'crimson', label: 'Crimson', swatch: THEMES.crimson.accent },
  { key: 'indigo', label: 'Indigo', swatch: THEMES.indigo.accent },
  { key: 'forest', label: 'Forest', swatch: THEMES.forest.accent },
  { key: 'ocean', label: 'Ocean', swatch: THEMES.ocean.accent },
  { key: 'plum', label: 'Plum', swatch: THEMES.plum.accent },
  { key: 'charcoal', label: 'Charcoal gold', swatch: THEMES.charcoal.accent },
  { key: 'slate', label: 'Slate', swatch: THEMES.slate.accent },
  { key: 'light', label: 'Light', swatch: THEMES.light.accent },
  { key: 'mint', label: 'Mint', swatch: THEMES.mint.accent },
  { key: 'cream', label: 'Cream', swatch: THEMES.cream.accent }
];

let seq = 0;
const L = (o: Partial<Layer> & { type: LayerType }): Layer => ({ id: `l${++seq}`, x: 0.06, y: 0.06, w: 0.3, h: 0.1, ...o });

// ---- banner layouts (fractional; work across all 4 sizes) ----
const scrimBottom = (): Layer => L({ type: 'shape', label: 'Shade', x: 0, y: 0.3, w: 1, h: 0.7, gradient: true, color: 'rgba(0,0,0,0.88)', radius: 0, z: 1 });
const scrimTop = (): Layer => L({ type: 'shape', label: 'Shade', x: 0, y: 0, w: 1, h: 0.55, gradient: false, color: 'rgba(0,0,0,0.45)', radius: 0, z: 1 });

// Reference style — a clean light layout like the admin "reference banners":
// title + subtitle + a feature row on top, a large project elevation below.
// Builders pick a reference, then recreate it here with their elevation image.
const bannerReference = (): CreativeTemplate => ({
  id: 'b-reference', kind: 'banner', name: 'Reference style (features + elevation)', category: 'Reference', theme: 'cream', source: 'builtin',
  pages: [{ w: 1080, h: 1080, background: { type: 'solid', colors: ['#ffffff'] }, layers: [
    L({ type: 'logo', label: 'Logo', x: 0.06, y: 0.045, w: 0.18, h: 0.08, z: 7 }),
    L({ type: 'field', bind: 'projectName', label: 'Project name', x: 0.08, y: 0.055, w: 0.84, h: 0.1, align: 'center', color: 'text', bold: true, fontScale: 8, z: 6 }),
    L({ type: 'field', bind: 'bhk', label: 'BHK', x: 0.08, y: 0.16, w: 0.84, h: 0.045, align: 'center', color: 'accent', bold: true, fontScale: 3.8, z: 6 }),
    L({ type: 'field', bind: 'highlights', label: 'Features', x: 0.1, y: 0.22, w: 0.8, h: 0.16, color: 'sub', fontScale: 3.2, z: 6 }),
    L({ type: 'photo', label: 'Elevation', x: 0.06, y: 0.42, w: 0.88, h: 0.5, radius: 3, z: 4 }),
    L({ type: 'field', bind: 'price', label: 'Price', x: 0.08, y: 0.855, w: 0.44, h: 0.055, fill: 'chip', color: 'chipText', bold: true, fontScale: 4.2, z: 8 }),
    L({ type: 'field', bind: 'contact', label: 'Contact', x: 0.08, y: 0.925, w: 0.84, h: 0.05, align: 'center', fill: 'accent', color: 'onAccent', fontScale: 3.6, z: 8 })
  ] }]
});

// Promo / marketing style — gradient background, big headline + sub, bullet
// points, a CTA button, a photo on the side. A head start for "offer" posters.
const bannerPromo = (): CreativeTemplate => ({
  id: 'b-promo', kind: 'banner', name: 'Promo (gradient + headline + CTA)', category: 'Promo', theme: 'teal', source: 'builtin',
  pages: [{ w: 1080, h: 1080, background: { type: 'gradient', colors: ['#eaf6f4', '#dbeee9'] }, layers: [
    L({ type: 'logo', label: 'Logo', x: 0.06, y: 0.05, w: 0.18, h: 0.09, z: 7 }),
    L({ type: 'text', text: 'Stop searching for buyers.', label: 'Subheading', x: 0.06, y: 0.2, w: 0.62, h: 0.06, color: 'accent', bold: true, fontScale: 4.4, z: 6 }),
    L({ type: 'text', text: 'Let buyers find you!', label: 'Heading', x: 0.06, y: 0.27, w: 0.62, h: 0.16, color: 'text', bold: true, fontScale: 11, z: 6 }),
    L({ type: 'field', bind: 'projectName', label: 'Project name', x: 0.06, y: 0.46, w: 0.62, h: 0.07, color: 'text', bold: true, fontScale: 5.5, z: 6 }),
    L({ type: 'field', bind: 'highlights', label: 'Points', x: 0.06, y: 0.55, w: 0.56, h: 0.18, color: 'sub', fontScale: 3.4, z: 6 }),
    L({ type: 'text', text: 'LIST NOW!', label: 'CTA button', x: 0.06, y: 0.77, w: 0.36, h: 0.08, align: 'center', color: 'onAccent', fill: 'accent', bold: true, fontScale: 5.5, radius: 4, z: 7 }),
    L({ type: 'photo', label: 'Photo', x: 0.56, y: 0.28, w: 0.4, h: 0.62, radius: 3, z: 4 }),
    L({ type: 'field', bind: 'contact', label: 'Contact', x: 0.06, y: 0.92, w: 0.88, h: 0.05, align: 'center', color: 'sub', fontScale: 3.4, z: 7 })
  ] }]
});

const bannerClassic = (): CreativeTemplate => ({
  id: 'b-classic', kind: 'banner', name: 'Classic (photo + bottom text)', category: 'Photo', theme: 'teal', source: 'builtin',
  pages: [{ w: 1080, h: 1080, background: { type: 'photo' }, layers: [
    scrimBottom(),
    L({ type: 'logo', label: 'Logo', x: 0.05, y: 0.05, w: 0.3, h: 0.12, fill: '#ffffff', z: 5 }),
    L({ type: 'field', bind: 'offer', label: 'Offer', x: 0.5, y: 0.05, w: 0.45, h: 0.08, align: 'right', fill: 'chip', color: 'chipText', bold: true, fontScale: 4.2, z: 5 }),
    L({ type: 'field', bind: 'projectName', label: 'Project name', x: 0.06, y: 0.6, w: 0.88, h: 0.16, color: 'text', bold: true, fontScale: 9, z: 6 }),
    L({ type: 'field', bind: 'locality', label: 'Locality', x: 0.06, y: 0.77, w: 0.88, h: 0.06, color: 'sub', fontScale: 4.5, z: 6 }),
    L({ type: 'field', bind: 'price', label: 'Price', x: 0.06, y: 0.84, w: 0.5, h: 0.075, fill: 'chip', color: 'chipText', bold: true, fontScale: 5, z: 6 }),
    L({ type: 'field', bind: 'bhk', label: 'BHK', x: 0.59, y: 0.84, w: 0.35, h: 0.075, color: 'text', fontScale: 4.6, z: 6 }),
    L({ type: 'field', bind: 'contact', label: 'Contact', x: 0.06, y: 0.925, w: 0.88, h: 0.06, fill: 'accent', color: 'onAccent', fontScale: 4.2, z: 6 })
  ] }]
});

const bannerCenterBand = (): CreativeTemplate => ({
  id: 'b-band', kind: 'banner', name: 'Center band', category: 'Photo', theme: 'darkGold', source: 'builtin',
  pages: [{ w: 1080, h: 1080, background: { type: 'photo' }, layers: [
    L({ type: 'shape', label: 'Shade', x: 0, y: 0, w: 1, h: 1, color: 'rgba(0,0,0,0.35)', z: 1 }),
    L({ type: 'logo', label: 'Logo', x: 0.4, y: 0.06, w: 0.2, h: 0.1, fill: '#ffffff', z: 5 }),
    L({ type: 'shape', label: 'Band', x: 0.08, y: 0.36, w: 0.84, h: 0.3, color: 'rgba(0,0,0,0.55)', radius: 3, z: 2 }),
    L({ type: 'field', bind: 'projectName', label: 'Project name', x: 0.1, y: 0.39, w: 0.8, h: 0.13, align: 'center', color: 'text', bold: true, fontScale: 8, z: 6 }),
    L({ type: 'field', bind: 'locality', label: 'Locality', x: 0.1, y: 0.52, w: 0.8, h: 0.05, align: 'center', color: 'sub', fontScale: 4.2, z: 6 }),
    L({ type: 'field', bind: 'price', label: 'Price', x: 0.3, y: 0.575, w: 0.4, h: 0.06, align: 'center', fill: 'chip', color: 'chipText', bold: true, fontScale: 5, z: 6 }),
    L({ type: 'field', bind: 'contact', label: 'Contact', x: 0.1, y: 0.9, w: 0.8, h: 0.06, align: 'center', color: 'text', fontScale: 4.2, z: 6 })
  ] }]
});

const bannerSplit = (): CreativeTemplate => ({
  id: 'b-split', kind: 'banner', name: 'Split (photo + colour panel)', category: 'Bold', theme: 'royalBlue', source: 'builtin',
  pages: [{ w: 1080, h: 1080, background: { type: 'photo' }, layers: [
    L({ type: 'shape', label: 'Panel', x: 0, y: 0.58, w: 1, h: 0.42, color: 'bg', radius: 0, z: 1 }),
    L({ type: 'logo', label: 'Logo', x: 0.05, y: 0.05, w: 0.3, h: 0.12, fill: '#ffffff', z: 5 }),
    L({ type: 'field', bind: 'offer', label: 'Offer', x: 0.5, y: 0.05, w: 0.45, h: 0.07, align: 'right', fill: 'chip', color: 'chipText', bold: true, fontScale: 4, z: 5 }),
    L({ type: 'field', bind: 'projectName', label: 'Project name', x: 0.06, y: 0.62, w: 0.88, h: 0.13, color: 'text', bold: true, fontScale: 8, z: 6 }),
    L({ type: 'field', bind: 'locality', label: 'Locality', x: 0.06, y: 0.75, w: 0.88, h: 0.05, color: 'sub', fontScale: 4.2, z: 6 }),
    L({ type: 'field', bind: 'bhk', label: 'BHK', x: 0.06, y: 0.81, w: 0.88, h: 0.05, color: 'accent', bold: true, fontScale: 4.6, z: 6 }),
    L({ type: 'field', bind: 'price', label: 'Price', x: 0.06, y: 0.865, w: 0.5, h: 0.07, fill: 'chip', color: 'chipText', bold: true, fontScale: 5, z: 6 }),
    L({ type: 'field', bind: 'contact', label: 'Contact', x: 0.06, y: 0.93, w: 0.88, h: 0.055, color: 'text', fontScale: 4, z: 6 })
  ] }]
});

const bannerMinimalTop = (): CreativeTemplate => ({
  id: 'b-top', kind: 'banner', name: 'Minimal (text at top)', category: 'Photo', theme: 'emerald', source: 'builtin',
  pages: [{ w: 1080, h: 1080, background: { type: 'photo' }, layers: [
    scrimTop(),
    L({ type: 'logo', label: 'Logo', x: 0.05, y: 0.04, w: 0.26, h: 0.1, fill: '#ffffff', z: 5 }),
    L({ type: 'field', bind: 'projectName', label: 'Project name', x: 0.06, y: 0.17, w: 0.88, h: 0.14, color: 'text', bold: true, fontScale: 8.5, z: 6 }),
    L({ type: 'field', bind: 'locality', label: 'Locality', x: 0.06, y: 0.31, w: 0.88, h: 0.05, color: 'sub', fontScale: 4.4, z: 6 }),
    L({ type: 'field', bind: 'price', label: 'Price', x: 0.06, y: 0.37, w: 0.5, h: 0.07, fill: 'chip', color: 'chipText', bold: true, fontScale: 5, z: 6 }),
    L({ type: 'field', bind: 'contact', label: 'Contact', x: 0.06, y: 0.9, w: 0.88, h: 0.06, fill: 'accent', color: 'onAccent', fontScale: 4.2, z: 6 })
  ] }]
});

const bannerPoster = (): CreativeTemplate => ({
  id: 'b-poster', kind: 'banner', name: 'Poster (photo + highlights)', category: 'Print', theme: 'charcoal', source: 'builtin',
  pages: [{ w: 1240, h: 1754, background: { type: 'photo' }, layers: [
    L({ type: 'shape', label: 'Panel', x: 0, y: 0.5, w: 1, h: 0.5, color: 'bg', z: 1 }),
    L({ type: 'logo', label: 'Logo', x: 0.06, y: 0.04, w: 0.3, h: 0.1, fill: '#ffffff', z: 5 }),
    L({ type: 'field', bind: 'projectName', label: 'Project name', x: 0.06, y: 0.54, w: 0.88, h: 0.1, color: 'text', bold: true, fontScale: 8, z: 6 }),
    L({ type: 'field', bind: 'locality', label: 'Locality', x: 0.06, y: 0.635, w: 0.88, h: 0.04, color: 'sub', fontScale: 3.6, z: 6 }),
    L({ type: 'field', bind: 'highlights', label: 'Highlights', x: 0.06, y: 0.69, w: 0.88, h: 0.17, color: 'text', fontScale: 3.4, z: 6 }),
    L({ type: 'field', bind: 'price', label: 'Price', x: 0.06, y: 0.87, w: 0.5, h: 0.05, fill: 'chip', color: 'chipText', bold: true, fontScale: 4.2, z: 6 }),
    L({ type: 'field', bind: 'contact', label: 'Contact', x: 0.06, y: 0.93, w: 0.88, h: 0.045, fill: 'accent', color: 'onAccent', fontScale: 3.4, z: 6 })
  ] }]
});

// ---- brochure pages ----
const footerBar = (y = 0.955): Layer[] => ([
  L({ type: 'shape', label: 'Footer', x: 0, y, w: 1, h: 1 - y, color: 'accent', radius: 0, z: 1 }),
  L({ type: 'field', bind: 'contact', label: 'Footer contact', x: 0.07, y: y + 0.004, w: 0.86, h: 1 - y - 0.008, align: 'center', color: 'onAccent', fontScale: 2.6, z: 6 })
]);
const heading = (text: string): Layer[] => ([
  L({ type: 'text', text, label: 'Heading', x: 0.07, y: 0.05, w: 0.86, h: 0.08, color: 'accent', bold: true, fontScale: 6, z: 6 }),
  L({ type: 'shape', label: 'Rule', x: 0.07, y: 0.13, w: 0.16, h: 0.008, color: 'accent', radius: 0, z: 6 })
]);

const brochureA4 = (bg: TemplatePage['background'], layers: Layer[]): TemplatePage => ({ w: BROCHURE_PAGE.w, h: BROCHURE_PAGE.h, background: bg, layers });

const brochureClassic = (): CreativeTemplate => ({
  id: 'br-classic', kind: 'brochure', name: 'Classic brochure', category: 'Standard', theme: 'teal', source: 'builtin',
  pages: [
    // cover
    brochureA4({ type: 'photo' }, [
      scrimBottom(),
      L({ type: 'logo', label: 'Logo', x: 0.07, y: 0.05, w: 0.3, h: 0.1, fill: '#ffffff', z: 5 }),
      L({ type: 'field', bind: 'projectName', label: 'Project name', x: 0.07, y: 0.66, w: 0.86, h: 0.12, color: 'text', bold: true, fontScale: 8, z: 6 }),
      L({ type: 'field', bind: 'locality', label: 'Locality', x: 0.07, y: 0.79, w: 0.86, h: 0.04, color: 'sub', fontScale: 4, z: 6 }),
      L({ type: 'field', bind: 'price', label: 'Price', x: 0.07, y: 0.84, w: 0.5, h: 0.05, fill: 'chip', color: 'chipText', bold: true, fontScale: 4.2, z: 6 })
    ]),
    // highlights
    brochureA4({ type: 'solid', colors: ['#ffffff'] }, [
      ...heading('Highlights'),
      L({ type: 'field', bind: 'highlights', label: 'Highlights', x: 0.07, y: 0.2, w: 0.86, h: 0.68, color: '#1f2937', fontScale: 4, z: 6 }),
      ...footerBar()
    ]),
    // units
    brochureA4({ type: 'solid', colors: ['#ffffff'] }, [
      ...heading('Unit plans & pricing'),
      L({ type: 'unitsTable', label: 'Units table', x: 0.07, y: 0.2, w: 0.86, h: 0.66, z: 6 }),
      ...footerBar()
    ]),
    // gallery
    brochureA4({ type: 'solid', colors: ['#ffffff'] }, [
      ...heading('Gallery'),
      L({ type: 'photoGrid', label: 'Gallery grid', x: 0.07, y: 0.2, w: 0.86, h: 0.68, z: 6 }),
      ...footerBar()
    ]),
    // contact
    brochureA4({ type: 'solid', colors: [] }, [
      L({ type: 'logo', label: 'Logo', x: 0.37, y: 0.22, w: 0.26, h: 0.14, fill: '#ffffff', z: 5 }),
      L({ type: 'text', text: 'Book a site visit', label: 'CTA', x: 0.1, y: 0.42, w: 0.8, h: 0.08, align: 'center', color: 'text', bold: true, fontScale: 7, z: 6 }),
      L({ type: 'field', bind: 'contact', label: 'Contact', x: 0.1, y: 0.52, w: 0.8, h: 0.06, align: 'center', color: 'accent', bold: true, fontScale: 5.5, z: 6 }),
      L({ type: 'field', bind: 'locality', label: 'Locality', x: 0.1, y: 0.6, w: 0.8, h: 0.05, align: 'center', color: 'sub', fontScale: 4, z: 6 })
    ])
  ]
});

const brochureModern = (): CreativeTemplate => ({
  id: 'br-modern', kind: 'brochure', name: 'Modern brochure', category: 'Bold', theme: 'royalBlue', source: 'builtin',
  pages: [
    brochureA4({ type: 'photo' }, [
      L({ type: 'shape', label: 'Panel', x: 0, y: 0.62, w: 1, h: 0.38, color: 'bg', z: 1 }),
      L({ type: 'logo', label: 'Logo', x: 0.07, y: 0.05, w: 0.3, h: 0.1, fill: '#ffffff', z: 5 }),
      L({ type: 'field', bind: 'projectName', label: 'Project name', x: 0.07, y: 0.66, w: 0.86, h: 0.12, color: 'text', bold: true, fontScale: 8, z: 6 }),
      L({ type: 'field', bind: 'bhk', label: 'BHK', x: 0.07, y: 0.79, w: 0.86, h: 0.05, color: 'accent', bold: true, fontScale: 4.4, z: 6 }),
      L({ type: 'field', bind: 'price', label: 'Price', x: 0.07, y: 0.85, w: 0.5, h: 0.05, fill: 'chip', color: 'chipText', bold: true, fontScale: 4.2, z: 6 })
    ]),
    brochureA4({ type: 'solid', colors: ['#ffffff'] }, [
      ...heading('Highlights & location'),
      L({ type: 'field', bind: 'highlights', label: 'Highlights', x: 0.07, y: 0.2, w: 0.86, h: 0.66, color: '#1f2937', fontScale: 4, z: 6 }),
      ...footerBar()
    ]),
    brochureA4({ type: 'solid', colors: ['#ffffff'] }, [
      ...heading('Unit plans & pricing'),
      L({ type: 'unitsTable', label: 'Units table', x: 0.07, y: 0.2, w: 0.86, h: 0.66, z: 6 }),
      ...footerBar()
    ]),
    brochureA4({ type: 'solid', colors: [] }, [
      L({ type: 'logo', label: 'Logo', x: 0.37, y: 0.24, w: 0.26, h: 0.14, fill: '#ffffff', z: 5 }),
      L({ type: 'text', text: 'Visit us today', label: 'CTA', x: 0.1, y: 0.44, w: 0.8, h: 0.08, align: 'center', color: 'text', bold: true, fontScale: 7, z: 6 }),
      L({ type: 'field', bind: 'contact', label: 'Contact', x: 0.1, y: 0.54, w: 0.8, h: 0.06, align: 'center', color: 'accent', bold: true, fontScale: 5.5, z: 6 })
    ])
  ]
});

// Deep-clone so edits never mutate the shared built-in objects.
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));

export const BUILTIN_TEMPLATES: CreativeTemplate[] = [
  bannerReference(), bannerPromo(), bannerClassic(), bannerCenterBand(), bannerSplit(), bannerMinimalTop(), bannerPoster(),
  brochureClassic(), brochureModern()
];

// The template used when a builder picks a reference banner to recreate.
export const REFERENCE_TEMPLATE_ID = 'b-reference';

export const builtinTemplates = (kind: 'banner' | 'brochure'): CreativeTemplate[] =>
  BUILTIN_TEMPLATES.filter((t) => t.kind === kind).map((t) => clone(t));

export const mergeTemplates = (builtin: CreativeTemplate[], admin: CreativeTemplate[]): CreativeTemplate[] =>
  [...admin.map((t) => ({ ...t, source: 'admin' as const })), ...builtin];

export const cloneTemplate = (t: CreativeTemplate): CreativeTemplate => clone(t);
