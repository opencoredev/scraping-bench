// Bundle the real React 19 runtime and the client app into one local script served from /assets.
import { build } from 'esbuild';
await build({
  entryPoints: ['client/react-mount.tsx'],
  outfile: 'public/assets/react-mount.js',
  bundle: true, minify: true, format: 'esm', jsx: 'automatic', target: 'es2022',
  define: { 'process.env.NODE_ENV': '"production"' },
  logLevel: 'info',
});
