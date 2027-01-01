export const PRESENCE_TTL = 5 * 60;
export const presenceKey = (id) => `link:${id}:ws_client_leases`;
export const ONLINE_LINKS = 'node:presence:v1:online';
// The index expires at the newest remaining connection's lease deadline.
// All writers and readers repair it in the same script as the lease operation.
const INDEX = `local function update_index(key, index, id, ttl)
 local latest = redis.call('ZREVRANGE', key, 0, 0, 'WITHSCORES')
 if #latest > 0 then redis.call('ZADD', index, tonumber(latest[2])+ttl, id)
 else redis.call('ZREM', index, id) end
end
`;
export const JOIN_PRESENCE = INDEX + `redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', ARGV[3]/1000-ARGV[2])
 local was_empty = redis.call('ZCARD', KEYS[1]) == 0
 redis.call('ZADD', KEYS[1], ARGV[3]/1000, ARGV[1]); redis.call('EXPIRE', KEYS[1], ARGV[2])
 update_index(KEYS[1], KEYS[2], ARGV[4], tonumber(ARGV[2]))
 if was_empty then return 1 else return 0 end`;
export const LEAVE_PRESENCE = INDEX + `local pruned = redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', ARGV[3]/1000-ARGV[2])
 local removed = redis.call('ZREM', KEYS[1], ARGV[1])
 update_index(KEYS[1], KEYS[2], ARGV[4], tonumber(ARGV[2]))
 if removed+pruned > 0 and redis.call('ZCARD', KEYS[1]) == 0 then return 1 else return 0 end`;
export const READ_ONLINE = `redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', ARGV[1])
 return redis.call('ZRANGE', KEYS[1], 0, -1)`;
export const READ_PRESENCE = INDEX + `local counts = {}
 for i=1,#KEYS-1 do
  local key = KEYS[i]
  redis.call('ZREMRANGEBYSCORE', key, '-inf', ARGV[1])
  counts[i] = redis.call('ZCARD', key)
  update_index(key, KEYS[#KEYS], ARGV[i+2], tonumber(ARGV[2]))
 end
 return counts`;
export async function connectedIds(redis, ids, now = Date.now()) {
  if (!ids.length) return new Set();
  const counts = await redis.eval(READ_PRESENCE, {
    keys: [...ids.map(presenceKey), ONLINE_LINKS],
    arguments: [String(now / 1000 - PRESENCE_TTL), String(PRESENCE_TTL), ...ids.map(String)],
  });
  return new Set(ids.filter((_, i) => Number(counts[i]) > 0).map(String));
}
