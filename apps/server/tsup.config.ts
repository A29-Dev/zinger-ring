import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm'],
  platform: 'node',
  target: 'node20',
  // Bundle the workspace package (it ships TS source); keep real npm deps external.
  noExternal: ['@zinger/shared'],
  clean: true,
});
