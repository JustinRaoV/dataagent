# drive_sec_telemetry

## S1 表元数据
- 全名: `driving.drive_sec_telemetry`
- 层级: DWD
- 粒度: 每秒一帧（vehicle_id + ts 唯一）
- 分区: `dt` (DATE)
- 更新频率: T+1 日更新
- 出数时间: 每日 06:00
- Owner: data-team

## S2 分区策略
- PARTITION BY `dt` (DATE 类型，格式 YYYY-MM-DD)
- 数据量极大（每车每天 ~86400 行），查询必须严格限制分区范围
- 建议最多查询 1-3 天数据

## S3 字段列表

| 字段名 | 类型 | 说明 |
|--------|------|------|
| [KEY] vehicle_id | VARCHAR | 车辆 ID |
| [KEY] ts | TIMESTAMP | 时间戳（秒级） |
| [KEY] dt | DATE | 日期分区键 |
| [DIM] version | VARCHAR | 软件版本号 |
| [DIM] drive_mode | VARCHAR | 驾驶模式：AUTO/MANUAL |
| [IDX] speed_kmh | DECIMAL | 车速 km/h |
| [IDX] acceleration | DECIMAL | 加速度 m/s²（正为加速，负为减速） |
| [IDX] throttle_pct | DECIMAL | 油门开度 % |
| [IDX] brake_force | DECIMAL | 制动力 N |
| [IDX] steering_angle | DECIMAL | 方向盘转角 度 |
| [IDX] lat | DECIMAL | 纬度 |
| [IDX] lng | DECIMAL | 经度 |

## S4 适用场景
- 查看某一时刻的具体车速/加速度/油门等数值
- 回放某段行程的遥测曲线
- 不适用：统计急刹车/急加速事件次数（→ drive_event_summary，禁止自行卡阈值）
- 不适用：日报级汇总统计（→ drive_daily_summary）

## S5 关联方式
- JOIN `vehicle_dim` ON `vehicle_id` → 获取车型维度

## S6 SQL 模板

查询某车某天的速度时序：
```sql
SELECT ts, speed_kmh, acceleration
FROM driving.drive_sec_telemetry
WHERE vehicle_id = 'VH001'
  AND dt = '2026-06-01'
ORDER BY ts
LIMIT 1000
```
