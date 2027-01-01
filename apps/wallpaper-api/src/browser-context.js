// Shared page chrome needs the actor, their interest matches, and surrender
// status. Route-specific graphs own profiles, history, links and other records.
export async function browserContextGraph(c, current) {
  const actor = current.user;
  const graph = { users: actor ? [actor] : [], memberships: [], kinks: [], surrenders: [], surrender_valid: [] };
  if (!actor) return graph;
  const surrenders = (await c.query(`SELECT s.*,controller.username AS context_controller_name,
    controller.deleted_at AS context_controller_deleted_at,
    COALESCE($2=false AND s.accepted_consequences AND f.confirmed AND controller.id IS NOT NULL
      AND controller.deleted_at IS NULL AND
      ((f.sender_id=s.user_id AND f.receiver_id=s.controller_user_id) OR
       (f.receiver_id=s.user_id AND f.sender_id=s.controller_user_id)),false) AS context_valid
    FROM surrenders s LEFT JOIN friendships f ON f.id=s.friendship_id
    LEFT JOIN users controller ON controller.id=s.controller_user_id
    WHERE s.user_id=$1 AND s.expires_at>CURRENT_TIMESTAMP ORDER BY s.id LIMIT 2000`, [actor.id, !!actor.admin])).rows;
  const users = new Map([[String(actor.id), actor]]);
  for (const { context_controller_name, context_controller_deleted_at, context_valid, ...surrender } of surrenders) {
    graph.surrenders.push(surrender);
    if (context_valid) graph.surrender_valid.push(String(surrender.id));
    if (context_controller_name && !users.has(String(surrender.controller_user_id)))
      users.set(String(surrender.controller_user_id), {
        id: surrender.controller_user_id, username: context_controller_name, deleted_at: context_controller_deleted_at,
      });
  }
  graph.users = [...users.values()];
  // Other people's interest chips use the actor's memberships for their hearts.
  graph.memberships = (await c.query(
    'SELECT * FROM kink_havers WHERE user_id=$1 ORDER BY created_at,id', [actor.id],
  )).rows;
  const kinkIds = [...new Set(graph.memberships.map((row) => row.kink_id))];
  if (kinkIds.length)
    graph.kinks = (await c.query('SELECT * FROM kinks WHERE id=ANY($1::bigint[])', [kinkIds])).rows;
  return graph;
}
