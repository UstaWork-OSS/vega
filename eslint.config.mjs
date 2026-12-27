import nextVitals from 'eslint-config-next/core-web-vitals';
import nextTypeScript from 'eslint-config-next/typescript';

const config = [
  ...nextVitals,
  ...nextTypeScript,
  {
    // .usta/ holds what UstaWork lays beside the application (a blueprint's
    // rules and examples): read, never linted, built or deployed as its code.
    ignores: ['.next/**', 'node_modules/**', 'next-env.d.ts', 'test-results/**', 'playwright-report/**', '.usta/**'],
  },
];

export default config;
