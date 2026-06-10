# drive_daily_summary

## S1 表元数据
- 全名: `driving.drive_daily_summary`
- 层级: ADS
- 粒度: 每车每天一行（vehicle_id + stat_date 唯一）
- 分区: `stat_date` (DATE)
- 更新频率: T+1 日更新
- 出数时间: 每日 09:00
- Owner: data-team

## S2 分区策略
- PARTITION BY `stat_date` (DATE 类型，格式 YYYY-MM-DD)

## S3 字段列表

| 字段名 | 类型 | 说明 |
|--------|------|------|
| [KEY] vehicle_id | VARCHAR | 车辆 ID |
| [KEY] stat_date | DATE | 统计日期（分区键） |
| [DIM] version | VARCHAR | 软件版本号 |
| [IDX] total_mileage_km | DECIMAL | 当日总行驶里程 km |
| [IDX] total_duration_min | DECIMAL | 当日总行驶时长 分钟 |
| [IDX] auto_mileage_km | DECIMAL | 自动驾驶里程 km |
| [IDX] manual_mileage_km | DECIMAL | 手动驾驶里程 km |
| [IDX] avg_speed_kmh | DECIMAL | 当日平均车速 km/h |
| [IDX] hard_brake_count | INTEGER | 当日急刹车次数 |
| [IDX] hard_accel_count | INTEGER | 当日急加速次数 |
| [IDX] sharp_turn_count | INTEGER | 当日急转向次数 |
| [IDX] human_takeover_count | INTEGER | 当日人工接管次数 |

## S4 适用场景
- 查日报、总里程、平均车速、事件总数
- 车队级汇总统计（按天/按周/按月）
- 计算接管率（human_takeover_count / total_mileage_km * 1000）
- 不适用：需要事件级明细（→ drive_event_summary）
- 不适用：秒级遥测明细（→ drive_sec_telemetry）

## S5 关联方式
- JOIN `vehicle_dim` ON `vehicle_id` → 获取车型、城市等维度

## S6 SQL 模板

查询上周各城市车队总里程：
```sql
SELECT v.city, SUM(d.total_mileage_km) AS total_km
FROM driving.drive_daily_summary d
JOIN common.vehicle_dim v ON d.vehicle_id = v.vehicle_id
WHERE d.stat_date >= CURRENT_DATE - INTERVAL '7 days'
  AND d.stat_date < CURRENT_DATE
GROUP BY v.city
ORDER BY total_km DESC
```
