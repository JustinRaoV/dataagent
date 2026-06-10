# fleet_daily_report

## S1 表元数据
- 全名: `derived.fleet_daily_report`
- 层级: ADS
- 粒度: 每个车队每天一行（stat_date + fleet_name 唯一）
- 分区: `stat_date` (DATE)
- 更新频率: T+1 日更新
- 出数时间: 每日 10:00
- Owner: data-team

## S2 分区策略
- PARTITION BY `stat_date` (DATE 类型)

## S3 字段列表

| 字段名 | 类型 | 说明 |
|--------|------|------|
| [KEY] stat_date | DATE | 统计日期（分区键） |
| [KEY] fleet_name | VARCHAR | 车队名称 |
| [IDX] vehicle_count | INTEGER | 当日活跃车辆数 |
| [IDX] total_mileage_km | DECIMAL | 车队当日总里程 km |
| [IDX] avg_speed_kmh | DECIMAL | 车队当日平均车速 km/h |
| [IDX] total_hard_brake | INTEGER | 车队当日急刹车总次数 |
| [IDX] total_hard_accel | INTEGER | 车队当日急加速总次数 |
| [IDX] total_takeover | INTEGER | 车队当日人工接管总次数 |
| [IDX] parking_success_rate | DECIMAL | 车队当日自动泊车成功率 % |
| [IDX] obstacle_fn_rate | DECIMAL | 车队当日障碍物漏报率 % |

## S4 适用场景
- 车队级整体表现概览
- 跨场景综合指标查看（行车+泊车+障碍物）
- 按车队/日期对比综合绩效
- 不适用：需要车辆级明细（→ driving/parking/obstacle 域的对应表）
- 不适用：需要秒级原始数据

## S5 关联方式
- 无需 JOIN 维度表（fleet_name 已是维度字段）

## S6 SQL 模板

查看上周各车队综合表现：
```sql
SELECT fleet_name,
       SUM(total_mileage_km) AS total_km,
       ROUND(AVG(avg_speed_kmh), 1) AS avg_speed,
       SUM(total_hard_brake) AS brakes,
       SUM(total_takeover) AS takeovers,
       ROUND(AVG(parking_success_rate), 1) AS park_rate,
       ROUND(AVG(obstacle_fn_rate), 3) AS fn_rate
FROM derived.fleet_daily_report
WHERE stat_date >= CURRENT_DATE - INTERVAL '7 days'
  AND stat_date < CURRENT_DATE
GROUP BY fleet_name
ORDER BY total_km DESC
```
