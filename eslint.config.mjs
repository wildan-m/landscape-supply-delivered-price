import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    rules: {
      // Listing photos are already resized WebP renditions served from our own
      // storage (local disk or an S3-compatible bucket), so the Next.js image
      // optimizer would only re-encode them a second time.
      "@next/next/no-img-element": "off",
    },
  },
  globalIgnores([".next/**", "out/**", "build/**", "next-env.d.ts", ".local-db/**", ".uploads/**"]),
]);

export default eslintConfig;
