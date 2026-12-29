import { parseDocument } from 'htmlparser2';
import { createContentPolicy, revealInvisible } from '../../shared/user-content.mjs';
export const contentPolicy = createContentPolicy(parseDocument);
export { revealInvisible };
export const displayText = (value, kind = 'generic') =>
  contentPolicy.inspect(String(value ?? ''), kind).valid
    ? String(value ?? '')
    : '[Content withheld for safety; contact a moderator.]';
