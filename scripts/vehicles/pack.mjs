#!/usr/bin/env node
// Compresses the GLBs of build_bikes.py for the web. Usage: node scripts/vehicles/pack.mjs <dir> [outDir=public/models/vehicles]
import { mkdirSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { EXTMeshoptCompression, KHRMeshQuantization } from '@gltf-transform/extensions';
import { dedup, meshopt, prune, weld } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';

const [src, out = join('public', 'models', 'vehicles')] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
await Promise.all([MeshoptEncoder.ready, MeshoptDecoder.ready]);
const io = new NodeIO().registerExtensions([EXTMeshoptCompression, KHRMeshQuantization]).registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
for (const f of readdirSync(src).filter((n) => n.endsWith('.glb'))) {
  const doc = await io.read(join(src, f));
  await doc.transform(dedup(), weld(), prune({ keepAttributes: true }), meshopt({ encoder: MeshoptEncoder, level: 'high', quantizePosition: 14 }));
  await io.write(join(out, f), doc);
  console.log(join(out, f), `${(statSync(join(out, f)).size / 1024).toFixed(0)} KB`);
}
