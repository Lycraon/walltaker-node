-- One record per contributor, independent of the size of wallpaper history.
-- Remaining boost seconds = remaining real seconds / 120: eight real hours
-- represent four minutes of priority; ten days represent the two-hour cap.
-- Existing accounts start with no activity boost; lifetime credit is unchanged.
CREATE TABLE public.node_browse_boosts (
    user_id bigint PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
    expires_at timestamptz NOT NULL
);

CREATE INDEX index_past_links_on_link_id_created_at_id
    ON public.past_links (link_id, created_at DESC, id DESC);
