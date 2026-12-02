'use client';

/**
 * Lytics Content Recommendations — the ONLY source for the rails.
 *
 * The recommended product set and their order come entirely from window.jstag.recommend()
 * (ranked server-side by the visitor's Lytics content affinity). The Contentstack catalog is
 * used ONLY to hydrate display fields the Lytics content doc lacks (price, clean title, image).
 * There is no front-end affinity model and no catalog "fill": if Lytics returns no products,
 * the rail renders nothing.
 */
import { useEffect, useMemo, useState } from 'react';
import { normalizeRecommendations, type LyticsRecommendation, type RecItem } from '@/lib/recommendations';

export interface RankedProduct {
  url: string;
  title: string;
  image?: string;
  price?: number;
  category?: string;
  topics: string[];
  match: number;
  // True when this card is a catalog backfill (not a Lytics rec) used to keep the
  // rail at a fixed size. Lytics-ranked cards are `false`.
  filled?: boolean;
}

export interface RecMeta {
  liveCount: number;
  collectionUsed: string | null;
  loaded: boolean;
  hasTag: boolean;
  // True while we're still fetching (tag/catalog not ready, or recs not yet
  // resolved). Once false, an empty rail is genuinely empty — collapse it.
  resolving: boolean;
  debug?: string;
}

interface Options {
  collection?: string;
  limit?: number;
  visited?: boolean;
  shuffle?: boolean;
  excludeUrl?: string;
  // When true, keep the rail at exactly `limit` cards: Lytics recs first, then
  // real catalog products as backfill if Lytics returns fewer than `limit`.
  // When false (default), the rail is pure Lytics and may render fewer.
  fill?: boolean;
}

// Lytics content collections on aid 8083, by SLUG (shown under each name in Lytics > Content > Collections).
// The recommend endpoint filters by `contentsegment` (a collection's slug or id). It ignores `collection`,
// and answers as if no collection was named: measured 2026-12-02, `collection=PRODUCTS` returned 1 page
// while `contentsegment=products` returned all 16 products. The display name 400s.
const COLLECTION_FALLBACKS = ['products', 'all_documents_with_images', 'default_recommendations'];
// Older entries hold the display name; map those to the slug.
const SLUG_BY_NAME: Record<string, string> = {
  PRODUCTS: 'products',
  'Documents With Images': 'all_documents_with_images',
  'Default Recommendation Collection': 'default_recommendations',
  'All Documents': 'all_documents',
  'Recently Classified Documents': 'recently_classified_documents',
};
const toSlug = (c: string) => SLUG_BY_NAME[c] || c;
// For cold-start (new visitor, no affinity) recommend() can return only static
// pages; shuffling against the broadest collection reliably surfaces products.
const SHUFFLE_FALLBACKS = ['all_documents', 'products', 'default_recommendations'];

function productImage(p: any): string | undefined {
  const f = p?.featured_image;
  const img = Array.isArray(f) ? f[0] : f;
  return img?.url;
}

function categoryTopic(category?: string): string | null {
  if (category === 'wearable-tech') return 'wearables';
  if (category === 'technofurniture') return 'technofurniture';
  return category || null;
}

function topicsFor(category?: string, tags?: string[]): string[] {
  const set = new Set<string>();
  const ct = categoryTopic(category);
  if (ct) set.add(ct);
  for (const t of tags || []) set.add(String(t).toLowerCase());
  return Array.from(set);
}

export function useRecommendations({
  collection = 'products',
  limit = 8,
  visited,
  shuffle,
  excludeUrl,
  fill = false,
}: Options): { ranked: RankedProduct[]; meta: RecMeta } {
  const [catalog, setCatalog] = useState<any[]>([]);
  const [liveRecs, setLiveRecs] = useState<RecItem[] | null>(null);
  const [collectionUsed, setCollectionUsed] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [hasTag, setHasTag] = useState(false);
  const [settled, setSettled] = useState(false);
  const [debug, setDebug] = useState<string>('init');

  // Catalog is for display hydration only (price/title/image) — never as a rec source.
  useEffect(() => {
    let cancelled = false;
    fetch('/api/products')
      .then((r) => r.json())
      .then((d) => !cancelled && setCatalog(Array.isArray(d.products) ? d.products : []))
      .catch(() => {})
      .finally(() => !cancelled && setLoaded(true));
    return () => {
      cancelled = true;
    };
  }, []);

  const catalogIndex = useMemo(() => {
    const m = new Map<string, { title: string; price?: number; category?: string; image?: string; topics: string[] }>();
    for (const p of catalog) {
      if (p?.url) {
        m.set(p.url, {
          title: p.title,
          price: p.price,
          category: p.category,
          image: productImage(p),
          topics: topicsFor(p.category, p.product_tags),
        });
      }
    }
    return m;
  }, [catalog]);

  useEffect(() => {
    let cancelled = false;
    const timers: ReturnType<typeof setTimeout>[] = [];
    const sleep = (ms: number) => new Promise<void>((r) => timers.push(setTimeout(r, ms)));
    const affinityColls = Array.from(new Set([toSlug(collection), ...COLLECTION_FALLBACKS])).filter(Boolean);
    // Request a LARGE candidate set, not just `limit`. Static pages (about,
    // shipping, blog, etc.) often outrank products for a cold visitor, so a small
    // limit returns only those and zero products. Pull a deep set, then filter to
    // products and keep the top `limit` below.
    const want = Math.max((excludeUrl ? limit + 1 : limit) + 2, 30);

    const recommendOnce = (jstag: any, coll: string, forceShuffle: boolean) =>
      new Promise<{ coll: string; items: RecItem[] }>((resolve) => {
        let done = false;
        // Generous timeout: jstag.recommend can be slow on a cold tag / first call.
        const t = setTimeout(() => !done && ((done = true), resolve({ coll, items: [] })), 6000);
        const opts: any = { contentsegment: coll, limit: want };
        if (visited !== undefined) opts.visited = visited;
        if (forceShuffle) opts.shuffle = true;
        else if (shuffle !== undefined) opts.shuffle = shuffle;
        try {
          jstag.recommend(opts, (recs: LyticsRecommendation[]) => {
            if (done) return;
            done = true;
            clearTimeout(t);
            const items = normalizeRecommendations(recs, excludeUrl).filter(
              (r) => /\/products\//.test(r.url) && r.image
            );
            resolve({ coll, items });
          });
        } catch {
          resolve({ coll, items: [] });
        }
      });

    // IMPORTANT: call collections SEQUENTIALLY, not concurrently. jstag.recommend
    // returns an empty set when several calls are in flight at once (a concurrent
    // Promise.all burst yields nothing), whereas sequential calls return products.
    const runRound = async (jstag: any, colls: string[], forceShuffle: boolean) => {
      let best: { coll: string; items: RecItem[] } = { coll: '', items: [] };
      for (const c of colls) {
        if (cancelled) break;
        const r = await recommendOnce(jstag, c, forceShuffle);
        if (r.items.length > best.items.length) best = r;
        if (best.items.length >= limit) break; // enough to fill the rail
      }
      return best;
    };

    const start = async (jstag: any) => {
      if (cancelled) return;
      // Accumulate UNIQUE real-Lytics products until the rail is full (`limit`).
      // Affinity-ranked come first (personalized for warm visitors); if that
      // yields FEWER than the rail needs — not just zero — top up from the
      // shuffle/popularity fallback across the broadest collections. The old
      // logic only fell back when affinity returned nothing, so a visitor whose
      // affinity returned 1–3 products got a short rail even though the
      // collection had more. Backoff retries across a ~10s window for cold start.
      const seen = new Set<string>();
      const collected: RecItem[] = [];
      let usedColl = '';
      const addUnique = (coll: string, items: RecItem[]) => {
        for (const it of items) {
          if (it.url && !seen.has(it.url)) {
            seen.add(it.url);
            collected.push(it);
            if (!usedColl) usedColl = coll;
          }
        }
      };
      for (let attempt = 0; attempt < 6 && !cancelled && collected.length < limit; attempt++) {
        const aff = await runRound(jstag, affinityColls, false);
        addUnique(aff.coll, aff.items);
        if (collected.length < limit) {
          const shuf = await runRound(jstag, SHUFFLE_FALLBACKS, true);
          addUnique(shuf.coll, shuf.items);
        }
        if (collected.length >= limit) break;
        setDebug(`retry ${attempt + 1} have=${collected.length}`);
        // Only wait when we still don't have a full set — gives the cold-start
        // profile time to resolve. Short first backoff, then steady 2s.
        await sleep(attempt === 0 ? 1000 : 2000);
      }
      if (cancelled) return;
      setLiveRecs(collected.slice(0, limit));
      setCollectionUsed(collected.length ? usedColl : null);
      setSettled(true);
      setDebug(`done items=${collected.length} coll=${usedColl || 'none'}`);
    };

    // The Lytics tag (window.jstag) loads asynchronously (and starts life as a
    // command-queue array without .recommend). Poll for the real SDK instead of
    // bailing out forever if it isn't ready when this effect first runs.
    // Wall-clock deadline, NOT a tick count. Browsers throttle setTimeout to roughly
    // once a minute in a hidden tab, so the old `waited += 250` per tick meant the
    // bail-out needed ~80 minutes of real time: open the site in a background tab and
    // the rail sat on its loading skeleton essentially forever instead of settling.
    const deadline = Date.now() + 20000;
    const tick = () => {
      if (cancelled) return;
      const jstag = typeof window !== 'undefined' ? (window as any).jstag : undefined;
      if (jstag?.recommend) {
        setHasTag(true);
        setDebug('jstag-ready');
        void start(jstag);
        return;
      }
      if (Date.now() >= deadline) {
        setHasTag(false);
        setSettled(true);
        setDebug('no-jstag-timeout');
        return;
      }
      timers.push(setTimeout(tick, 250));
    };
    setSettled(false);
    setDebug('waiting-jstag');
    tick();

    return () => {
      cancelled = true;
      timers.forEach(clearTimeout);
    };
  }, [collection, limit, visited, shuffle, excludeUrl]);

  const ranked = useMemo<RankedProduct[]>(() => {
    if (!catalog.length) return [];
    // Lytics-ranked products first: keep only recs that map to a real catalog
    // product, and hydrate display fields (price/title/image) from it.
    const items = (liveRecs || [])
      .slice(0, limit)
      .map((r) => ({ r, cat: catalogIndex.get(r.url) }))
      .filter((x) => x.cat);
    const n = items.length;
    const lyticsRanked: RankedProduct[] = items.map(({ r, cat }, i) => ({
      url: r.url,
      title: cat!.title || r.title,
      image: cat!.image || r.image,
      price: cat!.price,
      category: cat!.category,
      topics: (cat!.topics && cat!.topics.length ? cat!.topics : r.topics || []).slice(0, 3),
      // Real Lytics recommendation confidence (0..1) → percentage. Falls back to a
      // positional value only if a rec somehow lacks a confidence score.
      match:
        r.score != null
          ? Math.max(1, Math.round(r.score * 100))
          : n
            ? Math.round((100 * (n - i)) / n)
            : 0,
      filled: false,
    }));

    // Pure-Lytics rails (fill=false): render exactly what Lytics returned.
    if (!fill) return lyticsRanked;

    // Backfill rails (fill=true): keep the rail at exactly `limit` cards. Wait
    // until Lytics has settled so we don't flash catalog products first, then
    // top up any shortfall with real catalog products the visitor hasn't been
    // recommended (preferring the same categories so the row stays coherent).
    if (!settled) return lyticsRanked;
    if (lyticsRanked.length >= limit) return lyticsRanked.slice(0, limit);

    const used = new Set(lyticsRanked.map((p) => p.url));
    if (excludeUrl) used.add(excludeUrl);
    const preferredCats = new Set(lyticsRanked.map((p) => p.category).filter(Boolean));
    const candidates = catalog
      .filter((p) => p?.url && !used.has(p.url) && productImage(p) && p.price != null)
      .sort((a, b) => {
        const aw = preferredCats.has(a.category) ? 0 : 1;
        const bw = preferredCats.has(b.category) ? 0 : 1;
        return aw - bw;
      });

    const fillers: RankedProduct[] = [];
    for (const p of candidates) {
      if (lyticsRanked.length + fillers.length >= limit) break;
      fillers.push({
        url: p.url,
        title: p.title,
        image: productImage(p),
        price: p.price,
        category: p.category,
        topics: topicsFor(p.category, p.product_tags).slice(0, 3),
        match: 0,
        filled: true,
      });
    }
    return [...lyticsRanked, ...fillers].slice(0, limit);
  }, [liveRecs, catalog, catalogIndex, limit, fill, excludeUrl, settled]);

  const meta: RecMeta = {
    // Report the true Lytics-sourced count (excludes catalog backfill).
    liveCount: ranked.filter((r) => !r.filled).length,
    collectionUsed,
    loaded,
    hasTag,
    // Still working if recs haven't settled or the display catalog hasn't loaded.
    resolving: !settled || !loaded,
    debug: `${debug} | live=${liveRecs?.length ?? 'null'} cat=${catalog.length} ranked=${ranked.length}`,
  };
  return { ranked, meta };
}
