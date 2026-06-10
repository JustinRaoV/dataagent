-- Data Agent Platform - PostgreSQL Seed Data
-- Creates schemas, tables, and sample data for demo

-- Schemas
CREATE SCHEMA IF NOT EXISTS driving;
CREATE SCHEMA IF NOT EXISTS parking;
CREATE SCHEMA IF NOT EXISTS obstacle;
CREATE SCHEMA IF NOT EXISTS common;
CREATE SCHEMA IF NOT EXISTS derived;

-- vehicle_dim
CREATE TABLE IF NOT EXISTS common.vehicle_dim (
  vehicle_id VARCHAR(32) PRIMARY KEY,
  model_name VARCHAR(64),
  model_series VARCHAR(64),
  city VARCHAR(64),
  region VARCHAR(64),
  fleet_name VARCHAR(64),
  manufacture_date DATE,
  current_version VARCHAR(32),
  status VARCHAR(16) DEFAULT 'ACTIVE'
);

INSERT INTO common.vehicle_dim VALUES
  ('VH001', 'ModelX-Pro', 'ModelX', '北京', '华北', 'Fleet-A', '2025-01-15', 'v2.4', 'ACTIVE'),
  ('VH002', 'ModelX-Pro', 'ModelX', '北京', '华北', 'Fleet-A', '2025-02-20', 'v2.4', 'ACTIVE'),
  ('VH003', 'ModelY-Std', 'ModelY', '上海', '华东', 'Fleet-B', '2025-03-10', 'v2.3', 'ACTIVE'),
  ('VH004', 'ModelY-Std', 'ModelY', '上海', '华东', 'Fleet-B', '2025-04-05', 'v2.4', 'ACTIVE'),
  ('VH005', 'ModelZ-Max', 'ModelZ', '深圳', '华南', 'Fleet-C', '2025-05-12', 'v2.4', 'ACTIVE'),
  ('VH006', 'ModelZ-Max', 'ModelZ', '广州', '华南', 'Fleet-C', '2025-06-01', 'v2.3', 'ACTIVE')
ON CONFLICT (vehicle_id) DO NOTHING;

-- drive_daily_summary
CREATE TABLE IF NOT EXISTS driving.drive_daily_summary (
  vehicle_id VARCHAR(32),
  stat_date DATE,
  version VARCHAR(32),
  total_mileage_km DECIMAL(10,2),
  total_duration_min DECIMAL(10,2),
  auto_mileage_km DECIMAL(10,2),
  manual_mileage_km DECIMAL(10,2),
  avg_speed_kmh DECIMAL(6,2),
  hard_brake_count INTEGER DEFAULT 0,
  hard_accel_count INTEGER DEFAULT 0,
  sharp_turn_count INTEGER DEFAULT 0,
  human_takeover_count INTEGER DEFAULT 0,
  PRIMARY KEY (vehicle_id, stat_date)
);

-- Generate 7 days of data for each vehicle
INSERT INTO driving.drive_daily_summary
SELECT
  v.vehicle_id,
  CURRENT_DATE - (d || ' days')::INTERVAL AS stat_date,
  v.current_version,
  ROUND((80 + RANDOM() * 120)::NUMERIC, 2) AS total_mileage_km,
  ROUND((180 + RANDOM() * 240)::NUMERIC, 2) AS total_duration_min,
  ROUND((60 + RANDOM() * 100)::NUMERIC, 2) AS auto_mileage_km,
  ROUND((10 + RANDOM() * 30)::NUMERIC, 2) AS manual_mileage_km,
  ROUND((25 + RANDOM() * 20)::NUMERIC, 2) AS avg_speed_kmh,
  (2 + FLOOR(RANDOM() * 5))::INTEGER AS hard_brake_count,
  (1 + FLOOR(RANDOM() * 3))::INTEGER AS hard_accel_count,
  (0 + FLOOR(RANDOM() * 2))::INTEGER AS sharp_turn_count,
  (0 + FLOOR(RANDOM() * 3))::INTEGER AS human_takeover_count
FROM common.vehicle_dim v
CROSS JOIN generate_series(1, 7) AS d
ON CONFLICT (vehicle_id, stat_date) DO NOTHING;

-- drive_event_summary
CREATE TABLE IF NOT EXISTS driving.drive_event_summary (
  event_id VARCHAR(64) PRIMARY KEY,
  event_date DATE,
  vehicle_id VARCHAR(32),
  event_type VARCHAR(32),
  version VARCHAR(32),
  duration_sec DECIMAL(6,2),
  peak_value DECIMAL(8,2),
  start_speed_kmh DECIMAL(6,2),
  end_speed_kmh DECIMAL(6,2)
);

-- Generate events
INSERT INTO driving.drive_event_summary
SELECT
  'EVT_' || v.vehicle_id || '_' || d || '_' || e AS event_id,
  CURRENT_DATE - (d || ' days')::INTERVAL AS event_date,
  v.vehicle_id,
  CASE (e % 3) WHEN 0 THEN 'HARD_BRAKE' WHEN 1 THEN 'HARD_ACCEL' ELSE 'SHARP_TURN' END AS event_type,
  v.current_version,
  ROUND((0.3 + RANDOM() * 2)::NUMERIC, 2) AS duration_sec,
  ROUND((4 + RANDOM() * 3)::NUMERIC, 2) AS peak_value,
  ROUND((30 + RANDOM() * 50)::NUMERIC, 2) AS start_speed_kmh,
  ROUND((10 + RANDOM() * 40)::NUMERIC, 2) AS end_speed_kmh
FROM common.vehicle_dim v
CROSS JOIN generate_series(1, 7) AS d
CROSS JOIN generate_series(1, 4) AS e
ON CONFLICT (event_id) DO NOTHING;

-- parking_session_summary
CREATE TABLE IF NOT EXISTS parking.parking_session_summary (
  session_id VARCHAR(64) PRIMARY KEY,
  session_date DATE,
  vehicle_id VARCHAR(32),
  parking_type VARCHAR(32),
  trigger_source VARCHAR(32),
  result VARCHAR(16),
  version VARCHAR(32),
  duration_sec DECIMAL(8,2),
  attempts INTEGER DEFAULT 1,
  had_takeover BOOLEAN DEFAULT FALSE
);

INSERT INTO parking.parking_session_summary
SELECT
  'PS_' || v.vehicle_id || '_' || d || '_' || s AS session_id,
  CURRENT_DATE - (d || ' days')::INTERVAL AS session_date,
  v.vehicle_id,
  CASE (s % 3) WHEN 0 THEN 'PERPENDICULAR' WHEN 1 THEN 'PARALLEL' ELSE 'OBLIQUE' END,
  CASE WHEN RANDOM() > 0.1 THEN 'USER' ELSE 'SYSTEM_CHECK' END,
  CASE WHEN RANDOM() > 0.15 THEN 'SUCCESS' WHEN RANDOM() > 0.5 THEN 'FAIL' ELSE 'ABORTED' END,
  v.current_version,
  ROUND((15 + RANDOM() * 45)::NUMERIC, 2),
  CASE WHEN RANDOM() > 0.8 THEN 2 ELSE 1 END,
  RANDOM() < 0.1
FROM common.vehicle_dim v
CROSS JOIN generate_series(1, 7) AS d
CROSS JOIN generate_series(1, 3) AS s
ON CONFLICT (session_id) DO NOTHING;

-- obstacle_event_agg
CREATE TABLE IF NOT EXISTS obstacle.obstacle_event_agg (
  vehicle_id VARCHAR(32),
  stat_date DATE,
  obstacle_type VARCHAR(32),
  scene VARCHAR(16),
  version VARCHAR(32),
  total_detections INTEGER,
  false_positive_count INTEGER,
  false_negative_count INTEGER,
  avg_confidence DECIMAL(4,3),
  PRIMARY KEY (vehicle_id, stat_date, obstacle_type, scene)
);

INSERT INTO obstacle.obstacle_event_agg
SELECT
  v.vehicle_id,
  CURRENT_DATE - (d || ' days')::INTERVAL AS stat_date,
  obs_type,
  scene,
  v.current_version,
  (200 + FLOOR(RANDOM() * 300))::INTEGER AS total_detections,
  (2 + FLOOR(RANDOM() * 10))::INTEGER AS false_positive_count,
  (1 + FLOOR(RANDOM() * 8))::INTEGER AS false_negative_count,
  ROUND((0.85 + RANDOM() * 0.12)::NUMERIC, 3) AS avg_confidence
FROM common.vehicle_dim v
CROSS JOIN generate_series(1, 7) AS d
CROSS JOIN (VALUES ('CAR'), ('PEDESTRIAN'), ('CYCLIST'), ('UNKNOWN')) AS t(obs_type)
CROSS JOIN (VALUES ('DRIVING'), ('PARKING')) AS s(scene)
ON CONFLICT (vehicle_id, stat_date, obstacle_type, scene) DO NOTHING;

-- drive_sec_telemetry (DWD - small sample, 10 rows per vehicle per day for 2 days)
CREATE TABLE IF NOT EXISTS driving.drive_sec_telemetry (
  vehicle_id VARCHAR(32),
  ts TIMESTAMP,
  dt DATE,
  version VARCHAR(32),
  drive_mode VARCHAR(16),
  speed_kmh DECIMAL(6,2),
  acceleration DECIMAL(6,3),
  throttle_pct DECIMAL(5,2),
  brake_force DECIMAL(8,2),
  steering_angle DECIMAL(6,2),
  lat DECIMAL(10,7),
  lng DECIMAL(10,7),
  PRIMARY KEY (vehicle_id, ts)
);

INSERT INTO driving.drive_sec_telemetry
SELECT
  v.vehicle_id,
  (CURRENT_DATE - (d || ' days')::INTERVAL)::TIMESTAMP + (s || ' seconds')::INTERVAL AS ts,
  CURRENT_DATE - (d || ' days')::INTERVAL AS dt,
  v.current_version,
  CASE WHEN RANDOM() > 0.3 THEN 'AUTO' ELSE 'MANUAL' END,
  ROUND((20 + RANDOM() * 60)::NUMERIC, 2),
  ROUND((-2 + RANDOM() * 4)::NUMERIC, 3),
  ROUND((RANDOM() * 80)::NUMERIC, 2),
  ROUND((RANDOM() * 500)::NUMERIC, 2),
  ROUND((-30 + RANDOM() * 60)::NUMERIC, 2),
  ROUND((39.9 + RANDOM() * 0.1)::NUMERIC, 7),
  ROUND((116.3 + RANDOM() * 0.1)::NUMERIC, 7)
FROM common.vehicle_dim v
CROSS JOIN generate_series(1, 2) AS d
CROSS JOIN generate_series(0, 9) AS s
ON CONFLICT (vehicle_id, ts) DO NOTHING;

-- parking_sec_telemetry (DWD - small sample)
CREATE TABLE IF NOT EXISTS parking.parking_sec_telemetry (
  vehicle_id VARCHAR(32),
  session_id VARCHAR(64),
  ts TIMESTAMP,
  dt DATE,
  speed_kmh DECIMAL(6,2),
  steering_angle DECIMAL(6,2),
  gear VARCHAR(4),
  PRIMARY KEY (vehicle_id, ts)
);

INSERT INTO parking.parking_sec_telemetry
SELECT
  v.vehicle_id,
  'PS_' || v.vehicle_id || '_1_1',
  (CURRENT_DATE - INTERVAL '1 day')::TIMESTAMP + (s || ' seconds')::INTERVAL,
  CURRENT_DATE - INTERVAL '1 day',
  ROUND((RANDOM() * 8)::NUMERIC, 2),
  ROUND((-45 + RANDOM() * 90)::NUMERIC, 2),
  CASE (s % 3) WHEN 0 THEN 'R' WHEN 1 THEN 'D' ELSE 'N' END
FROM common.vehicle_dim v
CROSS JOIN generate_series(0, 5) AS s
ON CONFLICT (vehicle_id, ts) DO NOTHING;

-- obstacle_frame (DWD - small sample)
CREATE TABLE IF NOT EXISTS obstacle.obstacle_frame (
  frame_id VARCHAR(64),
  obstacle_id VARCHAR(64),
  dt DATE,
  vehicle_id VARCHAR(32),
  obstacle_type VARCHAR(32),
  confidence DECIMAL(4,3),
  distance_m DECIMAL(6,2),
  lat DECIMAL(10,7),
  lng DECIMAL(10,7),
  PRIMARY KEY (frame_id, obstacle_id)
);

INSERT INTO obstacle.obstacle_frame
SELECT
  'FRM_' || v.vehicle_id || '_' || f AS frame_id,
  'OBS_' || v.vehicle_id || '_' || f || '_' || o AS obstacle_id,
  CURRENT_DATE - INTERVAL '1 day',
  v.vehicle_id,
  CASE (o % 4) WHEN 0 THEN 'CAR' WHEN 1 THEN 'PEDESTRIAN' WHEN 2 THEN 'CYCLIST' ELSE 'UNKNOWN' END,
  ROUND((0.7 + RANDOM() * 0.28)::NUMERIC, 3),
  ROUND((3 + RANDOM() * 50)::NUMERIC, 2),
  ROUND((39.9 + RANDOM() * 0.1)::NUMERIC, 7),
  ROUND((116.3 + RANDOM() * 0.1)::NUMERIC, 7)
FROM common.vehicle_dim v
CROSS JOIN generate_series(1, 3) AS f
CROSS JOIN generate_series(1, 2) AS o
ON CONFLICT (frame_id, obstacle_id) DO NOTHING;

-- fleet_daily_report (ADS - derived domain)
CREATE TABLE IF NOT EXISTS derived.fleet_daily_report (
  stat_date DATE,
  fleet_name VARCHAR(64),
  vehicle_count INTEGER,
  total_mileage_km DECIMAL(12,2),
  avg_speed_kmh DECIMAL(6,2),
  total_hard_brake INTEGER,
  total_hard_accel INTEGER,
  total_takeover INTEGER,
  parking_success_rate DECIMAL(5,2),
  obstacle_fn_rate DECIMAL(5,3),
  PRIMARY KEY (stat_date, fleet_name)
);

INSERT INTO derived.fleet_daily_report
SELECT
  CURRENT_DATE - (d || ' days')::INTERVAL AS stat_date,
  fleet_name,
  COUNT(DISTINCT v.vehicle_id)::INTEGER,
  ROUND(SUM(80 + RANDOM() * 120)::NUMERIC, 2),
  ROUND(AVG(25 + RANDOM() * 20)::NUMERIC, 2),
  SUM((2 + FLOOR(RANDOM() * 5))::INTEGER)::INTEGER,
  SUM((1 + FLOOR(RANDOM() * 3))::INTEGER)::INTEGER,
  SUM((FLOOR(RANDOM() * 3))::INTEGER)::INTEGER,
  ROUND((80 + RANDOM() * 15)::NUMERIC, 2),
  ROUND((1 + RANDOM() * 4)::NUMERIC, 3)
FROM common.vehicle_dim v
CROSS JOIN generate_series(1, 7) AS d
GROUP BY stat_date, fleet_name
ON CONFLICT (stat_date, fleet_name) DO NOTHING;
