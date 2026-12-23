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
      './assets/background-mobile-2.jpeg',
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

function imageInfo(bytes) {
  const pngSignature = [137, 80, 78, 71, 13, 10, 26, 10];
  const isPng = pngSignature.every((value, index) => bytes[index] === value);
  if (isPng) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return { format: 'png', width: view.getUint32(16), height: view.getUint32(20) };
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let offset = 2;
    while (offset + 4 <= bytes.length) {
      if (bytes[offset] !== 0xff) {
        offset += 1;
        continue;
      }
      const marker = bytes[offset + 1];
      if (marker === 0xd8 || marker === 0xd9) {
        offset += 2;
        continue;
      }
      const length = view.getUint16(offset + 2);
      if ([0xc0, 0xc1, 0xc2, 0xc3].includes(marker)) {
        return {
          format: 'jpeg',
          width: view.getUint16(offset + 7),
          height: view.getUint16(offset + 5),
        };
      }
      offset += 2 + length;
    }
  }
  return null;
}

test('every mobile map background matches the canvas aspect and is cached by the service worker', async () => {
  const isNode = typeof process !== 'undefined' && Boolean(process.versions?.node);
  let fs = null;
  let swSource = '';
  if (isNode) {
    fs = await import('node:fs');
    swSource = fs.readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  }

  for (const map of MOBILE_MAPS) {
    let bytes;
    const fileUrl = new URL(`../${map.src.replace(/^\.\//, '')}`, import.meta.url);
    if (fs) {
      assert(fs.existsSync(fileUrl), `${map.src} is missing`);
      bytes = fs.readFileSync(fileUrl);
    } else {
      const response = await fetch(fileUrl);
      assert(response.ok, `${map.src} failed to load (${response.status})`);
      bytes = new Uint8Array(await response.arrayBuffer());
    }
    const info = imageInfo(bytes);
    assert(info, `${map.src} is not a PNG or JPEG`);
    const expectedFormat = map.src.endsWith('.png') ? 'png' : 'jpeg';
    assertEqual(info.format, expectedFormat, `${map.src} format`);
    const expectedAspect = 1688 / 780;
    assert(
      Math.abs(info.width / info.height - expectedAspect) < 0.005,
      `${map.src} aspect ${info.width}x${info.height} does not match 1688x780`,
    );
    assert(info.width >= 1400, `${map.src} width ${info.width} is too small`);
    if (isNode) {
      assert(swSource.includes(`'${map.src}'`), `${map.src} missing from sw.js APP_SHELL`);
    }
  }
});
