-- Additive, dedicated telemetry only. No existing data or forensic logs change.
CREATE TABLE public.node_csp_reports (
 fingerprint char(64) PRIMARY KEY,
 page_path varchar(512) NOT NULL,
 directive varchar(64) NOT NULL,
 blocked_resource varchar(512) NOT NULL,
 source_file varchar(512) NOT NULL,
 line_number integer NOT NULL,
 column_number integer NOT NULL,
 disposition varchar(12) NOT NULL,
 severity varchar(16) NOT NULL,
 context varchar(16) NOT NULL,
 release varchar(40) NOT NULL,
 occurrences bigint NOT NULL DEFAULT 1,
 first_seen timestamptz NOT NULL DEFAULT now(),
 last_seen timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX node_csp_reports_recent ON public.node_csp_reports(last_seen DESC);
CREATE INDEX node_csp_reports_severity ON public.node_csp_reports(severity,last_seen DESC);
CREATE TABLE public.node_csp_report_state (
 singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
 groups integer NOT NULL DEFAULT 0 CHECK(groups BETWEEN 0 AND 20000),
 capacity_dropped bigint NOT NULL DEFAULT 0
);
INSERT INTO public.node_csp_report_state(singleton) VALUES(true);
