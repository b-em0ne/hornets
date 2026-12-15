// Mobile-only field backgrounds. All share the 1688x780 layout and painted
// goal coordinates used by the mobile camera in render.js.
export const DEFAULT_MAP_ID = 'map1';

export const MOBILE_MAPS = [
  { id: 'map1', name: 'Stadium 1', src: './assets/background-mobile.png' },
  { id: 'map2', name: 'Stadium 2', src: './assets/background-mobile-2.png' },
  { id: 'map3', name: 'Stadium 3', src: './assets/background-mobile-3.png' },
  { id: 'map4', name: 'Stadium 4', src: './assets/background-mobile-4.png' },
  { id: 'map5', name: 'Stadium 5', src: './assets/background-mobile-5.png' },
];

export function resolveMobileMap(id) {
  return MOBILE_MAPS.find((map) => map.id === id) || MOBILE_MAPS[0];
}
