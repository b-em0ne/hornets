// Mobile-only field backgrounds. All share the 1688x780 layout and painted
// goal coordinates used by the mobile camera in render.js.
export const DEFAULT_MAP_ID = 'map1';

export const MOBILE_MAPS = [
  { id: 'map1', name: 'Stadyum 1', src: './assets/background-mobile.png' },
  { id: 'map2', name: 'Stadyum 2', src: './assets/background-mobile-2.jpeg' },
  { id: 'map3', name: 'Stadyum 3', src: './assets/background-mobile-3.png' },
  { id: 'map4', name: 'Stadyum 4', src: './assets/background-mobile-4.png' },
  { id: 'map5', name: 'Stadyum 5', src: './assets/background-mobile-5.png' },
  { id: 'map6', name: 'Stadyum 6', src: './assets/background-mobile-6.png' },
  { id: 'map7', name: 'Stadyum 7', src: './assets/background-mobile-7.png' },
  { id: 'map8', name: 'Stadyum 8', src: './assets/background-mobile-8.png' },
  { id: 'map9', name: 'Stadyum 9', src: './assets/background-mobile-9.png' },
  { id: 'map10', name: 'Stadyum 10', src: './assets/background-mobile-10.png' },
];

export function resolveMobileMap(id) {
  return MOBILE_MAPS.find((map) => map.id === id) || MOBILE_MAPS[0];
}
