/** What this device can draw the 3D board with. */
export type Graphics = 'fast' | 'software' | 'none';

let cached: Graphics | undefined;

/**
 * 'software' means there is no graphics card behind WebGL (hardware
 * acceleration is off, say): the 3D board would run, but slowly.
 */
export function graphics(): Graphics {
  if (cached) return cached;
  cached = 'none';
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (gl) {
      const info = gl.getExtension('WEBGL_debug_renderer_info');
      const name = info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : '';
      cached = /swiftshader|llvmpipe|software|basic render/i.test(name) ? 'software' : 'fast';
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
  } catch {
    // No WebGL at all.
  }
  return cached;
}
