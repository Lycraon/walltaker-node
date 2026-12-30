// Runs only in the trusted parent. No script permission or reporting connection
// is granted to the profile document. Buffered reports cover early violations
// where the browser implements ReportingObserver for CSP.
export function observeProfileCsp(doc, host) {
  const seen = new Set(),
    pending = [];
  let timer,
    disposed = false,
    sent = 0,
    observer;
  const flush = () => {
    timer = null;
    if (disposed || !pending.length) return;
    const reports = pending.splice(0, 10);
    host.defaultView
      .fetch('/csp-reports', {
        method: 'POST',
        credentials: 'omit',
        keepalive: true,
        headers: { 'content-type': 'application/reports+json' },
        body: JSON.stringify(reports),
      })
      .catch(() => {});
  };
  const record = (body) => {
    if (disposed || sent >= 50) return;
    // HTTP-header policies already use native browser delivery.
    if (/(?:^|;)\s*report-(?:uri|to)\b/.test(body.originalPolicy || '')) return;
    const page = new URL(host.location.href);
    page.search = '';
    page.hash = '';
    const report = {
      type: 'csp-violation',
      profileSandbox: true,
      body: {
        documentURL: page.href,
        effectiveDirective: body.effectiveDirective,
        blockedURL: body.blockedURL ?? body.blockedURI,
        sourceFile: body.sourceFile,
        lineNumber: body.lineNumber,
        columnNumber: body.columnNumber,
        disposition: body.disposition,
      },
    };
    const key = JSON.stringify(report);
    if (seen.has(key)) return;
    seen.add(key);
    sent++;
    pending.push(report);
    if (pending.length >= 10) {
      clearTimeout(timer);
      flush();
    } else if (!timer) timer = setTimeout(flush, 100);
  };
  doc.addEventListener('securitypolicyviolation', record);
  try {
    const ReportingObserver = doc.defaultView.ReportingObserver;
    if (ReportingObserver) {
      observer = new ReportingObserver(
        (reports) => {
          for (const report of reports) if (report.type === 'csp-violation') record(report.body);
        },
        { types: ['csp-violation'], buffered: true },
      );
      observer.observe();
    }
  } catch {}
  return () => {
    flush();
    disposed = true;
    clearTimeout(timer);
    observer?.disconnect();
    doc.removeEventListener('securitypolicyviolation', record);
  };
}
