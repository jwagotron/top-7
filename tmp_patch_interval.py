from pathlib import Path
p = Path('src/pages/ActivityDetail.jsx')
lines = p.read_text().split('\n')
i = next(k for k,l in enumerate(lines) if l.startswith("import {") and lines[k+1].strip()=="ResponsiveContainer,")
j = next(k for k in range(i, len(lines)) if lines[k].strip()=="} from 'recharts';")
del lines[i:j+1]
s = '\n'.join(lines)
a = s.index("const CHART_METRICS = [")
b = s.index("function formatActivityLocalDateTime")
s = s[:a] + s[b:]
s = s.replace("import React, { useMemo, useState, useEffect } from 'react';", "import React, { useMemo, useState } from 'react';")
s = s.replace("import { getActivityDetail } from '@/lib/wearables/api';", "import { getActivityDetail } from '@/lib/wearables/api';\nimport { useUnits } from '@/hooks/useUnits';\nimport WorkoutOverlayChart from '@/components/workouts/WorkoutOverlayChart';\nimport WorkoutIntervalLaps from '@/components/workouts/WorkoutIntervalLaps';")
old_imports = """  METERS_PER_MILE,
  FEET_PER_METER,
  computeSplitsFromSamples,
  normalizeGarminLapsForDisplay,
  summarizeSampleRange,
"""
assert old_imports in s
s = s.replace(old_imports, "")
a = s.index("  const garminLaps = useMemo")
b = s.index("  const handleBack = () => {")
s = s[:a] + """  const { units } = useUnits();
  const laps = useMemo(() => (Array.isArray(detail?.laps) ? detail.laps : []), [detail]);
  const [highlightedSplit, setHighlightedSplit] = useState(null);

""" + s[b:]
a = s.index("      {/* Interactive Charts & Interval Breakdown */}")
b = s.index("      {/* All Garmin Running Metrics Grid */}")
new = Path('/tmp/newsection.jsx').read_text()
s = s[:a] + new + s[b:]
p.write_text(s)
print("done")
