ALTER TYPE public.ability ADD VALUE IF NOT EXISTS 'requires_api_key';
CREATE INDEX index_node_link_events_on_link_id_and_id ON public.node_link_events (link_id, id DESC);
