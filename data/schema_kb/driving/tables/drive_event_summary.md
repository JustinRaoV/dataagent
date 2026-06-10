# drive_event_summary

## S1 表元数据
- 全名: `driving.drive_event_summary`
- 层级: DWS
- 粒度: 每个事件一行（vehicle_id + event_id 唯一）
- 分区: `event_date` (DATE)
- 更新频率: T+1 日更新
- 出数时间: 每日 08:00
- Owner: data-team

## S2 分区策略
- PARTITION BY `event_date` (DATE 类型，格式 YYYY-MM-DD)
- 查询必须带 `event_date` 分区过滤条件

## S3 字段列表

| 字段名 | 类型 | 说明 |
|--------|------|------|
| [KEY] event_id | VARCHAR | 事件唯一 ID |
| [KEY] event_date | DATE | 事件发生日期（分区键） |
| [DIM] vehicle_id | VARCHAR | 车辆 ID |
| [DIM] event_type | VARCHAR | 事件类型：HARD_BRAKE/HARD_ACCEL/SHARP_TURN |
| [DIM] version | VARCHAR | 软件版本号 |
| [IDX] duration_sec | DECIMAL | 事件持续时长（秒） |
| [IDX] peak_value | DECIMAL | 事件峰值（急刹为减速度 m/s²，急加速为加速度） |
| [IDX] start_speed_kmh | DECIMAL | 事件开始时车速 km/h |
| [IDX] end_speed_kmh | DECIMAL | 事件结束时车速 km/h |

## S4 适用场景
- 统计各类行车事件的次数、频率
- 按车型/版本/时间对比事件分布
- 计算急刹车率（需配合 drive_daily_summary 的里程数据）
- 不适用：需要秒级原始遥测数据的场景（→ drive_sec_telemetry）

## S5 关联方式
- JOIN `vehicle_dim` ON `vehicle_id` → 获取车型、城市等维度
- 计算"急刹车率"时需 JOIN `drive_daily_summary` ON `vehicle_id + event_date = stat_date` 取里程作分母

## S6 SQL 模板

查询上周各车型急刹车次数：
```sql
SELECT v.model_name, COUNT(*) AS hard_brake_cnt
FROM driving.drive_event_summary e
JOIN common.vehicle_dim v ON e.vehicle_id = v.vehicle_id
WHERE e.event_type = 'HARD_BRAKE'
  AND e.event_date >= CURRENT_DATE - INTERVAL '7 days'
  AND e.event_date < CURRENT_DATE
GROUP BY v.model_name
ORDER BY hard_brake_cnt DESC
```

按版本对比急刹车事件分布：
```sql
SELECT e.version, e.event_type, COUNT(*) AS cnt
FROM driving.drive_event_summary e
WHERE e.event_date >= CURRENT_DATE - INTERVAL '7 days'
  AND e.event_date < CURRENT_DATE
GROUP BY e.version, e.event_type
ORDER BY e.version, cnt DESC
```
