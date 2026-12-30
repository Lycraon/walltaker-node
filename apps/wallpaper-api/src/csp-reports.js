import { createHash } from 'node:crypto';
import { normalizeCspReports, CSP_GROUP_LIMIT } from '../../shared/csp-report.mjs';
import { CommandError } from './updates.js';

const rateScript = `local n=tonumber(ARGV[1]);local a=redis.call('INCRBY',KEYS[1],n);redis.call('EXPIRE',KEYS[1],120);local b=redis.call('INCRBY',KEYS[2],n);redis.call('EXPIRE',KEYS[2],120);if a>600 or b>60 then return 0 end;return 1`;
export function createCspStorage({ pool, redis, baseUrl }) {
  async function collect(input) {
    if (!redis) throw new CommandError(503, 'Report collection is unavailable.');
    if (
      !Array.isArray(input.reports) ||
      input.reports.length > 10 ||
      !/^[a-f0-9]{64}$/.test(input.client_key || '')
    )
      throw new CommandError(400, 'Invalid report batch.');
    if (
      input.reports.some(
        (r) =>
          !r ||
          typeof r !== 'object' ||
          typeof r.page_path !== 'string' ||
          r.page_path.length > 512 ||
          typeof r.directive !== 'string',
      )
    )
      throw new CommandError(400, 'Invalid report.');
    const raw = input.reports.map((r) => ({
      type: 'csp-violation',
      profileSandbox: r.context === 'profile',
      body: {
        documentURL: new URL(r.page_path, baseUrl).href,
        effectiveDirective: r.directive,
        blockedURL: r.blocked_resource,
        sourceFile: r.source_file,
        lineNumber: r.line_number,
        columnNumber: r.column_number,
        disposition: r.disposition,
      },
    }));
    const records = normalizeCspReports(raw, baseUrl, input.reports[0]?.release || '');
    if (!records.length) return { accepted: 0 };
    const minute = Math.floor(Date.now() / 60000);
    const allowed = await redis.eval(rateScript, {
      keys: ['walltaker:csp:global:' + minute, 'walltaker:csp:client:' + minute + ':' + input.client_key],
      arguments: [String(records.length)],
    });
    if (!Number(allowed)) {
      const key = 'walltaker:csp:limited:' + new Date().toISOString().slice(0, 10);
      await redis.incrBy(key, records.length);
      await redis.expire(key, 172800);
      return { accepted: 0, limited: true };
    }
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      await c.query("SET LOCAL lock_timeout='1s'");
      await c.query("SET LOCAL statement_timeout='2s'");
      const state = (
        await c.query('SELECT groups FROM node_csp_report_state WHERE singleton=true FOR UPDATE')
      ).rows[0];
      let groups = Number(state.groups),
        dropped = 0;
      for (const record of records) {
        const fingerprint = createHash('sha256').update(JSON.stringify(record)).digest('hex');
        const updated = await c.query(
          'UPDATE node_csp_reports SET occurrences=occurrences+1,last_seen=now() WHERE fingerprint=$1 RETURNING fingerprint',
          [fingerprint],
        );
        if (updated.rows.length) continue;
        if (groups >= CSP_GROUP_LIMIT) {
          dropped++;
          continue;
        }
        const values = [
          fingerprint,
          record.page_path,
          record.directive,
          record.blocked_resource,
          record.source_file,
          record.line_number,
          record.column_number,
          record.disposition,
          record.severity,
          record.context,
          record.release,
        ];
        await c.query(
          `INSERT INTO node_csp_reports(fingerprint,page_path,directive,blocked_resource,source_file,line_number,column_number,disposition,severity,context,release) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
          values,
        );
        groups++;
      }
      await c.query(
        'UPDATE node_csp_report_state SET groups=$1,capacity_dropped=capacity_dropped+$2 WHERE singleton=true',
        [groups, dropped],
      );
      await c.query('COMMIT');
      return { accepted: records.length - dropped };
    } catch (error) {
      await c.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      c.release();
    }
  }
  async function list(c, input) {
    const severity = ['security', 'resource', 'extension', 'all'].includes(input.filter)
      ? input.filter
      : 'security';
    const args = severity === 'all' ? [] : [severity];
    const where = severity === 'all' ? '' : 'WHERE severity=$1';
    const count = Number(
      (await c.query('SELECT count(*) FROM node_csp_reports ' + where, args)).rows[0].count,
    );
    const page = Math.min(
      Math.max(1, Math.floor(Number(input.page) || 1)),
      Math.max(1, Math.ceil(count / 50)),
    );
    const records = (
      await c.query(
        `SELECT * FROM node_csp_reports ${where} ORDER BY last_seen DESC,fingerprint LIMIT 50 OFFSET $${args.length + 1}`,
        [...args, (page - 1) * 50],
      )
    ).rows;
    const state = (await c.query('SELECT * FROM node_csp_report_state WHERE singleton=true')).rows[0];
    let rateDropped = 0;
    if (redis)
      try {
        rateDropped =
          Number(await redis.get('walltaker:csp:limited:' + new Date().toISOString().slice(0, 10))) || 0;
      } catch {}
    return {
      records,
      count,
      page,
      filter: severity,
      capacity: CSP_GROUP_LIMIT,
      ...state,
      rate_dropped_today: rateDropped,
    };
  }
  return { collect, list };
}
