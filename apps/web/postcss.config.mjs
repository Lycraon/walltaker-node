/** @type {import('postcss-load-config').Config} */
import autoprefixer from "autoprefixer";
import nested from "postcss-nesting";
import presetEnv from "postcss-preset-env";

const config = {
  plugins: [
    autoprefixer(),
    nested(),
    presetEnv({
      stage: 2,
      features: {
        "nesting-rules": true,
      },
    }),
  ],
};

export default config;
