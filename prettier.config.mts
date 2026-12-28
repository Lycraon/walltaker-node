import { type Config } from "prettier";

//prettier automatically imports config from .editorconfig

//custom rules:
const config: Config = {
  printWidth: 120,
  semi: true,
  // The JS templates in apps/web emit HTML. Formatting template contents changes
  // generated markup and makes formatter output part of the rendered payload.
  embeddedLanguageFormatting: "off",
  plugins: [
    "prettier-plugin-multiline-arrays",
  ],
  multilineArraysWrapThreshold: 1,
  overrides: [
    {
      // web templates
      files: ["*.html"],
      options: {
        parser: "html",
        htmlWhitespaceSensitivity: "css",
        singleAttributePerLine: false,
        bracketSameLine: false,
      },
    },
    {
      // web script
      files: ["*.{js,cjs,mjs,jsx,ts,mts,cts,tsx}"],
      options: {
        tabWidth: 2,
        singleQuote: true,
        semi: true,
        trailingComma: "all",
        arrowParens: "always",
      },
    },
    {
      //stylesheets
      files: ["*.{css,scss,less}"],
      options: {
        singleQuote: true,
      },
    },
    {
      //json
      files: ["*.{json,jsonc}"],
      options: {
        singleQuote: false,
        trailingComma: "none",
      },
    },
    {
      //yaml
      files: ["*.{yml,yaml}"],
      options: {
        singleQuote: false,
      },
    },
    {
      //markdown
      files: ["*.md"],
      options: {
        proseWrap: "preserve",
      },
    },
  ],
};

export default config;
