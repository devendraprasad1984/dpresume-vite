// Replaces react-syntax-highlighter's PrismAsyncLight for react-code-blocks (aliased in next.config.mjs).
// The stock version registers a lazy import() for every Prism grammar (~280 chunks in the export).
// refractor/core already bundles markup, css, clike and javascript, which covers every code block on
// the site, so their loaders are no-ops kept only so those languages count as supported before the
// core finishes loading (same behavior as upstream). To highlight another language, add e.g.
//   jsx: (register) => import("refractor/lang/jsx.js").then((m) => register("jsx", m.default || m)),
import createAsyncLoadingHighlighter from "react-syntax-highlighter/dist/esm/async-syntax-highlighter";

const bundledInCore = () => Promise.resolve();

const languageLoaders = {
  clike: bundledInCore,
  css: bundledInCore,
  javascript: bundledInCore,
  markup: bundledInCore,
};

export const PrismAsyncLight = createAsyncLoadingHighlighter({
  loader: () => import("refractor/core").then((module) => module.default || module),
  isLanguageRegistered: (instance, language) => instance.registered(language),
  languageLoaders,
  registerLanguage: (instance, name, language) => instance.register(language),
});
