import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: ['src/index.ts', 'src/nodemailer.ts', 'src/authjs.ts'],
  format: ['esm', 'cjs'],
  platform: 'neutral',
  target: 'es2022',
  dts: true,
  clean: true,
  // `authjs` exports its provider both by name and as the default, as Auth.js providers are; CJS
  // callers read the default as `.default`.
  outputOptions: { exports: 'named' },
})
