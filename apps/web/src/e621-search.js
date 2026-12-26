import { HttpError } from './errors.js';

export function searchFilters(input) {
  const sort = input.sort || 'latest';
  const filetype = input.filetype || 'any';
  const min_score = input.min_score == null ? '' : String(input.min_score).trim();
  const favorited_by = input.favorited_by == null ? '' : String(input.favorited_by).trim();
  const ratings = ['e', 'q', 's'].filter((rating) => input['rating_' + rating] === '1');
  if (
    !['latest', 'oldest', 'score', 'random'].includes(sort) ||
    !['any', 'image', 'gif', 'video'].includes(filetype) ||
    (min_score !== '' && (!/^-?\d+$/.test(min_score) || !Number.isSafeInteger(Number(min_score)))) ||
    favorited_by.length > 100 ||
    /[\s":]/.test(favorited_by)
  ) {
    throw new HttpError(422, 'Invalid search filters.');
  }
  return {
    sort,
    filetype,
    min_score,
    favorited_by,
    ...Object.fromEntries(ratings.map((rating) => ['rating_' + rating, '1'])),
  };
}

export function filteredTags(tags, filters, seed) {
  const parts = [tags];
  if (filters.sort === 'oldest') parts.push('order:id_asc');
  if (filters.sort === 'score') parts.push('order:score');
  if (filters.sort === 'random') parts.push('order:random', `randseed:${seed}`);
  if (filters.min_score !== '') parts.push(`score:>=${filters.min_score}`);
  if (filters.favorited_by) parts.push(`fav:${filters.favorited_by}`);
  const ratings = ['e', 'q', 's'].filter((rating) => filters['rating_' + rating] === '1');
  if (ratings.length === 1) parts.push('rating:' + ratings[0]);
  if (ratings.length === 2) parts.push('-rating:' + ['e', 'q', 's'].find((rating) => !ratings.includes(rating)));
  if (filters.filetype === 'image') parts.push('-animated');
  if (filters.filetype === 'gif') parts.push('type:gif');
  if (filters.filetype === 'video') parts.push('animated', '-type:gif');
  return parts.filter(Boolean).join(' ');
}
