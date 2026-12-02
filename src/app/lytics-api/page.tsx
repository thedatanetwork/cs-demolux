import type { Metadata } from 'next';
import RecommendApiExplorer from '@/components/recommendations/RecommendApiExplorer';

export const metadata: Metadata = {
  title: 'Lytics Recommendations API | Demolux',
  robots: { index: false, follow: false },
};

// A developer-facing explorer for the Lytics content recommendations API, as this site calls it.
export default function LyticsApiPage() {
  return <RecommendApiExplorer />;
}
