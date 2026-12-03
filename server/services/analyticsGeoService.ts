import crypto from 'node:crypto';
import { config } from '../config.ts';
import { getDb } from '../db.ts';
import { recordAuditEvent } from './auditService.ts';

export const APPROVED_TN_DISTRICTS_DATASET = {
  datasetVersion: 'TN_ADMIN_BOUNDARIES_2026.1',
  sourceNote: 'Approved Tamil Nadu District administrative codes (overview-level only; never victim street coordinates).',
  districts: [
    { code: 'CHENNAI', name: 'Chennai', region: 'North TN', gridX: 4, gridY: 0 },
    { code: 'TIRUVALLUR', name: 'Tiruvallur', region: 'North TN', gridX: 3, gridY: 0 },
    { code: 'CHENGALPATTU', name: 'Chengalpattu', region: 'North TN', gridX: 4, gridY: 1 },
    { code: 'KANCHIPURAM', name: 'Kanchipuram', region: 'North TN', gridX: 3, gridY: 1 },
    { code: 'VELLORE', name: 'Vellore', region: 'North TN', gridX: 2, gridY: 1 },
    { code: 'VILLUPURAM', name: 'Villupuram', region: 'Central TN', gridX: 3, gridY: 2 },
    { code: 'SALEM', name: 'Salem', region: 'West TN', gridX: 2, gridY: 2 },
    { code: 'ERODE', name: 'Erode', region: 'West TN', gridX: 1, gridY: 2 },
    { code: 'COIMBATORE', name: 'Coimbatore', region: 'West TN', gridX: 0, gridY: 3 },
    { code: 'TIRUCHIRAPPALLI', name: 'Tiruchirappalli', region: 'Central TN', gridX: 2, gridY: 3 },
    { code: 'THANJAVUR', name: 'Thanjavur', region: 'Delta TN', gridX: 3, gridY: 3 },
    { code: 'MADURAI', name: 'Madurai', region: 'South TN', gridX: 2, gridY: 4 },
    { code: 'THOOTHUKUDI', name: 'Thoothukudi', region: 'South TN', gridX: 2, gridY: 5 },
    { code: 'TIRUNELVELI', name: 'Tirunelveli', region: 'South TN', gridX: 1, gridY: 5 },
    { code: 'KANNIYAKUMARI', name: 'Kanniyakumari', region: 'South TN', gridX: 1, gridY: 6 },
  ],
};

function getMinAggregationThreshold(): number {
  const db = getDb();
  const row = db.prepare("SELECT value_json FROM system_settings WHERE key = 'geospatial_min_aggregation_count'").get() as
    | { value_json: string }
    | undefined;
  const val = row ? Number(JSON.parse(row.value_json)) : config.geospatialMinAggregationCount;
  return Number.isFinite(val) && val >= 2 ? val : config.geospatialMinAggregationCount;
}

export function getPredictiveTrends(params: { dimension?: 'date' | 'indicator_type' | 'location'; days?: number }): Record<string, unknown> {
  const db = getDb();
  const dimension = params.dimension || 'date';
  const minThreshold = getMinAggregationThreshold();
  const now = new Date().toISOString();

  const totalComplaints = (db.prepare('SELECT COUNT(*) as c FROM complaints').get() as { c: number }).c;
  const syntheticCount = (db.prepare('SELECT COUNT(*) as c FROM complaints WHERE is_synthetic = 1').get() as { c: number }).c;
  const realCount = totalComplaints - syntheticCount;

  let series: Array<{ label: string; count: number; suppressed: boolean }> = [];

  if (dimension === 'indicator_type') {
    const rows = db
      .prepare('SELECT indicator_type as label, COUNT(*) as count FROM indicators GROUP BY indicator_type ORDER BY count DESC')
      .all() as Array<{ label: string; count: number }>;
    series = rows.map((r) => ({ label: r.label, count: r.count, suppressed: false }));
  } else if (dimension === 'location') {
    const rows = db
      .prepare("SELECT COALESCE(location_text, 'Unspecified') as label, COUNT(*) as count FROM complaints GROUP BY label ORDER BY count DESC")
      .all() as Array<{ label: string; count: number }>;
    series = rows.map((r) => ({
      label: r.label,
      count: r.count > 0 && r.count < minThreshold ? 0 : r.count,
      suppressed: r.count > 0 && r.count < minThreshold,
    }));
  } else {
    const rows = db
      .prepare(`
        SELECT COALESCE(NULLIF(complaint_date, ''), substr(created_at, 1, 10)) as label, COUNT(*) as count
        FROM complaints
        GROUP BY label
        ORDER BY label ASC
        LIMIT 60
      `)
      .all() as Array<{ label: string; count: number }>;
    series = rows.map((r) => ({ label: r.label, count: r.count, suppressed: false }));
  }

  // Persist snapshot in trend_aggregates
  db.prepare('DELETE FROM trend_aggregates WHERE dimension = ?').run(dimension);
  const insertAgg = db.prepare(`
    INSERT INTO trend_aggregates (id, dimension, dimension_value, window_start, window_end, count, suppression_status, generated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const pt of series) {
    insertAgg.run(
      crypto.randomUUID(),
      dimension,
      pt.label,
      pt.label,
      pt.label,
      pt.count,
      pt.suppressed ? `suppressed_below_${minThreshold}` : 'visible',
      now
    );
  }

  const velocityRows = db
    .prepare(`
      SELECT i.normalized_value, i.indicator_type, COUNT(DISTINCT ci.complaint_id) as complaint_hits
      FROM indicators i
      JOIN complaint_indicators ci ON ci.indicator_id = i.id
      GROUP BY i.id
      HAVING complaint_hits >= 2
      ORDER BY complaint_hits DESC
      LIMIT 8
    `)
    .all() as Array<{ normalized_value: string; indicator_type: string; complaint_hits: number }>;

  const dataAdequacyWarning =
    realCount < 14
      ? `Insufficient clean historical volume (${realCount} non-synthetic, ${syntheticCount} synthetic complaint(s)). Predictive estimates are restricted until >= 14 historical non-synthetic complaint days exist.`
      : null;

  return {
    dimension,
    series,
    repeatedVelocityIndicators: velocityRows,
    totalComplaints,
    nonSyntheticComplaints: realCount,
    syntheticComplaints: syntheticCount,
    minSuppressionThreshold: minThreshold,
    dataAdequacyWarning,
    caveat: 'Aggregate trend outputs describe complaint velocity only — never individual criminality or guilt.',
    generatedAt: now,
  };
}

export function runAnomalyDetection(params: {
  actorUserId: string;
  actorUsername: string;
}): Record<string, unknown> {
  const db = getDb();
  const now = new Date().toISOString();

  const daily = db
    .prepare(`
      SELECT COALESCE(NULLIF(complaint_date, ''), substr(created_at, 1, 10)) as day, COUNT(*) as count
      FROM complaints
      GROUP BY day
      ORDER BY day ASC
    `)
    .all() as Array<{ day: string; count: number }>;

  if (daily.length < 3) {
    return {
      status: 'insufficient_data',
      alertsCreated: 0,
      message: `Insufficient historical baseline (${daily.length} day(s); at least 3 distinct complaint days required).`,
      alerts: db.prepare('SELECT * FROM anomaly_alerts ORDER BY created_at DESC LIMIT 20').all(),
    };
  }

  const baselineCounts = daily.slice(0, -1).map((d) => d.count);
  const latest = daily[daily.length - 1];
  const mean = baselineCounts.reduce((s, v) => s + v, 0) / baselineCounts.length;
  const variance = baselineCounts.reduce((s, v) => s + (v - mean) ** 2, 0) / baselineCounts.length;
  const stdDev = Math.max(0.5, Math.sqrt(variance));
  const zScore = Number(((latest.count - mean) / stdDev).toFixed(2));

  const alertsCreated: Array<Record<string, unknown>> = [];
  if (zScore >= 1.5 || latest.count >= Math.ceil(mean + 1.5 * stdDev)) {
    const id = crypto.randomUUID();
    const expectedRange = { low: Math.max(0, Number((mean - stdDev).toFixed(1))), high: Number((mean + 1.5 * stdDev).toFixed(1)) };
    const explanation = {
      method: 'Rolling Baseline Mean + Z-Score',
      baselineDays: baselineCounts.length,
      baselineMean: Number(mean.toFixed(2)),
      stdDev: Number(stdDev.toFixed(2)),
      observedDay: latest.day,
      note: 'Estimated statistical spike in aggregate complaint intake; requires analyst verification.',
    };
    db.prepare(`
      INSERT INTO anomaly_alerts (
        id, dimension, dimension_value, baseline_window, observed_window, observed_value,
        expected_range_json, anomaly_score, explanation_json, model_version, status, created_at
      ) VALUES (?, 'daily_complaints', ?, ?, ?, ?, ?, ?, ?, 'CyberSentinel-BaselineZ/2.0', 'open', ?)
    `).run(
      id,
      latest.day,
      `${daily[0].day}..${daily[daily.length - 2].day}`,
      latest.day,
      latest.count,
      JSON.stringify(expectedRange),
      zScore,
      JSON.stringify(explanation),
      now
    );
    alertsCreated.push({ id, day: latest.day, observedValue: latest.count, zScore, expectedRange });
  }

  recordAuditEvent({
    actorUserId: params.actorUserId,
    actorUsername: params.actorUsername,
    action: 'ANOMALY_DETECTION_RUN',
    entityType: 'analytics',
    entityId: 'anomaly_detector',
    details: { daysAnalyzed: daily.length, alertsCreated: alertsCreated.length, zScore },
  });

  return {
    status: 'evaluated',
    daysAnalyzed: daily.length,
    baselineMean: Number(mean.toFixed(2)),
    latestDay: latest.day,
    latestCount: latest.count,
    zScore,
    alertsCreated: alertsCreated.length,
    alerts: db.prepare('SELECT * FROM anomaly_alerts ORDER BY created_at DESC LIMIT 20').all(),
  };
}

export function runPredictiveForecast(params: {
  targetSeries: string;
  actorUserId: string;
  actorUsername: string;
}): Record<string, unknown> {
  const db = getDb();
  const now = new Date().toISOString();

  // Honest adequacy rule: never fabricate a forecast on sparse or synthetic-only data
  const cleanDays = db
    .prepare(`
      SELECT COALESCE(NULLIF(complaint_date, ''), substr(created_at, 1, 10)) as day, COUNT(*) as count
      FROM complaints
      WHERE is_synthetic = 0
      GROUP BY day
      ORDER BY day ASC
    `)
    .all() as Array<{ day: string; count: number }>;

  const id = crypto.randomUUID();
  if (cleanDays.length < 14) {
    const limitations = `Insufficient clean historical data (${cleanDays.length}/14 required non-synthetic complaint days). Forecast suppressed to prevent fabricated predictions on sparse or synthetic fixtures.`;
    db.prepare(`
      INSERT INTO forecast_runs (
        id, target_series, training_window, model_version, status, metrics_json, forecast_json, limitations, created_at
      ) VALUES (?, ?, ?, 'CyberSentinel-HoltWinters/2.0', 'insufficient_data', '{}', '[]', ?, ?)
    `).run(id, params.targetSeries, `${cleanDays.length} clean days`, limitations, now);

    return {
      id,
      status: 'insufficient_data',
      targetSeries: params.targetSeries,
      cleanHistoricalDays: cleanDays.length,
      requiredMinimumDays: 14,
      limitations,
      forecast: [],
      createdAt: now,
    };
  }

  // Linear trend + uncertainty band over clean historical data (>= 14 days)
  const n = cleanDays.length;
  const recent7 = cleanDays.slice(-7).reduce((s, d) => s + d.count, 0) / 7;
  const prev7 = cleanDays.slice(-14, -7).reduce((s, d) => s + d.count, 0) / 7;
  const slopePerDay = (recent7 - prev7) / 7;
  const residuals = cleanDays.map((d) => Math.abs(d.count - recent7));
  const mae = residuals.reduce((s, v) => s + v, 0) / n;

  const forecastPoints = [1, 2, 3, 4, 5, 6, 7].map((horizon) => {
    const est = Math.max(0, Number((recent7 + slopePerDay * horizon).toFixed(1)));
    return {
      horizonDay: horizon,
      estimatedCount: est,
      lowerBound: Math.max(0, Number((est - 1.5 * mae).toFixed(1))),
      upperBound: Number((est + 1.5 * mae).toFixed(1)),
    };
  });

  const limitations = 'Estimate only with 1.5x MAE uncertainty band; describes aggregate volume only and assumes stationary reporting patterns.';
  const metrics = { backtestMae: Number(mae.toFixed(2)), trainingDays: n };

  db.prepare(`
    INSERT INTO forecast_runs (
      id, target_series, training_window, model_version, status, metrics_json, forecast_json, limitations, created_at
    ) VALUES (?, ?, ?, 'CyberSentinel-LinearTrend/2.0', 'completed', ?, ?, ?, ?)
  `).run(id, params.targetSeries, `${cleanDays[0].day}..${cleanDays[n - 1].day}`, JSON.stringify(metrics), JSON.stringify(forecastPoints), limitations, now);

  recordAuditEvent({
    actorUserId: params.actorUserId,
    actorUsername: params.actorUsername,
    action: 'FORECAST_RUN_COMPLETED',
    entityType: 'forecast_run',
    entityId: id,
    details: { targetSeries: params.targetSeries, status: 'completed', trainingDays: n },
  });

  return {
    id,
    status: 'completed',
    targetSeries: params.targetSeries,
    metrics,
    forecast: forecastPoints,
    limitations,
    createdAt: now,
  };
}

export function getGeospatialAggregates(params: {
  adminLevel?: string;
  category?: string;
  periodStart?: string;
  periodEnd?: string;
}): Record<string, unknown> {
  const db = getDb();
  const adminLevel = params.adminLevel || 'district';
  const category = params.category || 'all';
  const minThreshold = getMinAggregationThreshold();
  const now = new Date().toISOString();

  if (!config.geospatialEnabled) {
    return {
      enabled: false,
      status: 'Disabled',
      message: `Geospatial district aggregation is disabled in configuration (GEOSPATIAL_ENABLED=false). Minimum privacy suppression threshold is set to >= ${minThreshold} complaints.`,
      adminLevel,
      category,
      datasetVersion: APPROVED_TN_DISTRICTS_DATASET.datasetVersion,
      datasetSourceNote: APPROVED_TN_DISTRICTS_DATASET.sourceNote,
      minAggregationThreshold: minThreshold,
      suppressedCellCount: 0,
      unspecifiedCount: null,
      unspecifiedSuppressed: false,
      privacyGuarantee: 'No victim street addresses or exact GPS coordinates are stored or returned.',
      cells: [],
      generatedAt: now,
    };
  }

  let sql = `
    SELECT
      UPPER(COALESCE(NULLIF(c.location_admin_code, ''), NULLIF(c.location_text, ''), 'UNSPECIFIED')) as admin_code,
      COALESCE(NULLIF(c.location_text, ''), 'Unspecified / Not Provided') as admin_name,
      COUNT(*) as raw_count,
      SUM(c.is_synthetic) as synthetic_count
    FROM complaints c
    WHERE 1=1
  `;
  const args: string[] = [];

  if (params.periodStart) {
    sql += ' AND COALESCE(NULLIF(c.complaint_date, \'\'), substr(c.created_at, 1, 10)) >= ?';
    args.push(params.periodStart);
  }
  if (params.periodEnd) {
    sql += ' AND COALESCE(NULLIF(c.complaint_date, \'\'), substr(c.created_at, 1, 10)) <= ?';
    args.push(params.periodEnd);
  }
  if (category && category !== 'all') {
    sql += `
      AND EXISTS (
        SELECT 1 FROM complaint_indicators ci
        JOIN ai_classifications ac ON ac.indicator_id = ci.indicator_id
        WHERE ci.complaint_id = c.id AND ac.category = ?
      )
    `;
    args.push(category);
  }

  sql += ' GROUP BY admin_code ORDER BY raw_count DESC';
  const rows = db.prepare(sql).all(...args) as Array<{
    admin_code: string;
    admin_name: string;
    raw_count: number;
    synthetic_count: number;
  }>;

  // Map onto approved boundary catalog + preserve unmapped counts under strict threshold suppression
  const countByCode = new Map<string, { rawCount: number; adminName: string; syntheticCount: number }>();
  for (const r of rows) {
    countByCode.set(r.admin_code, { rawCount: r.raw_count, adminName: r.admin_name, syntheticCount: r.synthetic_count });
  }

  db.prepare('DELETE FROM geo_aggregates WHERE admin_level = ? AND category = ?').run(adminLevel, category);
  const insertGeo = db.prepare(`
    INSERT INTO geo_aggregates (
      id, admin_level, admin_code, admin_name, category, period_start, period_end, count, suppressed, dataset_version, generated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const cells = APPROVED_TN_DISTRICTS_DATASET.districts.map((dist) => {
    const hit = countByCode.get(dist.code);
    const rawCount = hit?.rawCount || 0;
    const suppressed = rawCount > 0 && rawCount < minThreshold;
    const exposedCount = suppressed ? null : rawCount;

    insertGeo.run(
      crypto.randomUUID(),
      adminLevel,
      dist.code,
      dist.name,
      category,
      params.periodStart || 'all',
      params.periodEnd || 'all',
      suppressed ? 0 : rawCount,
      suppressed ? 1 : 0,
      APPROVED_TN_DISTRICTS_DATASET.datasetVersion,
      now
    );

    return {
      adminCode: dist.code,
      adminName: dist.name,
      region: dist.region,
      gridX: dist.gridX,
      gridY: dist.gridY,
      count: exposedCount,
      suppressed,
      suppressionReason: suppressed ? `Suppressed (< ${minThreshold} minimum privacy threshold)` : null,
      containsSynthetic: (hit?.syntheticCount || 0) > 0,
      locationProvenance: 'complaint_record_district_only',
    };
  });

  // Also include UNSPECIFIED summary if present
  const unspec = countByCode.get('UNSPECIFIED');
  const suppressedTotal = cells.filter((c) => c.suppressed).length;

  return {
    enabled: true,
    status: 'Enabled',
    adminLevel,
    category,
    datasetVersion: APPROVED_TN_DISTRICTS_DATASET.datasetVersion,
    datasetSourceNote: APPROVED_TN_DISTRICTS_DATASET.sourceNote,
    minAggregationThreshold: minThreshold,
    suppressedCellCount: suppressedTotal,
    unspecifiedCount: unspec ? (unspec.rawCount < minThreshold ? null : unspec.rawCount) : 0,
    unspecifiedSuppressed: Boolean(unspec && unspec.rawCount > 0 && unspec.rawCount < minThreshold),
    privacyGuarantee: 'No victim street addresses or exact GPS coordinates are stored or returned in geospatial dashboard aggregates.',
    cells,
    generatedAt: now,
  };
}
