import { parseDocument } from 'htmlparser2';
import { createContentPolicy } from '../../shared/user-content.mjs';
import { CommandError } from './updates.js';
export const contentPolicy = createContentPolicy(parseDocument);
export function validateCommandText(operation, input) {
  try {
    contentPolicy.command(operation, input);
  } catch (error) {
    if (error.status === 422) throw new CommandError(422, error.message);
    throw error;
  }
}
export function userText(value, kind = 'generic', options) {
  try {
    return contentPolicy.validate(value, kind, options);
  } catch (error) {
    if (error.status === 422) throw new CommandError(422, error.message);
    throw error;
  }
}
