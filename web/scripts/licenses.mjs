// Collects the licences of everything that ships inside the app.
import { readFileSync, writeFileSync } from 'node:fs';
const pkgs = ['three', 'manifold-3d', 'fflate', '@fontsource/barlow'];
let out = 'Teilo verwendet diese freien Bausteine:\n\n';
for (const p of pkgs) {
  const { version, license } = JSON.parse(readFileSync(`node_modules/${p}/package.json`, 'utf8'));
  out += `${'='.repeat(60)}\n${p} ${version} (${license})\n${'='.repeat(60)}\n\n${readFileSync(`node_modules/${p}/LICENSE`, 'utf8').trim()}\n\n`;
}
out += `${'='.repeat(60)}\nAndroidX, Kotlin (Apache-2.0)\n${'='.repeat(60)}\n\nCopyright The Android Open Source Project, JetBrains s.r.o.\nLizenztext: siehe Apache License 2.0 oben bei manifold-3d.\n`;
writeFileSync('public/lizenzen.txt', out);
