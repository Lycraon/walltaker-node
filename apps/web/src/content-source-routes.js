import { CONTENT_SOURCES } from '../../shared/content-sources.mjs';
import { renderPage } from './pages.js';
import { HttpError } from './errors.js';
import { revealInvisible } from './user-content.js';
const actor = (ctx) => ({ actor_id: ctx.auth.user.id, surrender_id: ctx.auth.surrender?.id || null });
export function addContentSourceRoutes(router) {
  router.add('GET', '/mod_tools/content', async (ctx) => {
    if (!(await ctx.authorize('admin'))) return;
    await renderPage(ctx, { template: 'mod-content-source', sourceChoices: CONTENT_SOURCES });
  });
  router.add('GET', '/mod_tools/content/:kind/:id', async (ctx) => {
    if (!(await ctx.authorize('admin'))) return;
    const definition = Object.hasOwn(CONTENT_SOURCES, ctx.params.kind) && CONTENT_SOURCES[ctx.params.kind];
    if (!definition) throw new HttpError(404, 'Unsupported source.');
    const input = {
      ...actor(ctx),
      kind: ctx.params.kind,
      id: ctx.params.id,
      field: ctx.query.field || definition.fields[0],
      offset: ctx.query.offset || 0,
      revision: ctx.query.revision,
    };
    const source = await ctx.call('moderation', 'content-source', input);
    if (ctx.query.format === 'json')
      return ctx.send(200, JSON.stringify(source), { 'content-type': 'application/json; charset=utf-8' });
    if (ctx.query.format === 'download') {
      // Paginated backend reads preserve arbitrarily large original values without
      // rendering them or buffering a complete record in the web process.
      let current =
        source.offset === 0
          ? source
          : await ctx.call('moderation', 'content-source', {
              ...input,
              offset: 0,
              revision: source.revision,
            });
      ctx.res.writeHead(200, {
        'content-type': 'application/octet-stream',
        'content-disposition': `attachment; filename="content-${input.kind}-${source.id}-${source.field}.txt"`,
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
        'content-security-policy': "sandbox; default-src 'none'; frame-ancestors 'none'",
        ...(ctx.cookies.headers().length ? { 'set-cookie': ctx.cookies.headers() } : {}),
      });
      ctx.handled = true;
      while (true) {
        if (ctx.res.destroyed) return;
        if (!ctx.res.write(current.source, 'utf8')) {
          await new Promise((resolve, reject) => {
            const cleanup = () => {
              ctx.res.off('drain', drained);
              ctx.res.off('close', closed);
              ctx.res.off('error', failed);
            };
            const drained = () => {
              cleanup();
              resolve();
            };
            const closed = () => {
              cleanup();
              reject(Error('Source export disconnected.'));
            };
            const failed = (error) => {
              cleanup();
              reject(error);
            };
            ctx.res.once('drain', drained);
            ctx.res.once('close', closed);
            ctx.res.once('error', failed);
            if (ctx.res.destroyed) closed();
          });
        }
        if (current.next_offset >= current.characters) break;
        current = await ctx.call('moderation', 'content-source', {
          ...input,
          offset: current.next_offset,
          revision: source.revision,
        });
      }
      ctx.res.end();
      return;
    }
    await renderPage(ctx, {
      template: 'mod-content-source',
      sourceChoices: CONTENT_SOURCES,
      source,
      revealedSource: revealInvisible(source.source),
    });
  });
  router.add('POST', '/mod_tools/content/:kind/:id/quarantine', async (ctx) => {
    if (!(await ctx.authorize('admin'))) return;
    const result = await ctx.call('moderation', 'content-quarantine', {
      ...actor(ctx),
      ...ctx.params,
      field: ctx.body.field,
      revision: ctx.body.revision,
      reason: ctx.body.reason,
      request_key: 'web:' + ctx.requestId + ':content-quarantine',
    });
    ctx.redirect(`/mod_tools/content/node_content_evidence/${result.evidence_id}?field=original_source`);
  });
}
