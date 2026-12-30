import { parseDocument } from 'htmlparser2';
import { createContentPolicy } from '../../shared/user-content.mjs';
export const contentPolicy = createContentPolicy(parseDocument);
export class AccountError extends Error {
  constructor(status, message, errors) {
    super(message);
    this.status = status;
    this.errors = errors;
  }
}
export const invalid = (field, message) => {
  throw new AccountError(422, message, { [field]: [message] });
};
export function validId(value) {
  return /^\d{1,19}$/.test(String(value)) && BigInt(value) > 0n && BigInt(value) <= 9223372036854775807n;
}
export function text(value, field, max = 255) {
  const profile = field === 'content' || field === 'details';
  const limit = profile ? 10000 : max;
  try {
    return contentPolicy.validate(value, profile ? 'profile' : 'generic', {
      maxCharacters: limit,
      maxBytes: limit * 4,
    });
  } catch (error) {
    invalid(field, error.message);
  }
}
