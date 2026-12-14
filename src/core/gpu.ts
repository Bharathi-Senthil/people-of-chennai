import type * as THREE from 'three';

/** True when WebGL is running on a software rasteriser (SwiftShader, llvmpipe, etc.). */
export function isSoftwareRenderer(renderer: THREE.WebGLRenderer): boolean {
  const gl = renderer.getContext();
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  const name = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)).toLowerCase();
  return /swiftshader|llvmpipe|softpipe|software|basic render driver/.test(name);
}
