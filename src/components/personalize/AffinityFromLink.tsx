'use client';

/**
 * Campaign links that put a visitor in a Personalize audience: `?affinity=wearable-tech` or
 * `?affinity=technofurniture`. It sets the real Personalize attribute `audience_affinity`, writes
 * the variant aliases the SDK then resolves to the cookie the server reads, and refreshes once, so
 * the server renders that audience's variant. Nothing is faked: the "Homepage Recommendations by
 * Audience" experience decides what shows. `?affinity=` with no value clears it.
 */
import { useEffect } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { usePersonalize } from '@/contexts/PersonalizeContext';

const VARIANT_COOKIE = 'cs_personalize_variants';
const APPLIED_KEY = 'demolux_affinity_applied';

export default function AffinityFromLink() {
  const params = useSearchParams();
  const router = useRouter();
  const { sdk, isLoading } = usePersonalize();
  const wanted = params.get('affinity');

  useEffect(() => {
    if (wanted === null || !sdk || isLoading) return;
    const value = wanted.trim().toLowerCase();
    if (value && !/^[a-z0-9-]{1,40}$/.test(value)) {
      console.error(`[affinity] ignored "${wanted}": use letters, numbers and dashes, for example ?affinity=wearable-tech`);
      return;
    }
    let applied: string | null = null;
    try { applied = sessionStorage.getItem(APPLIED_KEY); } catch { /* storage blocked: apply every time */ }
    if (applied === value) return;
    (async () => {
      try {
        await sdk.set({ audience_affinity: value });
        const aliases = sdk.getVariantAliases() || [];
        document.cookie = `${VARIANT_COOKIE}=${encodeURIComponent(JSON.stringify(aliases))}; path=/; max-age=86400; SameSite=Lax`;
        try { sessionStorage.setItem(APPLIED_KEY, value); } catch { /* see above */ }
        console.info(`[affinity] audience_affinity="${value}", variant aliases:`, aliases);
        router.refresh();
      } catch (e) {
        console.error('[affinity] could not set audience_affinity on Personalize:', e);
      }
    })();
  }, [wanted, sdk, isLoading, router]);

  return null;
}
