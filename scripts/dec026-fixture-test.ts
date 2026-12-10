// Register each control with the active runner, including the repository-wide Vitest suite.
export const test: (name: string, run: () => void | Promise<void>) => unknown = process.env.VITEST
  ? (await import('vitest')).test
  : (await import('node:test')).test;
