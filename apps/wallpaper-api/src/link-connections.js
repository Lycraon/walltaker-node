// Control messages use the existing private Redis pub/sub transport. The event
// ID distinguishes a new requirement from retries of an earlier disconnect.
export function createLinkDisconnector(redis) {
  return async (id, version) =>
    redis.publish(
      '__anycable__',
      JSON.stringify({
        stream: `Link::${id}`,
        disconnect: true,
        version: String(version),
      }),
    );
}
