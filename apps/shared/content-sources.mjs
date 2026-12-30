// Fixed identifiers only. These lists are never assembled from request input.
export const CONTENT_SOURCES = Object.freeze({
  users: { fields: ['username', 'email', 'details', 'deleted_username'], editable: ['details'] },
  profiles: { fields: ['name', 'content', 'css_source'], editable: ['content', 'css_source'] },
  links: {
    fields: [
      'terms',
      'theme',
      'blacklist',
      'custom_url',
      'post_description',
      'response_text',
      'post_url',
      'post_thumbnail_url',
      'last_ping_user_agent',
    ],
    editable: ['terms', 'theme', 'blacklist', 'custom_url', 'post_description', 'response_text'],
  },
  leashes: { fields: ['flair'], editable: ['flair'] },
  comments: { fields: ['content'], editable: ['content'] },
  messages: { fields: ['content'], editable: ['content'] },
  message_threads: { fields: ['name'], editable: ['name'] },
  scoops: { fields: ['details'], editable: ['details'] },
  kinks: { fields: ['name'], editable: [] },
  wallpaper_clients: {
    fields: ['name', 'section', 'url', 'platform', 'match_text', 'link_name', 'icon_name', 'device_type'],
    editable: [],
  },
  reports: { fields: ['reason', 'snapshot'], editable: [] },
  node_content_evidence: { fields: ['original_source', 'reason'], editable: [] },
});
export const AUDIT_SOURCES = Object.freeze({
  ...CONTENT_SOURCES,
  action_text_rich_texts: { fields: ['name', 'body', 'record_type'], editable: [] },
  active_storage_blobs: { fields: ['filename', 'content_type', 'metadata'], editable: [] },
  emoji_link_decorations: { fields: ['emoji'], editable: [] },
  notifications: { fields: ['text', 'link'], editable: [] },
  surveys: { fields: ['title', 'description'], editable: [] },
  form_elements: { fields: ['label'], editable: [] },
  survey_responses: { fields: ['comment'], editable: [] },
  survey_response_answers: { fields: ['value'], editable: [] },
  past_links: { fields: ['post_url', 'post_thumbnail_url', 'tags'], editable: [] },
  site_settings: { fields: ['key', 'value'], editable: [] },
  user_icons: { fields: ['icon_name'], editable: [] },
  surrenders: { fields: ['current_page'], editable: [] },
  node_newsroom_states: { fields: ['entry', 'story'], editable: [] },
  node_account_events: { fields: ['previous_username', 'result'], editable: [] },
  node_link_events: { fields: ['result'], editable: [] },
  node_moderation_events: { fields: ['result', 'effects'], editable: [] },
  node_social_events: { fields: ['result', 'effects'], editable: [] },
  node_tracker_events: { fields: ['result', 'effects'], editable: [] },
  node_automation_events: { fields: ['effects'], editable: [] },
  node_automation_jobs: { fields: ['payload', 'result', 'last_error'], editable: [] },
  solid_queue_failed_executions: { fields: ['error'], editable: [] },
  solid_queue_jobs: { fields: ['arguments'], editable: [] },
  crono_jobs: { fields: ['log'], editable: [] },
  blazer_checks: { fields: ['emails', 'slack_channels', 'message'], editable: [] },
  blazer_dashboards: { fields: ['name'], editable: [] },
  ahoy_events: { fields: ['name', 'properties'], editable: [] },
  ahoy_visits: { fields: ['user_agent', 'referrer', 'landing_page'], editable: [] },
  blazer_audits: { fields: ['statement', 'data_source'], editable: [] },
  blazer_queries: { fields: ['name', 'description', 'statement'], editable: [] },
});
// PostgreSQL receives actual Unicode code points, not JavaScript escape syntax.
export const SQL_INVISIBLE_PATTERN =
  '[\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b-\u200f\u202a-\u202e\u2060-\u206f\u2800\u3164\ufe00-\ufe0f\ufeff\uffa0\u{e0000}-\u{e007f}\u{e0100}-\u{e01ef}]';
export function sourceKind(table, field) {
  if (table === 'profiles') return field === 'css_source' ? 'css' : field === 'name' ? 'label' : 'profile';
  if (table === 'users') return field === 'details' ? 'profile' : field === 'email' ? 'email' : 'username';
  if (
    [
      'name',
      'label',
      'title',
      'link_name',
      'icon_name',
      'platform',
      'device_type',
      'section',
      'match_text',
      'custom_url',
    ].includes(field)
  )
    return 'label';
  if (field === 'terms') return 'terms';
  if (field === 'flair') return 'flair';
  if (table === 'comments') return 'comment';
  if (table === 'messages' || table === 'scoops') return 'message';
  if (field === 'snapshot' || table === 'node_content_evidence') return 'snapshot';
  if (field.endsWith('url') || field === 'landing_page' || field === 'referrer') return 'url';
  if (field === 'blacklist') return 'tags';
  return 'generic';
}
