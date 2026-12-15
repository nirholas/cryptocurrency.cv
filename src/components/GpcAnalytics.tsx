'use client';

import { useEffect, useState } from 'react';
import { Analytics } from '@vercel/analytics/next';
import { SpeedInsights } from '@vercel/speed-insights/next';
import { gpcEnabled } from '@/lib/gpc';

/** Vercel Analytics + Speed Insights, rendered only when Global Privacy Control is off. */
export function GpcAnalytics() {
  const [allowed, setAllowed] = useState(false);
  useEffect(() => setAllowed(!gpcEnabled()), []);
  if (!allowed) return null;
  return (
    <>
      <Analytics />
      <SpeedInsights />
    </>
  );
}
