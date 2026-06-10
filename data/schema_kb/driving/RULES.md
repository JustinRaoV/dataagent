# 行车域规则

## 急刹车统计规则
- 急刹车统计必须使用 `drive_event_summary` 表的 `event_type='HARD_BRAKE'` 条件
- **禁止**在秒级原表 `drive_sec_telemetry` 上自行设置减速度阈值来统计急刹车，这会导致口径与官方不一致
- 急刹车事件定义：减速度 > 4 m/s² 持续 ≥ 0.3s（由 ETL 预计算，不需要在查询中实现）

## 里程计算规则
- 使用 `drive_daily_summary.total_mileage_km` 字段
- 如需精确到秒级的里程，使用 `drive_sec_telemetry` 的 speed 字段自行积分（不推荐）

## 时间过滤规则
- `drive_sec_telemetry` 按 `dt` (DATE) 分区，查询必须带分区条件
- `drive_event_summary` 按 `event_date` (DATE) 分区
- `drive_daily_summary` 按 `stat_date` (DATE) 分区
