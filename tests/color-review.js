const { buildColorTransform, transformPixels } = require('../utils/filters');
let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => { input += chunk; });
process.stdin.on('end', () => {
  const { pixels } = JSON.parse(input);
  const variants = [
    { name: 'Original', adjustments: {} },
    { name: 'Warm 70%', adjustments: { filter: 'warm', level: 70 } },
    { name: 'Fresh 65%', adjustments: { filter: 'fresh', level: 65 } },
    { name: 'Vintage 60%', adjustments: { filter: 'vintage', level: 60 } },
    { name: 'Exposure +25', adjustments: { exposure: 25 } }
  ].map(item => {
    const data = new Uint8ClampedArray(Buffer.from(pixels, 'base64'));
    for (let i = 0; i < data.length; i += 4) { const blue = data[i]; data[i] = data[i + 2]; data[i + 2] = blue; }
    transformPixels(data, buildColorTransform(item.adjustments));
    for (let i = 0; i < data.length; i += 4) { const red = data[i]; data[i] = data[i + 2]; data[i + 2] = red; }
    return { name: item.name, pixels: Buffer.from(data).toString('base64') };
  });
  process.stdout.write(JSON.stringify(variants));
});
