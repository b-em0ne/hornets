// Head cosmetics: loaded from assets/heads/heads.json. Cosmetic only.
export const DEFAULT_HEAD_ID = 'metin';

const FALLBACK_HEADS = [
  { id: 'metin', name: 'Metin', image: 'metin.png', scale: 1, offset: { x: 0, y: 0 } },
  { id: 'emre', name: 'Emre', image: 'emre.png', scale: 1, offset: { x: 0, y: 0 } },
  { id: 'ramazan', name: 'Ramazan', image: 'ramazan.png', scale: 1, offset: { x: 0, y: 0 } },
  { id: 'mucahit', name: 'Mücahit', image: 'mucahit.png', scale: 1, offset: { x: 0, y: 0 } },
  { id: 'caner', name: 'Caner', image: 'caner.png', scale: 1, offset: { x: 0, y: 0 } },
  { id: 'korkut', name: 'Korkut', image: 'korkut.png', scale: 1, offset: { x: 0, y: 0 } },
  { id: 'omer', name: 'Ömer', image: 'omer.png', scale: 1, offset: { x: 0, y: 0 } },
  { id: 'semih', name: 'Semih', image: 'semih.png', scale: 1, offset: { x: 0, y: 0 } },
  { id: 'abbas', name: 'Abbas', image: 'abbas.png', scale: 1, offset: { x: 0, y: 0 } },
  { id: 'behlul', name: 'Behlül', image: 'behlul.png', scale: 1, offset: { x: 0, y: 0 } },
  { id: 'huseyin', name: 'Hüseyin', image: 'huseyin.png', scale: 1, offset: { x: 0, y: 0 } },
  { id: 'sancak', name: 'Sancak', image: 'sancak.png', scale: 1, offset: { x: 0, y: 0 } },
  { id: 'hamit', name: 'Hamit', image: 'hamit.png', scale: 1, offset: { x: 0, y: 0 } },
  { id: 'burak', name: 'Burak', image: 'burak.png', scale: 1, offset: { x: 0, y: 0 } },
  { id: 'gulek', name: 'Gülek', image: 'gulek.png', scale: 1, offset: { x: 0, y: 0 } },
];

function normalizeHead(raw, baseUrl) {
  if (!raw || typeof raw.id !== 'string' || !raw.id) return null;
  const offset = raw.offset || {};
  return {
    id: raw.id,
    name: typeof raw.name === 'string' && raw.name ? raw.name : raw.id,
    imageUrl: new URL(raw.image || `${raw.id}.png`, baseUrl).href,
    scale: Number.isFinite(raw.scale) && raw.scale > 0 ? raw.scale : 1,
    offset: {
      x: Number.isFinite(offset.x) ? offset.x : 0,
      y: Number.isFinite(offset.y) ? offset.y : 0,
    },
  };
}

export async function loadHeads(url = './assets/heads/heads.json') {
  const baseUrl = new URL('./', new URL(url, document.baseURI));
  try {
    const response = await fetch(url, { cache: 'no-store' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    const rows = Array.isArray(data) ? data : Array.isArray(data?.heads) ? data.heads : [];
    const list = rows.map((raw) => normalizeHead(raw, baseUrl)).filter(Boolean);
    if (list.length) return list;
  } catch (error) {
    console.warn('[hornets] heads.json failed to load, using fallback heads', error);
  }
  return FALLBACK_HEADS.map((raw) => normalizeHead(raw, baseUrl));
}

export function resolveHead(heads, id) {
  return (
    heads.find((head) => head.id === id) ||
    heads.find((head) => head.id === DEFAULT_HEAD_ID) ||
    heads[0] ||
    null
  );
}
