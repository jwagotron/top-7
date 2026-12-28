      {/* Final Surge-style overlay chart & interval laps analyzer */}
      <Card>
        <CardContent className="p-4 sm:p-5 space-y-6">
          {samples.length > 1 ? (
            <WorkoutOverlayChart
              samples={samples}
              units={units}
              deviceName={activity.device_name || ''}
              highlight={highlightedSplit}
            />
          ) : null}

          {samples.length > 1 || laps.length > 0 ? (
            <div className={samples.length > 1 ? 'border-t border-border pt-5' : ''}>
              <WorkoutIntervalLaps
                samples={samples}
                laps={laps}
                units={units}
                watchLabel={isAppleHealth ? 'Watch Laps' : 'Garmin Laps'}
                onSelectSplit={setHighlightedSplit}
              />
            </div>
          ) : null}

          {samples.length <= 1 && (
            <div className="rounded-xl border border-dashed border-border p-4 text-sm text-muted-foreground flex items-start gap-2.5">
              <Info className="w-4 h-4 mt-0.5 shrink-0 text-primary" />
              <div className="space-y-1">
                <p className="font-medium text-foreground">Summary-only historical activity</p>
                <p className="text-xs">
                  Per-second splits &amp; overlay chart are available for watch-synced workouts from Garmin or Apple Watch.
                  {laps.length > 0 ? ' Recorded watch laps are shown above.' : ''}
                </p>
                {(activity.lap_count != null || activity.best_lap_sec != null) && (
                  <p className="text-xs text-foreground pt-1">
                    {activity.lap_count != null ? `Laps recorded: ${activity.lap_count}` : ''}
                    {activity.lap_count != null && activity.best_lap_sec != null ? ' · ' : ''}
                    {activity.best_lap_sec != null ? `Best lap: ${formatDuration(activity.best_lap_sec)}` : ''}
                  </p>
                )}
              </div>
            </div>
          )}
        </CardContent>
      </Card>

