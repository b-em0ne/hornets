import { DEFAULT_MAP_ID, MOBILE_MAPS, resolveMobileMap } from '../src/maps.js';
import { test, assert, assertEqual } from './harness.js';

test('mobile map catalog lists 10 unique stadiums and resolves fallbacks', () => {
  assertEqual(
    MOBILE_MAPS.map((map) => map.id),
    ['map1', 'map2', 'map3', 'map4', 'map5', 'map6', 'map7', 'map8', 'map9', 'map10'],
  );
  assertEqual(
    MOBILE_MAPS.map((map) => map.src),
    [
      './assets/background-mobile.png',
      './assets/background-mobile-2.png',
      './assets/background-mobile-3.png',
      './assets/background-mobile-4.png',
      './assets/background-mobile-5.png',
      './assets/background-mobile-6.png',
      './assets/background-mobile-7.png',
      './assets/background-mobile-8.png',
      './assets/background-mobile-9.png',
      './assets/background-mobile-10.png',
    ],
  );
  assertEqual(DEFAULT_MAP_ID, 'map1');
  assertEqual(resolveMobileMap('map10').id, 'map10');
  assertEqual(resolveMobileMap('unknown').id, DEFAULT_MAP_ID);
});

test('every mobile map background is a 1688x780 PNG and cached by the service worker', async () => {
  const pngSignature = [137, 80, 78, 71, 13, 10, 26, 10];
  const isNode = typeof process !== 'undefined' && Boolean(process.versions?.node);
  let fs = null;
  let swSource = '';
  if (isNode) {
    fs = await import('node:fs');
    swSource = fs.readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  }

  for (const map of MOBILE_MAPS) {
    let bytes;
    if (fs) {
      const fileUrl = new URL(`../${map.src.replace(/^\.\//, '')}`, import.meta.url);
      assert(fs.existsSync(fileUrl), `${map.src} is missing`);
      bytes = fs.readFileSync(fileUrl);
    } else {
      const fileUrl = new URL(`../${map.src.replace(/^\.\//, '')}`, import.meta.url);
      const response = await fetch(fileUrl);
      assert(response.ok, `${map.src} failed to load (${response.status})`);
      bytes = new Uint8Array(await response.arrayBuffer());
    }
    for (let i = 0; i < pngSignature.length; i += 1) {
      assert(bytes[i] === pngSignature[i], `${map.src} is not a PNG`);
    }
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    assertEqual(view.getUint32(16), 1688, `${map.src} width`);
    assertEqual(view.getUint32(20), 780, `${map.src} height`);
    if (isNode) {
      assert(swSource.includes(`'${map.src}'`), `${map.src} missing from sw.js APP_SHELL`);
    }
  }
});
