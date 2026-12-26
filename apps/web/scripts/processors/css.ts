import postcss from 'postcss';
import postcssrc from 'postcss-load-config';

export default class CssProcessor {
   //cached config
   private configPromise;

  constructor(private cwd: string, private context = {}) {
    this.configPromise = postcssrc(context, cwd);
  }

  /**
   * @param name Original source filename
   * @param css css data to process
   * @param cwd config work directory -> config lookup scope
   * @param to resulting filename
   * @param options Additional PostCSS processing options
   */
  async process(name: string | undefined, css: string, to = name, options = {}): Promise<string> {
    const config = await this.configPromise;
    const result = await postcss(config.plugins).process(css, {
      ...config.options,
      ...(name ? { from: name } : {}),
      ...(to ? { to } : {}),
      ...options
    });

    result.warnings().forEach(warning => {
      console.warn(warning.toString());
    });

    return result.css;
  }
}
