import type { LinkCard } from '../../../shared/types/link-card.type.js';

export interface LinkFields {
  terms: string;
  custom_url: string;
  expires: string;
  never_expires: boolean;
  friends_only: boolean;
  blacklist: string;
  min_score: string;
  theme: string;
}
export interface LinkManagementModel {
  kind: 'list' | 'form';
  title: string;
  csrf: string;
  notices: { type: 'success' | 'danger'; message: string }[];
  cards?: LinkCard[];
  creating?: boolean;
  linkId?: string | null;
  baseUrl?: string;
  customURLAllowed?: boolean;
  fields?: LinkFields;
  errors?: string[];
  kinks?: { id: string; name: string; valid: boolean; starred: boolean }[];
  abilities?: {
    name: string;
    enabled: boolean;
    icon: string;
    image?: string | null;
    title: string;
    button: string;
    description: string;
  }[];
}
