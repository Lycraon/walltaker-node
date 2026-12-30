-- Additive only: existing HTML, CSS, audit tables and historical content remain
-- unchanged. Old comment delimiters are deliberately not interpreted/migrated.
ALTER TABLE public.profiles ADD COLUMN css_source text NOT NULL DEFAULT '';
CREATE TABLE public.node_content_evidence (
    id bigserial PRIMARY KEY,
    source_kind text NOT NULL,
    source_id bigint NOT NULL,
    source_field text NOT NULL,
    original_source text NOT NULL,
    source_sha256 char(64) NOT NULL,
    actor_id bigint NOT NULL,
    reason text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX index_node_content_evidence_on_source ON public.node_content_evidence(source_kind,source_id,id);
