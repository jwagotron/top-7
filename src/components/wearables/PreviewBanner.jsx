import React from 'react';
import { Info } from 'lucide-react';

export default function PreviewBanner({ children }) {
  return (
    <div className="flex gap-2 items-start rounded-lg border border-amber-300/60 bg-amber-50 dark:bg-amber-950/30 p-3 text-xs text-amber-900 dark:text-amber-200">
      <Info className="w-4 h-4 shrink-0 mt-0.5" />
      <div>{children}</div>
    </div>
  );
}
