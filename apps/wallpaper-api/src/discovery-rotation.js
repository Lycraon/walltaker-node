// Atomically record choices across tabs and service replicas. Candidate order
// retains the theme/interest/online preferences from the current database read.
const CHOOSE = `redis.call('SADD', KEYS[1], ARGV[1]);
  local chosen = nil;
  for i = 2, #ARGV do
    if redis.call('SISMEMBER', KEYS[1], ARGV[i]) == 0 then
      chosen = ARGV[i]; break;
    end;
  end;
  if not chosen then
    redis.call('DEL', KEYS[1]);
    redis.call('SADD', KEYS[1], ARGV[1]);
    chosen = ARGV[2];
  end;
  redis.call('SADD', KEYS[1], chosen);
  redis.call('EXPIRE', KEYS[1], 86400);
  return chosen`;

export function createDiscoveryRotation(redis) {
  return {
    choose(identity, currentId, candidateIds) {
      return redis.eval(CHOOSE, {
        keys: ['node:discovery:similar:v1:' + identity],
        arguments: [currentId, ...candidateIds],
      });
    },
  };
}
