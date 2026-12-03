'use client';

/**
 * Lytics recommendations API explorer. Builds the same request the site's rails make, shows where
 * each value comes from in Lytics, runs it as this visitor, and renders the answer as product cards
 * with the raw JSON beside them. Keyless: the browser endpoint answers only from this site's origin.
 * The server-side form (api.lytics.io) needs an API token, which is never shown here.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';

type Doc = {
  url: string;
  title?: string;
  description?: string;
  primary_image?: string;
  image?: string;
  confidence?: number;
  topics?: string[];
  aspects?: string[];
  visited?: boolean;
};

const COLLECTIONS = [
  { slug: 'products', name: 'PRODUCTS', note: 'Product pages with an image' },
  { slug: 'all_documents_with_images', name: 'Documents With Images', note: 'Anything with a primary image' },
  { slug: 'default_recommendations', name: 'Default Recommendation Collection', note: 'Classified and reachable' },
  { slug: 'all_documents', name: 'All Documents', note: 'Every document Lytics has indexed' },
];

function Token({ children, tone }: { children: React.ReactNode; tone: 'key' | 'str' | 'num' | 'fn' | 'dim' | 'hl' }) {
  const cls = {
    key: 'text-sky-300',
    str: 'text-amber-200',
    num: 'text-emerald-300',
    fn: 'text-violet-300',
    dim: 'text-slate-500',
    hl: 'text-amber-200 bg-amber-400/15 rounded px-1 ring-1 ring-amber-300/40',
  }[tone];
  return <span className={cls}>{children}</span>;
}

function Json({ value }: { value: unknown }) {
  const text = JSON.stringify(value, null, 2);
  const parts = text.split(/("(?:\\.|[^"\\])*"(?:\s*:)?|\b-?\d+(?:\.\d+)?\b|\btrue\b|\bfalse\b|\bnull\b)/g);
  return (
    <pre className="text-[13px] leading-6 font-mono whitespace-pre-wrap break-all">
      {parts.map((p, i) => {
        if (/^".*":$/.test(p)) return <Token key={i} tone="key">{p}</Token>;
        if (/^"/.test(p)) return <Token key={i} tone="str">{p}</Token>;
        if (/^-?\d/.test(p) || /^(true|false|null)$/.test(p)) return <Token key={i} tone="num">{p}</Token>;
        return <span key={i} className="text-slate-300">{p}</span>;
      })}
    </pre>
  );
}

export default function RecommendApiExplorer() {
  const [cid, setCid] = useState<string>('');
  const [uid, setUid] = useState<string>('');
  const [coll, setColl] = useState('products');
  const [limit, setLimit] = useState(8);
  const [shuffle, setShuffle] = useState(false);
  const [excludeViewed, setExcludeViewed] = useState(false);
  const [tab, setTab] = useState<'js' | 'http' | 'server'>('js');
  const [view, setView] = useState<'cards' | 'json'>('cards');
  const [names, setNames] = useState<Record<string, { title: string; price?: number }>>({});
  useEffect(() => {
    fetch('/api/products').then((r) => r.json()).then((d) => {
      const m: Record<string, { title: string; price?: number }> = {};
      for (const p of d.products || []) if (p?.url) m[p.url] = { title: p.title, price: p.price };
      setNames(m);
    }).catch(() => {});
  }, []);
  const [state, setState] = useState<{ status?: number; ms?: number; docs?: Doc[]; raw?: unknown; error?: string; running?: boolean }>({});
  const [runs, setRuns] = useState(0);

  useEffect(() => {
    let tries = 0;
    const t = setInterval(() => {
      const j = (window as any).jstag;
      if (j?.getid && j?.config?.cid) {
        clearInterval(t);
        setCid(Array.isArray(j.config.cid) ? j.config.cid[0] : j.config.cid);
        j.getid((id: string) => setUid(id));
      } else if (++tries > 80) clearInterval(t);
    }, 250);
    return () => clearInterval(t);
  }, []);

  const params = useMemo(() => {
    const p = new URLSearchParams({ contentsegment: coll, limit: String(limit) });
    if (shuffle) p.set('shuffle', 'true');
    if (excludeViewed) p.set('visited', 'false');
    return p;
  }, [coll, limit, shuffle, excludeViewed]);

  const url = cid && uid ? `https://c.lytics.io/api/content/recommend/${cid}/user/_uid/${uid}?${params}` : '';

  const run = useCallback(async () => {
    if (!url) return;
    setState({ running: true });
    const t0 = performance.now();
    try {
      const r = await fetch(url);
      const raw = await r.json();
      const docs: Doc[] = (raw?.data || []).map((d: Doc) => ({ ...d, url: d.url?.startsWith('http') ? d.url : `https://${d.url}` }));
      setState({ status: r.status, ms: Math.round(performance.now() - t0), docs, raw });
      setRuns((n) => n + 1);
    } catch (e: any) {
      setState({ error: String(e?.message || e) });
    }
  }, [url]);

  // No request on load: the panel stays empty until Send, so the answer visibly arrives.
  // Changing the request clears the old answer rather than leaving one that no longer matches.
  useEffect(() => {
    setState({});
  }, [url]);

  const collMeta = COLLECTIONS.find((c) => c.slug === coll)!;
  const path = (u: string) => u.replace(/^https?:\/\/[^/]+/, '');

  return (
    <main className="min-h-screen bg-[#0b0d12] text-slate-200">
      <div className="mx-auto max-w-[1500px] px-8 py-10">
        <header className="flex items-end justify-between gap-6 mb-8">
          <div>
            <p className="text-xs tracking-[0.2em] uppercase text-violet-300 font-semibold">Lytics · Content recommendations API</p>
            <h1 className="mt-2 text-4xl font-bold text-white">Ask Lytics what this visitor should see next</h1>
            <p className="mt-2 text-slate-400 max-w-3xl">
              One GET request: the account, the visitor and a content collection. Lytics answers with documents ranked by
              how well each matches this visitor&apos;s interests.
            </p>
          </div>
          <a href="/" className="shrink-0 text-sm text-slate-400 hover:text-white">Back to the site</a>
        </header>

        <section className="grid grid-cols-12 gap-6">
          {/* Request */}
          <div className="col-span-12 xl:col-span-6 space-y-5">
            <div className="rounded-2xl bg-[#11141b] ring-1 ring-white/10 p-6">
              <h2 className="text-sm font-semibold text-white mb-4">Request</h2>
              <div className="grid grid-cols-2 gap-4">
                <label className="col-span-2 text-sm">
                  <span className="text-slate-400">Collection</span>
                  <select data-test="collection" value={coll} onChange={(e) => setColl(e.target.value)} className="mt-1 w-full rounded-lg bg-[#0b0d12] ring-1 ring-white/15 px-3 py-2 text-white">
                    {COLLECTIONS.map((c) => (
                      <option key={c.slug} value={c.slug}>{c.name} ({c.slug})</option>
                    ))}
                  </select>
                  <span className="mt-1 block text-xs text-slate-500">{collMeta.note}. The slug is shown under the name in Lytics &gt; Content &gt; Collections.</span>
                </label>
                <label className="text-sm">
                  <span className="text-slate-400">Limit</span>
                  <input type="number" min={1} max={30} value={limit} onChange={(e) => setLimit(Math.max(1, Math.min(30, +e.target.value || 1)))} className="mt-1 w-full rounded-lg bg-[#0b0d12] ring-1 ring-white/15 px-3 py-2 text-white" />
                </label>
                <div className="text-sm flex flex-col justify-end gap-2">
                  <label className="flex items-center gap-2"><input type="checkbox" checked={shuffle} onChange={(e) => setShuffle(e.target.checked)} /> Shuffle</label>
                  <label className="flex items-center gap-2"><input type="checkbox" checked={excludeViewed} onChange={(e) => setExcludeViewed(e.target.checked)} /> Exclude already viewed</label>
                </div>
              </div>
            </div>

            <div className="rounded-2xl bg-[#11141b] ring-1 ring-white/10 overflow-hidden">
              <div className="flex gap-1 px-4 pt-3 border-b border-white/10">
                {([['js', 'In the browser (jstag)'], ['http', 'HTTP'], ['server', 'From a server']] as const).map(([k, l]) => (
                  <button key={k} onClick={() => setTab(k)} className={`px-3 py-2 text-sm rounded-t-lg ${tab === k ? 'bg-[#0b0d12] text-white' : 'text-slate-400 hover:text-white'}`}>{l}</button>
                ))}
              </div>
              <div className="p-5 bg-[#0b0d12] font-mono text-[14px] leading-7 min-h-[170px]">
                {tab === 'js' && (
                  <div>
                    <Token tone="fn">jstag.recommend</Token><Token tone="dim">({'{'}</Token><br />
                    &nbsp;&nbsp;<Token tone="key">contentsegment</Token><Token tone="dim">: </Token><Token tone="hl">&apos;{coll}&apos;</Token><Token tone="dim">,</Token><br />
                    &nbsp;&nbsp;<Token tone="key">limit</Token><Token tone="dim">: </Token><Token tone="num">{limit}</Token>
                    {shuffle && <><Token tone="dim">,</Token><br />&nbsp;&nbsp;<Token tone="key">shuffle</Token><Token tone="dim">: </Token><Token tone="num">true</Token></>}
                    {excludeViewed && <><Token tone="dim">,</Token><br />&nbsp;&nbsp;<Token tone="key">visited</Token><Token tone="dim">: </Token><Token tone="num">false</Token></>}
                    <br /><Token tone="dim">{'}'}, (</Token><Token tone="key">docs</Token><Token tone="dim">) =&gt; render(docs));</Token>
                  </div>
                )}
                {tab === 'http' && (
                  <div className="break-all">
                    <Token tone="fn">GET</Token> <Token tone="dim">https://c.lytics.io/api/content/recommend/</Token>
                    <Token tone="hl">{cid || '…'}</Token><Token tone="dim">/user/_uid/</Token><Token tone="hl">{uid || '…'}</Token>
                    <Token tone="dim">?</Token>{Array.from(params.entries()).map(([k, v], i) => (
                      <span key={k}>{i > 0 && <Token tone="dim">&amp;</Token>}<Token tone="key">{k}</Token><Token tone="dim">=</Token><Token tone={k === 'contentsegment' ? 'hl' : 'str'}>{v}</Token></span>
                    ))}
                    <div className="mt-4 text-xs font-sans text-slate-500 space-y-1">
                      <p><Token tone="hl">{cid ? cid.slice(0, 8) + '…' : 'account'}</Token> the account&apos;s tag id, in the Lytics tag on the page</p>
                      <p><Token tone="hl">{uid ? uid.slice(0, 8) + '…' : 'visitor'}</Token> this visitor&apos;s id, from the Lytics cookie</p>
                      <p><Token tone="hl">{coll}</Token> the collection&apos;s slug, from Lytics &gt; Content &gt; Collections</p>
                    </div>
                  </div>
                )}
                {tab === 'server' && (
                  <div className="break-all">
                    <Token tone="fn">curl</Token> <Token tone="str">&quot;https://api.lytics.io/api/content/recommend?contentsegment=</Token><Token tone="hl">{coll}</Token><Token tone="str">&amp;account_id=</Token><Token tone="hl">{cid || '<tag id>'}</Token><Token tone="str">&amp;limit={limit}&quot;</Token> \<br />
                    &nbsp;&nbsp;<Token tone="key">-H</Token> <Token tone="str">&quot;Authorization: </Token><Token tone="hl">{'<your API token>'}</Token><Token tone="str">&quot;</Token>
                    <p className="mt-4 text-xs font-sans text-slate-500">The same answer for a server, an app or an email. It needs an API token, so it runs on your server, never in the page. Lytics shows this request, per collection, on the collection&apos;s Recommendations tab.</p>
                  </div>
                )}
              </div>
              <div className="flex items-center justify-between px-5 py-3 border-t border-white/10">
                <span className="text-xs text-slate-500">{uid ? 'Running as this visitor' : 'Waiting for the Lytics tag…'}</span>
                <button data-test="send" onClick={run} disabled={!url || state.running} className="rounded-lg bg-violet-500 hover:bg-violet-400 disabled:opacity-40 px-5 py-2 text-sm font-semibold text-white">
                  {state.running ? 'Sending…' : 'Send request'}
                </button>
              </div>
            </div>
          </div>

          {/* Response */}
          <div className="col-span-12 xl:col-span-6">
            <div className="rounded-2xl bg-[#11141b] ring-1 ring-white/10 h-full flex flex-col">
              <div className="flex items-center justify-between px-6 py-4 border-b border-white/10">
                <div className="flex items-center gap-3">
                  <h2 className="text-sm font-semibold text-white">Response</h2>
                  {state.status && <span data-test="status" className={`text-xs font-mono px-2 py-0.5 rounded ${state.status === 200 ? 'bg-emerald-400/15 text-emerald-300' : 'bg-rose-400/15 text-rose-300'}`}>{state.status}</span>}
                  {state.ms !== undefined && <span className="text-xs text-slate-500">{state.ms} ms</span>}
                  {state.docs && <span data-test="count" className="text-xs text-slate-400">{state.docs.length} documents</span>}
                </div>
                <div className="flex gap-1 rounded-lg bg-[#0b0d12] p-1">
                  {(['cards', 'json'] as const).map((v) => (
                    <button key={v} onClick={() => setView(v)} className={`px-3 py-1 text-xs rounded-md ${view === v ? 'bg-white/10 text-white' : 'text-slate-400'}`}>{v === 'cards' ? 'Products' : 'JSON'}</button>
                  ))}
                </div>
              </div>
              <div className="p-6 overflow-auto max-h-[760px]">
                {state.error && <p className="text-rose-300 text-sm">{state.error}</p>}
                {!state.error && !state.docs && (
                  <p data-test="empty" className="py-16 text-center text-sm text-slate-500">
                    {state.running ? 'Asking Lytics…' : 'Press Send request to ask Lytics for this visitor’s picks.'}
                  </p>
                )}
                {view === 'json' && state.raw !== undefined && <Json value={state.raw} />}
                {view === 'cards' && state.docs && (
                  <ol key={runs} className="grid grid-cols-2 gap-4">
                    <style>{'@keyframes recIn{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}'}</style>
                    {state.docs.map((d, i) => {
                      const pct = Math.round((d.confidence ?? 0) * 100);
                      return (
                        <li key={d.url} style={{ animation: `recIn .35s ease-out ${i * 60}ms both` }} className="rounded-xl bg-[#0b0d12] ring-1 ring-white/10 overflow-hidden flex">
                          {(d.primary_image || d.image) && (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={d.primary_image || d.image} alt={d.title || ''} className="w-28 h-28 object-cover shrink-0" />
                          )}
                          <div className="p-3 min-w-0 flex-1">
                            <div className="flex items-center gap-2 text-[11px] text-slate-500"><span className="font-mono">#{i + 1}</span><span className="truncate font-mono">{path(d.url)}</span></div>
                            {names[path(d.url)] ? (
                              <>
                                <p className="mt-1 text-sm font-semibold text-white truncate">{names[path(d.url)].title}</p>
                                <p className="text-xs text-slate-400 line-clamp-1">{d.title}</p>
                              </>
                            ) : (
                              <p className="mt-1 text-sm font-semibold text-white line-clamp-2">{d.title}</p>
                            )}
                            <div className="mt-2 flex items-center gap-2">
                              <div className="h-1.5 flex-1 rounded bg-white/10"><div className="h-1.5 rounded bg-violet-400" style={{ width: `${pct}%` }} /></div>
                              <span className="text-[11px] font-mono text-violet-200">{pct}% match</span>
                            </div>
                          </div>
                        </li>
                      );
                    })}
                  </ol>
                )}
              </div>
            </div>
          </div>
        </section>
      </div>
    </main>
  );
}
