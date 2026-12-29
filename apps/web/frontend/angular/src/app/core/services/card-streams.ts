import { computed, effect, inject } from '@angular/core';
import { RealtimeService } from './realtime.service.js';
import type { LinkCard } from '../../shared/types/link-card.type.js';

// Parents refresh their authorized model once, even when a link appears in
// several groups. A stable key avoids resubscribing after an ordinary refresh.
export function watchCardStreams(cards: () => LinkCard[], refresh: () => void) {
  const realtime = inject(RealtimeService);
  const keys = computed(() => [...new Set(cards().map((card) => card.signedStream))].sort().join('|'));
  effect((cleanup) => {
    const stops = keys()
      .split('|')
      .filter(Boolean)
      .map((key) => realtime.subscribe(key, refresh, refresh));
    cleanup(() => stops.forEach((stop) => stop()));
  });
}
