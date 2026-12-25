-- Separate upstream catalog from user-created interests. Two generations allow
-- streaming a replacement while every reader continues using the last good one.
CREATE TABLE public.node_e621_tag_catalog (
    id boolean PRIMARY KEY DEFAULT true CHECK (id),
    generation smallint NOT NULL CHECK (generation IN (0, 1)),
    fingerprint text,
    source_updated_at timestamptz,
    imported_at timestamptz,
    tag_count bigint NOT NULL DEFAULT 0,
    alias_count bigint NOT NULL DEFAULT 0
);
INSERT INTO public.node_e621_tag_catalog (id, generation) VALUES (true, 0);

CREATE TABLE public.node_e621_tags (
    generation smallint NOT NULL CHECK (generation IN (0, 1)),
    name text NOT NULL,
    -- Only names positively verified through the live API have a timestamp.
    -- Preserve recent checks across the export publication boundary.
    verified_at timestamptz,
    PRIMARY KEY (generation, name)
);
