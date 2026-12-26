-- Keep invalid names in the catalog so a manual check cannot reverify them.
-- Existing generations stay usable until the versioned importer replaces them.
ALTER TABLE public.node_e621_tags
    ADD COLUMN is_valid boolean NOT NULL DEFAULT true,
    ADD COLUMN alias_target text;

CREATE INDEX index_node_e621_aliases ON public.node_e621_tags (generation, name)
    WHERE alias_target IS NOT NULL;
