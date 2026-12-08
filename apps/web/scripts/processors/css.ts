import postcss from 'postcss';
import postcssrc from 'postcss-load-config';

export default async function processCss(name:string, css:string, path:string): Promise<string> {
    const config = await postcssrc({}, path);
    const result = await postcss(config.plugins).process(css, {
        ...config.options,
        from: name,
        to: name
    });

    return result.css;
}
