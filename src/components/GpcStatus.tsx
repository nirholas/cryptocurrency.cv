'use client';

import { useEffect, useState } from 'react';
import { gpcEnabled } from '@/lib/gpc';

/** Shows that an opt-out preference signal was processed (11 CCR §7025(c)(6)). */
export function GpcStatus({ className }: { className?: string }) {
  const [honored, setHonored] = useState(false);
  useEffect(() => setHonored(gpcEnabled()), []);
  if (!honored) return null;
  return <p className={className}>Opt-out preference signal honored</p>;
}
