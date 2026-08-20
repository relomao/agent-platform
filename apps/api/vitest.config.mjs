import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // 只跑源码内的单测，避免把 nest build 产物 dist/ 里的旧 .test.js 卷进来
    include: ['src/**/*.test.ts'],
    exclude: ['**/node_modules/**', '**/dist/**'],
  },
});
