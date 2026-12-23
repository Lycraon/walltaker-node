-- Setter and reaction balances decay independently. A reaction adds one real
-- day of expiry: 86400 / 480 = 180 seconds of priority, capped at ten days
-- (30 minutes). last_active_at controls the separate 48-hour activity tier.
ALTER TABLE public.node_browse_boosts
    ADD COLUMN reaction_expires_at timestamptz,
    ADD COLUMN last_active_at timestamptz;

-- One watermark per link avoids a growing receipt for every reaction. History
-- IDs deliberately have no FK: rejecting a wallpaper deletes its history, but
-- must never make an older, restored delivery eligible for credit again.
CREATE TABLE public.node_browse_reactions (
    link_id bigint PRIMARY KEY REFERENCES public.links(id) ON DELETE CASCADE,
    last_past_link_id bigint NOT NULL
);
