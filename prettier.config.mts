import { type Config } from "prettier";

//prettier automatically imports config from .editorconfig

//custom rules:
const config: Config = {
  printWidth: 120,
  semi: true,

  overrides: [
    {
      // web templates
      files: ["*.html"],
      options: {
        parser: "html",
        htmlWhitespaceSensitivity: "css",
        singleAttributePerLine: false,
        bracketSameLine: false

      }
    },
    {
      // web script
      "files": ["*.{js,jsx,ts,tsx}"],
      "options": {
        "singleQuote": true,
        "semi": true,
        "trailingComma": "all",
        "arrowParens": "always"
      }
    },
    {
      //stylesheets
      "files": ["*.{css,scss,less}"],
      "options": {
        "singleQuote": true
      }
    },
    {
      //json
      "files": ["*.{json,jsonc}"],
      "options": {
        "singleQuote": false,
        "trailingComma": "none"
      }
    },
    {
      //yaml
      "files": ["*.{yml,yaml}"],
      "options": {
        "singleQuote": false
      }
    },
    {
      //markdown
      "files": ["*.md"],
      "options": {
        "proseWrap": "preserve"
      }
    }
  ]
};

export default config;
