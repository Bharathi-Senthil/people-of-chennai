#!/usr/bin/env node
// Converts the Quaternius "Ultimate Modular Men/Women" individual-character glTFs (CC0)
// into small web-ready GLBs. Every model in a pack shares one skeleton, so:
//   <g>-<name>.glb   mesh + skin only (no animations, no UVs: the models use flat colours)
//   <g>-anims.glb    skeleton + the clips we use, with constant rest-pose tracks dropped
// All quantised and meshopt-compressed.
//
// Usage: node scripts/build-characters.mjs <dir with m/ and w/ subfolders of .gltf files>
// Source: https://quaternius.com/packs/ultimatemodularcharacters.html (men)
//         https://quaternius.com/packs/ultimatemodularwomen.html (women)
// Output: public/models/people/
import { mkdirSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { EXTMeshoptCompression, KHRMeshQuantization } from '@gltf-transform/extensions';
import { dedup, meshopt, prune, resample, weld } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';

const KEEP = new Set(['Idle', 'Walk', 'Run', 'Wave', 'Interact']);
/** Which source file donates the shared skeleton + clips for each pack. */
const ANIM_SOURCE = { m: 'Suit', w: 'Casual' };
const MODELS = {
  m: { Casual_2: 'casual', Casual_Hoodie: 'hoodie', Suit: 'suit', Worker: 'worker', Beach: 'beach', Farmer: 'farmer', Adventurer: 'adventurer' },
  w: { Casual: 'casual', Formal: 'formal', Suit: 'suit', Worker: 'worker', Adventurer: 'adventurer' },
};

const src = process.argv[2];
if (!src) {
  console.error('usage: build-characters.mjs <raw dir>');
  process.exit(1);
}
const out = join('public', 'models', 'people');
mkdirSync(out, { recursive: true });

await MeshoptEncoder.ready;
await MeshoptDecoder.ready;
const io = new NodeIO()
  .registerExtensions([EXTMeshoptCompression, KHRMeshQuantization])
  .registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });

/** Disposing an animation leaves its samplers (and their accessors) alive, so free those too. */
function dropAnimation(anim) {
  for (const ch of anim.listChannels()) ch.dispose();
  for (const sm of anim.listSamplers()) sm.dispose();
  anim.dispose();
}

const report = (dest, extra = '') => console.log(`-> ${dest} (${(statSync(dest).size / 1024).toFixed(0)} KB)${extra}`);

/** True if every keyframe equals the node's rest value (the track does nothing). */
function isRestTrack(channel) {
  const node = channel.getTargetNode();
  const path = channel.getTargetPath();
  const out = channel.getSampler().getOutput().getArray();
  const rest = path === 'rotation' ? node.getRotation() : path === 'translation' ? node.getTranslation() : path === 'scale' ? node.getScale() : null;
  if (!rest) return false;
  const n = rest.length;
  for (let i = 0; i < out.length; i += n) {
    for (let k = 0; k < n; k++) if (Math.abs(out[i + k] - rest[k]) > 1e-4) return false;
  }
  return true;
}

for (const [g, files] of Object.entries(MODELS)) {
  // Shared animation file.
  {
    const doc = await io.read(join(src, g, `${ANIM_SOURCE[g]}.gltf`));
    const root = doc.getRoot();
    for (const anim of root.listAnimations()) if (!KEEP.has(anim.getName())) dropAnimation(anim);
    await doc.transform(resample({ tolerance: 1e-4 }));
    let dropped = 0;
    for (const anim of root.listAnimations()) {
      for (const ch of anim.listChannels()) {
        if (isRestTrack(ch)) {
          ch.getSampler().dispose();
          ch.dispose();
          dropped++;
        }
      }
    }
    for (const mesh of root.listMeshes()) {
      for (const prim of mesh.listPrimitives()) prim.dispose();
      mesh.dispose();
    }
    for (const skin of root.listSkins()) skin.setInverseBindMatrices(null);
    await doc.transform(prune({ keepLeaves: true }), dedup(), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
    const dest = join(out, `${g}-anims.glb`);
    await io.write(dest, doc);
    report(dest, ` clips: ${root.listAnimations().map((a) => a.getName()).join(', ')}; dropped ${dropped} rest tracks`);
  }
  for (const [file, name] of Object.entries(files)) {
    const doc = await io.read(join(src, g, `${file}.gltf`));
    const root = doc.getRoot();
    for (const anim of root.listAnimations()) dropAnimation(anim);
    for (const mesh of root.listMeshes()) for (const prim of mesh.listPrimitives()) prim.setAttribute('TEXCOORD_0', null);
    await doc.transform(prune({ keepLeaves: true }), dedup(), weld(), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
    const dest = join(out, `${g}-${name}.glb`);
    await io.write(dest, doc);
    report(dest);
  }
}
