#!/usr/bin/env node
// Shrinks the GLBs from build_cast.py for the web: a lighter copy of each mesh for people further away
// (nodes "person_far" / "hair_far"), WebP textures, and quantised, meshopt-compressed geometry and motion.
// Usage: node scripts/people/optimise.mjs <dir of raw .glb files> [outDir=public/models/people]
import { mkdirSync, readdirSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { EXTMeshoptCompression, EXTTextureWebP, KHRMeshQuantization } from '@gltf-transform/extensions';
import { dedup, meshopt, prune, resample, simplifyPrimitive, textureCompress, weld } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';

const [src, out = join('public', 'models', 'people')] = process.argv.slice(2);
if (!src) {
  console.error('usage: optimise.mjs <raw dir> [outDir]');
  process.exit(1);
}
mkdirSync(out, { recursive: true });
await Promise.all([MeshoptEncoder.ready, MeshoptDecoder.ready, MeshoptSimplifier.ready]);
const io = new NodeIO()
  .registerExtensions([EXTMeshoptCompression, KHRMeshQuantization, EXTTextureWebP])
  .registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });

const count = (mesh) => mesh.listPrimitives().reduce((n, p) => n + p.getIndices().getCount() / 3, 0);
for (const file of readdirSync(src).filter((f) => f.endsWith('.glb'))) {
  const doc = await io.read(join(src, file));
  const root = doc.getRoot();
  await doc.transform(resample({ tolerance: 1e-3 }), dedup(), weld());
  const stats = [];
  for (const node of root.listNodes().filter((n) => n.getMesh())) {
    const mesh = node.getMesh();
    const isHair = node.getName().startsWith('hair');
    const far = doc.createMesh(`${node.getName()}_far`);
    for (const prim of mesh.listPrimitives()) {
      const copy = prim.clone();
      for (const t of copy.listTargets()) copy.removeTarget(t); // nobody sees a blink from across the street
      for (const sem of copy.listSemantics()) copy.setAttribute(sem, prim.getAttribute(sem).clone());
      copy.setIndices(prim.getIndices().clone());
      far.addPrimitive(copy);
      simplifyPrimitive(copy, { simplifier: MeshoptSimplifier, ratio: isHair ? 0.4 : 0.2, error: isHair ? 0.02 : 0.012 });
    }
    far.setWeights([]);
    const farNode = doc.createNode(`${node.getName()}_far`).setMesh(far).setSkin(node.getSkin());
    (node.getParentNode() ?? root.listScenes()[0]).addChild(farNode);
    stats.push(`${node.getName()} ${count(mesh)}/${count(far)}`);
  }
  await doc.transform(
    textureCompress({ encoder: sharp, targetFormat: 'webp', quality: 84, effort: 5, slots: /baseColor/ }),
    textureCompress({ encoder: sharp, targetFormat: 'webp', quality: 72, effort: 5, slots: /normal|metallic/ }),
    prune({ keepAttributes: true }),
    meshopt({ encoder: MeshoptEncoder, level: 'high', quantizePosition: 14, quantizeTexcoord: 14, quantizeWeight: 8 }),
  );
  const dest = join(out, basename(file));
  await io.write(dest, doc);
  console.log(`${dest}  ${(statSync(dest).size / 1024).toFixed(0)} KB  tris near/far: ${stats.join(', ')}`);
}
