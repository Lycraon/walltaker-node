ALTER TABLE users ADD COLUMN global_blacklist text NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN filter_browse_by_global_blacklist boolean NOT NULL DEFAULT false;
ALTER TABLE users ADD CONSTRAINT users_global_blacklist_length CHECK (char_length(global_blacklist) <= 10000);
