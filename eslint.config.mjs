import nextVitals from "eslint-config-next/core-web-vitals";

const eslintConfig = [
  ...nextVitals,
  {
    ignores: [
      ".next/**",
      "dist/**",
      "out/**",
      "node_modules/**",
      // Standalone experiments that are not part of the Next.js app.
      "src/microFrontend/**",
      "src/webcomponents/**",
      "src/mocks/**",
      // Unreferenced legacy HOCs.
      "src/hoc/**",
    ],
  },
  {
    rules: {
      // Static export (output: "export") ships images unoptimized, so next/image adds nothing here.
      "@next/next/no-img-element": "off",
    },
  },
];

export default eslintConfig;
