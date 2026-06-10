# parking_sec_telemetry

## S1 表元数据
- 全名: `parking.parking_sec_telemetry`
- 层级: DWD
- 粒度: 每秒一帧
- 分区: `dt` (DATE)
- 更新频率: T+1 日更新
- Owner: data-team

## S2 分区策略
- PARTITION BY `dt` (DATE)
- 数据量大，建议最多查询 1-3 天

## S3 字段列表

| 字段名 | 类型 | 说明 |
|--------|------|------|
| [KEY] vehicle_id | VARCHAR | 车辆 ID |
| [KEY] session_id | VARCHAR | 泊车 session ID |
| [KEY] ts | TIMESTAMP | 时间戳 |
| [KEY] dt | DATE | 日期分区键 |
| [IDX] speed_kmh | DECIMAL | 车速 |
| [IDX] steering_angle | DECIMAL | 方向盘转角 |
| [IDX] gear | VARCHAR | 档位 R/D/N |

## S4 适用场景
- 回放泊车过程的遥测曲线
- 不适用：统计泊车成功率/耗时（→ parking_session_summary）

## S5 关联方式
- JOIN `vehicle_dim` ON `vehicle_id`

## S6 SQL 模板

查看某次泊车 session 的遥测序列：
```sql
SELECT ts, speed_kmh, steering_angle, gear
FROM parking.parking_sec_telemetry
WHERE session_id = 'PS001'
  AND dt = '2026-06-01'
ORDER BY ts
LIMIT 500
```
