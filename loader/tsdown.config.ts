import { defineConfig } from 'tsdown';

// Build standalone files: the market serves each bundle as its own ES module.
export default defineConfig(['loader', 'web-v3'].map(name => ({
  entry: { [name]: name === 'loader' ? 'src/index.ts' : 'src/web-v3.ts' },
  outDir: './dist/',
  format: 'esm' as const,
  platform: 'browser' as const,
  dts: false,
  target: 'esnext',
  minify: true,
  sourcemap: false,
  clean: false,
  treeshake: true,
  noExternal: ['fishpi/browser', 'reconnecting_websocket'],
})));
