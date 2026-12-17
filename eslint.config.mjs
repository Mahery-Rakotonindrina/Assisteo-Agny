import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // pages/_app.tsx wraps the app in <LazyMotion strict>: a full `motion` component throws there,
  // in production too. motion/react also pulls all of framer-motion into the first page.
  {
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "framer-motion",
              importNames: ["motion"],
              message: "Utilise m. (LazyMotion strict) : import { m } from \"framer-motion\"",
            },
            { name: "motion/react", message: "Importe depuis \"framer-motion\" (et m. au lieu de motion.)." },
            { name: "motion", message: "Importe depuis \"framer-motion\" (et m. au lieu de motion.)." },
          ],
        },
      ],
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Native Capacitor projects (contain copies of the built web assets).
    "android/**",
    "ios/**",
  ]),
]);

export default eslintConfig;
